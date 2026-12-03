import type { OverviewPoint } from "@pi/domain";
import { useId, useState, type PointerEvent } from "react";
import { usd } from "./ui";

const size = 100;
const xAt = (index: number, count: number) => count > 1 ? 2 + 96 * index / (count - 1) : 50;
const pathFrom = (values: number[], count: number, y: (value: number) => number) =>
  values.map((value, index) => `${index === 0 ? "M" : "L"}${xAt(index, count)} ${y(value)}`).join(" ");

export function Sparkline({ values, label }: { values: number[]; label?: string }) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const y = (value: number) => max === min ? 50 : 90 - 80 * (value - min) / (max - min);
  if (!values.length) return null;
  return (
    <svg className="pi-sparkline" viewBox="0 0 100 100" preserveAspectRatio="none" role={label ? "img" : undefined}
      aria-label={label} aria-hidden={!label || undefined}>
      {values.length === 1 ? <line x1="2" x2="98" y1="50" y2="50" /> : <path d={pathFrom(values, values.length, y)} />}
    </svg>
  );
}

const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const shortUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const date = (value: string) => shortDate.format(new Date(value));
const range = ({ from, through }: OverviewPoint) => from === through ? date(from) : `${date(from)} – ${date(through)}`;

export function LineChart({ current, previous }: { current: OverviewPoint[]; previous: OverviewPoint[] }) {
  const [selected, setSelected] = useState<number | null>(null);
  const description = useId();
  const count = Math.max(current.length, previous.length);
  if (!count) return null;

  const peak = Math.max(0, ...[...current, ...previous].flatMap((point) => [point.moneyInCents, point.moneyOutCents]));
  const order = 10 ** Math.floor(Math.log10(Math.max(peak / 3, 100)));
  const step = Math.ceil(Math.max(peak / 3, 100) / order) * order;
  const top = step * 3;
  const inspect = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const relativeX = 100 * (event.clientX - bounds.left) / bounds.width;
    setSelected(Math.max(0, Math.min(count - 1, Math.round((relativeX - 2) / 96 * (count - 1)))));
  };
  const y = (value: number) => size - value * size / top;
  const active = selected == null ? null : Math.min(selected, count - 1);
  const currentPoint = active == null ? undefined : current[active];
  const previousPoint = active == null ? undefined : previous[active];
  const currentEnd = current.length - 1;
  const tickIndices = new Set([0, Math.round((count - 1) / 3), Math.round(2 * (count - 1) / 3), count - 1, currentEnd]);
  const lines = [
    { css: "previous-in", points: previous, key: "moneyInCents" },
    { css: "previous-out", points: previous, key: "moneyOutCents" },
    { css: "in", points: current, key: "moneyInCents" },
    { css: "out", points: current, key: "moneyOutCents" },
  ] as const;

  return (
    <div className="pi-line-chart">
      <div className="pi-chart-legend" id={description}>
        <span data-series="in">Money in</span>
        <span data-series="out">Money out</span>
        <span data-series="previous-in">Previous in</span>
        <span data-series="previous-out">Previous out</span>
      </div>
      <div className="pi-chart-grid">
        <div className="pi-chart-axis" aria-hidden="true">
          {[3, 2, 1, 0].map((tick) => <span key={tick}>{shortUsd.format(tick * step / 100)}</span>)}
        </div>
        <div className="pi-chart-plot" role="group" aria-label="Money in and out. Use arrow keys to inspect each date."
          aria-describedby={description} tabIndex={0} onFocus={() => setSelected((index) => index ?? 0)} onBlur={() => setSelected(null)}
          onPointerDown={inspect} onPointerMove={inspect}
          onPointerLeave={() => setSelected(null)}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              setSelected(Math.min(count - 1, Math.max(0, (active ?? 0) + (event.key === "ArrowRight" ? 1 : -1))));
            } else if (event.key === "Escape") setSelected(null);
          }}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {[0, 1, 2, 3].map((tick) => <line className="pi-chart-gridline" key={tick} x1="0" x2="100" y1={y(tick * step)} y2={y(tick * step)} />)}
            {active != null ? <line className="pi-chart-cursor" x1={xAt(active, count)} x2={xAt(active, count)} y1="0" y2="100" /> : null}
            {lines.map(({ css, points, key }) => (
              <path key={css} data-series={css} d={points.length === 1
                ? `M${xAt(0, count) - 1} ${y(points[0]![key])}h2`
                : pathFrom(points.map((point) => point[key]), count, y)} />
            ))}
          </svg>
          <div className="pi-chart-tooltip" role="status" data-visible={active != null || undefined}
            data-right={active != null && active >= count / 2 || undefined}>
            {currentPoint && <div><b>{range(currentPoint)}</b><span>In {usd(currentPoint.moneyInCents)} · Out {usd(currentPoint.moneyOutCents)}</span></div>}
            {previousPoint && <div><b>{range(previousPoint)} · Previous</b><span>In {usd(previousPoint.moneyInCents)} · Out {usd(previousPoint.moneyOutCents)}</span></div>}
          </div>
        </div>
        <div className="pi-chart-ticks">
          {[...tickIndices].map((index) => {
            if (index < 0) return null;
            const edge = count === 1 ? undefined : index === 0 ? "start" : index === count - 1 ? "end" : undefined;
            const today = index === currentEnd;
            return <span key={index} data-edge={edge} className={today ? "pi-chart-today" : undefined}
              aria-hidden={!today || undefined} style={{ left: `${xAt(index, count)}%` }}>
              {today ? "Today" : date((current[index] ?? previous[index])!.from)}
            </span>;
          })}
        </div>
      </div>
    </div>
  );
}
