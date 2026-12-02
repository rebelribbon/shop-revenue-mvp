-- An RO can be cancelled (for example, to start over) while its history,
-- estimates and signatures stay on record. Cancelled ROs leave lists, boards
-- and task inboxes. Money records are untouched: invoiced ROs cannot cancel.
ALTER TABLE app.job ADD COLUMN cancelled_at timestamptz;
--> statement-breakpoint
ALTER TABLE app.job ADD COLUMN cancel_reason text CHECK (cancel_reason IS NULL OR length(cancel_reason) BETWEEN 1 AND 1000);
--> statement-breakpoint
GRANT UPDATE(cancelled_at, cancel_reason) ON app.job TO app_user;
