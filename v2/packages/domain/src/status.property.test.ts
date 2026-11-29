/** Invariant: serial units move only along MACHINES.serialUnit, including IN_TRANSIT. */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { assertTransition, MACHINES, SERIAL_STATES, type Machine, type SerialState } from "./status";

const serialEdges = MACHINES.serialUnit.edges;
const machines = Object.keys(MACHINES) as Machine[];

function legal(from: string, to: string): boolean {
  return (serialEdges[from as SerialState] as readonly string[] | undefined)?.includes(to) ?? false;
}

describe("serial unit transitions", () => {
  it("declares only the four serial states and starts held", () => {
    expect(MACHINES.serialUnit.initial).toBe("HELD");
    expect(Object.keys(serialEdges).sort()).toEqual([...SERIAL_STATES].sort());
    for (const targets of Object.values(serialEdges)) {
      for (const target of targets) expect(SERIAL_STATES).toContain(target);
    }
  });

  it("assertTransition agrees with the serial edge table", () => {
    fc.assert(
      fc.property(fc.constantFrom(...SERIAL_STATES), fc.constantFrom(...SERIAL_STATES), (from, to) => {
        if (legal(from, to)) {
          expect(() => assertTransition("serialUnit", from, to)).not.toThrow();
          return;
        }
        try {
          assertTransition("serialUnit", from, to);
          expect.fail(`${from} -> ${to} should be illegal`);
        } catch (error) {
          expect((error as { status?: number }).status).toBe(409);
        }
      }),
      { numRuns: 1000 },
    );
  });

  it("walks only legal serial edges and can sit in transit", () => {
    let sawTransit = false;
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...SERIAL_STATES), { minLength: 20, maxLength: 20 }), (targets) => {
        let state: SerialState = "HELD";
        for (const target of targets) {
          if (legal(state, target)) {
            expect(() => assertTransition("serialUnit", state, target)).not.toThrow();
            state = target;
          } else {
            expect(() => assertTransition("serialUnit", state, target)).toThrow();
          }
          expect(SERIAL_STATES).toContain(state);
          if (state === "IN_TRANSIT") sawTransit = true;
        }
      }),
      { numRuns: 1000 },
    );
    expect(sawTransit, "the random walks should mention IN_TRANSIT").toBe(true);
  });

  it("names the IN_TRANSIT edges", () => {
    expect(() => assertTransition("serialUnit", "IN_STOCK", "IN_TRANSIT")).not.toThrow();
    expect(() => assertTransition("serialUnit", "IN_TRANSIT", "IN_STOCK")).not.toThrow();
    expect(() => assertTransition("serialUnit", "HELD", "IN_STOCK")).not.toThrow();
    expect(() => assertTransition("serialUnit", "IN_STOCK", "HELD")).not.toThrow();
    expect(() => assertTransition("serialUnit", "IN_STOCK", "RETURNED")).not.toThrow();
    for (const [from, to] of [
      ["HELD", "IN_TRANSIT"],
      ["IN_TRANSIT", "HELD"],
      ["IN_TRANSIT", "RETURNED"],
      ["RETURNED", "IN_TRANSIT"],
      ["IN_TRANSIT", "IN_TRANSIT"],
      ["RETURNED", "IN_STOCK"],
    ] as const) {
      expect(() => assertTransition("serialUnit", from, to)).toThrow();
    }
  });

  it("every declared machine edge is exactly what assertTransition allows", () => {
    fc.assert(
      fc.property(fc.constantFrom(...machines), (machine) => {
        const edges = MACHINES[machine].edges as Record<string, readonly string[]>;
        for (const [from, targets] of Object.entries(edges)) {
          for (const to of targets) expect(() => assertTransition(machine, from, to)).not.toThrow();
          expect(() => assertTransition(machine, from, `NOT_${from}`)).toThrow();
        }
      }),
      { numRuns: 200 },
    );
  });
});
