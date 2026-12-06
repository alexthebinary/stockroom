import { expect, type APIRequestContext, type Page, test } from "@playwright/test";

/**
 * Spreadsheet round trip (plan: spreadsheet-integration-plan-2026-12-02, Step 3 + bulk tools).
 * Written before the UI exists: the labels below are the contract for CatalogImport.tsx / BulkEdit.tsx.
 *
 *  - Views menu: "Download catalog (CSV)", "Upload catalog changes", "Paste from Excel" (menuitems)
 *  - Preview dialog: chips "N to change" / "N to add", button /Apply \d+ changes?/
 *  - Stock selection bar: button "Bulk edit" -> dialog "Bulk edit" (see bulkEdit()).
 */

const PREFIX = "RT"; // every SKU/name seeded here starts with it, so the spec never touches other specs' data

type Api = { id: number; sku: string; name: string; priceCents: number | null };
let headers: Record<string, string> = {};

async function ensureCompany(page: Page) {
  await page.goto("/");
  const start = page.getByRole("button", { name: "Get started" });
  const home = page.getByText("The books are sound");
  const who = page.getByRole("button", { name: "Ada Admin, Admin" });
  await start.or(home).or(who).first().waitFor();
  if (await start.isVisible()) {
    await page.getByRole("button", { name: "Get started" }).click();
    await page.getByLabel("Company name").fill("Catalog Test Co");
    await page.getByLabel("State").fill("PA");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Your name").fill("Ada Admin");
    await page.getByLabel("Email").fill("ada@example.com");
    await expect(page.getByRole("radio", { name: "Admin" })).toHaveAttribute("aria-checked", "true");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Skip for now" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Open Profit.Doctor" }).click();
    await expect(page.getByText("The books are sound")).toBeVisible();
  } else if (await who.isVisible()) {
    // Later tests get a fresh browser context: pick the admin on the "Who's working?" screen.
    await who.click();
    await expect(home).toBeVisible();
  }
  const profiles = await (await page.request.get("/api/profiles")).json();
  const admin = profiles.find((p: { job: string }) => p.job === "ADMIN") ?? profiles[0];
  headers = { "x-profile": String(admin.id) };
}

/** Create an item through the API, then set its price (price is an update-only field on PUT). */
async function seed(request: APIRequestContext, sku: string, name: string, priceCents: number): Promise<number> {
  const created = await request.post("/api/items", { headers, data: { sku, name, brand: "RTBrand" } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const { id } = await created.json();
  const put = await request.put(`/api/items/${id}`, { headers, data: { priceCents } });
  expect(put.ok(), await put.text()).toBeTruthy();
  return id;
}

async function byId(request: APIRequestContext, id: number): Promise<Api> {
  const res = await request.get(`/api/items/${id}`, { headers });
  expect(res.ok(), await res.text()).toBeTruthy();
  return res.json();
}

async function bySku(request: APIRequestContext, sku: string): Promise<Api | undefined> {
  const list: Api[] = await (await request.get(`/api/items?search=${encodeURIComponent(sku)}`, { headers })).json();
  return list.find((i) => i.sku.toLowerCase() === sku.toLowerCase());
}

/** Tiny RFC-4180 parser/serializer, local on purpose (the domain helpers do not exist yet). */
function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      rows.push(row); row = [];
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x !== ""));
}
const toCsv = (rows: string[][]) =>
  rows.map((r) => r.map((c) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\r\n") + "\r\n";

async function openViews(page: Page) {
  await page.getByRole("button", { name: "Views" }).click();
}

/** The diff preview is a dialog showing the status chips and the Apply button. */
const preview = (page: Page) => page.getByRole("dialog").filter({ has: page.getByRole("button", { name: /Apply \d+ changes?/ }) });

test.describe("catalog spreadsheet round trip", () => {
  test.beforeEach(async ({ page }) => {
    await ensureCompany(page);
  });

  test("download catalog, edit 3 prices and add a row, upload, preview, apply", async ({ page }) => {
    const ids = [
      await seed(page.request, `${PREFIX}-DL-1`, "RT Download One", 1000),
      await seed(page.request, `${PREFIX}-DL-2`, "RT Download Two", 2000),
      await seed(page.request, `${PREFIX}-DL-3`, "RT Download Three", 3000),
    ];
    await page.goto("/items");

    await openViews(page);
    const downloading = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Download catalog (CSV)" }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/^catalog-.*\.csv$/);
    const path = await download.path();
    const text = (await import("node:fs")).readFileSync(path, "utf8");

    const rows = parseCsv(text);
    const head = rows[0].map((h) => h.trim().toLowerCase());
    const col = (name: string) => {
      const i = head.indexOf(name);
      expect(i, `catalog column ${name}`).toBeGreaterThanOrEqual(0);
      return i;
    };
    const newPrices: Record<string, string> = { [`${PREFIX}-DL-1`]: "12.50", [`${PREFIX}-DL-2`]: "22.00", [`${PREFIX}-DL-3`]: "33.25" };
    let edited = 0;
    for (const r of rows.slice(1)) {
      const next = newPrices[r[col("sku")]];
      if (next) { r[col("price")] = next; edited++; }
    }
    expect(edited).toBe(3);
    const added = head.map(() => "");
    added[col("sku")] = `${PREFIX}-DL-NEW`;
    added[col("name")] = "RT Added From Sheet";
    added[col("price")] = "9.99";
    rows.push(added);

    await openViews(page);
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("menuitem", { name: "Upload catalog changes" }).click();
    await (await chooser).setFiles({ name: "catalog-edited.csv", mimeType: "text/csv", buffer: Buffer.from(toCsv(rows)) });

    const dialog = preview(page);
    await expect(dialog.getByText("3 to change")).toBeVisible();
    await expect(dialog.getByText("1 to add")).toBeVisible();
    await dialog.getByRole("button", { name: /Apply \d+ changes?/ }).click();
    await expect(dialog).toBeHidden();

    expect((await byId(page.request, ids[0])).priceCents).toBe(1250);
    expect((await byId(page.request, ids[1])).priceCents).toBe(2200);
    expect((await byId(page.request, ids[2])).priceCents).toBe(3325);
    const created = await bySku(page.request, `${PREFIX}-DL-NEW`);
    expect(created, "added row exists").toBeTruthy();
    expect(created!.name).toBe("RT Added From Sheet");
    expect((await byId(page.request, created!.id)).priceCents).toBe(999);
  });

  test("bulk edit two selected items: adjust price +10%, round to .99", async ({ page }) => {
    // Chosen so every rounding direction agrees: 9.99 * 1.10 = 10.989 -> 10.99, 90.90 * 1.10 = 99.99.
    const a = await seed(page.request, `${PREFIX}-BK-A`, "RT Bulk Alpha", 999);
    const b = await seed(page.request, `${PREFIX}-BK-B`, "RT Bulk Beta", 9090);
    await page.goto("/items");
    await page.getByRole("searchbox", { name: "Search stock" }).or(page.getByRole("textbox", { name: "Search stock" })).first().fill(`${PREFIX}-BK`);
    await page.getByRole("row").filter({ hasText: "RT Bulk Alpha" }).getByRole("checkbox").check();
    await page.getByRole("row").filter({ hasText: "RT Bulk Beta" }).getByRole("checkbox").check();

    await page.getByRole("button", { name: "Bulk edit" }).click();
    const modal = page.getByRole("dialog", { name: "Bulk edit" });
    await modal.getByRole("combobox", { name: "Transform" }).click();
    await page.getByRole("option", { name: "Adjust price" }).click();
    await modal.getByRole("textbox", { name: "Percent" }).fill("10");
    await modal.getByRole("button", { name: "Add step" }).click();
    await modal.getByRole("combobox", { name: "Transform 2" }).click();
    await page.getByRole("option", { name: "Round price" }).click();
    await modal.getByRole("combobox", { name: "Round to" }).click();
    await page.getByRole("option", { name: ".99" }).click();
    await modal.getByRole("button", { name: "Preview changes" }).click();

    const dialog = preview(page);
    await expect(dialog.getByText("2 to change")).toBeVisible();
    await dialog.getByRole("button", { name: /Apply \d+ changes?/ }).click();
    await expect(dialog).toBeHidden();

    expect((await byId(page.request, a)).priceCents).toBe(1099);
    expect((await byId(page.request, b)).priceCents).toBe(9999);
  });

  test("paste from Excel updates a price by SKU in different case", async ({ page }) => {
    const id = await seed(page.request, `${PREFIX}-PS-1`, "RT Paste One", 500);
    await page.goto("/items");
    await openViews(page);
    await page.getByRole("menuitem", { name: "Paste from Excel" }).click();
    const paste = page.getByRole("dialog", { name: "Paste from Excel" });
    await paste.getByRole("textbox", { name: /Paste/ }).fill(`sku\tprice\n${PREFIX.toLowerCase()}-ps-1\t7.25`);
    await paste.getByRole("button", { name: "Preview changes" }).click();

    const dialog = preview(page);
    await expect(dialog.getByText("1 to change")).toBeVisible();
    await dialog.getByRole("button", { name: /Apply \d+ changes?/ }).click();
    await expect(dialog).toBeHidden();

    expect((await byId(page.request, id)).priceCents).toBe(725);
  });
});
