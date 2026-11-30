import { expect, test } from "@playwright/test";
import {
  drawEstimateSignature,
  signInWithPassword,
  waitForEmail,
} from "./helpers";

test("owner uses the visible controls from appointment through customer signature, repair, invoice and receipt", async ({
  page,
  browser,
  baseURL,
}, info) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(20_000);
  const marker = `${info.project.name}-${Date.now()}`;
  const name = `Journey ${marker}`;
  const email = `journey-${marker}@example.test`;
  const concern = `Brake vibration ${marker}`;
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", async (dialog) => {
    errors.push(`Unexpected ${dialog.type()}: ${dialog.message()}`);
    await dialog.dismiss();
  });
  // Observe real writes made by UI controls; never create work through an API
  // or edit the page's data object to advance the workflow.
  const save = async (operation: string, action: () => Promise<unknown>) => {
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/automotive/actions") &&
        r.request().method() === "POST" &&
        r.request().postDataJSON().operation === operation,
    );
    await action();
    const result = await response;
    expect(result.status()).toBe(200);
    expect((await result.json()).ok).toBe(true);
  };
  const tab = async (label: string) =>
    page
      .locator("#ro-detail-tabs")
      .getByRole("button", { name: label, exact: true })
      .click();

  await signInWithPassword(page, "owner.b@shop-b.test");
  await expect(page).toHaveURL(/\/automotive$/);
  await expect(page.locator("#app .app")).toBeVisible();
  await page
    .locator(".nav-item:visible, .screen-mobile-nav button:visible")
    .filter({ hasText: "Customers" })
    .first()
    .click();
  await page
    .getByRole("button", { name: "+ Add customer", exact: true })
    .click();
  let modal = page.getByRole("dialog");
  await modal.getByLabel("Full name", { exact: true }).fill(name);
  await modal
    .getByLabel("Mobile phone", { exact: true })
    .fill(`+1210555${String(Date.now()).slice(-4)}`);
  await modal.getByLabel("Email address", { exact: true }).fill(email);
  await modal
    .getByRole("button", { name: "Create customer", exact: true })
    .click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  const customerUrl = page.url();
  await page
    .getByRole("button", { name: "+ Add vehicle", exact: true })
    .click();
  modal = page.getByRole("dialog");
  await modal.getByLabel("Year", { exact: true }).fill("2019");
  await modal.getByLabel("Make", { exact: true }).fill("Honda");
  await modal.getByLabel("Model", { exact: true }).fill("Civic");
  await modal.getByLabel("Mileage", { exact: true }).fill("88000");
  await modal
    .getByRole("button", { name: "Save vehicle", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "2019 Honda Civic", exact: true }),
  ).toBeVisible();
  await page.goto(customerUrl);
  await page
    .getByRole("button", {
      name: `Schedule appointment for ${name}`,
      exact: true,
    })
    .click();
  modal = page.getByRole("dialog");
  await expect(
    modal.getByRole("combobox", { name: "Vehicle", exact: true }),
  ).toContainText("2019 Honda Civic");
  await modal.getByLabel("Reason for visit", { exact: true }).fill(concern);
  await modal
    .getByRole("button", { name: "Schedule appointment", exact: true })
    .click();
  await expect(page).toHaveURL(/view=appointments/);
  const appointment = page.getByRole("row").filter({ hasText: concern });
  await expect(appointment).toContainText("Scheduled");
  await page.reload();
  await appointment.click();
  await page
    .getByRole("button", { name: "Check in & create RO", exact: true })
    .click();
  modal = page.getByRole("dialog");
  await expect(
    modal.getByLabel("Customer concerns / reason for visit"),
  ).toHaveValue(concern);
  await modal
    .getByRole("combobox", { name: /^Vehicle/ })
    .selectOption({ label: "2019 Honda Civic" });
  await modal.getByLabel("Mileage in", { exact: true }).fill("88001");
  await modal
    .getByRole("button", { name: "Create RO & assign work", exact: true })
    .click();
  await expect(page).toHaveURL(/\?ro=[0-9a-f-]{36}$/);
  const roUrl = page.url();
  await page.goto("/automotive?view=appointments");
  await expect(appointment).toContainText("Checked in");
  await appointment.click();
  await expect(
    page.getByRole("button", { name: "Check in & create RO", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("link", { name: "Open repair order", exact: true })
    .click();
  await expect(page).toHaveURL(roUrl);

  await page
    .getByRole("button", {
      name: "Open technician tools for this RO",
      exact: true,
    })
    .click();
  await tab("Diagnose");
  await page
    .getByRole("combobox", { name: "Was the concern reproduced?", exact: true })
    .selectOption("yes");
  await page
    .getByLabel("Diagnostic trouble codes", { exact: true })
    .fill("None");
  await page
    .getByLabel("Symptoms / conditions observed", { exact: true })
    .fill("Vibration while braking.");
  await page
    .getByLabel("Tests and measured results", { exact: true })
    .fill("Road test confirmed rotor vibration.");
  await page
    .getByLabel("Cause / technician finding", { exact: true })
    .fill("Worn front rotors.");
  await page
    .getByLabel("Recommended correction for advisor", { exact: true })
    .fill("Replace front brake rotors.");
  await page.getByLabel("Bay / work area", { exact: true }).fill("Bay 1");
  await page
    .getByLabel("I have taken possession of this vehicle for diagnosis", {
      exact: true,
    })
    .check();
  await save("inspection.save", () =>
    page
      .getByRole("button", { name: "Save diagnosis & continue →", exact: true })
      .click(),
  );
  await expect(
    page.getByRole("heading", {
      name: "40-point vehicle inspection",
      exact: true,
    }),
  ).toBeVisible();
  for (let section = 0; section < 8; section++) {
    for (let item = 0; item < 5; item++) {
      const point = page.locator(".tech-check").nth(item);
      await save("inspection.save", () =>
        point.getByRole("button", { name: "✓ OK", exact: true }).click(),
      );
      await expect(
        point.getByRole("button", { name: "✓ OK", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
    }
    if (section < 7)
      await page
        .getByRole("button", { name: "Next section →", exact: true })
        .click();
  }
  await page
    .getByRole("button", {
      name: "Submit inspection → Notify advisor",
      exact: true,
    })
    .click();
  await expect(page).toHaveURL(roUrl);
  await tab("Price work");
  const pricing = page.locator("#estimate-add-work");
  await pricing
    .getByRole("combobox", { name: "Why is this work included?", exact: true })
    .selectOption("diagnosis");
  await pricing
    .getByLabel("Repair or service name", { exact: true })
    .fill("Replace front brake rotors");
  await pricing
    .getByLabel("Parts selling price ($)", { exact: true })
    .fill("120");
  await pricing
    .getByLabel("Labor selling price ($)", { exact: true })
    .fill("95");
  await pricing
    .getByLabel("Shop parts + labor cost ($)", { exact: true })
    .fill("75");
  await pricing
    .getByRole("button", { name: "+ Save repair to estimate", exact: true })
    .click();
  await expect(page.locator(".estimate-work-card")).toContainText(
    "Replace front brake rotors",
  );
  await page
    .locator(".workflow")
    .getByRole("button", { name: /Review & send estimate/ })
    .click();
  await expect(
    page.getByRole("heading", { name: "Customer estimate", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("What we found", { exact: true })).toBeVisible();
  await expect(page.getByText(/\{"confirmed":/)).toHaveCount(0);
  const estimateAt = Date.now();
  await page
    .getByRole("button", { name: "Finalize and email estimate →", exact: true })
    .click();
  await expect(
    page.getByText("Estimate email submitted", { exact: true }),
  ).toBeVisible();
  const approvalLink = await waitForEmail(
    email,
    estimateAt,
    /http:\/\/localhost:3000\/(?:estimate\/[A-Za-z0-9_-]+|packet\?e=[A-Za-z0-9_-]+(?:&d=[A-Za-z0-9_-]+)*)/,
  );
  const customer = await browser.newContext({ baseURL });
  try {
    const portal = await customer.newPage();
    await portal.goto(approvalLink);
    for (let step = 0; step < 5; step++) {
      for (const approve of await portal
        .getByRole("button", { name: "Approve this repair", exact: true })
        .all())
        await approve.click();
      const next = portal.getByRole("button", { name: /^Next: / });
      if (!(await next.count())) break;
      await next.click();
    }
    await expect(
      portal.getByRole("heading", {
        name: "4. Review your decisions and sign",
        exact: true,
      }),
    ).toBeVisible();
    await portal.getByLabel("Your full name", { exact: true }).fill(name);
    await portal.getByRole("checkbox", { name: /I have reviewed/ }).check();
    for (const radio of await portal
      .getByRole("radio", { name: /^Approve / })
      .all())
      await radio.check();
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

  await page.reload();
  await page
    .getByRole("button", {
      name: "Open technician tools for this RO",
      exact: true,
    })
    .click();
  await tab("Repairs");
  for (const repair of await page.locator(".tech-repair-card").all()) {
    await save("repair.line", () =>
      repair.getByRole("button", { name: "Start repair", exact: true }).click(),
    );
    await expect(
      repair.getByRole("button", {
        name: "✓ Mark repair complete",
        exact: true,
      }),
    ).toBeVisible();
    const notes = repair.getByRole("textbox");
    await notes.fill("Completed authorized repair and verified installation.");
    await save("repair.line", () => notes.press("Tab"));
    await save("repair.line", () =>
      repair
        .getByRole("button", { name: "✓ Mark repair complete", exact: true })
        .click(),
    );
    await expect(repair).toHaveClass(/completed/);
  }
  const qa = page.getByLabel("Final quality check notes", { exact: true });
  await qa.fill("Road tested successfully; vibration resolved.");
  await save("repair.qa", () => qa.press("Tab"));
  await save("repair.qa", () =>
    page
      .getByRole("checkbox", { name: /I verified all approved work/ })
      .check(),
  );
  await page
    .getByRole("button", {
      name: "Complete RO work → Notify advisor",
      exact: true,
    })
    .click();
  await expect(page).toHaveURL(/tab=invoice/);
  const invoiceAt = Date.now();
  await page
    .getByRole("button", {
      name: "Issue invoice & send payment link",
      exact: true,
    })
    .click();
  await expect(page).toHaveURL(/tab=payment/);
  const invoiceLink = await waitForEmail(
    email,
    invoiceAt,
    /http:\/\/localhost:3000\/invoice\/[A-Za-z0-9_-]+/,
  );
  expect(invoiceLink).toContain("/invoice/");
  await page
    .getByRole("button", { name: "Record received payment", exact: true })
    .click();
  modal = page.getByRole("dialog");
  await modal
    .getByLabel("Transaction reference", { exact: true })
    .fill(`E2E-CASH-${marker}`);
  await modal
    .getByRole("checkbox", {
      name: "I confirm that the customer has actually paid this amount.",
      exact: true,
    })
    .check();
  await modal
    .getByRole("button", {
      name: "Record payment & issue receipt",
      exact: true,
    })
    .click();
  await expect(
    page.getByText(`Ref: E2E-CASH-${marker}`, { exact: false }),
  ).toBeVisible();
  // Vehicle release retains its explicit confirmation.
  page.removeAllListeners("dialog");
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Release vehicle & close RO", exact: true })
    .click();
  await expect(
    page.getByText("Vehicle released. RO closed.", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "View actual payment receipts", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toContainText("cash");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await tab("Documents");
  await expect(
    page.getByRole("heading", { name: "All RO documents", exact: true }),
  ).toBeVisible();
  for (const name of [
    "View inspection report",
    "View estimate",
    "View invoice",
    "View payment receipts",
  ])
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "View invoice", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "Replace front brake rotors",
  );
  await expect(page.getByRole("dialog")).toContainText("Outstanding balance");
  expect(errors).toEqual([]);
});
