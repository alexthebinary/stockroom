import { NativeSelect } from "@mantine/core";
import { OVERVIEW_PERIODS, type OverviewPeriod } from "@pi/domain";

const LABELS = { "7d": "7d", "30d": "30d", month: "Month", quarter: "Quarter" };
export const COMPARISON = { "7d": "previous 7 days", "30d": "previous 30 days", month: "last month", quarter: "last quarter" };

export function PeriodSelect({ value, onChange }: { value: OverviewPeriod; onChange: (period: OverviewPeriod) => void }) {
  return <NativeSelect className="pi-period" aria-label="Overview period" size="sm" value={value}
    onChange={(event) => onChange(event.currentTarget.value as OverviewPeriod)}
    data={OVERVIEW_PERIODS.map((period) => ({ value: period, label: LABELS[period] }))} />;
}
