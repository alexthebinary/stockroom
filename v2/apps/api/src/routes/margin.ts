import type { FastifyInstance } from "fastify";
import type { Deps } from "../app";

type MarginSource = {
  id: number;
  sku: string;
  name: string;
  brand: string | null;
  category: string | null;
  priceCents: number | null;
  lastCostCents: number;
  qty: number | null;
  valueCents: number | null;
};

function percent(amount: number | null, base: number | null) {
  return amount == null || base == null || base === 0 ? null : Math.round((amount * 1000) / base) / 10;
}

export function registerMargin(app: FastifyInstance, { db }: Deps) {
  app.get("/api/reports/margin", async () => {
    // Read the last cost and the pool in one snapshot, even while stock is being received.
    const items = await db.$queryRaw<MarginSource[]>`
      SELECT i.id, i.sku, i.name, i.brand, i.category, i."priceCents", i."lastCostCents", p.qty, p."valueCents"
      FROM "Item" i
      LEFT JOIN "CostPool" p ON p."itemId" = i.id
      WHERE i."isActive" AND NOT i."isBundle"
      ORDER BY i.sku
    `;
    return {
      rows: items.map(({ id, sku, name, brand, category, priceCents, lastCostCents, qty, valueCents }) => {
        const avgCostCents = qty != null && qty > 0 && valueCents != null ? Math.round(valueCents / qty) : null;
        const marginCents = priceCents == null ? null : priceCents - (avgCostCents ?? lastCostCents);
        const driftCents = avgCostCents == null ? null : lastCostCents - avgCostCents;
        return {
          item: { id, sku, name, brand, category },
          priceCents,
          avgCostCents,
          lastCostCents,
          marginCents,
          marginPct: percent(marginCents, priceCents),
          driftCents,
          driftPct: percent(driftCents, avgCostCents),
        };
      }),
    };
  });
}
