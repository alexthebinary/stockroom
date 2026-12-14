import { test } from "node:test";
import assert from "node:assert/strict";
import { preflight, warmUp } from "../preflight.mjs";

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
    if (cmd === "git") return result(args.includes("rev-parse") ? SHA : "", args.includes("merge-base") ? 1 : 0);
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

test("live behind the tip: waits without a strike while fresh, builds on the tip once 30 min old", async () => {
  const NOW = 1_800_000_000_000;
  const at = (ageMin, ancestor = true) => {
    const h = fixture();
    const runner = async (cmd, args) => {
      if (cmd === "git" && args.includes("merge-base")) return result("", ancestor ? 0 : 1);
      if (cmd === "git" && args.includes("log")) return result(String(Math.floor((NOW - ageMin * 60_000) / 1000)));
      return h.runner(cmd, args);
    };
    return preflight({ ...h, runner, now: () => NOW, fetchImpl: health("1111111") });
  };
  const fresh = await at(5);
  assert.equal(fresh.ok, false);
  assert.equal(fresh.neutral, true);
  assert.match(fresh.reason, /not live yet/);
  assert.deepEqual(await at(31), { ...ready, lane: "claude" });
  const unknown = await at(31, false);
  assert.equal(unknown.neutral, undefined);
  assert.match(unknown.reason, /not the deploy tip/);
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

test("warmUp polls health until the sleeping app answers, waiting between tries", async () => {
  const replies = [() => { throw new Error("waking"); }, () => new Response("starting", { status: 503 }), () => new Response(JSON.stringify({ ok: true, build: "x" }))];
  const waits = [];
  const ok = await warmUp({ cfg, fetchImpl: async () => replies.shift()(), sleep: async (ms) => { waits.push(ms); }, waitMs: 5 });
  assert.equal(ok, true);
  assert.deepEqual(waits, [5, 5]);
  assert.equal(replies.length, 0);
});

test("warmUp gives up after its attempts without throwing", async () => {
  let calls = 0;
  const ok = await warmUp({ cfg, fetchImpl: async () => { calls++; return new Response("{}", { status: 500 }); }, sleep: async () => {}, attempts: 3 });
  assert.equal(ok, false);
  assert.equal(calls, 3);
});
