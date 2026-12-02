import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const home = homedir();
const config = (...parts) => join(home, ".config", ...parts);
function setting(env, name, path, read) {
  if (env[name] !== undefined) return env[name];
  try { return read(path, "utf8").trim(); }
  catch (err) { if (err.code !== "ENOENT") throw err; return ""; }
}

export function loadConfig(env = process.env, read = readFileSync) {
  const base = env.PI_STATE_DIR ?? join(home, ".local/state");
  const stateDir = join(base, "profitdoctor-autoapply");
  const minutes = (name, d) => Number(env[name] ?? d) * 60_000;
  const limit = Number(env.AUTO_MAX_PER_RUN ?? 3);
  return {
    repo: env.PI_REPO ?? join(home, "Desktop/Projects/web/ProfitDoctor"),
    branch: env.PI_BRANCH ?? "profitindex",
    api: (env.PI_API ?? "https://profit.doctor").replace(/\/+$/, ""),
    base, stateDir, oldStateDir: join(base, "profitindex-autoapply"),
    workDir: join(stateDir, "work"), deployLock: join(stateDir, "release.lock"), haltFile: join(stateDir, "HALT"),
    watchCursor: join(stateDir, "watch-cursor.json"),
    authors: (env.AUTO_AUTHORS ?? "Serhii").split(",").map((s) => s.trim()).filter(Boolean),
    implLane: env.AUTO_IMPL_LANE ?? "claude",
    maxPerRun: Number.isFinite(limit) ? Math.min(3, Math.max(0, Math.floor(limit))) : 3,
    token: setting(env, "AUTO_TOKEN", config("profitdoctor", "auto-token"), read),
    notifyUrl: setting(env, "NOTIFY_URL", config("ntfy", "profitdoctor.url"), read),
    neonDirectUrlFile: env.PI_NEON_DIRECT_URL_FILE ?? config("neon", "profitdoctor-direct.url"),
    // Read credentials only when actually deploying, and pass them only to Wrangler.
    cloudflareEnv: () => ({
      CLOUDFLARE_API_TOKEN: setting(env, "CLOUDFLARE_API_TOKEN", config("cloudflare", "claude.token"), read),
      CLOUDFLARE_ACCOUNT_ID: setting(env, "CLOUDFLARE_ACCOUNT_ID", config("cloudflare", "account.id"), read),
    }),
    vaultLogDir: env.PI_VAULT_LOGS ?? join(home, "Documents/obsidian-vault/vault/logs/profitdoctor-autoapply"),
    dryRun: env.AUTO_DRY_RUN === "1",
    timeouts: { model: minutes("AUTO_MODEL_MIN", 10), codex: minutes("AUTO_CODEX_MIN", 90), gate: minutes("AUTO_GATE_MIN", 25), migration: minutes("AUTO_MIGRATION_MIN", 30), deploy: minutes("AUTO_DEPLOY_MIN", 20) },
  };
}

/** Move the journal, answers ledger, cursor and HALT as a unit before opening any of them. */
export function initStateDir(cfg) {
  if (cfg.oldStateDir && !existsSync(cfg.stateDir)) {
    try { renameSync(cfg.oldStateDir, cfg.stateDir); }
    catch (err) {
      if (err.code !== "ENOENT" && !((err.code === "EEXIST" || err.code === "ENOTEMPTY") && existsSync(cfg.stateDir))) throw err;
    }
  }
  mkdirSync(cfg.stateDir, { recursive: true, mode: 0o700 });
}
