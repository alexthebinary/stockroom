import { Button, SegmentedControl, Stack, Text } from "@mantine/core";
import type { AgingBucket, Overview, OverviewPeriod, OverviewWindow } from "@pi/domain";
import { useQuery } from "@tanstack/react-query";
import {
  IconActivity, IconAlertTriangle, IconArrowBackUp, IconArrowRight, IconArrowsExchange, IconBarcode, IconCalendarDue,
  IconChecklist, IconCircleCheck, IconClipboardList, IconFileInvoice, IconHourglass, IconInbox, IconPlus, IconPrinter, IconScale, IconTruckDelivery,
} from "@tabler/icons-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AlertBanner, Card, HeroCard, KpiCard } from "../../components/Card";
import { BarChart3D, LineChart, Sparkline } from "../../components/Charts";
import { useFormLink } from "../../components/FormSheet";
import { COMPARISON, PeriodSelect } from "../../components/PeriodSelect";
import { Ruled, RuledRow } from "../../components/Ruled";
import { SegmentBar, type Segment } from "../../components/SegmentBar";
import { StatusPill } from "../../components/StatusPill";
import { formatDate, Loading, PageHeader, plural, Problem, usd } from "../../components/ui";
import { get } from "../../lib/api";
import { useLocalStore } from "../../lib/localStore";
import { useProfile } from "../../lib/profile";
import type { Bill, Home, PurchaseOrder, Setup } from "../../lib/types";
import { AskHelp } from "./AskHelp";
import { GuidedPath } from "./GuidedPath";

const practiced = () => { try { return localStorage.getItem("pi.practiced") === "1"; } catch { return false; } };
const useHome = () => useQuery({ queryKey: ["home"], queryFn: () => get<Home>("/home"), refetchInterval: 30_000 });
const useOrders = () => useQuery({ queryKey: ["orders", "ALL"], queryFn: () => get<PurchaseOrder[]>("/purchase-orders?lifecycle=ALL") });
const useBills = () => useQuery({ queryKey: ["bills"], queryFn: () => get<Bill[]>("/bills"), refetchInterval: 30_000 });
const useOverview = (period: OverviewPeriod) => useQuery({ queryKey: ["overview", period], queryFn: () => get<Overview>(`/overview?period=${period}`), refetchInterval: 30_000 });
const unpaidBills = "/bills?tab=unpaid";
const unpaidInvoices = "/sales/invoices?tab=unpaid";
const journal = "/reports?tab=journal";
const booksReport = "/reports?tab=books";

const SUBTITLE = { CLERK: "Receive deliveries and count stock.", ACCOUNTING: "Review bills and keep payables current.", ADMIN: "Where the business stands today." } as const;
function Greeting({ action }: { action?: ReactNode }) {
  const { profile } = useProfile();
  const hour = new Date().getHours();
  return <PageHeader title={`Good ${hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}, ${profile?.name.split(" ")[0] ?? ""}`} subtitle={SUBTITLE[profile?.job ?? "CLERK"]} action={action} />;
}

export function HomePage() {
  const { profile } = useProfile();
  if (profile?.job === "ACCOUNTING") return <AccountingHome />;
  if (profile?.job === "ADMIN") return <AdminHome />;
  return <ClerkHome />;
}

const CLERK_ACTIONS = [
  { label: "Receive", to: "/receive", icon: IconBarcode },
  { label: "Scanner", to: "/stocktake", icon: IconClipboardList },
  { label: "Print label", to: "/labels", icon: IconPrinter },
  { label: "Returns", to: "/sales/returns", icon: IconArrowBackUp },
];

function ClerkHome() {
  const { profile } = useProfile();
  const home = useHome();
  const sessions = useQuery({ queryKey: ["sessions", "SUBMITTED"], queryFn: () => get<unknown[]>("/scan-sessions?status=SUBMITTED") });
  const expected = useQuery({ queryKey: ["expected", "all"], queryFn: () => get<{ id: number; number: string; vendor: { name: string } | null; lines: { outstanding: number; item: { name: string } }[] }[]>("/receiving/expected") });
  const open = home.data?.clerk.openDeliveries ?? 0;
  const orders = expected.data ?? [];
  return (
    <div className="pi-pilot">
      <Greeting />
      <Stack gap="md">
        <Card title="Quick actions">
          <div className="pi-quick-actions">
            {CLERK_ACTIONS.map(({ label, to, icon: Icon }) => (
              <Link key={to} to={to} aria-label={to === "/receive" ? "Receive a delivery" : undefined}>
                <span><Icon size={23} stroke={1.75} aria-hidden="true" /></span>
                <b>{label}</b>
                <IconArrowRight size={17} aria-hidden="true" />
              </Link>
            ))}
          </div>
        </Card>
        <Card title="Work waiting" icon={<IconInbox size={18} aria-hidden="true" />} action={<Link className="pi-card-link" to="/reports?tab=toReceive">View orders <IconArrowRight size={15} aria-hidden="true" /></Link>}>
          {home.error ? <Problem error={home.error} retry={() => home.refetch()} /> : null}
          {open > 0 ? (
            <AlertBanner action={<Link className="pi-card-link" to="/receive">Resume</Link>}>
              {plural(open, "delivery", "deliveries")} in progress
            </AlertBanner>
          ) : null}
          <h3 className="pi-subheading">Expected deliveries</h3>
          {expected.error ? <Problem error={expected.error} retry={() => expected.refetch()} /> : expected.data ? (
            <Ruled label="Expected deliveries" empty="Nothing on order right now. Surprise deliveries are fine — just scan them.">
              {orders.slice(0, 8).map((po) => (
                <RuledRow key={po.id} to={`/receive?po=${po.id}`} title={po.vendor?.name ?? "Vendor not set"}
                  meta={`${po.number} · ${po.lines.map((line) => `${line.outstanding} × ${line.item.name}`).join(", ")}`}
                  aside={<IconArrowRight size={16} aria-hidden="true" />} />
              ))}
            </Ruled>
          ) : <Loading />}
        </Card>
        <GuidedPath name={profile?.name.split(" ")[0] ?? ""} intro="When a truck arrives, scan every box and finish. Accounting handles prices and bills from what you scanned." steps={[
          { label: "Try a practice scan", why: "Point the camera at any barcode. Nothing is saved.", to: "/receive/practice", done: practiced(), cta: "Practice" },
          { label: "Receive your first delivery", why: "Choose the warehouse and the order, scan each box, check the count, finish.", to: "/receive", done: (sessions.data?.length ?? 0) > 0, cta: "Receive a delivery" },
        ]} />
        <AskHelp />
      </Stack>
    </div>
  );
}

const BUCKETS: [AgingBucket, Omit<Segment, "value">][] = [
  ["current", { label: "Current", tone: "lime" }],
  ["1-30", { label: "1–30 days", tone: "ink", tint: true }],
  ["31-60", { label: "31–60 days", tone: "ink" }],
  ["61-90", { label: "61–90 days", tone: "orange", tint: true }],
  ["90+", { label: "90+ days", tone: "orange" }],
];
const agingSegments = (values: OverviewWindow["apAging"]) => BUCKETS.map(([key, style]) => ({ ...style, value: values[key] }));

function AgingCard({ current, receivables = false }: { current: OverviewWindow; receivables?: boolean }) {
  return (
    <Card title="Aging" subtitle="Open balances by days past due" className="pi-aging" icon={<IconHourglass size={18} aria-hidden="true" />}>
      <div>
        <SegmentBar label={`Payables · ${usd(current.overduePayableCents)} overdue`} segments={agingSegments(current.apAging)} />
        {receivables ? <SegmentBar label={`Receivables · ${usd(current.overdueReceivableCents)} overdue`} segments={agingSegments(current.arAging)} /> : null}
      </div>
    </Card>
  );
}

function DueCard({ bills }: { bills: Overview["dueThisWeek"] }) {
  const today = new Date().toISOString().slice(0, 10);
  const overdue = bills.some((bill) => bill.dueDate.slice(0, 10) < today);
  return (
    <Card title="Due this week" icon={<IconCalendarDue size={18} aria-hidden="true" />} tone={overdue ? "warn" : undefined} action={<Link className="pi-card-link" to={unpaidBills}>View unpaid <IconArrowRight size={15} aria-hidden="true" /></Link>}>
      {bills.length ? (
        <div className="pi-due">
          {bills.map((bill) => (
            <Link key={bill.id} to={`/bills/${bill.id}?tab=unpaid`}>
              <IconCalendarDue size={19} aria-hidden="true" />
              <span><b>{bill.vendor ?? bill.number}</b><small>{bill.vendor ? `${bill.number} · ` : ""}{formatDate(bill.dueDate)}</small></span>
              <b>{usd(bill.openCents)}</b>
            </Link>
          ))}
        </div>
      ) : <Text size="sm" c="dimmed">No open bills due in the next 7 days.</Text>}
    </Card>
  );
}

function WorkCard({ accounting, trailing }: { accounting: Home["accounting"]; trailing?: ReactNode }) {
  return (
    <Card title="Work waiting" icon={<IconInbox size={18} aria-hidden="true" />}>
      <Ruled label="Work waiting">
        <RuledRow title="Bills to review" to="/bills?tab=review" aside={accounting.draftBills} />
        <RuledRow title="Unknown items" to="/bills?tab=unknown" aside={accounting.unknownItems} />
        <RuledRow title="Units awaiting a bill" to="/reports?tab=held" aside={accounting.heldUnits} />
        {trailing}
      </Ruled>
    </Card>
  );
}

function AccountingHome() {
  const { profile } = useProfile();
  const home = useHome();
  const bills = useBills();
  const overview = useOverview("30d");
  const drafts = (bills.data ?? []).filter((bill) => bill.status === "DRAFT");
  const posted = (bills.data ?? []).filter((bill) => bill.status === "POSTED");
  const a = home.data?.accounting;
  return (
    <div className="pi-pilot">
      <Greeting action={drafts[0] ? <Button component={Link} to={`/bills/${drafts[0].id}`} leftSection={<IconFileInvoice size={18} aria-hidden="true" />}>Review next bill</Button> : null} />
      <Stack gap="md">
        {home.error ? <Problem error={home.error} retry={() => home.refetch()} /> : null}
        {overview.error ? <Problem error={overview.error} retry={() => overview.refetch()} /> : !overview.data ? <Loading /> : (
          <>
            <div className="pi-kpis">
              <KpiCard label={overview.data.current.payableCents < 0 ? "Vendors owe us" : "We owe"} value={usd(Math.abs(overview.data.current.payableCents))} figure={Math.abs(overview.data.current.payableCents)} to={unpaidBills}
                delta={{ current: overview.data.current.payableCents, previous: overview.data.previous.payableCents, comparison: COMPARISON["30d"], lowerIsBetter: true }} />
              <KpiCard label="Overdue" value={usd(overview.data.current.overduePayableCents)} figure={overview.data.current.overduePayableCents} to={unpaidBills}
                tone={overview.data.current.overduePayableCents ? "warn" : undefined}
                delta={{ current: overview.data.current.overduePayableCents, previous: overview.data.previous.overduePayableCents, comparison: COMPARISON["30d"], lowerIsBetter: true }} />
              <KpiCard label="Due in 7 days" value={usd(overview.data.dueThisWeekCents)} figure={overview.data.dueThisWeekCents} to={unpaidBills} />
            </div>
            <DueCard bills={overview.data.dueThisWeek} />
            <AgingCard current={overview.data.current} />
          </>
        )}
        {a ? <WorkCard accounting={a} /> : null}
        <GuidedPath name={profile?.name.split(" ")[0] ?? ""} intro="You turn what the dock counted into stock and money: review each draft bill, post it, then pay it when it is due." steps={[
          { label: "Review and post your first bill", why: "A draft bill appears when the dock scans a delivery. Check the invoice number, prices and freight, then hold to post. The waiting units become stock at landed cost.", to: drafts[0] ? `/bills/${drafts[0].id}` : "/bills", done: posted.some((b) => b.kind === "INVENTORY"), cta: drafts[0] ? "Open the draft" : "Open bills" },
          { label: "Add a freight bill", why: "A carrier's invoice spreads its cost over the units it carried.", to: "/bills/freight/new", done: posted.some((b) => b.kind !== "INVENTORY"), cta: "New freight bill" },
          { label: "Pay a bill", why: "Open a posted bill and record a full or part payment.", to: unpaidBills, done: posted.some((b) => b.paidCents > 0), cta: "Open unpaid bills" },
        ]} />
        <AskHelp />
      </Stack>
    </div>
  );
}

const cashPercent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
type ChartView = "lines" | "bars";
const chartViews: { value: ChartView; label: string }[] = [{ value: "lines", label: "Lines" }, { value: "bars", label: "3D bars" }];

function CashComparison({ data }: { data: Overview }) {
  const { current, previous, period } = data;
  const comparison = period === "7d" || period === "30d" ? `the ${COMPARISON[period]}` : COMPARISON[period];
  const compareIncome = current.moneyInCents !== previous.moneyInCents;
  const key = compareIncome ? "moneyInCents" : "moneyOutCents";
  const difference = current[key] - previous[key];
  if (difference === 0) {
    const unchanged = current.moneyInCents === 0 && current.moneyOutCents === 0
      ? "No money moved in either period."
      : `Money in and out match ${comparison}.`;
    return <p className="pi-data-summary">{unchanged}</p>;
  }

  const relative = previous[key] === 0 ? 0 : Math.abs(difference / previous[key]);
  const amount = relative >= 0.001 ? cashPercent.format(relative) : usd(Math.abs(difference));
  const worse = compareIncome ? difference < 0 : difference > 0;
  return <p className="pi-data-summary" data-tone={worse ? "warn" : undefined}>
    {compareIncome ? "Money in" : "Money out"} is {amount} {difference < 0 ? "lower" : "higher"} than in {comparison}.
  </p>;
}

function AdminHome() {
  const { profile } = useProfile();
  const formLink = useFormLink();
  const [period, setPeriod] = useState<OverviewPeriod>("30d");
  const [chartView, setChartView] = useLocalStore<ChartView>("pi.home.chartView", "lines");
  const overview = useOverview(period);
  const home = useHome();
  const orders = useOrders();
  const setup = useQuery({ queryKey: ["setup"], queryFn: () => get<Setup>("/setup") });
  const bills = useBills();
  const reorder = useQuery({ queryKey: ["reorder-count"], queryFn: () => get<{ rows: unknown[] }>("/reports/reorder"), retry: false });
  const data = overview.data;
  const currentNet = data ? data.current.receivableCents - data.current.payableCents : 0;
  const previousNet = data ? data.previous.receivableCents - data.previous.payableCents : 0;
  const delta = (current: number, previous: number, lowerIsBetter?: boolean) => ({ current, previous, comparison: COMPARISON[period], lowerIsBetter });
  const reorderCount = reorder.data?.rows.length ?? 0;
  const showBars = chartView === "bars";
  return (
    <div className="pi-pilot">
      <Greeting action={<Button component={Link} to="/orders/new" variant="default" leftSection={<IconPlus size={18} aria-hidden="true" />}>New purchase order</Button>} />
      <div className="pi-dashboard">
        <Stack gap="md" className="pi-dashboard-main">
          {data ? (
            <>
              <HeroCard label="Net position" subtitle="Receivables less payables" icon={<IconScale size={18} aria-hidden="true" />} value={usd(currentNet)} figure={currentNet}
                delta={delta(currentNet, previousNet)}
                sparkline={<Sparkline values={data.current.series.map(({ netPositionCents }) => netPositionCents)} />}
                actions={[
                  <Button component={Link} to="/receive" className="pi-hero-primary" leftSection={<IconBarcode size={17} aria-hidden="true" />}>Receive</Button>,
                  <Button component={Link} {...formLink("/bills/freight/new")} variant="default" className="pi-hero-secondary"
                    leftSection={<IconTruckDelivery size={17} aria-hidden="true" />}>Freight bill</Button>,
                ]} />
              <div className="pi-kpis">
                <KpiCard label="We owe" value={usd(data.current.payableCents)} figure={data.current.payableCents} to={unpaidBills} delta={delta(data.current.payableCents, data.previous.payableCents, true)} />
                <KpiCard label="Customers owe" value={usd(data.current.receivableCents)} figure={data.current.receivableCents} to={unpaidInvoices} delta={delta(data.current.receivableCents, data.previous.receivableCents)} />
                <KpiCard label="Inventory value" value={usd(data.current.inventoryCents)} figure={data.current.inventoryCents} to="/reports?tab=stock" delta={delta(data.current.inventoryCents, data.previous.inventoryCents)} />
              </div>
            </>
          ) : null}
          <Card className="pi-home-cash-card" title="Money in vs out" icon={<IconArrowsExchange size={18} aria-hidden="true" />} subtitle={data ? `${formatDate(data.current.from)} – ${formatDate(data.current.through)}` : undefined}
            action={<div className="pi-chart-controls">
              <SegmentedControl<ChartView> className="pi-view-switch pi-period-segments pi-chart-view-switch" aria-label="Chart view"
                value={showBars ? "bars" : "lines"} onChange={setChartView} data={chartViews} transitionDuration={0} withItemsBorders={false} />
              <PeriodSelect value={period} onChange={setPeriod} />
            </div>}>
            {overview.error ? <Problem error={overview.error} retry={() => overview.refetch()} /> : data
              ? <>
                <div className="pi-home-cash-chart">
                  <div data-active={!showBars || undefined} inert={showBars}>
                    <LineChart current={data.current.series} previous={data.previous.series} />
                  </div>
                  <div data-active={showBars || undefined} inert={!showBars}>
                    <BarChart3D current={data.current.series} previous={data.previous.series} />
                  </div>
                </div>
                <CashComparison data={data} />
              </>
              : <Loading />}
          </Card>
          {data ? <><AgingCard current={data.current} receivables /><DueCard bills={data.dueThisWeek} /></> : null}
          {home.error ? <Problem error={home.error} retry={() => home.refetch()} /> : home.data ? (
            <WorkCard accounting={home.data.accounting} trailing={reorderCount > 0
              ? <RuledRow title="Items at reorder minimum" to="/reports?tab=reorder" aside={reorderCount} />
              : null} />
          ) : null}
        </Stack>
        <Stack component="aside" aria-label="Activity and books" gap="md" className="pi-dashboard-aside">
          <Card title="Recent activity" icon={<IconActivity size={18} aria-hidden="true" />} action={<Link className="pi-card-link" to={journal}>View journal <IconArrowRight size={15} aria-hidden="true" /></Link>}>
            {data ? (
              <Ruled label="Recent activity" empty="No journal entries yet.">
                {data.recent.map((entry) => (
                  <RuledRow key={entry.number} to={`${journal}&journal_q=${encodeURIComponent(entry.number)}`} title={entry.label}
                    meta={`${entry.memo ?? entry.number} · ${formatDate(entry.date)}`}
                    aside={<><b>{entry.amountCents > 0 ? "+" : ""}{usd(entry.amountCents)}</b><StatusPill status="POSTED" /></>} />
                ))}
              </Ruled>
            ) : !overview.error ? <Loading /> : null}
          </Card>
          {home.data ? <BooksCard books={home.data.admin} /> : null}
        </Stack>
      </div>
      <Stack gap="md" mt="md">
        <GuidedPath name={profile?.name.split(" ")[0] ?? ""} intro="You set the business up and watch it run. Four steps take you from an empty company to a posted bill." steps={[
          { label: "Finish setup", why: "Company details, people, warehouses, vendors and items.", to: "/setup", done: setup.data?.company.setupCompletedAt != null, cta: "Continue setup" },
          { label: "Place a purchase order", why: "An order commits to buy and posts no money. The dock can also create one by scanning a surprise delivery.", to: "/orders/new", done: (orders.data ?? []).some((o) => o.source === "MANUAL"), cta: "New purchase order" },
          { label: "See a delivery received", why: "On a phone, open Receive, scan the boxes and finish.", to: "/receive", done: (orders.data ?? []).some((o) => o.receivingStatus !== "NOT_RECEIVED"), cta: "Open receiving" },
          { label: "See a bill posted", why: "Accounting posts the draft bill and the units land in stock at landed cost.", to: "/bills", done: (bills.data ?? []).some((b) => b.status === "POSTED"), cta: "Open bills" },
        ]} />
        <AskHelp />
      </Stack>
    </div>
  );
}

function BooksCard({ books }: { books: Home["admin"] }) {
  const Icon = books.booksSound ? IconCircleCheck : IconAlertTriangle;
  return (
    <Card title="Books check" icon={<IconChecklist size={18} aria-hidden="true" />} tone={books.booksSound ? "ok" : "warn"} action={<Link className="pi-card-link" to={booksReport}>View report <IconArrowRight size={15} aria-hidden="true" /></Link>}>
      <div className="pi-books" data-tone={books.booksSound ? "ok" : "warn"}>
        <Icon size={24} aria-hidden="true" />
        <div>
          <b>{books.booksSound ? "The books are sound" : "The books need a look"}</b>
          <p>{books.booksSound ? "Trial balance, inventory and payables reconcile." : books.problems[0]}</p>
        </div>
      </div>
    </Card>
  );
}
