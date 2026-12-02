"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { HOLD_REASONS } from "@/lib/shop-workflow";
import type { JobHold as Hold } from "@/domain/shop-workflow";
import { setJobHoldAction } from "@/server/actions/shop-workflow";
import { useActionHydration } from "./action-hydration";

export function JobHold({
  jobId,
  initial,
  readOnly,
  asOf,
}: {
  jobId: string;
  initial?: Hold;
  readOnly: boolean;
  asOf: string;
}) {
  const ready = useActionHydration(),
    router = useRouter();
  const [reason, setReason] = useState(initial?.reason ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(crypto.randomUUID());
  const [now, setNow] = useState(asOf);
  useEffect(() => {
    const id = setInterval(() => setNow(new Date().toISOString()), 60000);
    return () => clearInterval(id);
  }, []);
  const minutes = initial?.reason
    ? Math.max(
        0,
        Math.floor((Date.parse(now) - Date.parse(initial.since)) / 60000),
      )
    : 0;
  return (
    <section className="card" aria-label="Job hold">
      <h2>{initial?.reason ? HOLD_REASONS[initial.reason] : "Work status"}</h2>
      {initial?.reason && (
        <p role="status">
          Waiting {Math.floor(minutes / 60)}h {minutes % 60}m · {initial.note}
        </p>
      )}
      {!readOnly && (
        <details>
          <summary>
            {initial?.reason ? "Change or clear hold" : "Put this job on hold"}
          </summary>
          <form
            data-ux-ready={ready}
            onSubmit={async (e) => {
              e.preventDefault();
              if (!ready || busy) return;
              setBusy(true);
              try {
                const r = await setJobHoldAction({
                  jobId,
                  reason: reason || null,
                  note,
                  clientRequestId: request.current,
                });
                setMessage(r.ok ? r.data.message : r.error.message);
                if (r.ok) {
                  request.current = crypto.randomUUID();
                  router.refresh();
                }
              } catch {
                setMessage("Hold was not saved. Please try again.");
              } finally {
                setBusy(false);
              }
            }}
          >
            <fieldset className="hydration-fields" disabled={!ready || busy}>
              <label>
                Hold reason
                <select
                  aria-label="Hold reason"
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value as typeof reason);
                    request.current = crypto.randomUUID();
                  }}
                >
                  <option value="">No hold — work can continue</option>
                  {Object.entries(HOLD_REASONS).map(([k, v]) => (
                    <option value={k} key={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Internal note
                <input
                  aria-label="Internal note"
                  maxLength={1000}
                  required={reason === "other"}
                  value={note}
                  onChange={(e) => {
                    setNote(e.target.value);
                    request.current = crypto.randomUUID();
                  }}
                />
              </label>
              <button className="btn secondary" disabled={busy}>
                {busy ? "Saving…" : "Save work status"}
              </button>
            </fieldset>
            <p role="status">{message}</p>
          </form>
        </details>
      )}
    </section>
  );
}
