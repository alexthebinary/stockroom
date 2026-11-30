// @vitest-environment jsdom

import { MantineProvider } from "@mantine/core";
import type { Overview, OverviewWindow } from "@pi/domain";
import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Shell } from "../src/components/Shell";
import { HomePage } from "../src/features/home/Homes";
import type { Job } from "../src/lib/api";
import { ProfileProvider } from "../src/lib/profile";

beforeEach(() => {
  vi.stubGlobal("matchMedia", (media: string) => ({
    media,
    matches: media === "(max-width: 640px)" && innerWidth <= 640,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function app(children: ReactNode, job: Job) {
  localStorage.setItem("pi.profile", JSON.stringify({ id: 1, name: "Ada Morgan", job }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <MantineProvider env="test">
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ProfileProvider>{children}</ProfileProvider>
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>
  );
}

test("the initial shell renders every navigation at the same viewport-independent markup", () => {
  const shell = app(<Shell pagePath="/sales/invoices"><p>Invoices</p></Shell>, "ADMIN");
  vi.stubGlobal("innerWidth", 1440);
  const desktop = renderToString(shell);
  vi.stubGlobal("innerWidth", 320);
  const phone = renderToString(shell);

  expect(phone).toBe(desktop);
  const initial = new DOMParser().parseFromString(phone, "text/html");
  expect(initial.querySelectorAll("nav.shell-sections, nav.shell-rail, nav.tabbar, nav.shell-page-nav")).toHaveLength(4);
});

test("Accounting Home shows the full due total when the overview lists only some bills", async () => {
  const date = "2026-11-29T00:00:00.000Z";
  const aging = { current: 120000, "1-30": 0, "31-60": 0, "61-90": 0, "90+": 0 };
  const window: OverviewWindow = {
    from: date, through: date, payableCents: 120000, receivableCents: 0,
    overduePayableCents: 0, overdueReceivableCents: 0, inventoryCents: 0,
    moneyInCents: 0, moneyOutCents: 0, apAging: aging, arAging: aging, series: [],
  };
  const overview: Overview = {
    period: "30d", current: window, previous: window, recent: [],
    dueThisWeek: [{ id: 9, number: "BILL-9", vendor: "Summit", dueDate: date, openCents: 20000 }],
    dueThisWeekCents: 120000,
  };
  vi.stubGlobal("fetch", vi.fn(async (path: string) => Response.json(
    path === "/api/overview?period=30d" ? overview : [],
  )));

  render(app(<HomePage />, "ACCOUNTING"));

  const kpi = await screen.findByRole("link", { name: /Due in 7 days/ });
  expect(within(kpi).getByText("$1,200.00")).toBeTruthy();
  const upcoming = screen.getByRole("region", { name: "Due this week" });
  expect(within(upcoming).getByText("$200.00")).toBeTruthy();
});
