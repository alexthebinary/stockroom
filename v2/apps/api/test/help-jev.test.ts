import { describe, expect, it } from "vitest";
import { HELP_CARDS } from "../src/ai/helpCards";
import { createJevHelp, MIN_CONFIDENCE } from "../src/ai/jev";
import { SCREENS } from "../src/ai/help";

const answering = (choice: string, confidence: number): typeof fetch =>
  (async () => new Response(JSON.stringify({ model: "jev-1", answers: { topic: { type: "choice", choice, confidence, probabilities: {} } }, usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200 })) as typeof fetch;

describe("instant help cards", () => {
  it("every card has a unique id, a short plain answer and a real screen", () => {
    expect(new Set(HELP_CARDS.map((c) => c.id)).size).toBe(HELP_CARDS.length);
    for (const card of HELP_CARDS) {
      expect(card.answer.length).toBeLessThan(420);
      expect(card.answer).not.toMatch(/[*#`]/);
      if (card.screen) expect(Object.keys(SCREENS)).toContain(card.screen);
    }
  });
  it.each([
    ["pay_bill", "how do I pay a bill", "/bills?tab=unpaid"],
    ["receivables_aging", "where are overdue customer invoices", "/sales/invoices?tab=unpaid"],
  ])("links the %s card to its unpaid tab", async (id, question, destination) => {
    const jev = createJevHelp("k", answering(id, 0.95));
    const result = await jev(question, "/");
    expect(result?.reply).toBe(HELP_CARDS.find((c) => c.id === id)!.answer);
    expect(result?.navigate?.to).toBe(destination);
    expect(result?.unanswered).toBe(false);
  });
  it("falls through on none, low confidence, an unknown card, an HTTP error and a network failure", async () => {
    expect(await createJevHelp("k", answering("none", 0.99))("q", "/")).toBeNull();
    expect(await createJevHelp("k", answering("pay_bill", MIN_CONFIDENCE - 0.01))("q", "/")).toBeNull();
    expect(await createJevHelp("k", answering("made_up", 0.99))("q", "/")).toBeNull();
    expect(await createJevHelp("k", (async () => new Response("no", { status: 500 })) as typeof fetch)("q", "/")).toBeNull();
    expect(await createJevHelp("k", (async () => { throw new Error("offline"); }) as typeof fetch)("q", "/")).toBeNull();
  });
});
