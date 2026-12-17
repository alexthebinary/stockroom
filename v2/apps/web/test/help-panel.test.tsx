// @vitest-environment jsdom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { HelpPanel } from "../src/features/help/HelpPanel";

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: !/max-width/.test(query), media: query,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }));
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { addEventListener: vi.fn(), removeEventListener: vi.fn(), ready: Promise.resolve() },
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, "fonts");
  vi.unstubAllGlobals();
});

test("a question sent from the search window opens Help and asks it", async () => {
  const done = JSON.stringify({ type: "done", result: { reply: "Open the invoice and press Refund.", unanswered: false } }) + "\n";
  const fetch = vi.fn(async (url: string) => String(url).includes("/help/status")
    ? Response.json({ configured: true })
    : new Response(done, { headers: { "content-type": "application/x-ndjson" } }));
  vi.stubGlobal("fetch", fetch);
  render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={["/sales/invoices"]}><HelpPanel trigger={false} /></MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
  await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
  await act(async () => { window.dispatchEvent(new CustomEvent("pi:help", { detail: { question: "how do I refund a customer?" } })); });
  expect(await screen.findByText("Open the invoice and press Refund.")).toBeTruthy();
  const ask = fetch.mock.calls.find(([url]) => String(url).includes("/help/chat/stream"))!;
  expect(JSON.parse((ask[1] as RequestInit).body as string)).toMatchObject({ messages: [{ role: "user", content: "how do I refund a customer?" }], route: "/sales/invoices" });
});
