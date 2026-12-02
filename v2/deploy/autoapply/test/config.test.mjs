import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { initStateDir, loadConfig } from "../config.mjs";

test("defaults target Cloudflare and read feedback settings from one-line files", () => {
  const home = homedir();
  const reads = [];
  const cfg = loadConfig({}, (path) => {
    reads.push(path);
    return path.endsWith("auto-token") ? "file-token\n" : "https://ntfy.example/topic\n";
  });
  assert.equal(cfg.repo, join(home, "Desktop/Projects/web/ProfitDoctor"));
  assert.equal(cfg.api, "https://profit.doctor");
  assert.equal(cfg.implLane, "claude");
  assert.equal(cfg.maxPerRun, 3);
  assert.deepEqual(cfg.authors, ["Serhii"]);
  assert.equal(cfg.timeouts.codex, 5_400_000);
  assert.equal(cfg.token, "file-token");
  assert.equal(cfg.notifyUrl, "https://ntfy.example/topic");
  assert.deepEqual(reads, [join(home, ".config/profitdoctor/auto-token"), join(home, ".config/ntfy/profitdoctor.url")]);
  assert.equal(cfg.vaultLogDir, join(home, "Documents/obsidian-vault/vault/logs/profitdoctor-autoapply"));
  assert.equal(loadConfig({ AUTO_MAX_PER_RUN: "99", AUTO_TOKEN: "", NOTIFY_URL: "" }).maxPerRun, 3);
});

for (const lane of ["codex", "claude"]) {
  test(`config honors explicit note and timeout overrides in the ${lane} lane`, () => {
    const env = { AUTO_TOKEN: "override", NOTIFY_URL: "", AUTO_IMPL_LANE: lane, AUTO_MAX_PER_RUN: "2", AUTO_CODEX_MIN: "7" };
    const cfg = loadConfig(env, () => assert.fail("environment overrides must skip the files"));
    assert.equal(cfg.token, "override");
    assert.equal(cfg.notifyUrl, "");
    assert.equal(cfg.implLane, lane);
    assert.equal(cfg.maxPerRun, 2);
    assert.equal(cfg.timeouts.codex, 420_000);
  });
}

test("first start preserves the old journal, HALT and answered-question ledger", (t) => {
  const base = mkdtempSync(join(tmpdir(), "autoapply-state-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const cfg = loadConfig({ PI_STATE_DIR: base, AUTO_TOKEN: "", NOTIFY_URL: "" });
  mkdirSync(cfg.oldStateDir);
  const files = { HALT: "*\n", "runs.jsonl": "{}\n", "answers.json": "{}", "watch-cursor.json": '{"id":"last"}' };
  for (const [name, contents] of Object.entries(files)) writeFileSync(join(cfg.oldStateDir, name), contents);
  initStateDir(cfg);
  assert.equal(existsSync(cfg.oldStateDir), false);
  for (const [name, contents] of Object.entries(files)) assert.equal(readFileSync(join(cfg.stateDir, name), "utf8"), contents);
  mkdirSync(cfg.oldStateDir);
  writeFileSync(join(cfg.oldStateDir, "HALT"), "other");
  initStateDir(cfg);
  assert.equal(readFileSync(cfg.haltFile, "utf8"), "*\n");
  assert.equal(readFileSync(join(cfg.oldStateDir, "HALT"), "utf8"), "other");
});
