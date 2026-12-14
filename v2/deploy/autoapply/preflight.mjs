/** Nothing is claimed unless the app is healthy on the deploy tip and the implementation lane is ready. */
export const UNDEPLOYED_GRACE_MIN = 30;

/**
 * The app sleeps after 15 min idle and its first request can fail or outrun a read's timeout while the
 * container and database wake (six such runs halted the job on 2026-12-13). Poll /api/health until it
 * answers, so the reads that follow meet a warm app. Returns false if it never answers; the run goes on
 * and fails at preflight as before.
 */
export async function warmUp({ cfg, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), attempts = 6, waitMs = 15_000 }) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetchImpl(`${cfg.api}/api/health`, { signal: AbortSignal.timeout(45_000) });
      if (response.ok && (await response.json())?.ok) return true;
    } catch {
      // asleep or waking
    }
    if (attempt < attempts) await sleep(waitMs);
  }
  return false;
}

export async function preflight({ cfg, journal, runner, fetchImpl = fetch, now = Date.now }) {
  const halted = journal.halted();
  if (halted) return { ok: false, reason: `halted (${halted})` };

  const fetched = await runner("git", ["-C", cfg.repo, "fetch", "--quiet", "origin", cfg.branch], { timeoutMs: 120_000 });
  if (fetched.code !== 0) return { ok: false, reason: "git fetch: could not read the deployment branch" };
  const tip = await runner("git", ["-C", cfg.repo, "rev-parse", `origin/${cfg.branch}`], { timeoutMs: 30_000 });
  const base = tip.stdout.trim();
  if (tip.code !== 0 || !base) return { ok: false, reason: "git rev-parse: deploy tip unreadable" };
  const short = base.slice(0, 7);

  let health;
  try {
    const response = await fetchImpl(`${cfg.api}/api/health`, { signal: AbortSignal.timeout(45_000) });
    if (!response.ok) return { ok: false, reason: "health check failed (HTTP status)" };
    health = await response.json();
  } catch {
    return { ok: false, reason: "health check failed (app down?)" };
  }
  if (!health?.ok) return { ok: false, reason: "health check failed (database?)" };
  if (health.build !== short) {
    // Live behind the tip: someone pushed and may be deploying (ship.sh takes ~4 min). A fresh tip waits
    // without a strike; a tip left undeployed for 30 min is built on and shipped with the next release.
    const behind = await runner("git", ["-C", cfg.repo, "merge-base", "--is-ancestor", String(health.build ?? ""), base], { timeoutMs: 30_000 });
    if (behind.code !== 0) return { ok: false, reason: `live build ${health.build} is not the deploy tip ${short} (mid-deploy?)` };
    const stamp = await runner("git", ["-C", cfg.repo, "log", "-1", "--format=%ct", base], { timeoutMs: 30_000 });
    const ageMin = (now() - Number(stamp.stdout.trim()) * 1000) / 60_000;
    if (!(ageMin >= UNDEPLOYED_GRACE_MIN)) return { ok: false, neutral: true, reason: `skipped: deploy tip ${short} is not live yet (live ${health.build})` };
  }

  const lane = cfg.implLane;
  if (lane === "claude") {
    const found = await runner("claude", ["--version"], { timeoutMs: 30_000 });
    if (found.code !== 0) return { ok: false, reason: "claude CLI unavailable" };
  } else if (lane === "codex") {
    const busy = await codexQuota(runner);
    if (busy) return { ok: false, neutral: true, reason: `skipped: Codex unavailable (${busy})` };
  } else return { ok: false, reason: "AUTO_IMPL_LANE must be claude or codex" };
  return { ok: true, base, short, lane };
}

/** null when Codex has headroom, else the reason it does not (same snapshot `dispatch` reads). */
async function codexQuota(runner) {
  let limits;
  try {
    const quota = await runner("python3", ["-c", "import sys,os,json; sys.path.insert(0, os.path.expanduser('~/.claude')); import statusline_agents as s; print(json.dumps(s.codex_limits() or {}))"], { timeoutMs: 60_000 });
    if (quota.code !== 0) return "codex quota unreadable";
    limits = JSON.parse(quota.stdout);
  } catch {
    return "codex quota unreadable";
  }
  const primary = limits?.primary?.used_percent;
  const secondary = limits?.secondary?.used_percent;
  if (!Number.isFinite(primary)) return "codex quota unreadable";
  if (primary >= 90) return `codex quota: 5h window at ${Math.round(primary)}%`;
  if (secondary >= 95) return `codex quota: 7-day window at ${Math.round(secondary)}%`;
  return null;
}
