import type { ReactNode } from "react";
import Link from "next/link";
import { FollowStep } from "./follow-step";
import type { JobWorkflow } from "@/domain/job-workflow";

type Stage = JobWorkflow["stage"];

type Step =
  | "intake"
  | "inspection"
  | "proposal"
  | "approval"
  | "repair"
  | "invoice"
  | "payment";

const stages: { id: Step; label: string }[] = [
  { id: "intake", label: "Intake" },
  { id: "inspection", label: "Inspect" },
  { id: "proposal", label: "Proposal" },
  { id: "approval", label: "Approve" },
  { id: "repair", label: "Repair" },
  { id: "invoice", label: "Invoice" },
  { id: "payment", label: "Payment" },
];

const descriptions: Partial<
  Record<Stage, { title: string; detail: string; step: Step }>
> = {
  awaiting: {
    title: "Review customer approval",
    detail:
      "The customer packet is ready on this RO. Review the documents, send the proposal, and track the response below.",
    step: "approval",
  },
  declined: {
    title: "Review declined recommendations",
    detail:
      "Keep the declined work in the RO history. Review any approved work before proceeding.",
    step: "approval",
  },
  ready: {
    title: "Approved work is ready",
    detail:
      "Only customer-authorized work can be released to the assigned technician.",
    step: "repair",
  },
  working: {
    title: "Repairs in progress",
    detail:
      "The technician completes approved work and hands the RO back to the service advisor.",
    step: "repair",
  },
  bill: {
    title: "Prepare the final invoice",
    detail:
      "Review completed work, create the invoice, and send it to the customer for payment.",
    step: "invoice",
  },
  payment: {
    title: "Collect payment",
    detail:
      "Open the payment record, confirm payment, and prepare the vehicle for release.",
    step: "payment",
  },
  paid: {
    title: "Paid — ready for pickup",
    detail:
      "Payment has been recorded. Finish the vehicle pickup and close out the RO.",
    step: "payment",
  },
  attention: {
    title: "Payment needs review",
    detail: "Resolve the payment status before closing this repair order.",
    step: "payment",
  },
};

export function RoStageSummary({
  inspectionComplete,
  hasEstimate,
  hasPricedDraft = false,
  reviewHref,
  technicianAssigned,
  stage,
  editHref,
  documentsHref,
  proposalHref,
  workflowHref,
  technicianHref,
  invoiceAction,
  paymentHref,
  stepWork,
  technicianName,
  releaseAction,
  released = false,
}: {
  inspectionComplete: boolean;
  hasEstimate: boolean;
  hasPricedDraft?: boolean;
  reviewHref?: string;
  technicianAssigned: boolean;
  stage?: Stage;
  statusLabel?: string;
  editHref: string;
  documentsHref: string;
  proposalHref?: string;
  workflowHref?: string;
  // Bill-stage control that creates the invoice in place.
  invoiceAction?: ReactNode;
  // The open invoice, where payment is recorded.
  paymentHref?: string;
  // The viewer is also the assigned technician: the inspection or repair
  // work itself, shown in place instead of on a separate technician page.
  stepWork?: ReactNode;
  // Who the step is waiting on when someone else is the technician.
  technicianName?: string;
  technicianHref?: string;
  // Paid stage: the release control, shown as this step's action.
  releaseAction?: ReactNode;
  released?: boolean;
}) {
  const waiting = !inspectionComplete && !hasEstimate;
  // A signed estimate was changed (for example, a lower price on declined
  // work): the revised estimate must be reviewed and sent before anything else.
  const revising = hasEstimate && hasPricedDraft;
  const current: Step = waiting
    ? technicianAssigned
      ? "inspection"
      : "intake"
    : !hasEstimate || revising
      ? "proposal"
      : (descriptions[stage ?? "draft"]?.step ?? "approval");
  // A released vehicle has finished every step, including payment.
  const active = released
    ? stages.length
    : stages.findIndex((s) => s.id === current);
  const title =
    waiting && !technicianAssigned
      ? "Assign a technician"
      : waiting
        ? stepWork
          ? "Inspect the vehicle"
          : `Waiting on ${technicianName ?? "the technician"} to inspect`
        : !hasEstimate
          ? hasPricedDraft
            ? "Review customer packet"
            : "Price the inspection recommendations"
          : (descriptions[stage ?? "draft"]?.title ??
            "Review the next service step");
  const detail =
    waiting && !technicianAssigned
      ? "Select one technician for the entire RO. The technician receives the inspection task."
      : waiting
        ? stepWork
          ? "Pick up the vehicle, mark each item, then submit. You go straight to pricing next."
          : "You'll get a task as soon as the inspection is submitted. Nothing to do here yet."
        : !hasEstimate
          ? hasPricedDraft
            ? "Pricing is saved. Review the documents and finalize the packet below."
            : "Build parts and labor, then review and send the proposal directly on the RO Overview."
          : (descriptions[stage ?? "draft"]?.detail ??
            "Review the customer proposal and response below on this RO.");
  const repairStep = ["ready", "working"].includes(stage ?? "");
  const shownTitle = released
    ? "Vehicle released · job closed"
    : revising
      ? "Send the revised estimate"
      : repairStep && hasEstimate
        ? stepWork
          ? "Do the approved repairs"
          : `Waiting on ${technicianName ?? "the technician"} to finish repairs`
        : title;
  const shownDetail = released
    ? "Payments, the signed estimate and the receipt stay in this RO’s documents."
    : revising
      ? "The changes are saved. Review the revised estimate below and send it; the customer approves it again."
      : repairStep && hasEstimate
        ? stepWork
          ? "Mark each repair done, confirm the final check, then finish. The invoice is next."
          : "You'll get a task when the work is finished and ready to invoice."
        : detail;
  const nextHref = revising
    ? (reviewHref ?? editHref)
    : waiting && !technicianAssigned
      ? null
      : waiting
        ? null
        : !hasEstimate
          ? hasPricedDraft
            ? (reviewHref ?? editHref)
            : editHref
          : ["awaiting", "declined", "draft"].includes(stage ?? "draft")
            ? (proposalHref ?? documentsHref)
            : ["ready", "working"].includes(stage ?? "")
              ? null
              : ["payment", "attention"].includes(stage ?? "") && paymentHref
                ? paymentHref
                : ["ready", "working", "bill", "payment", "attention"].includes(
                      stage ?? "",
                    )
                  ? workflowHref
                  : null;
  const nextLabel = revising
    ? "Review & send revised estimate"
    : waiting
      ? "Open technician inspection"
      : !hasEstimate
        ? hasPricedDraft
          ? "Review & finalize packet"
          : "Price parts & labor"
        : ["ready", "working"].includes(stage ?? "")
          ? technicianHref
            ? "Do the approved repairs"
            : "Review approved work"
          : stage === "bill"
            ? "Prepare invoice"
            : ["payment", "attention"].includes(stage ?? "")
              ? paymentHref
                ? "Take payment"
                : "Review payment"
              : "Review customer proposal";

  return (
    <section
      className="ro-stage-panel ro-guided-stage"
      aria-label="Repair order progress"
    >
      <FollowStep step={`${active}:${shownTitle}`} />
      <p className="muted ro-stage-eyebrow">
        {released
          ? "ALL STEPS DONE"
          : `CURRENT STEP · ${active + 1} OF ${stages.length}`}
      </p>
      <ol className="ro-progress" aria-label="Service progress">
        {stages.map((step, index) => (
          <li
            key={step.id}
            className={
              index === active
                ? "is-current"
                : index < active
                  ? "is-complete"
                  : ""
            }
            aria-current={index === active ? "step" : undefined}
          >
            <span className="ro-progress-dot" aria-hidden="true">
              {index < active ? "✓" : index + 1}
            </span>
            <span>{step.label}</span>
          </li>
        ))}
      </ol>
      <div className="ro-stage-next">
        <h3>{shownTitle}</h3>
        <p className="ro-stage-description">{shownDetail}</p>
        {stepWork &&
        !revising &&
        (waiting || (repairStep && hasEstimate)) ? null : stage === "bill" &&
          invoiceAction ? (
          invoiceAction
        ) : stage === "paid" && (releaseAction || released) ? (
          released ? (
            <Link
              className="btn primary"
              data-ux-primary="true"
              href="/app/jobs"
            >
              Back to repair orders
            </Link>
          ) : (
            releaseAction
          )
        ) : (
          nextHref && (
            <Link className="btn primary" href={nextHref}>
              {nextLabel}
            </Link>
          )
        )}
        {hasEstimate &&
          !nextHref &&
          stage === "paid" &&
          !releaseAction &&
          !released && (
            <span className="muted ro-stage-complete">
              Service workflow complete
            </span>
          )}
      </div>
      {stepWork && !revising && (waiting || (repairStep && hasEstimate)) && (
        <div className="ro-stage-work" id="ro-stage-work">
          {stepWork}
        </div>
      )}
    </section>
  );
}
