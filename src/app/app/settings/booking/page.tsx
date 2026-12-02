import { bookingSlotOverview } from "@/domain/booking-slots";
import { getBusinessProfile } from "@/domain/business-profile";
import { formatShopDateTime } from "@/lib/timezone";
import {
  publishBookingSlotsAction,
  closeBookingSlotAction,
  decideBookingReservationAction,
} from "@/server/actions/booking-slots";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { CopyLink } from "@/components/copy-link";
import { HydratedMain } from "@/components/hydrated-main";
import { withTenant } from "@/db/tenant";
import { bookingSlug } from "@/domain/booking";
import { setBookingAction } from "@/server/actions/booking";
import { requireOwnerView } from "@/server/views/shop";

export default async function BookingSettingsPage() {
  const s = await requireOwnerView("/app/settings/booking");
  const slug = await withTenant(s.businessId, s.actor, (tx) => bookingSlug(tx));
  const overview =
    s.role === "owner"
      ? await withTenant(s.businessId, s.actor, bookingSlotOverview)
      : { slots: [], pending: [] };
  const profile = await withTenant(s.businessId, s.actor, getBusinessProfile);
  const format = (at: Date) => formatShopDateTime(at, profile.timezone);
  const readOnly = s.actor.type === "support";
  return (
    <HydratedMain id="main-content" tabIndex={-1}>
      <p>
        <Link href="/app/settings">← Settings</Link>
      </p>
      <h1>Online booking</h1>
      <p className="muted">
        Put this link on your website, Google profile and social pages. Publish
        the times you can accept. Customers choose a time, and you confirm the
        visit below. Calendar conflicts are hidden; appointments without an end
        time reserve one hour.
      </p>
      {overview.pending.length > 0 && (
        <section className="card">
          <h2>Times awaiting your confirmation</h2>
          {overview.pending.map((r) => (
            <article className="card" key={r.id}>
              <h3>{r.display_name}</h3>
              <p>{format(r.starts_at)}</p>
              <Link href={`/app/customers/${r.customer_id}`}>
                Open customer and contact details
              </Link>
              {!readOnly && (
                <>
                  <ActionForm
                    action={decideBookingReservationAction}
                    hidden={{ reservationId: r.id, decision: "confirm" }}
                    submitLabel="Confirm appointment"
                    successText="Added to the calendar."
                  />
                  <ActionForm
                    action={decideBookingReservationAction}
                    hidden={{ reservationId: r.id, decision: "decline" }}
                    submitLabel="Decline requested time"
                    confirm="Decline this time? Contact the customer to arrange another time."
                  />
                </>
              )}
            </article>
          ))}
        </section>
      )}
      {slug && !readOnly && (
        <section className="card">
          <h2>Publish available times</h2>
          <p>
            Times use {profile.timezone}. Publish consecutive slots for the
            hours you can accept online appointments.
          </p>
          <ActionForm
            action={publishBookingSlotsAction}
            submitLabel="Publish booking times"
            variant="primary"
          >
            <label htmlFor="booking-start">First available time</label>
            <input
              id="booking-start"
              type="datetime-local"
              name="startsAt"
              required
            />
            <label htmlFor="booking-duration">Minutes per visit</label>
            <input
              id="booking-duration"
              type="number"
              name="durationMinutes"
              min="15"
              max="480"
              defaultValue="60"
              required
            />
            <label htmlFor="booking-count">Number of consecutive times</label>
            <input
              id="booking-count"
              type="number"
              name="count"
              min="1"
              max="16"
              defaultValue="1"
              required
            />
          </ActionForm>
        </section>
      )}
      {overview.slots.length > 0 && (
        <section className="card">
          <h2>Published times</h2>
          {overview.slots
            .filter((r) => r.active)
            .map((r) => (
              <div className="card" key={r.id}>
                <p>
                  {format(r.starts_at)} – {format(r.ends_at)}
                </p>
                {!readOnly && (
                  <ActionForm
                    action={closeBookingSlotAction}
                    hidden={{ slotId: r.id }}
                    submitLabel="Remove from public availability"
                  />
                )}
              </div>
            ))}
        </section>
      )}
      {slug ? (
        <section className="card" aria-label="Your booking link">
          <h2>Your booking link</h2>
          <CopyLink
            path={`/book/${slug}`}
            label="Copy booking link"
            title="Book a visit"
          />
          <p>
            <Link href={`/book/${slug}`} target="_blank">
              Open your booking page
            </Link>
          </p>
          {!readOnly && (
            <ActionForm
              action={setBookingAction}
              hidden={{ on: "false" }}
              submitLabel="Turn off booking link"
              variant="danger"
              confirm="Turn off the booking link? The old link stops working."
            />
          )}
        </section>
      ) : (
        !readOnly && (
          <ActionForm
            action={setBookingAction}
            hidden={{ on: "true" }}
            submitLabel="Create my booking link"
            variant="primary"
          />
        )
      )}
    </HydratedMain>
  );
}
