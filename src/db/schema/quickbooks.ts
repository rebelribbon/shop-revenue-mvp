import { text, timestamp, uuid, unique } from "drizzle-orm/pg-core";
import { app, tenantColumns } from "./common";
import { user } from "./tenancy";
export const quickbooksConnection = app.table(
  "quickbooks_connection",
  {
    ...tenantColumns(),
    realmId: text("realm_id").notNull(),
    environment: text("environment").notNull(),
    companyName: text("company_name").notNull(),
    tokensCiphertext: text("tokens_ciphertext").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    refreshExpiresAt: timestamp("refresh_expires_at", {
      withTimezone: true,
    }).notNull(),
    lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
    refreshLockId: uuid("refresh_lock_id"),
    refreshLockUntil: timestamp("refresh_lock_until", { withTimezone: true }),
  },
  (t) => [unique().on(t.businessId, t.id), unique().on(t.businessId)],
);
export const quickbooksOAuthAttempt = app.table(
  "quickbooks_oauth_attempt",
  {
    ...tenantColumns(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => user.id),
    stateHash: text("state_hash").notNull().unique(),
    environment: text("environment").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
  },
  (t) => [unique().on(t.businessId, t.id)],
);
