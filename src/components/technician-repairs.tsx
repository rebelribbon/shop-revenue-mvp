"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { RepairState } from "@/domain/technician-repairs";
import {
  saveAutomotiveRepairLineAction,
  saveAutomotiveRepairQaAction,
  finishAutomotiveRepairAction,
} from "@/server/actions/automotive-repairs";
import { useMediaTransfers } from "./media-transfers";
import { MediaUploader } from "./media-uploader";
import { useActionHydration } from "./action-hydration";

export function TechnicianRepairs({
  jobId,
  versionId,
  customerId,
  vehicleId,
  lines,
  initial,
  complete,
}: {
  jobId: string;
  versionId: string;
  customerId: string;
  vehicleId?: string;
  lines: { id: string; description: string }[];
  initial?: RepairState;
  complete: boolean;
}) {
  const ready = useActionHydration(),
    router = useRouter();
  const transfers = useMediaTransfers();
  const [repairs, setRepairs] = useState(initial?.lines ?? {});
  const [qa, setQa] = useState(initial?.qualityCheck ?? false),
    [notes, setNotes] = useState(initial?.postRepairNotes ?? "");
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const request = useRef(crypto.randomUUID());
  return (
    <section
      className="card"
      aria-label="Approved repairs"
      data-ux-ready={ready}
    >
      <h2>Do the approved work</h2>
      <p>
        Only work approved on the customer’s current signed estimate is shown.
      </p>
      {lines.map((line) => {
        const r = repairs[line.id] ?? {
          started: false,
          done: false,
          notes: "",
        };
        return (
          <form
            className="card"
            key={line.id}
            onChange={() => {
              request.current = crypto.randomUUID();
            }}
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              setBusy(true);
              try {
                const result = await saveAutomotiveRepairLineAction({
                  jobId,
                  versionId,
                  lineId: line.id,
                  ...r,
                  clientRequestId: request.current,
                });
                setMessage(
                  result.ok ? result.data.message : result.error.message,
                );
                if (result.ok) {
                  request.current = crypto.randomUUID();
                  router.refresh();
                }
              } catch {
                setMessage("Repair notes were not saved. Try again.");
              } finally {
                setBusy(false);
              }
            }}
          >
            <fieldset
              className="hydration-fields"
              disabled={!ready || busy || complete}
            >
              <h3>{line.description}</h3>
              <label>
                <input
                  type="checkbox"
                  checked={r.started}
                  onChange={(e) =>
                    setRepairs((s) => ({
                      ...s,
                      [line.id]: {
                        ...r,
                        started: e.target.checked,
                        done: e.target.checked && r.done,
                      },
                    }))
                  }
                />
                Started
              </label>
              <label>
                Work performed
                <textarea
                  aria-label="Work performed"
                  maxLength={2000}
                  value={r.notes}
                  onChange={(e) =>
                    setRepairs((s) => ({
                      ...s,
                      [line.id]: { ...r, notes: e.target.value },
                    }))
                  }
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={r.done}
                  onChange={(e) =>
                    setRepairs((s) => ({
                      ...s,
                      [line.id]: { ...r, done: e.target.checked },
                    }))
                  }
                />
                Repair complete
              </label>
              <button className="btn secondary">Save repair progress</button>
            </fieldset>
          </form>
        );
      })}
      {!complete && (
        <form
          onChange={() => {
            request.current = crypto.randomUUID();
          }}
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            if (transfers.pending) {
              setMessage("Wait for photo and video uploads to finish.");
              return;
            }
            setBusy(true);
            try {
              const saved = await saveAutomotiveRepairQaAction({
                jobId,
                versionId,
                qualityCheck: qa,
                postRepairNotes: notes,
                clientRequestId: request.current,
              });
              if (!saved.ok) {
                setMessage(saved.error.message);
                return;
              }
              const result = await finishAutomotiveRepairAction({
                jobId,
                versionId,
                clientRequestId: crypto.randomUUID(),
              });
              setMessage(
                result.ok ? result.data.message : result.error.message,
              );
              if (result.ok) {
                request.current = crypto.randomUUID();
                router.refresh();
              }
            } catch {
              setMessage(
                "Completion was not confirmed. Your entries are kept.",
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <fieldset className="hydration-fields" disabled={!ready || busy}>
            <label>
              <input
                type="checkbox"
                checked={qa}
                required
                onChange={(e) => setQa(e.target.checked)}
              />
              Quality check complete
            </label>
            <label>
              Final checks and post-repair notes
              <textarea
                aria-label="Final checks and post-repair notes"
                value={notes}
                maxLength={2000}
                required
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
            <button className="btn primary">
              Finish repairs & notify advisor
            </button>
          </fieldset>
        </form>
      )}
      {complete && (
        <p role="status">
          Repair work is complete. Your advisor can prepare the invoice.
        </p>
      )}
      <details>
        <summary>Add an after-repair photo (optional)</summary>
        <MediaUploader
          jobId={jobId}
          customerId={customerId}
          vehicleId={vehicleId}
          defaultTag="after"
        />
      </details>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
