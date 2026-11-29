/** Invariant: every journal entry postEntry writes has debits equal to credits. */
import { BUILTIN_DOCUMENTS, EVENTS, planEntry, REQUIRED_DIMENSION, type AmountLine, type EventType, type Role } from "@pi/domain";
import { describe, expect, it } from "vitest";
import { inTx } from "../../src/db";
import { postEntry } from "../../src/ledger";
import { resetDb, testDb } from "../helpers";

function dims(role: Role): Pick<AmountLine, "itemId" | "vendorId" | "customerId"> {
  const need = REQUIRED_DIMENSION[role];
  if (need === "itemId") return { itemId: 1 };
  if (need === "vendorId") return { vendorId: 1 };
  if (need === "customerId") return { customerId: 1 };
  return {};
}

function positive(n: number | undefined): number {
  return Math.max(1, Math.abs(n ?? 1));
}

function eventRoles(event: EventType): { role: Role; side: "DEBIT" | "CREDIT" }[] {
  const sides = EVENTS[event].sides as Partial<Record<Role, "DEBIT" | "CREDIT">>;
  return (Object.keys(sides) as Role[]).map((role) => ({ role, side: sides[role]! }));
}

function balancedLines(event: EventType, raw: number[], slackIndex: number): AmountLine[] {
  const roles = eventRoles(event);
  const oneSided = roles.every((entry) => entry.side === roles[0]?.side);
  if (oneSided) {
    const role = roles[Math.abs(slackIndex) % roles.length]!.role;
    const amount = positive(raw[0]);
    return [
      { role, amountCents: amount, ...dims(role) },
      { role, amountCents: -amount, ...dims(role) },
    ];
  }
  const slackAt = Math.abs(slackIndex) % roles.length;
  const slack = roles[slackAt]!;
  let net = 0;
  const lines: AmountLine[] = [];
  let cursor = 0;
  for (let i = 0; i < roles.length; i++) {
    if (i === slackAt) continue;
    const { role, side } = roles[i]!;
    const amount = positive(raw[cursor]);
    cursor += 1;
    net += side === "DEBIT" ? amount : -amount;
    lines.push({ role, amountCents: amount, ...dims(role) });
  }
  const slackAmount = slack.side === "DEBIT" ? -net : net;
  lines.push({ role: slack.role, amountCents: slackAmount, ...dims(slack.role) });
  return lines;
}

const RUNS = Number(process.env.PI_PROPERTY_RUNS ?? 1000);
const posting = (Object.keys(EVENTS) as EventType[]).filter(
  (event) => BUILTIN_DOCUMENTS[event].class === "POSTING" && eventRoles(event).length > 0,
);
const date = new Date("2026-11-29T00:00:00Z");

describe("posted entries balance", () => {
  it(`writes ${RUNS} balanced entries and refuses a non-posting document`, async () => {
    const db = await resetDb();
    const before = await db.journalEntry.count();
    await expect(inTx(db, (tx) => postEntry(tx, {
      event: "WAREHOUSE_RECEIPT",
      date,
      sourceType: "PROP",
      sourceId: 0,
      actor: "prop",
      lines: [],
    }))).rejects.toThrow(/NON_POSTING/);
    expect(await db.journalEntry.count()).toBe(before);

    for (let i = 0; i < RUNS; i++) {
      const event = posting[i % posting.length]!;
      const lines = balancedLines(event, Array.from({ length: 12 }, (_, n) => (i + 1) * (n + 1)), i);
      expect(planEntry(event, lines).length).toBeGreaterThan(0);
      const entry = await inTx(db, (tx) => postEntry(tx, {
        event,
        date,
        sourceType: "PROP",
        sourceId: i + 1,
        actor: "prop",
        lines,
      }));
      expect(entry, event).not.toBeNull();
    }

    const entries = await testDb().journalEntry.findMany({ include: { lines: true } });
    expect(entries).toHaveLength(RUNS);
    let debits = 0;
    let credits = 0;
    for (const entry of entries) {
      const dr = entry.lines.filter((line) => line.side === "DEBIT").reduce((sum, line) => sum + line.amountCents, 0);
      const cr = entry.lines.filter((line) => line.side === "CREDIT").reduce((sum, line) => sum + line.amountCents, 0);
      expect(dr, entry.event).toBe(cr);
      expect(dr).toBeGreaterThan(0);
      debits += dr;
      credits += cr;
    }
    expect(debits).toBe(credits);
    expect(debits).toBeGreaterThan(0);
  }, 120_000);
});
