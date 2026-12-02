import assert from "node:assert/strict";
import { test } from "node:test";
import { watch } from "../watch.mjs";

const minute = 60_000;
const event = (id, title) => JSON.stringify({ event: "message", id, title }) + "\n";
const bytes = (line) => Buffer.from(line);
const stream = (body) => ({ ok: true, body });
const unexpected = () => assert.fail("unexpected call");

test("feedback starts a two-minute cadence that runs until 30 minutes after the last trigger", async () => {
  const controller = new AbortController();
  let time = 0;
  let timer;
  let stored;
  let path;
  let idleRuns;
  const runs = [];
  async function advance(target) {
    await Promise.resolve();
    while (timer && timer.at <= target * minute) {
      time = timer.at;
      const { tick } = timer;
      tick();
      await Promise.resolve();
    }
    time = target * minute;
  }
  async function* body() {
    yield bytes(event("other", "Auto-apply status"));
    idleRuns = runs.length;
    await advance(1);
    const first = event("new", "New bug from Serhii");
    yield bytes(first.slice(0, 8));
    yield bytes(first.slice(8));
    await advance(4);
    await advance(24);
    yield bytes(event("confirmed", "Spec confirmed #12 by Serhii"));
    await advance(54);
    await advance(80);
  }
  await watch({
    notifyUrl: "https://ntfy.example/topic/", signal: controller.signal, log: () => {},
    startRun: () => { runs.push(time / minute); },
    readCursor: () => ({}), writeCursor: (cursor) => { stored = cursor; },
    now: () => time, schedule: (tick, ms) => (timer = { at: time + ms, tick }), cancel: () => { timer = undefined; },
    fetchImpl: async (url) => {
      path = url.pathname;
      return stream(body());
    },
    sleep: async () => controller.abort(),
  });
  assert.equal(path, "/topic/json");
  assert.equal(idleRuns, 0);
  assert.deepEqual(runs.slice(0, 2), [1, 3]);
  assert.equal(stored.id, "confirmed");
  assert.equal(stored.activeUntil, 54 * minute);
  assert.ok(runs.includes(24), "a confirmation triggers an immediate run");
  assert.equal(runs.at(-1), 52, "the watcher is idle outside the active window");
});

test("reconnects with the saved message ID and backs off until traffic resumes", async () => {
  const controller = new AbortController();
  const urls = [];
  const retries = [];
  let saved;
  await watch({
    notifyUrl: "https://ntfy.example/topic", signal: controller.signal, log: () => {}, startRun: unexpected,
    readCursor: () => ({ id: "saved" }), writeCursor: (cursor) => { saved = cursor; },
    fetchImpl: async (url) => {
      urls.push(url.searchParams.get("since"));
      if (urls.length !== 3) throw new Error("connection lost");
      return new Response(event("next", "Status update"));
    },
    sleep: async (ms) => {
      retries.push(ms);
      if (retries.length === 4) controller.abort();
    },
  });
  assert.deepEqual(urls, ["saved", "saved", "saved", "next"]);
  assert.deepEqual(retries, [1000, 2000, 1000, 2000]);
  assert.equal(saved.id, "next");
});

test("--once-test waits for New test without touching state or starting a run", async () => {
  const logs = [];
  await watch({
    notifyUrl: "https://ntfy.example/topic", onceTest: true, log: (line) => logs.push(line),
    readCursor: unexpected, writeCursor: unexpected, startRun: unexpected, sleep: unexpected,
    fetchImpl: async () => new Response(event("new", "New bug from Serhii") + event("test", "New test")),
  });
  assert.deepEqual(logs, ["Connected to ntfy", "Received New test. Would start an auto-apply run."]);
});
