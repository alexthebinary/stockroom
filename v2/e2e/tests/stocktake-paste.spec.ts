import { expect, type APIRequestContext, type Page, test } from "@playwright/test";

/**
 * Stocktake: "Paste counts" on the count step (contract C3).
 * Preview shows the extra columns "Expected" and "Variance" (counted - expected, signed: "+2", "-2", "0").
 * "Use these counts" SETS counted for those items; posting stays the existing Review -> Finish count flow
 * (/api/adjustments/batch), which posts only the lines that differ.
 */

let headers: Record<string, string> = {};

async function ensureCompany(page: Page) {
  await page.goto("/");
  const start = page.getByRole("button", { name: "Get started" });
  const home = page.getByText("The books are sound");
  const who = page.getByRole("button", { name: "Ada Admin, Admin" });
  await start.or(home).or(who).first().waitFor();
  if (await start.isVisible()) {
    await start.click();
    await page.getByLabel("Company name").fill("Stocktake Test Co");
    await page.getByLabel("State").fill("PA");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Your name").fill("Ada Admin");
    await page.getByLabel("Email").fill("ada@example.com");
    await expect(page.getByRole("radio", { name: "Admin" })).toHaveAttribute("aria-checked", "true");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Skip for now" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Open Profit.Doctor" }).click();
    await expect(home).toBeVisible();
  } else if (await who.isVisible()) {
    await who.click();
    await expect(home).toBeVisible();
  }
  const profiles = await (await page.request.get("/api/profiles")).json();
  const admin = profiles.find((p: { job: string }) => p.job === "ADMIN") ?? profiles[0];
  headers = { "x-profile": String(admin.id) };
}

async function json<T = any>(res: Awaited<ReturnType<APIRequestContext["get"]>>): Promise<T> {
  expect(res.ok(), await res.text()).toBeTruthy();
  return res.json();
}

test("paste counts into the stocktake, review the variance, post the adjustment", async ({ page }) => {
  await ensureCompany(page);
  const request = page.request;
  const run = Date.now();
  const warehouses = await json<{ id: number; name: string }[]>(await request.get("/api/warehouses", { headers }));
  const warehouse = warehouses[0] ?? (await json(await request.post("/api/warehouses", { headers, data: { code: "MAIN", name: "Main warehouse" } })));

  const sku = (n: number) => `STP-${n}-${run}`;
  const stock: [number, number][] = [[1, 10], [2, 5], [3, 4]]; // [n, on hand]
  const ids: Record<number, number> = {};
  for (const [n, onHand] of stock) {
    const created = await json(await request.post("/api/items", { headers, data: { sku: sku(n), name: `Count ${sku(n)}` } }));
    ids[n] = created.id;
    await json(await request.post("/api/setup/opening-stock", { headers, data: { lines: [{ itemId: created.id, warehouseId: warehouse.id, qty: onHand, unitCostCents: 1000 }] } }));
  }

  await page.goto("/stocktake");
  // With several warehouses the first step asks where; pick the one that holds the stock.
  const pickWarehouse = page.getByRole("button", { name: new RegExp(warehouse.name) });
  const paste = page.getByRole("button", { name: "Paste counts" });
  await pickWarehouse.or(paste).first().waitFor();
  if (await pickWarehouse.isVisible()) await pickWarehouse.click();

  await paste.click();
  const dialog = page.getByRole("dialog");
  // Counted: #1 = 12 (expected 10, +2), #2 = 3 (expected 5, -2), #3 = 4 (expected 4, 0), plus an unknown SKU.
  const unknown = `STP-NOPE-${run}`;
  await dialog.getByLabel("Paste rows from Excel").fill(`${sku(1)}\t12\n${sku(2)}\t3\n${sku(3)}\t4\n${unknown}\t1`);
  await dialog.getByRole("button", { name: "Preview" }).click();

  await expect(dialog.getByRole("columnheader", { name: "Expected" })).toBeVisible();
  await expect(dialog.getByRole("columnheader", { name: "Variance" })).toBeVisible();
  await expect(dialog.getByText(`Not found: ${unknown}`)).toBeVisible();
  const row = (n: number) => dialog.getByRole("row", { name: new RegExp(sku(n)) });
  await expect(row(1)).toContainText("10");
  await expect(row(1)).toContainText("+2");
  await expect(row(2)).toContainText("5");
  await expect(row(2)).toContainText("-2");
  await expect(row(3)).toContainText("4");
  await expect(row(3).getByText("0", { exact: true })).toBeVisible();

  await dialog.getByRole("button", { name: "Use these counts" }).click();
  await expect(dialog).toBeHidden();

  // Counted values are set (items not counted yet were added as lines).
  await expect(page.getByLabel(`Counted Count ${sku(1)}`)).toHaveValue("12");
  await expect(page.getByLabel(`Counted Count ${sku(2)}`)).toHaveValue("3");
  await expect(page.getByLabel(`Counted Count ${sku(3)}`)).toHaveValue("4");

  // Posting is the existing flow: Review shows only differences, Finish count posts them.
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: "Finish count" }).click();
  await expect(page.getByText("Stock count posted")).toBeVisible();
  const doc = (await page.getByText(/ADJ-\d{5}/).first().innerText()).match(/ADJ-\d{5}/)![0];

  const adjustment = await json(await request.get(`/api/other-transactions/${doc}`, { headers }));
  expect(adjustment.lines).toHaveLength(2); // the zero-variance item is not posted
  const onHand = async (n: number) => {
    const detail = await json(await request.get(`/api/items/${ids[n]}`, { headers }));
    return detail.balances.find((b: { warehouseId: number }) => b.warehouseId === warehouse.id).onHand;
  };
  expect(await onHand(1)).toBe(12);
  expect(await onHand(2)).toBe(3);
  expect(await onHand(3)).toBe(4);
});
