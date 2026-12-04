"use client";
import { useId, useRef, useState } from "react";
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
  const uid = useId();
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
  const nameOf = (people: { userId: string; name: string }[], id: string) =>
    (people.find((p) => p.userId === id)?.name ?? "") +
    (id === currentUserId ? " (you)" : "");
  const advisorName =
    nameOf(advisors, initial.advisorUserId ?? currentUserId) || "You";
  const techName = techs.some((t) => t.userId === currentUserId)
    ? nameOf(techs, currentUserId)
    : "Assign later";
  const own = options.vehicles.filter((v) => v.customerId === customer);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = options.customers.filter(
    (c) =>
      c.id === customer || !needle || c.name.toLowerCase().includes(needle),
  );
  // Picking a customer with one vehicle picks the vehicle too.
  const pickCustomer = (id: string) => {
    const theirs = options.vehicles.filter((v) => v.customerId === id);
    setCustomer(id);
    setVehicle(theirs.length === 1 ? theirs[0].id : "");
    setNewVehicle(theirs.length === 0);
  };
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
        <div>
          <label htmlFor={`${uid}-customer-concerns-reason-for-v`}>
            What’s the car here for?
          </label>
          <textarea
            id={`${uid}-customer-concerns-reason-for-v`}
            name="concerns"
            rows={3}
            maxLength={2000}
            required
            defaultValue={initial.concerns}
          />
        </div>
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
            <div>
              <label htmlFor={`${uid}-first-name`}>First name</label>
              <input
                id={`${uid}-first-name`}
                name="firstName"
                maxLength={100}
                autoComplete="given-name"
                required
              />
            </div>
            <div>
              <label htmlFor={`${uid}-last-name`}>Last name</label>
              <input
                id={`${uid}-last-name`}
                name="lastName"
                maxLength={100}
                autoComplete="family-name"
              />
            </div>
            <div>
              <label htmlFor={`${uid}-phone-optional`}>Phone (optional)</label>
              <input
                id={`${uid}-phone-optional`}
                name="phone"
                type="tel"
                autoComplete="tel"
              />
            </div>
            <div>
              <label htmlFor={`${uid}-email-optional`}>Email (optional)</label>
              <input
                id={`${uid}-email-optional`}
                name="email"
                type="email"
                maxLength={254}
                autoComplete="email"
              />
            </div>
          </>
        ) : (
          <div>
            {!fixed && options.customers.length > 5 && (
              <>
                <label htmlFor={`${uid}-customer-search`}>Find customer</label>
                <input
                  id={`${uid}-customer-search`}
                  type="search"
                  value={query}
                  placeholder="Type part of a name"
                  autoComplete="off"
                  onChange={(e) => {
                    setQuery(e.target.value);
                    const n = e.target.value.trim().toLowerCase();
                    const hits = n
                      ? options.customers.filter((c) =>
                          c.name.toLowerCase().includes(n),
                        )
                      : [];
                    if (hits.length === 1) pickCustomer(hits[0].id);
                  }}
                />
              </>
            )}
            <label htmlFor={`${uid}-customer`}>Customer</label>
            <select
              id={`${uid}-customer`}
              value={customer}
              required
              disabled={fixed}
              onChange={(e) => pickCustomer(e.target.value)}
            >
              <option value="">
                {needle && !shown.length
                  ? "No customer matches"
                  : "Choose customer"}
              </option>
              {shown.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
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
            <div>
              <label htmlFor={`${uid}-year-optional`}>Year (optional)</label>
              <input
                id={`${uid}-year-optional`}
                name="year"
                type="number"
                min="1886"
                max="2200"
              />
            </div>
            <div>
              <label htmlFor={`${uid}-make`}>Make</label>
              <input id={`${uid}-make`} name="make" maxLength={100} required />
            </div>
            <div>
              <label htmlFor={`${uid}-model`}>Model</label>
              <input
                id={`${uid}-model`}
                name="model"
                maxLength={100}
                required
              />
            </div>
            <div>
              <label htmlFor={`${uid}-vin-optional`}>VIN (optional)</label>
              <input
                id={`${uid}-vin-optional`}
                name="vin"
                maxLength={17}
                autoCapitalize="characters"
              />
            </div>
            <div>
              <label htmlFor={`${uid}-plate-optional`}>Plate (optional)</label>
              <input
                id={`${uid}-plate-optional`}
                name="plate"
                maxLength={20}
                autoCapitalize="characters"
              />
            </div>
          </fieldset>
        ) : (
          <div>
            <label htmlFor={`${uid}-vehicle`}>Vehicle</label>
            <select
              id={`${uid}-vehicle`}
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
          </div>
        )}
        <div>
          <label htmlFor={`${uid}-mileage-in-optional`}>
            Mileage in (optional)
          </label>
          <input
            id={`${uid}-mileage-in-optional`}
            name="mileage"
            type="number"
            min="0"
            max="3000000"
            defaultValue={initial.mileageIn ?? ""}
          />
        </div>
        <fieldset className="chips" aria-label="Inspection checklist">
          <legend>Inspection</legend>
          {(
            [
              ["skip", "Diagnosis only"],
              ["quick", "Quick inspection · 10 points"],
              ["full", "Full inspection · 40 points"],
            ] as const
          ).map(([value, label]) => (
            <label key={value}>
              <input
                type="radio"
                name="inspectionMode"
                value={value}
                defaultChecked={defaultMode === value}
              />
              {label}
            </label>
          ))}
        </fieldset>
        <p>
          Skipped checks are disclosed to the customer. Results start unchecked.
        </p>
        {/* Assignments are prefilled; one line the owner can change. */}
        <details className="checkin-team">
          <summary>
            Advisor: {advisorName} · Technician: {techName} · Change
          </summary>
          <div>
            <label htmlFor={`${uid}-service-advisor`}>Service advisor</label>
            <select
              id={`${uid}-service-advisor`}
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
          </div>
          {!manager && (
            <input type="hidden" name="advisor" value={currentUserId} />
          )}
          <div>
            <label htmlFor={`${uid}-technician`}>Technician</label>
            <select
              id={`${uid}-technician`}
              name="technician"
              defaultValue={
                techs.some((t) => t.userId === currentUserId)
                  ? currentUserId
                  : ""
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
          </div>
        </details>
        <button className="btn primary" disabled={busy}>
          {busy ? "Checking in…" : "Create RO & assign work"}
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
