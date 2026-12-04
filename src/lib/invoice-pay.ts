import { effectiveDisplay } from "@/lib/invoice-display";
import type { PublicInvoice } from "@/domain/invoices";

/** Whether the customer's invoice page offers "Pay online securely". The
 * invoice page and the invoice email/text both use this, so the message never
 * promises a payment button the page won't show. */
export function canPayOnline(
  i: Pick<
    PublicInvoice,
    | "voided"
    | "paidCents"
    | "totalCents"
    | "onlinePaymentEnabled"
    | "displayTemplate"
    | "display"
  >,
  env: Record<string, string | undefined> = process.env,
) {
  return Boolean(
    !i.voided &&
    i.paidCents < i.totalCents &&
    effectiveDisplay(i.displayTemplate, i.display).payOnline &&
    i.onlinePaymentEnabled &&
    env.STRIPE_SECRET_KEY &&
    env.STRIPE_WEBHOOK_SECRET &&
    env.PAYMENTS_BASE_URL,
  );
}

const usd = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

/** The line that carries an invoice link in an email or text. It names the
 * amount and says the customer can pay from the link when they can. */
export function invoiceLinkLine(
  share: { payOnline?: boolean; balanceCents?: number | null },
  url: string,
) {
  if (share.payOnline && share.balanceCents)
    return `Pay your ${usd(share.balanceCents)} balance online here: ${url}`;
  if (share.balanceCents)
    return `View your invoice (${usd(share.balanceCents)} due) here: ${url}\n\nTo pay, contact the shop.`;
  return `View your invoice here: ${url}`;
}

export function invoiceSubject(
  shopName: string,
  share: { balanceCents?: number | null; invoiceNumber?: number | null },
) {
  const number = share.invoiceNumber ? ` #${share.invoiceNumber}` : "";
  return share.balanceCents
    ? `${shopName} — invoice${number}: ${usd(share.balanceCents)} due`
    : `${shopName} — invoice${number}`;
}

export function estimateSubject(
  shop: string,
  share: { vehicleLabel?: string | null },
): string {
  return share.vehicleLabel
    ? `${shop} — estimate for your ${share.vehicleLabel}`
    : `${shop} — estimate for approval`;
}
