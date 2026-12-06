import { expect, type APIRequestContext, type Page, test } from "@playwright/test";

/**
 * Paste from Excel on order forms and the draft bill (contracts C2 + C3, written before the UI exists).
 *  - New purchase order / new sales order: button "Paste lines" -> dialog with textarea "Paste rows from Excel",
 *    "Preview", "Not found: ...", apply button "Add lines".
 *  - Draft bill: button "Paste quantities", same dialog, "Not on this bill: ...", apply button "Update lines".
 * Test names are chosen so `-g bill`, `-g "purchase order"` and `-g "sales order"` each select exactly one.
 */

const PREFIX = "PL";
let headers: Record<string, string> = {};

async function ensureCompany(page: Page) {
  await page.goto("/");
  const start = page.getByRole("button", { name: "Get started" });
  const home = page.getByText("The books are sound");
  const who = page.getByRole("button", { name: "Ada Admin, Admin" });
  await start.or(home).or(who).first().waitFor();
  if (await start.isVisible()) {
    await start.click();
    await page.getByLabel("Company name").fill("Paste Test Co");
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

async function warehouseId(request: APIRequestContext): Promise<number> {
  const list = await json<{ id: number }[]>(await request.get("/api/warehouses", { headers }));
  if (list[0]) return list[0].id;
  return (await json(await request.post("/api/warehouses", { headers, data: { code: "MAIN", name: "Main warehouse" } }))).id;
}

async function vendor(request: APIRequestContext, name: string): Promise<number> {
  return (await json(await request.post("/api/vendors", { headers, data: { name } }))).id;
}

async function item(request: APIRequestContext, sku: string, fields: { priceCents?: number; lastCostCents?: number } = {}): Promise<number> {
  return (await json(await request.post("/api/items", { headers, data: { sku, name: `${PREFIX} ${sku}`, ...fields } }))).id;
}

const money = (dollars: string) => new RegExp(`^${dollars.replace(".", "\\.")}0?$`); // "12.5" or "12.50"

/** The paste dialog: paste text, preview, return the dialog. */
async function pasteAndPreview(page: Page, openName: string, text: string) {
  await page.getByRole("button", { name: openName }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Paste rows from Excel").fill(text);
  await dialog.getByRole("button", { name: "Preview" }).click();
  return dialog;
}

test.describe("paste lines", () => {
  test.beforeEach(async ({ page }) => {
    await ensureCompany(page);
  });

  test("paste lines into a new purchase order", async ({ page }) => {
    const run = Date.now();
    const vendorName = `PL Vendor ${run}`;
    await warehouseId(page.request);
    await vendor(page.request, vendorName);
    const a = `${PREFIX}-PO-A-${run}`;
    const b = `${PREFIX}-PO-B-${run}`;
    const unknown = `${PREFIX}-PO-NOPE-${run}`;
    await item(page.request, a, { lastCostCents: 1000 });
    await item(page.request, b, { lastCostCents: 777 });

    await page.goto("/orders/new");
    const dialog = await pasteAndPreview(page, "Paste lines", `${a}\t5\t12.50\n${b}\t3\n${unknown}\t2\t1.00`);
    await expect(dialog.getByText(`Not found: ${unknown}`)).toBeVisible();
    await dialog.getByRole("button", { name: "Add lines" }).click();
    await expect(dialog).toBeHidden();

    // The untouched empty first line is replaced: exactly two lines, qty and unit cost as pasted (blank cost = last cost).
    const lines = page.getByRole("group", { name: "Order lines" });
    await expect(lines.getByRole("combobox")).toHaveCount(2);
    await expect(lines.getByRole("combobox").nth(0)).toHaveValue(new RegExp(a));
    await expect(lines.getByRole("combobox").nth(1)).toHaveValue(new RegExp(b));
    await expect(lines.getByRole("spinbutton").nth(0)).toHaveValue("5");
    await expect(lines.getByRole("spinbutton").nth(1)).toHaveValue(money("12.5"));
    await expect(lines.getByRole("spinbutton").nth(2)).toHaveValue("3");
    await expect(lines.getByRole("spinbutton").nth(3)).toHaveValue(money("7.77"));

    await page.getByRole("combobox", { name: "Vendor" }).click();
    await page.getByRole("option", { name: vendorName }).click();
    await page.getByRole("button", { name: "Create order" }).click();
    await expect(page).toHaveURL(/\/orders\/\d+$/);

    const id = Number(page.url().split("/").pop());
    const po = await json(await page.request.get(`/api/purchase-orders/${id}`, { headers }));
    const got = po.lines.map((l: any) => [l.item.sku, l.qtyOrdered, l.unitCostCents]);
    expect(got).toEqual([[a, 5, 1250], [b, 3, 777]]);
  });

  test("paste lines into a new sales order", async ({ page }) => {
    const run = Date.now();
    const customerName = `PL Customer ${run}`;
    await warehouseId(page.request);
    await json(await page.request.post("/api/customers", { headers, data: { name: customerName } }));
    const a = `${PREFIX}-SO-A-${run}`;
    const b = `${PREFIX}-SO-B-${run}`;
    const unknown = `${PREFIX}-SO-NOPE-${run}`;
    await item(page.request, a, { priceCents: 2000 });
    await item(page.request, b, { priceCents: 4550 });

    await page.goto("/sales/orders/new");
    const dialog = await pasteAndPreview(page, "Paste lines", `${a}\t4\t19.99\n${b}\t2\n${unknown}\t1\t5`);
    await expect(dialog.getByText(`Not found: ${unknown}`)).toBeVisible();
    await dialog.getByRole("button", { name: "Add lines" }).click();
    await expect(dialog).toBeHidden();

    // Blank price = the item's price.
    const lines = page.getByRole("group", { name: "Order lines" });
    await expect(lines.getByRole("combobox")).toHaveCount(2);
    await expect(lines.getByRole("combobox").nth(0)).toHaveValue(new RegExp(a));
    await expect(lines.getByRole("combobox").nth(1)).toHaveValue(new RegExp(b));
    await expect(lines.getByRole("spinbutton").nth(0)).toHaveValue("4");
    await expect(lines.getByRole("spinbutton").nth(1)).toHaveValue(money("19.99"));
    await expect(lines.getByRole("spinbutton").nth(2)).toHaveValue("2");
    await expect(lines.getByRole("spinbutton").nth(3)).toHaveValue(money("45.5"));

    await page.getByRole("combobox", { name: "Customer" }).click();
    await page.getByRole("option", { name: customerName }).click();
    await page.getByRole("button", { name: "Create order" }).click();
    await expect(page).toHaveURL(/\/sales\/orders\/\d+$/);

    const id = Number(page.url().split("/").pop());
    const so = await json(await page.request.get(`/api/sales-orders/${id}`, { headers }));
    const got = so.lines.map((l: any) => [l.qtyOrdered, l.unitPriceCents]).sort();
    expect(got).toEqual([[2, 4550], [4, 1999]]);
  });

  test("paste quantities into a draft bill", async ({ page }) => {
    const run = Date.now();
    const wh = await warehouseId(page.request);
    const vendorId = await vendor(page.request, `PL Bill Vendor ${run}`);
    const a = `${PREFIX}-BL-A-${run}`;
    const b = `${PREFIX}-BL-B-${run}`;
    const stray = `${PREFIX}-BL-OFFBILL-${run}`; // a real item, but not on this bill
    const ia = await item(page.request, a);
    const ib = await item(page.request, b);
    await item(page.request, stray);
    const po = await json(await page.request.post("/api/purchase-orders", {
      headers,
      data: { vendorId, warehouseId: wh, lines: [{ itemId: ia, qtyOrdered: 10, unitCostCents: 500 }, { itemId: ib, qtyOrdered: 4, unitCostCents: 200 }] },
    }));
    const bill = await json(await page.request.post("/api/bills", { headers, data: { poId: po.id } }));

    await page.goto(`/bills/${bill.id}`);
    await expect(page.getByLabel("Qty billed")).toHaveCount(2);
    const dialog = await pasteAndPreview(page, "Paste quantities", `${a}\t7\t5.50\n${b}\t3\n${stray}\t1\t1.00`);
    await expect(dialog.getByText(`Not on this bill: ${stray}`)).toBeVisible();
    await dialog.getByRole("button", { name: "Update lines" }).click();
    await expect(dialog).toBeHidden();

    // Quantities and cost updated; the blank cost keeps the line's cost; the stray SKU is not added.
    await expect(page.getByLabel("Qty billed")).toHaveCount(2);
    await expect(page.getByLabel("Qty billed").nth(0)).toHaveValue("7");
    await expect(page.getByLabel("Unit cost $").nth(0)).toHaveValue(money("5.5"));
    await expect(page.getByLabel("Qty billed").nth(1)).toHaveValue("3");
    await expect(page.getByLabel("Unit cost $").nth(1)).toHaveValue(money("2"));

    // Nothing is saved until the user saves the bill.
    const before = await json(await page.request.get(`/api/bills/${bill.id}`, { headers }));
    expect(before.lines.map((l: any) => [l.qty, l.unitCostCents])).toEqual([[10, 500], [4, 200]]);
    await page.getByRole("button", { name: "Save for later" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
    const after = await json(await page.request.get(`/api/bills/${bill.id}`, { headers }));
    expect(after.lines.map((l: any) => [l.qty, l.unitCostCents])).toEqual([[7, 550], [3, 200]]);
  });
});
