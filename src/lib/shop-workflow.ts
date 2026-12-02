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
// Customer-ready wording. The customer reads these exactly as written, so
// they never contain instructions to the technician. "__" marks a blank the
// technician fills in with a measurement.
export const FINDING_BLANK = "__";
export function findingSuggestions(label: string) {
  const l = label.toLowerCase();
  if (/brake|rotor|pad/.test(l))
    return [
      "Brake pads measured at __ mm. Replacement is recommended under 3 mm.",
      "Rotors are scored and worn unevenly, which can cause noise and vibration.",
      "Brakes are worn unevenly from side to side.",
    ];
  if (/tire|tyre|wheel/.test(l))
    return [
      "Tread depth measured at __/32 in. Replacement is recommended at 4/32 in.",
      "Tires are wearing unevenly, which usually points to alignment.",
      "Tire pressure was low; set to the recommended pressure.",
    ];
  if (/filter/.test(l))
    return [
      "Filter is dirty and restricting airflow. Replacement recommended.",
    ];
  if (/leak|fluid|oil|coolant/.test(l))
    return [
      "Fluid is dark and past its service interval.",
      "Fluid level is low.",
      "An active leak was found at __.",
    ];
  if (/battery|charging/.test(l))
    return [
      "Battery tested weak (__ CCA). Replacement is recommended before it fails.",
      "Battery terminals are corroded.",
    ];
  if (/warning|light|dash/.test(l))
    return [
      "Check engine light is on. Diagnostic code __ points to __.",
      "A warning light is on and needs further testing.",
    ];
  return [
    "Worn and due for replacement.",
    "Needs further testing to confirm the cause.",
  ];
}

export type CustomerShopBrand = ShopWorkflow["brand"] & {
  phone?: string | null;
  reviewLink?: string;
};
