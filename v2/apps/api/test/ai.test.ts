import { once } from "node:events";
import { createServer } from "node:http";
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClaudeReader, createReader, imageFromDataUrl, MODEL, type PackingSlip, type ParseClient, type Reader } from "../src/ai/reader";
import { client, ok, sampleCompany } from "./helpers";

const PIXEL = "data:image/png;base64,iVBORw0KGgo=";
const image = imageFromDataUrl(PIXEL)!;
const emptyLabel = { name: null, brand: null, sku: null, barcode: null, serial: null, modelNumber: null, packQty: null, confident: false };

function stubClient(respond: () => unknown) {
  const parse = vi.fn(async (_params: unknown) => respond());
  return { client: { beta: { messages: { parse } } } as unknown as ParseClient, parse };
}

describe("the Claude reader", () => {
  it("asks for structured output from the image, with server-side fallbacks on", async () => {
    const slip: PackingSlip = { vendorName: "Acme", poNumber: null, documentNumber: "PS-1", documentDate: null, isInvoice: false, lines: [] };
    const { client: c, parse } = stubClient(() => ({ stop_reason: "end_turn", parsed_output: slip, model: MODEL }));
    const result = await createClaudeReader(c).readPackingSlip(image);
    expect(result).toEqual({ ok: true, data: slip, model: MODEL });
    const params = (parse.mock.calls as unknown as Record<string, any>[][])[0]![0]!;
    expect(params.model).toBe("claude-opus-5-5");
    expect(params.betas).toContain("server-side-fallback-2026-07-01");
    expect(params.fallbacks).toBe("default");
    expect(params.output_config.format).toBeDefined();
    expect(params.thinking, "thinking is left at its default; effort controls depth").toBeUndefined();
    expect(params.messages[0].content[0]).toEqual({ type: "image", source: { type: "base64", media_type: "image/png", data: image.base64 } });
  });

  it("degrades to manual entry on a refusal, an unparseable answer, or an outage — never throws", async () => {
    const refused = await createClaudeReader(stubClient(() => ({ stop_reason: "refusal", parsed_output: null })).client).readLabel(image);
    expect(refused).toMatchObject({ ok: false, reason: "refused" });
    const unreadable = await createClaudeReader(stubClient(() => ({ stop_reason: "end_turn", parsed_output: null })).client).readLabel(image);
    expect(unreadable).toMatchObject({ ok: false, reason: "unreadable" });
    const down = await createClaudeReader(
      stubClient(() => {
        throw new Anthropic.APIConnectionError({ message: "offline" });
      }).client,
    ).readLabel(image);
    expect(down).toMatchObject({ ok: false, reason: "unavailable" });
  });

  it("accepts only image data URLs", () => {
    expect(imageFromDataUrl("data:application/pdf;base64,AAAA")).toBeNull();
    expect(imageFromDataUrl("https://example.com/a.png")).toBeNull();
  });
});

describe("reading a packing slip at the dock", () => {
  const fake = (slip: PackingSlip): Reader => ({
    readPackingSlip: async () => ({ ok: true, data: slip, model: MODEL }),
    readLabel: async () => ({ ok: true, data: { ...emptyLabel, serial: "SN-0042", barcode: "012345678912", productName: null, confident: true }, model: MODEL }),
  });

  it("matches the vendor, the PO and each line to our records, as a proposal", async () => {
    const c = await sampleCompany();
    const po = ok(await c.admin.post("/api/purchase-orders", { vendorId: c.ids.supplier, warehouseId: c.ids.warehouse, lines: [{ itemId: c.ids.widget, qtyOrdered: 2, unitCostCents: 50000 }] })).body;
    const reader = fake({
      vendorName: "SAMPLE SUPPLIER CO. INC",
      poNumber: po.number.replace("PO-", ""),
      documentNumber: "PS-778",
      documentDate: "2026-10-08",
      isInvoice: false,
      lines: [
        { vendorSku: null, barcode: "0012345678905", description: "Widget", quantity: 2, unitPrice: 499.5, serials: [], confident: true },
        { vendorSku: "SS-200", barcode: null, description: "Robot", quantity: 1, unitPrice: null, serials: ["SN-0001"], confident: true },
        { vendorSku: "ZZ-9", barcode: null, description: "Mystery", quantity: 1, unitPrice: null, serials: [], confident: false },
      ],
    });
    const clerk = client(c.profiles.clerk.id, reader);
    const read = ok(await clerk.post("/api/ai/read-slip", { image: PIXEL })).body;
    expect(read.vendor.id).toBe(c.ids.supplier);
    expect(read.po).toEqual({ id: po.id, number: po.number });
    expect(read.lines.map((l: { itemId: number | null; matchedBy: string | null; unitPriceCents: number | null }) => [l.itemId, l.matchedBy, l.unitPriceCents])).toEqual([
      [c.ids.widget, "BARCODE", 49950],
      [c.ids.robot, "VENDOR_SKU", null],
      [null, null, null],
    ]);
    const label = ok(await clerk.post("/api/ai/read-label", { image: PIXEL })).body;
    expect(label.label.serial).toBe("SN-0042");
    expect(label.match.itemId).toBe(c.ids.robot);
  });

  it("says so when no reader is configured, and refuses a non-image", async () => {
    const c = await sampleCompany();
    expect(ok(await c.clerk.get("/api/ai/status")).body).toEqual({ available: false, clarify: false });
    const withClarifier = client(c.profiles.clerk.id, null, { clarify: async () => ({ ok: false as const, reason: "error" as const }) });
    expect(ok(await withClarifier.get("/api/ai/status")).body).toEqual({ available: false, clarify: true });
    expect(ok(await c.clerk.post("/api/ai/read-slip", { image: PIXEL })).body).toEqual({ available: false });
    const withReader = client(c.profiles.clerk.id, fake({ vendorName: null, poNumber: null, documentNumber: null, documentDate: null, isInvoice: false, lines: [] }));
    expect((await withReader.post("/api/ai/read-slip", { image: "data:image/png;base64,***" })).status).toBe(400);
  });
});

describe("reading a product label with Workers AI", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("reports availability, prefers Workers AI for labels, and matches exact identifiers in order", async () => {
    const model = "@cf/meta/llama-3.2-11b-vision-instruct";
    const secret = "unit-test-label-secret";
    let text = "";
    const requests: { authorized: boolean; image: string; prompt: string }[] = [];
    const worker = createServer(async (request, response) => {
      if (request.method !== "POST" || request.url !== "/internal/ai/label") {
        response.writeHead(404).end();
        return;
      }
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const authorized = request.headers["x-ai-secret"] === secret;
      requests.push({ ...body, authorized });
      if (!authorized) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ text, model }));
    });
    worker.listen(0, "127.0.0.1");
    await once(worker, "listening");
    try {
      const address = worker.address();
      if (!address || typeof address === "string") throw new Error("Workers AI stub did not start");
      vi.stubEnv("AI_URL", `http://127.0.0.1:${address.port}/internal/ai/label`);
      vi.stubEnv("AI_SECRET", secret);
      vi.stubEnv("ANTHROPIC_API_KEY", undefined);

      const c = await sampleCompany();
      const workersOnly = client(c.profiles.clerk.id, createReader());
      expect(ok(await workersOnly.get("/api/ai/status")).body).toEqual({ available: true, packingSlip: false, clarify: false });
      expect(ok(await workersOnly.post("/api/ai/read-slip", { image: PIXEL })).body).toEqual({ available: false });

      vi.stubEnv("ANTHROPIC_API_KEY", "unit-test-claude-key");
      const reader = createReader();
      expect(reader?.readPackingSlip).toBeTypeOf("function");
      const clerk = client(c.profiles.clerk.id, reader);
      const read = async (output: string) => {
        text = output;
        return ok(await clerk.post("/api/ai/read-label", { image: PIXEL, vendorId: c.ids.supplier })).body;
      };

      const label = { ...emptyLabel, name: "Widget", brand: "Acme", sku: "sample-robot", barcode: "0012345678905", modelNumber: "SAMPLE-WIDGET-OB", packQty: 6, confident: true };
      const fenced = ["Printed label (in the form {key: value}):", "```json", JSON.stringify(label), "```", "End."].join("\n");
      expect(await read(fenced)).toMatchObject({
        ok: true,
        model,
        label,
        match: { via: "BARCODE", itemId: c.ids.widget, item: { name: "Sample Widget", trackingMode: "NONE" } },
      });
      expect(requests[0]).toMatchObject({ authorized: true, image: PIXEL, prompt: expect.stringContaining("JSON") });

      // A printed barcode that happens to equal a SKU, and a vendor SKU, must
      // not take priority over the exact printed item SKU or model number.
      expect(await read(JSON.stringify({ ...label, barcode: "SAMPLE-ROBOT", sku: " sample-widget " }))).toMatchObject({
        match: { via: "SKU", itemId: c.ids.widget },
      });
      expect(await read(JSON.stringify({ ...label, barcode: "SS-100", sku: "SS-200", modelNumber: "012345678912" }))).toMatchObject({
        match: { via: "BARCODE", itemId: c.ids.robot },
      });
      expect(await read(JSON.stringify({ ...emptyLabel, modelNumber: "sample-widget" }))).toMatchObject({
        match: { via: "SKU", itemId: c.ids.widget },
      });
      expect(await read(JSON.stringify({ ...emptyLabel, name: "Sample Widget" }))).toMatchObject({ ok: true, match: null });
      for (const junk of ["unreadable", "{}!", JSON.stringify(emptyLabel), JSON.stringify({ ...label, packQty: 1.5 })]) {
        expect(await read(junk)).toMatchObject({ available: true, ok: false, reason: "unreadable" });
      }
    } finally {
      await new Promise<void>((resolve, reject) => worker.close((error) => error ? reject(error) : resolve()));
    }
  });
});
