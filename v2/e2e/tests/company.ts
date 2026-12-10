import type { BrowserContext } from "@playwright/test";

/**
 * A brand-new, empty test company (its own Postgres schema, setup wizard not yet run), so a spec that
 * walks the first-run setup does not depend on which spec ran before it or on how many times it has run.
 * The client reads `pi.company` from localStorage and sends it as `x-company`.
 */
export async function createCompany(context: BrowserContext, baseURL: string, name: string): Promise<string> {
  const response = await context.request.post(`${baseURL}/api/companies`, { data: { name } });
  if (!response.ok()) throw new Error(`could not create test company: ${response.status()} ${await response.text()}`);
  return ((await response.json()) as { id: string }).id;
}

/** Point every page of this context (and its `context.request` calls) at the company. */
export async function useCompany(context: BrowserContext, id: string) {
  await context.addInitScript((company) => localStorage.setItem("pi.company", company), id);
  await context.setExtraHTTPHeaders({ "x-company": id });
}

/**
 * Receive is bill-first: a purchase order is offered at the dock only once its vendor bill is posted
 * (docs/help/receive.md). Raise a PO for the sample vendor and draft its bill through the API, as the
 * signed-in admin; `post` also posts the bill so the clerk can receive against it straight away.
 */
export async function raisePo(
  context: BrowserContext,
  baseURL: string,
  opts: { sku: string; qty: number; unitCostCents: number; post: boolean; invoice?: string },
): Promise<{ poId: number; billId: number }> {
  const r = context.request;
  const call = async (path: string, init: { method?: "post" | "patch" | "get"; data?: unknown; headers?: Record<string, string> } = {}) => {
    const res = await r[init.method ?? "post"](`${baseURL}/api${path}`, { data: init.data, headers: init.headers });
    if (!res.ok()) throw new Error(`${path}: ${res.status()} ${await res.text()}`);
    return res.json();
  };
  const profiles = (await call("/profiles", { method: "get" })) as { id: number; name: string; job: string }[];
  const admin = profiles.find((p) => p.job === "ADMIN")!;
  const headers = { "x-profile": String(admin.id) };
  const vendor = ((await call("/vendors", { method: "get" })) as { id: number; name: string }[]).find((v) => v.name === "Sample Supplier Co.")!;
  const item = ((await call("/items", { method: "get" })) as { id: number; sku: string }[]).find((i) => i.sku === opts.sku)!;
  const warehouse = ((await call("/warehouses", { method: "get" })) as { id: number }[])[0]!;
  const po = await call("/purchase-orders", { headers, data: { vendorId: vendor.id, warehouseId: warehouse.id, lines: [{ itemId: item.id, qtyOrdered: opts.qty, unitCostCents: opts.unitCostCents }] } });
  const draft = await call("/bills", { headers, data: { poId: po.id } });
  if (opts.post) {
    const edited = await call(`/bills/${draft.id}`, { method: "patch", headers, data: { version: draft.version, vendorInvoiceNumber: opts.invoice ?? `INV-${po.id}` } });
    await call(`/bills/${draft.id}/post`, { headers, data: { version: edited.version } });
  }
  return { poId: po.id, billId: draft.id };
}
