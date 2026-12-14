import { expect, type APIRequestContext, type Page, test } from "@playwright/test";

/**
 * Customer refund document page (Q22, feedback #72). Data is built through the API; the page and its
 * links are checked in the browser.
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
    await page.getByLabel("Company name").fill("Refund Test Co");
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
const post = (r: APIRequestContext, url: string, data: unknown = {}) => r.post(url, { headers, data }).then((x) => json(x));

async function warehouseId(r: APIRequestContext): Promise<number> {
  const list = await json<{ id: number }[]>(await r.get("/api/warehouses", { headers }));
  if (list[0]) return list[0].id;
  return (await post(r, "/api/warehouses", { code: "MAIN", name: "Main warehouse" })).id;
}

test("a customer refund has its own page with its invoice credit, journal entry and void", async ({ page }) => {
  await ensureCompany(page);
  const r = page.request;
  const run = Date.now();
  const wh = await warehouseId(r);
  const item = await post(r, "/api/items", { sku: `RF-${run}`, name: `Refund item ${run}` });
  const customer = await post(r, "/api/customers", { name: `Refund customer ${run}` });
  await post(r, "/api/adjustments", { itemId: item.id, warehouseId: wh, qty: 2, unitCostCents: 500, reason: "Initial stock" });
  const order = await post(r, "/api/sales-orders", {
    customerId: customer.id, warehouseId: wh, shippingCents: 0, taxRatePct: 0,
    lines: [{ itemId: item.id, qtyOrdered: 2, unitPriceCents: 1200 }],
  });
  const invoice = await post(r, `/api/sales-orders/${order.id}/invoice`);
  await post(r, `/api/customer-invoices/${invoice.id}/payments`, { amountCents: invoice.totalCents });
  const draft = await post(r, `/api/customer-invoices/${invoice.id}/returns`, {
    warehouseId: wh, reason: "Customer requested return", lines: [{ invoiceLineId: invoice.lines[0].id, qty: 1 }],
  });
  await post(r, `/api/sales-returns/${draft.id}/post`);
  const refund = await post(r, `/api/customer-invoices/${invoice.id}/refunds`, { amountCents: 1200, memo: "Cheque 12" });

  await page.goto(`/sales/refunds/${refund.id}`);
  await expect(page.getByRole("heading", { name: refund.number })).toBeVisible();
  await expect(page.getByText(`Customer: Refund customer ${run}`)).toBeVisible();
  await expect(page.getByText("Memo: Cheque 12")).toBeVisible();
  const table = page.getByRole("table", { name: "Invoices this refund was applied to" });
  await expect(table.getByRole("link", { name: invoice.number })).toBeVisible();
  await expect(page.getByRole("link", { name: /^JE-\d+$/ })).toBeVisible();
  await page.screenshot({ path: `test-results/refund-page.png`, fullPage: true });

  await page.getByRole("button", { name: `Void ${refund.number}` }).click();
  await expect(page.getByRole("button", { name: `Hold to void ${refund.number}` })).toBeVisible();

  // The invoice's refund row opens the refund page.
  await page.goto(`/sales/invoices/${invoice.id}`);
  await page.getByRole("link", { name: refund.number }).first().click();
  await expect(page).toHaveURL(new RegExp(`/sales/refunds/${refund.id}$`));
});
