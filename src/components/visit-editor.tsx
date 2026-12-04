"use client";
import { useActionHydration } from "./action-hydration";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CustomerPicker } from "./customer-picker";
import type { JobOptions } from "./job-editor";
import { createAppointmentAction } from "@/server/actions/appointments";
import { titleCase } from "@/lib/title-case";

const onlyTarget = (
  rows: readonly { id: string; customerId: string }[],
  customerId?: string,
) => {
  const matching = rows.filter((row) => row.customerId === customerId);
  return matching.length === 1 ? matching[0].id : "";
};
export function VisitEditor({
  options,
  auto,
  initial,
  source,
}: {
  options: JobOptions;
  auto: boolean;
  initial: {
    customerId?: string;
    vehicleId?: string;
    serviceAssetId?: string;
    day: string;
    startsAt?: string;
    reason?: string;
  };
  source: { sourceRecoveryItemId?: string; sourceContactActivityId?: string };
}) {
  const [customer, setCustomer] = useState(initial.customerId ?? ""),
    [customerName, setCustomerName] = useState(
      () =>
        options.customers.find((c) => c.id === initial.customerId)?.name ?? "",
    ),
    [vehicle, setVehicle] = useState(
      () =>
        initial.vehicleId ??
        (auto ? onlyTarget(options.vehicles, initial.customerId) : ""),
    ),
    [asset, setAsset] = useState(
      () =>
        initial.serviceAssetId ??
        (!auto ? onlyTarget(options.serviceAssets, initial.customerId) : ""),
    ),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const ready = useActionHydration();
  const router = useRouter();
  return (
    <form
      data-ux-ready={ready}
      className="card"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const f = new FormData(e.currentTarget);
        const startsAt = String(f.get("startsAt") ?? "");
        try {
          const r = await createAppointmentAction({
            ...source,
            customerId: customer,
            vehicleId: auto ? vehicle : "",
            serviceAssetId: auto ? "" : asset,
            startsAt,
            reason: String(f.get("reason") ?? ""),
            notes: String(f.get("notes") ?? ""),
            clientRequestId: requestId,
          });
          if (r.ok) {
            setRequestId(crypto.randomUUID());
            router.push(`/app/schedule?week=${startsAt.slice(0, 10)}&booked=1`);
            router.refresh();
          } else setMessage(r.error.message);
        } catch {
          setMessage("Could not book the visit. Your entries are kept.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset className="hydration-fields" disabled={!ready}>
        <h2>Visit details</h2>
        <CustomerPicker
          options={options.customers}
          value={customer}
          onChange={(id, name) => {
            setCustomer(id);
            setCustomerName(
              name ?? options.customers.find((c) => c.id === id)?.name ?? "",
            );
            setVehicle(auto ? onlyTarget(options.vehicles, id) : "");
            setAsset(auto ? "" : onlyTarget(options.serviceAssets, id));
          }}
        />
        <label htmlFor="visit-target">
          {auto ? "Vehicle (optional)" : "Property / equipment (optional)"}
        </label>
        <select
          id="visit-target"
          value={auto ? vehicle : asset}
          onChange={(e) => {
            if (auto) setVehicle(e.target.value);
            else setAsset(e.target.value);
          }}
        >
          <option value="">
            {auto ? "No vehicle selected" : "No property / equipment selected"}
          </option>
          {auto
            ? options.vehicles
                .filter((v) => v.customerId === customer)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {[v.year, v.make, v.model].filter(Boolean).join(" ") ||
                      "Vehicle"}
                  </option>
                ))
            : options.serviceAssets
                .filter((a) => a.customerId === customer)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName}
                  </option>
                ))}
        </select>
        <label htmlFor="startsAt">Date and time</label>
        <input
          id="startsAt"
          name="startsAt"
          type="datetime-local"
          defaultValue={initial.startsAt ?? `${initial.day}T09:00`}
          required
        />
        <label htmlFor="reason">Reason</label>
        <input
          id="reason"
          name="reason"
          maxLength={200}
          defaultValue={initial.reason}
        />
        <label htmlFor="notes">Notes</label>
        <textarea id="notes" name="notes" maxLength={5000} rows={3} />
        {/* Say exactly who is being booked, right above the button. */}
        <p className="booking-for">
          {customer
            ? `Booking ${customerName || "this customer"}${(() => {
                const v = auto
                  ? options.vehicles.find((x) => x.id === vehicle)
                  : null;
                const a = !auto
                  ? options.serviceAssets.find((x) => x.id === asset)
                  : null;
                const label = v
                  ? [v.year, titleCase(v.make), v.model]
                      .filter(Boolean)
                      .join(" ")
                  : a?.displayName;
                return label ? ` · ${label}` : "";
              })()}`
            : "Choose or add the customer to book."}
        </p>
        <button className="btn primary" disabled={busy || !customer}>
          {busy ? "Booking…" : "Book visit"}
        </button>
        <p role="status">{message}</p>
      </fieldset>
    </form>
  );
}
