import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.mjs";

const RUN_INTERVAL_MS = 2 * 60_000;
const WINDOW_MS = 30 * 60_000;
const RETRY_MS = 1_000;
const MAX_RETRY_MS = 60_000;
const STREAM_IDLE_MS = 120_000;

async function* messages(url, { fetchImpl, signal, onConnect }) {
  const connection = new AbortController();
  const expire = () => setTimeout(() => connection.abort(), STREAM_IDLE_MS);
  let idle = expire();
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.any([signal, connection.signal]) });
    if (!response.ok || !response.body) throw new Error("Subscription failed");
    onConnect();
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of response.body) {
      clearTimeout(idle);
      idle = expire();
      buffer += decoder.decode(chunk, { stream: true });
      let end;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        yield event;
      }
    }
  } catch {
    // Reconnect after the connection fails before headers or partway through the stream.
  } finally {
    clearTimeout(idle);
    connection.abort();
  }
}

const startsWindow = (title) => typeof title === "string" && (title.startsWith("New ") || title.startsWith("Spec confirmed") || title.startsWith("Answer to Q#"));

export async function watch({
  notifyUrl, startRun, readCursor, writeCursor, halted = () => false, onceTest = false,
  fetchImpl = fetch, signal = new AbortController().signal, log = console.log,
  now = Date.now, schedule = setTimeout, cancel = clearTimeout,
  sleep = (ms) => delay(ms, undefined, { signal }),
}) {
  const url = new URL(notifyUrl);
  url.pathname = url.pathname.replace(/\/+$/, "") + "/json";
  let cursor = onceTest ? {} : readCursor();
  let timer;
  let running = false;
  let backoff = RETRY_MS;

  async function run() {
    running = true;
    try { await startRun(); }
    catch { log("Auto-apply process failed"); }
    finally { running = false; }
  }

  function tick() {
    cancel(timer);
    if (signal.aborted || now() >= (cursor.activeUntil ?? 0)) return;
    const next = Math.min(RUN_INTERVAL_MS, cursor.activeUntil - now());
    timer = schedule(tick, next);
    if (running || halted()) return;
    void run();
  }

  if (!onceTest) tick();
  try {
    while (!signal.aborted) {
      if (cursor.id) url.searchParams.set("since", cursor.id);
      for await (const event of messages(url, { fetchImpl, signal, onConnect: () => log("Connected to ntfy") })) {
        if (event?.event === "keepalive") backoff = RETRY_MS;
        if (event?.event !== "message" || typeof event.id !== "string") continue;
        backoff = RETRY_MS;
        if (onceTest) {
          if (event.title === "New test") {
            log("Received New test. Would start an auto-apply run.");
            return;
          }
          continue;
        }
        if (event.id === cursor.id) continue;
        const trigger = startsWindow(event.title);
        const next = { id: event.id, activeUntil: trigger ? now() + WINDOW_MS : cursor.activeUntil };
        writeCursor(next);
        cursor = next;
        if (trigger) tick();
      }
      if (signal.aborted) break;
      log(`ntfy disconnected. Reconnecting in ${backoff / 1000} s.`);
      try { await sleep(backoff); } catch (err) { if (!signal.aborted) throw err; }
      backoff = Math.min(backoff * 2, MAX_RETRY_MS);
    }
  } finally {
    cancel(timer);
  }
}

function readOptional(path) {
  try { return readFileSync(path, "utf8").trim(); }
  catch (err) { if (err.code !== "ENOENT") throw err; return ""; }
}

async function main() {
  const onceTest = process.argv.includes("--once-test");
  const notifyUrl = process.env.NOTIFY_URL ?? readOptional(join(homedir(), ".config/ntfy/profitdoctor.url"));
  if (!notifyUrl) throw new Error("Set NOTIFY_URL or ~/.config/ntfy/profitdoctor.url.");
  const cfg = loadConfig({ ...process.env, NOTIFY_URL: notifyUrl });
  const cursorFile = join(cfg.stateDir, "watch-cursor.json");
  if (!onceTest) mkdirSync(cfg.stateDir, { recursive: true });
  await watch({
    notifyUrl, onceTest,
    readCursor: () => JSON.parse(readOptional(cursorFile) || "{}"),
    writeCursor: (cursor) => {
      const temporary = `${cursorFile}.${process.pid}.tmp`;
      writeFileSync(temporary, JSON.stringify(cursor), { mode: 0o600 });
      renameSync(temporary, cursorFile);
    },
    halted: () => existsSync(cfg.haltFile),
    startRun: () => new Promise((resolve, reject) => {
      const cli = fileURLToPath(new URL("./autoapply.mjs", import.meta.url));
      const child = spawn(process.execPath, [cli], { env: { ...process.env, NOTIFY_URL: notifyUrl }, stdio: "inherit" });
      child.once("error", reject);
      child.once("exit", (code) => { if (code === 0) resolve(); else reject(new Error("Auto-apply exited unsuccessfully")); });
    }),
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { await main(); }
  catch { console.error("Could not start the feedback watcher. Check the ntfy URL and watcher state directory."); process.exitCode = 1; }
}
