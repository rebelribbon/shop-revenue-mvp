"use client";
import { useState } from "react";
import { forgetRememberedDevicesAction } from "@/server/actions/remembered-devices";
import { useActionHydration } from "./action-hydration";
export function ForgetDevices() {
  const ready = useActionHydration();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  return (
    <section className="card" data-ux-ready={ready}>
      <h2>Remembered devices</h2>
      <p>
        Staff can skip the second verification step for 30 days on a device they
        choose to remember. Owners keep their normal verification.
      </p>
      <button
        className="btn secondary"
        disabled={!ready || busy}
        onClick={async () => {
          setBusy(true);
          try {
            setMessage((await forgetRememberedDevicesAction()).message);
          } catch {
            setMessage(
              "Could not remove remembered devices. Sign in again and retry.",
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        Forget my remembered devices
      </button>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
