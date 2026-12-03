"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { startClockAction, stopClockAction } from "@/server/actions/job-profit";
import { useActionHydration } from "./action-hydration";
export function JobClock({
  jobId,
  running,
  timeZone = "UTC",
}: {
  jobId?: string;
  running: { jobId: string; startedAt: string } | null;
  timeZone?: string;
}) {
  const ready = useActionHydration(),
    router = useRouter();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const request = useRef(crypto.randomUUID());
  return (
    <section className="card" aria-label="Job time clock" data-ux-ready={ready}>
      <h2>{running ? "Job clock is running" : "Track time on this job"}</h2>
      {running && (
        <p>
          <Link href={`/app/jobs?job=${running.jobId}`}>
            Open the job being timed
          </Link>
          . Started{" "}
          <time dateTime={running.startedAt}>
            {new Date(running.startedAt).toLocaleTimeString("en-US", {
              hour: "numeric",
              minute: "2-digit",
              timeZone,
              timeZoneName: "short",
            })}
          </time>
          .
        </p>
      )}
      <div className="row">
        {jobId && running?.jobId !== jobId && (
          <button
            type="button"
            className="btn secondary"
            disabled={!ready || busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await startClockAction({
                  jobId,
                  clientRequestId: request.current,
                });
                setMessage(r.ok ? "Job clock started." : r.error.message);
                if (r.ok) {
                  request.current = crypto.randomUUID();
                  router.refresh();
                }
              } catch {
                setMessage("Could not confirm the clock started.");
              } finally {
                setBusy(false);
              }
            }}
          >
            {running ? "Switch clock to this job" : "Start job clock"}
          </button>
        )}
        {running && (
          <button
            type="button"
            className="btn secondary"
            disabled={!ready || busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await stopClockAction({
                  clientRequestId: request.current,
                });
                setMessage(r.ok ? "Job clock stopped." : r.error.message);
                if (r.ok) {
                  request.current = crypto.randomUUID();
                  router.refresh();
                }
              } catch {
                setMessage("Could not confirm the clock stopped.");
              } finally {
                setBusy(false);
              }
            }}
          >
            Stop job clock
          </button>
        )}
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
