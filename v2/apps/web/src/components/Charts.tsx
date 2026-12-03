import { useElementSize } from "@mantine/hooks";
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
type CashChartProps = { current: OverviewPoint[]; previous: OverviewPoint[] };

function cashTickStep(points: OverviewPoint[]) {
  const peak = Math.max(0, ...points.flatMap((point) => [point.moneyInCents, point.moneyOutCents]));
  const target = Math.max(peak / 3, 100);
  const order = 10 ** Math.floor(Math.log10(target));
  return Math.ceil(target / order) * order;
}

function CashReadout({ point, previous }: { point: OverviewPoint; previous?: boolean }) {
  return <div><b>{range(point)}{previous ? " · Previous" : ""}</b><span>In {usd(point.moneyInCents)} · Out {usd(point.moneyOutCents)}</span></div>;
}

export function LineChart({ current, previous }: CashChartProps) {
  const [selected, setSelected] = useState<number | null>(null);
  const description = useId();
  const count = Math.max(current.length, previous.length);
  if (!count) return null;

  const step = cashTickStep([...current, ...previous]);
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
            {currentPoint && <CashReadout point={currentPoint} />}
            {previousPoint && <CashReadout point={previousPoint} previous />}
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

function CashBar({ x, width, end, depth, series, future }: {
  x: number; width: number; end: number; depth: number; series: "in" | "out"; future: boolean;
}) {
  const top = Math.min(0, end);
  const bottom = Math.max(0, end);
  const right = x + width;
  const rise = depth * 0.45;
  return (
    <g className="pi-cash-bar" data-series={series} data-future={future || undefined}>
      <rect x={x} y={top} width={width} height={bottom - top} />
      {end !== 0 && <>
        <polygon className="pi-cash-bar-top" points={`${x},${top} ${x + depth},${top - rise} ${right + depth},${top - rise} ${right},${top}`} />
        <polygon className="pi-cash-bar-side" points={`${right},${top} ${right + depth},${top - rise} ${right + depth},${bottom - rise} ${right},${bottom}`} />
      </>}
    </g>
  );
}

export function BarChart3D({ current, previous }: CashChartProps) {
  const { ref, width, height } = useElementSize<HTMLDivElement>();
  const [selected, setSelected] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const description = useId();
  const count = current.length;
  if (!count) return null;

  const bucketWidth = width / count;
  const compact = width > 0 && bucketWidth < 10;
  const net = current.map(({ moneyInCents, moneyOutCents }) => moneyInCents - moneyOutCents);
  const step = cashTickStep([...current, ...previous]);
  const negativeSteps = compact ? Math.ceil(-Math.min(0, ...net) / step) : 0;
  const ticks = Array.from({ length: 4 + negativeSteps }, (_, index) => (3 - index) * step);
  const units = height / ((3 + negativeSteps) * step);
  const baseline = 3 * step * units;
  const groupWidth = Math.min(bucketWidth * 0.82, 78);
  const depth = Math.min(7, groupWidth * 0.18);
  const gap = depth + Math.min(3, groupWidth * 0.1);
  const barWidth = compact ? groupWidth - depth : (groupWidth - gap - depth) / 2;
  const center = (index: number) => (index + 0.5) * bucketWidth;
  const indexAt = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(count - 1, Math.floor((event.clientX - bounds.left) / bounds.width * count)));
  };
  const selection = hovered ?? selected;
  const active = selection == null ? null : Math.min(selection, count - 1);
  const today = new Date().toISOString().slice(0, 10);
  const todayIndex = current.findIndex(({ from, through }) => from <= today && through >= today);
  const tickIndices = [...new Set([0, Math.round((count - 1) / 3), Math.round(2 * (count - 1) / 3), count - 1, todayIndex])]
    .filter((index) => index >= 0 && (todayIndex < 0 || index === todayIndex || Math.abs(index - todayIndex) * bucketWidth >= 56));

  return (
    <div className="pi-bar-chart">
      <div className="pi-chart-legend" id={description}>
        <span data-series="in">{compact ? "Net cash in" : "Money in"}</span>
        <span data-series="out">{compact ? "Net cash out" : "Money out"}</span>
      </div>
      <div className="pi-chart-grid">
        <div className="pi-chart-axis" aria-hidden="true">
          {ticks.map((tick) => <span key={tick}>{shortUsd.format(tick / 100)}</span>)}
        </div>
        <div ref={ref} className="pi-chart-plot" role="group" aria-label="Money in and out. Use arrow keys to inspect each date."
          aria-describedby={description} tabIndex={0}
          onFocus={() => setSelected((index) => index ?? 0)} onBlur={() => setSelected(null)}
          onPointerDown={(event) => { setHovered(null); setSelected(indexAt(event)); }}
          onPointerMove={(event) => { if (event.pointerType !== "touch") setHovered(indexAt(event)); }}
          onPointerLeave={() => setHovered(null)}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              setHovered(null);
              setSelected(Math.min(count - 1, Math.max(0, (active ?? 0) + (event.key === "ArrowRight" ? 1 : -1))));
            } else if (event.key === "Escape") {
              setHovered(null);
              setSelected(null);
            }
          }}>
          {width > 0 && height > 0 && (
            <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
              {ticks.filter((tick) => tick !== 0).map((tick) => <line className="pi-chart-gridline" key={tick} x1="0" x2={width} y1={baseline - tick * units} y2={baseline - tick * units} />)}
              <g transform={`translate(0 ${baseline})`}>
                <g className="pi-cash-bar-faces">
                  {current.map((point, index) => {
                    const x = center(index) - groupWidth / 2;
                    const future = point.from > today;
                    const value = net[index]!;
                    return <g key={point.from}>
                      {compact ? <CashBar x={x} width={barWidth} end={-value * units} depth={depth} series={value >= 0 ? "in" : "out"} future={future} /> : <>
                        <CashBar x={x} width={barWidth} end={-point.moneyInCents * units} depth={depth} series="in" future={future} />
                        <CashBar x={x + barWidth + gap} width={barWidth} end={-point.moneyOutCents * units} depth={depth} series="out" future={future} />
                      </>}
                    </g>;
                  })}
                </g>
              </g>
              <line className="pi-cash-baseline" x1="0" x2={width} y1={baseline} y2={baseline} />
              {active != null && <line className="pi-chart-cursor" x1={center(active)} x2={center(active)} y1="0" y2={height} />}
            </svg>
          )}
          <div className="pi-chart-tooltip" role="status" data-visible={active != null || undefined}
            data-right={active != null && active >= count / 2 || undefined}>
            {active != null && <CashReadout point={current[active]!} />}
          </div>
        </div>
        <div className="pi-chart-ticks">
          {tickIndices.map((index) => {
            const today = index === todayIndex;
            const x = center(index);
            const edge = count === 1 || width === 0 ? undefined : x < 26 ? "start" : width - x < 26 ? "end" : undefined;
            const position = edge === "start" ? 0 : edge === "end" ? 100 : (index + 0.5) * 100 / count;
            return <span key={index} data-edge={edge} className={today ? "pi-chart-today" : undefined}
              aria-hidden={!today || undefined} style={{ left: `${position}%` }}>
              {today ? "Today" : date(current[index]!.from)}
            </span>;
          })}
        </div>
      </div>
    </div>
  );
}
