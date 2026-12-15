import { mkdirSync, mkdtempSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { withLock } from "./lock.mjs";
import { classifyLive, pushablePrefix } from "./release.mjs";
import { notify } from "./notify.mjs";

const git = (runner, repo, ...args) => runner("git", ["-C", repo, ...args], { timeoutMs: 120_000 });
const short = (sha) => sha.slice(0, 7);
const result = (outcome, fields = {}) => ({ outcome, shipped: [], failed: [], deferred: [], ...fields });

async function tip(runner, cfg) {
  const fetched = await git(runner, cfg.repo, "fetch", "--quiet", "origin", cfg.branch);
  if (fetched.code !== 0) throw new Error("could not fetch the deployment branch");
  const remote = await git(runner, cfg.repo, "rev-parse", `origin/${cfg.branch}`);
  if (remote.code !== 0 || !remote.stdout.trim()) throw new Error("could not read the deployment branch");
  return remote.stdout.trim();
}

async function push(runner, cfg, sha) {
  try {
    const pushed = await git(runner, cfg.repo, "push", "origin", `${sha}:refs/heads/${cfg.branch}`);
    if (pushed.code === 0) return true;
  } catch { /* A disconnect can happen after origin accepted the push. */ }
  const remote = await tip(runner, cfg);
  if (remote === sha) return true;
  const contains = await git(runner, cfg.repo, "merge-base", "--is-ancestor", sha, remote);
  if (![0, 1].includes(contains.code)) throw new Error("could not reconcile the release push");
  return contains.code === 0;
}

async function liveBuild(cfg, fetchImpl) {
  try {
    const health = await fetchImpl(`${cfg.api}/api/health`, { signal: AbortSignal.timeout(45_000) });
    if (!health.ok) return null;
    const h = await health.json();
    return h?.ok ? h.build : null;
  } catch { return null; }
}

async function live(cfg, fetchImpl, sha) {
  const build = await liveBuild(cfg, fetchImpl);
  if (build !== short(sha)) return { build };
  try {
    const books = await fetchImpl(`${cfg.api}/api/books/check`, { signal: AbortSignal.timeout(20_000) });
    return { build, sound: books.ok && (await books.json())?.sound === true };
  } catch { return { build, sound: false }; }
}

/**
 * Live is the base, or an older build under it: preflight builds on a tip that was pushed but left
 * undeployed past its grace period, and that tip ships with this release (2026-12-15: requiring
 * live === base here dropped every accepted note for a day while live sat one push behind).
 */
async function liveUnder(cfg, runner, fetchImpl, base) {
  const build = await liveBuild(cfg, fetchImpl);
  if (build === short(base)) return true;
  if (!build) return false;
  const under = await git(runner, cfg.repo, "merge-base", "--is-ancestor", build, base);
  return under.code === 0;
}

const healthy = (liveBuild, sha) => liveBuild.build === short(sha) && liveBuild.sound === true;
const hasCredentials = (env) => env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID;

async function waitLive(cfg, fetchImpl, sleep, sha) {
  const deadline = Date.now() + cfg.timeouts.deploy;
  do {
    if (healthy(await live(cfg, fetchImpl, sha), sha)) return true;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return false;
    await sleep(Math.min(3_000, remaining));
  } while (Date.now() < deadline);
  return false;
}

async function withWorktree({ cfg, runner, manifest }, sha, action) {
  const parent = join(cfg.workDir, manifest.runId);
  mkdirSync(parent, { recursive: true });
  const wt = mkdtempSync(join(parent, `release-${short(sha)}-`));
  const added = await git(runner, cfg.repo, "worktree", "add", "--detach", wt, sha);
  if (added.code !== 0) {
    try { rmdirSync(wt); } catch { /* Preserve any files Git created. */ }
    throw new Error(`could not check out release ${short(sha)}`);
  }
  try { return await action(wt); }
  finally { await git(runner, cfg.repo, "worktree", "remove", "--force", wt); }
}

/** Pin both the build context and APP_VERSION to the exact commit. */
async function deploy({ cfg, runner, ...ctx }, sha, expectedTip) {
  const credentials = cfg.cloudflareEnv();
  if (!hasCredentials(credentials)) {
    return "Cloudflare deployment credentials are missing";
  }
  return withWorktree({ cfg, runner, ...ctx }, sha, async (wt) => {
    const cwd = join(wt, "v2/deploy/cloudflare");
    const timeoutMs = cfg.timeouts.deploy;
    const installed = await runner("npm", ["ci", "--no-audit", "--no-fund"], { cwd, timeoutMs });
    if (installed.code !== 0) return "Wrangler dependency installation failed";
    if (await tip(runner, cfg) !== expectedTip) return "deployment branch moved before Wrangler ran";
    const deployed = await runner("npx", ["--no-install", "wrangler", "deploy", "--containers-rollout=immediate", "--var", `APP_VERSION:${short(sha)}`], {
      cwd, timeoutMs, env: { ...process.env, ...credentials },
    });
    return deployed.code === 0 ? null : deployed.timedOut ? "Wrangler timed out" : "Wrangler deploy failed";
  });
}

async function outcomeNotes({ manifest, journal, feedback }, failure) {
  const shipped = [], failed = [], deferred = [];
  for (const n of manifest.notes) {
    const payload = failure
      ? { runId: manifest.runId, revision: n.revision, autoState: "FAILED", autoNote: failure }
      : n.payload;
    const posted = await feedback.outcome(n.id, payload);
    if (posted.ok) (failure ? failed : shipped).push(n.id);
    else if (posted.status !== 409 || !(await feedback.release(n.id, manifest.runId, n.revision)).ok) deferred.push(n.id);
  }
  if (deferred.length) return result("PENDING", { shipped, failed, deferred });
  const phase = failure ? manifest.terminal ?? "ROLLED_BACK" : "DONE";
  journal.writeManifest({ ...manifest, phase });
  return result(failure ? phase : "SHIPPED", { shipped, failed });
}

export async function complete(ctx) {
  const manifest = { ...ctx.manifest, phase: "COMPLETING" };
  ctx.journal.writeManifest(manifest);
  return outcomeNotes({ ...ctx, manifest });
}

async function finishFailure(ctx, failure, terminal = "ROLLED_BACK") {
  const manifest = { ...ctx.manifest, phase: "ROLLING_BACK", failure, terminal };
  ctx.journal.writeManifest(manifest);
  return outcomeNotes({ ...ctx, manifest }, failure);
}

async function halt(ctx, reason) {
  const { cfg, journal, manifest, fetchImpl } = ctx;
  journal.halt("*", reason);
  await notify(cfg, "Auto-apply HALTED", reason, fetchImpl);
  return finishFailure(ctx, `halted: ${reason}`, "HALTED");
}

async function movedRelease(ctx, remote, current) {
  const { cfg, manifest, runner } = ctx;
  if (healthy(current, remote)) {
    const classification = await classifyLive({ runner, repo: cfg.repo, candidate: manifest.candidate, accepted: manifest.notes, build: current.build });
    if (classification === "reverted") return finishFailure(ctx, "reverted after shipping");
    if (classification === "ours") return complete(ctx);
  }
  return halt(ctx, "deployment branch moved with this release unresolved");
}

async function rollbackCommit(ctx) {
  const { manifest, runner } = ctx;
  return withWorktree(ctx, manifest.candidate, async (wt) => {
    const restored = await git(runner, wt, "restore", "--source", manifest.base, "--staged", "--worktree", "--", ".");
    if (restored.code !== 0) throw new Error("could not restore the previous release tree");
    const message = [`Revert auto-apply release ${short(manifest.candidate)}`, "", ...manifest.notes.map((n) => `This reverts commit ${n.sha}.`)].join("\n");
    const committed = await git(runner, wt, "-c", "user.name=Profit.Doctor auto-apply", "-c", "user.email=noreply@stockroom.local", "commit", "--allow-empty", "-qm", message);
    if (committed.code !== 0) throw new Error("could not commit the rollback");
    const same = await git(runner, wt, "diff", "--quiet", manifest.base, "HEAD");
    const head = await git(runner, wt, "rev-parse", "HEAD");
    if (same.code !== 0 || head.code !== 0 || !head.stdout.trim()) throw new Error("rollback commit does not match the previous release");
    return head.stdout.trim();
  });
}

async function rollback(ctx, remote) {
  let { manifest } = ctx;
  const { cfg, journal, runner, fetchImpl, sleep } = ctx;
  if (manifest.failure) return outcomeNotes(ctx, manifest.failure);
  if (remote !== manifest.candidate && remote !== manifest.revert) return halt(ctx, "deployment branch moved during rollback");

  if (remote === manifest.candidate) {
    if (!manifest.baseRestored) {
      const issue = await deploy(ctx, manifest.base, manifest.candidate);
      if (issue || !(await waitLive(cfg, fetchImpl, sleep, manifest.base))) {
        return halt(ctx, issue ?? "the previous Cloudflare build did not become healthy");
      }
      manifest = { ...manifest, baseRestored: true };
      journal.writeManifest(manifest);
    }
    if (!manifest.revert) {
      const revert = await rollbackCommit({ ...ctx, manifest });
      manifest = { ...manifest, revert };
      journal.writeManifest(manifest);
    }
    if (await tip(runner, cfg) !== manifest.candidate || !(await push(runner, cfg, manifest.revert))) {
      return halt({ ...ctx, manifest }, "could not fast-forward origin to the rollback commit");
    }
  }

  // The restored tree and the branch now agree. Stamp that same tree with the
  // revert SHA too, so strict preflight can match the live build to origin.
  if (!healthy(await live(cfg, fetchImpl, manifest.revert), manifest.revert)) {
    const issue = await deploy({ ...ctx, manifest }, manifest.revert, manifest.revert);
    if (issue || !(await waitLive(cfg, fetchImpl, sleep, manifest.revert))) {
      return halt({ ...ctx, manifest }, issue ?? "the rollback commit did not become healthy");
    }
  }
  await notify(cfg, "Auto-apply rolled back", `Release ${short(manifest.candidate)} failed. Restored ${short(manifest.base)} as ${short(manifest.revert)}.`, fetchImpl);
  return finishFailure({ ...ctx, manifest }, `rolled back: ${manifest.deployIssue ?? "unhealthy after deploy"}`);
}

export async function resolveStuck({ fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ...args }) {
  const ctx = { ...args, fetchImpl, sleep };
  const { cfg, journal, manifest, runner } = ctx;
  const resolved = await withLock(cfg.deployLock, async () => {
    if (manifest.phase === "ROLLING_BACK" && manifest.failure) return outcomeNotes(ctx, manifest.failure);
    const remote = await tip(runner, cfg);
    if (manifest.phase === "ROLLING_BACK") return rollback(ctx, remote);

    const current = await live(cfg, fetchImpl, remote);
    if (remote === manifest.candidate && healthy(current, manifest.candidate)) return complete(ctx);
    if (remote !== manifest.candidate) return movedRelease(ctx, remote, current);
    if (journal.halted()) return halt(ctx, "auto-apply was halted while release was pending");

    const issue = await deploy(ctx, manifest.candidate, manifest.candidate);
    const ready = issue
      ? healthy(await live(cfg, fetchImpl, manifest.candidate), manifest.candidate)
      : await waitLive(cfg, fetchImpl, sleep, manifest.candidate);
    const latest = await tip(runner, cfg);
    if (latest !== manifest.candidate) return movedRelease(ctx, latest, await live(cfg, fetchImpl, latest));
    if (ready) return complete(ctx);
    const rolling = { ...manifest, phase: "ROLLING_BACK", deployIssue: issue ?? "unhealthy after deploy" };
    journal.writeManifest(rolling);
    return rollback({ ...ctx, manifest: rolling }, latest);
  }, { sleep });
  return resolved?.busy ? result("PENDING") : resolved;
}

export async function ship({ runId, base, accepted, cfg, journal, feedback, runner, fetchImpl = fetch, sleep }) {
  const prepare = (prefix) => ({
    runId, base, candidate: prefix.at(-1).sha, migration: prefix.some((a) => a.migration), phase: "PREPARED",
    notes: prefix.map((a) => ({ id: a.note.id, revision: a.note.revision, sha: a.sha, payload: { runId, revision: a.note.revision, autoState: "SHIPPED", autoCommit: a.sha, status: "DONE" } })),
  });
  let manifest = prepare(accepted);
  let excluded = [];
  journal.writeManifest(manifest);
  const pushed = await withLock(cfg.deployLock, async () => {
    const remote = await tip(runner, cfg);
    const rows = await feedback.list();
    if (!rows.ok) throw new Error("could not re-read feedback before pushing");
    const prefix = pushablePrefix(accepted, new Map(rows.row.map((n) => [n.id, n.revision])));
    excluded = accepted.slice(prefix.length);
    if (!prefix.length) return "NOTHING";

    manifest = prepare(prefix);
    journal.writeManifest(manifest);
    if (journal.halted()) return "HALTED";
    if (remote !== base || !(await liveUnder(cfg, runner, fetchImpl, base))) return "RETRY";
    if (!hasCredentials(cfg.cloudflareEnv())) return "no-credentials";
    const fastForward = await git(runner, cfg.repo, "merge-base", "--is-ancestor", base, manifest.candidate);
    if (fastForward.code !== 0) throw new Error("candidate is not a fast-forward of the live build");
    manifest = { ...manifest, phase: "PUSHING" };
    journal.writeManifest(manifest);
    if (!(await push(runner, cfg, manifest.candidate))) return "RETRY";
    manifest = { ...manifest, phase: "AWAITING_DEPLOY" };
    journal.writeManifest(manifest);
    return "pushed";
  }, { sleep });

  const deferred = excluded.map((a) => a.note.id);
  for (const a of excluded) await feedback.release(a.note.id, runId, a.note.revision);
  if (pushed?.busy) return result("PENDING");
  if (pushed === "no-credentials") {
    const blocked = await finishFailure({ manifest, journal, feedback }, "Cloudflare deployment credentials are missing", "ABANDONED");
    return { ...blocked, deferred: [...blocked.deferred, ...deferred] };
  }
  if (pushed !== "pushed") {
    journal.writeManifest({ ...manifest, phase: "ABANDONED" });
    if (pushed !== "NOTHING") {
      for (const n of manifest.notes) await feedback.release(n.id, runId, n.revision);
      deferred.unshift(...manifest.notes.map((n) => n.id));
    }
    return result(pushed, { deferred });
  }
  const shipped = await resolveStuck({ manifest, cfg, journal, feedback, runner, fetchImpl, sleep });
  return { ...shipped, deferred: [...shipped.deferred, ...deferred] };
}
