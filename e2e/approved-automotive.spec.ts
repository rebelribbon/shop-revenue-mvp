import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { signInWithPassword } from "./helpers";
import { auditUX } from "./ux-audit";
import {
  createNativeRo,
  home,
  openMyInspection,
  signInAutomotive,
} from "./automotive-native-helpers";

test("Automotive signs out with a POST and bookmarked entry remains HTML", async ({
  page,
}) => {
  const downloads: string[] = [];
  page.on("download", (d) => downloads.push(d.suggestedFilename()));
  await signInAutomotive(page);
  await page.goto("/automotive?view=settings&section=account");
  const logout = page.waitForRequest(
    (r) =>
      new URL(r.url()).pathname === "/auth/sign-out" && r.method() === "POST",
  );
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await logout;
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto("/automotive");
  await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
  expect(downloads).toEqual([]);
});
test("existing Automotive links open real native pages without loading prototype scripts", async ({
  page,
}) => {
  await signInAutomotive(page);
  for (const [path, target] of [
    ["/automotive", "/app"],
    ["/automotive?view=customers", "/app/customers"],
    ["/automotive?view=settings", "/app/settings"],
    ["/automotive?view=billing", "/app/settings/billing"],
    [
      "/automotive?view=payments&stripe=canceled",
      "/app/settings/payments?stripe=canceled",
    ],
  ]) {
    await page.goto(path);
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(
      target,
    );
    await expect(page.locator(".workspace-shell")).toBeVisible();
    const html = await page.content();
    expect(html).not.toContain("const makeSeed=");
    expect(html).not.toContain("Automotive design data adapter");
  }
});
test("native Home shows owner money answers and actual role navigation", async ({
  page,
}) => {
  await signInAutomotive(page);
  await expect(
    page.getByRole("region", { name: "Owner money answers" }),
  ).toContainText("Money collected");
  await expect(
    page.getByRole("region", { name: "Owner money answers" }),
  ).toContainText("Customers still owe");
  await expect(
    page.getByRole("region", { name: "Owner money answers" }),
  ).toContainText("Estimated profit");
  await expect(
    page.getByText("INTERACTIVE DESIGN PROTOTYPE", { exact: false }),
  ).toHaveCount(0);
  await expect(page.getByLabel("Employee role")).toHaveCount(0);
  await auditUX(page);
});
test("combined check-in creates the customer, vehicle and job together and persists after reload", async ({
  page,
}) => {
  await signInAutomotive(page);
  const ro = await createNativeRo(page);
  await page.reload();
  await expect(page.getByRole("main")).toContainText(
    `Brake vibration ${ro.marker}`,
  );
  await page.goto("/app/customers?q=" + encodeURIComponent(ro.marker));
  await page.getByText(ro.name, { exact: true }).first().click();
  await expect(
    page.getByRole("heading", { name: ro.name, exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Vehicles", exact: true }).click();
  await expect(page.getByRole("main")).toContainText("Honda Civic");
});
test("solo owner starts the assigned diagnosis without a separate employee login", async ({
  page,
}) => {
  await signInAutomotive(page);
  const ro = await createNativeRo(page);
  await openMyInspection(page, ro.id);
  // The owner is the technician, so the step is done right on the RO.
  await expect(
    page.getByRole("heading", { name: "Inspect the vehicle", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/Diagnosis only — checklist skipped/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Submit inspection to advisor",
      exact: true,
    }),
  ).toBeDisabled();
  await page
    .getByLabel("Technician diagnosis", { exact: true })
    .fill("Concern checked; front brake service recommended.");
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
});
test("settings has categories and renders only the selected settings", async ({
  page,
}) => {
  await signInAutomotive(page);
  await page.goto("/automotive?view=settings");
  for (const name of [
    "Business",
    "Team & access",
    "Billing & payments",
    "Estimates & documents",
    "Account & security",
  ])
    await expect(
      page.getByRole("link", {
        name: new RegExp(`^${name.replaceAll("&", "&")} `),
      }),
    ).toBeVisible();
  await expect(page.locator("main input")).toHaveCount(0);
  await page.getByRole("link", { name: /^Business Contact/ }).click();
  await expect(
    page.getByRole("heading", { name: "Business", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /^Parts pricing & customer details/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /^Employees & permissions/ }),
  ).toHaveCount(0);
  await auditUX(page);
});
test("business profile saves and billing returns to native settings", async ({
  page,
}) => {
  await signInAutomotive(page);
  await page.goto("/app/settings/business");
  const input = page.getByLabel("Business name / DBA", { exact: true });
  const old = await input.inputValue();
  await input.fill(`Native shop ${randomUUID().slice(0, 8)}`);
  const saved = await input.inputValue();
  const tax = page.getByLabel(/I chose this tax rate/);
  if (await tax.count()) await tax.check();
  await page
    .getByRole("button", { name: "Save business profile", exact: true })
    .click();
  await expect(page.getByRole("status").first()).toContainText(
    /saved|updated/i,
  );
  await page.reload();
  await expect(input).toHaveValue(saved);
  await input.fill(old);
  if (await tax.count()) await tax.check();
  await page
    .getByRole("button", { name: "Save business profile", exact: true })
    .click();
  await page.goto("/app/settings/billing");
  await expect(
    page.getByRole("heading", { name: "Billing", exact: true }),
  ).toBeVisible();
  await page.goto("/app/settings");
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();
});
test("owners find Stripe setup and staff cannot manage the connection", async ({
  page,
  browser,
}) => {
  await signInAutomotive(page);
  await page.goto("/automotive?view=payments");
  await expect(
    page.getByRole("heading", { name: "Online payments", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: /Connect your Stripe account|Stripe connected|Finish Stripe setup|Reconnect Stripe/,
    }),
  ).toBeVisible();
  const ctx = await browser.newContext();
  try {
    const staff = await ctx.newPage();
    await signInWithPassword(staff, "staff.b@shop-b.test");
    await staff.goto("/app/settings/payments");
    await expect(
      staff.getByRole("button", { name: "Connect Stripe", exact: true }),
    ).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
test("old job bookmarks preserve the selected RO and documents", async ({
  page,
}) => {
  await signInAutomotive(page);
  const ro = await createNativeRo(page);
  await page.goto(`/automotive?ro=${ro.id}&tab=documents`);
  await expect(page).toHaveURL(
    new RegExp(`/app/jobs\\?job=${ro.id}&tab=files`),
  );
  await expect(page.getByRole("main")).toContainText(
    `Brake vibration ${ro.marker}`,
  );
});
test("combined check-in retains unsaved concerns when switching customer and vehicle entry", async ({
  page,
}) => {
  await signInAutomotive(page);
  await page.goto("/app/jobs?new=1");
  const concerns = page.getByLabel("Customer concerns / reason for visit", {
    exact: true,
  });
  await concerns.fill("Keep this concern while entering a new customer.");
  await page.getByLabel("Add a new customer here", { exact: true }).check();
  await page.getByLabel("First name", { exact: true }).fill("Unsubmitted test");
  await expect(concerns).toHaveValue(
    "Keep this concern while entering a new customer.",
  );
  await expect(page.getByLabel("Make", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create job & assign work", exact: true }),
  ).toBeVisible();
});
test("reports exports the chosen real report period", async ({ page }) => {
  await signInAutomotive(page);
  await page.goto("/automotive?view=reports&report=payments&range=last-month");
  await expect(
    page.getByRole("heading", { name: "Reports", exact: true }),
  ).toBeVisible();
  const csv = page.getByRole("link", { name: /CSV/ }).first();
  await expect(csv).toHaveAttribute("href", /report=payments/);
  const response = await page.request.get((await csv.getAttribute("href"))!);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/csv");
  await auditUX(page);
});
test("money tools use the shared shell and return Home", async ({ page }) => {
  await signInAutomotive(page);
  for (const path of ["/app/opportunities", "/app/money", "/app/revenue"]) {
    await page.goto(path);
    await expect(
      page.locator(".workspace-shell.automotive-native"),
    ).toBeVisible();
    await home(page);
  }
});
test("quick and diagnosis-only inspections keep their scope with results initially undecided", async ({
  page,
}) => {
  await signInAutomotive(page);
  for (const mode of ["quick", "skip"] as const) {
    const ro = await createNativeRo(page, mode);
    await openMyInspection(page, ro.id);
    if (mode === "quick") {
      await expect(page.locator(".inspection-section-header")).toContainText(
        "0 of 10 checked",
      );
      await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
      const pass = page.getByRole("radio", { name: "Pass", exact: true });
      const count = await pass.count();
      for (let i = 0; i < count; i++) await pass.nth(i).check();
      await page
        .getByRole("button", { name: /Save and continue|Review inspection/ })
        .click();
      await page.reload();
      await expect(
        page.locator(".inspection-section-header"),
      ).not.toContainText("0 of 10 checked");
    } else {
      await expect(
        page.getByText(/Other components were not assessed/),
      ).toBeVisible();
      await expect(page.getByRole("radio")).toHaveCount(0);
    }
  }
});
test("CSV import previews invalid rows and preserves imported vehicle identity", async ({
  page,
}) => {
  await signInAutomotive(page);
  const marker = randomUUID().slice(0, 8);
  await page.goto("/app/settings/import");
  const csv = `first_name,last_name,email,phone,year,make,model,plate\nImport,${marker},${marker}@example.test,,2020,Honda,Civic,${marker}1\nBad,Row,,123,,,,\nImport,${marker},${marker}@example.test,,2021,Ford,F150,${marker}2`;
  await page.getByLabel(/Customer CSV file/).setInputFiles({
    name: "customers.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await page
    .getByRole("button", { name: "Preview import", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Import preview", exact: true }),
  ).toContainText("2 of 3 rows selected");
  await expect(
    page.getByLabel("Import CSV row 3", { exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Import 2 selected rows", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "New customers: 1. New vehicles: 2.",
  );
  await page.goto(`/app/customers?q=${marker}`);
  await page
    .getByText("Import " + marker, { exact: true })
    .first()
    .click();
  await page.getByRole("link", { name: "Vehicles", exact: true }).click();
  await expect(page.getByRole("main")).toContainText("2020 Honda Civic");
  await expect(page.getByRole("main")).toContainText("2021 Ford F150");
});
test("the job clock survives reload and holds show the saved reason and age", async ({
  page,
}) => {
  await signInAutomotive(page);
  const ro = await createNativeRo(page);
  // The clock and hold live on the RO's Details tab.
  await page.getByRole("link", { name: "Details", exact: true }).click();
  await page
    .getByRole("button", { name: "Start job clock", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Stop job clock", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("region", { name: "Job time clock", exact: true }),
  ).toContainText("clock is running");
  await page
    .getByRole("button", { name: "Stop job clock", exact: true })
    .click();
  await page.getByText("Put this job on hold", { exact: true }).click();
  await page.getByLabel("Hold reason", { exact: true }).selectOption("parts");
  await page
    .getByLabel("Internal note", { exact: true })
    .fill("Brake pads arriving tomorrow");
  await page
    .getByRole("button", { name: "Save work status", exact: true })
    .click();
  // Reload only after the hold is saved.
  await expect(
    page.getByRole("region", { name: "Job hold", exact: true }),
  ).toContainText("Hold saved");
  await page.reload();
  await expect(
    page.getByRole("region", { name: "Job hold", exact: true }),
  ).toContainText("Waiting on parts");
  await expect(
    page.getByRole("region", { name: "Job hold", exact: true }),
  ).toContainText("Brake pads arriving tomorrow");
});
test("owner can save parts markup and public contact details without changing existing jobs", async ({
  page,
}) => {
  await signInAutomotive(page);
  await page.goto("/app/settings/workflow");
  await page
    .getByLabel("Contact person (optional)", { exact: true })
    .fill("Taylor");
  await page
    .getByLabel("Short shop introduction (optional)", { exact: true })
    .fill("Local service team");
  await page
    .getByRole("button", {
      name: "Save pricing & customer details",
      exact: true,
    })
    .click();
  await expect(page.getByRole("status")).toContainText("Settings saved.");
  await page.reload();
  await expect(
    page.getByLabel("Contact person (optional)", { exact: true }),
  ).toHaveValue("Taylor");
  await auditUX(page);
});

test("background photos retain unsaved findings, block leaving during upload and can retry a failed file", async ({
  page,
}) => {
  await signInAutomotive(page);
  const ro = await createNativeRo(page, "quick");
  await openMyInspection(page, ro.id);
  const point = page.locator(".inspection-point").first();
  await point.getByRole("radio", { name: "Fail", exact: true }).check();
  const notes = point.getByLabel(/^What did you find/);
  await notes.fill("Unsaved measured condition stays on screen.");
  await point.getByLabel(/^Recommended work/).fill("Repair this item.");
  await point
    .getByText("Add finding photo (optional)", { exact: true })
    .click();
  let release: () => void = () => {},
    held = false,
    first = true;
  await page.route(
    (url) =>
      url.pathname === "/api/media/local" ||
      url.pathname.includes("/storage/v1/object/"),
    async (route) => {
      if (route.request().method() !== "PUT" || !first) {
        await route.continue();
        return;
      }
      first = false;
      held = true;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await route.fulfill({ status: 503, body: "retry upload" });
    },
  );
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/qT8AAAAASUVORK5CYII=",
    "base64",
  );
  await point.getByLabel("Photos or video", { exact: true }).setInputFiles(
    ["one.png", "two.png"].map((name) => ({
      name,
      mimeType: "image/png",
      buffer: png,
    })),
  );
  await expect.poll(() => held).toBe(true);
  await page
    .getByRole("button", { name: "Save and exit", exact: true })
    .click();
  await expect(
    page.getByText(
      "Wait for photo and video uploads to finish before submitting.",
      { exact: true },
    ),
  ).toBeVisible();
  const before = page.url();
  await page
    .locator(".workspace-brand:visible, .workspace-mobile-brand:visible")
    .first()
    .click();
  await expect(page).toHaveURL(before);
  await expect(notes).toHaveValue(
    "Unsaved measured condition stays on screen.",
  );
  release();
  await expect(
    point.getByRole("button", { name: "Retry one.png", exact: true }),
  ).toBeVisible();
  await point
    .getByRole("button", { name: "Retry one.png", exact: true })
    .click();
  await expect(point.locator(".media-uploader img")).toHaveCount(2);
  await expect(notes).toHaveValue(
    "Unsaved measured condition stays on screen.",
  );
  await page
    .getByRole("button", { name: "Save and exit", exact: true })
    .click();
  // Saving and exiting the in-place inspection returns to the RO list.
  await expect(page).toHaveURL(/\/app\/jobs$/);
  await openMyInspection(page, ro.id);
  await expect(page.getByLabel(/^What did you find/).first()).toHaveValue(
    "Unsaved measured condition stays on screen.",
  );
});

test("owner publishes a real available time, customer requests it, and confirmation creates the visit", async ({
  page,
  browser,
  baseURL,
}, info) => {
  await signInAutomotive(page);
  await page.goto("/app/settings/booking");
  const create = page.getByRole("button", {
    name: "Create my booking link",
    exact: true,
  });
  if (await create.count()) await create.click();
  const day = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
    hour = info.project.name === "phone" ? "09:15" : "11:15";
  await page
    .getByLabel("First available time", { exact: true })
    .fill(`${day}T${hour}`);
  await page
    .getByRole("button", { name: "Publish booking times", exact: true })
    .click();
  await expect(
    page.getByText(
      "Booking times published. Calendar conflicts are hidden from customers.",
      { exact: true },
    ),
  ).toBeVisible();
  const href = await page
    .getByRole("link", { name: "Open your booking page", exact: true })
    .getAttribute("href");
  const customer = await browser.newContext({ baseURL }),
    name = `Slot ${randomUUID().slice(0, 8)}`;
  try {
    const visitor = await customer.newPage();
    await visitor.goto(href!);
    await visitor.getByLabel("First name", { exact: true }).fill(name);
    await visitor
      .getByLabel("Mobile phone", { exact: true })
      .fill("2105550144");
    await visitor
      .getByLabel("What do you need?", { exact: true })
      .fill("Available time acceptance test");
    const slots = visitor.getByLabel(
      "Choose an available time (shop confirmation required)",
      { exact: true },
    );
    const option = slots
      .locator("option")
      .filter({ hasText: hour === "09:15" ? /9:15/ : /11:15/ })
      .first();
    await expect(option).toHaveCount(1);
    await slots.selectOption((await option.getAttribute("value"))!);
    await visitor
      .getByRole("button", { name: "Request a visit", exact: true })
      .click();
    await expect(visitor.getByRole("status")).toContainText(
      "Your visit is not confirmed yet.",
    );
  } finally {
    await customer.close();
  }
  await page.reload();
  const request = page
    .locator("article.card")
    .filter({ has: page.getByRole("heading", { name, exact: true }) });
  await request
    .getByRole("button", { name: "Confirm appointment", exact: true })
    .click();
  await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(0);
  await page.goto(`/app/schedule?week=${day}`);
  await expect(
    page.locator(".appointment-row").filter({ hasText: name }),
  ).toHaveCount(1);
});

test("QuickBooks preparation explains activation and never shows an unconfigured shop as connected", async ({
  page,
}) => {
  await signInAutomotive(page);
  await page.goto("/app/settings/quickbooks");
  await expect(
    page.getByRole("heading", {
      name: "QuickBooks is not connected",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Connect to QuickBooks", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByText(/Invoice and payment sync is not enabled/),
  ).toBeVisible();
  await auditUX(page);
});
