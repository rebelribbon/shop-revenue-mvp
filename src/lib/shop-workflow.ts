import { z } from "zod";

export const markupTier = z.object({
  upToCents: z.number().int().min(1).max(100000000).nullable(),
  markupBps: z.number().int().min(0).max(100000),
});
export const markupMatrix = z
  .array(markupTier)
  .max(10)
  .superRefine((tiers, ctx) => {
    for (let i = 0; i < tiers.length; i++) {
      const upper = tiers[i].upToCents;
      if (
        (upper === null && i !== tiers.length - 1) ||
        (i > 0 &&
          upper !== null &&
          upper <= (tiers[i - 1].upToCents ?? Infinity))
      )
        ctx.addIssue({
          code: "custom",
          message:
            "Cost limits must increase. Only the last tier can have no limit.",
          path: [i, "upToCents"],
        });
    }
    if (tiers.length && tiers.at(-1)?.upToCents !== null)
      ctx.addIssue({
        code: "custom",
        message: "The last tier must cover all remaining costs.",
      });
  });
export type MarkupTier = z.infer<typeof markupTier>;

export function markedUpPrice(
  cost: number | null,
  tiers: MarkupTier[],
): number | null {
  if (cost === null || !Number.isSafeInteger(cost) || cost < 0) return null;
  const tier = tiers.find((t) => t.upToCents === null || cost <= t.upToCents);
  if (!tier) return null;
  const price = Math.round((cost * (10000 + tier.markupBps)) / 10000);
  return Number.isSafeInteger(price) && price <= 100000000 ? price : null;
}

export const HOLD_REASONS = {
  parts: "Waiting on parts",
  customer: "Waiting on customer",
  sublet: "At another service provider",
  capacity: "Waiting for a bay or technician",
  other: "Other hold",
} as const;
export const holdInput = z
  .object({
    jobId: z.uuid(),
    reason: z
      .enum(["parts", "customer", "sublet", "capacity", "other"])
      .nullable(),
    note: z.string().trim().max(1000),
  })
  .refine((i) => i.reason !== "other" || i.note.length > 0, {
    message: "Explain the hold in a note.",
    path: ["note"],
  });

export const publicBrand = z
  .object({
    contactName: z.string().trim().max(80).default(""),
    tagline: z.string().trim().max(160).default(""),
    logo: z
      .string()
      .max(160000)
      .regex(/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/)
      .optional(),
    photo: z
      .string()
      .max(160000)
      .regex(/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/)
      .optional(),
  })
  .default({ contactName: "", tagline: "" });

export const shopWorkflowInput = z.object({
  partsMarkup: markupMatrix.default([]),
  brand: publicBrand,
});
export type ShopWorkflow = z.infer<typeof shopWorkflowInput>;

// Templates are suggestions only. They never select a result or invent a reading.
export function findingSuggestions(label: string) {
  const l = label.toLowerCase();
  if (/brake|rotor|pad/.test(l))
    return [
      "Uneven wear observed; inspect braking components.",
      "Wear noted; record the measured thickness below.",
    ];
  if (/tire|tyre/.test(l))
    return [
      "Uneven tread wear observed; check alignment and tire condition.",
      "Tread wear noted; record tread depths below.",
    ];
  if (/filter/.test(l))
    return ["Filter is visibly dirty; replacement recommended."];
  if (/leak|fluid|oil|coolant/.test(l))
    return [
      "Fluid condition needs attention; record the observed condition below.",
      "Visible fluid residue; identify the source before recommending repair.",
    ];
  if (/battery|charging/.test(l))
    return ["Starting or charging concern; record the test result below."];
  return [
    "Condition needs attention; add your observation or measurement below.",
  ];
}

export type CustomerShopBrand = ShopWorkflow["brand"] & {
  phone?: string | null;
  reviewLink?: string;
};
