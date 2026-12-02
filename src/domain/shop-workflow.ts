import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { activity } from "@/db/schema";
import type { TenantTx } from "@/db/tenant";
import { AppError, notFound } from "@/lib/errors";
import {
  HOLD_REASONS,
  holdInput,
  shopWorkflowInput,
  type ShopWorkflow,
} from "@/lib/shop-workflow";
import { assertOwner } from "./membership";
import { audit, recordActivity, type RequestMeta } from "./records";
import { getJob } from "./jobs";

export async function getShopWorkflow(tx: TenantTx): Promise<ShopWorkflow> {
  const r = await tx.execute(
    sql`select workflow_settings from app.business where id=${tx.businessId}`,
  );
  return shopWorkflowInput.parse(r.rows[0]?.workflow_settings ?? {});
}
export async function saveShopWorkflow(
  tx: TenantTx,
  meta: RequestMeta,
  input: ShopWorkflow,
) {
  await assertOwner(tx);
  const value = shopWorkflowInput.parse(input);
  await tx.execute(
    sql`update app.business set workflow_settings=${JSON.stringify(value)}::jsonb where id=${tx.businessId}`,
  );
  await audit(tx, meta, {
    action: "shop.workflow_settings_updated",
    targetType: "business",
    targetId: tx.businessId,
    after: value,
  });
  return { message: "Parts pricing and customer-page details saved." };
}
export type JobHold = {
  reason: keyof typeof HOLD_REASONS | null;
  note: string;
  since: string;
};
export async function jobHolds(tx: TenantTx, ids: string[]) {
  if (!ids.length) return new Map<string, JobHold>();
  const rows = await tx
    .selectDistinctOn([activity.subjectId], {
      id: activity.subjectId,
      data: activity.data,
      at: activity.occurredAt,
    })
    .from(activity)
    .where(
      and(
        eq(activity.businessId, tx.businessId),
        eq(activity.subjectType, "job"),
        eq(activity.kind, "job.hold_changed"),
        inArray(activity.subjectId, ids),
      ),
    )
    .orderBy(activity.subjectId, desc(activity.occurredAt), desc(activity.id));
  return new Map(
    rows.map((r) => [
      r.id,
      {
        ...(r.data as Pick<JobHold, "reason" | "note">),
        since:
          typeof (r.data as { startedAt?: unknown }).startedAt === "string"
            ? (r.data as { startedAt: string }).startedAt
            : r.at.toISOString(),
      },
    ]),
  );
}
export async function setJobHold(
  tx: TenantTx,
  meta: RequestMeta,
  input: unknown,
) {
  const i = holdInput.parse(input);
  if (tx.actor.type !== "user")
    throw new AppError(
      "FORBIDDEN",
      "Only a shop team member can change a hold.",
    );
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${i.jobId},0))`,
  );
  if (!(await getJob(tx, i.jobId))) throw notFound("That job");
  const prior = (await jobHolds(tx, [i.jobId])).get(i.jobId);
  if (prior?.reason === i.reason && prior.note === i.note)
    return { message: "Hold is already saved." };
  await recordActivity(tx, {
    kind: "job.hold_changed",
    subjectType: "job",
    subjectId: i.jobId,
    summary: i.reason
      ? HOLD_REASONS[i.reason]
      : "Hold cleared; work can continue",
    data: {
      reason: i.reason,
      note: i.note,
      startedAt:
        i.reason && prior?.reason === i.reason
          ? prior.since
          : new Date().toISOString(),
    },
    recordedAtNow: true,
  });
  await audit(tx, meta, {
    action: "job.hold_changed",
    targetType: "job",
    targetId: i.jobId,
    before: prior,
    after: i,
  });
  return {
    message: i.reason
      ? "Hold saved. The waiting time is shown on the job."
      : "Hold cleared.",
  };
}
