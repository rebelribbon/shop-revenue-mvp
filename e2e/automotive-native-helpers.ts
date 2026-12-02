import { expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { signInWithPassword } from "./helpers";
export async function signInAutomotive(page: Page) {
  await signInWithPassword(page, "owner.b@shop-b.test");
  await expect(page).toHaveURL(/\/app$/);
  await expect(
    page.locator(".workspace-shell.automotive-native"),
  ).toBeVisible();
}
export async function createNativeRo(
  page: Page,
  mode: "full" | "quick" | "skip" = "skip",
) {
  const marker = randomUUID().slice(0, 8),
    first = `Native ${marker}`;
  await page.goto("/app/jobs?new=1");
  await page.getByLabel("Add a new customer here", { exact: true }).check();
  await page.getByLabel("First name", { exact: true }).fill(first);
  await page.getByLabel("Last name", { exact: true }).fill("Test");
  await page
    .getByLabel("Email (optional)", { exact: true })
    .fill(`${marker}@example.test`);
  await page.getByLabel("Make", { exact: true }).fill("Honda");
  await page.getByLabel("Model", { exact: true }).fill("Civic");
  await page
    .getByLabel("Customer concerns / reason for visit", { exact: true })
    .fill(`Brake vibration ${marker}`);
  await page
    .getByLabel("Inspection checklist", { exact: true })
    .selectOption(mode);
  await page
    .getByRole("button", { name: "Create job & assign work", exact: true })
    .click();
  await expect(page).toHaveURL(/\/app\/jobs\?job=[0-9a-f-]+$/);
  return {
    id: new URL(page.url()).searchParams.get("job")!,
    url: page.url(),
    name: first + " Test",
    marker,
  };
}
export async function openMyInspection(page: Page, id: string) {
  // The owner is also the technician: the inspection opens on the RO itself.
  await page.goto(`/app/jobs?job=${id}`);
  const possession = page.getByLabel("I have the vehicle", { exact: true });
  // isVisible() does not wait: let the pickup step or the checklist render.
  await expect(
    possession
      .or(page.locator(".inspection-point").first())
      .or(page.getByLabel("Technician diagnosis", { exact: true })),
  ).toBeVisible();
  if (await possession.isVisible()) {
    await possession.check();
    await page.getByLabel("Rack / bay", { exact: true }).fill("Bay 1");
    const start = page.getByRole("button", {
      name: "Start inspection",
      exact: true,
    });
    await start.click();
    // Starting saves pickup first; wait until the checklist step is showing.
    await expect(start).toHaveCount(0);
  }
}
export async function home(page: Page) {
  await page
    .locator(".workspace-brand:visible, .workspace-mobile-brand:visible")
    .first()
    .click();
  await expect(page).toHaveURL(/\/app$/);
}
