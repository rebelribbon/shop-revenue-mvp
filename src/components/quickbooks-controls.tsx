"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { manageQuickBooksAction } from "@/server/actions/quickbooks";
import { useActionHydration } from "./action-hydration";
export function QuickBooksControls({
  configured,
  connected,
}: {
  configured: boolean;
  connected: boolean;
}) {
  const ready = useActionHydration(),
    router = useRouter();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [confirm, setConfirm] = useState(false);
  async function run(operation: "connect" | "check" | "disconnect") {
    if (!ready || busy) return;
    if (operation === "disconnect" && !confirm) {
      setConfirm(true);
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const r = await manageQuickBooksAction(operation);
      if (r.ok) {
        if (r.data.url) {
          window.location.assign(r.data.url);
          return;
        }
        setMessage(r.data.message);
        router.refresh();
      } else setMessage(r.error.message);
    } catch {
      setMessage("Could not confirm the QuickBooks request. Try again.");
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }
  return (
    <div className="stack" data-ux-ready={ready}>
      {confirm && (
        <p>
          Revoke this shop’s QuickBooks connection? Existing records in both
          apps remain available.
        </p>
      )}
      <div className="money-actions">
        {connected ? (
          <>
            <button
              className="btn primary"
              disabled={!ready || busy || !configured}
              onClick={() => void run("check")}
            >
              Check connection
            </button>
            <button
              className="btn secondary"
              disabled={!ready || busy || !configured}
              onClick={() => void run("disconnect")}
            >
              {confirm ? "Yes, disconnect QuickBooks" : "Disconnect QuickBooks"}
            </button>
            {confirm && (
              <button
                className="btn secondary"
                onClick={() => setConfirm(false)}
              >
                Keep connected
              </button>
            )}
          </>
        ) : (
          <button
            className="btn primary"
            disabled={!ready || busy || !configured}
            onClick={() => void run("connect")}
          >
            {busy ? "Opening QuickBooks…" : "Connect to QuickBooks"}
          </button>
        )}
      </div>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
