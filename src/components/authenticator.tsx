"use client";
import { useActionHydration } from "./action-hydration";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { enrollAuthenticator, verifyAuthenticator } from "@/server/actions/mfa";
export function Authenticator({
  factors,
  next,
  verified,
  canRemember = false,
}: {
  factors: { id: string; name: string }[];
  next: string;
  verified: boolean;
  canRemember?: boolean;
}) {
  const [factorId, setFactor] = useState(factors[0]?.id ?? ""),
    [qr, setQr] = useState(""),
    [secret, setSecret] = useState(""),
    [uri, setUri] = useState(""),
    [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  const ready = useActionHydration();
  const router = useRouter();
  return (
    <section className="card" data-ux-ready={ready}>
      <h1>{verified ? "Authenticator verified" : "Verify your sign-in"}</h1>
      <p>
        Use an authenticator app you control. Keep access to that app; contact
        support if it is lost.
      </p>
      {verified ? (
        <button
          className="btn primary"
          onClick={() => {
            router.push(next);
            router.refresh();
          }}
        >
          Continue to workspace
        </button>
      ) : (
        <>
          {!factorId && (
            <button
              className="btn primary"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  try {
                    const r = await enrollAuthenticator();
                    if (!r.ok) setMessage(r.message);
                    else {
                      setFactor(r.factorId);
                      setQr(r.qrCode);
                      setSecret(r.secret);
                      setUri(r.uri);
                    }
                  } catch {
                    setMessage(
                      "Authenticator setup is unavailable. Try again.",
                    );
                  }
                })
              }
            >
              Set up authenticator
            </button>
          )}
          {qr && (
            <>
              <p>
                On this phone, open your authenticator or copy the setup key. On
                another device, scan the QR code.
              </p>
              {/* The QR contains an enrollment secret. Never send it to an external image service. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                width={220}
                height={220}
                alt="Authenticator enrollment QR code"
                src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr)}`}
              />
              {uri && (
                <a className="btn secondary" href={uri}>
                  Open authenticator app
                </a>
              )}
              <p>
                Or enter this setup key manually in your authenticator
                (time-based).
              </p>
              <code style={{ overflowWrap: "anywhere" }}>{secret}</code>
              <button
                type="button"
                className="btn secondary"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(secret);
                    setMessage(
                      "Setup key copied. Paste it into your authenticator.",
                    );
                  } catch {
                    setMessage("Select and copy the setup key manually.");
                  }
                }}
              >
                Copy setup key
              </button>
              <button
                type="button"
                className="btn secondary"
                onClick={() => {
                  setFactor("");
                  setQr("");
                  setSecret("");
                  setUri("");
                  setMessage(
                    "Start a new setup if you could not finish the previous one.",
                  );
                }}
              >
                Restart setup
              </button>
            </>
          )}
          {factorId && (
            <form
              data-ux-ready={ready}
              onSubmit={(e) => {
                e.preventDefault();
                const code = String(
                  new FormData(e.currentTarget).get("code") ?? "",
                );
                const rememberDevice =
                  new FormData(e.currentTarget).get("rememberDevice") === "on";
                start(async () => {
                  try {
                    const r = await verifyAuthenticator({
                      factorId,
                      code,
                      rememberDevice,
                    });
                    if (!r.ok) setMessage(r.message);
                    else {
                      setQr("");
                      setSecret("");
                      setUri("");
                      router.push(next);
                      router.refresh();
                    }
                  } catch {
                    setMessage(
                      "Verification is unavailable. Your code was not saved.",
                    );
                  }
                });
              }}
            >
              <fieldset className="hydration-fields" disabled={!ready}>
                {factors.length > 1 && (
                  <label>
                    Authenticator
                    <select
                      aria-label="Authenticator"
                      value={factorId}
                      onChange={(e) => setFactor(e.target.value)}
                    >
                      {factors.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label htmlFor="mfa-code">Authenticator code</label>
                <input
                  id="mfa-code"
                  name="code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                />
                {canRemember && (
                  <label>
                    <input type="checkbox" name="rememberDevice" /> Remember
                    this device for 30 days (staff and technician access)
                  </label>
                )}
                <button className="btn primary" disabled={pending}>
                  {pending ? "Verifying…" : "Verify authenticator"}
                </button>
              </fieldset>
            </form>
          )}
        </>
      )}
      <p role="status">{message}</p>
      <form action="/auth/sign-out" method="post">
        <fieldset className="hydration-fields" disabled={!ready}>
          <button className="btn secondary">Sign out</button>
        </fieldset>
      </form>
    </section>
  );
}
