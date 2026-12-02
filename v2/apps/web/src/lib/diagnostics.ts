/**
 * What the device knew when someone reported a problem: the last few errors
 * (script errors and failed API calls), the screen and the build. Sent with
 * beta feedback so a bug report arrives with its evidence.
 */
declare const __APP_BUILD__: string;

type Problem = { at: string; message: string };
const recent: Problem[] = [];

/** The container image is built without a commit, so the stamped value is "dev". */
function embeddedBuild() {
  return typeof __APP_BUILD__ === "string" && __APP_BUILD__ ? __APP_BUILD__ : "dev";
}

let cachedBuild: string | null = null;
let loading: Promise<string> | null = null;

function reportedBuild(): Promise<string> {
  const embedded = embeddedBuild();
  if (embedded !== "dev") return Promise.resolve(embedded);
  if (cachedBuild) return Promise.resolve(cachedBuild);
  if (!loading) {
    loading = fetch("/api/health")
      .then(async (response) => {
        const body = await response.json().catch(() => null) as { build?: unknown } | null;
        const build = body && typeof body.build === "string" && body.build ? body.build : "dev";
        cachedBuild = build;
        return build;
      })
      .catch(() => {
        cachedBuild = "dev";
        return "dev";
      });
  }
  return loading;
}

export function recordProblem(message: string) {
  recent.push({ at: new Date().toISOString().slice(11, 19), message: message.slice(0, 300) });
  if (recent.length > 15) recent.shift();
}

export function watchProblems() {
  void reportedBuild();
  window.addEventListener("error", (event) => recordProblem(event.message));
  window.addEventListener("unhandledrejection", (event) => recordProblem(String(event.reason?.message ?? event.reason)));
}

export async function deviceContext() {
  return {
    userAgent: navigator.userAgent,
    viewport: `${window.innerWidth}×${window.innerHeight}`,
    colorScheme: document.documentElement.dataset.mantineColorScheme ?? "",
    standalone: window.matchMedia("(display-mode: standalone)").matches,
    build: await reportedBuild(),
    errors: [...recent],
  };
}
