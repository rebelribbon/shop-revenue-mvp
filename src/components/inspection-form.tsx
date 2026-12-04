"use client";

import { useRouter } from "next/navigation";
import { showNextStep } from "@/lib/next-step-scroll";
import { tireReadings } from "@/lib/inspection-templates";
import { diagnosisText } from "@/lib/diagnosis-text";
import { useMediaTransfers } from "./media-transfers";
import { FINDING_BLANK, findingSuggestions } from "@/lib/shop-workflow";
import { useRef, useState } from "react";
import type {
  InspectionItem,
  InspectionStatus,
  InspectionAssessment,
} from "@/lib/inspection-templates";
import { saveInspectionAction } from "@/server/actions/inspections";
import { useActionHydration } from "./action-hydration";
import { MediaUploader } from "./media-uploader";

const CONDITIONS: { value: InspectionStatus; label: string }[] = [
  { value: "good", label: "Pass" },
  { value: "watch", label: "Caution" },
  { value: "fix", label: "Fail" },
  { value: "na", label: "N/A" },
];
const conditionLabel = (status: InspectionStatus) =>
  CONDITIONS.find((c) => c.value === status)?.label ?? "Unchecked";
const needsFindings = (item: InspectionItem) =>
  item.status === "watch" || item.status === "fix";
const pointComplete = (item: InspectionItem) =>
  item.status !== "unchecked" &&
  (!needsFindings(item) ||
    (!!item.note.trim() && !item.note.includes(FINDING_BLANK))) &&
  (item.status !== "fix" || !!item.recommendedWork?.trim());
const sectionName = (item: InspectionItem) => item.section || "Inspection";

export function InspectionForm({
  jobId,
  customerId,
  vehicleId,
  serviceAssetId,
  initial,
  readOnly,
  completed = false,
  initialAssessment,
  automotive = true,
  exitHref = "/app/tasks",
  mediaRequirements = { photos: false, videos: false },
}: {
  jobId: string;
  customerId: string;
  vehicleId?: string | null;
  serviceAssetId?: string | null;
  initial: InspectionItem[];
  readOnly: boolean;
  completed?: boolean;
  initialAssessment: InspectionAssessment;
  // Where "Save and exit" goes.
  exitHref?: string;
  automotive?: boolean;
  mediaRequirements?: { photos: boolean; videos: boolean };
}) {
  const router = useRouter();
  const transfers = useMediaTransfers();
  const headingRef = useRef<HTMLElement>(null);
  const ready = useActionHydration();
  const [items, setItems] = useState(initial);
  const [assessment, setAssessment] = useState(initialAssessment);
  const [reviewSection, setReviewSection] = useState(() =>
    initial[0] ? sectionName(initial[0]) : "",
  );
  const sections = [...new Set(initial.map(sectionName))];
  // One screen per VEHICLE SYSTEM, not one screen per checklist point.
  // -1: pickup; 0..N-1: system inspection; N: final review.
  const [step, setStep] = useState(() => {
    if (readOnly || completed) return sections.length;
    if (!initialAssessment.vehiclePickedUp || !initialAssessment.bay.trim())
      return -1;
    const nextSection = sections.findIndex((name) =>
      initial.some(
        (item) => sectionName(item) === name && !pointComplete(item),
      ),
    );
    return nextSection === -1 ? sections.length : nextSection;
  });
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const review = step === sections.length;
  const pickup = step === -1;
  const activeSection = sections[step] ?? null;
  const activeItems = items.filter(
    (item) => sectionName(item) === activeSection,
  );
  const checked = items.filter((item) => item.status !== "unchecked").length;
  const allComplete = items.every(pointComplete);
  const pickupComplete = assessment.vehiclePickedUp && !!assessment.bay.trim();
  const canSubmit =
    pickupComplete && !!assessment.diagnosis.trim() && allComplete;
  const canEdit = !readOnly && !completed;
  const disabled = !ready || pending || !canEdit;
  const sectionReady =
    activeItems.length > 0 && activeItems.every(pointComplete);

  function update(key: string, changes: Partial<InspectionItem>) {
    setItems((current) =>
      current.map((item) =>
        item.key === key ? { ...item, ...changes } : item,
      ),
    );
    setMessage("");
  }

  async function persist(submit: boolean) {
    if (!canEdit || !ready || pending) return false;
    if (transfers.pending) {
      setMessage(
        "Wait for photo and video uploads to finish before submitting.",
      );
      return false;
    }
    if (submit && !canSubmit) {
      setMessage(
        "Complete every checklist item and add your diagnosis before submission.",
      );
      return false;
    }
    setPending(true);
    setMessage("");
    try {
      const result = await saveInspectionAction({
        jobId,
        items: JSON.stringify(items),
        submit,
        assessment: {
          diagnosis: assessment.diagnosis,
          bay: assessment.bay,
          vehiclePickedUp: assessment.vehiclePickedUp,
        },
        clientRequestId: requestId,
      });
      if (!result.ok) {
        setMessage(result.error.message);
        return false;
      }
      setRequestId(crypto.randomUUID());
      setMessage(
        submit ? "Inspection submitted to the advisor." : "Progress saved.",
      );
      if (submit) {
        showNextStep();
        router.refresh();
      }
      return true;
    } catch {
      setMessage("Could not save. Your answers remain here. Please retry.");
      return false;
    } finally {
      setPending(false);
    }
  }

  function scrollToCurrentStep() {
    headingRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function next() {
    if (pickup && !pickupComplete) {
      setMessage("Confirm pickup and enter the rack or bay.");
      return;
    }
    if (activeSection && !sectionReady) {
      setMessage(
        "Complete each item in this section. Caution and Fail need findings (fill in any __ blanks); Fail also needs a repair recommendation.",
      );
      return;
    }
    if (await persist(false)) {
      setStep((current) => current + 1);
      // The next system renders above the fixed mobile action bar. Without
      // moving the viewport, it looks like the button did nothing.
      scrollToCurrentStep();
    }
  }

  // A completed inspection is a report, not an editable 40-point wizard.
  // Advisors see the findings first and can expand the complete record on demand.
  if (readOnly && completed) {
    const flagged = items.filter(needsFindings);
    const passed = items.filter((item) => item.status === "good").length;
    const caution = items.filter((item) => item.status === "watch").length;
    const failed = items.filter((item) => item.status === "fix").length;
    return (
      <section
        className="inspection-result"
        aria-label="Completed inspection report"
      >
        <div className="inspection-result-summary">
          <div>
            <p className="muted">
              {items.length === 0
                ? "DIAGNOSIS ONLY — CHECKLIST SKIPPED"
                : `INSPECTION COMPLETE · ${items.length} ITEMS`}
            </p>
            <h3>
              {items.length
                ? `${flagged.length} findings need attention`
                : "Diagnosis recorded; no checklist results"}
            </h3>
          </div>
          {items.length > 0 && (
            <div className="inspection-result-counts">
              <span className="is-pass">{passed} pass</span>
              <span className="is-caution">{caution} caution</span>
              <span className="is-fail">{failed} fail</span>
            </div>
          )}
        </div>
        {assessment.diagnosis.trim() && (
          <div className="inspection-result-diagnosis">
            <strong>Technician diagnosis</strong>
            <p>{diagnosisText(assessment.diagnosis)}</p>
          </div>
        )}
        <div className="inspection-result-findings">
          <h4>Recommendations &amp; findings</h4>
          {flagged.length === 0 && (
            <p className="muted">No caution or failed items recorded.</p>
          )}
          {flagged.map((item) => (
            <article key={item.key} className="inspection-result-finding">
              <div className="inspection-result-finding-head">
                <strong>{item.label}</strong>
                <span
                  className={item.status === "fix" ? "is-fail" : "is-caution"}
                >
                  {conditionLabel(item.status)}
                </span>
              </div>
              {item.note && <p>{item.note}</p>}
              {item.recommendedWork && (
                <p>
                  <strong>Recommended:</strong> {item.recommendedWork}
                </p>
              )}
              {item.measurements &&
                Object.keys(item.measurements).length > 0 && (
                  <p className="muted">
                    Measurements:{" "}
                    {Object.entries(item.measurements)
                      .filter((entry) => entry[1] !== "")
                      .map(
                        ([position, value]) =>
                          `${position.toUpperCase()} ${value}`,
                      )
                      .join(" · ")}
                  </p>
                )}
            </article>
          ))}
        </div>
        <details className="inspection-result-full">
          <summary>View full {items.length}-point inspection</summary>
          <label className="inspection-result-section-picker">
            Vehicle system
            <select
              value={reviewSection}
              onChange={(event) => setReviewSection(event.target.value)}
            >
              {sections.map((name) => (
                <option key={name} value={name}>
                  {name} ·{" "}
                  {items.filter((item) => sectionName(item) === name).length}{" "}
                  items
                </option>
              ))}
            </select>
          </label>
          <ul className="inspection-result-section-items">
            {items
              .filter((item) => sectionName(item) === reviewSection)
              .map((item) => (
                <li key={item.key}>
                  <span>{item.label}</span>
                  <strong>{conditionLabel(item.status)}</strong>
                </li>
              ))}
          </ul>
        </details>
      </section>
    );
  }

  return (
    <div className="inspection inspection-wizard" data-ux-ready={ready}>
      <header ref={headingRef} className="inspection-section-header">
        {items.length === 0 && (
          <p className="notice">
            Diagnosis only — checklist skipped. Other components were not
            assessed.
          </p>
        )}
        <p className="muted">
          {automotive ? "Vehicle inspection" : "Service inspection"} · {checked}{" "}
          of {items.length} checked
        </p>
        <progress
          value={checked}
          max={Math.max(items.length, 1)}
          aria-label="Inspection completion"
          style={{ width: "100%" }}
        />
        <h3>
          {pickup
            ? automotive
              ? "Pick up vehicle"
              : "Arrive at job"
            : review
              ? "Review and submit"
              : activeSection}
        </h3>
        {activeSection && (
          <p className="muted">
            System {step + 1} of {sections.length} ·{" "}
            {activeItems.filter((item) => item.status !== "unchecked").length}/
            {activeItems.length} checked
          </p>
        )}
      </header>

      {pickup && (
        <fieldset disabled={disabled}>
          <p>
            Start here. The inspection and diagnosis are completed at the
            vehicle.
          </p>
          <label>
            <input
              type="checkbox"
              checked={assessment.vehiclePickedUp}
              onChange={(e) =>
                setAssessment((a) => ({
                  ...a,
                  vehiclePickedUp: e.target.checked,
                }))
              }
            />
            {automotive ? "I have the vehicle" : "I am at the job"}
          </label>
          <label htmlFor={`inspection-bay-${jobId}`}>
            {automotive ? "Rack / bay" : "Work area"}
          </label>
          <input
            id={`inspection-bay-${jobId}`}
            required
            maxLength={120}
            placeholder={automotive ? "e.g. Bay 2" : "e.g. Back yard"}
            value={assessment.bay}
            onChange={(e) =>
              setAssessment((a) => ({ ...a, bay: e.target.value }))
            }
          />
        </fieldset>
      )}

      {activeSection && (
        <section aria-label={activeSection} className="inspection-system">
          <p className="muted">
            Mark each item. Add details only when something needs attention.
          </p>
          {activeItems.map((item) => (
            <div
              key={item.key}
              className={`inspection-point is-${item.status}`}
            >
              <fieldset disabled={disabled}>
                <legend>
                  <strong>{item.label}</strong>
                </legend>
                {item.hint && <p className="muted">{item.hint}</p>}
                <div
                  className="inspection-choices"
                  aria-label={`Condition for ${item.label}`}
                >
                  {CONDITIONS.map((condition) => (
                    <label
                      key={condition.value}
                      className={`choice-${condition.value}`}
                    >
                      <input
                        type="radio"
                        name={`insp-${item.key}`}
                        checked={item.status === condition.value}
                        onChange={() =>
                          update(item.key, {
                            status: condition.value,
                            note:
                              condition.value === "good" ||
                              condition.value === "na"
                                ? ""
                                : item.note,
                            recommendedWork:
                              condition.value === "good" ||
                              condition.value === "na"
                                ? ""
                                : item.recommendedWork,
                          })
                        }
                      />
                      {condition.label}
                    </label>
                  ))}
                </div>
                {needsFindings(item) && (
                  <div className="inspection-point-findings">
                    <label htmlFor={`insp-suggestion-${item.key}`}>
                      Quick wording (optional)
                    </label>
                    <select
                      id={`insp-suggestion-${item.key}`}
                      value=""
                      onChange={(e) => {
                        if (!e.target.value) return;
                        const note = item.note
                          ? item.note + "\n" + e.target.value
                          : e.target.value;
                        update(item.key, { note });
                        // Put the cursor on the first blank to fill in.
                        const blank = note.indexOf(FINDING_BLANK);
                        if (blank >= 0)
                          requestAnimationFrame(() => {
                            const box = document.getElementById(
                              `insp-note-${item.key}`,
                            ) as HTMLTextAreaElement | null;
                            box?.focus();
                            box?.setSelectionRange(
                              blank,
                              blank + FINDING_BLANK.length,
                            );
                          });
                      }}
                    >
                      <option value="">
                        Choose wording (customer sees it)
                      </option>
                      {findingSuggestions(item.label).map((text) => (
                        <option value={text} key={text}>
                          {text}
                        </option>
                      ))}
                    </select>
                    <label htmlFor={`insp-note-${item.key}`}>
                      What did you find? *
                    </label>
                    <textarea
                      id={`insp-note-${item.key}`}
                      rows={2}
                      maxLength={1000}
                      required
                      placeholder="Describe the condition or measurement"
                      value={item.note}
                      onChange={(e) =>
                        update(item.key, { note: e.target.value })
                      }
                    />
                    <label htmlFor={`insp-repair-${item.key}`}>
                      Recommended work{" "}
                      {item.status === "fix" ? "*" : "(optional)"}
                    </label>
                    <input
                      id={`insp-repair-${item.key}`}
                      required={item.status === "fix"}
                      maxLength={200}
                      placeholder="Example: Replace front pads"
                      value={item.recommendedWork ?? ""}
                      onChange={(e) =>
                        update(item.key, { recommendedWork: e.target.value })
                      }
                    />
                    <details className="inspection-evidence">
                      <summary>
                        Add finding photo
                        {mediaRequirements.photos
                          ? " (required)"
                          : " (optional)"}
                      </summary>
                      <MediaUploader
                        purpose="finding"
                        customerId={customerId}
                        jobId={jobId}
                        vehicleId={vehicleId}
                        serviceAssetId={serviceAssetId}
                        inspectionItemKey={item.key}
                        inspectionItemLabel={item.label}
                      />
                    </details>
                  </div>
                )}
                {(() => {
                  const readings = tireReadings(item);
                  if (
                    !readings ||
                    item.status === "na" ||
                    item.status === "unchecked"
                  )
                    return null;
                  return (
                    <div className="inspection-readings">
                      <p>
                        <strong>{readings.heading}</strong>
                      </p>
                      {readings.positions.map((position) => (
                        <label key={position}>
                          {position.toUpperCase()}
                          <input
                            type="number"
                            min="0"
                            inputMode="decimal"
                            value={item.measurements?.[position] ?? ""}
                            onChange={(e) =>
                              update(item.key, {
                                measurements: {
                                  ...item.measurements,
                                  [position]: e.target.value,
                                },
                              })
                            }
                          />
                        </label>
                      ))}
                    </div>
                  );
                })()}
              </fieldset>
            </div>
          ))}
        </section>
      )}

      {review && (
        <section className="inspection-review" aria-label="Review inspection">
          <p>
            <strong>Pass:</strong>{" "}
            {items.filter((i) => i.status === "good").length}
            {" · "}
            <strong>Caution:</strong>{" "}
            {items.filter((i) => i.status === "watch").length}
            {" · "}
            <strong>Fail:</strong>{" "}
            {items.filter((i) => i.status === "fix").length}
            {" · "}
            <strong>N/A:</strong>{" "}
            {items.filter((i) => i.status === "na").length}
          </p>
          <label htmlFor={`inspection-diagnosis-${jobId}`}>
            Technician diagnosis
          </label>
          {canEdit ? (
            <textarea
              id={`inspection-diagnosis-${jobId}`}
              rows={4}
              required
              maxLength={4000}
              placeholder="Concern, tests completed, findings and conclusion"
              value={assessment.diagnosis}
              onChange={(e) =>
                setAssessment((a) => ({ ...a, diagnosis: e.target.value }))
              }
              disabled={!ready || pending}
              aria-describedby={
                assessment.diagnosis.trim()
                  ? undefined
                  : `inspection-diagnosis-hint-${jobId}`
              }
            />
          ) : (
            <p>{assessment.diagnosis || "No diagnosis recorded."}</p>
          )}
          {canEdit && !assessment.diagnosis.trim() && (
            <p className="notice" id={`inspection-diagnosis-hint-${jobId}`}>
              Add the technician diagnosis to submit.
            </p>
          )}
          {sections.map((name, index) => {
            const group = items.filter((item) => sectionName(item) === name);
            const flagged = group.filter(needsFindings);
            return (
              <details key={name}>
                <summary>
                  {name} · {group.filter(pointComplete).length}/{group.length}{" "}
                  complete
                </summary>
                {group.map((item) => (
                  <p key={item.key}>
                    <strong>{item.label}</strong>: {conditionLabel(item.status)}
                    {item.note ? ` — ${item.note}` : ""}
                    {item.recommendedWork ? ` · ${item.recommendedWork}` : ""}
                  </p>
                ))}
                {canEdit && (
                  <button
                    type="button"
                    className="btn secondary"
                    onClick={() => {
                      setStep(index);
                      scrollToCurrentStep();
                    }}
                    disabled={pending}
                  >
                    Edit {name}
                  </button>
                )}
                {flagged.length > 0 && (
                  <p className="muted">{flagged.length} item(s) flagged</p>
                )}
              </details>
            );
          })}
          <section className="inspection-summary-video">
            <h4>
              Technician summary video
              {mediaRequirements.videos ? " (required)" : " (optional)"}
            </h4>
            <p className="muted">
              Introduce yourself, briefly explain what passed and the items
              needing attention, and direct questions to the service advisor.
              The advisor reviews the video before it is shared.
            </p>
            {canEdit && (
              <MediaUploader
                purpose="walkaround"
                customerId={customerId}
                jobId={jobId}
                vehicleId={vehicleId}
                serviceAssetId={serviceAssetId}
              />
            )}
          </section>
          {canEdit &&
            (mediaRequirements.photos || mediaRequirements.videos) && (
              <p className="muted">
                Shop policy requires media uploads before submission. Follow the
                required labels above.
              </p>
            )}
          {canEdit && (!allComplete || !pickupComplete) && (
            // Name exactly what is still missing, nothing else. A missing
            // diagnosis is flagged beside its own field above.
            <ul role="alert" className="notice">
              {!pickupComplete && (
                <li>Go back to “Pick up vehicle” and enter the rack or bay.</li>
              )}
              {items.some((i) => i.status === "unchecked") && (
                <li>
                  Mark the{" "}
                  {items.filter((i) => i.status === "unchecked").length}{" "}
                  unchecked item(s).
                </li>
              )}
              {items.some(
                (i) => i.status !== "unchecked" && !pointComplete(i),
              ) && (
                <li>
                  Add what you found and the recommended work for{" "}
                  {items
                    .filter(
                      (i) => i.status !== "unchecked" && !pointComplete(i),
                    )
                    .map((i) => i.label)
                    .join(", ")}
                  .
                </li>
              )}
            </ul>
          )}
        </section>
      )}

      {canEdit && (
        <footer className="inspection-submit-actions">
          <nav className="inspection-group-nav" aria-label="Inspection steps">
            {step > -1 && (
              <button
                className="btn secondary"
                type="button"
                onClick={() => {
                  setStep((current) => current - 1);
                  scrollToCurrentStep();
                }}
                disabled={!ready || pending}
              >
                Back
              </button>
            )}
            {review ? (
              <button
                className="btn primary"
                type="button"
                disabled={!ready || pending || !canSubmit}
                onClick={() => void persist(true)}
              >
                Submit inspection to advisor
              </button>
            ) : (
              <button
                className="btn primary"
                type="button"
                // Stays clickable: a click on an unfinished step says what is
                // missing instead of a grey button that silently does nothing.
                disabled={!ready || pending}
                onClick={() => void next()}
              >
                {pickup
                  ? "Start inspection"
                  : step === sections.length - 1
                    ? "Review inspection"
                    : "Save and continue"}
              </button>
            )}
          </nav>
          <button
            type="button"
            className="btn secondary"
            disabled={!ready || pending}
            onClick={async () => {
              if (await persist(false)) router.push(exitHref);
            }}
          >
            Save and exit
          </button>
        </footer>
      )}
      {completed && (
        <p className="notice ok">Inspection submitted to the advisor.</p>
      )}
      <p role="status">{pending ? "Saving progress…" : message}</p>
    </div>
  );
}
