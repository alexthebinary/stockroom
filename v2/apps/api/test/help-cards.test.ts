import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HELP_PAGES } from "../src/ai/help";
import { HELP_CARDS } from "../src/ai/helpCards";
import { fingerprints, sourcePages } from "../src/ai/helpReview";
import { isScreenQuestion, SCREEN_GUIDES, screenGuide } from "../src/ai/screenGuides";

const reviewed = JSON.parse(readFileSync(resolve(import.meta.dirname, "help-reviewed.json"), "utf8")) as Record<string, string>;

describe("quick answers stay in step with the help pages", () => {
  it("every help page changed since its quick answers were reviewed is flagged", () => {
    const stale = Object.entries(fingerprints()).filter(([page, print]) => reviewed[page] !== print).map(([page]) => {
      const cards = HELP_CARDS.filter((card) => card.source === page).map((card) => card.id);
      const guides = SCREEN_GUIDES.filter((guide) => guide.source === page).map((guide) => guide.name);
      return `${page}.md (cards: ${cards.join(", ") || "none"}; screens: ${guides.join(", ") || "none"})`;
    });
    expect(stale, `These help pages changed. Check the listed quick answers in src/ai/helpCards.ts and screen guides in src/ai/screenGuides.ts still match them, then run: npm run help:stamp -w @pi/api`).toEqual([]);
  });
  it("every help page a person uses has quick answers, except the step-by-step test guides", () => {
    const covered = new Set(sourcePages());
    const uncovered = HELP_PAGES.filter((page) => !covered.has(page) && !page.endsWith("-test-guide"));
    expect(uncovered).toEqual([]);
  });
  it("each card's hold buttons appear on its source page", () => {
    // A card that names a button its page no longer has is out of date.
    for (const card of HELP_CARDS) {
      const text = readFileSync(resolve(import.meta.dirname, `../../../docs/help/${card.source}.md`), "utf8").replace(/\*\*/g, "");
      for (const control of card.answer.match(/Hold to [a-z ]+?(?=[.,]| (?:to|and|or|on|while)\b)/g) ?? []) {
        expect(text, `${card.id} names "${control}"`).toContain(control);
      }
    }
  });
});

describe("screen guides", () => {
  it.each([
    ["What should I do on this screen?", true],
    ["what can I do here", true],
    ["What is this page for?", true],
    ["Explain this screen", true],
    ["Where am I?", true],
    ["How do I add an item on this page?", false],
    ["How do I receive a delivery?", false],
    ["what is this invoice total", false],
  ])("%s is a screen question: %s", (question, expected) => {
    expect(isScreenQuestion(question)).toBe(expected);
  });
  it("covers every screen route in the app", () => {
    const app = readFileSync(resolve(import.meta.dirname, "../../web/src/App.tsx"), "utf8");
    const routes = [...app.matchAll(/<Route path="([^"*]+)"/g)].map((match) => match[1]!.replace(/:id\b/g, "7").replace(/:number\b/g, "ADJ-00001"));
    expect(routes.length).toBeGreaterThan(20);
    for (const route of routes) expect(screenGuide(route), route).toBeDefined();
  });
  it("tells tabs of one page apart", () => {
    expect(screenGuide("/settings?tab=channels")?.name).toBe("Sales channels");
    expect(screenGuide("/settings")?.name).toBe("Settings");
    expect(screenGuide("/items?tab=transfers")?.name).toBe("Transfers");
    expect(screenGuide("/items")?.name).toBe("Stock");
    expect(screenGuide("/sales/orders/new")?.name).toBe("New sales order");
    expect(screenGuide("/sales/orders/12")?.name).toBe("Sales order");
    expect(screenGuide("/sales/invoices/3/return")?.name).toBe("Customer return");
  });
  it("keeps each guide short and plain", () => {
    for (const guide of SCREEN_GUIDES) {
      expect(guide.answer.length, guide.name).toBeLessThan(420);
      expect(guide.answer).not.toMatch(/[*#`]/);
    }
  });
});
