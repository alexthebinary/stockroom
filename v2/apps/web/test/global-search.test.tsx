// @vitest-environment jsdom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GlobalSearch } from "../src/components/GlobalSearch";
import { ProfileProvider } from "../src/lib/profile";

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: !/max-width/.test(query), media: query,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }));
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function mount() {
  localStorage.setItem("pi.profile", JSON.stringify({ id: 1, name: "Ada Morgan", job: "ADMIN" }));
  return render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter><ProfileProvider><GlobalSearch /></ProfileProvider></MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
}

test("the search window opens as a palette: field first, no title bar, actions listed, arrow keys mark a row", async () => {
  mount();
  await act(async () => { fireEvent.keyDown(window, { key: "k", ctrlKey: true }); });
  const dialog = await screen.findByRole("dialog", { name: "Search or go to" });
  expect(within(dialog).queryByRole("heading")).toBeNull();
  const field = within(dialog).getByRole("combobox", { name: "Search records" });
  // No nag line before anything is typed; the tip lives in the footer.
  expect(within(dialog).queryByText(/type 2 characters/i)).toBeNull();
  const options = within(dialog).getAllByRole("option");
  expect(options[0].textContent).toContain("Receive a delivery");
  expect(options[0].getAttribute("aria-selected")).toBe("true");
  fireEvent.keyDown(field, { key: "ArrowDown" });
  expect(options[1].getAttribute("aria-selected")).toBe("true");
  expect(options[1].hasAttribute("data-selected")).toBe(true);
  fireEvent.change(field, { target: { value: "r" } });
  expect(within(dialog).getByText("Type one more letter to search records.")).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Close search" }));
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("a typed question goes to Help: it leads the list and Enter hands it to the help panel", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(String(url).includes("/help/status") ? { configured: true } : {})));
  const asked = vi.fn();
  const listen = (event: Event) => asked((event as CustomEvent).detail);
  window.addEventListener("pi:help", listen);
  mount();
  await act(async () => { fireEvent.keyDown(window, { key: "k", ctrlKey: true }); });
  const dialog = await screen.findByRole("dialog", { name: "Search or go to" });
  const field = within(dialog).getByRole("combobox", { name: "Search records" });
  fireEvent.change(field, { target: { value: "how do I refund a customer?" } });
  await vi.waitFor(() => expect(within(dialog).getAllByRole("option")[0].textContent).toContain("Ask Help: “how do I refund a customer?”"));
  fireEvent.keyDown(field, { key: "Enter" });
  expect(asked).toHaveBeenCalledWith({ question: "how do I refund a customer?" });
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  window.removeEventListener("pi:help", listen);
});

test("a plain search word puts Ask Help last, after the matches", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(String(url).includes("/help/status") ? { configured: true } : {})));
  mount();
  await act(async () => { fireEvent.keyDown(window, { key: "k", ctrlKey: true }); });
  const dialog = await screen.findByRole("dialog", { name: "Search or go to" });
  fireEvent.change(within(dialog).getByRole("combobox", { name: "Search records" }), { target: { value: "reorder" } });
  await vi.waitFor(() => {
    const options = within(dialog).getAllByRole("option");
    expect(options[0].textContent).toContain("Reorder report");
    expect(options.at(-1)!.textContent).toContain("Ask Help: “reorder”");
  });
});
