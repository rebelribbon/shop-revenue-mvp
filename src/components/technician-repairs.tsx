"use client";
import { useRef, useState } from "react";
import { showNextStep } from "@/lib/next-step-scroll";
import { useRouter } from "next/navigation";
import type { RepairState } from "@/domain/technician-repairs";
import { lineName, repairGroups } from "@/lib/repair-groups";
import {
  saveAutomotiveRepairGroupAction,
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
  finishLabel = "Finish repairs & notify advisor",
}: {
  jobId: string;
  versionId: string;
  customerId: string;
  vehicleId?: string;
  lines: {
    id: string;
    description: string;
    kind: "part" | "labor";
    quantity: number;
    totalCents: number;
  }[];
  initial?: RepairState;
  complete: boolean;
  // When the same person is advisor and tech there's nobody to notify.
  finishLabel?: string;
}) {
  const ready = useActionHydration(),
    router = useRouter();
  const transfers = useMediaTransfers();
  const [repairs, setRepairs] = useState(initial?.lines ?? {});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const groups = repairGroups(lines);
  const firstOpen = groups.find(
    (group) => !group.lines.every((line) => repairs[line.id]?.done),
  )?.id;
  const allDone =
    lines.length > 0 && lines.every((line) => repairs[line.id]?.done);
  async function saveGroup(lineIds: string[], done: boolean, notes: string) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await saveAutomotiveRepairGroupAction({
        jobId,
        versionId,
        lineIds,
        done,
        notes,
        clientRequestId: crypto.randomUUID(),
      });
      if (!result.ok) {
        setMessage(result.error.message);
        return;
      }
      setRepairs((current) => ({
        ...current,
        ...Object.fromEntries(
          lineIds.map((id) => [
            id,
            {
              started: true,
              done,
              notes: notes.trim() || (done ? "Completed as approved." : ""),
            },
          ]),
        ),
      }));
      setMessage(result.data.message);
      router.refresh();
    } catch {
      setMessage("That repair was not saved. Try again.");
    } finally {
      setBusy(false);
    }
  }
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
      {groups.map((group) => {
        const done = group.lines.every((line) => repairs[line.id]?.done);
        const notes =
          drafts[group.id] ??
          group.lines.map((line) => repairs[line.id]?.notes).find(Boolean) ??
          "";
        return (
          <section
            className="card ro-repair-task"
            key={group.id}
            aria-label={group.label}
          >
            <h3>
              {done ? "✓ " : ""}
              {group.label}
            </h3>
            <ul className="muted">
              {group.lines.map((line) => (
                <li key={line.id}>
                  {lineName(line, group)}
                  {line.kind === "part" && line.quantity !== 1
                    ? ` × ${line.quantity}`
                    : ""}
                </li>
              ))}
            </ul>
            <fieldset
              className="hydration-fields"
              disabled={!ready || busy || complete}
            >
              {!done && (
                <>
                  <label htmlFor={`repair-notes-${group.id}`}>
                    Notes (optional)
                  </label>
                  <textarea
                    id={`repair-notes-${group.id}`}
                    maxLength={2000}
                    rows={2}
                    value={notes}
                    placeholder="Anything the advisor should know"
                    onChange={(e) =>
                      setDrafts((d) => ({ ...d, [group.id]: e.target.value }))
                    }
                  />
                </>
              )}
              <button
                type="button"
                className={
                  group.id === firstOpen ? "btn primary" : "btn secondary"
                }
                data-ux-utility={done ? "true" : undefined}
                onClick={() =>
                  void saveGroup(
                    group.lines.map((line) => line.id),
                    !done,
                    notes,
                  )
                }
              >
                {done ? "Undo — not done yet" : "Mark this repair done"}
              </button>
            </fieldset>
          </section>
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
                postRepairNotes: notes.trim(),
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
                showNextStep();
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
              Final check done (road test, torque, fluids, no warning lights)
            </label>
            <label htmlFor={`repair-final-${jobId}`}>
              Final notes (optional)
            </label>
            <textarea
              id={`repair-final-${jobId}`}
              value={notes}
              maxLength={2000}
              rows={2}
              onChange={(e) => setNotes(e.target.value)}
            />
            {!allDone && <p className="muted">Mark every repair done first.</p>}
            <button
              className={allDone ? "btn primary" : "btn secondary"}
              disabled={!allDone}
            >
              {finishLabel}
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
