import { expect, test } from "@playwright/test";

// Only runs via `npm run screenshot`; regenerates docs/screenshot.png.
test.skip(!process.env.SCREENSHOT, "set SCREENSHOT=1");

test("capture the UI mid-run, waiting for approval", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "建立 AI 員工" }).click();
  await page.getByRole("button", { name: "試跑" }).click();
  await expect(page.locator("#approval")).toBeVisible();
  await page.getByRole("button", { name: "查看稽核紀錄" }).click();
  await expect(page.locator("#log-table")).toBeVisible();
  await page.screenshot({ path: "docs/screenshot.png", fullPage: true });
});
