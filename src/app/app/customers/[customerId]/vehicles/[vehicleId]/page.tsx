import { jobReference } from "@/lib/job-reference";
import { jobNumbers } from "@/domain/jobs";
import { HydratedMain } from "@/components/hydrated-main";
import { CopyTextButton } from "@/components/copy-text-button";
import { Notes, Readings } from "@/components/memory";
import { listNotes, listReadings } from "@/domain/memory";
import { recordMileageAction } from "@/server/actions/memory";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { VehicleFields } from "@/components/vehicle-fields";
import { withTenant } from "@/db/tenant";
import { getVehicle } from "@/domain/customers";
import { listCustomerJobs } from "@/domain/customer-profile";
import { jobStatusLabels, statusTone } from "@/lib/job-status";
import {
  archiveVehicleAction,
  updateVehicleAction,
} from "@/server/actions/customers";
import { requireShopSession } from "@/server/views/shop";
import { Recommendations } from "@/components/recommendations";
import { listRecommendations } from "@/domain/money-finder";
import { business } from "@/db/schema";
import { eq } from "drizzle-orm";
import { localDateKey } from "@/lib/timezone";

export default async function VehicleDetailPage(props: {
  params: Promise<{ customerId: string; vehicleId: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const { customerId, vehicleId } = await props.params;
  const s = await requireShopSession(
    `/app/customers/${customerId}/vehicles/${vehicleId}`,
  );
  const [v, notes, readings, customerJobs] = await withTenant(
    s.businessId,
    s.actor,
    (tx) =>
      Promise.all([
        getVehicle(tx, customerId, vehicleId),
        listNotes(tx, customerId, vehicleId),
        listReadings(tx, vehicleId),
        listCustomerJobs(tx, customerId),
      ]),
  );
  const { view: requestedView } = await props.searchParams;
  const view =
    requestedView === "edit" || requestedView === "service"
      ? requestedView
      : "overview";
  const vehicleJobs = customerJobs.filter((job) => job.vehicleId === vehicleId);
  const activeJobs = vehicleJobs.filter(
    (job) =>
      !["paid", "closed", "completed", "canceled", "cancelled"].includes(
        job.status,
      ),
  );
  const previousJobs = vehicleJobs.filter((job) => !activeJobs.includes(job));
  const statusLabels = jobStatusLabels("automotive");
  const base = `/app/customers/${customerId}/vehicles/${vehicleId}`;
  const label =
    [v.year, v.make, v.model, v.trim].filter(Boolean).join(" ") || "Vehicle";
  const extra = await withTenant(s.businessId, s.actor, async (tx) => ({
    rows: await listRecommendations(tx, vehicleId),
    numbers: await jobNumbers(tx, { customerId }),
    zone: (
      await tx.select().from(business).where(eq(business.id, s.businessId))
    )[0].timezone,
  }));
  return (
    <HydratedMain id="main-content" tabIndex={-1}>
      <p>
        <Link href={`/app/customers/${customerId}?view=assets`}>
          ← Customer
        </Link>
      </p>
      <h1>{label}</h1>
      <nav className="section-tabs" aria-label="Vehicle sections">
        {(
          [
            ["overview", "Overview"],
            ["service", "Service & notes"],
            ["edit", "Edit vehicle"],
          ] as const
        ).map(([key, title]) => (
          <Link
            key={key}
            href={`${base}?view=${key}`}
            aria-current={view === key ? "page" : undefined}
          >
            {title}
          </Link>
        ))}
      </nav>
      {view === "overview" && (
        <>
          <Link
            className="btn primary"
            data-page-primary
            href={`/app/jobs?customerId=${customerId}&vehicleId=${vehicleId}`}
          >
            + New RO
          </Link>
          <section className="card" aria-label="Current repair orders">
            <h2>Current Work</h2>
            <p className="muted">Open repair orders for this vehicle only.</p>
            {activeJobs.length ? (
              <ul className="row-list">
                {activeJobs.map((job) => (
                  <li key={job.id}>
                    <Link href={`/app/jobs?job=${job.id}`}>
                      <span className="row-main">
                        <strong>{job.title}</strong>
                        <span className="muted">
                          {jobReference(
                            job.id,
                            true,
                            extra.numbers.get(job.id),
                          )}{" "}
                          · {job.createdAt.toLocaleDateString("en-US")}
                        </span>
                      </span>
                      <span className={statusTone(job.status)}>
                        {statusLabels[job.status]}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No open repair orders for this vehicle.</p>
            )}
          </section>
          <section className="card" aria-label="Vehicle service history">
            <h2>Previous Service History</h2>
            <p className="muted">
              Historical repair orders linked to this vehicle.
            </p>
            {previousJobs.length ? (
              <ul className="row-list">
                {previousJobs.map((job) => (
                  <li key={job.id}>
                    <Link href={`/app/jobs?job=${job.id}`}>
                      <span className="row-main">
                        <strong>{job.title}</strong>
                        <span className="muted">
                          {jobReference(
                            job.id,
                            true,
                            extra.numbers.get(job.id),
                          )}{" "}
                          · {job.createdAt.toLocaleDateString("en-US")}
                        </span>
                      </span>
                      <span className={statusTone(job.status)}>
                        {statusLabels[job.status]}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">
                No completed repair-order history for this vehicle.
              </p>
            )}
          </section>
          <section className="card">
            <h2>Vehicle details</h2>
            <dl>
              <dt>VIN</dt>
              <dd className="identifier-with-copy">
                <span>{v.vin || "Not recorded"}</span>
                {v.vin && <CopyTextButton value={v.vin} label="Copy VIN" />}
              </dd>
              <dt>Plate</dt>
              <dd>{v.plate || "Not recorded"}</dd>
              <dt>Mileage</dt>
              <dd>
                {v.mileage === null
                  ? "Not recorded"
                  : v.mileage.toLocaleString()}
              </dd>
            </dl>
            {v.notes && <p>{v.notes}</p>}
            <div className="money-actions">
              <Link
                href={`/app/schedule?new=1&customerId=${customerId}&vehicleId=${vehicleId}`}
              >
                Book visit
              </Link>
              <Link href={`${base}?view=edit`}>Update vehicle details</Link>
            </div>
          </section>
        </>
      )}
      {view === "edit" && (
        <>
          <div className="card">
            <ActionForm
              variant="primary"
              action={updateVehicleAction}
              hidden={{ customerId, vehicleId }}
              submitLabel="Save vehicle"
              successText="Vehicle updated."
            >
              <VehicleFields initial={v} />
            </ActionForm>
            <ActionForm
              action={archiveVehicleAction}
              hidden={{ customerId, vehicleId }}
              submitLabel="Archive vehicle"
              variant="danger"
              confirm="Archive this vehicle? Its history stays attached to the customer."
            />
          </div>
        </>
      )}
      {view === "service" && (
        <>
          <div className="card">
            <h2>Record mileage</h2>
            <ActionForm
              action={recordMileageAction}
              hidden={{ customerId, vehicleId }}
              submitLabel="Record mileage"
            >
              <label htmlFor="reading">Odometer (miles)</label>
              <input
                id="reading"
                name="value"
                type="number"
                min={0}
                max={3000000}
                step={1}
                required
              />
            </ActionForm>
          </div>
          <Readings readings={readings} />
          <Recommendations
            timezone={extra.zone}
            vehicle={v}
            rows={extra.rows}
            today={localDateKey(new Date(), extra.zone)}
            readOnly={s.actor.type === "support"}
          />
          <Notes customerId={customerId} vehicleId={vehicleId} notes={notes} />
        </>
      )}
    </HydratedMain>
  );
}
