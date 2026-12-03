import { expect, test } from "@playwright/test";
import { drawEstimateSignature, waitForEmail } from "./helpers";
import {
  openMyInspection,
  signInAutomotive,
} from "./automotive-native-helpers";
import { auditUX } from "./ux-audit";

test("owner uses native controls from appointment through explicit customer decisions, repairs, payment and release", async ({
  page,
  browser,
  baseURL,
}, info) => {
  test.setTimeout(240_000);
  const marker = `${info.project.name}-${Date.now()}`;
  const first = `Journey ${marker}`,
    name = `${first} Test`;
  const email = `journey-${marker}@example.test`,
    concern = `Brake vibration ${marker}`;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", async (dialog) => {
    errors.push(dialog.message());
    await dialog.dismiss();
  });
  await signInAutomotive(page);
  await page.goto("/app/customers/new");
  await page.getByLabel("First name", { exact: true }).fill(first);
  await page.getByLabel("Last name", { exact: true }).fill("Test");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Add customer", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/customers\/[0-9a-f-]+$/);
  const customerUrl = page.url();
  await page.getByRole("link", { name: "Vehicles", exact: true }).click();
  await page.getByLabel("Year", { exact: true }).fill("2019");
  await page.getByLabel("Make", { exact: true }).fill("Honda");
  await page.getByLabel("Model", { exact: true }).fill("Civic");
  await page.getByRole("button", { name: "Add vehicle", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "2019 Honda Civic", exact: true }),
  ).toBeVisible();
  await page.goto(customerUrl);
  await page.getByRole("link", { name: "+ Appointment", exact: true }).click();
  await expect(
    page
      .getByLabel("Vehicle (optional)", { exact: true })
      .locator("option:checked"),
  ).toHaveText("2019 Honda Civic");
  await page.getByLabel("Reason", { exact: true }).fill(concern);
  await page.getByRole("button", { name: "Book visit", exact: true }).click();
  await expect(
    page.getByText("Appointment booked.", { exact: true }),
  ).toBeVisible();
  const visit = page.locator(".appointment-row").filter({ hasText: concern });
  await visit
    .getByRole("link", { name: "Start job from visit", exact: true })
    .click();
  await expect(
    page.getByLabel("Customer concerns / reason for visit", { exact: true }),
  ).toHaveValue(concern);
  await page.getByLabel("Mileage in (optional)", { exact: true }).fill("88001");
  await page
    .getByLabel("Inspection checklist", { exact: true })
    .selectOption("skip");
  await page
    .getByRole("button", { name: "Create job & assign work", exact: true })
    .click();
  await expect(page).toHaveURL(/\/app\/jobs\?job=[0-9a-f-]+$/);
  const jobUrl = page.url(),
    jobId = new URL(jobUrl).searchParams.get("job")!;
  await openMyInspection(page, jobId);
  await page
    .getByLabel("Technician diagnosis", { exact: true })
    .fill(
      "Road test reproduced brake vibration. Front rotor wear confirmed. Recommend front brake rotors; cabin filter service offered separately.",
    );
  await page
    .getByRole("button", { name: "Submit inspection to advisor", exact: true })
    .click();
  // Submitting moves the RO on to pricing; the confirmation may already be
  // replaced by the next step.
  await expect(
    page
      .getByText("Inspection submitted to the advisor.", { exact: true })
      .or(
        page.getByRole("heading", {
          name: "Price the inspection recommendations",
          exact: true,
        }),
      )
      .first(),
  ).toBeVisible();
  await page.goto(`/app/jobs?edit=${jobId}`);
  // The customer's concern is the first repair, marked as their request.
  const concernRepair = page
    .locator(".ro-estimate-repair")
    .filter({ hasText: `Diagnose and repair: ${concern}` });
  await expect(concernRepair).toContainText("Customer’s request");
  // This journey prices the fix as separate repairs, so drop the placeholder.
  await concernRepair
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  await expect(concernRepair).toHaveCount(0);
  for (const [index, description] of [
    "Replace front brake rotors",
    "Replace cabin air filter",
  ].entries()) {
    // The rotors answer the customer's concern; the filter is an upsell.
    await page
      .getByRole("button", {
        name: index
          ? "+ Add a recommendation"
          : "+ Add something the customer asked for",
        exact: true,
      })
      .click();
    // Every repair stays on one page; work in the one just added.
    const repair = page.locator(".ro-estimate-repair").last();
    await repair
      .getByLabel("Repair description", { exact: true })
      .fill(description);
    await repair.getByLabel("Hours", { exact: true }).fill("1");
    await repair
      .getByLabel("Customer rate / hr ($)", { exact: true })
      .fill(index ? "40" : "120");
    await repair.getByLabel("Your cost / hr ($)", { exact: true }).fill("20");
  }
  await page
    .getByRole("button", { name: "Save & review proposal", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/app/jobs\\?job=${jobId}`));
  await page
    .getByRole("button", {
      name: "Finalize estimate & prepare to send",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("link", { name: "Open customer estimate", exact: true }),
  ).toBeVisible();
  const emailSince = Date.now();
  await page
    .getByRole("button", { name: "Send email now", exact: true })
    .click();
  await expect(
    page.getByText(
      `Submitted to ${email}. Delivery/opening is not yet confirmed.`,
      { exact: true },
    ),
  ).toBeVisible();
  const link = await waitForEmail(
    email,
    emailSince,
    /http:\/\/localhost:\d+\/(?:estimate\/[A-Za-z0-9_-]+|packet\?e=[A-Za-z0-9_-]+(?:&d=[A-Za-z0-9_-]+)*)/,
  );
  const customer = await browser.newContext({
    baseURL,
    viewport: page.viewportSize(),
  });
  try {
    const portal = await customer.newPage();
    await portal.goto(link);
    for (let step = 0; step < 6; step++) {
      for (const repair of await portal
        .locator(".estimate-repair-decision")
        .all()) {
        await expect(
          repair.getByRole("button", {
            name: "Approve this repair",
            exact: true,
          }),
        ).toHaveAttribute("aria-pressed", "false");
        const declined = (await repair.textContent())!.includes(
          "Replace cabin air filter",
        );
        await repair
          .getByRole("button", {
            name: declined ? "Decline this repair" : "Approve this repair",
            exact: true,
          })
          .click();
      }
      const next = portal.getByRole("button", { name: /^Next: / });
      if (!(await next.count())) break;
      await expect(next).toBeEnabled();
      await next.click();
    }
    await expect(
      // Diagnosis-only visits skip the empty inspection page: 3 steps.
      portal.getByRole("heading", {
        name: "3. Review your decisions and sign",
        exact: true,
      }),
    ).toBeVisible();
    await portal.getByLabel("Your full name", { exact: true }).fill(name);
    await portal.getByRole("checkbox", { name: /I have reviewed/ }).check();
    await drawEstimateSignature(portal);
    await portal
      .getByRole("button", { name: "Sign authorization", exact: true })
      .click();
    await expect(
      portal.getByRole("heading", {
        name: /^(Decision recorded|Estimate authorization recorded)$/,
      }),
    ).toBeVisible();
  } finally {
    await customer.close();
  }
  await page.goto(`/app/jobs?job=${jobId}`);
  const repairs = page.getByRole("region", {
    name: "Approved repairs",
    exact: true,
  });
  await expect(repairs).toContainText("Replace front brake rotors");
  await expect(repairs).not.toContainText("Replace cabin air filter");
  // One button per approved repair, not per part or labor line.
  await expect(
    repairs.getByRole("button", {
      name: "Mark this repair done",
      exact: true,
    }),
  ).toHaveCount(1);
  await repairs
    .getByRole("button", { name: "Mark this repair done", exact: true })
    .click();
  await expect(repairs.getByRole("status")).toContainText(/marked done/i);
  await page.reload();
  await expect(
    repairs.getByRole("button", {
      name: "Undo — not done yet",
      exact: true,
    }),
  ).toBeVisible();
  await repairs.getByLabel(/^Final check done/).check();
  await repairs
    .getByLabel("Final notes (optional)", { exact: true })
    .fill("Road test passed. Brake vibration resolved.");
  await repairs.getByRole("button", { name: /^Finish repairs/ }).click();
  // Finishing moves the RO straight on to invoicing.
  await expect(
    page.getByRole("button", { name: /^Create invoice · \$/ }),
  ).toBeVisible();
  await page.goto(jobUrl);
  const workflow = page.getByRole("region", {
    name: "Job workflow",
    exact: true,
  });
  const details = workflow.locator("xpath=ancestor::details");
  // The panel opens itself at the billing stage; only open it when closed.
  if (
    (await details.count()) &&
    !(await details.evaluate((d) => (d as HTMLDetailsElement).open))
  )
    await details.locator(":scope > summary").click();
  await workflow
    .getByRole("link", { name: "Create invoice", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Create invoice", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Invoice ready", exact: true }),
  ).toBeVisible();
  const invoicePath = await page
    .getByRole("link", { name: "Open customer invoice", exact: true })
    .getAttribute("href");
  await page
    .getByRole("link", { name: "Open invoice & record payment", exact: true })
    .click();
  const invoice = page
    .locator("article.card")
    .filter({ has: page.getByRole("heading", { name: /^Invoice #/ }) });
  await expect(invoice.getByLabel("Amount ($)", { exact: true })).toHaveValue(
    "120.00",
  );
  await invoice
    .getByLabel("Receipt / check reference", { exact: true })
    .fill(`E2E-CASH-${marker}`);
  await invoice
    .getByRole("button", { name: "Record payment", exact: true })
    .click();
  await expect(invoice.getByText("Paid", { exact: true })).toBeVisible();
  await page.reload();
  await expect(invoice.getByText("Paid", { exact: true })).toBeVisible();
  await page.goto(jobUrl);
  await page
    .getByRole("button", { name: "Release vehicle & close job", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Yes, continue", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Vehicle released · job closed",
      exact: true,
    }),
  ).toBeVisible();
  await auditUX(page);
  const receipt = await browser.newContext({ baseURL });
  try {
    const portal = await receipt.newPage();
    await portal.goto(invoicePath!);
    await expect(portal.getByRole("main")).toContainText("Paid");
    await expect(portal.getByRole("main")).toContainText(
      "Replace front brake rotors",
    );
    await expect(portal.getByRole("main")).not.toContainText(
      "Replace cabin air filter",
    );
  } finally {
    await receipt.close();
  }
  expect(errors).toEqual([]);
});
