import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

async function mockApp(page: Page, configured = true) {
  await page.addInitScript(() => {
    localStorage.setItem("pi.profile", JSON.stringify({ id: 1, name: "New User", job: "CLERK" }));
  });
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = path === "/api/setup" ? { required: false, company: { feedbackEnabled: false } }
      : path === "/api/companies" ? { enabled: false, current: "main", companies: [] }
      : path === "/api/help/status" ? { configured }
      : path === "/api/items/facets" ? { brands: [], categories: [] }
      : path === "/api/reports/valuation" ? { rows: [] }
      : [];
    await route.fulfill({ json });
  });
}

/**
 * Below 1100px the header has a help button. On wide screens the glass bar hides it
 * (cards.css `.shell-glass .help-trigger`) and Help lives in the profile menu instead.
 */
async function openHelp(page: Page) {
  if (page.viewportSize()!.width < 1100) await page.getByRole("button", { name: "Open help", exact: true }).click();
  else {
    // The panel only listens for pi:help once /api/help/status said configured; wait for the page, then use the menu.
    await page.getByRole("button", { name: "Profile menu" }).click();
    await page.getByRole("menuitem", { name: "Help", exact: true }).click();
  }
}

test("help is hidden without a model", async ({ page }) => {
  await mockApp(page, false);
  await page.goto("/items");
  await expect(page.getByRole("heading", { name: "Stock", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open help", exact: true })).toHaveCount(0);
});

for (const width of [390, 1280]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`help explains and navigates at ${width}px in ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await mockApp(page);
      const payloads: { route: string; messages: { role: string; content: string }[] }[] = [];
      await page.route("**/api/help/chat/stream", async (route) => {
        payloads.push(route.request().postDataJSON());
        const reply = "Open Receive. Choose the supplier, then Start scanning.";
        const result = { reply, unanswered: false, navigate: { to: "/receive", label: "Receive" } };
        await route.fulfill({ contentType: "application/x-ndjson", body: [
          { type: "status", text: "Reading the help pages…" },
          { type: "text", text: reply },
          { type: "done", result },
        ].map((line) => JSON.stringify(line)).join("\n") + "\n" });
      });
      await page.goto("/items");
      await openHelp(page);
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByText("On Stock", { exact: true })).toBeVisible();
      await dialog.getByRole("button", { name: "How do I receive a delivery?", exact: true }).click();
      await expect(dialog.getByText("Open Receive. Choose the supplier, then Start scanning.", { exact: true })).toBeVisible();
      expect(payloads[0]).toMatchObject({ route: "/items", messages: [{ role: "user", content: "How do I receive a delivery?" }] });
      const overflow = await dialog.evaluate((node) => node.scrollWidth > window.innerWidth);
      expect(overflow).toBe(false);
      await page.screenshot({ path: `screenshots/help-${width}-${colorScheme}.png` });
      await dialog.getByRole("link", { name: "Take me there · Receive", exact: true }).click();
      await expect(page).toHaveURL(/\/receive$/);
      await expect(dialog).not.toBeVisible();
      await openHelp(page);
      await expect(dialog.getByText("On Receive", { exact: true })).toBeVisible();
      await dialog.getByRole("textbox", { name: "Your help question" }).fill("What happens next?");
      await dialog.getByRole("button", { name: "Send question" }).click();
      await expect.poll(() => payloads.length).toBe(2);
      expect(payloads[1]?.route).toBe("/receive");
    });
  }
}

test("failed streaming requests preserve the question for retry", async ({ page }) => {
  await mockApp(page);
  await page.route("**/api/help/chat/stream", (route) => route.fulfill({ status: 429, json: { error: "Try again in a few minutes." } }));
  await page.goto("/items");
  await openHelp(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Your help question" }).fill("Where do I find bills?");
  await dialog.getByRole("button", { name: "Send question" }).click();
  // The banner carries the server's message plus a "Try again" action.
  await expect(dialog.getByRole("alert")).toContainText("Try again in a few minutes.");
  await expect(dialog.getByRole("alert").getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Your help question" })).toHaveValue("Where do I find bills?");
});

for (const { former, to, label, stats, api, json } of [
  { former: "/payables", to: "/bills?tab=unpaid", label: "Bills", stats: "We owe", api: "ap-aging", json: { vendors: [] } },
  { former: "/sales/receivables", to: "/sales/invoices?tab=unpaid", label: "Invoices", stats: "Net receivables", api: "ar-aging", json: { customers: [] } },
]) {
  test(`help opens the unpaid tab on ${label}`, async ({ page }) => {
    await mockApp(page);
    await page.route(`**/api/reports/${api}`, (route) => route.fulfill({ json }));
    await page.route("**/api/help/chat/stream", (route) => route.fulfill({
      contentType: "application/x-ndjson",
      body: JSON.stringify({ type: "done", result: { reply: "Choose the Unpaid tab.", unanswered: false, navigate: { to, label: `${label} · Unpaid` } } }) + "\n",
    }));
    await page.goto("/items");
    await openHelp(page);
    await page.getByRole("textbox", { name: "Your help question" }).fill("Where can I see overdue payments?");
    await page.getByRole("button", { name: "Send question" }).click();
    await page.getByRole("link", { name: `Take me there · ${label} · Unpaid` }).click();
    await expect(page).toHaveURL(to);
    await expect(page.getByRole("heading", { name: label, exact: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Unpaid 0", selected: true })).toBeVisible();
    await expect(page.getByText(stats, { exact: true })).toBeVisible();
    await page.goto(former);
    await expect(page.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
    await expect(page).toHaveURL(former);
  });
}
