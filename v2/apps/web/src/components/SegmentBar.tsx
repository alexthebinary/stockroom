import { useId } from "react";

export type Segment = { label: string; value: number; tone: "lime" | "ink" | "orange"; tint?: boolean };

export function SegmentBar({ label, segments }: { label: string; segments: Segment[] }) {
  const id = useId();
  const total = segments.reduce((sum, { value }) => sum + Math.max(0, value), 0);
  const shares = segments.map((segment) => ({
    ...segment,
    share: total ? Math.max(0, segment.value) / total : 0,
  }));
  const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
  return (
    <div role="group" aria-labelledby={id} className="pi-segments">
      <h3 id={id}>{label}</h3>
      <div className="pi-segment-track" aria-hidden="true">
        {shares.filter(({ share }) => share > 0).map(({ label, tone, tint, share }) =>
          <span key={label} data-tone={tone} data-tint={tint || undefined} style={{ flexGrow: share }} />)}
      </div>
      <ul className="pi-segment-legend">
        {shares.map(({ label, tone, tint, share }) => (
          <li key={label}><i data-tone={tone} data-tint={tint || undefined} aria-hidden="true" />{label}{" "}<b>{percent.format(share)}</b></li>
        ))}
      </ul>
    </div>
  );
}
