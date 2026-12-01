// @vitest-environment jsdom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Shell } from "../src/components/Shell";
import { PageHeader } from "../src/components/ui";
import { activePage, activePrimary, primaryNav, shellMode } from "../src/components/nav/model";
import { ProfileProvider } from "../src/lib/profile";

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: queryMatches(query, window.innerWidth),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo) => {
    const url = String(input);
    if (url.includes("/bills")) return Response.json([{ status: "DRAFT" }, { status: "DRAFT" }, { status: "POSTED" }]);
    if (url.includes("/help/status")) return Response.json({ configured: false });
    return Response.json([]);
  }));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function queryMatches(query: string, width: number) {
  const min = /min-width:\s*(\d+)px/.exec(query);
  const max = /max-width:\s*(\d+)px/.exec(query);
  if (min && width < Number(min[1])) return false;
  if (max && width > Number(max[1])) return false;
  return true;
}

function setWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
}

function mount(ui: ReactNode, width: number, path = "/bills") {
  setWidth(width);
  localStorage.setItem("pi.profile", JSON.stringify({ id: 1, name: "Ada Morgan", job: "ADMIN" }));
  return render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[path]}>
          <ProfileProvider>{ui}</ProfileProvider>
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
}

test("shell mode follows the phone, rail and top breakpoints", () => {
  expect(shellMode(390)).toBe("phone");
  expect(shellMode(640)).toBe("phone");
  expect(shellMode(641)).toBe("rail");
  expect(shellMode(900)).toBe("rail");
  expect(shellMode(1099)).toBe("rail");
  expect(shellMode(1100)).toBe("top");
});

test("admin sections and the active page follow the path", () => {
  for (const job of ["ADMIN", "ACCOUNTING"] as const) {
    expect(primaryNav(job).map((section) => section.label)).toEqual(["Home", "Sales", "Purchases", "Warehouse", "Reports", "Settings", "About"]);
    expect(activePrimary("/settings/team", job)).toBe("settings");
    expect(activePrimary("/guide", job)).toBe("guide");
  }
  expect(primaryNav("CLERK").map((section) => section.label)).toEqual(["Home", "Receive", "Stock count", "Stock", "Sales orders", "Purchase orders"]);
  expect(primaryNav("CLERK").every((section) => section.pages.length === 0)).toBe(true);
  expect(activePrimary("/bills/8", "ADMIN")).toBe("purchases");
  expect(activePrimary("/reports", "ADMIN")).toBe("reports");
  expect(activePrimary("/", "ADMIN")).toBe("home");
  expect(activePrimary("/labels", "ADMIN")).toBe("warehouse");
  expect(activePage("/bills/8", primaryNav("ADMIN").find((section) => section.id === "purchases")!.pages)).toBe("/bills");
  expect(activePage("/receipts/4", primaryNav("ADMIN").find((section) => section.id === "warehouse")!.pages)).toBe("/items");
});

test("wide admin shell: glass bar holds Reports, Settings and About; every page is a folder tab", async () => {
  mount(
    <Shell pagePath="/bills">
      <PageHeader title="Bills" action={<button type="button">Freight bill</button>} />
    </Shell>,
    1440,
  );
  const sections = screen.getByRole("navigation", { name: "Sections" });
  expect(within(sections).getByRole("link", { name: "Reports" }).getAttribute("aria-current")).toBeNull();
  expect(within(sections).queryByRole("link", { name: "Purchases" })).toBeNull();
  expect(within(sections).queryByRole("link", { name: "Bills" })).toBeNull();
  const pages = screen.getByRole("navigation", { name: "Pages" });
  expect(within(pages).getByRole("link", { name: "Home" }).getAttribute("href")).toBe("/");
  expect(within(pages).getByRole("link", { name: "Invoices" }).getAttribute("href")).toBe("/sales/invoices");
  expect(within(pages).getByRole("link", { name: "Stock count" }).getAttribute("href")).toBe("/stocktake");
  expect(within(pages).getByRole("link", { name: "Purchase orders" }).getAttribute("aria-current")).toBeNull();
  expect((await within(pages).findByRole("link", { name: "Bills, 2 to review" })).getAttribute("aria-current")).toBe("page");
  expect(document.getElementById("shell-page-actions")?.contains(screen.getByRole("button", { name: "Freight bill" }))).toBe(true);
  expect(document.querySelector("nav.tabbar")?.hasAttribute("hidden")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Profile menu" }));
  expect(within(sections).getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("/settings");
  expect(within(sections).getByRole("link", { name: "About" }).getAttribute("href")).toBe("/guide");
  expect(screen.queryByRole("menuitem", { name: "Settings" })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "About" })).toBeNull();
  expect(screen.getByRole("menuitem", { name: "Feedback" })).toBeTruthy();
  expect(screen.getByRole("menuitem", { name: "Switch person" })).toBeTruthy();
  expect(screen.getByRole("menuitem", { name: "Help" })).toBeTruthy();
});

test("home is the first folder tab, and a clerk gets a flat row of tabs", () => {
  mount(<Shell pagePath="/"><PageHeader title="Home" action={<button type="button">Open</button>} /></Shell>, 1440, "/");
  const homeTabs = screen.getByRole("navigation", { name: "Pages" });
  expect(within(homeTabs).getByRole("link", { name: "Home" }).getAttribute("aria-current")).toBe("page");
  expect(document.getElementById("shell-page-actions")?.contains(screen.getByRole("button", { name: "Open" }))).toBe(true);
  cleanup();
  localStorage.setItem("pi.profile", JSON.stringify({ id: 2, name: "Cal Rivera", job: "CLERK" }));
  setWidth(1440);
  render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <ProfileProvider>
            <Shell pagePath="/receive"><p>Dock</p></Shell>
          </ProfileProvider>
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
  const tabs = screen.getByRole("navigation", { name: "Pages" });
  expect(within(tabs).getByRole("link", { name: "Receive" }).getAttribute("aria-current")).toBe("page");
  expect(within(tabs).queryByRole("link", { name: "Purchases" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Profile menu" }));
  expect(screen.queryByRole("menuitem", { name: "Settings" })).toBeNull();
});

test("the tablet rail and the phone tab bar take their own widths", () => {
  mount(<Shell pagePath="/bills"><p>Bills</p></Shell>, 900);
  const rail = screen.getByRole("navigation", { name: "Sections" });
  expect(rail.classList.contains("shell-rail")).toBe(true);
  expect(within(rail).getByRole("link", { name: "Purchases" }).getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("navigation", { name: "Purchases pages" })).toBeTruthy();
  expect(within(rail).getByRole("link", { name: "Settings" })).toBeTruthy();
  expect(within(rail).getByRole("link", { name: "About" })).toBeTruthy();
  cleanup();
  mount(<Shell pagePath="/bills"><p>Bills</p></Shell>, 390);
  const tabs = screen.getByRole("navigation", { name: "Main" });
  expect(tabs.hasAttribute("hidden")).toBe(false);
  expect(within(tabs).getByRole("link", { name: "Bills" }).getAttribute("aria-current")).toBe("page");
  expect(screen.queryByRole("navigation", { name: "Purchases pages" })).toBeNull();
  expect(document.getElementById("shell-phone-feedback")).toBeTruthy();
});
