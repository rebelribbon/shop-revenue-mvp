"use client";
import { useActionHydration } from "./action-hydration";
import { useRouter } from "next/navigation";
import { rotateEstimateLinkAction } from "@/server/actions/estimates";
import { rotateInvoiceLinkAction } from "@/server/actions/invoices";
import { useEffect, useState } from "react";
import {
  emailCustomerDocument,
  prepareDocumentShare,
} from "@/server/actions/document-sharing";
import type { ShareRecipient, PacketDocument } from "@/domain/document-sharing";
import { ContactLaunchLink, useContactLog } from "./correspondence";
import { smsDraftHref } from "@/lib/sms-draft";
import {
  estimateSubject,
  invoiceLinkLine,
  invoiceSubject,
} from "@/lib/invoice-pay";

export type ShareData = ShareRecipient & {
  path: string;
  documents?: PacketDocument[];
  // Invoices: whether the link offers online payment, and what's due.
  payOnline?: boolean;
  balanceCents?: number | null;
  invoiceNumber?: number | null;
  vehicleLabel?: string | null;
};
export function DocumentShare({
  id,
  kind,
  primary = false,
  label,
  initial,
  autoOpen = false,
  selectedDocumentIds,
}: {
  id: string;
  kind: "estimate" | "invoice";
  primary?: boolean;
  label?: string;
  initial?: ShareData;
  autoOpen?: boolean;
  selectedDocumentIds?: string[];
}) {
  const ready = useActionHydration();
  const router = useRouter();
  const [data, setData] = useState<ShareData | null>(initial ?? null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [emailAddress, setEmailAddress] = useState(initial?.email ?? "");
  const [phoneNumber, setPhoneNumber] = useState(initial?.phone ?? "");
  const [sendingEmail, setSendingEmail] = useState(false);
  const [selectedDocuments, setSelectedDocuments] = useState<string[]>([]);
  const [emailSubject, setEmailSubject] = useState("");
  const [emailMessage, setEmailMessage] = useState("");
  const [needsReplacement, setNeedsReplacement] = useState(false),
    [revisionPath, setRevisionPath] = useState<string | undefined>();
  const currentDocumentIds = selectedDocumentIds ?? selectedDocuments;
  const selected = (data?.documents ?? []).filter((doc) =>
    currentDocumentIds.includes(doc.id),
  );
  const previewPath =
    data && kind === "estimate"
      ? `/packet?${new URLSearchParams([
          ["e", data.path.split("/").at(-1) ?? ""],
          ...selected.map((doc): [string, string] => [
            "d",
            doc.path.split("/").at(-1) ?? "",
          ]),
        ]).toString()}`
      : (data?.path ?? "");
  const url = data
    ? new URL(
        previewPath,
        typeof window === "undefined"
          ? "https://example.invalid"
          : window.location.origin,
      ).href
    : "";
  const from = data?.senderName ? ` from ${data.senderName}` : "";
  // Texts carry the opt-out line the FCC's standard keywords rely on.
  // An invoice text names the amount and, when the shop takes cards online,
  // says the link is where to pay.
  const linkLine =
    kind === "invoice" && data
      ? invoiceLinkLine(data, url)
      : `here is your ${kind}${from}: ${url}`;
  const greeting =
    kind === "invoice" && data
      ? `Hi ${data.name ?? ""}, your invoice${from} is ready. ${linkLine}`
      : `Hi ${data?.name ?? ""}, ${linkLine}`;
  const textBody = `${greeting}\n\nReply STOP to opt out.`;
  // Emails carry who sent it, a postal address and how to stop (CAN-SPAM).
  const emailBody = [
    greeting,
    "",
    [data?.senderName, data?.senderAddress].filter(Boolean).join("\n"),
    "To stop emails from us, reply “unsubscribe”.",
  ].join("\n");
  const logContact = useContactLog();
  const contactTarget = data
    ? { customerId: data.customerId, documentId: id, documentKind: kind }
    : undefined;
  const sentSummary = { text: `Shared the ${kind} link.`, prefill: true };
  const canText = Boolean(phoneNumber.trim() && !data?.textStoppedOn);
  const canEmail = Boolean(!data?.emailStoppedOn);
  useEffect(() => {
    if (!autoOpen || initial) return;
    let canceled = false;
    void prepareDocumentShare({ id, kind })
      .then((r) => {
        if (canceled) return;
        if (r.ok) {
          setData(r.data);
          setEmailAddress(r.data.email ?? "");
          setPhoneNumber(r.data.phone ?? "");
        } else {
          setMessage(r.message);
          setNeedsReplacement(
            "needsReplacement" in r && r.needsReplacement === true,
          );
          setRevisionPath("revisionPath" in r ? r.revisionPath : undefined);
        }
      })
      .catch(() => {
        if (!canceled)
          setMessage("Sharing is unavailable. Try opening it again.");
      });
    return () => {
      canceled = true;
    };
  }, [autoOpen, id, kind, initial]);
  return (
    <div className="document-sharing" data-ux-ready={ready}>
      {!data && autoOpen && !message ? (
        // Opening on its own: no extra "Send" click for the advisor to stop at.
        <p className="muted" role="status">
          Getting send options ready…
        </p>
      ) : !data ? (
        <button
          type="button"
          className={`btn ${primary ? "primary" : "secondary"}`}
          data-page-primary={primary ? true : undefined}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const r = await prepareDocumentShare({ id, kind });
              if (r.ok) {
                setData(r.data);
                setEmailAddress(r.data.email ?? "");
                setPhoneNumber(r.data.phone ?? "");
              } else {
                setMessage(r.message);
                setNeedsReplacement(
                  "needsReplacement" in r && r.needsReplacement === true,
                );
                setRevisionPath(
                  "revisionPath" in r ? r.revisionPath : undefined,
                );
              }
            } catch {
              setMessage("Unable to open sharing. Try again.");
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Opening…" : (label ?? `Send ${kind}`)}
        </button>
      ) : (
        <section aria-label={`Send ${kind}`} className="send-panel">
          <h4>Send to {data.name}</h4>
          {kind === "estimate" && selectedDocumentIds === undefined && (
            <section className="card" aria-label="Customer signing packet">
              <h4>Documents included in this request</h4>
              <p>Estimate &amp; work authorization (required)</p>
              {(data.documents ?? []).map((doc) => (
                <label key={doc.id}>
                  <input
                    type="checkbox"
                    checked={selectedDocuments.includes(doc.id)}
                    onChange={(e) =>
                      setSelectedDocuments((previous) =>
                        e.target.checked
                          ? [...previous, doc.id]
                          : previous.filter((id) => id !== doc.id),
                      )
                    }
                  />
                  {doc.title} · additional signature
                </label>
              ))}
              {!data.documents?.length && (
                <p className="muted">
                  No additional unsigned agreements have been prepared for this
                  job.
                </p>
              )}
              <p className="muted">
                One link will show the estimate and {selected.length} additional
                agreement{selected.length === 1 ? "" : "s"}. Any newly added
                work or price needs a new shop-prepared estimate.
              </p>
            </section>
          )}
          <div className="send-row">
            {!data.emailStoppedOn && (
              <label>
                Customer email address
                <input
                  type="email"
                  value={emailAddress}
                  onChange={(e) => setEmailAddress(e.target.value)}
                  placeholder="customer@example.com"
                  autoComplete="email"
                />
              </label>
            )}
            {canEmail && (
              <button
                type="button"
                className={`btn send-big ${primary ? "primary" : "secondary"}`}
                data-page-primary={primary ? true : undefined}
                disabled={
                  sendingEmail ||
                  !ready ||
                  !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailAddress.trim())
                }
                onClick={async () => {
                  setSendingEmail(true);
                  setMessage("");
                  try {
                    const r = await emailCustomerDocument({
                      id,
                      kind,
                      email: emailAddress.trim(),
                      // Left blank, the server writes the invoice subject
                      // with its number and balance due.
                      subject:
                        emailSubject.trim() ||
                        (kind === "estimate"
                          ? estimateSubject(
                              data.senderName || "Your shop",
                              data,
                            )
                          : undefined),
                      message:
                        emailMessage.trim() ||
                        (kind === "estimate"
                          ? "Please review and authorize the proposed work using the secure link below."
                          : "Thank you for your business. Your invoice is ready."),
                      documentIds:
                        kind === "estimate"
                          ? selected.map((doc) => doc.id)
                          : [],
                    });
                    setMessage(r.message);
                    if (r.ok) {
                      // Stay on the Send tab: an invoice opens on Payment
                      // once it has been sent, and the confirmation below
                      // would vanish with the tab switch.
                      const url = new URL(window.location.href);
                      if (
                        url.pathname === "/app/invoices" &&
                        !url.searchParams.get("tab")
                      ) {
                        url.searchParams.set("tab", "send");
                        router.replace(`${url.pathname}${url.search}`, {
                          scroll: false,
                        });
                      } else router.refresh();
                    }
                  } catch {
                    setMessage(
                      "Email could not be sent. Try again, or use Other ways to send below.",
                    );
                  } finally {
                    setSendingEmail(false);
                  }
                }}
              >
                {sendingEmail ? "Sending…" : `Email ${kind}`}
              </button>
            )}
          </div>
          <div className="send-row">
            {!data.textStoppedOn && (
              <label>
                Customer mobile number
                <input
                  type="tel"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="Customer mobile number"
                  autoComplete="tel"
                />
              </label>
            )}
            {canText && (
              <ContactLaunchLink
                contact={contactTarget}
                channel="text"
                purpose={`Shared ${kind} link`}
                sentSummary={sentSummary}
                className={`btn send-big ${primary && !canEmail ? "primary" : "secondary"}`}
                data-page-primary={primary && !canEmail ? true : undefined}
                href={smsDraftHref(phoneNumber, textBody)}
              >
                Text it
              </ContactLaunchLink>
            )}
          </div>
          <a
            className="send-preview-link"
            href={data.path}
            target="_blank"
            rel="noreferrer"
          >
            Open customer {kind}
          </a>
          {canText && data.quietHours && (
            <p className="banner" role="note">
              It’s before 8 AM or after 9 PM where your shop is. Several states
              ban business texts at these hours. Send it in the morning, or use
              email or Copy link.
            </p>
          )}
          {(data.textStoppedOn || data.emailStoppedOn) && (
            <p className="muted">
              {data.name} asked you to stop{" "}
              {[data.textStoppedOn && "texts", data.emailStoppedOn && "emails"]
                .filter(Boolean)
                .join(" and ")}
              . Hand them the link in person or use the other option.
            </p>
          )}
          {!phoneNumber.trim() && !emailAddress.trim() && (
            <p>
              Enter a recipient above, or copy the secure customer link below.
            </p>
          )}
          <details className="send-other-ways">
            <summary>Other ways to send</summary>
            <details className="docs-message-options">
              <summary>Edit email subject or message</summary>
              <label>
                Email subject
                <input
                  value={
                    emailSubject ||
                    (kind === "estimate"
                      ? estimateSubject(data.senderName || "Your shop", data)
                      : invoiceSubject(data.senderName || "Your shop", data))
                  }
                  onChange={(e) => setEmailSubject(e.target.value)}
                  maxLength={160}
                />
              </label>
              <label>
                Message to customer
                <textarea
                  value={emailMessage}
                  onChange={(e) => setEmailMessage(e.target.value)}
                  rows={3}
                  maxLength={1000}
                  placeholder={
                    kind === "estimate"
                      ? "Please review and authorize the proposed work using the secure link below."
                      : "Thank you for your business. Your invoice is ready."
                  }
                />
              </label>
            </details>
            <div className="money-actions">
              {canEmail && (
                <ContactLaunchLink
                  contact={contactTarget}
                  channel="email"
                  purpose={`Shared ${kind} link`}
                  sentSummary={sentSummary}
                  className="btn secondary"
                  href={`mailto:${encodeURIComponent(emailAddress.trim()).replace(/%40/gi, "@")}?subject=${encodeURIComponent(`Your ${kind}`)}&body=${encodeURIComponent(emailBody)}`}
                >
                  Open email app instead
                </ContactLaunchLink>
              )}
              {typeof navigator !== "undefined" &&
                typeof navigator.share === "function" && (
                  <button
                    type="button"
                    className="btn secondary"
                    onClick={async () => {
                      try {
                        await navigator.share({
                          title: `Your ${kind}`,
                          text: `Hi ${data.name}, here is your ${kind}.`,
                          url,
                        });
                        if (contactTarget)
                          logContact?.(
                            {
                              ...contactTarget,
                              channel: "other",
                              purpose: `Shared ${kind} link`,
                            },
                            true,
                          );
                      } catch (e) {
                        if (!(e instanceof Error && e.name === "AbortError"))
                          setMessage("Use Text, Email, or Copy link instead.");
                      }
                    }}
                  >
                    Share from phone
                  </button>
                )}
              <a
                className="btn secondary"
                href={previewPath}
                target="_blank"
                rel="noreferrer"
              >
                Preview customer view
              </a>
            </div>
            <label>
              Customer {kind} link
              <input
                readOnly
                value={url}
                onFocus={(e) => e.currentTarget.select()}
              />
            </label>
            <button
              type="button"
              className="btn secondary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(url);
                  setMessage("Link copied.");
                  if (contactTarget)
                    logContact?.(
                      {
                        ...contactTarget,
                        channel: "other",
                        purpose: `Shared ${kind} link`,
                      },
                      true,
                    );
                } catch {
                  setMessage("Select and copy the link above.");
                }
              }}
            >
              Copy link
            </button>
          </details>
        </section>
      )}
      {needsReplacement && (
        <button
          type="button"
          className="btn secondary"
          disabled={busy}
          onClick={async () => {
            if (
              !window.confirm(
                "Replace this older sharing link? The previous link will stop working.",
              )
            )
              return;
            setBusy(true);
            try {
              const replacement = await (
                kind === "estimate"
                  ? rotateEstimateLinkAction
                  : rotateInvoiceLinkAction
              )({ id, clientRequestId: crypto.randomUUID() });
              if (replacement.ok) {
                const result = await prepareDocumentShare({ id, kind });
                if (result.ok) {
                  setData(result.data);
                  setEmailAddress(result.data.email ?? "");
                  setPhoneNumber(result.data.phone ?? "");
                  setNeedsReplacement(false);
                  setMessage("");
                } else setMessage(result.message);
              } else setMessage(replacement.error.message);
            } catch {
              setMessage("Could not replace the link.");
            } finally {
              setBusy(false);
            }
          }}
        >
          Replace older link
        </button>
      )}
      {revisionPath && (
        <a className="btn secondary" href={revisionPath}>
          Update estimate
        </a>
      )}
      <p role="status">{message}</p>
    </div>
  );
}
