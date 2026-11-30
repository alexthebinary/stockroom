export const OVERVIEW_PERIODS = ["7d", "30d", "month", "quarter"] as const;
export type OverviewPeriod = typeof OVERVIEW_PERIODS[number];
export type AgingBucket = "current" | "1-30" | "31-60" | "61-90" | "90+";

export type OverviewPoint = {
  from: string;
  through: string;
  moneyInCents: number;
  moneyOutCents: number;
  netPositionCents: number;
};

export type OverviewWindow = {
  from: string;
  through: string;
  payableCents: number;
  receivableCents: number;
  overduePayableCents: number;
  overdueReceivableCents: number;
  inventoryCents: number;
  moneyInCents: number;
  moneyOutCents: number;
  apAging: Record<AgingBucket, number>;
  arAging: Record<AgingBucket, number>;
  series: OverviewPoint[];
};

export type Overview = {
  period: OverviewPeriod;
  current: OverviewWindow;
  previous: OverviewWindow;
  dueThisWeek: { id: number; number: string; vendor: string | null; dueDate: string; openCents: number }[];
  dueThisWeekCents: number;
  recent: { number: string; label: string; memo: string | null; date: string; amountCents: number }[];
};
