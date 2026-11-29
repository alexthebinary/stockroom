import { DEFAULT_ROLE_ACCOUNTS, EVENTS, INVENTORY_ROLES, OVERVIEW_PERIODS, type EventType, type Overview, type OverviewPeriod, type OverviewWindow } from "@pi/domain";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AGING_BUCKETS, DAY, agingBucket } from "../aging";
import { outstandingAt, payableHistory, receivableHistory } from "../aging-history";
import type { Deps } from "../app";
import type { Prisma } from "../db";
import { parse } from "../http";

/** UTC calendar dates. The exclusive end makes midnight an unambiguous boundary. */
function windows(period: OverviewPeriod, now: number) {
  const today = Math.floor(now / DAY) * DAY;
  const end = today + DAY;
  if (period === "7d" || period === "30d") {
    const duration = (period === "7d" ? 7 : 30) * DAY;
    return { current: { start: end - duration, end }, previous: { start: end - 2 * duration, end: end - duration } };
  }
  const date = new Date(today);
  const months = period === "month" ? 1 : 3;
  const month = Math.floor(date.getUTCMonth() / months) * months;
  const start = Date.UTC(date.getUTCFullYear(), month, 1);
  const previousStart = Date.UTC(date.getUTCFullYear(), month - months, 1);
  return { current: { start, end }, previous: { start: previousStart, end: Math.min(start, previousStart + end - start) } };
}

const dateLabel = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const cutoff = (end: number) => new Date(end - 1);
const inventory: Prisma.JournalLineWhereInput = {
  OR: [{ role: { in: [...INVENTORY_ROLES] } }, { account: { code: DEFAULT_ROLE_ACCOUNTS.inventoryOnHand } }],
};
const debit = (side: string, cents: number) => side === "DEBIT" ? cents : -cents;
type Accounts = Awaited<ReturnType<typeof payableHistory>> | Awaited<ReturnType<typeof receivableHistory>>;

function summarize(docs: { id: number; dueDate: Date }[], effects: Accounts["effects"], asOf: Date) {
  const balances = outstandingAt(effects, asOf);
  const aging = { current: 0, "1-30": 0, "31-60": 0, "61-90": 0, "90+": 0 };
  let total = 0;
  for (const { id, dueDate } of docs) {
    const open = balances.get(id) ?? 0;
    total += open;
    if (open > 0) aging[agingBucket(dueDate, asOf)] += open;
  }
  return { balances, total, aging, overdue: AGING_BUCKETS.slice(1).reduce((sum, bucket) => sum + aging[bucket], 0) };
}

export function registerOverview(app: FastifyInstance, { db }: Deps) {
  app.get("/api/overview", async (request): Promise<Overview> => {
    const { period } = parse(z.object({ period: z.enum(OVERVIEW_PERIODS).default("30d") }), request.query);
    const ranges = windows(period, Date.now());
    const asOf = cutoff(ranges.current.end);
    const firstDate = new Date(ranges.previous.start);
    return db.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const [ap, ar, openingInventory, inventoryLines, bankLines, recent] = await Promise.all([
        payableHistory(tx, asOf),
        receivableHistory(tx, asOf),
        tx.journalLine.groupBy({ by: ["side"], where: { ...inventory, entry: { date: { lt: firstDate } } }, _sum: { amountCents: true } }),
        tx.journalLine.findMany({
          where: { ...inventory, entry: { date: { gte: firstDate, lte: asOf } } },
          select: { side: true, amountCents: true, entry: { select: { date: true } } },
        }),
        tx.journalLine.findMany({
          where: { role: "bank", entry: { date: { gte: firstDate, lte: asOf } } },
          select: { entryId: true, side: true, amountCents: true, entry: { select: { date: true } } },
        }),
        tx.journalEntry.findMany({
          where: { date: { lte: asOf } }, orderBy: [{ date: "desc" }, { id: "desc" }], take: 5,
          select: { number: true, event: true, memo: true, date: true, reversesId: true, lines: { select: { role: true, side: true, amountCents: true } } },
        }),
      ]);

      const cashByEntry = new Map<number, { date: Date; amount: number }>();
      for (const line of bankLines) {
        const entry = cashByEntry.get(line.entryId) ?? { date: line.entry.date, amount: 0 };
        entry.amount += debit(line.side, line.amountCents);
        cashByEntry.set(line.entryId, entry);
      }
      function measureCash(start: number, end: number) {
        let moneyInCents = 0;
        let moneyOutCents = 0;
        for (const { date, amount } of cashByEntry.values()) {
          if (+date < start || +date >= end) continue;
          moneyInCents += Math.max(0, amount);
          moneyOutCents += Math.max(0, -amount);
        }
        return { moneyInCents, moneyOutCents };
      }
      const apAt = (date: Date) => summarize(ap.bills, ap.effects, date);
      const arAt = (date: Date) => summarize(ar.invoices, ar.effects, date);
      const sumEffects = (effects: Accounts["effects"], end: number) =>
        effects.reduce((sum, { date, cents }) => sum + (+date < end ? cents : 0), 0);
      const inventoryBase = openingInventory.reduce((sum, line) => sum + debit(line.side, line._sum.amountCents ?? 0), 0);
      function makeWindow({ start, end }: typeof ranges.current, payable: ReturnType<typeof apAt>): OverviewWindow {
        const receivable = arAt(cutoff(end));
        const inventoryCents = inventoryLines.reduce((sum, line) =>
          sum + (+line.entry.date < end ? debit(line.side, line.amountCents) : 0), inventoryBase);
        const series: OverviewWindow["series"] = [];
        const interval = (period === "7d" ? 1 : 7) * DAY;
        for (let from = start; from < end; from += interval) {
          const until = Math.min(from + interval, end);
          series.push({
            from: dateLabel(from), through: dateLabel(until - DAY), ...measureCash(from, until),
            netPositionCents: sumEffects(ar.effects, until) - sumEffects(ap.effects, until),
          });
        }
        return {
          from: dateLabel(start), through: dateLabel(end - DAY), ...measureCash(start, end),
          payableCents: payable.total, receivableCents: receivable.total, inventoryCents,
          overduePayableCents: payable.overdue, overdueReceivableCents: receivable.overdue,
          apAging: payable.aging, arAging: receivable.aging, series,
        };
      }
      const currentPayables = apAt(asOf);
      const vendors = new Map(ap.vendors.map(({ id, name }) => [id, name]));
      return {
        period,
        current: makeWindow(ranges.current, currentPayables),
        previous: makeWindow(ranges.previous, apAt(cutoff(ranges.previous.end))),
        dueThisWeek: ap.bills.flatMap((bill) => {
          const openCents = currentPayables.balances.get(bill.id) ?? 0;
          if (openCents <= 0 || agingBucket(bill.dueDate, asOf) !== "current" || +bill.dueDate > +asOf + 7 * DAY) return [];
          return [{ id: bill.id, number: bill.number, vendor: vendors.get(bill.vendorId ?? -1) ?? null, dueDate: bill.dueDate.toISOString(), openCents }];
        }),
        recent: recent.map(({ number, event, memo, date, reversesId, lines }) => {
          const name = EVENTS[event.replace(/_REVERSAL$/, "") as EventType]?.label ?? event;
          const balance = (roles: string[]) => lines.reduce((sum, line) => sum + (roles.includes(line.role) ? debit(line.side, line.amountCents) : 0), 0);
          return {
            number, label: reversesId ? `Reversal · ${name}` : name, memo, date: date.toISOString(),
            amountCents: balance(["bank"]) || balance(["receivable", "payable"]) || balance([...INVENTORY_ROLES]),
          };
        }),
      };
    }, { isolationLevel: "RepeatableRead", maxWait: 10_000, timeout: 30_000 });
  });
}
