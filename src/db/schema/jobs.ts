import {
  foreignKey,
  integer,
  jsonb,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { app, tenantColumns } from "./common";
import { customer, vehicle, asset } from "./m2";
export const jobRecord = app.table(
  "job",
  {
    ...tenantColumns(),
    customerId: uuid("customer_id").notNull(),
    vehicleId: uuid("vehicle_id"),
    serviceAssetId: uuid("service_asset_id"),
    advisorUserId: uuid("advisor_user_id"),
    title: text("title").notNull(),
    versionId: uuid("version_id").notNull(),
    costedAt: timestamp("costed_at", { withTimezone: true }).notNull(),
    data: jsonb("data").notNull(),
    // Set when the shop cancels the RO; history stays, lists skip it.
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    // Shop-wide RO number (1001, 1002, ...), set by the database on insert.
    roNumber: integer("ro_number").notNull(),
  },
  (t) => [
    unique().on(t.businessId, t.id),
    foreignKey({
      columns: [t.businessId, t.customerId],
      foreignColumns: [customer.businessId, customer.id],
    }),
    foreignKey({
      columns: [t.businessId, t.customerId, t.vehicleId],
      foreignColumns: [vehicle.businessId, vehicle.customerId, vehicle.id],
    }),
    foreignKey({
      columns: [t.businessId, t.customerId, t.serviceAssetId],
      foreignColumns: [asset.businessId, asset.customerId, asset.id],
    }),
  ],
);
