import { expect, type APIRequestContext, type Page, test } from "@playwright/test";

/**
 * Returns wait for the warehouse (#68, contract C3-C5, C8).
 * Data is built through the API; only the waiting / receive / ship-back steps are driven through the UI.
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
    await page.getByLabel("Company name").fill("Returns Test Co");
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

async function booksSound(r: APIRequestContext) {
  const report = await json(await r.get("/api/books/check", { headers }));
  expect(report.problems, "books should be sound").toEqual([]);
}

test.describe("returns wait for the warehouse", () => {
  test.beforeEach(async ({ page }) => {
    await ensureCompany(page);
  });

  test("customer return waits, then the Receive screen lands it", async ({ page }) => {
    const r = page.request;
    const run = Date.now();
    const name = `RetCust ${run}`;
    const wh = await warehouseId(r);
    const item = await post(r, "/api/items", { sku: `RC-${run}`, name });
    const customer = await post(r, "/api/customers", { name: `Returns customer ${run}` });
    await post(r, "/api/adjustments", { itemId: item.id, warehouseId: wh, qty: 4, unitCostCents: 500, reason: "Initial stock" });
    const order = await post(r, "/api/sales-orders", {
      customerId: customer.id, warehouseId: wh, shippingCents: 0, taxRatePct: 0,
      lines: [{ itemId: item.id, qtyOrdered: 4, unitPriceCents: 1200 }],
    });
    const invoice = await post(r, `/api/sales-orders/${order.id}/invoice`);
    await post(r, `/api/sales-orders/${order.id}/ship`);
    const saved = await post(r, `/api/customer-invoices/${invoice.id}/returns`, {
      warehouseId: wh, reason: "Customer requested return",
      lines: [{ invoiceLineId: invoice.lines[0].id, qty: 3 }],
    });
    const posted = await post(r, `/api/sales-returns/${saved.id}/post`);
    await booksSound(r);

    // Detail shows it waiting.
    await page.goto(`/sales/returns/${posted.id}`);
    await expect(page.getByText("Waiting for warehouse receipt")).toBeVisible();
    await expect(page.getByText("Waiting to be received: 3").first()).toBeVisible();

    // Receive screen: section lists it; receive 2 of 3.
    await page.goto("/receive");
    const section = page.getByRole("region", { name: "Customer returns waiting" }).first();
    await expect(section).toBeVisible();
    await expect(section.getByText(posted.number)).toBeVisible();
    await section.getByLabel(`Quantity for ${name}`).fill("2");
    await section.getByRole("button", { name: "Receive return" }).click();
    await expect(page.getByText(/Received WH-IN-\d+/).first()).toBeVisible();
    await expect(section.getByText("1 waiting")).toBeVisible();
    await booksSound(r);

    // Receive the last one.
    await section.getByRole("button", { name: "Receive return" }).click();
    await expect(page.getByText(/Received WH-IN-\d+/).first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Customer returns waiting" })).toHaveCount(0);
    await booksSound(r);

    await page.goto(`/sales/returns/${posted.id}`);
    await expect(page.getByText("Waiting for warehouse receipt")).toHaveCount(0);
    await expect(page.getByText(/Waiting to be received/)).toHaveCount(0);
  });

  test("vendor return waits on warehouse issues, then Ship back sends it", async ({ page }) => {
    const r = page.request;
    const run = Date.now();
    const name = `RetVend ${run}`;
    const wh = await warehouseId(r);
    const vendor = await post(r, "/api/vendors", { name: `Returns vendor ${run}` });
    const item = await post(r, "/api/items", { sku: `RV-${run}`, name });
    const po = await post(r, "/api/purchase-orders", { vendorId: vendor.id, warehouseId: wh, lines: [{ itemId: item.id, qtyOrdered: 2, unitCostCents: 50000 }] });
    const draft = await post(r, "/api/bills", { poId: po.id });
    const edited = await json(await r.patch(`/api/bills/${draft.id}`, { headers, data: { version: draft.version, vendorInvoiceNumber: `INV-${run}` } }));
    await post(r, `/api/bills/${draft.id}/post`, { version: edited.version });
    await post(r, `/api/purchase-orders/${po.id}/receive`, { warehouseId: wh, items: [{ itemId: item.id, qty: 2 }] });
    const bill = await json(await r.get(`/api/bills/${draft.id}`, { headers }));
    const credit = await post(r, `/api/bills/${bill.id}/credits`, { kind: "RETURN", lines: [{ billLineId: bill.lines[0].id, qty: 2 }] });
    await booksSound(r);

    await page.goto("/items?tab=shipments");
    const section = page.getByRole("region", { name: "Vendor returns waiting" }).first();
    await expect(section).toBeVisible();
    await expect(section.getByText(credit.number)).toBeVisible();
    await section.getByRole("button", { name: "Ship back" }).click();
    await expect(page.getByText(/Shipped WH-OUT-\d+/).first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Vendor returns waiting" })).toHaveCount(0);
    await booksSound(r);
  });
});
