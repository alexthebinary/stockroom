/**
 * One-shot bulk edits. Integer cents only. A pipeline threads the price each
 * step produces into the next; the stored price only seeds the first step.
 * A skip drops every field change for that item — the row is left untouched
 * and the preview says why.
 */

export type TransformInput = {
  id: string;
  name: string;
  brand: string | null;
  category: string | null;
  modelNumber: string | null;
  priceCents: number | null;
  avgCostCents: number | null;
  lastCostCents: number | null;
};

export type Basis = "avg" | "last";

export type Transform =
  | { kind: "markup"; pct: number; basis: Basis }
  | { kind: "margin"; pct: number; basis: Basis }
  | { kind: "adjust"; pct: number }
  | { kind: "adjust"; amountCents: number }
  | { kind: "round"; to: ".99" | ".95" | ".00" | "0.05"; dir: "up" | "nearest" | "down" }
  | {
      kind: "set";
      field: "brand" | "category" | "defaultVendor" | "reorderPoint" | "reorderQty" | "active";
      value: string | number | boolean | null;
    }
  | {
      kind: "replace";
      field: "name" | "brand" | "category" | "modelNumber";
      find: string;
      replace: string;
      matchCase?: boolean;
      wholeCell?: boolean;
    };

export type TransformResult = {
  id: string;
  fields: Partial<{
    priceCents: number;
    name: string;
    brand: string | null;
    category: string | null;
    modelNumber: string | null;
    defaultVendor: string | null;
    reorderPoint: number | null;
    reorderQty: number | null;
    active: boolean;
  }>;
  skipped?: string;
  flags?: string[];
};

type TextField = "name" | "brand" | "category" | "modelNumber";
type RoundTo = ".99" | ".95" | ".00" | "0.05";
type RoundDir = "up" | "nearest" | "down";
type Fields = TransformResult["fields"];

type Working = {
  priceCents: number | null;
  name: string;
  brand: string | null;
  category: string | null;
  modelNumber: string | null;
};

type StepOutcome = {
  skipped?: string;
  priceCents?: number;
  fields?: Fields;
  flags?: string[];
};

const REPLACE_FIELDS = new Set<string>(["name", "brand", "category", "modelNumber"]);

/** Half-up on cents, as Math.floor(x + 0.5). Exact for integer results. */
function roundHalfUp(value: number): number {
  return Math.floor(value + 0.5);
}

function priceFromCost(
  costs: Pick<TransformInput, "avgCostCents" | "lastCostCents">,
  step: Extract<Transform, { kind: "markup" | "margin" }>,
): StepOutcome {
  const cost = step.basis === "avg" ? costs.avgCostCents : costs.lastCostCents;
  if (cost == null || cost === 0) return { skipped: "no cost" };
  const price = step.kind === "markup"
    ? roundHalfUp(cost * (1 + step.pct / 100))
    : roundHalfUp(cost / (1 - step.pct / 100));
  const flags = step.kind === "markup" && price < cost ? ["below_cost"] : undefined;
  return { priceCents: price, ...(flags ? { flags } : {}) };
}

function adjust(price: number | null, step: Extract<Transform, { kind: "adjust" }>): StepOutcome {
  if (price == null) return { skipped: "no price" };
  const next = "pct" in step
    ? roundHalfUp(price * (1 + step.pct / 100))
    : roundHalfUp(price + step.amountCents);
  if (next < 0) return { skipped: "negative price" };
  if (next === 0) return { skipped: "would be free" };
  return { priceCents: next };
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/** up / down candidates. `.99` down never goes below 99 cents. */
function roundTargets(cents: number, to: RoundTo): { up: number; down: number } {
  if (to === "0.05") {
    const rem = mod(cents, 5);
    const down = cents - rem;
    return { down, up: rem === 0 ? cents : down + 5 };
  }
  const ending = to === ".99" ? 99 : to === ".95" ? 95 : 0;
  const rem = mod(cents, 100);
  const at = cents - rem + ending;
  let down: number;
  let up: number;
  if (cents > at) {
    down = at;
    up = at + 100;
  } else if (cents === at) {
    down = at;
    up = at;
  } else {
    down = at - 100;
    up = at;
  }
  if (to === ".99" && down < 99) down = 99;
  return { up, down };
}

function choose(cents: number, up: number, down: number, dir: RoundDir): number {
  if (dir === "up") return up;
  if (dir === "down") return down;
  return Math.abs(up - cents) <= Math.abs(down - cents) ? up : down;
}

function roundPrice(price: number | null, to: RoundTo, dir: RoundDir): StepOutcome {
  if (price == null) return { skipped: "no price" };
  const { up, down } = roundTargets(price, to);
  const next = choose(price, up, down, dir);
  if (next < 0) return { skipped: "negative price" };
  if (next === 0) return { skipped: "would be free" };
  return { priceCents: next };
}

function setField(step: Extract<Transform, { kind: "set" }>): StepOutcome {
  const { field, value } = step;
  if (field === "brand" || field === "category" || field === "defaultVendor") {
    return { fields: { [field]: value as string | null } };
  }
  if (field === "reorderPoint" || field === "reorderQty") {
    return { fields: { [field]: value as number | null } };
  }
  return { fields: { active: value as boolean } };
}

/** Literal replace. String split, not RegExp, so "." and "$&" stay characters. */
function replaceLiteral(text: string, find: string, replacement: string, matchCase: boolean): string {
  if (find === "") return text;
  if (matchCase) return text.split(find).join(replacement);
  const hay = text.toLowerCase();
  const needle = find.toLowerCase();
  let out = "";
  let i = 0;
  while (i < text.length) {
    const at = hay.indexOf(needle, i);
    if (at < 0) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, at) + replacement;
    i = at + needle.length;
  }
  return out;
}

function readText(ctx: Working, field: TextField): string | null {
  return ctx[field];
}

function replaceField(ctx: Working, step: Extract<Transform, { kind: "replace" }>): StepOutcome {
  if (!REPLACE_FIELDS.has(step.field)) throw new RangeError(`replace cannot target ${step.field}`);
  const current = readText(ctx, step.field);
  if (current == null) return {};
  const matchCase = step.matchCase === true;
  let next: string;
  if (step.wholeCell === true) {
    const trimmed = current.trim();
    const eq = matchCase ? trimmed === step.find : trimmed.toLowerCase() === step.find.toLowerCase();
    if (!eq) return {};
    next = step.replace;
  } else {
    next = replaceLiteral(current, step.find, step.replace, matchCase);
    if (next === current) return {};
  }
  if (next.trim() === "") {
    if (step.field === "name") return { skipped: "name would be empty" };
    return { fields: { [step.field]: null } };
  }
  return { fields: { [step.field]: next } };
}

function validate(step: Transform): void {
  if (step.kind === "margin" && !(step.pct >= 0 && step.pct < 100)) {
    throw new RangeError("margin pct must be >= 0 and < 100");
  }
  if (step.kind === "replace" && !REPLACE_FIELDS.has(step.field)) {
    throw new RangeError(`replace cannot target ${step.field}`);
  }
}

function runStep(
  ctx: Working,
  costs: Pick<TransformInput, "avgCostCents" | "lastCostCents">,
  step: Transform,
): StepOutcome {
  switch (step.kind) {
    case "markup":
    case "margin":
      return priceFromCost(costs, step);
    case "adjust":
      return adjust(ctx.priceCents, step);
    case "round":
      return roundPrice(ctx.priceCents, step.to, step.dir);
    case "set":
      return setField(step);
    case "replace":
      return replaceField(ctx, step);
  }
}

function applyWorking(ctx: Working, fields: Fields): void {
  if (fields.priceCents !== undefined) ctx.priceCents = fields.priceCents;
  if (fields.name !== undefined) ctx.name = fields.name;
  if ("brand" in fields) ctx.brand = fields.brand ?? null;
  if ("category" in fields) ctx.category = fields.category ?? null;
  if ("modelNumber" in fields) ctx.modelNumber = fields.modelNumber ?? null;
}

function applyToItem(item: TransformInput, steps: Transform[]): TransformResult {
  const ctx: Working = {
    priceCents: item.priceCents,
    name: item.name,
    brand: item.brand,
    category: item.category,
    modelNumber: item.modelNumber,
  };
  const costs = { avgCostCents: item.avgCostCents, lastCostCents: item.lastCostCents };
  const fields: Fields = {};
  const flags: string[] = [];

  for (const step of steps) {
    const outcome = runStep(ctx, costs, step);
    if (outcome.skipped) {
      const skipped: TransformResult = { id: item.id, fields: {}, skipped: outcome.skipped };
      if (flags.length) skipped.flags = flags;
      return skipped;
    }
    if (outcome.priceCents !== undefined) fields.priceCents = outcome.priceCents;
    if (outcome.fields) Object.assign(fields, outcome.fields);
    if (outcome.flags) {
      for (const flag of outcome.flags) if (!flags.includes(flag)) flags.push(flag);
    }
    applyWorking(ctx, fields);
  }

  const result: TransformResult = { id: item.id, fields };
  if (flags.length) result.flags = flags;
  return result;
}

export function applyTransform(items: TransformInput[], t: Transform | Transform[]): TransformResult[] {
  const steps = Array.isArray(t) ? t : [t];
  for (const step of steps) validate(step);
  return items.map((item) => applyToItem(item, steps));
}
