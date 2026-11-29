// @vitest-environment jsdom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DataTable } from "../src/components/DataTable";
import { MemoryRouter } from "react-router-dom";

beforeEach(() => {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1200 });
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: !/max-width:\s*640px/.test(query),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("document number columns do not take the narrow fixed width that clips them", () => {
  render(
    <MantineProvider env="test">
      <MemoryRouter>
        <DataTable
          label="Bills"
          rows={[{ id: 1, number: "BILL-00008", name: "Widget", vendor: "Summit Components" }]}
          rowKey={(row) => row.id}
          to={(row) => `/bills/${row.id}`}
          empty="None"
          columns={[
            { key: "number", label: "Bill", width: 104, primary: true, render: (row) => row.number },
            { key: "name", label: "Item", render: (row) => row.name },
            { key: "vendor", label: "Vendor", minWidth: 148, render: (row) => row.vendor },
          ]}
          phone={() => ({ title: "Summit" })}
        />
      </MemoryRouter>
    </MantineProvider>,
  );
  const bill = screen.getByRole("cell", { name: "BILL-00008" });
  const item = screen.getByRole("cell", { name: "Widget" });
  expect(bill.classList.contains("doc")).toBe(true);
  expect(item.classList.contains("doc")).toBe(false);
  expect(document.querySelector("col.doc")).toBeTruthy();
  expect(document.querySelector("col.doc")?.getAttribute("style")).toBeNull();
  expect(document.querySelector("table")?.style.minWidth).toBe("296px");
});
