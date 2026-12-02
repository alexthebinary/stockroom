import { test } from "node:test";
import assert from "node:assert/strict";
import { preflight } from "../preflight.mjs";

const SHA = "a3f40a8d0000000000000000000000000000000";
const result = (stdout = "", code = 0) => ({ code, stdout, stderr: "" });
const quota = (primary = 38, secondary = 40) => result(JSON.stringify({
  primary: { used_percent: primary }, secondary: { used_percent: secondary },
}));
const health = (build, ok = true, status = 200) => async () => new Response(JSON.stringify({ ok, build }), { status });
const cfg = { repo: "/r", branch: "b", api: "http://a", implLane: "claude" };
const ready = { ok: true, base: SHA, short: "a3f40a8" };

function fixture(overrides = {}) {
  const calls = [];
  const runner = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === "git") return result(args.includes("rev-parse") ? SHA : "");
    if (cmd === "claude") return overrides.claude ?? result();
    if (cmd === "python3") return overrides.codex ?? quota();
    assert.fail(`unexpected command: ${cmd}`);
  };
  return { calls, runner, cfg, journal: { halted: () => null }, fetchImpl: health("a3f40a8") };
}

test("preflight checks the exact live build and allows a 45-second initial health request", async (t) => {
  const h = fixture();
  const timeout = t.mock.method(AbortSignal, "timeout");
  assert.deepEqual(await preflight(h), { ...ready, lane: "claude" });
  assert.deepEqual(timeout.mock.calls.map((c) => c.arguments), [[45_000]]);
  assert.deepEqual(h.calls.map((c) => c[0]), ["git", "git", "claude"]);
});

test("rejects mid-deploy, HTTP failure and database failure before checking the lane", async () => {
  const h = fixture();
  assert.match((await preflight({ ...h, fetchImpl: health("0000000") })).reason, /not the deploy tip/);
  assert.match((await preflight({ ...h, fetchImpl: health("a3f40a8", false, 503) })).reason, /HTTP status/);
  assert.match((await preflight({ ...h, fetchImpl: health("a3f40a8", false) })).reason, /database/);
  assert.match((await preflight({ ...h, fetchImpl: async () => { throw new Error("down"); } })).reason, /health/);
  assert.ok(h.calls.every(([cmd]) => cmd === "git"));
});

test("HALT makes preflight skip Git, health and implementation checks", async () => {
  const h = fixture();
  assert.match((await preflight({ ...h, journal: { halted: () => "*" } })).reason, /halted/);
  assert.deepEqual(h.calls, []);
});

test("Claude CLI unavailable", async () => {
  assert.deepEqual(await preflight(fixture({ claude: result("", 127) })), { ok: false, reason: "claude CLI unavailable" });
});

test("Codex is optional and checks only its own quota", async () => {
  const h = fixture();
  assert.deepEqual(await preflight({ ...h, cfg: { ...cfg, implLane: "codex" } }), { ...ready, lane: "codex" });
  assert.deepEqual(h.calls.map((c) => c[0]), ["git", "git", "python3"]);
});

for (const [codex, reason] of [
  [quota(100), /5h window at 100%/],
  [quota(38, 96), /7-day window at 96%/],
  [result("bad JSON"), /quota unreadable/],
]) {
  test(`Codex neutral skip: ${reason.source}`, async () => {
    const h = fixture({ codex });
    const out = await preflight({ ...h, cfg: { ...cfg, implLane: "codex" } });
    assert.equal(out.ok, false);
    assert.equal(out.neutral, true);
    assert.match(out.reason, reason);
    assert.deepEqual(h.calls.map((c) => c[0]), ["git", "git", "python3"]);
  });
}

test("retired lane settings fail closed", async () => {
  const h = fixture();
  const out = await preflight({ ...h, cfg: { ...cfg, implLane: "local" } });
  assert.deepEqual(out, { ok: false, reason: "AUTO_IMPL_LANE must be claude or codex" });
});
