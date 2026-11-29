/** Invariant: every journal entry balances — debits equal credits. */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Role } from "./accounts";
import { assertBalanced, BUILTIN_DOCUMENTS, EVENTS, planEntry, REQUIRED_DIMENSION, type AmountLine, type EventType } from "./posting";

const events = Object.keys(EVENTS) as EventType[];
const cents = { min: -1_000_000, max: 1_000_000 };
const positiveCents = { min: 1, max: 1_000_000 };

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

function postingEvents(): EventType[] {
  return events.filter((event) => BUILTIN_DOCUMENTS[event].class === "POSTING" && eventRoles(event).length > 0);
}

/** One slack role, signed so the natural sides balance. A one-sided event is an equal flipped pair. */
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

function totals(lines: { side: string; amountCents: number }[]) {
  const debits = lines.filter((line) => line.side === "DEBIT").reduce((sum, line) => sum + line.amountCents, 0);
  const credits = lines.filter((line) => line.side === "CREDIT").reduce((sum, line) => sum + line.amountCents, 0);
  return { debits, credits };
}

function accepted(event: EventType, lines: AmountLine[]) {
  try {
    return planEntry(event, lines);
  } catch {
    return null;
  }
}

describe("planEntry balances", () => {
  it("accepts only balanced lines whose required dimensions are present", () => {
    const arbitrary = fc.constantFrom(...events).chain((event) => {
      const roles = eventRoles(event).map((entry) => entry.role);
      if (roles.length === 0) return fc.constant({ event, lines: [] as AmountLine[] });
      return fc
        .array(
          fc.record({
            role: fc.constantFrom(...roles),
            amountCents: fc.integer(cents),
            itemId: fc.option(fc.integer({ min: 1, max: 9 }), { nil: undefined }),
            vendorId: fc.option(fc.integer({ min: 1, max: 9 }), { nil: undefined }),
            customerId: fc.option(fc.integer({ min: 1, max: 9 }), { nil: undefined }),
          }),
          { maxLength: 8 },
        )
        .map((lines) => ({ event, lines }));
    });
    fc.assert(
      fc.property(arbitrary, ({ event, lines }) => {
        const planned = accepted(event, lines);
        if (!planned) return;
        assertBalanced(planned);
        const { debits, credits } = totals(planned);
        expect(debits).toBe(credits);
        expect(debits).toBeGreaterThan(0);
        expect(credits).toBeGreaterThan(0);
        for (const line of planned) {
          expect(line.amountCents).toBeGreaterThan(0);
          const dimension = REQUIRED_DIMENSION[line.role];
          if (dimension) expect(line[dimension]).toEqual(expect.any(Number));
        }
      }),
      { numRuns: 1000 },
    );
  });

  it("builds a balanced entry for every posting event", () => {
    const reclass = planEntry("INVENTORY_RECLASSIFICATION", [
      { role: "inventoryOnHand", amountCents: 100, itemId: 1 },
      { role: "inventoryOnHand", amountCents: -100, itemId: 1 },
    ]);
    assertBalanced(reclass);
    expect(reclass).toEqual([
      { role: "inventoryOnHand", side: "DEBIT", amountCents: 100, itemId: 1 },
      { role: "inventoryOnHand", side: "CREDIT", amountCents: 100, itemId: 1 },
    ]);

    const posting = postingEvents();
    fc.assert(
      fc.property(
        fc.constantFrom(...posting),
        fc.array(fc.integer(positiveCents), { minLength: 12, maxLength: 12 }),
        fc.integer({ min: 0, max: 30 }),
        (event, amounts, slackIndex) => {
          const planned = planEntry(event, balancedLines(event, amounts, slackIndex));
          assertBalanced(planned);
          const { debits, credits } = totals(planned);
          expect(debits).toBe(credits);
          expect(debits).toBeGreaterThan(0);
          expect(credits).toBeGreaterThan(0);
          for (const line of planned) {
            expect(line.amountCents).toBeGreaterThan(0);
            const dimension = REQUIRED_DIMENSION[line.role];
            if (dimension) expect(line[dimension]).toBe(1);
          }
        },
      ),
      { numRuns: 1000 },
    );
  });

  it("a negative amount flips the side and keeps the absolute value", () => {
    fc.assert(
      fc.property(fc.integer(positiveCents), (amount) => {
        const planned = planEntry("BILL_PAYMENT", [
          { role: "payable", amountCents: -amount, vendorId: 1 },
          { role: "bank", amountCents: -amount },
        ]);
        expect(planned).toEqual([
          expect.objectContaining({ role: "payable", side: "CREDIT", amountCents: amount, vendorId: 1 }),
          expect.objectContaining({ role: "bank", side: "DEBIT", amountCents: amount }),
        ]);
        assertBalanced(planned);
        expect(totals(planned)).toEqual({ debits: amount, credits: amount });
      }),
      { numRuns: 1000 },
    );
  });
});
