// Cancelling an RO lets a shop start over. Nothing is deleted: the RO's
// history, estimates and any signatures stay on record. Customer links stop
// working, the RO leaves lists and task inboxes, and money is never touched,
// so an RO with a live invoice must have that invoice voided first.
import { and, eq, isNull } from "drizzle-orm";
import { estimateVersion, invoice, jobRecord } from "@/db/schema";
import type { TenantTx } from "@/db/tenant";
import { AppError, notFound } from "@/lib/errors";
import { dismissJobHandoff, latestJobHandoff } from "./job-handoffs";
import { canManageTeam, currentMemberRole } from "./membership";
import { audit, recordActivity, type RequestMeta } from "./records";

export async function cancelJob(
  tx: TenantTx,
  meta: RequestMeta,
  input: { jobId: string; reason: string },
) {
  if ((await currentMemberRole(tx)) !== "owner" && !(await canManageTeam(tx)))
    throw new AppError(
      "FORBIDDEN",
      "Only the owner or a shop manager can cancel an RO.",
    );
  const reason = input.reason.trim();
  if (!reason)
    throw new AppError("VALIDATION", "Say why the RO is being cancelled.");
  const [job] = await tx
    .select({ id: jobRecord.id, cancelledAt: jobRecord.cancelledAt })
    .from(jobRecord)
    .where(
      and(
        eq(jobRecord.businessId, tx.businessId),
        eq(jobRecord.id, input.jobId),
      ),
    )
    .for("update");
  if (!job) throw notFound("That RO");
  if (job.cancelledAt)
    return { id: job.id, message: "This RO is already cancelled." };
  const [live] = await tx
    .select({ number: invoice.number })
    .from(invoice)
    .where(
      and(
        eq(invoice.businessId, tx.businessId),
        eq(invoice.quoteId, input.jobId),
        isNull(invoice.voidedAt),
      ),
    )
    .limit(1);
  if (live)
    throw new AppError(
      "INVALID_TRANSITION",
      `Invoice #${live.number} is still open on this RO. Void it (after reversing any payments) before cancelling.`,
    );
  const now = new Date();
  await tx
    .update(jobRecord)
    .set({ cancelledAt: now, cancelReason: reason.slice(0, 1000) })
    .where(
      and(
        eq(jobRecord.businessId, tx.businessId),
        eq(jobRecord.id, input.jobId),
      ),
    );
  // Customer links stop working; signed versions keep their evidence.
  await tx
    .update(estimateVersion)
    .set({ revokedAt: now })
    .where(
      and(
        eq(estimateVersion.businessId, tx.businessId),
        eq(estimateVersion.quoteId, input.jobId),
        isNull(estimateVersion.revokedAt),
      ),
    );
  await dismissJobHandoff(tx, input.jobId, "RO cancelled");
  await recordActivity(tx, {
    kind: "job.cancelled",
    subjectType: "job",
    subjectId: input.jobId,
    summary: `RO cancelled: ${reason.slice(0, 200)}`,
    data: { reason },
    recordedAtNow: true,
  });
  await audit(tx, meta, {
    action: "job.cancelled",
    targetType: "job",
    targetId: input.jobId,
    after: { reason },
  });
  return { id: input.jobId, message: "RO cancelled." };
}

/** Clears a stale "Assigned RO" task without doing the step. */
export async function dismissJobTask(
  tx: TenantTx,
  meta: RequestMeta,
  input: { jobId: string },
) {
  const data = await latestJobHandoff(tx, input.jobId);
  if (!data) return { message: "That task is already cleared." };
  const manager =
    (await currentMemberRole(tx)) === "owner" || (await canManageTeam(tx));
  if (!manager && data.recipientUserId !== tx.actor.id)
    throw new AppError("FORBIDDEN", "That task belongs to someone else.");
  await dismissJobHandoff(tx, input.jobId, "dismissed by the shop");
  await audit(tx, meta, {
    action: "job.handoff_dismissed",
    targetType: "job",
    targetId: input.jobId,
    after: { stage: data.stage },
  });
  return {
    message:
      "Task dismissed. The RO is unchanged; open it any time from Repair orders.",
  };
}
