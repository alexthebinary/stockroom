import { formatUsd } from "@pi/domain";

export type TotalSpec<T> = {
  key: string;
  label: string;
  kind: "sum" | "avg" | "count";
  value?: (row: T) => number | null | undefined;
  format?: "money" | "number";
};

export type TotalResult = {
  key: string;
  label: string;
  value: number | null;
  text: string;
};

const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

function formatTotal(value: number | null, format?: "money" | "number"): string {
  if (value === null) return "—";
  if (format === "money") {
    const cents = Math.round(value);
    return formatUsd(cents === 0 ? 0 : cents);
  }
  const text = numberFormat.format(value === 0 ? 0 : value);
  return text === "-0" ? "0" : text;
}

export function computeTotals<T>(rows: T[], specs: TotalSpec<T>[]): TotalResult[] {
  return specs.map((spec) => {
    if (spec.kind === "count") {
      const count = spec.value
        ? rows.reduce((n, row) => (spec.value!(row) != null ? n + 1 : n), 0)
        : rows.length;
      return { key: spec.key, label: spec.label, value: count, text: formatTotal(count, spec.format) };
    }
    let sum = 0;
    let count = 0;
    if (spec.value) {
      for (const row of rows) {
        const v = spec.value(row);
        if (typeof v === "number" && Number.isFinite(v)) {
          sum += v;
          count += 1;
        }
      }
    }
    const value = spec.kind === "avg" ? (count === 0 ? null : sum / count) : sum;
    return { key: spec.key, label: spec.label, value, text: formatTotal(value, spec.format) };
  });
}

function totalsHeading(shownCount: number, selectedCount: number): string {
  return selectedCount > 0 ? `Totals · ${selectedCount} selected` : `Totals · ${shownCount} shown`;
}

export function TableTotalsFoot({
  columns,
  results,
  shownCount,
  selectedCount,
  selectable,
}: {
  columns: { key: string; align?: "right"; mono?: boolean }[];
  results: TotalResult[];
  shownCount: number;
  selectedCount: number;
  selectable?: boolean;
}) {
  if (results.length === 0 || columns.length === 0) return null;
  const colKeys = new Set(columns.map((c) => c.key));
  const byKey = new Map<string, TotalResult>();
  const unmatched: TotalResult[] = [];
  for (const r of results) {
    if (colKeys.has(r.key) && !byKey.has(r.key)) byKey.set(r.key, r);
    else unmatched.push(r);
  }
  const firstCol = columns[0]!;
  const firstMatched = byKey.get(firstCol.key);
  const firstExtras = firstMatched ? [firstMatched, ...unmatched] : unmatched;
  const heading = totalsHeading(shownCount, selectedCount);

  return (
    <tfoot>
      <tr className="data-table-totals">
        {selectable ? <td className="sel" /> : null}
        {columns.map((c, index) => {
          if (index === 0) {
            return (
              <td key={c.key} className="data-table-totals-first">
                <span className="data-table-totals-label">{heading}</span>
                {firstExtras.map((r) => (
                  <span key={r.key} className="data-table-totals-extra">
                    {" · "}
                    {r.label}: <span className="data-table-totals-val">{r.text}</span>
                  </span>
                ))}
              </td>
            );
          }
          const matched = byKey.get(c.key);
          const cls = [c.align === "right" ? "num" : "", c.mono ? "mono" : ""].filter(Boolean).join(" ") || undefined;
          return (
            <td key={c.key} className={cls} title={matched ? `${matched.label}: ${matched.text}` : undefined}>
              {matched ? matched.text : null}
            </td>
          );
        })}
      </tr>
    </tfoot>
  );
}

export function PhoneTotalsSummary({
  results,
  shownCount,
  selectedCount,
}: {
  results: TotalResult[];
  shownCount: number;
  selectedCount: number;
}) {
  if (results.length === 0) return null;
  const heading = totalsHeading(shownCount, selectedCount);
  return (
    <div className="data-table-totals-phone">
      <span className="data-table-totals-label">{heading}</span>
      {results.map((r) => (
        <span key={r.key} className="data-table-totals-extra">
          {" · "}
          {r.label}: <span className="data-table-totals-val">{r.text}</span>
        </span>
      ))}
    </div>
  );
}
