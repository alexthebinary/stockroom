import assert from "node:assert/strict";
import { timingSafeEqual } from "node:crypto";
import { registerHooks } from "node:module";
import { mock, test } from "node:test";

// Load the actual Worker entry point and stand in for the Workers runtime.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "cloudflare:workers") {
      return { url: "data:text/javascript,export class DurableObject {}", shortCircuit: true };
    }
    return next(specifier, context);
  },
});
Object.defineProperty(crypto.subtle, "timingSafeEqual", {
  configurable: true,
  value: (a, b) => timingSafeEqual(new Uint8Array(a), new Uint8Array(b)),
});
const { default: worker } = await import("../src/index.ts");
hooks.deregister();

const image = "data:image/jpeg;base64,AA==";
const prompt = "Read the printed product label.";
const secret = "unit-test-label-secret";
const model = "@cf/meta/llama-3.2-11b-vision-instruct";
function readLabel(supplied, env, body = JSON.stringify({ image, prompt })) {
  const headers = { "content-type": "application/json" };
  if (supplied) headers["x-ai-secret"] = supplied;
  return worker.fetch(new Request("https://test.invalid/internal/ai/label", { method: "POST", headers, body }), env);
}

test("the Worker denies absent or wrong label credentials before running AI", async () => {
  const run = mock.fn();
  for (const supplied of [undefined, "wrong"]) {
    assert.equal((await readLabel(supplied, { AI_SECRET: secret, AI: { run } })).status, 404);
  }
  assert.equal((await readLabel(secret, { AI: { run } })).status, 404);
  assert.equal(run.mock.callCount(), 0);
});

test("the Worker forwards the label image and prompt to the configured vision model", async () => {
  const run = mock.fn(async () => ({ response: '{"sku":"A-1"}' }));
  assert.equal((await readLabel(secret, { AI_SECRET: secret, AI: { run } }, "{}")).status, 400);
  for (const override of [undefined, "example/model"]) {
    const response = await readLabel(secret, { AI_SECRET: secret, LABEL_MODEL: override, AI: { run } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { text: '{"sku":"A-1"}', model: override ?? model });
    const [usedModel, input] = run.mock.calls.at(-1).arguments;
    assert.equal(usedModel, override ?? model);
    assert.deepEqual(input.messages, [{
      role: "user",
      content: [{ type: "image_url", image_url: { url: image } }, { type: "text", text: prompt }],
    }]);
  }
  assert.equal(run.mock.callCount(), 2);
});
