import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const v2 = resolve(import.meta.dirname, "..");
const repo = resolve(v2, "..");
const base = process.argv[2] ?? "origin/profitindex";
const gitPaths = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).split("\0").filter(Boolean);

const changed = [...new Set([
  ...gitPaths("diff", "--name-only", "--no-renames", "-z", base, "--"),
  ...gitPaths("ls-files", "--others", "--exclude-standard", "-z"),
])];
const project = /^v2\/(apps\/(api|web)|packages\/domain)\//;
const moduleFile = /\.(?:[cm]?[jt]s|[jt]sx|css|json)$/;
const configFile = /(?:^|\/)(?:package(?:-lock)?\.json|(?:vite|vitest)\.config\.[cm]?[jt]s|tsconfig[^/]*\.json)$/;
const testSupport = /^(?:v2\/(?:apps\/(?:api|web)|packages\/domain)\/(?:test|tests)\/)(?!.*\.(?:test|spec)\.[cm]?[jt]sx?$)/;
const code = changed.filter((file) => project.test(file) && moduleFile.test(file));

function run(command, args, cwd = v2) {
  try {
    execFileSync(command, args, { cwd, stdio: "inherit" });
  } catch (error) {
    process.exit(error.status || 1);
  }
}

if (changed.some((file) =>
  configFile.test(file) || testSupport.test(file) ||
  file === ".claude/verify.sh" || file.startsWith("v2/scripts/") || file.startsWith("v2/apps/api/prisma/") ||
  file === "v2/apps/api/prisma.config.ts" || file === "v2/docker/init-test-db.sql"
) || code.some((file) => !existsSync(resolve(repo, file)))) {
  console.log("test-related: dependencies, test setup, schema, or removed code changed; running the full suite");
  run("npm", ["run", "check:full"]);
  process.exit(0);
}

const domain = code.filter((file) => file.startsWith("v2/packages/domain/"));
const web = code.filter((file) => file.startsWith("v2/apps/web/"));
const api = code.filter((file) => file.startsWith("v2/apps/api/"));
const webSources = web.some((file) => file.startsWith("v2/apps/web/src/"));

// Vitest traces imports, but some API tests load web components from a
// computed path. Include those tests when a web source they can read changes.
if (webSources) {
  const apiTestDir = resolve(v2, "apps/api/test");
  for (const file of readdirSync(apiTestDir, { recursive: true })) {
    if (file.endsWith(".test.ts") && readFileSync(resolve(apiTestDir, file), "utf8").includes("web/src/")) {
      api.push(`v2/apps/api/test/${file}`);
    }
  }
}
if (changed.some((file) => file.startsWith("v2/docs/help/"))) api.push("v2/apps/api/test/help.test.ts");
if (changed.includes("v2/deploy/compose.yaml")) api.push("v2/apps/api/test/ops-review.test.ts");

const fullWeb = changed.some((file) => file === "v2/apps/web/index.html" || file.startsWith("v2/apps/web/public/"));
if (!domain.length && !web.length && !api.length && !fullWeb) {
  console.log(`test-related: no code changed vs ${base}, no tests to run`);
  process.exit(0);
}

function related(cwd, files, extraArgs = []) {
  if (!files.length) return;
  run(process.execPath, [
    resolve(v2, "node_modules/vitest/vitest.mjs"), "related", "--run", "--passWithNoTests",
    ...extraArgs, ...[...new Set(files)].map((file) => resolve(repo, file)),
  ], resolve(v2, cwd));
}

console.log(`test-related: checking changes vs ${base}`);
related("packages/domain", domain);
if (fullWeb) run("npm", ["test", "-w", "@pi/web"]);
else related(".", [...web, ...domain], ["--dir", "apps/web/test"]);
if ((api.length || domain.length) && !existsSync(resolve(v2, "apps/api/src/generated/prisma/client.ts"))) {
  run("npm", ["run", "generate", "-w", "@pi/api"]);
}
related("apps/api", [...api, ...domain]);
