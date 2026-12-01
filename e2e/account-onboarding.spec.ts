import { expect, test } from "@playwright/test";
import { E2E_PASSWORD, waitForEmail, completeBusinessBasics } from "./helpers";
import { auditUX } from "./ux-audit";
import { totp } from "./totp";
test("public homepage and signup stay readable at narrow phone widths", async ({
  page,
}) => {
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: /Run your business/ }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    const label = page.getByText("Appointments", { exact: true }).first();
    expect(
      await label.evaluate((e) => e.getBoundingClientRect().height),
    ).toBeLessThan(32);
  }
  await page.goto("/sign-up");
  await page.getByLabel("Create a password", { exact: true }).fill("short");
  await expect(
    page.getByRole("button", { name: "Create login", exact: true }),
  ).toBeDisabled();
  await page
    .getByLabel("Create a password", { exact: true })
    .fill(E2E_PASSWORD);
  await auditUX(page);
});
for (const method of ["link", "code"] as const) {
  test(`recovery ${method} survives a preview and resets on a fresh browser context`, async ({
    page,
    browser,
  }) => {
    const email = `recovery-${Date.now()}@example.test`;
    await page.goto("/sign-up");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page
      .getByLabel("Create a password", { exact: true })
      .fill(E2E_PASSWORD);
    const since = Date.now();
    await page
      .getByRole("button", { name: "Create login", exact: true })
      .click();
    const confirmation = await waitForEmail(
      email,
      since,
      /http:\/\/localhost:3000\/auth\/confirm\?[^\s"'<>]+/,
    );
    await page.goto(confirmation);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.request.post("/auth/sign-out");
    await page.goto("/forgot-password");
    await page.getByLabel("Email", { exact: true }).fill(email);
    const resetAt = Date.now();
    await page
      .getByRole("button", { name: "Send reset instructions", exact: true })
      .click();
    const reset = await waitForEmail(
      email,
      resetAt,
      /http:\/\/localhost:3000\/auth\/confirm\?[^\s"'<>]*type=recovery[^\s"'<>]*/,
    );
    const fresh = await browser.newContext();
    const phone = await fresh.newPage();
    // GET and reload model mail scanner and preview fetches; neither consumes OTP.
    await phone.goto(reset);
    await phone.reload();
    await expect(
      phone.getByRole("button", { name: "Continue", exact: true }),
    ).toBeVisible();
    if (method === "code") {
      const codeText = await waitForEmail(
        email,
        resetAt,
        /recovery code: (?:<strong>)?\d{6,8}/,
      );
      await phone.goto("/forgot-password");
      await phone
        .getByRole("button", {
          name: "I already have a recovery code",
          exact: true,
        })
        .click();
      await phone.getByLabel("Account email", { exact: true }).fill(email);
      await phone
        .getByLabel("Recovery code", { exact: true })
        .fill(codeText.match(/\d{6,8}$/)![0]);
      await phone
        .getByRole("button", { name: "Verify code", exact: true })
        .click();
    } else {
      await phone
        .getByRole("button", { name: "Continue", exact: true })
        .click();
    }
    await expect(phone).toHaveURL(/\/reset-password/);
    const updated = E2E_PASSWORD + "Changed";
    await phone.getByLabel("New password", { exact: true }).fill(updated);
    await phone.getByLabel("Confirm password", { exact: true }).fill(updated);
    await phone
      .getByRole("button", { name: "Save password", exact: true })
      .click();
    await phone.request.post("/auth/sign-out");
    await phone.goto(reset);
    await phone.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(phone).toHaveURL(/\/forgot-password\?error=link/);
    await phone.goto("/sign-in?next=/start");
    await phone.getByLabel("Email", { exact: true }).fill(email);
    await phone.getByLabel("Password", { exact: true }).fill(updated);
    await phone.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(phone).toHaveURL(/\/start$/);
    await fresh.close();
  });
}
test("email second step protects records and exported data @mfa", async ({
  page,
}) => {
  test.skip(
    process.env.E2E_MFA !== "true",
    "Dedicated enforced-security server",
  );
  const email = `email-step-${Date.now()}@example.test`;
  await page.goto("/sign-up");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page
    .getByLabel("Create a password", { exact: true })
    .fill(E2E_PASSWORD);
  const confirmAt = Date.now();
  await page.getByRole("button", { name: "Create login", exact: true }).click();
  const confirmationCode = await waitForEmail(email, confirmAt, /\b\d{6,8}\b/);
  await page
    .getByLabel("Confirmation code", { exact: true })
    .fill(confirmationCode);
  await page.getByRole("button", { name: "Verify email", exact: true }).click();
  await expect(page).toHaveURL(/\/verify\?next=/);
  await page
    .getByRole("link", { name: "Sign in with your password", exact: true })
    .click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/verify\?next=/);
  expect(
    (await page.request.get("/app/settings/export/customers")).status(),
  ).toBe(403);
  const since = Date.now();
  await page
    .getByRole("button", { name: "Send verification code", exact: true })
    .click();
  const code = await waitForEmail(
    email,
    since,
    /(?<=Your Shop Revenue verification code is )\d{6}/,
  );
  await page.getByLabel("Email verification code").fill(code);
  await page
    .getByRole("button", { name: "Verify and continue", exact: true })
    .click();
  await expect(page).toHaveURL(/\/start$/);
  await completeBusinessBasics(page, "Email Owner", "Email Verification Shop");
  expect(
    (await page.request.get("/app/settings/export/customers")).status(),
  ).toBe(200);
  // Replacing either method requires fresh verification of the current one.
  await page.goto("/verify?settings=1&next=/app");
  await page
    .getByRole("button", { name: "Authenticator app", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Set up authenticator", exact: true })
    .click();
  const secret = (await page.locator("code").textContent())!;
  await page.getByLabel("Authenticator code").fill(totp(secret));
  await page
    .getByRole("button", { name: "Verify authenticator", exact: true })
    .click();
  await expect(page).toHaveURL((url) => url.pathname === "/app");
  await page.goto("/verify?settings=1&next=/app");
  await expect(page.getByLabel("Authenticator code")).toBeVisible();
  await page.getByRole("button", { name: "Email code", exact: true }).click();
  const switchedAt = Date.now();
  await page
    .getByRole("button", { name: "Send verification code", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "A verification code was sent",
  );
  const replacementCode = await waitForEmail(
    email,
    switchedAt,
    /(?<=Your Shop Revenue verification code is )\d{6}/,
  );
  await page.getByLabel("Email verification code").fill(replacementCode);
  await page
    .getByRole("button", { name: "Verify and continue", exact: true })
    .click();
  await expect(page).toHaveURL((url) => url.pathname === "/app");
  await page.request.post("/auth/sign-out");
  await page.goto("/app");
  await expect(page).toHaveURL(/\/sign-in/);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/verify\?next=/);
  await expect(
    page.getByRole("button", { name: "Send verification code", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Authenticator code")).toHaveCount(0);
});

test("new owner completes all six setup screens and resumes saved progress @billing-setup", async ({
  page,
  browser,
  baseURL,
}) => {
  const email = `new-owner-${Date.now()}@example.test`;
  const shopName = `Acceptance Auto ${Date.now()}`;
  await page.goto("/");
  await page
    .getByRole("link", { name: "Create account", exact: true })
    .first()
    .click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page
    .getByLabel("Create a password", { exact: true })
    .fill(E2E_PASSWORD);
  const since = Date.now();
  await page.getByRole("button", { name: "Create login", exact: true }).click();
  const confirmation = await waitForEmail(
    email,
    since,
    /http:\/\/localhost:3000\/auth\/confirm\?[^\s"'<>]+/,
  );
  const confirm = new URL(confirmation);
  // The local email template points to the main server. Confirm through the
  // same visible screen on the server that enforces subscription access.
  await page.goto(new URL(confirm.pathname + confirm.search, baseURL).href);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page).toHaveURL(/\/start$/);
  await completeBusinessBasics(page, "Acceptance Owner", shopName);
  await page.goto("/app/settings/billing?started=1");
  await expect(page).toHaveURL(/\/start\?billing=returned$/);
  await expect(
    page.getByRole("heading", { name: "Subscription", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Save and continue", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Operating preferences" }),
  ).toBeVisible();
  // Reviewing an earlier step must not reset the saved resume point, and
  // continuing must still reach the contact form that applies those details.
  await page.getByRole("link", { name: "Back", exact: true }).click();
  await page.getByRole("link", { name: "Back", exact: true }).click();
  await page.getByRole("link", { name: "Back", exact: true }).click();
  await page
    .getByLabel("Business name", { exact: true })
    .fill(`${shopName} Revised`);
  await page
    .getByRole("button", { name: "Save and continue", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Business information", exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Street address", { exact: true })
    .fill("123 Acceptance Lane");
  await page
    .getByRole("button", { name: "Save and continue", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Subscription", exact: true }),
  ).toBeVisible();
  const resumed = await browser.newContext({ baseURL });
  try {
    const other = await resumed.newPage();
    await other.goto("/sign-in?next=/start");
    await other.getByLabel("Email", { exact: true }).fill(email);
    await other.getByLabel("Password", { exact: true }).fill(E2E_PASSWORD);
    await other.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(
      other.getByRole("heading", { name: "Operating preferences" }),
    ).toBeVisible();
  } finally {
    await resumed.close();
  }
  await page
    .getByRole("button", { name: "Save and continue", exact: true })
    .click();
  await page.getByLabel("Sales tax (%)", { exact: true }).fill("8.25");
  await page.getByLabel(/I confirm this is the tax rate/).check();
  await page
    .getByText("Optional: hourly prices and internal costs", { exact: true })
    .click();
  await page
    .getByLabel("Labor selling rate ($/hour)", { exact: true })
    .fill("125");
  await page.getByLabel("Labor cost rate ($/hour)", { exact: true }).fill("40");
  const approval = page.getByLabel("Wording customers will sign", {
    exact: true,
  });
  if (!(await approval.isVisible()))
    await page.getByText("Customer approval wording", { exact: true }).click();
  const reviewedWording = `TEST ONLY: I approve only the repairs I select at the quoted prices. ${shopName}`;
  await approval.fill(reviewedWording);
  await expect(
    page.getByLabel(/I have reviewed this wording/),
  ).not.toBeChecked();
  await page.getByLabel(/I have reviewed this wording/).check();
  await page
    .getByRole("button", { name: "Save and continue", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Your team" })).toBeVisible();
  await page
    .getByRole("link", { name: "Invite team members", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Team & access", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Back to business setup", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Your team", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "Continue without inviting anyone",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("heading", { name: "Customer payments" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Finish setup", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Your business setup is saved" }),
  ).toBeVisible();
  await expect(
    page.getByText("Customer approval wording: ready", { exact: true }),
  ).toBeVisible();
  await page.goto("/automotive?view=authorization");
  await expect(
    page.getByLabel("Customer authorization terms", { exact: true }),
  ).toHaveValue(reviewedWording);
  await expect(
    page.getByRole("heading", {
      name: "Document sending is enabled",
      exact: true,
    }),
  ).toBeVisible();
  await page.goto("/start");
  await expect(
    page.getByRole("link", { name: "Start your free trial", exact: true }),
  ).toBeVisible();
  const blocked = await page.request.post("/automotive/actions", {
    data: {
      operation: "customer.create",
      payload: {
        firstName: "Subscription",
        lastName: "Gate",
        email: `blocked-${email}`,
      },
    },
  });
  expect(blocked.status()).toBe(400);
  expect((await blocked.json()).error.message).toMatch(/trial|subscription/i);
  await page
    .getByRole("link", { name: "Review business setup", exact: true })
    .click();
  await expect(page.getByLabel("Business name", { exact: true })).toHaveValue(
    `${shopName} Revised`,
  );
  await page
    .getByRole("button", { name: "Save and continue", exact: true })
    .click();
  await expect(page.getByLabel("Street address", { exact: true })).toHaveValue(
    "123 Acceptance Lane",
  );
  await page
    .getByRole("button", { name: "Save and continue", exact: true })
    .click();
  await page
    .getByRole("link", { name: "Return to setup summary", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Your business setup is saved" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Open workspace", exact: true }).click();
  await expect(page).toHaveURL(/\/(app|automotive)$/);
  await expect(
    page.locator(".workspace-header, #app .app").first(),
  ).toBeVisible();
  await page.goto("/automotive?view=settings&section=business");
  await expect(
    page.getByRole("textbox", { name: "Business legal name", exact: true }),
  ).toHaveValue(`${shopName} Revised`);
  const fresh = await browser.newContext({ baseURL });
  try {
    const other = await fresh.newPage();
    await other.goto("/sign-in?next=/start");
    await other.getByLabel("Email", { exact: true }).fill(email);
    await other.getByLabel("Password", { exact: true }).fill(E2E_PASSWORD);
    await other.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(
      other.getByRole("heading", { name: "Your business setup is saved" }),
    ).toBeVisible();
  } finally {
    await fresh.close();
  }
});
