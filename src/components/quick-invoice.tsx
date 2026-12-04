"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { issueInvoiceAction } from "@/server/actions/invoices";
import { useActionHydration } from "./action-hydration";

// Bills the signed, completed work in one step, due on receipt, then opens the
// invoice where payment is taken. Due dates and terms stay on the full form.
export function QuickInvoiceButton({
  versionId,
  amountLabel,
}: {
  versionId: string;
  amountLabel: string;
}) {
  const ready = useActionHydration();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef(crypto.randomUUID());
  return (
    <div className="ro-quick-invoice" data-ux-ready={ready}>
      <button
        type="button"
        className="btn primary"
        disabled={!ready || pending}
        onClick={async () => {
          setPending(true);
          setMessage("");
          try {
            const result = await issueInvoiceAction({
              versionId,
              dueOn: "",
              terms: "Due on receipt.",
              clientRequestId: request.current,
            });
            if (!result.ok) {
              setMessage(result.error.message);
              return;
            }
            router.push(
              `/app/invoices?invoiceId=${(result.data as { id: string }).id}`,
            );
          } catch {
            setMessage("The invoice was not created. Try again.");
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? "Preparing invoice…" : `Prepare invoice · ${amountLabel}`}
      </button>
      <p className="muted">
        Due on receipt.{" "}
        <Link href={`/app/invoices?new=1&versionId=${versionId}`}>
          Set a due date or terms instead
        </Link>
      </p>
      {message && (
        <p role="alert" className="notice error">
          {message}
        </p>
      )}
    </div>
  );
}
