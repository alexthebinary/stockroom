// @vitest-environment jsdom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { FormSheet } from "../src/components/FormSheet";
import { TransferWarehouseNotice } from "../src/features/stock/Transfers";

beforeEach(() => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: false,
    media: "(max-width: 640px)",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("transfer notice uses the alert banner and the warehouses link", () => {
  render(<MantineProvider><MemoryRouter><TransferWarehouseNotice /></MemoryRouter></MantineProvider>);
  expect(screen.getByRole("status").textContent).toMatch(/second warehouse/);
  expect(screen.getByRole("link", { name: "Warehouses & vendors" }).getAttribute("href")).toBe("/settings?tab=places");
});

test("form sheet keeps its title, body, and close control", () => {
  render(
    <MantineProvider>
      <MemoryRouter>
        <FormSheet title="New transfer" onClose={() => {}}>
          <p>Line items</p>
        </FormSheet>
      </MemoryRouter>
    </MantineProvider>,
  );
  expect(screen.getByRole("dialog", { name: "New transfer" })).toBeTruthy();
  expect(screen.getByText("Line items")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Close form" })).toBeTruthy();
});
