#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { initStateDir, loadConfig } from "./config.mjs";
import { run } from "./run.mjs";
import { createJournal } from "./journal.mjs";
import { createFeedback } from "./feedback.mjs";
import { preflight, warmUp } from "./preflight.mjs";
import { eligible } from "./intake.mjs";
import { triage, triageAnswer, review } from "./model.mjs";
import { implementNote } from "./implement.mjs";
import { ship } from "./ship.mjs";
import { recover } from "./recover.mjs";
import { notify } from "./notify.mjs";
import { writeReport } from "./report.mjs";
import { followUp, isQuestion, label, openAnswers, questionClient, questionId, withAnswers } from "./answers.mjs";

const stamp = (d) => d.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
const seedMessage = (ids, dryRun) => `${dryRun ? "Would seed" : "Seeded"} ${ids.length} answered question(s)${ids.length ? `: ${ids.map(label).join(", ")}` : ""}`;

function reportRun({ cfg, result, fetchImpl }) {
  const { answerActivity, skipped, ...report } = result;
  const extra = [...answerActivity];
  for (const key of ["shipped", "waiting", "deferred"]) {
    const ids = report[key].filter(isQuestion);
    if (ids.length) extra.push(`${key} ${ids.map(label).join(" ")}`);
    report[key] = report[key].filter((id) => !isQuestion(id));
  }
  extra.push(...report.failed.filter((f) => isQuestion(f.id)).map((f) => `failed ${label(f.id)} (${f.reason})`));
  report.failed = report.failed.filter((f) => !isQuestion(f.id));
  return writeReport({ cfg, result: { ...report, skipped: [skipped, ...extra].filter(Boolean).join(" · ") }, fetchImpl });
}

export async function main({ cfg, runner = run, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => new Date() }) {
  if (cfg.dryRun) cfg = { ...cfg, notifyUrl: "" };
  const journal = createJournal(cfg.stateDir);
  const live = createFeedback({ api: cfg.api, token: cfg.token, fetchImpl });
  const questions = questionClient({ ...cfg, fetchImpl });
  let releaseFailed = false;
  const feedback = cfg.dryRun ? { ...live, claim: async (id) => ({ ok: true, row: { id } }), outcome: async () => ({ ok: true }), question: async () => ({ ok: true }), release: async () => ({ ok: true }) } : {
    ...live,
    release: async (...args) => {
      const released = await live.release(...args);
      if (!released.ok) releaseFailed = true;
      return released;
    },
  };
  const runId = `run-${stamp(now())}`;
  const result = { runId, outcome: "NOTHING", shipped: [], failed: [], waiting: [], deferred: [], dryRun: cfg.dryRun, answerActivity: [] };
  const finish = async (detail = JSON.stringify(result.failed.map((f) => isQuestion(f.id) ? { ...f, id: label(f.id) } : f)).slice(0, 500)) => {
    journal.finish(runId, result.outcome === "SHIPPED" ? "SHIPPED" : result.outcome === "NOTHING" ? "NOTHING" : "FAILED", detail);
    const streak = journal.failureStreak();
    if (streak >= 6) {
      journal.halt("*", "6 failed runs in a row");
      await runner("systemctl", ["--user", "disable", "--now", "profitdoctor-autoapply.timer"], { timeoutMs: 30_000 });
      await notify(cfg, "Auto-apply STOPPED", "Six failed runs in a row: the job disabled its timer and halted deploys. Check the vault logs, then remove the HALT file and re-enable the timer.", fetchImpl);
    } else if (streak >= 4) await notify(cfg, "Auto-apply warning", `${streak} failed runs in a row. At 6 it stops itself.`, fetchImpl);
  };
  let ledger, releaseFeedback;
  const pending = new Set();
  try {
    ledger = openAnswers(cfg, now);
    releaseFeedback = withAnswers(feedback, { ledger, journal });
    const { recovered } = await recover({ cfg, journal, feedback: withAnswers(live, { ledger, journal }), runner, fetchImpl, sleep, dryRun: cfg.dryRun });
    for (const item of recovered) {
      if (item.result !== "PENDING" && !cfg.dryRun) continue;
      for (const note of journal.readManifest(item.runId)?.notes ?? []) pending.add(note.id);
    }
  } catch (err) {
    const reason = `recovery failed: ${err.message ?? String(err)}`;
    result.outcome = "FAILED";
    result.failed.push({ id: null, reason });
    if (!cfg.dryRun) { journal.start(runId); await finish(reason); }
    await notify(cfg, "Auto-apply crashed", reason, fetchImpl);
    await reportRun({ cfg, result, fetchImpl });
    return result;
  }
  if (!cfg.dryRun) journal.start(runId);
  const release = (id, revision) => feedback.release(id, runId, revision);
  const outcome = async (note, reason) => {
    const posted = await feedback.outcome(note.id, { runId, revision: note.revision, autoState: "FAILED", autoNote: reason });
    if (!posted.ok) await release(note.id, note.revision);
    result.failed.push({ id: note.id, reason });
  };
  try {
    await warmUp({ cfg, fetchImpl, sleep });
    const answered = await questions.answered();
    const answerRows = answered.ok && Array.isArray(answered.row) ? answered.row : null;
    if (answerRows) {
      const seeded = ledger.seed(answerRows);
      if (seeded) result.answerActivity.push(seedMessage(seeded, cfg.dryRun));
    } else result.failed.push({ id: null, reason: "answered questions could not be read" });
    const pre = await preflight({ cfg, journal, runner, fetchImpl });
    if (!pre.ok && pre.neutral) { result.outcome = "NOTHING"; result.skipped = pre.reason; }
    else if (!pre.ok) { result.outcome = "FAILED"; result.failed.push({ id: null, reason: pre.reason }); }
    else {
      const list = await live.list();
      if (!list.ok) result.failed.push({ id: null, reason: "feedback could not be read" });
      const notes = eligible(list.ok ? list.row : [], cfg);
      const accepted = []; let parent = pre.base;
      const opts = { runner, cwd: join(cfg.repo, "v2"), timeoutMs: cfg.timeouts.model };
      const build = async (note, spec, linked) => {
        const out = await implementNote({ note, spec, runId, parent, base: pre.base, cfg: { ...cfg, implLane: pre.lane ?? cfg.implLane }, runner, keepWorktree: cfg.dryRun,
          reviewFn: (args) => review({ ...args, ...opts }) });
        if (out.ok) {
          if (!cfg.dryRun) journal.noteEvent(runId, { id: note.id, revision: note.revision, event: "accepted", sha: out.sha, ...(linked ? { question: label(note.id), linked } : {}) });
          accepted.push({ note, sha: out.sha, migration: out.migration, title: out.title });
          parent = out.sha;
        }
        return out;
      };
      for (const note of notes) {
        const claim = await feedback.claim(note.id, runId, note.revision);
        if (!claim.ok) continue;
        if (!cfg.dryRun) journal.noteEvent(runId, { id: note.id, revision: note.revision, event: "claimed" });
        const t = await triage(note, opts);
        if (t.kind === "unclear") {
          const posted = await feedback.question(note.id, runId, note.revision, t.question);
          if (posted.ok) result.waiting.push(note.id);
          else { await release(note.id, note.revision); result.failed.push({ id: note.id, reason: "question could not be posted" }); }
          continue;
        }
        if (t.kind === "error") { await outcome(note, t.reason); continue; }
        const out = await build(note, t.spec);
        if (!out.ok) await outcome(note, out.reason);
      }
      if (answerRows && list.ok) {
        const byId = new Map(list.row.map((n) => [n.id, n]));
        const remaining = Math.max(0, cfg.maxPerRun - notes.length);
        for (const q of ledger.eligible(answerRows, cfg.authors, pending).slice(0, remaining)) {
          const id = questionId(q.id);
          const name = label(id);
          const record = (state, detail) => {
            ledger.record(id, q.answeredAt, state);
            if (!cfg.dryRun) journal.noteEvent(runId, { id, question: name, revision: q.answeredAt, event: state, ...(detail ? { detail } : {}) });
          };
          const failed = (reason) => { record("FAILED", reason); result.failed.push({ id, reason }); };
          const linked = q.feedbackIds.map((id) => byId.get(id)).filter(Boolean);
          const t = await triageAnswer(q, linked, opts);
          if (t.kind === "no_change") {
            record("NO_CHANGE", t.reason);
            const title = `${name} answered, no code change`;
            if (!cfg.dryRun) await notify(cfg, title, t.reason, fetchImpl);
            result.answerActivity.push(`${title}: ${t.reason}`);
          } else if (t.kind === "unclear") {
            const posted = await followUp({ client: questions, question: q, text: t.question, dryRun: cfg.dryRun });
            if (posted.ok) { record("ASKED"); result.waiting.push(id); }
            else {
              failed(posted.reason);
              if (posted.exhausted && !cfg.dryRun) await notify(cfg, `${name} follow-up limit reached`, posted.reason, fetchImpl);
            }
          } else if (t.kind === "error") failed(t.reason);
          else {
            const note = { id, revision: q.answeredAt, kind: linked.find((n) => n.kind === "BUG")?.kind ?? "QUESTION", note: JSON.stringify({ question: q.text, context: q.context, answer: q.answer }), path: t.spec.where };
            const out = await build(note, t.spec, linked.map(({ id, revision }) => ({ id, revision })));
            if (!out.ok) failed(out.reason);
          }
        }
      }
      if (accepted.length && cfg.dryRun) { result.outcome = "DRY RUN"; result.shipped = accepted.map((a) => a.note.id); }
      else if (accepted.length) {
        const releaseInput = accepted.some((a) => isQuestion(a.note.id)) ? {
          ...releaseFeedback,
          async list() {
            const [notes, freshAnswers] = await Promise.all([live.list(), questions.answered()]);
            if (!notes.ok) return notes;
            if (!freshAnswers.ok || !Array.isArray(freshAnswers.row)) return { ok: false };
            const fresh = freshAnswers.row.filter((q) => cfg.authors.includes(q.answeredBy));
            return { ok: true, row: [...notes.row, ...fresh.map((q) => ({ id: questionId(q.id), revision: q.answeredAt }))] };
          },
        } : feedback;
        const s = await ship({ runId, base: pre.base, accepted, cfg, journal, feedback: releaseInput, runner, fetchImpl, sleep });
        result.shipped = s.shipped; result.deferred = s.deferred; result.failed.push(...s.failed.map((id) => ({ id, reason: s.outcome.toLowerCase() })));
        result.outcome = ["SHIPPED", "PENDING"].includes(s.outcome) ? s.outcome : ["NOTHING", "RETRY"].includes(s.outcome) ? "NOTHING" : "FAILED";
      } else if ((notes.length || result.failed.length) && !result.waiting.length) result.outcome = "FAILED";
    }
    if (!cfg.dryRun) {
      // Never finish with stranded claims, and keep release-owned notes for recovery.
      const manifest = journal.readManifest(runId);
      const inFlight = manifest && ["PREPARED", "PUSHING", "AWAITING_DEPLOY", "ROLLING_BACK", "COMPLETING"].includes(manifest.phase);
      const owned = new Set(inFlight ? manifest.notes.map((n) => n.id) : []);
      const list = await live.list();
      if (!list.ok) releaseFailed = true;
      else for (const note of list.row) {
        if (note.autoClaim === runId && !owned.has(note.id)) await release(note.id, note.autoRevision ?? note.revision);
      }
      if (releaseFailed || inFlight) result.outcome = "PENDING";
      if (result.outcome !== "PENDING") await finish();
    }
  } catch (err) {
    const reason = err.message ?? String(err);
    result.outcome = "FAILED";
    result.failed.push({ id: null, reason });
    await notify(cfg, "Auto-apply crashed", reason, fetchImpl);
    // Leave STARTED without FINISHED: recovery reconciles claims and manifests.
  }
  await reportRun({ cfg, result, fetchImpl });
  return result;
}

// CLI: hold the whole-run lock by re-executing under flock with the SAME argv (finding 5).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const cfg = loadConfig({ ...process.env, ...(args.includes("--dry-run") ? { AUTO_DRY_RUN: "1" } : {}) });
  if (!args.includes("--locked")) {
    initStateDir(cfg);
    const r = spawnSync("flock", ["-n", "-E", "0", join(cfg.stateDir, "run.lock"), process.execPath, fileURLToPath(import.meta.url), ...args, "--locked"], { stdio: "inherit", env: process.env });
    process.exit(r.status ?? 1);
  }
  if (args.includes("--safety-timer")) {
    let activeUntil;
    try { activeUntil = JSON.parse(readFileSync(cfg.watchCursor, "utf8")).activeUntil; }
    catch { /* An absent or unreadable cursor leaves the safety run enabled. */ }
    if (Number.isFinite(activeUntil) && activeUntil > Date.now()) {
      console.log("Safety run skipped during the feedback watcher's active window.");
      process.exit(0);
    }
  }
  const result = await main({ cfg });
  for (const line of result.answerActivity) console.log(line);
  console.log(`${result.dryRun ? "DRY RUN " : ""}${result.runId} ${result.outcome}: shipped ${result.shipped.map(label).join(",") || "-"}; failed ${result.failed.map((f) => f.id == null ? "run" : label(f.id)).join(",") || "-"}; waiting ${result.waiting.map(label).join(",") || "-"}`);
}
