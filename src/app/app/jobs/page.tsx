import { visitJobs } from "@/domain/appointments";
import { releaseAutomotiveRoAction } from "@/server/actions/automotive-release";
import { getShopWorkflow, jobHolds } from "@/domain/shop-workflow";
import { JobHold } from "@/components/job-hold";
import { HOLD_REASONS } from "@/lib/shop-workflow";
import { LogContactButton } from "@/components/correspondence";
import { RecordSection, WorkCard } from "@/components/record-section";
import { CustomerContactActions } from "@/components/customer-contact-actions";
import { TextDraftLink } from "@/components/text-draft-link";
import { CopyTextButton } from "@/components/copy-text-button";
import { groupWork } from "@/lib/work-sections";
import { FileUploader } from "@/components/file-uploader";
import { jobReference } from "@/lib/job-reference";
import { JOB_FILE_CATEGORIES } from "@/domain/documents";
import { sendDocumentAction } from "@/server/actions/documents";
import { FileCabinet } from "@/components/file-cabinet";
import { DocumentShare } from "@/components/document-share";
import { RoProposalProgress } from "@/components/ro-proposal-progress";
import { AdvisorProposalTracking } from "@/components/advisor-proposal-tracking";
import { RoDocumentPrepare } from "@/components/ro-document-prepare";
import type { CabinetItem } from "@/domain/documents";
import { estimateTotals } from "@/lib/estimate-tax";
import { resolveAuthorizationPolicy } from "@/domain/shop-authorization";
import { RoCheckIn } from "@/components/ro-check-in";
import { earlierDeclinedWork } from "@/domain/declined-work";
import { RoCheckinEditor } from "@/components/ro-checkin-editor";
import { CombinedCheckIn } from "@/components/combined-check-in";
import { TechnicianRepairs } from "@/components/technician-repairs";
import { getTechnicianRepairs } from "@/domain/technician-repairs";
import { JobClock } from "@/components/job-clock";
import { getInspectionMediaRequirements } from "@/domain/inspection-media-settings";
import { jobCabinet, listTemplates } from "@/domain/documents";
import { getDocumentShare } from "@/domain/document-sharing";
import { AppError } from "@/lib/errors";
import { openShareToken } from "@/lib/share-token";
import { customer as customerTable } from "@/db/schema";
import { z } from "zod";
import { MediaUploader } from "@/components/media-uploader";
import { MediaGallery } from "@/components/media-gallery";
import { listMedia } from "@/domain/job-media";
import { jobMedia as jobMediaTable } from "@/db/schema";
import { headsUpNotes, listNotes } from "@/domain/memory";
import { addNoteAction } from "@/server/actions/memory";
import { ActionForm } from "@/components/action-form";
import { cancelJobAction } from "@/server/actions/jobs";
import { cadenceText, untilText } from "@/lib/service-plans";
import { HydratedMain } from "@/components/hydrated-main";
import { listCommonJobs } from "@/domain/common-jobs";
import { authorizedCents, loadJobWorkflows } from "@/domain/job-workflow";
import {
  JOB_FILTERS,
  isFocusFilter,
  JOB_STATUSES,
  jobFilter,
  jobStatus,
  jobStatusLabels,
  statusTone,
} from "@/lib/job-status";
import { JobWorkflow } from "@/components/job-workflow";
import {
  isAutomotive,
  recurringFirst,
  workspaceLabels,
} from "@/lib/business-types";
import { localDateKey } from "@/lib/timezone";
import { notFound, redirect } from "next/navigation";
import { getBusinessProfile } from "@/domain/business-profile";
import { and, eq, desc, inArray, sql } from "drizzle-orm";
import {
  activity,
  appointment,
  estimateVersion,
  recommendation,
} from "@/db/schema";
import { EstimatePublisher } from "@/components/estimate-publisher";
import Link from "next/link";
import { calculateJob } from "@/domain/job-costing";
import { jobInput } from "@/domain/jobs";
import { loadPipeline, STAGES, type StageKey } from "@/domain/pipeline";
import { jobProfit, myClock } from "@/domain/job-profit";
import { jobAssignees, listTechs, listAdvisors } from "@/domain/assignments";
import { assignedAdvisorForJob } from "@/domain/job-handoffs";
import { partCatalog } from "@/domain/parts";
import { jobDeposit } from "@/domain/deposits";
import { startDepositAction } from "@/server/actions/deposits";
import {
  assignJobAction,
  assignAdvisorAction,
} from "@/server/actions/assignments";
import { getInspection } from "@/domain/inspections";
import { withInspectionRecommendations } from "@/lib/inspection-estimate";
import { InspectionForm } from "@/components/inspection-form";
import { RoCosts } from "@/components/ro-costs";
import { QuickInvoiceButton } from "@/components/quick-invoice";
import { startClockAction, stopClockAction } from "@/server/actions/job-profit";
import { withTenant } from "@/db/tenant";
import { listAppointmentChoices } from "@/domain/appointments";
import { getJob, listAllJobs } from "@/domain/jobs";
import { JobEditor } from "@/components/job-editor";
import { RoEstimateBuilder } from "@/components/ro-estimate-builder";
import { canManageTeam } from "@/domain/membership";
import { RoStageSummary } from "@/components/ro-stage-summary";
import { requireShopSession } from "@/server/views/shop";

const followUpPath = (jobId: string) => `/app/tasks?add=1&jobId=${jobId}`;

export default async function JobsPage({
  searchParams,
}: {
  searchParams: Promise<{
    edit?: string;
    job?: string;
    new?: string;
    full?: string;
    saved?: string;
    q?: string;
    stage?: string;
    show?: string;
    sort?: string;
    customerId?: string;
    vehicleId?: string;
    serviceAssetId?: string;
    sourceRecoveryItemId?: string;
    sourceContactActivityId?: string;
    sourceAppointmentId?: string;
    fromMedia?: string;
    add?: string;
    tab?: string;
    share?: string;
    view?: string;
    tech?: string;
    mode?: string;
    page?: string;
    requote?: string;
  }>;
}) {
  const {
    edit,
    job,
    new: creating,
    full,
    saved,
    q,
    stage,
    show,
    sort,
    customerId,
    vehicleId,
    serviceAssetId,
    sourceRecoveryItemId,
    sourceContactActivityId,
    sourceAppointmentId,
    fromMedia,
    add,
    tab: requestedTab,
    share,
    view,
    tech,
    mode,
    page: requestedPage,
    requote,
  } = await searchParams;
  const boardView = view === "board" && !edit && !job && !creating;
  const s = await requireShopSession("/app/jobs");
  const canFollowUp = s.actor.type === "user" && s.role !== "technician";
  // Owners can wear both hats without creating a second login. Technician
  // mode is explicitly selected and restricted to ROs assigned to that owner.
  const ownerAsTechnician =
    s.role === "owner" && s.actor.type === "user" && mode === "technician";
  const technicianWorkspace = s.role === "technician" || ownerAsTechnician;
  // Technicians see only the jobs they're on; the same rule applies to an
  // owner intentionally viewing the technician workspace.
  const techOnly =
    technicianWorkspace && s.actor.type === "user"
      ? (s.actor.id ?? undefined)
      : undefined;
  const data = await withTenant(s.businessId, s.actor, async (tx) => {
    const wanted = edit ?? job;
    const allowed =
      !wanted ||
      !techOnly ||
      (await jobAssignees(tx, [wanted])).get(wanted) === techOnly;
    const page = {
      selected: wanted && allowed ? await getJob(tx, wanted) : null,
      profile: await getBusinessProfile(tx),
      workflowSettings: await getShopWorkflow(tx),
      inspectionSettings: await getInspectionMediaRequirements(tx),
      repairState: wanted
        ? (await getTechnicianRepairs(tx, [wanted])).get(wanted)
        : undefined,
      commonJobs: await listCommonJobs(tx),
      options: await listAppointmentChoices(tx),
      jobs:
        wanted || creating || customerId
          ? []
          : await listAllJobs(tx, q ?? "", techOnly),
      pipeline: boardView ? await loadPipeline(tx) : null,
      recommendations: await tx
        .select({
          id: recommendation.id,
          description: recommendation.description,
          vehicleId: recommendation.vehicleId,
          customerId: recommendation.customerId,
          serviceAssetId: estimateVersion.serviceAssetId,
        })
        .from(recommendation)
        .leftJoin(
          estimateVersion,
          and(
            eq(estimateVersion.businessId, recommendation.businessId),
            eq(estimateVersion.id, recommendation.sourceVersionId),
          ),
        )
        .where(eq(recommendation.businessId, tx.businessId))
        .limit(1000),
      // A visit that already has an RO opens that RO, never a second check-in.
      existingVisitRo:
        sourceAppointmentId && !job
          ? ((await visitJobs(tx, [sourceAppointmentId])).get(
              sourceAppointmentId,
            )?.jobId ?? null)
          : null,
      sourceAppointment: sourceAppointmentId
        ? (
            await tx
              .select()
              .from(appointment)
              .where(
                and(
                  eq(appointment.businessId, tx.businessId),
                  eq(appointment.id, sourceAppointmentId),
                ),
              )
          )[0]
        : undefined,
    };
    const holds = await jobHolds(tx, [
      ...new Set([...page.jobs.map((j) => j.id), ...(wanted ? [wanted] : [])]),
    ]);
    const selectedCustomer = page.selected
      ? (page.selected.data as { customerId?: string }).customerId
      : undefined;
    const [cabinet, [contact], workflows] = await Promise.all([
      page.selected
        ? jobCabinet(tx, page.selected.id, (c) => {
            try {
              return c ? openShareToken(c) : null;
            } catch {
              return null;
            }
          })
        : [],
      selectedCustomer
        ? tx
            .select({
              firstName: customerTable.firstName,
              phone: customerTable.phoneE164,
              email: customerTable.email,
              status: customerTable.status,
              textOff: customerTable.textOptedOutAt,
              emailOff: customerTable.emailOptedOutAt,
              doNotContact: customerTable.doNotContact,
            })
            .from(customerTable)
            .where(
              and(
                eq(customerTable.businessId, tx.businessId),
                eq(customerTable.id, selectedCustomer),
              ),
            )
        : [],
      loadJobWorkflows(tx, [
        ...new Set([
          ...page.jobs.map((j) => j.id),
          ...(page.selected ? [page.selected.id] : []),
        ]),
      ]),
    ]);
    const latest = page.selected
      ? workflows.get(page.selected.id)?.latest?.estimate
      : undefined;
    let estimateDraftPath: string | undefined;
    if (
      canFollowUp &&
      contact?.status === "active" &&
      contact.phone &&
      !contact.textOff &&
      !contact.doNotContact &&
      latest &&
      latest.customerId === selectedCustomer &&
      cabinet.some((item) => item.estimateShareId === latest.id)
    ) {
      try {
        estimateDraftPath = (await getDocumentShare(tx, latest.id, "estimate"))
          .path;
      } catch (error) {
        // Older links can require replacement. Keep sharing available from Docs.
        if (!(error instanceof AppError)) throw error;
      }
    }
    // The open customer estimate, for presenting it on this screen or an iPad.
    let presentPath: string | undefined;
    const latestFlow = page.selected
      ? workflows.get(page.selected.id)?.latest
      : undefined;
    if (s.role !== "technician" && s.actor.type === "user" && latestFlow) {
      try {
        presentPath = (
          await getDocumentShare(tx, latestFlow.estimate.id, "estimate")
        ).path;
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
      }
    }
    return {
      ...page,
      holds,
      asOf: new Date().getTime(),
      cabinet,
      proposalEvents:
        page.selected && s.role !== "technician" && !ownerAsTechnician
          ? await tx
              .select({
                id: activity.id,
                kind: activity.kind,
                data: activity.data,
                summary: activity.summary,
                at: activity.occurredAt,
              })
              .from(activity)
              .where(
                and(
                  eq(activity.businessId, tx.businessId),
                  inArray(activity.kind, [
                    "document.email_submitted",
                    "estimate.customer_opened",
                  ]),
                  sql`${activity.data}->>'jobId' = ${page.selected.id}`,
                ),
              )
              .orderBy(desc(activity.occurredAt))
              .limit(100)
          : [],
      authorizationPolicyReady: page.selected
        ? !!(await resolveAuthorizationPolicy(
            tx,
            page.profile.jurisdictionCode,
          ))
        : false,
      contact,
      estimateDraftPath,
      presentPath,
      workflows,
      templates: page.selected ? await listTemplates(tx) : [],
      jobMedia: page.selected
        ? await listMedia(tx, { jobId: page.selected.id })
        : [],
      fromMedia:
        fromMedia && z.uuid().safeParse(fromMedia).success
          ? (
              await tx
                .select()
                .from(jobMediaTable)
                .where(
                  and(
                    eq(jobMediaTable.businessId, tx.businessId),
                    eq(jobMediaTable.id, fromMedia),
                  ),
                )
            )[0]
          : undefined,
      // Only the estimate builder offers it; technicians never price work.
      earlierDeclined:
        edit && page.selected && selectedCustomer && s.role !== "technician"
          ? await earlierDeclinedWork(tx, {
              jobId: page.selected.id,
              customerId: selectedCustomer,
              vehicleId: (page.selected.data as { vehicleId?: string | null })
                .vehicleId,
            })
          : [],
      jobNotes: selectedCustomer
        ? await listNotes(tx, selectedCustomer, undefined, {
            jobId: page.selected!.id,
          })
        : [],
      headsUp: selectedCustomer
        ? await headsUpNotes(tx, [selectedCustomer])
        : [],
      // Costs and profit: everyone at the front counter, never technicians.
      profit:
        page.selected && s.role !== "technician"
          ? await jobProfit(tx, page.selected.id)
          : null,
      released: page.selected
        ? (
            await tx
              .select({ id: activity.id })
              .from(activity)
              .where(
                and(
                  eq(activity.businessId, tx.businessId),
                  eq(activity.subjectId, page.selected.id),
                  eq(activity.kind, "ro.released"),
                ),
              )
              .limit(1)
          ).length > 0
        : false,
      clock: await myClock(tx),
      deposit: page.selected ? await jobDeposit(tx, page.selected.id) : null,
      techs: await listTechs(tx),
      canManageTeam: await canManageTeam(tx),
      advisors: s.role === "technician" ? [] : await listAdvisors(tx),
      advisorId:
        page.selected && s.role !== "technician"
          ? await assignedAdvisorForJob(tx, page.selected.id)
          : null,
      catalog: edit || creating ? await partCatalog(tx) : [],
      assignee: page.selected
        ? ((await jobAssignees(tx, [page.selected.id])).get(page.selected.id) ??
          null)
        : null,
      inspection: page.selected
        ? await getInspection(tx, page.selected.id)
        : null,
    };
  });
  if (data.existingVisitRo) redirect(`/app/jobs?job=${data.existingVisitRo}`);
  const techName = (id: string) =>
    id === s.actor.id
      ? "Me"
      : (data.techs.find((t) => t.userId === id)?.name ?? "Team member");
  const type = data.profile?.businessType ?? "automotive",
    auto = isAutomotive(type),
    labels = workspaceLabels(type);
  const selected = data.selected;
  const flow = selected ? data.workflows.get(selected.id) : undefined;
  if ((edit || job) && !selected) notFound();
  const editing = !!(
    (edit && !selected?.documentOnly) ||
    creating === "1" ||
    customerId ||
    sourceRecoveryItemId ||
    sourceAppointmentId
  );
  const inspectionFirst =
    auto &&
    !!selected &&
    !selected.documentOnly &&
    jobInput.safeParse(selected.data).data?.inspectionFirst === true;
  const statusLabels = jobStatusLabels(type);
  const statusOf = (id: string) => jobStatus(data.workflows.get(id)!);
  // On the RO itself, a finalized estimate nobody has sent yet must not read
  // as "sent". Lists keep the shared status vocabulary.
  const roStatusLabel = (id: string) => {
    const flow = data.workflows.get(id);
    return flow?.stage === "awaiting" && !flow.sharedEstimate
      ? "Ready to send"
      : statusLabels[statusOf(id)];
  };
  const estimateName = auto ? "estimate" : "bid";
  const shopName = data.profile?.dba || data.profile?.legalName || "the shop";
  const draftPhone =
    canFollowUp &&
    data.contact?.status === "active" &&
    !data.contact.textOff &&
    !data.contact.doNotContact
      ? data.contact.phone
      : null;
  const greeting = data.contact?.firstName
    ? `Hi ${data.contact.firstName},`
    : "Hi,";
  // ?stage=plan (older links) shows recurring jobs.
  const filter = jobFilter(
    show ?? (stage?.startsWith("plan") ? "recurring" : undefined),
  );
  // Switching List ↔ Board keeps what you were looking at.
  const keep = new URLSearchParams({
    ...(filter.key !== "all" ? { show: filter.key } : {}),
    ...(q ? { q } : {}),
    ...(sort ? { sort } : {}),
  }).toString();
  const withKeep = (base: string) =>
    keep ? `${base}${base.includes("?") ? "&" : "?"}${keep}` : base;
  const totalOf = (id: string) => {
    const f = data.workflows.get(id)!;
    return (
      (f.currentInvoice ? f.paidCents + f.balanceCents : undefined) ??
      authorizedCents(f) ??
      0
    );
  };
  const rows = data.jobs
    .filter((j) =>
      (filter.statuses as readonly string[]).includes(statusOf(j.id)),
    )
    .sort((a, b) =>
      sort === "oldest"
        ? a.createdAt.getTime() - b.createdAt.getTime()
        : sort === "status"
          ? JOB_STATUSES.indexOf(statusOf(a.id)) -
            JOB_STATUSES.indexOf(statusOf(b.id))
          : sort === "amount"
            ? totalOf(b.id) - totalOf(a.id)
            : 0,
    );
  const pageCount = Math.max(1, Math.ceil(rows.length / 50));
  const pageNumber = Math.min(
    pageCount,
    Math.max(1, Math.floor(Number(requestedPage) || 1)),
  );
  const visibleRows = rows.slice((pageNumber - 1) * 50, pageNumber * 50);
  const pageHref = (n: number) =>
    `/app/jobs?${new URLSearchParams({ page: String(n), show: filter.key, ...(q ? { q } : {}), ...(sort ? { sort } : {}) })}`;
  const holdNote = (id: string) => {
    const hold = data.holds.get(id);
    if (!hold?.reason) return null;
    const minutes = Math.max(
      0,
      Math.floor((data.asOf - new Date(hold.since).getTime()) / 60000),
    );
    return `${HOLD_REASONS[hold.reason]} · ${minutes >= 1440 ? `${Math.floor(minutes / 1440)}d` : minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`} on hold`;
  };
  const chosenCustomer = data.options.customers.find(
    (c) => c.id === customerId,
  );
  const chosenVehicle = data.options.vehicles.find(
    (v) => v.id === vehicleId && v.customerId === customerId,
  );
  const chosenAsset = data.options.serviceAssets.find(
    (a) =>
      a.id === (serviceAssetId ?? data.sourceAppointment?.serviceAssetId) &&
      a.customerId === customerId,
  );
  const initial = selected
    ? {
        ...jobInput.parse(selected.data),
        jobId: selected.id,
        expectedVersion: selected.version,
      }
    : chosenCustomer
      ? {
          sourceRecoveryItemId:
            sourceRecoveryItemId ??
            data.sourceAppointment?.sourceRecoveryItemId ??
            undefined,
          sourceContactActivityId:
            sourceContactActivityId ??
            data.sourceAppointment?.sourceContactActivityId ??
            undefined,
          sourceAppointmentId,
          customerId: chosenCustomer.id,
          vehicleId: chosenVehicle?.id,
          serviceAssetId: chosenAsset?.id,
          concerns: data.sourceAppointment?.reason ?? undefined,
          title:
            data.fromMedia?.customerId === chosenCustomer.id
              ? (data.fromMedia.caption ?? "").slice(0, 200)
              : "",
          parts: [],
          labor: [],
        }
      : undefined;
  // Populate pricing lines only in the advisor’s estimate draft, after the
  // technician has submitted a complete inspection. Earlier RO stages stay
  // untouched and no quote is priced or published on the technician’s behalf.
  const estimateInitial =
    selected && initial && auto && data.inspection?.complete
      ? withInspectionRecommendations(initial, data.inspection.items)
      : initial;
  const money = (c: number) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
    }).format(c / 100);
  const canChooseInitialTech =
    s.actor.type === "user" && !data.assignee && data.advisorId === s.actor.id;
  const advisorAssignment =
    selected && s.role !== "technician" && s.actor.type !== "support" ? (
      data.canManageTeam ? (
        <div className="tech-pick" key={data.advisorId ?? "advisor-unset"}>
          <ActionForm
            action={assignAdvisorAction}
            hidden={{ jobId: selected.id }}
            submitLabel="Assign advisor"
            variant="secondary"
          >
            <label htmlFor="job-advisor">Service advisor for this RO</label>
            <select
              id="job-advisor"
              name="userId"
              defaultValue={data.advisorId ?? s.actor.id ?? ""}
              required
            >
              <option value="">Choose advisor</option>
              {data.advisors.map((a) => (
                <option value={a.userId} key={a.userId}>
                  {a.name}
                </option>
              ))}
            </select>
          </ActionForm>
          <p className="muted">
            When the inspection is submitted, this advisor receives the Build
            Estimate task.
          </p>
        </div>
      ) : (
        <p className="muted">
          Assigned advisor:{" "}
          {data.advisors.find((a) => a.userId === data.advisorId)?.name ??
            "Not assigned"}
        </p>
      )
    ) : null;
  // Technicians get a dedicated assigned-work workspace. The general RO
  // editor, profit, invoices, estimates, customer administration and
  // advisor-only actions are never rendered for technician sessions.
  // A cancelled RO keeps its history but offers nothing to do except start
  // over.
  if (selected?.cancelledAt) {
    const cancelledInput = jobInput.parse(selected.data);
    return (
      <HydratedMain id="main-content" tabIndex={-1}>
        <h1>Repair order cancelled</h1>
        <div className="notice">
          <p>
            <strong>{selected.title}</strong> was cancelled on{" "}
            {selected.cancelledAt.toLocaleDateString("en-US", {
              timeZone: data.profile?.timezone ?? "America/Chicago",
              dateStyle: "medium",
            })}
            {selected.cancelReason ? `: ${selected.cancelReason}` : "."}
          </p>
          <p className="muted">
            Its estimates, signatures and history stay on record. Customer links
            no longer work.
          </p>
        </div>
        {!technicianWorkspace && (
          <p className="money-actions">
            <Link
              className="btn primary"
              data-ux-primary="true"
              href={`/app/jobs?new=1&customerId=${cancelledInput.customerId}${cancelledInput.vehicleId ? `&vehicleId=${cancelledInput.vehicleId}` : ""}`}
            >
              Start a new RO for this customer
            </Link>
            <Link className="btn secondary" href="/app/jobs">
              Back to repair orders
            </Link>
          </p>
        )}
      </HydratedMain>
    );
  }
  if (technicianWorkspace) {
    const assignedInput = selected ? jobInput.parse(selected.data) : null;
    return (
      <HydratedMain id="main-content" tabIndex={-1}>
        <h1>My technician work</h1>
        <p className="muted">
          Only technician work assigned to your account appears here.
        </p>
        {ownerAsTechnician && (
          <Link
            className="btn secondary"
            href={selected ? `/app/jobs?job=${selected.id}` : "/app/jobs"}
          >
            Return to advisor / owner view
          </Link>
        )}
        {selected ? (
          <>
            <Link
              href={
                ownerAsTechnician ? "/app/jobs?mode=technician" : "/app/jobs"
              }
            >
              ← My assigned ROs
            </Link>
            <JobClock
              timeZone={data.profile.timezone}
              jobId={selected.id}
              running={
                data.clock
                  ? {
                      jobId: data.clock.jobId,
                      startedAt: data.clock.startedAt.toISOString(),
                    }
                  : null
              }
            />
            <JobHold
              asOf={new Date().toISOString()}
              jobId={selected.id}
              initial={data.holds.get(selected.id)}
              readOnly={s.actor.type === "support"}
            />
            <section className="card">
              <h2>{assignedInput?.title || "Repair order"}</h2>
              {(() => {
                const v = data.options.vehicles.find(
                  (o) => o.id === assignedInput?.vehicleId,
                );
                return v ? (
                  <p>
                    <strong>Vehicle:</strong>{" "}
                    {[v.year, v.make, v.model].filter(Boolean).join(" ")}
                  </p>
                ) : null;
              })()}
              {(assignedInput?.concerns ||
                assignedInput?.mileageIn != null) && (
                <div className="ro-check-in" aria-label="Check-in">
                  {assignedInput?.concerns && (
                    <p>
                      <strong>Customer concerns:</strong>{" "}
                      {assignedInput.concerns}
                    </p>
                  )}
                  {assignedInput?.mileageIn != null && (
                    <p>
                      <strong>Miles in:</strong>{" "}
                      {assignedInput.mileageIn.toLocaleString("en-US")}
                    </p>
                  )}
                </div>
              )}
              <p className="muted">
                Inspect each system, add an evidence photo only when you find a
                problem, then record a brief summary and submit to your advisor.
              </p>
              {data.inspection && (
                <InspectionForm
                  key={selected.id}
                  jobId={selected.id}
                  customerId={assignedInput!.customerId}
                  vehicleId={assignedInput!.vehicleId ?? null}
                  serviceAssetId={assignedInput!.serviceAssetId ?? null}
                  initial={data.inspection.items}
                  initialAssessment={data.inspection.assessment}
                  automotive={auto}
                  mediaRequirements={
                    data.profile?.inspectionMediaRequirements ?? {
                      photos: false,
                      videos: false,
                    }
                  }
                  readOnly={
                    s.actor.type === "support" || data.inspection.complete
                  }
                  completed={data.inspection.complete}
                />
              )}
            </section>
            {data.inspection?.complete && flow?.latest?.authorization && (
              <TechnicianRepairs
                key={flow.latest.estimate.id}
                jobId={selected.id}
                versionId={flow.latest.estimate.id}
                customerId={assignedInput!.customerId}
                vehicleId={assignedInput!.vehicleId}
                lines={flow.approved.map((l) => ({
                  id: l.id,
                  description: l.description,
                  kind: l.kind,
                  quantity: l.quantity,
                  totalCents: l.totalCents,
                }))}
                initial={data.repairState}
                complete={flow.work === "completed"}
              />
            )}
            {data.inspection?.complete &&
              // The owner who inspected is usually also the advisor: go
              // straight to pricing instead of back to the work list.
              (ownerAsTechnician && !flow?.latest ? (
                <p className="money-actions">
                  <Link
                    className="btn primary technician-complete-action"
                    data-ux-primary="true"
                    href={`/app/jobs?edit=${selected.id}`}
                  >
                    Price the estimate now
                  </Link>
                  <Link
                    className="btn secondary"
                    href="/app/jobs?mode=technician"
                  >
                    Back to my assigned work
                  </Link>
                </p>
              ) : (
                <Link
                  className="btn primary technician-complete-action"
                  data-ux-primary="true"
                  href={
                    ownerAsTechnician
                      ? "/app/jobs?mode=technician"
                      : "/app/tasks"
                  }
                >
                  Return to my assigned work
                </Link>
              ))}
          </>
        ) : (
          <>
            {data.jobs.length === 0 ? (
              <p>
                No repair orders assigned. You will receive a task when your
                advisor assigns a vehicle.
              </p>
            ) : (
              <ul className="row-list card">
                {data.jobs.map((j) => (
                  <li key={j.id}>
                    <Link
                      href={
                        ownerAsTechnician
                          ? `/app/jobs?job=${j.id}&mode=technician`
                          : `/app/jobs?job=${j.id}`
                      }
                    >
                      <strong>
                        {(j.data as { title?: string }).title || "Repair order"}
                      </strong>
                      <span className="muted"> · Open inspection</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </HydratedMain>
    );
  }
  return (
    <HydratedMain id="main-content" tabIndex={-1}>
      <h1>
        {editing
          ? selected
            ? isAutomotive(type)
              ? "Edit RO"
              : "Edit job"
            : auto
              ? "New RO"
              : labels.newJob
          : isAutomotive(type)
            ? "Repair orders"
            : labels.jobs}
      </h1>

      {editing &&
      selected &&
      inspectionFirst &&
      !data.inspection?.complete &&
      !data.workflows.get(selected.id)?.latest ? (
        <section className="card">
          <h2>Inspection required first</h2>
          <p>
            The technician must submit the inspection before the advisor builds
            the estimate. Assign the technician from this RO.
          </p>
          <Link className="btn primary" href={`/app/jobs?job=${selected.id}`}>
            Return to RO
          </Link>
        </section>
      ) : editing ? (
        <>
          <p>
            <Link
              href={selected ? `/app/jobs?job=${selected.id}` : "/app/jobs"}
            >
              ← Back to{" "}
              {auto
                ? selected
                  ? "RO"
                  : "repair orders"
                : selected
                  ? "job"
                  : "jobs"}
            </Link>
          </p>
          {auto && !selected && full !== "1" ? (
            process.env.AUTOMOTIVE_UNIFIED_DEFAULT === "false" ? (
              customerId ? (
                <RoCheckinEditor
                  options={data.options}
                  advisors={data.advisors}
                  canManage={data.canManageTeam}
                  currentUserId={s.actor.id ?? ""}
                  initial={initial}
                />
              ) : (
                <RoCheckIn
                  customers={data.options.customers}
                  vehicles={data.options.vehicles}
                  techs={data.techs}
                  initial={{
                    customerId: initial?.customerId,
                    vehicleId: initial?.vehicleId,
                    sourceRecoveryItemId: initial?.sourceRecoveryItemId,
                    sourceContactActivityId: initial?.sourceContactActivityId,
                    sourceAppointmentId: initial?.sourceAppointmentId,
                  }}
                />
              )
            ) : (
              <CombinedCheckIn
                key={[customerId, vehicleId, sourceAppointmentId].join(":")}
                options={data.options}
                advisors={data.advisors}
                techs={data.techs}
                manager={data.canManageTeam || s.role === "owner"}
                currentUserId={s.actor.id ?? ""}
                initial={initial}
                defaultMode={data.inspectionSettings.checklistMode ?? "full"}
              />
            )
          ) : auto &&
            selected &&
            data.inspection?.complete &&
            estimateInitial ? (
            <RoEstimateBuilder
              key={selected.version}
              markup={data.workflowSettings.partsMarkup}
              commonJobs={data.commonJobs}
              earlierDeclined={data.earlierDeclined}
              requote={requote === "1"}
              declined={
                flow?.declined
                  .filter((l) => l.kind === "labor")
                  .map((l) => l.description) ?? []
              }
              initial={jobInput.parse(estimateInitial)}
              laborRateCents={data.profile?.laborSellRateCents}
              laborCostCents={data.profile?.laborCostRateCents}
              partsTaxable={data.profile?.partsTaxableDefault}
              findings={{
                concern: estimateInitial.concerns,
                diagnosis: data.inspection.assessment?.diagnosis,
                items: data.inspection.items.flatMap((item) =>
                  item.status === "watch" || item.status === "fix"
                    ? [
                        {
                          label: item.label,
                          status: item.status,
                          note: item.note,
                          recommendedWork: item.recommendedWork,
                        },
                      ]
                    : [],
                ),
              }}
            />
          ) : (
            <JobEditor
              commonJobs={data.commonJobs}
              catalog={data.catalog}
              canSaveCommon={s.role === "owner" && s.actor.type !== "support"}
              laborSellRateCents={data.profile?.laborSellRateCents}
              laborCostRateCents={data.profile?.laborCostRateCents}
              partsTaxableDefault={data.profile?.partsTaxableDefault}
              laborTaxableDefault={data.profile?.laborTaxableDefault}
              businessType={data.profile?.businessType}
              key={
                selected?.version ??
                [
                  customerId,
                  vehicleId,
                  serviceAssetId,
                  sourceRecoveryItemId,
                  sourceContactActivityId,
                  sourceAppointmentId,
                ].join(":")
              }
              options={data.options}
              recommendations={data.recommendations}
              inspectionPricingOnly={
                auto && !!selected && !!data.inspection?.complete
              }
              initial={estimateInitial}
              today={localDateKey(
                new Date(),
                data.profile?.timezone || "America/Chicago",
              )}
              defaultRepeats={recurringFirst(type)}
              attachMediaId={
                data.fromMedia && data.fromMedia.customerId === customerId
                  ? data.fromMedia.id
                  : undefined
              }
            />
          )}
        </>
      ) : selected && mode === "customer" ? (
        (() => {
          const input = jobInput.parse(selected.data);
          const totals = calculateJob(input.parts, input.labor);
          const customerName =
            data.options.customers.find((item) => item.id === input.customerId)
              ?.name ?? "Customer";
          const assetName =
            flow?.latest?.estimate.snapshot.serviceLabel ||
            flow?.latest?.estimate.snapshot.vehicleLabel ||
            "";
          return (
            <section
              className="card"
              aria-label="Customer-facing repair order"
              data-ro-mode="customer"
            >
              <div className="profile-head">
                <div>
                  <p className="muted">
                    Customer-facing view ·{" "}
                    {jobReference(
                      selected.id,
                      isAutomotive(type),
                      selected.roNumber,
                    )}
                  </p>
                  <h2>{selected.title}</h2>
                  <p>
                    {customerName}
                    {assetName ? ` · ${assetName}` : ""}
                    {input.mileageIn != null &&
                      ` · ${input.mileageIn.toLocaleString("en-US")} miles`}
                  </p>
                  {input.concerns && (
                    <p>
                      <strong>Your concerns:</strong> {input.concerns}
                    </p>
                  )}
                </div>
                {flow && (
                  <span className={statusTone(statusOf(selected.id))}>
                    {roStatusLabel(selected.id)}
                  </span>
                )}
              </div>
              <p className="muted">
                Customer prices only. This is a staff presentation view; use the
                estimate workflow to send an official authorization document.
              </p>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Work</th>
                      <th>Quantity / hours</th>
                      <th>Customer price</th>
                    </tr>
                  </thead>
                  <tbody>
                    {input.parts.map((line, i) => (
                      <tr key={`part-${i}`}>
                        <td>{line.description}</td>
                        <td>{line.quantity}</td>
                        <td>
                          {money(
                            Math.round(line.quantity * line.unitPriceCents),
                          )}
                        </td>
                      </tr>
                    ))}
                    {input.labor.map((line, i) => (
                      <tr key={`labor-${i}`}>
                        <td>{line.description}</td>
                        <td>
                          {(line.estimatedHoursHundredths / 100).toFixed(2)}{" "}
                          hours
                        </td>
                        <td>
                          {money(
                            Math.round(
                              (line.estimatedHoursHundredths *
                                line.sellRateCents) /
                                100,
                            ),
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th colSpan={2}>
                        Subtotal before applicable taxes and fees
                      </th>
                      <th>{money(totals.subtotalCents)}</th>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p>
                <Link
                  className="btn secondary"
                  href={`/app/customers/${input.customerId}`}
                >
                  Customer history
                </Link>
              </p>
              <div
                className="ro-view-switch"
                aria-label="Repair order display mode"
              >
                <span>Costs and profit are hidden.</span>
                <Link
                  className="btn secondary"
                  href={`/app/jobs?job=${selected.id}`}
                >
                  Show costs
                </Link>
              </div>
            </section>
          );
        })()
      ) : selected ? (
        (() => {
          const input = jobInput.parse(selected.data),
            t = calculateJob(input.parts, input.labor),
            customerName =
              data.options.customers.find((c) => c.id === input.customerId)
                ?.name ?? "Customer",
            tab =
              requestedTab === "notes" || requestedTab === "timeline"
                ? "history"
                : inspectionFirst && requestedTab === "estimate"
                  ? "files"
                  : [
                        "inspection",
                        "photos",
                        "proposal",
                        "estimate",
                        "files",
                        "history",
                        "details",
                      ].includes(requestedTab ?? "")
                    ? requestedTab!
                    : "work";
          // An automotive RO begins with check-in and technician inspection.
          // Existing published ROs retain their document access.
          const awaitingInspection =
            inspectionFirst && !data.inspection?.complete && !flow?.latest;
          const pricingReady =
            (input.parts.length > 0 || input.labor.length > 0) &&
            input.parts.every(
              (part) =>
                part.description.trim() &&
                part.quantity > 0 &&
                part.unitCostCents !== null,
            ) &&
            input.labor.every(
              (line) =>
                line.description.trim() &&
                (!line.fromInspection ||
                  (line.sellRateCents > 0 && line.costRateCents !== null)),
            );
          const needsEstimateDraft =
            auto &&
            !!data.inspection?.complete &&
            (!flow?.latest || flow.changedSinceEstimate);
          const taxRateForDocuments =
            flow?.currentInvoice?.snapshot.taxBps ??
            data.profile?.taxRateBps ??
            0;
          const draftLines = [
            ...input.parts.map((part, i) => ({
              id: `part-${i}`,
              kind: "part" as const,
              description: part.description,
              quantity: part.quantity,
              unitPriceCents: part.unitPriceCents,
              totalCents: Math.round(part.quantity * part.unitPriceCents),
              taxable:
                part.taxable ?? data.profile?.partsTaxableDefault ?? true,
            })),
            ...input.labor.map((line, i) => ({
              id: `labor-${i}`,
              kind: "labor" as const,
              description: line.description,
              quantity: line.estimatedHoursHundredths / 100,
              unitPriceCents: line.sellRateCents,
              totalCents: Math.round(
                (line.estimatedHoursHundredths * line.sellRateCents) / 100,
              ),
              taxable:
                line.taxable ?? data.profile?.laborTaxableDefault ?? true,
            })),
          ];
          const draftTotals = estimateTotals(draftLines, taxRateForDocuments);
          const documentItems: CabinetItem[] =
            needsEstimateDraft && draftLines.length
              ? [
                  {
                    id: `ro-estimate-draft-${selected.id}`,
                    group: "Created for this job",
                    title: "Customer estimate · Draft",
                    detail: "Not sent · Review before finalizing",
                    at: selected.createdAt,
                    status: "Draft — not sent",
                    href: null,
                    preview: {
                      type: "estimate",
                      customerName,
                      shopName,
                      subject: selected.title,
                      totalCents: draftTotals.totalCents,
                      taxCents: draftTotals.taxCents,
                      lines: draftLines,
                    },
                  },
                  ...data.cabinet,
                ]
              : data.cabinet;
          return (
            <>
              <p>
                <Link href={`/app/customers/${input.customerId}`}>
                  ← {customerName}
                </Link>
              </p>
              {selected.documentOnly && (
                <p className="notice">
                  This older job was recovered from its estimate. Its customer
                  documents and payments are available, but its original parts
                  and labor costs were not recorded. Profit is unknown.
                </p>
              )}
              {saved === "checkin" && (
                <p role="status" className="notice ok">
                  Vehicle checked in.
                </p>
              )}
              {saved === "1" && (
                <p role="status" className="notice ok">
                  {auto && data.inspection?.complete
                    ? "Pricing saved. Review and send the proposal below."
                    : "Repair order saved."}
                </p>
              )}
              {!auto && data.profit && (
                <div
                  className="ro-view-switch"
                  aria-label="Repair order display mode"
                >
                  <Link
                    className="btn secondary"
                    href={`/app/jobs?job=${selected.id}&mode=customer`}
                  >
                    Hide costs (customer view)
                  </Link>
                </div>
              )}
              <article
                className={`card job-profile record-job-profile ${inspectionFirst ? "ro-mobile-focus" : ""}`}
                data-legacy-job-actions={inspectionFirst ? undefined : "true"}
              >
                {!inspectionFirst && (
                  <CustomerContactActions
                    target={{
                      customerId: input.customerId,
                      jobId: selected.id,
                    }}
                    phone={data.contact?.phone}
                    email={data.contact?.email}
                    textAllowed={
                      !data.contact?.textOff && !data.contact?.doNotContact
                    }
                    emailAllowed={
                      !data.contact?.emailOff && !data.contact?.doNotContact
                    }
                  />
                )}
                <header className="profile-head">
                  <div>
                    {auto && <h1 className="record-eyebrow">Repair order</h1>}
                    <div className="identifier-with-copy">
                      <p className="customer-job-ref">
                        {jobReference(
                          selected.id,
                          isAutomotive(type),
                          selected.roNumber,
                        )}
                      </p>
                      <CopyTextButton
                        value={jobReference(
                          selected.id,
                          isAutomotive(type),
                          selected.roNumber,
                        )}
                        label={`Copy ${auto ? "RO" : "job"} number`}
                      />
                    </div>
                    <h2 className="profile-title">
                      {inspectionFirst ? (
                        flow?.latest?.estimate.snapshot.vehicleLabel ||
                        (() => {
                          const v = data.options.vehicles.find(
                            (o) => o.id === input.vehicleId,
                          );
                          return v
                            ? [v.year, v.make, v.model]
                                .filter(Boolean)
                                .join(" ")
                            : "";
                        })() ||
                        selected.title ||
                        "Repair order"
                      ) : (
                        <>
                          {input.repeat && "↻ "}
                          {selected.title}
                        </>
                      )}
                    </h2>
                    <p className="muted">
                      {auto
                        ? [
                            customerName,
                            input.mileageIn != null
                              ? `${input.mileageIn.toLocaleString("en-US")} mi`
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")
                        : [
                            flow?.latest?.estimate.snapshot.serviceLabel ||
                              flow?.latest?.estimate.snapshot.vehicleLabel,
                            input.repeat &&
                              `${cadenceText(input.repeat)}, ${untilText(input.repeat)}`,
                          ]
                            .filter(Boolean)
                            .join(" · ") || customerName}
                    </p>
                    {auto && input.concerns && (
                      <p className="ro-concern">
                        <strong>Concern:</strong> {input.concerns}
                      </p>
                    )}
                  </div>
                  {flow && (
                    <span className={statusTone(statusOf(selected.id))}>
                      {roStatusLabel(selected.id)}
                    </span>
                  )}
                </header>
                <nav className="section-tabs" aria-label="RO records">
                  {(awaitingInspection
                    ? ([
                        ["work", "Next step"],
                        ["history", "History"],
                        ["details", "Details"],
                      ] as const)
                    : ([
                        ["work", "Overview"],
                        [
                          "inspection",
                          `Inspection${data.inspection?.counts.fix ? ` (${data.inspection.counts.fix})` : ""}`,
                        ],
                        ...(!auto
                          ? ([
                              [
                                "photos",
                                `Photos${data.jobMedia.length ? ` (${data.jobMedia.length})` : ""}`,
                              ],
                            ] as const)
                          : []),
                        [
                          "files",
                          `Documents${data.cabinet.length ? ` (${data.cabinet.length})` : ""}`,
                        ],
                        ["history", "History"],
                        ["details", "Details"],
                      ] as const)
                  ).map(([key, label]) => (
                    <Link
                      key={key}
                      href={`/app/jobs?job=${selected.id}${key === "work" ? "" : `&tab=${key}`}`}
                      aria-current={tab === key ? "page" : undefined}
                    >
                      {label}
                    </Link>
                  ))}
                </nav>
                {/* Details (automotive): check-in, time clock and hold. Kept off
                    Overview so the next step is all you see there. */}
                {(!inspectionFirst || tab === "details") && (
                  <>
                    {(input.concerns || input.mileageIn != null) && (
                      <details
                        className="ro-check-in ro-check-in-collapsible"
                        aria-label="Check-in"
                        open={saved === "checkin"}
                      >
                        <summary>
                          Check-in details
                          {input.mileageIn != null
                            ? ` · ${input.mileageIn.toLocaleString("en-US")} mi`
                            : ""}
                        </summary>
                        {input.mileageIn != null && (
                          <p>
                            <strong>Miles in:</strong>{" "}
                            {input.mileageIn.toLocaleString("en-US")}
                          </p>
                        )}
                        {input.concerns && (
                          <p>
                            <strong>Customer concerns:</strong> {input.concerns}
                          </p>
                        )}
                      </details>
                    )}
                  </>
                )}
                <details
                  className="ro-team-assignment"
                  open={!data.assignee || !data.advisorId}
                >
                  <summary>
                    <span>
                      <strong>Assigned team</strong>
                      <small>
                        Advisor:{" "}
                        {data.advisors.find(
                          (person) => person.userId === data.advisorId,
                        )?.name ?? "Not assigned"}
                        {" · "}Tech:{" "}
                        {data.techs.find(
                          (person) => person.userId === data.assignee,
                        )?.name ?? "Not assigned"}
                      </small>
                    </span>
                    <span className="ro-team-manage">Manage</span>
                  </summary>
                  <div className="ro-team-controls">
                    {auto && !data.assignee && <h3>Assign a technician</h3>}
                    {!data.canManageTeam && !canChooseInitialTech ? (
                      <p className="muted">
                        Tech:{" "}
                        {data.techs.find((t) => t.userId === data.assignee)
                          ?.name ?? "nobody yet"}
                      </p>
                    ) : (
                      <div
                        className="tech-pick ro-assignment"
                        key={data.assignee ?? "none"}
                      >
                        <ActionForm
                          action={assignJobAction}
                          hidden={{ jobId: selected.id }}
                          submitLabel={
                            data.assignee
                              ? "Change technician"
                              : "Assign technician"
                          }
                          variant="secondary"
                        >
                          <label htmlFor="job-tech">
                            Technician for this RO (all repairs)
                          </label>
                          <select
                            id="job-tech"
                            name="userId"
                            defaultValue={data.assignee ?? ""}
                          >
                            <option value="">Nobody yet</option>
                            {data.techs.map((t) => (
                              <option key={t.userId} value={t.userId}>
                                {t.userId === s.actor.id
                                  ? `${t.name} (me)`
                                  : t.name}
                              </option>
                            ))}
                          </select>
                        </ActionForm>
                      </div>
                    )}
                    {advisorAssignment}
                  </div>
                </details>
                {!data.released &&
                  (inspectionFirst ? tab === "details" : tab === "work") && (
                    <>
                      <JobClock
                        timeZone={data.profile.timezone}
                        jobId={selected.id}
                        running={
                          data.clock
                            ? {
                                jobId: data.clock.jobId,
                                startedAt: data.clock.startedAt.toISOString(),
                              }
                            : null
                        }
                      />
                      <JobHold
                        asOf={new Date().toISOString()}
                        jobId={selected.id}
                        initial={data.holds.get(selected.id)}
                        readOnly={s.actor.type === "support"}
                      />
                    </>
                  )}
                {inspectionFirst && tab === "work" && (
                  <RoStageSummary
                    inspectionComplete={!!data.inspection?.complete}
                    hasEstimate={!!flow?.latest}
                    hasPricedDraft={needsEstimateDraft && pricingReady}
                    reviewHref={`/app/jobs?job=${selected.id}#customer-proposal-review`}
                    technicianAssigned={!!data.assignee}
                    stage={flow?.stage}
                    statusLabel={roStatusLabel(selected.id)}
                    editHref={`/app/jobs?edit=${selected.id}`}
                    documentsHref={`/app/jobs?job=${selected.id}&tab=files`}
                    proposalHref={
                      flow?.latest
                        ? `/app/jobs?job=${selected.id}#customer-proposal-review`
                        : undefined
                    }
                    workflowHref={`/app/jobs?job=${selected.id}#ro-workflow`}
                    paymentHref={
                      flow?.currentInvoice
                        ? `/app/invoices?invoiceId=${flow.currentInvoice.id}&tab=pay`
                        : undefined
                    }
                    invoiceAction={
                      flow?.stage === "bill" &&
                      flow.latest &&
                      !flow.currentInvoice &&
                      s.actor.type !== "support" ? (
                        <QuickInvoiceButton
                          versionId={flow.latest.estimate.id}
                          amountLabel={money(
                            estimateTotals(
                              flow.approved,
                              flow.latest.estimate.snapshot.taxBps,
                            ).totalCents,
                          )}
                        />
                      ) : undefined
                    }
                    technicianName={
                      data.techs.find((t) => t.userId === data.assignee)?.name
                    }
                    released={!!data.released}
                    releaseAction={
                      flow?.stage === "paid" &&
                      !data.released &&
                      s.actor.type !== "support" ? (
                        <ActionForm
                          action={releaseAutomotiveRoAction}
                          hidden={{ jobId: selected.id }}
                          submitLabel="Release vehicle & close job"
                          confirm="Record that the customer has picked up the vehicle and close this job?"
                        />
                      ) : undefined
                    }
                    stepWork={
                      // The same person is advisor and technician: do the
                      // technician's step right here, no separate view.
                      s.actor.type === "user" &&
                      data.assignee === s.actor.id &&
                      input ? (
                        !data.inspection?.complete && !flow?.latest ? (
                          data.inspection && (
                            <InspectionForm
                              key={`inline-${selected.id}`}
                              jobId={selected.id}
                              customerId={input.customerId}
                              vehicleId={input.vehicleId ?? null}
                              serviceAssetId={input.serviceAssetId ?? null}
                              initial={data.inspection.items}
                              initialAssessment={data.inspection.assessment}
                              automotive={auto}
                              mediaRequirements={
                                data.profile?.inspectionMediaRequirements ?? {
                                  photos: false,
                                  videos: false,
                                }
                              }
                              exitHref="/app/jobs"
                              readOnly={false}
                            />
                          )
                        ) : flow?.latest?.authorization &&
                          ["ready", "working"].includes(flow.stage) ? (
                          <TechnicianRepairs
                            key={`inline-${flow.latest.estimate.id}`}
                            jobId={selected.id}
                            versionId={flow.latest.estimate.id}
                            customerId={input.customerId}
                            vehicleId={input.vehicleId}
                            lines={flow.approved.map((l) => ({
                              id: l.id,
                              description: l.description,
                              kind: l.kind,
                              quantity: l.quantity,
                              totalCents: l.totalCents,
                            }))}
                            initial={data.repairState}
                            complete={flow.work === "completed"}
                            finishLabel={
                              data.advisorId && data.advisorId !== s.actor.id
                                ? "Finish repairs & notify advisor"
                                : "Finish repairs"
                            }
                          />
                        ) : undefined
                      ) : undefined
                    }
                  />
                )}
                {tab === "work" &&
                  auto &&
                  flow?.latest?.authorization &&
                  flow.declined.length > 0 &&
                  ["ready", "declined"].includes(flow.stage) &&
                  !flow.changedSinceEstimate &&
                  !flow.currentInvoice &&
                  s.actor.type !== "support" &&
                  s.role !== "technician" && (
                    <section
                      className="card ro-requote"
                      aria-label="Declined work"
                    >
                      <h3>
                        {flow.latest.estimate.snapshot.customerName} declined{" "}
                        {money(
                          flow.declined.reduce((n, l) => n + l.totalCents, 0),
                        )}{" "}
                        of work
                      </h3>
                      <ul className="muted">
                        {flow.declined
                          .filter((l) => l.kind === "labor")
                          .map((l) => (
                            <li key={l.id}>{l.description}</li>
                          ))}
                      </ul>
                      <p className="muted">
                        If price was the reason, lower it and send a revised
                        estimate. The customer approves again; nothing changes
                        until they sign.
                      </p>
                      <Link
                        className="btn secondary"
                        href={`/app/jobs?edit=${selected.id}&requote=1`}
                      >
                        Offer declined work at a new price
                      </Link>
                    </section>
                  )}
                {!auto && data.presentPath && (
                  <p className="ro-present">
                    <a
                      className="btn primary"
                      href={data.presentPath}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Present estimate on this screen
                    </a>
                    <span className="muted">
                      Opens the customer&apos;s review: their request, the
                      inspection, then the recommendations. Hand them the iPad
                      or cast it.
                    </span>
                  </p>
                )}
                {canFollowUp && !inspectionFirst && (
                  <div className="job-follow-up-shortcuts">
                    <LogContactButton
                      target={{
                        customerId: input.customerId,
                        jobId: selected.id,
                      }}
                    />
                    <Link
                      href={followUpPath(selected.id)}
                      className="btn secondary"
                    >
                      Follow up
                    </Link>
                    {draftPhone && data.estimateDraftPath && (
                      <TextDraftLink
                        target={{
                          customerId: input.customerId,
                          jobId: selected.id,
                        }}
                        phone={draftPhone}
                        label={`Text ${estimateName} ready`}
                        message={`${greeting} your ${estimateName} from ${shopName} is ready to review and approve.`}
                        summary={`Shared the ${estimateName} approval link.`}
                        approvalPath={data.estimateDraftPath}
                      />
                    )}
                    {draftPhone && flow?.work === "completed" && (
                      <TextDraftLink
                        target={{
                          customerId: input.customerId,
                          jobId: selected.id,
                        }}
                        phone={draftPhone}
                        label={
                          auto ? "Text ready for pickup" : "Text work complete"
                        }
                        summary={
                          auto ? "Vehicle ready for pickup." : "Work complete."
                        }
                        message={
                          auto
                            ? `${greeting} your vehicle is ready for pickup at ${shopName}.`
                            : `${greeting} ${shopName} has completed the work. Please let us know if you have any questions.`
                        }
                      />
                    )}
                  </div>
                )}
                {auto &&
                  flow?.latest &&
                  tab !== "work" &&
                  tab !== "proposal" && (
                    <Link
                      className="ro-proposal-shortcut"
                      href={`/app/jobs?job=${selected.id}&tab=proposal`}
                      aria-label="Open customer proposal tracking"
                    >
                      <span>
                        <strong>Customer proposal</strong>
                        <small>
                          {flow.latest.authorization
                            ? "Signed authorization received"
                            : data.proposalEvents.some(
                                  (event) =>
                                    (event.data as Record<string, unknown>)
                                      .versionId === flow.latest?.estimate.id &&
                                    event.kind === "estimate.customer_opened",
                                )
                              ? "Customer opened proposal"
                              : data.proposalEvents.some(
                                    (event) =>
                                      (event.data as Record<string, unknown>)
                                        .documentId ===
                                        flow.latest?.estimate.id &&
                                      event.kind === "document.email_submitted",
                                  )
                                ? "Email submitted · awaiting customer"
                                : "Prepared · not sent"}
                        </small>
                      </span>
                      <span className="ro-proposal-shortcut-total">
                        {money(flow.latest.estimate.snapshot.totalCents)}{" "}
                        <span aria-hidden="true">→</span>
                      </span>
                    </Link>
                  )}
                {auto &&
                  awaitingInspection &&
                  !data.inspection?.assessment.vehiclePickedUp && (
                    <details className="ro-intake-photos">
                      <summary>
                        Check-in photos — document existing body damage
                        (optional)
                      </summary>
                      <p className="muted">
                        Take exterior photos before handing the vehicle to the
                        technician. These stay in this RO and are not sent to
                        the customer.
                      </p>
                      <MediaUploader
                        purpose="intake"
                        customerId={input.customerId}
                        jobId={selected.id}
                        vehicleId={input.vehicleId ?? null}
                        serviceAssetId={input.serviceAssetId ?? null}
                      />
                      <p className="muted">
                        {data.jobMedia.filter((m) => m.tag === "before").length}{" "}
                        check-in photo(s) recorded.
                      </p>
                    </details>
                  )}
                {!inspectionFirst && !awaitingInspection && (
                  <nav
                    className="section-tabs"
                    aria-label="Estimate preparation and customer approval"
                  >
                    <Link
                      href={`/app/jobs?edit=${selected.id}`}
                      aria-current={undefined}
                    >
                      Build estimate
                    </Link>
                    <Link
                      href={`/app/jobs?job=${selected.id}&tab=files`}
                      aria-current={tab === "files" ? "page" : undefined}
                    >
                      Preview documents
                    </Link>
                    <Link
                      href={`/app/jobs?job=${selected.id}&tab=files&share=1#share-customer-packet`}
                      aria-label="Share customer packet"
                    >
                      Share with customer
                    </Link>
                  </nav>
                )}
                {!inspectionFirst && !awaitingInspection && (
                  <p className="muted">
                    Review the technician&apos;s findings, build the estimate,
                    then send the customer their approval link.
                  </p>
                )}
                {data.headsUp.map((n, i) => (
                  <p
                    className="heads-up-line"
                    role="note"
                    key={i}
                    data-heads-up
                  >
                    ⚠ {n.body}
                  </p>
                ))}
                {data.deposit && (
                  <div className="notice deposit-due" role="status">
                    <p>
                      <strong>
                        Deposit due: {money(data.deposit.depositCents)}
                      </strong>{" "}
                      ({data.deposit.percent}% of{" "}
                      {money(data.deposit.approvedCents)} approved). Take it
                      before you start.
                    </p>
                    {s.actor.type !== "support" && true && (
                      <ActionForm
                        action={startDepositAction}
                        hidden={{ jobId: selected.id }}
                        submitLabel={`Invoice and take ${money(data.deposit.depositCents)} deposit`}
                        variant="secondary"
                      />
                    )}
                  </div>
                )}

                {!inspectionFirst &&
                  flow &&
                  (!awaitingInspection || flow.latest) && (
                    <p className="stat-strip" aria-label="Job money">
                      <span>
                        <strong>
                          {money(
                            flow.latest?.estimate.snapshot.totalCents ??
                              t.subtotalCents,
                          )}
                        </strong>{" "}
                        {input.repeat ? "per visit" : "quoted"}
                      </span>
                      <span>
                        <strong>
                          {money(
                            flow.plan ? flow.plan.billedCents : flow.paidCents,
                          )}
                        </strong>{" "}
                        {flow.plan ? "billed so far" : "paid"}
                      </span>
                      {flow.balanceCents > 0 && (
                        <span>
                          <strong>{money(flow.balanceCents)}</strong> owed
                        </span>
                      )}
                      {data.profit && (
                        <span
                          className={
                            data.profit.profitCents === null
                              ? "profit-chip muted"
                              : data.profit.belowTarget
                                ? "profit-chip low"
                                : "profit-chip good"
                          }
                        >
                          {data.profit.profitCents === null ? (
                            <>Profit: {data.profit.missing[0]}</>
                          ) : (
                            <>
                              <strong>{money(data.profit.profitCents)}</strong>{" "}
                              profit ·{" "}
                              {(data.profit.marginBps! / 100).toFixed(0)}%
                              {data.profit.belowTarget &&
                                ` (target ${(data.profit.targetBps / 100).toFixed(0)}%)`}
                            </>
                          )}
                        </span>
                      )}
                    </p>
                  )}
                {!inspectionFirst &&
                  !awaitingInspection &&
                  s.actor.type !== "support" && (
                    <div className="action-bar" role="group" aria-label="Add">
                      {data.clock?.jobId === selected.id ? (
                        <ActionForm
                          action={stopClockAction}
                          submitLabel={`■ Stop clock · ${clockText(data.clock.startedAt)}`}
                          variant="secondary"
                        />
                      ) : (
                        <ActionForm
                          action={startClockAction}
                          hidden={{ jobId: selected.id }}
                          submitLabel={
                            data.clock
                              ? "▶ Switch clock to this job"
                              : "▶ Start clock"
                          }
                          variant="secondary"
                        />
                      )}
                      {true &&
                        flow &&
                        flow.supplementDueCents > 0 &&
                        flow.latest?.authorization && (
                          <Link
                            className="btn secondary"
                            href={`/app/invoices?new=1&versionId=${flow.latest.estimate.id}`}
                          >
                            Bill extra work · {money(flow.supplementDueCents)}
                          </Link>
                        )}
                      {true &&
                        flow?.currentInvoice &&
                        flow.balanceCents > 0 &&
                        (() => {
                          // The first of the job's invoices with money due.
                          const due = [
                            flow.currentInvoice,
                            ...flow.addOnInvoices,
                          ].find(
                            (i) =>
                              i.totalCents >
                              flow.entries
                                .filter((p) => p.invoiceId === i.id)
                                .reduce((t, p) => t + p.amountCents, 0),
                          );
                          return due ? (
                            <Link
                              className="btn secondary"
                              href={`/app/checkout?invoiceId=${due.id}`}
                            >
                              Check out · {money(flow.balanceCents)}
                            </Link>
                          ) : null;
                        })()}
                      {(
                        [
                          ["note", "+ Note"],
                          ["photo", "+ Photo / video"],
                          ["file", "+ File"],
                          ["sign", "✍ Add agreement"],
                        ] as const
                      )
                        .filter(
                          ([key]) => true || key === "note" || key === "photo",
                        )
                        .map(([key, label]) => (
                          <Link
                            key={key}
                            className="btn secondary"
                            href={`/app/jobs?job=${selected.id}&add=${key}`}
                            aria-current={add === key ? "true" : undefined}
                          >
                            {label}
                          </Link>
                        ))}
                    </div>
                  )}
                {s.actor.type !== "support" && add === "note" && (
                  <section className="card add-panel" aria-label="Add a note">
                    <h3>Note about this job</h3>
                    <ActionForm
                      action={addNoteAction}
                      hidden={{
                        customerId: input.customerId,
                        jobId: selected.id,
                        kind: "log",
                      }}
                      submitLabel="Save note"
                      variant="primary"
                    >
                      <label htmlFor="job-note">Note</label>
                      <textarea
                        id="job-note"
                        name="body"
                        rows={3}
                        required
                        maxLength={5000}
                        placeholder="Gate code 4412 · found a cracked rotor"
                      />
                    </ActionForm>
                    <Link href={`/app/jobs?job=${selected.id}`}>Done</Link>
                  </section>
                )}
                {s.actor.type !== "support" && add === "photo" && (
                  <section className="card add-panel" aria-label="Add photos">
                    <h3>Add photos or video</h3>
                    <MediaUploader
                      customerId={input.customerId}
                      jobId={selected.id}
                      vehicleId={input.vehicleId ?? null}
                      serviceAssetId={input.serviceAssetId ?? null}
                      defaultTag={flow?.currentInvoice ? "after" : "before"}
                    />
                    <Link href={`/app/jobs?job=${selected.id}&tab=photos`}>
                      Done
                    </Link>
                  </section>
                )}
                {s.actor.type !== "support" && add === "file" && (
                  <section className="card add-panel" aria-label="Add a file">
                    <h3>Add a file to this job</h3>
                    <FileUploader
                      customerId={input.customerId}
                      jobId={selected.id}
                      categories={JOB_FILE_CATEGORIES}
                      buttonLabel="Choose file"
                    />
                    <Link href={`/app/jobs?job=${selected.id}&tab=files`}>
                      Done
                    </Link>
                  </section>
                )}
                {s.actor.type !== "support" && add === "sign" && (
                  <section
                    className="card add-panel"
                    aria-label="Send a document to sign"
                  >
                    <h3>Prepare a document for signature</h3>
                    <p>
                      Choose a shop-prepared agreement. The customer may review
                      it and sign, but cannot change the work or price. The file
                      is saved to this job first.
                    </p>
                    {data.templates.length ? (
                      <ActionForm
                        action={sendDocumentAction}
                        hidden={{ jobId: selected.id }}
                        submitLabel="Prepare & open document packet"
                        variant="primary"
                      >
                        <label htmlFor="send-template">Document</label>
                        <select id="send-template" name="templateId" required>
                          {data.templates.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </ActionForm>
                    ) : (
                      <p className="muted">
                        No documents yet.{" "}
                        {s.role === "owner" ? (
                          <Link href="/app/settings/documents">
                            Set up your documents
                          </Link>
                        ) : (
                          "Ask the owner to add them in Settings."
                        )}
                      </p>
                    )}
                    <p className="muted">
                      After preparation, you’ll return to the job’s file cabinet
                      to copy or share the signing link. This step does not send
                      a message automatically.
                    </p>
                    <Link href={`/app/jobs?job=${selected.id}&tab=files`}>
                      Done
                    </Link>
                  </section>
                )}
                {tab === "work" && (
                  <>
                    {auto &&
                      !!data.inspection?.complete &&
                      (needsEstimateDraft || !!flow?.latest) && (
                        <section
                          id="customer-proposal-review"
                          className="ro-inline-proposal"
                          aria-label="Review, finalize and send customer documents"
                        >
                          {s.actor.type !== "support" && (
                            <details className="ro-inline-attach-agreement">
                              <summary>+ Add supporting agreement</summary>
                              {data.templates.length ? (
                                <ActionForm
                                  action={sendDocumentAction}
                                  hidden={{ jobId: selected.id }}
                                  submitLabel="Add to packet"
                                  variant="secondary"
                                >
                                  <label htmlFor="ro-proposal-agreement">
                                    Agreement
                                  </label>
                                  <select
                                    id="ro-proposal-agreement"
                                    name="templateId"
                                    required
                                  >
                                    {data.templates.map((template) => (
                                      <option
                                        key={template.id}
                                        value={template.id}
                                      >
                                        {template.name}
                                      </option>
                                    ))}
                                  </select>
                                </ActionForm>
                              ) : (
                                <p className="muted">
                                  No agreement templates are configured.{" "}
                                  <Link href="/app/settings/documents">
                                    Manage templates
                                  </Link>
                                </p>
                              )}
                            </details>
                          )}
                          {needsEstimateDraft ? (
                            <>
                              <div className="ro-inline-proposal-heading">
                                <p className="muted">
                                  RO OVERVIEW · CUSTOMER PACKET
                                </p>
                                <h3>Review before sending</h3>
                                <p>
                                  Review the estimate and supporting documents
                                  here. Nothing is sent until you finalize and
                                  choose Send.
                                </p>
                              </div>
                              <FileCabinet
                                items={documentItems}
                                embeddedReview
                                customerPhone={null}
                                customerEmail={null}
                                readOnly={s.actor.type === "support"}
                                timeZone={
                                  data.profile?.timezone || "America/Chicago"
                                }
                              />
                              {draftLines.length > 0 &&
                              s.actor.type !== "support" &&
                              !selected.documentOnly ? (
                                <RoDocumentPrepare
                                  jobId={selected.id}
                                  version={selected.version}
                                  taxRateBps={taxRateForDocuments}
                                  readyToPrepare={pricingReady}
                                  policyConfigured={
                                    data.authorizationPolicyReady
                                  }
                                />
                              ) : (
                                // The step panel above already offers "Price
                                // repairs"; only flows without it need one here.
                                !inspectionFirst && (
                                  <Link
                                    className="btn primary"
                                    href={`/app/jobs?edit=${selected.id}`}
                                  >
                                    Price repairs
                                  </Link>
                                )
                              )}
                              {draftLines.length > 0 && (
                                <Link
                                  className="ro-edit-pricing-link"
                                  href={`/app/jobs?edit=${selected.id}`}
                                >
                                  Edit pricing
                                </Link>
                              )}
                            </>
                          ) : flow?.latest ? (
                            <>
                              <div className="ro-inline-proposal-heading">
                                <RoProposalProgress
                                  stage={
                                    flow.latest.authorization ||
                                    data.proposalEvents.some(
                                      (event) =>
                                        event.kind ===
                                          "document.email_submitted" &&
                                        (event.data as Record<string, unknown>)
                                          .documentId ===
                                          flow.latest?.estimate.id,
                                    )
                                      ? "track"
                                      : "send"
                                  }
                                />
                                <h3>
                                  {flow.latest.authorization
                                    ? "Customer authorization received"
                                    : "Review and send the customer packet"}
                                </h3>
                                <p>
                                  {flow.latest.authorization
                                    ? "Signed approval is saved to this RO. Release only approved repairs."
                                    : "Review the frozen estimate and supporting documents below, confirm the recipient, and send directly from here."}
                                </p>
                              </div>
                              <FileCabinet
                                items={documentItems}
                                embeddedReview
                                customerPhone={null}
                                customerEmail={null}
                                readOnly={s.actor.type === "support"}
                                timeZone={
                                  data.profile?.timezone || "America/Chicago"
                                }
                              />
                              {flow.latest.estimate.snapshot
                                .authorizationPolicy && (
                                <details className="ro-inline-authorization">
                                  <summary>
                                    Review customer authorization wording
                                  </summary>
                                  <div className="ro-authorization-copy">
                                    {
                                      flow.latest.estimate.snapshot
                                        .authorizationPolicy.body
                                    }
                                  </div>
                                </details>
                              )}
                              {!flow.latest.authorization &&
                                s.actor.type === "user" && (
                                  <div
                                    className="ro-inline-proposal-send"
                                    aria-label="Send customer packet"
                                  >
                                    <h4>Send to customer</h4>
                                    <p className="muted">
                                      The customer will review the inspection,
                                      approve or decline repairs, and sign on
                                      their secure page.
                                    </p>
                                    <DocumentShare
                                      id={flow.latest.estimate.id}
                                      kind="estimate"
                                      autoOpen
                                    />
                                  </div>
                                )}
                              <div
                                className="ro-inline-proposal-status"
                                role="status"
                              >
                                <strong>Customer response</strong>
                                {flow.latest.authorization ? (
                                  <p>
                                    Signed by{" "}
                                    {flow.latest.authorization.signerName}.
                                    Review the authorized work in the RO
                                    workflow below.
                                  </p>
                                ) : data.proposalEvents.some(
                                    (event) =>
                                      event.kind ===
                                        "estimate.customer_opened" &&
                                      (event.data as Record<string, unknown>)
                                        .versionId === flow.latest?.estimate.id,
                                  ) ? (
                                  <p>
                                    Customer opened the secure proposal.
                                    Awaiting a signed authorization.
                                  </p>
                                ) : data.proposalEvents.some(
                                    (event) =>
                                      event.kind ===
                                        "document.email_submitted" &&
                                      (event.data as Record<string, unknown>)
                                        .documentId ===
                                        flow.latest?.estimate.id,
                                  ) ? (
                                  <p>
                                    Email submitted to the provider. Delivery is
                                    not confirmed; customer has not opened the
                                    proposal yet.
                                  </p>
                                ) : (
                                  <p>
                                    Not sent yet. Use the recipient form above
                                    to send this packet.
                                  </p>
                                )}
                                <Link
                                  className="ro-edit-pricing-link"
                                  href={`/app/jobs?job=${selected.id}&tab=proposal`}
                                >
                                  View full customer activity &amp; decisions
                                </Link>
                              </div>
                            </>
                          ) : null}
                        </section>
                      )}

                    {!awaitingInspection &&
                      flow &&
                      (inspectionFirst ? (
                        <details
                          className="ro-work-controls"
                          open={[
                            "ready",
                            "working",
                            "bill",
                            "payment",
                            "attention",
                          ].includes(flow.stage)}
                        >
                          <summary>
                            Work controls &amp; authorization details
                          </summary>
                          <div id="ro-workflow">
                            <JobWorkflow
                              flow={flow}
                              jobId={selected.id}
                              timezone={
                                data.profile?.timezone || "America/Chicago"
                              }
                              readOnly={s.actor.type === "support"}
                              technicianOnly={false}
                              canEditEstimate={!selected.documentOnly}
                              inspectionFirst={inspectionFirst}
                              technicianHref={
                                // Owners who are also the technician repair
                                // in the step panel at the top of this RO.
                                s.role === "owner" &&
                                data.assignee === s.actor.id
                                  ? "#ro-stage-work"
                                  : undefined
                              }
                            />
                          </div>
                        </details>
                      ) : (
                        <RecordSection
                          title="Work & approval"
                          description="Customer authorization, the next step and progress on this job."
                        >
                          <JobWorkflow
                            flow={flow}
                            jobId={selected.id}
                            timezone={
                              data.profile?.timezone || "America/Chicago"
                            }
                            readOnly={s.actor.type === "support"}
                            technicianOnly={false}
                            canEditEstimate={!selected.documentOnly}
                          />
                        </RecordSection>
                      ))}
                    {!auto && !awaitingInspection && data.profit && (
                      <RecordSection
                        title="Costs & profit"
                        description="What each line costs the shop and what it makes. Hidden in the customer view."
                      >
                        <RoCosts profit={data.profit} />
                      </RecordSection>
                    )}
                  </>
                )}
                {tab === "photos" && (
                  <>
                    <section aria-label="Photos and videos" id="job-photos">
                      <h3>Photos &amp; videos</h3>
                      <p className="muted">
                        Technician uploads stay private until the service
                        advisor approves them for the next estimate or invoice.
                      </p>
                      <MediaGallery
                        quoteHref={
                          false
                            ? undefined
                            : (m) =>
                                `/app/jobs?${new URLSearchParams({
                                  customerId: input.customerId,
                                  ...(input.vehicleId
                                    ? { vehicleId: input.vehicleId }
                                    : {}),
                                  ...(input.serviceAssetId
                                    ? { serviceAssetId: input.serviceAssetId }
                                    : {}),
                                  fromMedia: m.id,
                                })}`
                        }
                        items={data.jobMedia}
                        canPublish={true}
                        readOnly={s.actor.type === "support"}
                        timeZone={data.profile?.timezone || "America/Chicago"}
                      />
                    </section>
                  </>
                )}
                {tab === "proposal" && auto && flow?.latest && (
                  <AdvisorProposalTracking
                    jobId={selected.id}
                    estimateId={flow.latest.estimate.id}
                    shareRequested={false}
                    trackingOnly
                    canShare={s.actor.type === "user"}
                    version={flow.latest.estimate.version}
                    snapshot={flow.latest.estimate.snapshot}
                    authorization={
                      flow.latest.authorization
                        ? {
                            signerName: flow.latest.authorization.signerName,
                            approvedLineIds:
                              flow.latest.authorization.approvedLineIds,
                            createdAt:
                              flow.latest.authorization.createdAt.toISOString(),
                          }
                        : null
                    }
                    events={data.proposalEvents
                      .filter((event) => {
                        const entry = event.data as Record<string, unknown>;
                        return (
                          entry.documentId === flow.latest!.estimate.id ||
                          entry.versionId === flow.latest!.estimate.id
                        );
                      })
                      .map((event) => ({
                        id: event.id,
                        kind: event.kind as
                          | "document.email_submitted"
                          | "estimate.customer_opened",
                        at: event.at.toISOString(),
                        description: event.summary,
                      }))}
                    customerPath={data.presentPath}
                    timeZone={data.profile?.timezone || "America/Chicago"}
                    documents={
                      <FileCabinet
                        items={documentItems}
                        archiveOnly
                        customerPhone={
                          data.contact && !data.contact.textOff
                            ? data.contact.phone
                            : null
                        }
                        customerEmail={
                          data.contact && !data.contact.emailOff
                            ? data.contact.email
                            : null
                        }
                        readOnly={s.actor.type === "support"}
                        timeZone={data.profile?.timezone || "America/Chicago"}
                      />
                    }
                  />
                )}
                {tab === "files" &&
                  (inspectionFirst ? (
                    <section
                      className="ro-archive-view"
                      aria-label="RO document archive"
                    >
                      <div className="ro-archive-return">
                        <strong>Documents &amp; signed copies</strong>
                        <Link
                          href={`/app/jobs?job=${selected.id}#customer-proposal-review`}
                        >
                          Return to proposal review &amp; send
                        </Link>
                      </div>
                      <FileCabinet
                        items={documentItems}
                        archiveOnly
                        customerPhone={null}
                        customerEmail={null}
                        readOnly={s.actor.type === "support"}
                        timeZone={data.profile?.timezone || "America/Chicago"}
                      />
                    </section>
                  ) : (
                    <>
                      {!needsEstimateDraft && (
                        <section
                          className="docs-prep-toolbar"
                          aria-label="Documents setup"
                          id="share-customer-packet"
                        >
                          <div>
                            <p className="muted">CUSTOMER DOCUMENTS</p>
                            <h3>Estimate &amp; Documents</h3>
                            {!flow?.latest?.estimate && (
                              <p className="muted">
                                {needsEstimateDraft
                                  ? "Your priced work is available as a draft below. Review it and finalize it here."
                                  : "Price the repairs to create a draft estimate."}
                              </p>
                            )}
                          </div>
                          {auto &&
                            data.inspection?.complete &&
                            !flow?.latest?.estimate && (
                              <Link
                                className="btn secondary"
                                href={`/app/jobs?edit=${selected.id}`}
                              >
                                {draftLines.length > 0
                                  ? "Edit pricing"
                                  : "Price repairs"}
                              </Link>
                            )}
                          {s.actor.type !== "support" && (
                            <details className="docs-add-menu">
                              <summary className="btn secondary">
                                + Add agreement
                              </summary>
                              {data.templates.length ? (
                                <ActionForm
                                  action={sendDocumentAction}
                                  hidden={{ jobId: selected.id }}
                                  submitLabel="Add to documents"
                                  variant="secondary"
                                >
                                  <label htmlFor="docs-template">
                                    Agreement
                                  </label>
                                  <select
                                    id="docs-template"
                                    name="templateId"
                                    required
                                  >
                                    {data.templates.map((t) => (
                                      <option key={t.id} value={t.id}>
                                        {t.name}
                                      </option>
                                    ))}
                                  </select>
                                </ActionForm>
                              ) : (
                                <Link href="/app/settings/documents">
                                  Set up document templates
                                </Link>
                              )}
                            </details>
                          )}
                        </section>
                      )}
                      {needsEstimateDraft &&
                        data.inspection?.complete &&
                        draftLines.length > 0 && (
                          <Link
                            className="ro-edit-pricing-link"
                            href={`/app/jobs?edit=${selected.id}`}
                          >
                            Edit pricing
                          </Link>
                        )}
                      {needsEstimateDraft &&
                        draftLines.length > 0 &&
                        s.actor.type !== "support" &&
                        !selected.documentOnly && (
                          <RoDocumentPrepare
                            jobId={selected.id}
                            version={selected.version}
                            taxRateBps={taxRateForDocuments}
                            readyToPrepare={pricingReady}
                            policyConfigured={data.authorizationPolicyReady}
                          />
                        )}
                      {needsEstimateDraft ? (
                        <details className="ro-documents-archive">
                          <summary>
                            Preview estimate draft &amp; saved documents (
                            {documentItems.length})
                          </summary>
                          <FileCabinet
                            items={documentItems}
                            autoOpenShare={share === "1"}
                            customerPhone={
                              data.contact && !data.contact.textOff
                                ? data.contact.phone
                                : null
                            }
                            customerEmail={
                              data.contact && !data.contact.emailOff
                                ? data.contact.email
                                : null
                            }
                            readOnly={s.actor.type === "support" || false}
                            timeZone={
                              data.profile?.timezone || "America/Chicago"
                            }
                          />
                        </details>
                      ) : (
                        <FileCabinet
                          items={documentItems}
                          autoOpenShare={share === "1"}
                          customerPhone={
                            data.contact && !data.contact.textOff
                              ? data.contact.phone
                              : null
                          }
                          customerEmail={
                            data.contact && !data.contact.emailOff
                              ? data.contact.email
                              : null
                          }
                          readOnly={s.actor.type === "support" || false}
                          timeZone={data.profile?.timezone || "America/Chicago"}
                        />
                      )}
                    </>
                  ))}
                {tab === "inspection" && data.inspection && (
                  <section aria-label="Inspection">
                    {auto && data.jobMedia.length > 0 && (
                      <Link
                        className="ro-inspection-media-link"
                        href={`/app/jobs?job=${selected.id}&tab=photos`}
                      >
                        View inspection photos & videos ({data.jobMedia.length})
                      </Link>
                    )}
                    {!auto && (
                      <p className="inspection-summary">
                        <span className="insp-count is-good">
                          {data.inspection.counts.good} pass
                        </span>
                        <span className="insp-count is-watch">
                          {data.inspection.counts.watch} caution
                        </span>
                        <span className="insp-count is-fix">
                          {data.inspection.counts.fix} fail
                        </span>
                        {data.inspection.counts.unchecked > 0 && (
                          <span className="muted">
                            {data.inspection.counts.unchecked} not checked
                          </span>
                        )}
                      </p>
                    )}
                    <InspectionForm
                      key={selected.id}
                      jobId={selected.id}
                      customerId={input.customerId}
                      vehicleId={input.vehicleId ?? null}
                      serviceAssetId={input.serviceAssetId ?? null}
                      initial={data.inspection.items}
                      initialAssessment={data.inspection.assessment}
                      automotive={auto}
                      readOnly
                      completed={data.inspection.complete}
                    />
                  </section>
                )}
                {tab === "history" && (
                  <>
                    <section aria-label="Job notes">
                      <h3>Notes</h3>
                      {data.jobNotes.map((n) => (
                        <p
                          key={n.id}
                          style={{
                            whiteSpace: "pre-wrap",
                            overflowWrap: "anywhere",
                          }}
                        >
                          📝 {n.body}{" "}
                          <span className="muted">
                            ·{" "}
                            {n.createdAt.toLocaleDateString("en-US", {
                              timeZone:
                                data.profile?.timezone || "America/Chicago",
                              month: "short",
                              day: "numeric",
                            })}
                          </span>
                        </p>
                      ))}
                      {!data.jobNotes.length && (
                        <p className="muted">
                          Gate codes, what you found, what the customer asked
                          for.
                        </p>
                      )}
                    </section>
                  </>
                )}
                {tab === "work" && !inspectionFirst && (
                  <>
                    <section aria-label="Job costs">
                      <h3>Job-sheet costs &amp; profit</h3>
                      <p className="muted">
                        This uses the current job sheet, recorded time and
                        estimated card fees. Money and Reports use approved
                        invoice lines and quote-time costs instead.
                      </p>
                      <div className="money-actions">
                        {!selected.documentOnly && (
                          <Link href={`/app/jobs?edit=${selected.id}`}>
                            Edit job / actual hours
                          </Link>
                        )}
                        <Link href={`/app/estimates?jobId=${selected.id}`}>
                          Estimate history
                        </Link>
                      </div>
                      {data.profit ? (
                        <>
                          <dl className="profit-sheet">
                            <dt>Sales before tax</dt>
                            <dd>{money(data.profit.salesCents)}</dd>
                            <dt>
                              Costs{" "}
                              <span className="muted">
                                (parts, labor{" "}
                                {data.profit.laborBasis === "clocked"
                                  ? `from ${Math.floor(data.profit.clockedMinutes / 60)}h ${data.profit.clockedMinutes % 60}m clocked`
                                  : data.profit.laborBasis === "actual"
                                    ? "from actual hours"
                                    : "from quoted hours"}
                                {data.profit.cardFeesCents ? ", card fees" : ""}
                                )
                              </span>
                            </dt>
                            <dd>
                              {data.profit.costCents === null
                                ? "—"
                                : `− ${money(data.profit.costCents)}`}
                            </dd>
                            <dt className="profit-total">Profit</dt>
                            <dd className="profit-total">
                              {data.profit.profitCents === null
                                ? "—"
                                : `${money(data.profit.profitCents)} · ${(data.profit.marginBps! / 100).toFixed(0)}%`}
                            </dd>
                          </dl>
                          {data.profit.missing.length > 0 && (
                            <p className="muted">
                              To see profit: {data.profit.missing.join("; ")}.
                            </p>
                          )}
                          {data.profit.belowTarget && (
                            <p className="heads-up-line">
                              ⚠ Below your{" "}
                              {(data.profit.targetBps / 100).toFixed(0)}%
                              target. Check part prices or labor hours before
                              you send it.
                            </p>
                          )}
                        </>
                      ) : (
                        <p>Quoted: {money(t.subtotalCents)}</p>
                      )}
                    </section>
                    <section aria-label="Line items">
                      <h3>{auto ? "Parts" : "Materials"} &amp; labor</h3>
                      <ul>
                        {input.parts.map((part, i) => (
                          <li key={i}>
                            {part.description} — {part.quantity} ×{" "}
                            {money(part.unitPriceCents)} (unit cost{" "}
                            {part.unitCostCents === null
                              ? "not entered"
                              : money(part.unitCostCents)}
                            )
                          </li>
                        ))}
                        {input.labor.map((line, i) => (
                          <li key={i}>
                            {line.description} —{" "}
                            {line.estimatedHoursHundredths / 100} quoted hours;{" "}
                            {line.actualHoursHundredths === null
                              ? "actual time unknown"
                              : `${line.actualHoursHundredths / 100} actual hours`}
                          </li>
                        ))}
                      </ul>
                    </section>
                    <section className="record-details" id="job-estimate">
                      <h3>Customer estimate</h3>
                      {flow?.currentInvoice && (
                        <p className="notice" data-supplement-note>
                          Invoice #{flow.currentInvoice.number} is issued.
                          Publishing now sends a <strong>supplement</strong>:
                          add the extra work to the job sheet and leave billed
                          lines as they are. Once the customer approves, “Bill
                          extra work” issues an add-on invoice for just the new
                          work.
                        </p>
                      )}
                      {s.actor.type !== "support" &&
                        true &&
                        !selected.documentOnly && (
                          <EstimatePublisher
                            taxRateBps={
                              flow?.currentInvoice
                                ? flow.currentInvoice.snapshot.taxBps
                                : data.profile?.taxRateBps
                            }
                            jobId={selected.id}
                            version={selected.version}
                            existingVersion={flow?.latest?.estimate.version}
                            pendingChanges={flow?.changedSinceEstimate}
                          />
                        )}
                    </section>
                  </>
                )}
                {tab === "history" && flow && (
                  <ol className="workflow-timeline">
                    {flow.timeline.map((e) => (
                      <li key={e.id}>
                        <strong>{e.text}</strong>{" "}
                        <span className="muted">
                          {e.at.toLocaleString("en-US", {
                            timeZone:
                              data.profile?.timezone || "America/Chicago",
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
                {(s.role === "owner" || data.canManageTeam) &&
                  s.actor.type !== "support" &&
                  !flow?.currentInvoice && (
                    <details className="ro-cancel">
                      <summary>Cancel this RO</summary>
                      <p className="muted">
                        Use this to start over when an RO is set up wrong.
                        Nothing is deleted: history and any signatures stay on
                        record, customer links stop working, and the RO leaves
                        your lists and tasks.
                      </p>
                      <ActionForm
                        action={cancelJobAction}
                        hidden={{ jobId: selected.id }}
                        submitLabel="Cancel RO"
                        variant="danger"
                        confirm="Cancel this RO? You can start a new one for the same customer right after."
                      >
                        <label htmlFor={`cancel-reason-${selected.id}`}>
                          Why are you cancelling?
                        </label>
                        <input
                          id={`cancel-reason-${selected.id}`}
                          name="reason"
                          required
                          maxLength={1000}
                          placeholder="Estimate set up wrong, starting over"
                        />
                      </ActionForm>
                    </details>
                  )}
              </article>
            </>
          );
        })()
      ) : (
        <>
          <Link
            className="btn primary"
            data-page-primary
            data-stable-primary
            href="/app/jobs?new=1"
          >
            {labels.newJob}
          </Link>
          <div
            className="view-toggle record-view-controls"
            role="group"
            aria-label="Show jobs as"
          >
            <Link
              href={withKeep("/app/jobs?view=board")}
              aria-current={data.pipeline ? "true" : undefined}
            >
              Board
            </Link>
            <Link
              href={withKeep("/app/jobs")}
              aria-current={data.pipeline ? undefined : "true"}
            >
              List
            </Link>
          </div>
          {data.pipeline && data.techs.length > 0 && !techOnly && (
            <div
              className="view-toggle tech-filter"
              role="group"
              aria-label="Whose jobs"
            >
              {[
                { key: "", label: "Everyone" },
                { key: "me", label: "Mine" },
                { key: "none", label: "Nobody yet" },
                ...data.techs
                  .filter((t) => t.userId !== s.actor.id)
                  .map((t) => ({ key: t.userId, label: t.name })),
              ].map((o) => (
                <Link
                  key={o.key || "all"}
                  href={withKeep(
                    `/app/jobs?view=board${o.key ? `&tech=${o.key}` : ""}`,
                  )}
                  aria-current={(tech ?? "") === o.key ? "true" : undefined}
                >
                  {o.label}
                </Link>
              ))}
            </div>
          )}
          {data.pipeline && keep && (
            <p className="notice" role="status">
              Showing {filter.key !== "all" ? filter.label : "all"}
              {q ? ` matching “${q}”` : ""}.{" "}
              <Link href="/app/jobs?view=board">Show everything</Link>
            </p>
          )}
          {data.pipeline ? (
            <div className="job-board" aria-label="Jobs board">
              {STAGES.map((stage) => {
                const want = techOnly
                  ? techOnly
                  : tech === "me"
                    ? s.actor.id
                    : tech === "none"
                      ? null
                      : tech || undefined;
                const needle = (q ?? "").trim().toLowerCase();
                const cards = data
                  .pipeline!.columns[stage.key as StageKey].filter(
                    (c) => want === undefined || c.techId === want,
                  )
                  // The list's status filter and search apply here too.
                  .filter((c) =>
                    (filter.statuses as readonly string[]).includes(c.status),
                  )
                  .filter(
                    (c) =>
                      !needle ||
                      `${c.title} ${c.customerName} ${c.label ?? ""}`
                        .toLowerCase()
                        .includes(needle),
                  )
                  .sort((a, b) =>
                    sort === "amount"
                      ? b.amountCents - a.amountCents
                      : sort === "oldest"
                        ? b.ageDays - a.ageDays
                        : 0,
                  );
                const total = {
                  count: cards.length,
                  cents: cards.reduce((t, c) => t + c.amountCents, 0),
                };
                return (
                  <section
                    key={stage.key}
                    className="board-column"
                    aria-label={BOARD_TITLES(auto)[stage.key as StageKey]}
                  >
                    <h2>
                      {BOARD_TITLES(auto)[stage.key as StageKey]}{" "}
                      <span className="muted">{total.count}</span>
                      <span className="board-total">{money(total.cents)}</span>
                    </h2>
                    {cards.length === 0 && (
                      <p className="muted board-empty">Nothing here</p>
                    )}
                    {cards.map((c) => (
                      <Link
                        key={c.id}
                        href={`/app/jobs?job=${c.id}`}
                        className="board-card"
                        aria-label={`Open job: ${c.title} · ${statusLabels[c.status]}`}
                      >
                        <span className="board-card-top">
                          <strong>
                            {c.repeats && "↻ "}
                            {c.title}
                          </strong>
                          <strong>{money(c.amountCents)}</strong>
                        </span>
                        <span className="muted">
                          {[c.customerName, c.label]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                        <span className={boardTone(c.status, c.ageDays)}>
                          {boardNote(c, statusLabels[c.status])}
                        </span>
                        {holdNote(c.id) && (
                          <span className="board-note warn">
                            {holdNote(c.id)}
                          </span>
                        )}
                        {c.techId && (
                          <span className="board-tech">
                            {techName(c.techId)}
                          </span>
                        )}
                      </Link>
                    ))}
                  </section>
                );
              })}
            </div>
          ) : (
            <>
              <RecordSection
                title={auto ? "Find repair orders" : "Find jobs"}
                description="Search and filter the work below."
                className="record-page-tools"
              >
                <form
                  className="inline-search job-search"
                  method="get"
                  role="search"
                >
                  <input type="hidden" name="show" value={filter.key} />
                  <div className="job-search-fields">
                    <div>
                      <label htmlFor="job-search">
                        {auto ? "Find an RO" : "Find a job"}
                      </label>
                      <div className="search-controls">
                        <input
                          id="job-search"
                          name="q"
                          type="search"
                          defaultValue={q ?? ""}
                          maxLength={100}
                          placeholder="Job or customer name"
                        />
                        <button className="btn secondary">Search</button>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="job-sort">Sort</label>
                      <select
                        id="job-sort"
                        name="sort"
                        defaultValue={sort ?? "newest"}
                      >
                        <option value="newest">Newest first</option>
                        <option value="oldest">Oldest first</option>
                        <option value="status">By status</option>
                        <option value="amount">Biggest first</option>
                      </select>
                    </div>
                  </div>
                </form>
                {isFocusFilter(filter.key) && (
                  <p className="notice" role="status">
                    Showing {rows.length} {filter.label.toLowerCase()}.{" "}
                    <Link href="/app/jobs?show=all">
                      View all {auto ? "ROs" : "jobs"}
                    </Link>
                  </p>
                )}
                <div className="chip-links" role="group" aria-label="Show jobs">
                  {JOB_FILTERS.map((f) => (
                    <Link
                      key={f.key}
                      href={`/app/jobs?${new URLSearchParams({ show: f.key, ...(q ? { q } : {}), ...(sort ? { sort } : {}) })}`}
                      aria-current={filter.key === f.key ? "true" : undefined}
                    >
                      {f.key === "open"
                        ? `Active ${auto ? "ROs" : "jobs"}`
                        : f.label}{" "}
                      (
                      {
                        data.jobs.filter((j) =>
                          (f.statuses as readonly string[]).includes(
                            statusOf(j.id),
                          ),
                        ).length
                      }
                      )
                    </Link>
                  ))}
                </div>
                {filter.key === "open" && (
                  <p className="muted">
                    Work not yet closed, including billing and payment.
                  </p>
                )}
              </RecordSection>
              {!rows.length ? (
                <div className="empty-records">
                  <h2>
                    {q
                      ? auto
                        ? "No matching ROs"
                        : "No matching jobs"
                      : auto
                        ? "No repair jobs yet"
                        : "No jobs yet"}
                  </h2>
                  <p className="muted">
                    {q
                      ? "Try another name or filter. All matching jobs are searchable."
                      : "Start a new job from a customer, add the work, then send the estimate."}
                  </p>
                </div>
              ) : (
                <div className="record-work-sections" aria-label="Jobs">
                  <p className="muted">
                    {rows.length} matching {auto ? "ROs" : "jobs"} · Page{" "}
                    {pageNumber} of {pageCount}
                  </p>
                  {groupWork(visibleRows, (j) => statusOf(j.id))
                    .filter((group) => group.items.length > 0)
                    .map((group) => (
                      <RecordSection
                        key={group.key}
                        title={group.title}
                        description={group.description}
                        count={group.items.length}
                        className={`record-section-${group.key}`}
                      >
                        <ul className="record-work-grid">
                          {group.items.map((j) => {
                            const input = jobInput.parse(j.data);
                            const totals = calculateJob(
                              input.parts,
                              input.labor,
                            );
                            const flow = data.workflows.get(j.id);
                            const status = statusOf(j.id);
                            const approvedEstimate = flow?.latest?.estimate;
                            const awaiting = status === "sent";
                            const needsAppointment =
                              status === "won" &&
                              !flow?.repeats &&
                              !!approvedEstimate;
                            const nextAction = !canFollowUp
                              ? undefined
                              : status === "unbilled" && approvedEstimate
                                ? {
                                    label: "Prepare invoice",
                                    href: `/app/invoices?new=1&versionId=${approvedEstimate.id}`,
                                  }
                                : status === "invoiced" && flow?.currentInvoice
                                  ? {
                                      label: "Open invoice",
                                      href: `/app/invoices?invoiceId=${flow.currentInvoice.id}`,
                                    }
                                  : awaiting
                                    ? {
                                        label: "Follow up",
                                        href: followUpPath(j.id),
                                      }
                                    : needsAppointment
                                      ? {
                                          label: "Schedule approved repairs",
                                          href: `/app/schedule?${new URLSearchParams(
                                            {
                                              new: "1",
                                              jobId: j.id,
                                              customerId:
                                                approvedEstimate.customerId,
                                              ...(approvedEstimate.vehicleId
                                                ? {
                                                    vehicleId:
                                                      approvedEstimate.vehicleId,
                                                  }
                                                : {}),
                                              ...(approvedEstimate.serviceAssetId
                                                ? {
                                                    serviceAssetId:
                                                      approvedEstimate.serviceAssetId,
                                                  }
                                                : {}),
                                            },
                                          )}`,
                                        }
                                      : undefined;
                            const waitingDays = flow?.estimateSharedAt
                              ? Math.max(
                                  0,
                                  Math.floor(
                                    (Date.now() -
                                      flow.estimateSharedAt.getTime()) /
                                      86400000,
                                  ),
                                )
                              : null;
                            const owed =
                              flow?.currentInvoice && flow.balanceCents > 0
                                ? flow.balanceCents
                                : 0;
                            const customerName = data.options.customers.find(
                              (c) => c.id === input.customerId,
                            )?.name;
                            return (
                              <li key={j.id}>
                                <WorkCard
                                  href={`/app/jobs?job=${j.id}`}
                                  reference={jobReference(
                                    j.id,
                                    auto,
                                    j.roNumber,
                                  )}
                                  title={`${input.repeat ? "↻ " : ""}${j.title}`}
                                  customer={customerName}
                                  detail={
                                    awaiting && waitingDays !== null
                                      ? `Waiting for approval · ${waitingDays === 0 ? "today" : `${waitingDays} day${waitingDays === 1 ? "" : "s"}`}`
                                      : needsAppointment
                                        ? "Needs an appointment"
                                        : `Opened ${j.createdAt.toLocaleDateString("en-US", { timeZone: data.profile?.timezone || "America/Chicago", month: "short", day: "numeric" })}`
                                  }
                                  status={statusLabels[status]}
                                  statusClass={statusTone(status)}
                                  amount={money(
                                    owed ||
                                      (flow?.latest?.authorization
                                        ? (authorizedCents(flow) ?? 0)
                                        : totals.subtotalCents),
                                  )}
                                  amountLabel={
                                    owed
                                      ? "Balance due"
                                      : flow?.latest?.authorization
                                        ? "Approved"
                                        : "Estimate"
                                  }
                                  ariaLabel={`Open job: ${j.title} · ${statusLabels[status]}`}
                                  nextAction={nextAction}
                                />
                                {holdNote(j.id) && (
                                  <p className="notice">{holdNote(j.id)}</p>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </RecordSection>
                    ))}
                  {pageCount > 1 && (
                    <div
                      className="money-actions"
                      role="group"
                      aria-label="Job pages"
                    >
                      {pageNumber > 1 && (
                        <Link
                          className="btn secondary"
                          href={pageHref(pageNumber - 1)}
                        >
                          Previous jobs
                        </Link>
                      )}
                      {pageNumber < pageCount && (
                        <Link
                          className="btn secondary"
                          href={pageHref(pageNumber + 1)}
                        >
                          Next jobs
                        </Link>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </HydratedMain>
  );
}

const BOARD_TITLES = (auto: boolean): Record<StageKey, string> => ({
  estimate: auto ? "Estimates" : "Bids",
  approved: auto ? "Approved" : "Won",
  working: auto ? "In the shop" : "In progress",
  invoice: "Ready to invoice",
  unpaid: "Unpaid",
});

// The one line on a board card that says what's going on and for how long.
function boardNote(
  c: { status: string; ageDays: number; nextVisit: Date | null },
  label: string,
) {
  const age =
    c.ageDays === 0 ? "today" : `${c.ageDays} day${c.ageDays === 1 ? "" : "s"}`;
  if (c.status === "draft") return "Not sent yet";
  if (c.status === "sent")
    return `Sent ${age === "today" ? "today" : `${age} ago`}`;
  if (c.status === "won") return "Not scheduled";
  if (c.status === "scheduled" && c.nextVisit)
    return `Booked ${c.nextVisit.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
  if (c.status === "invoiced")
    return c.ageDays >= 14
      ? `Overdue · ${age}`
      : `Invoice sent ${age === "today" ? "today" : `${age} ago`}`;
  return label;
}
function boardTone(status: string, ageDays: number) {
  if (status === "invoiced" && ageDays >= 14) return "board-note bad";
  if (
    status === "draft" ||
    status === "won" ||
    status === "unbilled" ||
    status === "invoiced"
  )
    return "board-note warn";
  if (status === "in_progress") return "board-note info";
  return "board-note";
}

// "0:42" since the clock started.
function clockText(started: Date) {
  const m = Math.max(0, Math.floor((Date.now() - started.getTime()) / 60000));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}
