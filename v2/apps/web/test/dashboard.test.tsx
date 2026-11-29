// @vitest-environment jsdom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { KpiCard } from "../src/components/Card";
import { SegmentBar } from "../src/components/SegmentBar";
import { FeedbackLayer } from "../src/features/feedback/FeedbackLayer";

beforeEach(() => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, "fonts");
  localStorage.clear();
  vi.unstubAllGlobals();
});

function mount(children: ReactNode) {
  return render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>{children}</MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
}

test("KpiCard shows a linked value, the direction and the comparison period", () => {
  mount(<KpiCard label="Inventory value" value="$1,051.00" to="/reports?tab=stock"
    delta={{ current: 105100, previous: 100000, comparison: "last month" }}
    sparkline={<svg role="img" aria-label="Inventory trend" />} />);
  const link = screen.getByRole("link", { name: /Inventory value/ });
  expect(link.getAttribute("href")).toBe("/reports?tab=stock");
  expect(within(link).getByText("$1,051.00")).toBeTruthy();
  expect(within(link).getByText("Up")).toBeTruthy();
  expect(within(link).getByText(/5\.1%/).closest(".pi-delta")?.getAttribute("data-tone")).toBe("good");
  expect(within(link).getByText("vs last month")).toBeTruthy();
  expect(within(link).getByRole("img", { name: "Inventory trend" })).toBeTruthy();
});

test("SegmentBar renders proportional buckets and handles no open balances", () => {
  const { container } = mount(
    <>
      <SegmentBar label="Payables" segments={[
        { label: "Current", value: 300, tone: "lime" },
        { label: "1–30 days", value: 100, tone: "ink" },
        { label: "90+ days", value: 0, tone: "orange" },
      ]} />
      <SegmentBar label="Receivables" segments={[{ label: "Current", value: 0, tone: "lime" }]} />
    </>,
  );
  expect(within(screen.getByRole("group", { name: "Payables" })).getAllByRole("listitem").map((li) => li.textContent))
    .toEqual(["Current 75%", "1–30 days 25%", "90+ days 0%"]);
  expect(within(screen.getByRole("group", { name: "Receivables" })).getByText("0%")).toBeTruthy();
  expect(Array.from(container.querySelectorAll<HTMLElement>(".pi-segment-track span")).map((span) => span.style.flexGrow))
    .toEqual(["0.75", "0.25"]);
});

test("FeedbackLayer marks the KPI under its overlay and submits the element anchor", async () => {
  const fetch = vi.fn(async (path: string, request?: RequestInit) => {
    if (path === "/api/setup") return Response.json({ company: { feedbackEnabled: true } });
    if (path === "/api/ai/status") return Response.json({ clarify: false });
    if (path === "/api/feedback" && request?.method === "POST") return Response.json({ id: 42 });
    return Response.json([]);
  });
  vi.stubGlobal("fetch", fetch);
  Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });
  const { container } = mount(
    <main>
      <h1>Dashboard</h1>
      <KpiCard label="We owe" value="$500.00" to="/bills?tab=unpaid" />
      <FeedbackLayer inShell={false} />
    </main>,
  );
  const kpi = screen.getByRole("link", { name: /We owe/ });
  vi.spyOn(kpi, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 40, 160, 80));
  fireEvent.click(screen.getByRole("button", { name: "Feedback" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Mark something on this page" }));
  const overlay = container.querySelector(".fb-overlay")!;
  Object.defineProperty(document, "elementsFromPoint", {
    configurable: true, value: vi.fn(() => [overlay, within(kpi).getByText("We owe"), kpi]),
  });
  try {
    fireEvent.click(overlay, { clientX: 100, clientY: 60 });
    const drawer = within(await screen.findByRole("dialog", { name: "Leave a note" }));
    expect(drawer.getByText(/On “We owe \$500\.00”/)).toBeTruthy();
    fireEvent.change(drawer.getByRole("textbox", { name: "What happened, and what did you expect?" }), { target: { value: "Check this balance" } });
    fireEvent.click(drawer.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/feedback", expect.objectContaining({ method: "POST" })));
    const request = fetch.mock.calls.find(([path, init]) => path === "/api/feedback" && init?.method === "POST")?.[1];
    const body = JSON.parse(String(request?.body));
    expect(body).toMatchObject({ path: "/", pageTitle: "Dashboard", anchor: { offsetX: 0.5, offsetY: 0.25 } });
    expect(document.querySelector(body.anchor.selector)).toBe(kpi);
  } finally {
    Reflect.deleteProperty(document, "elementsFromPoint");
  }
});
