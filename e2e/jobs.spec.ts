import { openFullJobSheet, revealField } from "./helpers";
import { auditUX } from "./ux-audit";
import { test, expect } from "@playwright/test";
import { drawEstimateSignature, signInWithPassword } from "./helpers";
test("tracks authorization, work completion, invoicing and payment in one job", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  await signInWithPassword(page, "owner.a@shop-a.test");
  // A unique number per run: the same mobile number is caught as a duplicate.
  const mobile = `+1512555${String(Date.now()).slice(-3)}${info.project.name === "phone" ? 1 : 2}`;
  await page.goto("/app/customers/new");
  await page.getByLabel("First name").fill(`Job ${info.project.name}`);
  await page.getByLabel("Mobile number", { exact: true }).fill(mobile);
  await page
    .getByLabel("Email", { exact: true })
    .fill(`job-${info.project.name}@example.test`);
  await page.getByRole("button", { name: "Add customer", exact: true }).click();
  await expect(page).toHaveURL(/customers\/[0-9a-f-]+$/);
  const customerUrl = page.url();
  await page.getByRole("link", { name: "Vehicles", exact: true }).click();
  await page.getByLabel("Make", { exact: true }).fill("Honda");
  await page.getByRole("button", { name: "Add vehicle", exact: true }).click();
  await expect(page).toHaveURL(/vehicles\/[0-9a-f-]+$/);
  const vehicleId = new URL(page.url()).pathname.split("/").at(-1)!;
  await page.getByRole("link", { name: "+ New RO", exact: true }).click();
  await openFullJobSheet(page);
  await page.getByLabel("Job name").fill(`Brakes ${info.project.name}`);
  await page.getByLabel(/Warranty in months/).fill("12");
  await expect(
    page.getByLabel("Customer", { exact: true }).locator("option:checked"),
  ).toHaveText(`Job ${info.project.name}`);
  await expect(
    page.getByLabel("Vehicle", { exact: true }).locator("option:checked"),
  ).toHaveText("Honda");
  await page.getByRole("button", { name: "Add part", exact: true }).click();
  await page.getByLabel("Description", { exact: true }).fill("Pads");
  await revealField(page, "Unit cost");
  await page.getByLabel("Unit cost", { exact: true }).fill("100");
  await page.getByLabel("Unit selling price", { exact: true }).fill("200");
  await expect(
    page.getByText("Quoted subtotal:", { exact: false }).first(),
  ).toContainText("$200.00");
  await page.getByRole("button", { name: "Add labor", exact: true }).click();
  await page
    .getByLabel("Description", { exact: true })
    .nth(1)
    .fill("Optional diagnostic");
  await page.getByLabel("Quoted hours", { exact: true }).fill("1");
  await page.getByLabel("Hourly selling rate", { exact: true }).fill("100");
  await page
    .getByRole("button", { name: "Save job sheet", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: `Brakes ${info.project.name}`,
      exact: true,
    }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", {
      name: `Brakes ${info.project.name}`,
      exact: true,
    }),
  ).toBeVisible();
  const jobUrl = page.url();
  const card = page
    .getByRole("heading", { name: `Brakes ${info.project.name}`, exact: true })
    .locator("xpath=ancestor::article[1]");
  await card.getByRole("link", { name: "Follow up", exact: true }).click();
  const followUp = page.getByRole("region", { name: "Add a follow-up" });
  await expect(followUp).toContainText(`Job ${info.project.name}`);
  await expect(followUp).toContainText(`Brakes ${info.project.name}`);
  await expect(followUp.getByLabel("How will you follow up?")).toHaveValue(
    "call",
  );
  const date = followUp.getByLabel("Due date", { exact: true });
  const tomorrow = await date.inputValue();
  await date.fill(
    new Date(Date.parse(`${tomorrow}T12:00:00Z`) - 86400000)
      .toISOString()
      .slice(0, 10),
  );
  await auditUX(page);
  await followUp
    .getByRole("button", { name: "Save follow-up", exact: true })
    .click();
  await expect(
    page.getByText("Follow-up scheduled.", { exact: true }),
  ).toBeVisible();
  const call = page
    .getByRole("listitem")
    .filter({ hasText: `Call about Brakes ${info.project.name}` });
  await expect(
    call.getByRole("link", { name: "Call", exact: true }),
  ).toHaveAttribute("href", `tel:${mobile}`);
  await call.getByText("More options", { exact: true }).click();
  await expect(
    call.getByRole("button", { name: "No answer · try tomorrow", exact: true }),
  ).toBeVisible();
  await call
    .getByRole("button", { name: "Left message · try tomorrow", exact: true })
    .click();
  await expect(call).toHaveCount(0);
  await page.getByRole("link", { name: "Coming up", exact: true }).click();
  await expect(call).toBeVisible();
  await page.goto(`${customerUrl}?view=history`);
  await expect(
    page.getByText(
      `Left message · try tomorrow · Call about Brakes ${info.project.name}`,
      { exact: true },
    ),
  ).toBeVisible();
  await page.goto(jobUrl);
  await card
    .getByRole("button", {
      name: "Prepare customer estimate",
      exact: true,
    })
    .click();
  await expect(
    card.getByRole("link", { name: "Text it", exact: true }),
  ).toHaveAttribute(
    "href",
    new RegExp(`^sms:\\${mobile}[?&]body=.*%2Fpacket%3F`),
  );
  await card.getByText("Other ways to send", { exact: true }).click();
  await expect(
    card.getByRole("link", { name: "Open email app instead", exact: true }),
  ).toHaveAttribute(
    "href",
    new RegExp(
      `^mailto:job-${info.project.name}@example\\.test\\?subject=.*&body=.*%2Fpacket%3F`,
    ),
  );
  await expect(
    card.getByRole("link", { name: "Open customer estimate", exact: true }),
  ).toBeVisible();
  const href = await card
    .getByRole("link", { name: "Open customer estimate", exact: true })
    .getAttribute("href");
  const estimateDraft = await card
    .getByRole("link", { name: "Text estimate ready", exact: true })
    .getAttribute("href");
  expect(estimateDraft).toMatch(new RegExp(`^sms:\\${mobile}[?&]body=`));
  expect(decodeURIComponent(estimateDraft!)).toContain(
    `Hi Job ${info.project.name},`,
  );
  expect(decodeURIComponent(estimateDraft!)).toContain(
    new URL(href!, jobUrl).href,
  );
  await card
    .getByRole("link", { name: "Text estimate ready", exact: true })
    .click();
  const contact = page.getByRole("dialog", { name: "Log customer contact" });
  const summary = contact.getByLabel("Short summary");
  await expect(summary).toHaveValue("Shared the estimate approval link.");
  await contact.getByLabel("What happened?").selectOption("received");
  await expect(summary).toHaveValue("");
  await contact.getByLabel("What happened?").selectOption("sent");
  await expect(summary).toHaveValue("Shared the estimate approval link.");
  await contact.getByRole("button", { name: "Close", exact: true }).click();
  await expect(contact).not.toBeVisible();
  await page.goto(
    `/app/jobs?q=${encodeURIComponent(`Brakes ${info.project.name}`)}`,
  );
  const listedJob = page
    .getByRole("link", {
      name: `Open job: Brakes ${info.project.name} · Estimate sent`,
      exact: true,
    })
    .locator("xpath=ancestor::article[1]");
  await expect(
    listedJob.getByRole("link", { name: "Follow up", exact: true }),
  ).toBeVisible();
  await page.goto(href!);
  await expect(
    page.getByRole("heading", { name: "Estimate · Version 1", exact: true }),
  ).toBeVisible();
  await auditUX(page);
  await expect(page.locator("body")).not.toContainText("unit cost");
  await expect(page.locator("[data-warranty]")).toContainText("12 months");
  await page
    .getByLabel("Your full name", { exact: true })
    .fill("Test Customer");
  await page.getByRole("checkbox", { name: /I have reviewed/ }).check();
  for (const repair of await page.locator(".estimate-repair-decision").all()) {
    await repair
      .getByText("Choose individual parts or labor instead", { exact: true })
      .click();
  }
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Sign decline", exact: true }),
  ).toBeDisabled();
  await page.getByRole("radio", { name: "Approve Pads", exact: true }).check();
  await expect(
    page.getByRole("button", { name: "Sign authorization", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("radio", { name: "Decline Optional diagnostic", exact: true })
    .check();
  await drawEstimateSignature(page);
  await page
    .getByRole("button", { name: "Sign authorization", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: /^You approved \$/ }),
  ).toBeVisible();
  await auditUX(page);
  await page.reload();
  await expect(page.getByText("Pads: Approved", { exact: true })).toBeVisible();
  await page.goto(
    `/app/jobs?q=${encodeURIComponent(`Brakes ${info.project.name}`)}`,
  );
  const approvedJob = page
    .getByRole("link", {
      name: `Open job: Brakes ${info.project.name} · Approved`,
      exact: true,
    })
    .locator("xpath=ancestor::article[1]");
  await approvedJob
    .getByRole("link", { name: "Schedule approved repairs", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`[?&]vehicleId=${vehicleId}(?:&|$)`));
  await expect(
    page.getByLabel("Customer", { exact: true }).locator("option:checked"),
  ).toHaveText(`Job ${info.project.name}`);
  await expect(
    page.getByLabel("Vehicle (optional)", { exact: true }),
  ).toHaveValue(vehicleId);
  await page.goto(jobUrl);
  const workflow = page.getByRole("region", {
    name: "Job workflow",
    exact: true,
  });
  await expect(
    workflow.getByRole("heading", { name: /approved \$/ }),
  ).toBeVisible();
  await expect(workflow).toContainText("Pads");
  await expect(workflow).toContainText("Approved work");
  await workflow
    .getByRole("button", { name: "Start job", exact: true })
    .click();
  await expect(
    workflow.getByRole("heading", { name: /^Work in progress:/ }),
  ).toBeVisible();
  await auditUX(page);
  await workflow
    .getByRole("button", { name: "Mark job finished", exact: true })
    .click();
  await expect(
    workflow.getByRole("heading", { name: /^Work finished:/ }),
  ).toBeVisible();
  await workflow
    .getByRole("link", {
      name: "Prepare invoice",
      exact: true,
    })
    .click();
  await expect(
    page
      .getByLabel("Authorized estimate", { exact: true })
      .locator("option:checked"),
  ).toHaveText(`Brakes ${info.project.name} · Job ${info.project.name}`);
  await expect(page.getByLabel("Payment due", { exact: true })).toHaveValue(
    "receipt",
  );
  await expect(page.getByLabel("Due date", { exact: true })).toHaveCount(0);
  await page.getByLabel("Payment due", { exact: true }).selectOption("date");
  await page.getByLabel("Due date", { exact: true }).fill("2026-12-01");
  if (info.project.name === "phone")
    await page.setViewportSize({ width: 320, height: 740 });
  await auditUX(page);
  await page.screenshot({
    path: `test-results/ux-invoice-date-${info.project.name}.png`,
    fullPage: true,
  });
  if (info.project.name === "phone")
    await page.setViewportSize({ width: 390, height: 844 });
  const issuer = page
    .getByRole("button", { name: "Create invoice", exact: true })
    .locator("..");
  await issuer
    .getByRole("button", { name: "Create invoice", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "Open customer invoice", exact: true }),
  ).toBeVisible();
  const invoiceHref = await page
    .getByRole("link", { name: "Open customer invoice", exact: true })
    .getAttribute("href");
  await page
    .getByRole("link", { name: "Open invoice & record payment", exact: true })
    .click();
  await expect(page).toHaveURL(/\/app\/invoices\?invoiceId=/);
  const invoiceUrl = page.url();
  // One-tap payment reminder by email, on the invoice's Send tab; the
  // outcome is recorded either way.
  await page.getByRole("link", { name: "Send", exact: true }).click();
  // Reminders appear once the invoice itself has gone out.
  await expect(
    page.getByRole("button", { name: "Email a payment reminder", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Email invoice", exact: true })
    .click();
  await expect(page.getByText(/Submitted to job-/)).toBeVisible();
  await page
    .getByRole("button", { name: "Email a payment reminder", exact: true })
    .click();
  await expect(
    page.getByText(/Reminder emailed to job-|couldn’t be sent right now/),
  ).toBeVisible();
  await auditUX(page);
  // Invoiced job: extra work goes on a supplement, not a new job.
  await page.goto(`${jobUrl.split("&")[0]}&tab=work`);
  const pickupDraft = await page
    .getByRole("link", { name: "Text ready for pickup", exact: true })
    .getAttribute("href");
  expect(decodeURIComponent(pickupDraft!)).toContain(`sms:${mobile}`);
  expect(decodeURIComponent(pickupDraft!)).toContain("ready for pickup");
  await expect(page.locator("[data-supplement-note]")).toContainText(
    "supplement",
  );
  await expect(page.getByText(/Use a separate job/)).toHaveCount(0);
  await auditUX(page);
  await page.goto(invoiceUrl);
  const invoice = page
    .getByRole("heading", {
      name: new RegExp(`Invoice #.*Brakes ${info.project.name}`),
    })
    .locator("..");
  await expect(invoice.getByLabel("Amount ($)", { exact: true })).toHaveValue(
    "200.00",
  );
  await invoice.getByLabel("Amount ($)", { exact: true }).fill("50");
  await invoice
    .getByRole("button", { name: "Record payment", exact: true })
    .click();
  await expect(
    invoice.getByText("Partially paid", { exact: true }),
  ).toBeVisible();
  await invoice
    .getByRole("link", {
      name: "Job timeline, authorization & work remaining",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("region", { name: "Job workflow" }),
  ).toContainText("Partially paid");
  await expect(
    page.getByRole("region", { name: "Job workflow" }),
  ).toContainText("Complete");
  await page.getByRole("link", { name: "History", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /^Copy (RO|job) number$/ }),
  ).not.toHaveAttribute("data-ux-primary", "true");
  await expect(page.locator("ol.workflow-timeline")).toContainText(
    "Work completed",
  );
  // The office can review the inspection here. The technician workflow
  // exercises editing and submission in the assigned RO browser suite.
  await page.getByRole("link", { name: /^Inspection/ }).click();
  await expect(
    page.getByRole("region", { name: "Inspection", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Submit inspection to advisor" }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  // Profit sits at the top of the job; the clock is one tap.
  await expect(page.locator(".profit-chip")).toBeVisible();
  await page
    .getByRole("button", { name: "▶ Start clock", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: /^■ Stop clock/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: /^■ Stop clock/ }).click();
  await expect(
    page.getByRole("button", { name: "▶ Start clock", exact: true }),
  ).toBeVisible();
  await auditUX(page);
  await page.screenshot({
    path: `test-results/ux-job-workflow-${info.project.name}.png`,
    fullPage: true,
  });
  await page.locator("main").evaluate((e) => e.scrollTo(0, e.scrollHeight));
  await auditUX(page);
  await page.screenshot({
    path: `test-results/ux-job-timeline-${info.project.name}.png`,
    fullPage: true,
  });
  await page.goto("/app/jobs");
  const workCard = page.getByRole("link", {
    name: new RegExp(`^Open job: Brakes ${info.project.name}`),
  });
  await expect(workCard).toContainText("Balance due");
  await expect(workCard).toContainText("$150.00");
  await page.goto(invoiceUrl);
  await invoice.getByRole("link", { name: "History", exact: true }).click();
  await invoice.getByText("Correct this entry", { exact: true }).click();
  await invoice
    .getByLabel("Correction reason", { exact: true })
    .fill("UX confirmation check only");
  await invoice
    .getByRole("button", { name: "Reverse recorded entry", exact: true })
    .click();
  await expect(
    invoice.getByRole("button", { name: "Yes, continue", exact: true }),
  ).not.toHaveAttribute("data-ux-primary", "true");
  await page.goto(invoiceHref!);
  await auditUX(page);
  await expect(page.getByText("Balance due:", { exact: false })).toContainText(
    "$150.00",
  );
  await expect(page.locator("body")).not.toContainText("unit cost");
  await expect(page.locator("main")).toContainText("Dec 1, 2026");

  // Checkout: take part of the balance in cash at the counter.
  await page.goto(
    `/app/checkout?invoiceId=${new URL(invoiceUrl).searchParams.get("invoiceId")}`,
  );
  await expect(page.locator(".checkout-amount")).toHaveText("$150.00");
  await page.getByRole("radio", { name: /^Cash/ }).check();
  await page.getByLabel(/^Amount to take/).fill("20");
  await page.getByRole("button", { name: "$20.00", exact: true }).click();
  await expect(page.getByText("Change due: $0.00")).toBeVisible();
  await auditUX(page);
  await page.screenshot({
    path: `test-results/ux-checkout-${info.project.name}.png`,
    fullPage: true,
  });
  await page.getByRole("button", { name: "Take $20.00", exact: true }).click();
  await expect(page.getByText("Payment taken")).toBeVisible();
  await expect(page.getByText("$130.00 is still due")).toBeVisible();
  await auditUX(page);
});
