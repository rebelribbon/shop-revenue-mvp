import { describe, expect, it } from "vitest";
import {
  canPayOnline,
  invoiceLinkLine,
  invoiceSubject,
} from "@/lib/invoice-pay";

const env = {
  STRIPE_SECRET_KEY: "k",
  STRIPE_WEBHOOK_SECRET: "w",
  PAYMENTS_BASE_URL: "https://pay.example",
};
const invoice = {
  voided: false,
  paidCents: 0,
  totalCents: 68125,
  onlinePaymentEnabled: true,
  displayTemplate: undefined,
  display: undefined,
};

describe("invoice payment wording", () => {
  it("tells the customer to pay online, with the amount, when the page can take a card", () => {
    expect(canPayOnline(invoice, env)).toBe(true);
    expect(
      invoiceLinkLine({ payOnline: true, balanceCents: 68125 }, "https://x/i"),
    ).toBe("Pay your $681.25 balance online here: https://x/i");
    expect(
      invoiceSubject("Tester", { balanceCents: 68125, invoiceNumber: 1001 }),
    ).toBe("Tester — invoice #1001: $681.25 due");
  });
  it("never promises online payment the page won't offer", () => {
    expect(canPayOnline({ ...invoice, onlinePaymentEnabled: false }, env)).toBe(
      false,
    );
    expect(canPayOnline(invoice, {})).toBe(false);
    expect(canPayOnline({ ...invoice, paidCents: 68125 }, env)).toBe(false);
    expect(
      invoiceLinkLine({ payOnline: false, balanceCents: 68125 }, "https://x/i"),
    ).toBe(
      "View your invoice ($681.25 due) here: https://x/i\n\nTo pay, contact the shop.",
    );
    expect(invoiceLinkLine({ payOnline: false, balanceCents: 0 }, "u")).toBe(
      "View your invoice here: u",
    );
  });
});
