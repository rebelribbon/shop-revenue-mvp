"use client";

import Link from "next/link";
import { markedUpPrice, type MarkupTier } from "@/lib/shop-workflow";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { JobInput } from "@/domain/jobs";
import { createJobAction } from "@/server/actions/jobs";
import { useActionHydration } from "./action-hydration";
import { RoProposalProgress } from "./ro-proposal-progress";

type Part = JobInput["parts"][number];
type Labor = JobInput["labor"][number];
type Repair = {
  id: string;
  name: string;
  labor: Labor;
  parts: Part[];
};

const dollars = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    cents / 100,
  );
const cents = (value: string) => Math.round(Number(value || 0) * 100);
const amount = (value: number | null) =>
  value === null ? "" : String(value / 100);
const partPrefix = (name: string) => name.slice(0, 130) + " · ";

function fromJob(input: JobInput, rate: number, cost: number): Repair[] {
  const labor = input.labor.length ? input.labor : [];
  const repairs: Repair[] = labor.map((line, index) => ({
    id: "labor-" + index,
    name: line.description,
    // Recommendations arrive unpriced. Start them at the shop's saved labor
    // rate and cost so the advisor only changes what differs.
    labor: {
      ...line,
      sellRateCents: line.sellRateCents || rate,
      costRateCents: line.costRateCents ?? (cost || null),
    },
    parts: [],
  }));
  const ungrouped: Part[] = [];
  for (const part of input.parts) {
    const group = repairs.find((repair) =>
      part.description.startsWith(partPrefix(repair.name)),
    );
    if (group) {
      group.parts.push({
        ...part,
        description: part.description.slice(partPrefix(group.name).length),
      });
    } else {
      ungrouped.push(part);
    }
  }
  if (ungrouped.length) {
    if (repairs.length) repairs[0].parts.push(...ungrouped);
    else
      repairs.push({
        id: "existing-parts",
        name: "Additional work",
        labor: {
          description: "Additional work",
          estimatedHoursHundredths: 0,
          actualHoursHundredths: null,
          sellRateCents: 0,
          costRateCents: 0,
        },
        parts: ungrouped,
      });
  }
  return repairs;
}

function newRepair(
  index: number,
  rate: number,
  cost: number,
  recommended: boolean,
): Repair {
  return {
    id: "new-" + index + "-" + crypto.randomUUID(),
    name: "",
    labor: {
      description: "",
      estimatedHoursHundredths: 100,
      actualHoursHundredths: null,
      sellRateCents: rate,
      costRateCents: cost || null,
      // Work the advisor adds is shown to the customer as a shop
      // recommendation, apart from what they came in for.
      ...(recommended ? { recommendationSource: "advisor" as const } : {}),
    },
    parts: [],
  };
}
const sourceLabel = (labor: Labor) =>
  labor.fromInspection || labor.recommendationSource === "inspection"
    ? "Recommended from inspection"
    : labor.recommendationSource
      ? "Recommended by the shop"
      : labor.recommendationId
        ? "Declined on an earlier visit"
        : "Customer’s request";

export function RoEstimateBuilder({
  initial,
  laborRateCents = 0,
  laborCostCents = 0,
  partsTaxable = true,
  markup = [],
  commonJobs = [],
  requote = false,
  declined = [],
  earlierDeclined = [],
  findings,
}: {
  initial: JobInput;
  // What the customer asked for and what the technician found, shown beside
  // pricing so the advisor prices (and names) the actual repair.
  findings?: {
    concern?: string | null;
    diagnosis?: string | null;
    items: {
      label: string;
      status: "watch" | "fix";
      note: string;
      recommendedWork?: string | null;
    }[];
  };
  // Opened to offer declined work at a new price.
  requote?: boolean;
  // Names of repairs the customer declined on the signed estimate.
  declined?: string[];
  // Work declined on an earlier RO for this vehicle, ready to add back.
  earlierDeclined?: {
    id: string;
    name: string;
    declinedAt: string;
    totalCents: number;
    labor: Labor;
    parts: Part[];
  }[];
  // Saved jobs the advisor can add as recommendations.
  commonJobs?: { id: string; name: string; parts: Part[]; labor: Labor[] }[];
  markup?: MarkupTier[];
  laborRateCents?: number;
  laborCostCents?: number;
  partsTaxable?: boolean;
}) {
  const ready = useActionHydration();
  const router = useRouter();
  const [repairs, setRepairs] = useState<Repair[]>(() =>
    fromJob(initial, laborRateCents, laborCostCents),
  );
  const [pending, setPending] = useState(false);
  // Repairs whose description box is open.
  const [describing, setDescribing] = useState<Set<string>>(() => new Set());
  const [message, setMessage] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());

  function change(id: string, callback: (repair: Repair) => Repair) {
    setRepairs((current) =>
      current.map((r) => (r.id === id ? callback(r) : r)),
    );
    setMessage("");
  }
  // A rate typed once fills every other repair that still has none, so a
  // shop without saved rates does not retype the same numbers per repair.
  function setLaborRate(id: string, key: "sellRateCents", value: number): void;
  function setLaborRate(
    id: string,
    key: "costRateCents",
    value: number | null,
  ): void;
  function setLaborRate(
    id: string,
    key: "sellRateCents" | "costRateCents",
    value: number | null,
  ) {
    setRepairs((current) =>
      current.map((r) =>
        r.id === id
          ? { ...r, labor: { ...r.labor, [key]: value } }
          : value !== null &&
              (key === "sellRateCents"
                ? !r.labor.sellRateCents
                : r.labor.costRateCents === null)
            ? { ...r, labor: { ...r.labor, [key]: value } }
            : r,
      ),
    );
    setMessage("");
  }
  const fallbackRate = (current: Repair[]) =>
    laborRateCents ||
    current.find((r) => r.labor.sellRateCents)?.labor.sellRateCents ||
    0;
  const fallbackCost = (current: Repair[]) =>
    laborCostCents ||
    current.find((r) => r.labor.costRateCents)?.labor.costRateCents ||
    0;
  function addRepair(recommended: boolean) {
    setRepairs((current) => [
      ...current,
      newRepair(
        current.length + 1,
        fallbackRate(current),
        fallbackCost(current),
        recommended,
      ),
    ]);
  }
  function addCommonJob(job: { name: string; parts: Part[]; labor: Labor[] }) {
    setRepairs((current) => {
      const labor = job.labor.length
        ? job.labor
        : [
            {
              description: job.name,
              estimatedHoursHundredths: 0,
              actualHoursHundredths: null,
              sellRateCents: fallbackRate(current),
              costRateCents: fallbackCost(current) || null,
            },
          ];
      const added = labor.map((line, i) => ({
        id: "common-" + crypto.randomUUID(),
        name: (labor.length === 1 ? job.name : line.description).slice(0, 130),
        labor: {
          ...line,
          description: "",
          actualHoursHundredths: null,
          fromInspection: false,
          recommendationSource: "advisor" as const,
        },
        parts:
          i === 0
            ? job.parts.map((p) => ({
                ...p,
                description: p.description.slice(0, 65),
              }))
            : [],
      }));
      return [...current, ...added];
    });
    setMessage("");
  }
  // Brings back work declined on an earlier visit with its old prices, so
  // the advisor can lower them. Each line keeps its declined-work link, which
  // is how Money Finder knows the work was quoted again and won back.
  const inBuilder = new Set(
    repairs.flatMap((r) =>
      [
        r.labor.recommendationId,
        ...r.parts.map((p) => p.recommendationId),
      ].filter(Boolean),
    ),
  );
  const offerable = earlierDeclined.filter(
    (d) =>
      ![
        d.labor.recommendationId,
        ...d.parts.map((p) => p.recommendationId),
      ].some((id) => id && inBuilder.has(id)),
  );
  function addDeclined(d: (typeof earlierDeclined)[number]) {
    setRepairs((current) => [
      ...current,
      {
        id: "declined-" + d.id,
        name: d.name.slice(0, 130),
        labor: {
          ...d.labor,
          description: "",
          sellRateCents: d.labor.sellRateCents || fallbackRate(current),
          costRateCents:
            d.labor.costRateCents ?? (fallbackCost(current) || null),
        },
        parts: d.parts.map((p) => ({
          ...p,
          description: p.description.slice(0, 65),
        })),
      },
    ]);
    setMessage("");
  }
  // Price follows cost through the shop's markup tiers until the advisor
  // types a price of their own.
  function setPartCost(id: string, partIndex: number, value: number | null) {
    change(id, (r) => ({
      ...r,
      parts: r.parts.map((p, i) => {
        if (i !== partIndex) return p;
        // No markup set up yet: sell at cost rather than give the part away
        // at $0. The advisor can still type their own price.
        const tiers = markup.length
          ? markup
          : [{ upToCents: null, markupBps: 0 }];
        const previous = markedUpPrice(p.unitCostCents, tiers);
        const auto =
          !p.unitPriceCents ||
          (previous !== null && p.unitPriceCents === previous);
        const next = markedUpPrice(value, tiers);
        return {
          ...p,
          unitCostCents: value,
          unitPriceCents: auto && next !== null ? next : p.unitPriceCents,
        };
      }),
    }));
  }
  const total = repairs.reduce(
    (sum, repair) =>
      sum +
      Math.round(
        (repair.labor.estimatedHoursHundredths * repair.labor.sellRateCents) /
          100,
      ) +
      repair.parts.reduce(
        (n, p) => n + Math.round(p.quantity * p.unitPriceCents),
        0,
      ),
    0,
  );
  const valid =
    repairs.length > 0 &&
    repairs.every(
      (r) =>
        !!r.name.trim() &&
        r.name.length <= 130 &&
        r.labor.estimatedHoursHundredths >= 0 &&
        r.labor.sellRateCents >= 0 &&
        (r.labor.fromInspection
          ? r.labor.sellRateCents > 0 && r.labor.costRateCents !== null
          : true) &&
        // A repair the customer sees must cost something; remove the ones
        // you won't charge for.
        Math.round(
          (r.labor.estimatedHoursHundredths * r.labor.sellRateCents) / 100,
        ) +
          r.parts.reduce(
            (n, p) => n + Math.round(p.quantity * p.unitPriceCents),
            0,
          ) >
          0 &&
        r.parts.every(
          (p) =>
            !!p.description.trim() &&
            p.quantity > 0 &&
            p.unitPriceCents >= 0 &&
            p.unitCostCents !== null,
        ),
    );

  async function save() {
    if (!valid || !ready || pending || !initial.jobId) return;
    setPending(true);
    setMessage("");
    try {
      const saved = await createJobAction({
        ...initial,
        parts: repairs.flatMap((r) =>
          r.parts.map((p) => ({
            ...p,
            description: (partPrefix(r.name) + p.description.trim()).slice(
              0,
              200,
            ),
            fromInspection: Boolean(r.labor.fromInspection),
            ...(r.labor.recommendationSource
              ? { recommendationSource: r.labor.recommendationSource }
              : {}),
          })),
        ),
        labor: repairs.map((r) => ({
          ...r.labor,
          description: r.name.trim(),
        })),
        clientRequestId: requestId,
      });
      if (!saved.ok) {
        setMessage(saved.error.message);
        return;
      }
      setRequestId(crypto.randomUUID());
      router.push(
        `/app/jobs?job=${encodeURIComponent(initial.jobId)}&saved=1#customer-proposal-review`,
      );
      router.refresh();
    } catch {
      setMessage("Could not save the estimate. Your entries are still here.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="ro-estimate-builder" data-ux-ready={ready}>
      <RoProposalProgress stage="price" />
      <header className="ro-pricing-compact-header">
        <div>
          <p className="muted">
            PARTS &amp; LABOR · {repairs.length}{" "}
            {repairs.length === 1 ? "REPAIR" : "REPAIRS"}
          </p>
          <h2>Price recommended repairs</h2>
        </div>
        <strong>{dollars(total)}</strong>
      </header>

      {requote && (
        <p className="notice" role="note">
          Lower the price on the declined repairs (marked below), then save and
          send the revised estimate. The customer approves the whole estimate
          again; their earlier decision stays on record.
        </p>
      )}
      {findings &&
        (findings.diagnosis?.trim() ||
          findings.concern?.trim() ||
          findings.items.length > 0) && (
          <section
            className="card ro-tech-findings"
            aria-label="Technician findings"
          >
            <h3>What the technician found</h3>
            {findings.concern?.trim() && (
              <p>
                <strong>Customer concern:</strong> {findings.concern}
              </p>
            )}
            {findings.diagnosis?.trim() && (
              <p>
                <strong>Diagnosis:</strong> {findings.diagnosis}
              </p>
            )}
            {findings.items.length > 0 && (
              <ul>
                {findings.items.map((item) => (
                  <li key={item.label}>
                    <strong>
                      {item.label} ({item.status === "fix" ? "Fail" : "Caution"}
                      ):
                    </strong>{" "}
                    {item.note}
                    {item.recommendedWork?.trim()
                      ? ` → ${item.recommendedWork}`
                      : ""}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      {!markup.length && (
        <p className="muted">
          Tip: set your parts markup once in{" "}
          <Link href="/app/settings/workflow">Settings → Shop workflow</Link>{" "}
          and part prices fill in from your cost.
        </p>
      )}
      {repairs.map((repair, index) => (
        <section
          key={repair.id}
          className="ro-estimate-repair"
          aria-label={`Repair ${index + 1}`}
        >
          <div className="ro-estimate-repair-head">
            <h3>
              {repair.name || `New repair ${index + 1}`}
              <small className="muted">
                {" "}
                · {sourceLabel(repair.labor)}
                {declined.includes(repair.name.trim()) &&
                  " · Declined last time"}
              </small>
            </h3>
            <button
              type="button"
              className="btn secondary"
              onClick={() =>
                setRepairs((current) =>
                  current.filter((r) => r.id !== repair.id),
                )
              }
              disabled={!ready || pending}
            >
              Remove
            </button>
          </div>
          <details
            className="ro-pricing-description"
            // Opens for a repair with no name yet and stays open while the
            // advisor types; tying it to the name closed it on the first key.
            open={
              describing.has(repair.id) ||
              !repair.name ||
              isGenericRequest(repair.name)
            }
            onToggle={(e) => {
              const open = (e.currentTarget as HTMLDetailsElement).open;
              setDescribing((current) => {
                const next = new Set(current);
                if (open) next.add(repair.id);
                else next.delete(repair.id);
                return next;
              });
            }}
          >
            <summary>
              {repair.name.trim()
                ? "Edit repair description"
                : "Describe repair"}
            </summary>
            {isGenericRequest(repair.name) && (
              <div className="notice" role="note">
                <p>
                  This is still the customer’s original concern. Name the repair
                  you found so the customer approves the actual work.
                </p>
                {suggestions(findings, repairs).map((name) => (
                  <button
                    key={name}
                    type="button"
                    className="btn secondary"
                    disabled={!ready || pending}
                    onClick={() => change(repair.id, (r) => ({ ...r, name }))}
                  >
                    Use “{name}”
                  </button>
                ))}
              </div>
            )}
            <label>
              Repair description
              <input
                required
                maxLength={130}
                value={repair.name}
                onChange={(e) => {
                  if (!describing.has(repair.id))
                    setDescribing((current) => new Set(current).add(repair.id));
                  change(repair.id, (r) => ({ ...r, name: e.target.value }));
                }}
                placeholder="Example: Replace leaking upper radiator hose"
              />
            </label>
          </details>

          <fieldset className="ro-estimate-line">
            <legend>Labor</legend>
            <div className="ro-estimate-numbers">
              <label>
                Hours
                <input
                  type="number"
                  min="0"
                  max="1000"
                  step=".01"
                  inputMode="decimal"
                  value={amount(repair.labor.estimatedHoursHundredths)}
                  onChange={(e) =>
                    change(repair.id, (r) => ({
                      ...r,
                      labor: {
                        ...r.labor,
                        estimatedHoursHundredths: cents(e.target.value),
                      },
                    }))
                  }
                />
              </label>
              <label>
                Customer rate / hr ($)
                <input
                  type="number"
                  min="0"
                  max="100000"
                  step=".01"
                  inputMode="decimal"
                  value={amount(repair.labor.sellRateCents)}
                  onChange={(e) =>
                    setLaborRate(
                      repair.id,
                      "sellRateCents",
                      cents(e.target.value),
                    )
                  }
                />
              </label>
              <label>
                Your cost / hr ($)
                <input
                  type="number"
                  min="0"
                  max="100000"
                  step=".01"
                  inputMode="decimal"
                  value={amount(repair.labor.costRateCents)}
                  onChange={(e) =>
                    setLaborRate(
                      repair.id,
                      "costRateCents",
                      e.target.value === "" ? null : cents(e.target.value),
                    )
                  }
                  placeholder="Tech pay per hour"
                />
              </label>
            </div>
          </fieldset>

          <fieldset className="ro-estimate-line">
            <legend>Parts</legend>
            {repair.parts.map((part, partIndex) => (
              <div className="ro-estimate-part" key={partIndex}>
                <button
                  className="btn secondary ro-part-remove"
                  data-ux-utility="true"
                  type="button"
                  disabled={!ready || pending}
                  onClick={() =>
                    change(repair.id, (r) => ({
                      ...r,
                      parts: r.parts.filter((_, i) => i !== partIndex),
                    }))
                  }
                >
                  Remove this part
                </button>
                <label>
                  Part
                  <input
                    required
                    maxLength={65}
                    value={part.description}
                    placeholder="Example: Upper radiator hose"
                    onChange={(e) =>
                      change(repair.id, (r) => ({
                        ...r,
                        parts: r.parts.map((p, i) =>
                          i === partIndex
                            ? { ...p, description: e.target.value }
                            : p,
                        ),
                      }))
                    }
                  />
                </label>
                <div className="ro-estimate-numbers">
                  <label>
                    Qty
                    <input
                      type="number"
                      min=".01"
                      step=".01"
                      max="10000"
                      inputMode="decimal"
                      value={part.quantity}
                      onChange={(e) =>
                        change(repair.id, (r) => ({
                          ...r,
                          parts: r.parts.map((p, i) =>
                            i === partIndex
                              ? { ...p, quantity: Number(e.target.value) }
                              : p,
                          ),
                        }))
                      }
                    />
                  </label>
                  <label>
                    Your cost each ($)
                    <input
                      type="number"
                      min="0"
                      max="100000"
                      step=".01"
                      inputMode="decimal"
                      value={amount(part.unitCostCents)}
                      placeholder="What you pay"
                      onChange={(e) =>
                        setPartCost(
                          repair.id,
                          partIndex,
                          e.target.value === "" ? null : cents(e.target.value),
                        )
                      }
                    />
                  </label>
                  <label>
                    Customer price each ($)
                    <input
                      type="number"
                      min="0"
                      max="100000"
                      step=".01"
                      inputMode="decimal"
                      value={amount(part.unitPriceCents)}
                      onChange={(e) =>
                        change(repair.id, (r) => ({
                          ...r,
                          parts: r.parts.map((p, i) =>
                            i === partIndex
                              ? {
                                  ...p,
                                  unitPriceCents: cents(e.target.value),
                                }
                              : p,
                          ),
                        }))
                      }
                    />
                  </label>
                </div>
                {part.description.trim() &&
                  (!part.unitPriceCents ||
                    part.unitPriceCents < (part.unitCostCents ?? 0)) && (
                    <p className="notice" role="note">
                      {part.unitPriceCents
                        ? "The customer price is below what you pay for this part."
                        : "This part has no customer price, so it won’t be charged."}
                    </p>
                  )}
              </div>
            ))}
            <button
              type="button"
              className="btn secondary"
              disabled={!ready || pending}
              onClick={() =>
                change(repair.id, (r) => ({
                  ...r,
                  parts: [
                    ...r.parts,
                    {
                      description: "",
                      quantity: 1,
                      unitCostCents: null,
                      unitPriceCents: 0,
                      taxable: partsTaxable,
                    },
                  ],
                }))
              }
            >
              + Add part to this repair
            </button>
            {!repair.parts.length && (
              <p className="muted">
                No parts entered for this repair. Add replacement parts when
                they are included in the customer price.
              </p>
            )}
          </fieldset>
          <p className="ro-estimate-total">
            Repair subtotal:{" "}
            <strong>
              {dollars(
                Math.round(
                  (repair.labor.estimatedHoursHundredths *
                    repair.labor.sellRateCents) /
                    100,
                ) +
                  repair.parts.reduce(
                    (n, p) => n + Math.round(p.quantity * p.unitPriceCents),
                    0,
                  ),
              )}
            </strong>
          </p>
        </section>
      ))}

      {offerable.length > 0 && (
        <section
          className="card ro-earlier-declined"
          aria-label="Declined on an earlier visit"
        >
          <h3>Declined on an earlier visit</h3>
          <p className="muted">
            Add it back at the old price, then lower the price if that’s what it
            takes to win the job.
          </p>
          <ul>
            {offerable.map((d) => (
              <li key={d.id}>
                <span>
                  <strong>{d.name}</strong> · {dollars(d.totalCents)} · declined{" "}
                  {new Date(d.declinedAt).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                </span>
                <button
                  type="button"
                  className="btn secondary"
                  disabled={!ready || pending}
                  onClick={() => addDeclined(d)}
                >
                  Add back
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="ro-estimate-repair-nav">
        <button
          type="button"
          className="btn secondary"
          disabled={!ready || pending}
          onClick={() => addRepair(true)}
        >
          + Add a recommendation
        </button>
        <button
          type="button"
          className="btn secondary"
          disabled={!ready || pending}
          onClick={() => addRepair(false)}
        >
          + Add something the customer asked for
        </button>
        {commonJobs.length > 0 && (
          <div className="ro-common-job">
            <label htmlFor="ro-common-job">
              Add a saved job as a recommendation
            </label>
            <select
              id="ro-common-job"
              value=""
              disabled={!ready || pending}
              onChange={(e) => {
                const job = commonJobs.find((c) => c.id === e.target.value);
                if (job) addCommonJob(job);
              }}
            >
              <option value="">Choose saved job</option>
              {commonJobs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {
        <section className="ro-estimate-save">
          <p>
            Customer subtotal (before tax): <strong>{dollars(total)}</strong>
          </p>
          <p className="muted">
            Review and finalize the customer packet directly on the RO Overview.
          </p>
          {!valid && (
            <p className="notice" role="note">
              Each repair needs a name and a price (remove any you won’t charge
              for). Repairs from the inspection also need your labor cost. Each
              part needs a name, your cost and a customer price.
            </p>
          )}
          <button
            type="button"
            className="btn primary"
            disabled={!ready || pending || !valid}
            onClick={() => void save()}
          >
            {pending ? "Saving…" : "Save & review proposal"}
          </button>
          <p role="status">{message}</p>
          <Link
            className="btn secondary"
            href={`/app/jobs?job=${initial.jobId}`}
          >
            Back to RO
          </Link>
        </section>
      }
    </section>
  );
}

// The repair made from the customer's concern starts as "Diagnose and repair:
// <concern>" until the advisor names what was actually found.
function isGenericRequest(name: string) {
  return /^Diagnose and repair:/i.test(name.trim());
}

// Repair names the technician already wrote that aren't on the estimate yet.
function suggestions(
  findings: { items: { recommendedWork?: string | null }[] } | undefined,
  repairs: { name: string }[],
) {
  const taken = new Set(repairs.map((r) => r.name.trim().toLowerCase()));
  return [
    ...new Set(
      (findings?.items ?? [])
        .map((i) => i.recommendedWork?.trim() ?? "")
        .filter((w) => w && !taken.has(w.toLowerCase()))
        .map((w) => w.slice(0, 130)),
    ),
  ].slice(0, 3);
}
