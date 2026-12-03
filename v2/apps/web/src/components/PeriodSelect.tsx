import { NativeSelect, SegmentedControl } from "@mantine/core";
import { OVERVIEW_PERIODS, type OverviewPeriod } from "@pi/domain";

const LABELS = { "7d": "7d", "30d": "30d", month: "Month", quarter: "Quarter" };
const periods = OVERVIEW_PERIODS.map((period) => ({ value: period, label: LABELS[period] }));
export const COMPARISON = { "7d": "previous 7 days", "30d": "previous 30 days", month: "last month", quarter: "last quarter" };

export function PeriodSelect({ value, onChange }: { value: OverviewPeriod; onChange: (period: OverviewPeriod) => void }) {
  return (
    <>
      <SegmentedControl<OverviewPeriod> className="pi-view-switch pi-period-segments" aria-label="Overview period"
        value={value} onChange={onChange} data={periods} transitionDuration={0} withItemsBorders={false} />
      <NativeSelect className="pi-period-select" aria-label="Overview period" size="sm" value={value}
        onChange={(event) => onChange(event.currentTarget.value as OverviewPeriod)} data={periods} />
    </>
  );
}
