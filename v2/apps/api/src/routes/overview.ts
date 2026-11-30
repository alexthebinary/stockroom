import { DEFAULT_ROLE_ACCOUNTS, EVENTS, INVENTORY_ROLES, OVERVIEW_PERIODS, type EventType, type Overview, type OverviewPeriod, type OverviewWindow } from "@pi/domain";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AGING_BUCKETS, DAY } from "../aging";
import { overviewAging } from "../aging-history";
import type { Deps } from "../app";
import { Prisma, type Tx } from "../db";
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
const debit = (side: string, cents: number) => side === "DEBIT" ? cents : -cents;
const emptyAging = (): OverviewWindow["apAging"] => ({ current: 0, "1-30": 0, "31-60": 0, "61-90": 0, "90+": 0 });

type LedgerDay = {
  day: Date | null;
  payable: bigint;
  receivable: bigint;
  inventory: bigint;
  moneyIn: bigint;
  moneyOut: bigint;
};

/** One opening row, then one row per active day across the two windows. */
function ledgerDays(tx: Tx, firstDate: Date, endDate: Date) {
  return tx.$queryRaw<LedgerDay[]>`
    WITH lines AS (
      SELECT e.id, e.date, l.role,
        CASE WHEN l.side = 'DEBIT' THEN l."amountCents" ELSE -l."amountCents" END AS cents,
        l.role IN (${Prisma.join(INVENTORY_ROLES)}) OR l."accountId" = (
          SELECT id FROM "Account" WHERE code = ${DEFAULT_ROLE_ACCOUNTS.inventoryOnHand}
        ) AS is_inventory
      FROM "JournalEntry" e JOIN "JournalLine" l ON l."entryId" = e.id
      WHERE e.date < ${endDate}
    ), entries AS (
      SELECT CASE WHEN date >= ${firstDate} THEN date_trunc('day', date) END AS day,
        -SUM(cents) FILTER (WHERE role = 'payable') AS payable,
        SUM(cents) FILTER (WHERE role = 'receivable') AS receivable,
        SUM(cents) FILTER (WHERE is_inventory) AS inventory,
        SUM(cents) FILTER (WHERE role = 'bank' AND date >= ${firstDate}) AS bank
      FROM lines
      WHERE role IN ('payable', 'receivable') OR is_inventory OR (role = 'bank' AND date >= ${firstDate})
      -- Net bank lines per entry before deciding whether cash came in or went out.
      -- All activity before the first day shares one opening group.
      GROUP BY 1, CASE WHEN date >= ${firstDate} THEN id END
    )
    SELECT day,
      COALESCE(SUM(payable), 0)::bigint AS payable,
      COALESCE(SUM(receivable), 0)::bigint AS receivable,
      COALESCE(SUM(inventory), 0)::bigint AS inventory,
      SUM(GREATEST(bank, 0))::bigint AS "moneyIn",
      SUM(GREATEST(-bank, 0))::bigint AS "moneyOut"
    FROM entries
    GROUP BY day
    ORDER BY day NULLS FIRST`;
}

export function registerOverview(app: FastifyInstance, { db }: Deps) {
  app.get("/api/overview", async (request): Promise<Overview> => {
    const { period } = parse(z.object({ period: z.enum(OVERVIEW_PERIODS).default("30d") }), request.query);
    const ranges = windows(period, Date.now());
    const asOf = cutoff(ranges.current.end);
    return db.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const days = await ledgerDays(tx, new Date(ranges.previous.start), new Date(ranges.current.end));
      const { aging, dueThisWeek, dueThisWeekCents } = await overviewAging(tx, cutoff(ranges.previous.end), asOf);
      const recent = await tx.journalEntry.findMany({
        where: { date: { lte: asOf } }, orderBy: [{ date: "desc" }, { id: "desc" }], take: 5,
        select: { number: true, event: true, memo: true, date: true, reversesId: true, lines: { select: { role: true, side: true, amountCents: true } } },
      });

      let cursor = 0;
      let payableCents = 0;
      let receivableCents = 0;
      let inventoryCents = 0;
      function advance(end: number) {
        let moneyInCents = 0;
        let moneyOutCents = 0;
        while (cursor < days.length) {
          const row = days[cursor]!;
          if (row.day !== null && +row.day >= end) break;
          payableCents += Number(row.payable);
          receivableCents += Number(row.receivable);
          inventoryCents += Number(row.inventory);
          moneyInCents += Number(row.moneyIn);
          moneyOutCents += Number(row.moneyOut);
          cursor++;
        }
        return { moneyInCents, moneyOutCents };
      }

      function makeWindow({ start, end }: typeof ranges.current, isCurrent: boolean): OverviewWindow {
        // Apply opening balances and any days between the two comparison windows.
        advance(start);
        let moneyInCents = 0;
        let moneyOutCents = 0;
        const series: OverviewWindow["series"] = [];
        const interval = (period === "7d" ? 1 : 7) * DAY;
        for (let from = start; from < end; from += interval) {
          const until = Math.min(from + interval, end);
          const cash = advance(until);
          moneyInCents += cash.moneyInCents;
          moneyOutCents += cash.moneyOutCents;
          series.push({
            from: dateLabel(from), through: dateLabel(until - DAY), ...cash,
            netPositionCents: receivableCents - payableCents,
          });
        }

        const apAging = emptyAging();
        const arAging = emptyAging();
        for (const row of aging) {
          if (row.isCurrent === isCurrent) (row.role === "payable" ? apAging : arAging)[row.bucket] = row.cents;
        }
        const overdue = (buckets: typeof apAging) => AGING_BUCKETS.slice(1).reduce((sum, bucket) => sum + buckets[bucket], 0);
        return {
          from: dateLabel(start), through: dateLabel(end - DAY), moneyInCents, moneyOutCents,
          payableCents, receivableCents, inventoryCents,
          overduePayableCents: overdue(apAging), overdueReceivableCents: overdue(arAging), apAging, arAging, series,
        };
      }
      const previous = makeWindow(ranges.previous, false);
      const current = makeWindow(ranges.current, true);
      return {
        period, current, previous, dueThisWeek, dueThisWeekCents,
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
