"use client";
import { lineName } from "@/lib/repair-groups";
import { tireReadings } from "@/lib/inspection-templates";
import { useActionHydration } from "./action-hydration";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { signEstimateAction } from "@/server/actions/estimates";
import type { EstimateSnapshot } from "@/db/schema/m3";
import type { LineDecision, SignatureStrokes } from "@/lib/estimate-decisions";
import { estimateTotals } from "@/lib/estimate-tax";

const money = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    cents / 100,
  );

const statusText = { fix: "Needs attention now", watch: "Service soon" };
const wheels = { lf: "LF", rf: "RF", lr: "LR", rr: "RR", spare: "Spare" };

// The customer's review, as the advisor presents it: (1) what they came in
// for, (2) the technician's inspection with photos and video, (3) the work
// the shop recommends, then (4) signing. Estimates with no inspection and no
// recommendations stay on one screen.
type Step = "request" | "inspection" | "recommended" | "sign";
const stepTitle: Record<Step, string> = {
  request: "Your visit & diagnosis",
  inspection: "Inspection summary",
  recommended: "Choose repairs",
  sign: "Authorization & signature",
};
const recommendationReason = (
  source: EstimateSnapshot["lines"][number]["recommendationSource"],
) => {
  switch (source) {
    case "inspection":
      return "Based on an inspection finding";
    case "maintenance":
      return "Recommended maintenance based on time, mileage, or service history";
    case "diagnosis":
      return "Recommended from the diagnosis of your original concern";
    case "advisor":
      return "Additional shop recommendation";
    case "prior":
      return "Previously recommended work";
    default:
      return null;
  }
};

function DiagnosisSummary({ diagnosis }: { diagnosis?: string | null }) {
  if (!diagnosis?.trim()) return <p>No separate diagnosis was recorded.</p>;
  let fields: Record<string, unknown> | null = null;
  try {
    const value: unknown = JSON.parse(diagnosis);
    if (value && typeof value === "object" && !Array.isArray(value))
      fields = value as Record<string, unknown>;
  } catch {
    // Older estimates may contain ordinary technician notes.
  }
  if (!fields) return <p style={{ whiteSpace: "pre-wrap" }}>{diagnosis}</p>;
  const labels = [
    ["symptoms", "What we found"],
    ["tests", "How we checked"],
    ["cause", "Likely cause"],
    ["recommendation", "Our recommendation"],
    ["codes", "Diagnostic codes"],
  ];
  return (
    <div className="estimate-diagnosis">
      {fields.confirmed === "yes" && <p>Diagnosis confirmed</p>}
      <dl>
        {labels.map(([key, label]) => {
          const value = fields[key];
          if (typeof value !== "string" || !value.trim()) return null;
          if (key === "codes" && value.trim().toLowerCase() === "none")
            return null;
          return (
            <div key={key}>
              <dt>
                <strong>{label}</strong>
              </dt>
              <dd>{value}</dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

export function EstimateSignature({
  token,
  snapshot: s,
  media,
}: {
  token: string;
  snapshot: EstimateSnapshot;
  // Photos and video the shop chose to show, rendered by the page.
  media?: ReactNode;
}) {
  const requested = s.lines.filter((l) => !l.recommended);
  const recommended = s.lines.filter((l) => l.recommended);
  const steps: Step[] =
    s.inspection || recommended.length || s.concerns
      ? // A diagnosis-only visit has no checklist to show; skip that page
        // unless the shop shared photos or video.
        s.inspection?.checklistMode === "skip" && !s.photos?.length
        ? ["request", "recommended", "sign"]
        : ["request", "inspection", "recommended", "sign"]
      : [];
  const number = (step: Step) => `${steps.indexOf(step) + 1}.`;
  const [stepIndex, setStepIndex] = useState(0);
  const titleFor = (step: Step) =>
    step !== "inspection"
      ? stepTitle[step]
      : s.inspection?.checklistMode === "skip"
        ? "Diagnosis only"
        : s.inspection?.checklistMode === "quick"
          ? "Quick 10-point inspection"
          : "40-point inspection";
  const stepHeading = useRef<HTMLParagraphElement>(null);
  const previousStep = useRef(stepIndex);
  useLayoutEffect(() => {
    if (previousStep.current === stepIndex) return;
    previousStep.current = stepIndex;
    stepHeading.current?.focus({ preventScroll: true });
    stepHeading.current?.scrollIntoView({
      block: "start",
      behavior: "instant",
    });
  }, [stepIndex]);
  const step: Step | null = steps.length ? steps[stepIndex] : null;
  // On a revised estimate, work the customer already approved at the same
  // price starts approved. They can still change it; anything new or
  // re-priced waits for their decision.
  const kept = (s.previouslyApprovedLineIds ?? []).filter((id) =>
    s.lines.some((line) => line.id === id),
  );
  const [choices, setChoices] = useState<
    Record<string, LineDecision["decision"]>
  >(() => Object.fromEntries(kept.map((id) => [id, "approve" as const])));
  const [signature, setSignature] = useState<SignatureStrokes>([]);
  const [typedName, setTypedName] = useState("");
  const [useTyped, setUseTyped] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [limitWarning, setLimitWarning] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const signatureRef = useRef<SignatureStrokes>([]);
  const ready = useActionHydration();
  const router = useRouter();
  const approved = s.lines.filter((l) => choices[l.id] === "approve");
  const totals = estimateTotals(approved, s.taxBps);
  const fullTotals = estimateTotals(s.lines, s.taxBps);
  const complete = s.lines.every((l) => choices[l.id] !== undefined);
  const approveAll = (
    <div className="card">
      {kept.length > 0 && (
        <p className="notice ok">
          Work you already approved at the same price is still marked Approve.
          Decide the updated items below.
        </p>
      )}
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          setChoices(
            Object.fromEntries(
              s.lines.map((line) => [line.id, "approve" as const]),
            ),
          )
        }
      >
        Approve all items — {money(fullTotals.totalCents)}
      </button>
      <p className="muted">
        Sets every item to Approve. You can change individual choices before
        signing. This button does not sign or submit your authorization.
      </p>
    </div>
  );
  const drawnValid = signature.some((stroke) => stroke.length >= 2);
  const typedValid = typedName.trim().length >= 2;
  const validSignature = useTyped ? typedValid : drawnValid;
  const totalPoints = signature.reduce((n, st) => n + st.length, 0);

  if (!s.authorizationPolicy)
    return (
      <p className="notice">
        This estimate needs to be reissued with an approved authorization
        policy. Contact the shop.
      </p>
    );

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    };
  };

  const checkLimits = (strokes: SignatureStrokes) => {
    const pts = strokes.reduce((n, st) => n + st.length, 0);
    if (strokes.length >= 20)
      setLimitWarning(
        "Signature has too many strokes. Clear and try a simpler signature, or type your name.",
      );
    else if (pts >= 4500)
      setLimitWarning(
        "Signature is getting large. Clear and try a simpler one, or type your name.",
      );
    else setLimitWarning("");
  };

  // Link parts to the labor description of the same quoted repair. Each
  // underlying line keeps an independent, explicit decision for authorization.
  const repairGroups = (lines: EstimateSnapshot["lines"]) => {
    const groups = new Map<string, EstimateSnapshot["lines"]>();
    for (const line of lines) {
      const parent =
        line.kind === "part"
          ? lines.find(
              (other) =>
                other.kind === "labor" &&
                (line.description === other.description ||
                  line.description.startsWith(
                    other.description.slice(0, 130) + " · ",
                  )),
            )
          : undefined;
      const id = parent?.id ?? line.id;
      groups.set(id, [...(groups.get(id) ?? []), line]);
    }
    const position = (grouped: EstimateSnapshot["lines"]) =>
      lines.indexOf(
        grouped.find((line) => line.kind === "labor") ?? grouped[0],
      );
    return [...groups.entries()]
      .sort(([, a], [, b]) => position(a) - position(b))
      .map(([id, grouped]) => ({
        id,
        lines: grouped,
        label:
          grouped.find((line) => line.kind === "labor")?.description ??
          grouped[0].description,
        total: grouped.reduce((total, line) => total + line.totalCents, 0),
        recommendationSource: grouped.find((line) => line.recommendationSource)
          ?.recommendationSource,
      }));
  };
  const decide = (lines: EstimateSnapshot["lines"]) =>
    repairGroups(lines).map((group) => {
      const sameChoice = (value: "approve" | "decline") =>
        group.lines.every((line) => choices[line.id] === value);
      const applyToRepair = (value: "approve" | "decline") =>
        setChoices((previous) => ({
          ...previous,
          ...Object.fromEntries(group.lines.map((line) => [line.id, value])),
        }));
      return (
        <section key={group.id} className="estimate-repair-decision">
          <h3>{group.label}</h3>
          {recommendationReason(group.recommendationSource) && (
            <p className="estimate-recommendation-reason">
              {recommendationReason(group.recommendationSource)}
            </p>
          )}
          <p>
            <strong>{money(group.total)}</strong> total for this repair
          </p>
          <ul className="estimate-repair-breakdown">
            {group.lines.map((line) => (
              <li key={line.id}>
                {line.kind === "part"
                  ? `Part: ${lineName(line, group)}`
                  : "Labor"}
                {" · "}
                {money(line.totalCents)}
                {choices[line.id] && (
                  <strong>
                    {" "}
                    · {choices[line.id] === "approve" ? "Approved" : "Declined"}
                  </strong>
                )}
              </li>
            ))}
          </ul>
          <div className="estimate-repair-actions">
            <button
              type="button"
              className={
                sameChoice("approve") ? "btn primary" : "btn secondary"
              }
              aria-pressed={sameChoice("approve")}
              onClick={() => applyToRepair("approve")}
            >
              Approve this repair
            </button>
            <button
              type="button"
              className={
                sameChoice("decline") ? "btn primary" : "btn secondary"
              }
              aria-pressed={sameChoice("decline")}
              onClick={() => applyToRepair("decline")}
            >
              Decline this repair
            </button>
          </div>
          <details>
            <summary>Choose individual parts or labor instead</summary>
            {group.lines.map((l) => (
              <fieldset key={l.id} className="estimate-decision">
                <legend>
                  {l.kind === "part" ? lineName(l, group) : "Labor"}{" "}
                  <strong className="estimate-decision-price">
                    {money(l.totalCents)}
                  </strong>
                </legend>
                <label>
                  <input
                    type="radio"
                    name={`decision-${l.id}`}
                    value="approve"
                    checked={choices[l.id] === "approve"}
                    onChange={() =>
                      setChoices((prev) => ({ ...prev, [l.id]: "approve" }))
                    }
                  />
                  Approve {l.description}
                </label>
                <label>
                  <input
                    type="radio"
                    name={`decision-${l.id}`}
                    value="decline"
                    checked={choices[l.id] === "decline"}
                    onChange={() =>
                      setChoices((prev) => ({ ...prev, [l.id]: "decline" }))
                    }
                  />
                  Decline {l.description}
                </label>
              </fieldset>
            ))}
          </details>
        </section>
      );
    });
  const stepDone = step === "recommended" ? complete : true;
  const nav = step && step !== "sign" && (
    <div className="estimate-step-nav">
      {stepIndex > 0 && (
        <button
          type="button"
          className="btn secondary"
          onClick={() => {
            setStepIndex(stepIndex - 1);
          }}
        >
          Back
        </button>
      )}
      <button
        type="button"
        className="btn primary"
        disabled={!stepDone}
        onClick={() => {
          setStepIndex(stepIndex + 1);
        }}
      >
        Next: {titleFor(steps[stepIndex + 1])}
      </button>
      {!stepDone && <p>Approve or decline each item to continue.</p>}
    </div>
  );
  const vehicle = [
    s.serviceLabel || s.vehicleLabel,
    s.mileageIn != null && `${s.mileageIn.toLocaleString("en-US")} miles`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <form
      data-ux-ready={ready}
      className="card"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!complete || !validSignature || pending) return;
        const f = new FormData(e.currentTarget);
        setPending(true);
        try {
          const sigToSend = useTyped
            ? [
                [
                  { x: 0.1, y: 0.5 },
                  { x: 0.9, y: 0.5 },
                ],
              ]
            : signature;
          const r = await signEstimateAction({
            token,
            name: typedName.trim(),
            decisions: s.lines.map((l) => ({
              id: l.id,
              decision: choices[l.id],
            })),
            signature: sigToSend,
            consent: f.get("consent") === "on",
          });
          if (r.ok) {
            setMessage("Your decision was recorded.");
            router.refresh();
          } else setMessage(r.message ?? "Unable to record decision.");
        } finally {
          setPending(false);
        }
      }}
    >
      <fieldset className="hydration-fields" disabled={!ready}>
        {step && (
          <p ref={stepHeading} tabIndex={-1} className="estimate-step-count">
            Step {stepIndex + 1} of {steps.length}: {titleFor(step)}
          </p>
        )}
        {step && (
          <ol className="estimate-steps" aria-label="Estimate steps">
            {steps.map((x, i) => (
              <li
                key={x}
                aria-current={i === stepIndex ? "step" : undefined}
                className={i < stepIndex ? "done" : undefined}
              >
                {titleFor(x)}
              </li>
            ))}
          </ol>
        )}
        {step === "request" && (
          <section aria-label="Your visit and diagnosis">
            <h2>{number("request")} Why you came in</h2>
            {vehicle && <p className="muted">{vehicle}</p>}
            <h3>Your original concern</h3>
            <blockquote className="estimate-concerns">
              {s.concerns || "No customer concern was recorded."}
            </blockquote>
            <h3>Technician diagnosis</h3>
            <DiagnosisSummary diagnosis={s.inspection?.diagnosis} />
            {requested.length > 0 && (
              <>
                <h3>Services you asked us about</h3>
                <ul>
                  {repairGroups(requested).map((group) => (
                    <li key={group.id}>
                      {group.label} — {money(group.total)}
                    </li>
                  ))}
                </ul>
                <p className="muted">
                  You will confirm these services and choose any additional
                  repairs after reviewing the inspection.
                </p>
              </>
            )}
            {nav}
          </section>
        )}
        {step === "inspection" && (
          <section aria-label="One-page inspection overview">
            <h2>{number("inspection")} Your inspection at a glance</h2>
            {s.inspection?.checklistMode === "skip" && (
              <p className="notice">
                The shop recorded a diagnosis only. The vehicle inspection
                checklist was skipped; other components were not assessed.
              </p>
            )}
            {s.inspection?.checklistMode === "quick" && (
              <p className="notice">
                The shop performed a quick 10-point inspection. Components
                outside this checklist were not assessed.
              </p>
            )}
            {s.inspection && (
              <>
                {s.inspection.checklistMode !== "skip" && (
                  <p className="estimate-inspection-counts">
                    <span className="insp-count is-good">
                      {s.inspection.goodCount} of {s.inspection.checkedCount}{" "}
                      checked items look good
                    </span>
                    {s.inspection.findings.some((f) => f.status === "fix") && (
                      <span className="insp-count is-fix">
                        {
                          s.inspection.findings.filter(
                            (f) => f.status === "fix",
                          ).length
                        }{" "}
                        need attention now
                      </span>
                    )}
                    {s.inspection.findings.some(
                      (f) => f.status === "watch",
                    ) && (
                      <span className="insp-count is-watch">
                        {
                          s.inspection.findings.filter(
                            (f) => f.status === "watch",
                          ).length
                        }{" "}
                        service soon
                      </span>
                    )}
                  </p>
                )}
                {!!s.inspection.checks?.length && (
                  <details className="estimate-full-inspection">
                    <summary>
                      View complete {s.inspection.checks.length}-point
                      inspection
                    </summary>
                    <ul>
                      {s.inspection.checks.map((item, index) => (
                        <li key={index}>
                          <strong>{item.label}</strong> —{" "}
                          {item.status === "good"
                            ? "Passed"
                            : item.status === "na"
                              ? "Not applicable"
                              : item.status === "watch"
                                ? "Monitor"
                                : "Needs attention"}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {s.inspection.findings.length > 0 && (
                  <ul className="estimate-findings">
                    {s.inspection.findings.map((f, i) => (
                      <li key={i} className={`is-${f.status}`}>
                        <strong>{f.label}</strong>{" "}
                        <span className="pill">{statusText[f.status]}</span>
                        {f.note && <p>{f.note}</p>}
                        {f.measurements && (
                          <p className="muted">
                            {Object.entries(f.measurements)
                              .map(
                                ([k, v]) =>
                                  `${wheels[k as keyof typeof wheels]} ${v}${
                                    tireReadings({ key: "", label: f.label })
                                      ?.unit === "PSI"
                                      ? " PSI"
                                      : tireReadings({
                                            key: "",
                                            label: f.label,
                                          })
                                        ? "/32 in"
                                        : ""
                                  }`,
                              )
                              .join(" · ")}
                          </p>
                        )}
                        {f.recommendedWork && (
                          <p className="muted">
                            Recommended: {f.recommendedWork}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            <h3>Inspection photos and video</h3>
            {media || (
              <p className="muted">
                No photos or videos were shared with this inspection.
              </p>
            )}
            {nav}
          </section>
        )}
        {step === "recommended" && (
          <section aria-label="Choose the work to authorize">
            <h2>{number("recommended")} Choose the work you want done</h2>
            <p>Approve or decline each repair.</p>
            {approveAll}
            {requested.length > 0 && (
              <section aria-label="Originally requested services">
                <h3>Work you originally requested</h3>
                {decide(requested)}
              </section>
            )}
            <section aria-label="Additional recommendations">
              <h3>Additional repairs recommended by the shop</h3>
              {recommended.length > 0 ? (
                decide(recommended)
              ) : (
                <p>No additional repairs were recommended.</p>
              )}
            </section>
            <p className="muted">
              {
                repairGroups(s.lines).filter((group) =>
                  group.lines.every((line) => choices[line.id] !== undefined),
                ).length
              }{" "}
              of {repairGroups(s.lines).length} repairs decided.
            </p>
            {nav}
          </section>
        )}
        {(!step || step === "sign") && (
          <>
            <h2>
              {step
                ? `${number("sign")} Review your decisions and sign`
                : "Authorize work"}
            </h2>
            {step ? (
              <>
                <section aria-label="Approved work">
                  <h3>Approved work</h3>
                  {approved.length ? (
                    <ul className="estimate-review">
                      {repairGroups(approved).map((group) => (
                        <li key={group.id}>
                          {group.label} — {money(group.total)} · Approved
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>No work approved.</p>
                  )}
                </section>
                <section aria-label="Declined work">
                  <h3>Declined work</h3>
                  {s.lines.some((line) => choices[line.id] === "decline") ? (
                    <ul className="estimate-review">
                      {repairGroups(
                        s.lines.filter(
                          (line) => choices[line.id] === "decline",
                        ),
                      ).map((group) => (
                        <li key={group.id}>
                          {group.label} — Declined, not authorized
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>No declined work.</p>
                  )}
                </section>
              </>
            ) : (
              <p>
                Choose Approve or Decline for every item. Nothing is selected
                for you.
              </p>
            )}
            {!step && (
              <>
                {approveAll}
                {decide(s.lines)}
              </>
            )}
            <section
              className="card estimate-authorization-summary"
              aria-label="Customer-approved work total"
            >
              <h3>Your authorization total</h3>
              <ul>
                {repairGroups(approved).map((group) => (
                  <li key={group.id}>
                    {group.label}: {money(group.total)}
                  </li>
                ))}
              </ul>
              {!approved.length && <p>No work has been approved.</p>}
              <p>Approved work: {money(totals.subtotalCents)}</p>
              <p>Applicable tax: {money(totals.taxCents)}</p>
              <p>
                <strong>Total you authorize: {money(totals.totalCents)}</strong>
              </p>
              <p className="muted">
                {repairGroups(approved).length} of{" "}
                {repairGroups(s.lines).length}{" "}
                {repairGroups(s.lines).length === 1 ? "repair" : "repairs"}{" "}
                approved. The full proposed estimate was{" "}
                {money(fullTotals.totalCents)}. Signing does not collect
                payment. An invoice is sent separately after approved work is
                completed.
              </p>
            </section>
            <label>
              Your full name
              <input
                name="name"
                required
                maxLength={200}
                autoComplete="name"
                value={typedName}
                onChange={(e) => setTypedName(e.target.value)}
              />
            </label>
            <p id="signature-help">
              Draw your signature below using your finger, pen, or mouse.
              Contact the shop if you need assistance signing.
            </p>
            {!useTyped && (
              <>
                <canvas
                  ref={canvas}
                  width={640}
                  height={240}
                  role="img"
                  aria-label="Drawn signature"
                  aria-describedby="signature-help"
                  style={{
                    width: "100%",
                    height: 240,
                    border: "1px solid currentColor",
                    background: "white",
                    touchAction: "none",
                  }}
                  onPointerDown={(e) => {
                    if (pending || signatureRef.current.length >= 20) {
                      setLimitWarning(
                        "Too many strokes. Clear the signature or type your name instead.",
                      );
                      return;
                    }
                    const p = point(e);
                    e.currentTarget.setPointerCapture(e.pointerId);
                    drawing.current = true;
                    signatureRef.current = [...signatureRef.current, [p]];
                    setSignature(signatureRef.current);
                    checkLimits(signatureRef.current);
                  }}
                  onPointerMove={(e) => {
                    if (!drawing.current) return;
                    const p = point(e),
                      strokes = signatureRef.current,
                      last = strokes.at(-1);
                    if (
                      !last ||
                      last.length >= 500 ||
                      strokes.reduce((n, s) => n + s.length, 0) >= 5000
                    ) {
                      setLimitWarning(
                        "Signature is too large. Clear it or type your name instead.",
                      );
                      return;
                    }
                    const previous = last.at(-1)!,
                      ctx = canvas.current?.getContext("2d");
                    if (ctx) {
                      ctx.strokeStyle = "#111111";
                      ctx.lineWidth = 2;
                      ctx.beginPath();
                      ctx.moveTo(previous.x * 640, previous.y * 240);
                      ctx.lineTo(p.x * 640, p.y * 240);
                      ctx.stroke();
                    }
                    signatureRef.current = [
                      ...strokes.slice(0, -1),
                      [...last, p],
                    ];
                    setSignature(signatureRef.current);
                    checkLimits(signatureRef.current);
                  }}
                  onPointerUp={() => {
                    drawing.current = false;
                    signatureRef.current = signatureRef.current.filter(
                      (stroke) => stroke.length >= 2,
                    );
                    setSignature(signatureRef.current);
                  }}
                  onPointerCancel={() => {
                    drawing.current = false;
                    signatureRef.current = signatureRef.current.filter(
                      (stroke) => stroke.length >= 2,
                    );
                    setSignature(signatureRef.current);
                  }}
                />
                {limitWarning && <p className="notice">{limitWarning}</p>}
                <p className="muted">
                  Strokes: {signature.length}/20 · Points: {totalPoints}/5000
                </p>
              </>
            )}
            <button
              type="button"
              className="btn secondary"
              disabled={pending}
              onClick={() => {
                signatureRef.current = [];
                setSignature([]);
                setLimitWarning("");
                canvas.current?.getContext("2d")?.clearRect(0, 0, 640, 240);
              }}
            >
              Clear signature
            </button>
            <label style={{ display: "block", marginTop: "0.75rem" }}>
              <input
                type="checkbox"
                checked={useTyped}
                onChange={(e) => setUseTyped(e.target.checked)}
              />{" "}
              Use my typed name as my signature instead of drawing
            </label>
            {useTyped && typedValid && (
              <p className="typed-signature" aria-label="Typed signature">
                {typedName.trim()}
              </p>
            )}
            <p className="muted">
              Authorization policy version {s.authorizationPolicy.version}
            </p>
            <label>
              <input name="consent" type="checkbox" required />
              {s.authorizationPolicy.body}
            </label>
            <button
              className="btn primary"
              disabled={pending || !complete || !validSignature}
            >
              {pending
                ? "Recording…"
                : approved.length
                  ? "Sign authorization"
                  : "Sign decline"}
            </button>
            {!complete && <p>Decide every item to continue.</p>}
            {step === "sign" && (
              <button
                type="button"
                className="btn secondary"
                onClick={() => setStepIndex(stepIndex - 1)}
              >
                Back
              </button>
            )}
          </>
        )}
        <p role="status">{message}</p>
      </fieldset>
    </form>
  );
}
