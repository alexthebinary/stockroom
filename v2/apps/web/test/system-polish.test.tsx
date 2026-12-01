// @vitest-environment jsdom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { Card } from "../src/components/Card";
import { phoneTabLabel } from "../src/components/nav/model";
import { PageTabPanel, PageTabs } from "../src/components/PageTabs";
import { Shell } from "../src/components/Shell";
import { ProfileProvider } from "../src/lib/profile";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function media(width: number) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width") ? width <= Number(/(\d+)px/.exec(query)?.[1] ?? 0) : false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
}

test("phone tab bar uses the nav labels as they are", () => {
  expect(phoneTabLabel("orders", "Purchases")).toBe("Purchases");
  expect(phoneTabLabel("bills", "Bills")).toBe("Bills");
});

test("view switches keep tab roles, and settings uses the same pill switch", () => {
  media(1440);
  const tabs = [
    { value: "review", label: "To review" },
    { value: "all", label: "All" },
  ];
  const { rerender } = render(
    <MantineProvider env="test">
      <PageTabs tabs={tabs} value="review" onChange={() => {}} label="Bill views">
        <PageTabPanel value="review">Queue</PageTabPanel>
      </PageTabs>
    </MantineProvider>,
  );
  expect(screen.getByRole("tablist", { name: "Bill views" }).classList.contains("pi-view-switch")).toBe(true);
  expect(screen.getByRole("tab", { name: "To review" }).getAttribute("aria-selected")).toBe("true");
  expect(document.querySelector(".pi-folder")).toBeNull();
  rerender(
    <MantineProvider env="test">
      <PageTabs tabs={[...tabs, { value: "c", label: "Company" }, { value: "d", label: "Accounts" }, { value: "e", label: "Map" }]} value="review" onChange={() => {}} label="Settings views">
        <PageTabPanel value="review">Company</PageTabPanel>
      </PageTabs>
    </MantineProvider>,
  );
  expect(screen.getByRole("tablist", { name: "Settings views" }).classList.contains("pi-view-switch")).toBe(true);
  expect(document.querySelector(".pi-folder-tabs")).toBeNull();
});

test("a card can carry an icon circle", () => {
  render(<Card title="Aging" icon={<svg data-testid="mark" />}><p>Balances</p></Card>);
  expect(document.querySelector(".pi-card-icon")?.querySelector("svg")).toBeTruthy();
});

test("the phone tab bar says Purchases and does not cover the pages nav", () => {
  media(390);
  localStorage.setItem("pi.profile", JSON.stringify({ id: 1, name: "Ada Morgan", job: "ADMIN" }));
  render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={["/orders"]}>
          <ProfileProvider>
            <Shell pagePath="/orders"><p>Orders</p></Shell>
          </ProfileProvider>
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
  const tabs = screen.getByRole("navigation", { name: "Main" });
  expect(within(tabs).getByRole("link", { name: "Purchases" }).getAttribute("aria-current")).toBe("page");
  expect(within(tabs).queryByRole("link", { name: "Purchase orders" })).toBeNull();
  expect(screen.queryByRole("navigation", { name: "Purchases pages" })).toBeNull();
});
