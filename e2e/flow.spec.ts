import { expect, test, type Page } from "@playwright/test";

async function createAndRun(page: Page, task?: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "建立 AI 員工" }).click();
  await expect(page.locator("#employee-info")).toContainText("已建立");
  if (task) await page.locator("#task").fill(task);
  await page.getByRole("button", { name: "試跑" }).click();
}

async function readAuditLog(page: Page) {
  await page.getByRole("button", { name: "查看稽核紀錄" }).click();
  await expect(page.locator("#log-table")).toBeVisible();
  return page.locator("#log-rows tr");
}

test("approve path: create -> trial run -> approval -> result -> audit log", async ({ page }) => {
  await createAndRun(page);

  await expect(page.locator("#stream")).toContainText("lookup_order");
  await expect(page.locator("#run-state")).toHaveText("等待核准");
  await expect(page.locator("#approval")).toBeVisible();
  await expect(page.locator("#approval-tool")).toHaveText("send_refund");
  await expect(page.locator("#approval-args")).toContainText("1280");

  await page.getByRole("button", { name: "核准" }).click();

  await expect(page.locator("#run-state")).toHaveText("已完成");
  await expect(page.locator("#final-text")).toContainText("已退款 NT$1280");
  await expect(page.locator("#approval")).toBeHidden();

  const rows = await readAuditLog(page);
  await expect(rows.filter({ hasText: "要求核准" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "決定:核准" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "工具結果" }).last()).toContainText("RF-1");
});

test("reject path: nothing is refunded and the audit log shows the rejection", async ({ page, request }) => {
  const before = (await (await request.get("/api/ledger")).json()).length;
  await createAndRun(page, "客戶說 ORD-1004 的傳輸線有瑕疵,請幫他退款。");

  await expect(page.locator("#approval")).toBeVisible();
  await page.getByRole("button", { name: "拒絕" }).click();

  await expect(page.locator("#run-state")).toHaveText("已完成");
  await expect(page.locator("#final-text")).toContainText("未獲核准");
  expect((await (await request.get("/api/ledger")).json()).length).toBe(before);

  const rows = await readAuditLog(page);
  await expect(rows.filter({ hasText: "決定:拒絕" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "rejected_by_human" })).toHaveCount(1);
});

test("a read-only task finishes without any approval prompt", async ({ page }) => {
  await createAndRun(page, "請問 ORD-1002 現在的狀態是什麼?");
  await expect(page.locator("#run-state")).toHaveText("已完成");
  await expect(page.locator("#final-text")).toContainText("shipped");
  await expect(page.locator("#approval")).toBeHidden();
});

test("creating an employee with an invalid spec shows an error", async ({ page }) => {
  await page.goto("/");
  await page.locator("#f-name").fill("");
  await page.getByRole("button", { name: "建立 AI 員工" }).click();
  await expect(page.locator("#create-error")).toContainText("name is required");
  await expect(page.getByRole("button", { name: "試跑" })).toBeDisabled();
});
