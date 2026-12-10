import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { createCompany, raisePo, useCompany } from "./company";

/** Anything the Content-Security-Policy blocks shows up as a console error; collect them all. */
const blocked: string[] = [];
const watch = (page: Page) =>
  page.on("console", (message) => {
    if (message.type() === "error" && /Content Security Policy|Refused to/i.test(message.text())) blocked.push(message.text());
  });

const shot = (page: Page, name: string) => page.screenshot({ path: resolve(import.meta.dirname, "../screenshots", `${name}.png`) });

/**
 * A brand-new company's first day, through the real UI:
 * setup wizard with sample data → the clerk scans a delivery on a phone with
 * the camera → accounting posts the draft bill with $100 freight → the
 * widgets land at $550 each (GAAP guide §I.4) → the bill is paid → the books
 * check passes.
 */
test("fresh install to a paid bill, with the books proved sound", async ({ browser, baseURL }) => {
  const desk = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  // A fresh company, so the first-run setup is the real first run however often this spec has run.
  const company = await createCompany(desk, baseURL!, "First Day Co");
  await useCompany(desk, company);
  const page = await desk.newPage();
  watch(page);

  // ── First-run setup ──
  // The stage beside each question repeats names on purpose, so assertions look in <main>.
  const main = page.getByRole("main");
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Your stock and your books, in sync." })).toBeVisible();
  await shot(page, "01-setup-welcome");
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByLabel("Company name").fill("Newtown Robotics");
  await page.getByLabel("State").fill("PA");
  await page.getByRole("button", { name: "Continue" }).click();

  // The person doing setup is the first on the team, and becomes "you" on this device.
  await page.getByLabel("Your name").fill("Ada Admin");
  await page.getByLabel("Email").fill("ada@example.com");
  await expect(page.getByRole("radio", { name: "Admin" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Cal Clerk");
  await page.getByRole("button", { name: "Add Cal Clerk" }).click();
  await expect(main.getByText("Cal Clerk")).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Ann Accountant");
  await page.getByRole("radio", { name: "Accounting" }).click();
  await page.getByRole("button", { name: "Add Ann Accountant" }).click();
  await expect(main.getByText("Ann Accountant")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  // Sample data is the recommended start, and with it the data screens are skipped.
  await expect(page.getByRole("radio", { name: "Try it with sample data" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "You're all set, Ada." })).toBeVisible();
  await shot(page, "02-setup-ready");
  await page.getByRole("button", { name: "Open Profit.Doctor" }).click();
  await expect(page.getByText("The books are sound")).toBeVisible();
  await shot(page, "03-admin-home");

  // Receive is bill-first: the order and its draft bill exist before anything reaches the dock.
  await raisePo(desk, baseURL!, { sku: "SAMPLE-WIDGET", qty: 2, unitCostCents: 50000, post: false });

  // ── Accounting, at a desk: post the bill before the goods are received ──
  await page.getByRole("button", { name: "Profile menu" }).click();
  await page.getByRole("menuitem", { name: "Switch person" }).click();
  await page.getByRole("button", { name: "Ann Accountant, Accounting" }).click();
  await expect(page.getByText("Bills to review")).toBeVisible();
  await shot(page, "07-accounting-home");
  // The inbox link opens the review list; the draft bill is the row for the sample supplier.
  await page.getByRole("link", { name: /^Bills to review/ }).click();
  await page.getByRole("row").filter({ hasText: "Sample Supplier Co." }).getByRole("link").first().click();
  await page.getByLabel("Vendor's invoice number").fill("PS-1001");
  await page.getByLabel("Shipping charged by the vendor $").fill("100.00");
  await expect(page.getByText("$1,000.00 + $100.00 freight = $1,100.00")).toBeVisible();
  await expect(page.getByText("$550.00", { exact: true })).toBeVisible();
  await shot(page, "08-bill-review");
  // Money moves on a deliberate press-and-hold, not a tap.
  const postButton = page.getByRole("button", { name: "Hold to post bill" });
  await postButton.click({ trial: true });
  await postButton.hover();
  await page.mouse.down();
  await page.waitForTimeout(250);
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Record payment" }), "a short press must not post").toHaveCount(0);
  await postButton.hover();
  await page.mouse.down();
  await page.waitForTimeout(1200);
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Record payment" })).toBeVisible();

  // ── The clerk, on a phone at the dock ──
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await useCompany(phone, company);
  const clerk = await phone.newPage();
  watch(clerk);
  await clerk.goto("/");
  await clerk.getByRole("button", { name: "Cal Clerk, Warehouse" }).click();
  await shot(clerk, "04-clerk-home");
  await clerk.getByRole("link", { name: "Receive a delivery" }).click();
  // Sample setup creates one warehouse, so Receive selects it automatically. The posted bill's order is offered.
  await clerk.getByRole("button", { name: /PO-.*2 × Sample Widget/ }).click();
  await clerk.getByRole("button", { name: "Open scanner" }).click();
  // The camera is a video of the widget's UPC-A: wait for the decoder to read it.
  await expect(clerk.getByText("1 counted")).toBeVisible({ timeout: 30_000 });
  await shot(clerk, "05-clerk-scanning");
  await clerk.getByRole("button", { name: "Done scanning" }).click();
  // A second identical box: the +1 button, as a clerk would for a stack of the same thing.
  // The "Expected on PO" list names the widget too; the count lives in the "Scanned items" list.
  const counts = clerk.getByRole("list", { name: "Scanned items" }).getByRole("listitem").filter({ hasText: "SAMPLE-WIDGET" });
  await expect(counts.getByText("Sample Widget", { exact: true })).toBeVisible();
  const scanned = Number(await counts.getByText(/^\d+$/).first().textContent());
  if (scanned < 2) await clerk.getByRole("button", { name: "One more Sample Widget" }).click();
  if (scanned > 2) for (let i = scanned; i > 2; i--) await clerk.getByRole("button", { name: "One fewer Sample Widget" }).click();
  await expect(counts.getByText("2", { exact: true })).toBeVisible();
  await clerk.getByRole("button", { name: "Check & finish" }).click();
  await clerk.getByRole("button", { name: "Finish delivery" }).click();
  await expect(clerk.getByText("2 units are in stock now.")).toBeVisible();
  await expect(clerk.getByRole("status").filter({ hasText: "Delivery received" })).toBeVisible();
  await expect(clerk.getByText("WH-IN-00001")).toBeVisible();
  await shot(clerk, "06-clerk-done");


  // Receiving moves the held units onto the shelf at the posted cost.
  const valuation = await (await page.request.get("/api/reports/valuation")).json();
  expect(valuation.rows.find((r: { sku: string }) => r.sku === "SAMPLE-WIDGET")).toMatchObject({ onHand: 2, held: 0, valueCents: 110000, averageCents: 55000, varianceCents: 0 });

  await page.reload();
  await page.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByLabel("Amount $")).toHaveValue("1100.00");
  await page.getByRole("dialog").getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText("Paid", { exact: true }).first()).toBeVisible();
  await shot(page, "09-bill-paid");

  const books = await (await page.request.get("/api/books/check")).json();
  expect(books.problems).toEqual([]);
  const tb = await (await page.request.get("/api/reports/trial-balance")).json();
  const row = (code: string) => tb.rows.find((r: { code: string }) => r.code === code);
  expect(row("1200").debitCents, "Inventory Asset").toBe(110000);
  expect(row("1000").creditCents, "Bank paid out").toBe(110000);
  expect(row("2000").creditCents + row("2000").debitCents, "nothing owed").toBe(0);

  await page.goto("/reports");
  await expect(page.getByText("Debits equal credits")).toBeVisible();
  await shot(page, "10-books-check");
  // The general journal: each transaction with its debits and credits.
  await page.getByRole("tab", { name: "Journal entries" }).click();
  const journal = page.getByRole("table");
  await expect(journal.getByText("Vendor bill – inventory")).toBeVisible();
  await expect(journal.getByText("Vendor payment", { exact: true })).toBeVisible();
  await expect(page.getByText("2 entries shown")).toBeVisible();
  await shot(page, "10a-journal");
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByRole("combobox", { name: "Transaction type" }).click();
  await page.getByRole("option", { name: "Vendor payment" }).click();
  await expect(page.getByText("1 entry shown")).toBeVisible();
  await expect(page.getByRole("row", { name: /Total shown \$1,100\.00 \$1,100\.00/ })).toBeVisible();

  // ── A beta tester pins a note on the page, with a screenshot ──
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  await page.getByRole("menuitem", { name: "Mark something on this page" }).click();
  // The page's own h1 is visually hidden now, so pin the visible "Reports" tab: the note is labelled by what is under the pin.
  const reportsTab = (await page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Reports" }).boundingBox())!;
  await page.mouse.click(reportsTab.x + reportsTab.width / 2, reportsTab.y + reportsTab.height / 2);
  await expect(page.getByRole("dialog", { name: "Leave a note" }).getByText("On “Reports”")).toBeVisible();
  await page.getByRole("radio", { name: "Idea" }).click();
  await page.getByLabel("What happened, and what did you expect?").fill("Show the trial balance as a chart too");
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  await page.locator('input[type="file"]').setInputFiles({ name: "shot.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await expect(page.getByAltText("Screenshot to send")).toBeVisible();
  await shot(page, "10b-feedback-note");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Thanks, your note was sent")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Note 1: Show the trial balance/ })).toBeVisible();
  const markdown = await (await page.request.get("/api/feedback/export.md")).text();
  expect(markdown).toContain("Show the trial balance as a chart too");
  expect(markdown).toContain("`/reports`");
  await page.goto("/feedback");
  await expect(page.getByRole("tab", { name: "Needs attention (1)", selected: true })).toBeVisible();
  await expect(page.getByText("Show the trial balance as a chart too")).toBeVisible();
  await expect(page.getByAltText(/^Screenshot for note \d+$/)).toBeVisible();
  await shot(page, "10c-feedback-list");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText(/Every open note has a confirmed spec/)).toBeVisible();
  // The device that sent it is told, once, that it's fixed.
  await page.goto("/");
  const fixedBanner = page.getByRole("status").filter({ hasText: "Updated: 1 of your notes is fixed" });
  await expect(fixedBanner).toBeVisible();
  await fixedBanner.getByRole("button", { name: "Got it" }).click();
  await expect(page.getByText("Updated: 1 of your notes is fixed")).toHaveCount(0);

  // ── A carrier's freight bill, started from the Bills desk: the order is picked on the form ──
  await page.goto("/bills");
  await page.getByRole("link", { name: "Freight bill" }).click();
  await page.getByRole("combobox", { name: "Carrier" }).click();
  await page.getByRole("option", { name: "Sample Freight Lines" }).click();
  await page.getByLabel("Amount $").fill("75.00");
  const continueFreight = page.getByRole("button", { name: "Continue" });
  await continueFreight.click();
  await expect(page.getByText("Choose the orders this freight brought in.")).toBeVisible();
  await expect(page).toHaveURL(/\/bills\/freight\/new$/);
  await page.getByRole("combobox", { name: "Orders this freight brought in", exact: true }).fill("PO-");
  await page.getByRole("option", { name: /^PO-/ }).first().click();
  await page.keyboard.press("Escape");
  await continueFreight.click();
  await expect(page).toHaveURL(/\/bills\/\d+$/);
  await expect(page.getByText("Orders this freight brought in")).toBeVisible();

  // The same screens in dark mode, for the design inspection round.
  await phone.close();
  const night = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: "dark" });
  await useCompany(night, company);
  const dark = await night.newPage();
  watch(dark);
  await dark.goto("/");
  await dark.getByRole("button", { name: "Cal Clerk, Warehouse" }).click();
  await shot(dark, "11-clerk-home-dark");
  await dark.goto("/bills");
  await shot(dark, "12-bills-dark");

  expect(blocked, "nothing blocked by the Content-Security-Policy").toEqual([]);
});
