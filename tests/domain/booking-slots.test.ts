import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { withTenant } from "@/db/tenant";
import { setBooking, requestBooking } from "@/domain/booking";
import {
  bookingSlotOverview,
  decideBookingReservation,
  publishBookingSlots,
  readBookingSlots,
} from "@/domain/booking-slots";
import { localDateKey, addLocalDays } from "@/lib/timezone";
import { meta, seedTenant } from "../helpers/fixtures";

it("reserves an actual available time once, then confirms it into the calendar", async () => {
  const t = await seedTenant("Slots", { withStaff: true });
  const run = <T>(fn: Parameters<typeof withTenant<T>>[2]) =>
    withTenant(t.businessId, t.owner.actor, fn);
  const { slug } = await run((tx) => setBooking(tx, meta(), true));
  const startsAt =
    addLocalDays(localDateKey(new Date(), "America/Chicago"), 3) + "T09:00";
  await run((tx) =>
    publishBookingSlots(tx, meta(), {
      startsAt,
      durationMinutes: 60,
      count: 2,
    }),
  );
  const slots = await readBookingSlots(slug!);
  expect(slots).toHaveLength(2);
  const request = {
    firstName: "Taylor",
    lastName: "Booking",
    phone: "+12105550144",
    slotId: slots[0].id,
    clientRequestId: randomUUID(),
  };
  const [one, two] = await Promise.all([
    requestBooking(slug!, request, null),
    requestBooking(slug!, request, null),
  ]);
  expect(one.id).toBe(two.id);
  expect(await readBookingSlots(slug!)).toHaveLength(1);
  await expect(
    requestBooking(slug!, { ...request, clientRequestId: randomUUID() }, null),
  ).rejects.toThrow(/time/);
  expect((await run(bookingSlotOverview)).pending).toHaveLength(1);
  await run((tx) => decideBookingReservation(tx, meta(), one.id, "confirm"));
  expect((await run(bookingSlotOverview)).pending).toHaveLength(0);
  expect(await readBookingSlots(slug!)).toHaveLength(1);
  await run((tx) => decideBookingReservation(tx, meta(), one.id, "confirm"));
  await expect(
    withTenant(t.businessId, t.staff!.actor, (tx) =>
      publishBookingSlots(tx, meta(), {
        startsAt,
        durationMinutes: 60,
        count: 1,
      }),
    ),
  ).rejects.toThrow();
  await run((tx) => setBooking(tx, meta(), false));
  expect(await readBookingSlots(slug!)).toEqual([]);
});
