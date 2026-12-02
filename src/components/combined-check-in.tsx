"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { checkInAction } from "@/server/actions/check-in";
import { useActionHydration } from "./action-hydration";
import type { JobInput } from "@/domain/jobs";
import type { JobOptions } from "./job-editor";

export function CombinedCheckIn({
  options,
  advisors,
  techs,
  currentUserId,
  manager,
  initial = {},
  defaultMode,
}: {
  options: JobOptions;
  advisors: { userId: string; name: string }[];
  techs: { userId: string; name: string }[];
  currentUserId: string;
  manager: boolean;
  initial?: Partial<JobInput>;
  defaultMode: "full" | "quick" | "skip";
}) {
  const ready = useActionHydration(),
    router = useRouter();
  const [customer, setCustomer] = useState(initial.customerId ?? "");
  const [vehicle, setVehicle] = useState(initial.vehicleId ?? "");
  const [newCustomer, setNewCustomer] = useState(false);
  const [newVehicle, setNewVehicle] = useState(!initial.vehicleId);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const request = useRef(crypto.randomUUID());
  const fixed = !!initial.sourceAppointmentId;
  const own = options.vehicles.filter((v) => v.customerId === customer);
  return (
    <form
      className="card stack"
      data-ux-ready={ready}
      onChange={() => {
        if (!busy) request.current = crypto.randomUUID();
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ready || busy) return;
        const f = Object.fromEntries(new FormData(e.currentTarget));
        setBusy(true);
        setMessage("");
        try {
          const r = await checkInAction({
            ...(newCustomer
              ? {
                  newCustomer: {
                    firstName: String(f.firstName),
                    lastName: String(f.lastName),
                    phone: String(f.phone),
                    email: String(f.email),
                  },
                }
              : { customerId: customer }),
            ...(newCustomer || newVehicle
              ? {
                  newVehicle: {
                    year: f.year ? Number(f.year) : null,
                    make: String(f.make),
                    model: String(f.model),
                    vin: String(f.vin),
                    plate: String(f.plate),
                  },
                }
              : { vehicleId: vehicle }),
            concerns: String(f.concerns),
            mileageIn: f.mileage ? Number(f.mileage) : null,
            advisorUserId: String(f.advisor),
            technicianUserId: String(f.technician) || null,
            approvedInspection: true,
            inspectionMode: String(f.inspectionMode),
            sourceRecoveryItemId: initial.sourceRecoveryItemId,
            sourceContactActivityId: initial.sourceContactActivityId,
            sourceAppointmentId: initial.sourceAppointmentId,
            clientRequestId: request.current,
          });
          if (!r.ok) {
            setMessage(
              r.error.message +
                (r.error.fields
                  ? " " + Object.values(r.error.fields).join(" ")
                  : ""),
            );
            return;
          }
          router.push(`/app/jobs?job=${r.data.id}`);
          router.refresh();
        } catch {
          setMessage(
            "Check-in could not be confirmed. Your entries are kept; try again.",
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset className="hydration-fields" disabled={!ready || busy}>
        <h2>Check in a vehicle</h2>
        {!fixed && (
          <label>
            <input
              type="checkbox"
              checked={newCustomer}
              onChange={(e) => {
                setNewCustomer(e.target.checked);
                if (e.target.checked) setNewVehicle(true);
              }}
            />
            Add a new customer here
          </label>
        )}
        {newCustomer ? (
          <>
            <label>
              First name
              <input
                name="firstName"
                maxLength={100}
                autoComplete="given-name"
                required
              />
            </label>
            <label>
              Last name
              <input
                name="lastName"
                maxLength={100}
                autoComplete="family-name"
              />
            </label>
            <label>
              Phone (optional)
              <input name="phone" type="tel" autoComplete="tel" />
            </label>
            <label>
              Email (optional)
              <input
                name="email"
                type="email"
                maxLength={254}
                autoComplete="email"
              />
            </label>
          </>
        ) : (
          <label>
            Customer
            <select
              value={customer}
              required
              disabled={fixed}
              onChange={(e) => {
                setCustomer(e.target.value);
                setVehicle("");
                setNewVehicle(
                  !options.vehicles.some(
                    (v) => v.customerId === e.target.value,
                  ),
                );
              }}
            >
              <option value="">Choose customer</option>
              {options.customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {!newCustomer && !fixed && (
          <label>
            <input
              type="checkbox"
              checked={newVehicle}
              onChange={(e) => setNewVehicle(e.target.checked)}
            />
            Add a new vehicle here
          </label>
        )}
        {newVehicle || newCustomer ? (
          <fieldset className="card">
            <legend>Vehicle</legend>
            <label>
              Year (optional)
              <input name="year" type="number" min="1886" max="2200" />
            </label>
            <label>
              Make
              <input name="make" maxLength={100} required />
            </label>
            <label>
              Model
              <input name="model" maxLength={100} required />
            </label>
            <label>
              VIN (optional)
              <input name="vin" maxLength={17} autoCapitalize="characters" />
            </label>
            <label>
              Plate (optional)
              <input name="plate" maxLength={20} autoCapitalize="characters" />
            </label>
          </fieldset>
        ) : (
          <label>
            Vehicle
            <select
              value={vehicle}
              required
              disabled={fixed}
              onChange={(e) => setVehicle(e.target.value)}
            >
              <option value="">Choose vehicle</option>
              {own.map((v) => (
                <option key={v.id} value={v.id}>
                  {[v.year, v.make, v.model].filter(Boolean).join(" ")}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Customer concerns / reason for visit
          <textarea
            name="concerns"
            rows={3}
            maxLength={2000}
            required
            defaultValue={initial.concerns}
          />
        </label>
        <label>
          Mileage in (optional)
          <input
            name="mileage"
            type="number"
            min="0"
            max="3000000"
            defaultValue={initial.mileageIn ?? ""}
          />
        </label>
        <label>
          Inspection checklist
          <select name="inspectionMode" defaultValue={defaultMode}>
            <option value="full">Full inspection — 40 points</option>
            <option value="quick">Quick inspection — 10 points</option>
            <option value="skip">Diagnosis only — skip checklist</option>
          </select>
        </label>
        <p>
          Skipped checks are disclosed to the customer. Results start unchecked.
        </p>
        <label>
          Service advisor
          <select
            name="advisor"
            defaultValue={initial.advisorUserId ?? currentUserId}
            required
            disabled={!manager}
          >
            {advisors.map((a) => (
              <option key={a.userId} value={a.userId}>
                {a.name}
                {a.userId === currentUserId ? " (me)" : ""}
              </option>
            ))}
          </select>
        </label>
        {!manager && (
          <input type="hidden" name="advisor" value={currentUserId} />
        )}
        <label>
          Technician
          <select
            name="technician"
            defaultValue={
              techs.some((t) => t.userId === currentUserId) ? currentUserId : ""
            }
          >
            <option value="">Assign later</option>
            {techs.map((t) => (
              <option key={t.userId} value={t.userId}>
                {t.name}
                {t.userId === currentUserId ? " (me)" : ""}
              </option>
            ))}
          </select>
        </label>
        <button className="btn primary" disabled={busy}>
          {busy ? "Checking in…" : "Create job & assign work"}
        </button>
      </fieldset>
      {message && (
        <p role="alert" className="notice error">
          {message}
        </p>
      )}
    </form>
  );
}
