import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const { values } = parseArgs({ options: {
  url: { type: "string", default: "https://profit.doctor" },
  runs: { type: "string", default: "3" },
  viewport: { type: "string", multiple: true },
  route: { type: "string", multiple: true },
} });
const origin = new URL(values.url).origin;
const runs = Number(values.runs);
const headings = { "/": /^Good (morning|afternoon|evening)/, "/bills": /^Bills$/, "/items": /^(Stock|Items)$/ };
const devices = {
  desktop: { viewport: { width: 1440, height: 900 }, cpu: 1 },
  mobile: { viewport: { width: 390, height: 699 }, cpu: 4, mobile: true },
};
const viewports = values.viewport ?? Object.keys(devices);
const routes = values.route ?? Object.keys(headings);
if (!Number.isInteger(runs) || runs < 1 || viewports.some((key) => !Object.hasOwn(devices, key)) ||
    routes.some((route) => !Object.hasOwn(headings, route))) {
  throw new Error("Choose positive --runs, --viewport desktop/mobile and --route /, /bills or /items");
}

const profiles = await fetch(new URL("/api/profiles", origin), { method: "GET", redirect: "error" });
if (!profiles.ok) throw new Error(`Profile GET returned ${profiles.status}`);
const admin = (await profiles.json()).find(({ job }) => job === "ADMIN");
if (!admin) throw new Error("No ADMIN profile in the benchmark company");

const scratch = await mkdtemp(fileURLToPath(new URL("../../../node_modules/.pi-perf-", import.meta.url)));
const extension = join(scratch, "get-only");
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (ms) => Math.round(ms);

try {
  // A Chrome network rule guards all requests without Playwright routing's
  // cache bypass. A fresh Chrome profile gives each pair an empty HTTP cache.
  await mkdir(extension);
  await writeFile(join(extension, "manifest.json"), JSON.stringify({
    manifest_version: 3,
    name: "Profit.Doctor benchmark GET guard",
    version: "1",
    permissions: ["declarativeNetRequest"],
    host_permissions: ["<all_urls>"],
    declarative_net_request: {
      rule_resources: [{ id: "get_only", enabled: true, path: "rules.json" }],
    },
  }));
  const rules = [
    { id: 1, priority: 1, action: { type: "block" }, condition: { urlFilter: "|http" } },
    {
      id: 2, priority: 2, action: { type: "allow" },
      condition: { urlFilter: `|${origin}/`, requestMethods: ["get"] },
    },
  ];
  await writeFile(join(extension, "rules.json"), JSON.stringify(rules));

  for (const viewport of viewports) {
    const device = devices[viewport];
    for (const route of routes) {
      for (let run = 1, attempt = 1; run <= runs;) {
        const userDataDir = await mkdtemp(join(scratch, "profile-"));
        const context = await chromium.launchPersistentContext(userDataDir, {
          executablePath: "/usr/bin/google-chrome",
          args: ["--disable-quic", "--enable-unsafe-extension-debugging"],
          ignoreDefaultArgs: ["--disable-extensions"],
          viewport: device.viewport,
          isMobile: device.mobile,
          hasTouch: device.mobile,
          serviceWorkers: "block",
        });
        try {
          const browser = context.browser();
          const extensionSession = await browser.newBrowserCDPSession();
          await extensionSession.send("Extensions.loadUnpacked", { path: extension });
          await extensionSession.detach();
          if (viewport === viewports[0] && route === routes[0] && run === 1 && attempt === 1) {
            console.error(`Chrome ${browser.version()} | ${origin} | ${runs} cold/warm pair(s) per case`);
          }
          await context.addInitScript((profile) => {
            localStorage.setItem("pi.profile", JSON.stringify(profile));
            localStorage.setItem("pi.practiced", "1");
            window.loadTimeLcp = 0;
            new PerformanceObserver((list) => {
              window.loadTimeLcp = list.getEntries().at(-1)?.startTime ?? window.loadTimeLcp;
            }).observe({ type: "largest-contentful-paint", buffered: true });
          }, admin);
          const measurements = [];
          for (const cache of ["cold", "warm"]) {
            const page = await context.newPage();
            const cdp = await context.newCDPSession(page);
            await cdp.send("Network.enable");
            if (device.mobile) {
              await cdp.send("Emulation.setCPUThrottlingRate", { rate: device.cpu });
              await cdp.send("Network.emulateNetworkConditions", {
                offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 93_750,
              });
            }
            const requests = [];
            const errors = [];
            page.on("pageerror", (error) => errors.push(error.name + ": " + error.message.split("\n")[0].replace(/https?:\/\/[^ )]+/g, "[URL]")));
            const pending = new Set();
            const byId = new Map();
            let lastActivity = Date.now();
            cdp.on("Network.requestWillBeSent", (event) => {
              const url = new URL(event.request.url);
              if (url.origin !== origin || byId.has(event.requestId)) return;
              const request = { path: url.pathname, start: event.timestamp };
              requests.push(request);
              byId.set(event.requestId, request);
              pending.add(event.requestId);
              lastActivity = Date.now();
            });
            cdp.on("Network.responseReceived", ({ requestId, response }) => {
              const request = byId.get(requestId);
              if (request) {
                request.status = response.status;
                request.cache = request.cache || Boolean(response.fromDiskCache);
                request.encoding = Object.entries(response.headers)
                  .find(([name]) => name.toLowerCase() === "content-encoding")?.[1] ?? "identity";
              }
            });
            cdp.on("Network.requestServedFromCache", ({ requestId }) => {
              const request = byId.get(requestId);
              if (request) request.cache = true;
            });
            const finish = ({ requestId, timestamp }) => {
              const request = byId.get(requestId);
              if (!request) return;
              request.end = timestamp;
              pending.delete(requestId);
              lastActivity = Date.now();
            };
            cdp.on("Network.loadingFinished", finish);
            cdp.on("Network.loadingFailed", (event) => {
              const request = byId.get(event.requestId);
              if (request) request.error = event.errorText;
              finish(event);
            });

            await page.goto(new URL(route, origin).href, { waitUntil: "domcontentloaded", timeout: 60_000 });
            try {
              await page.getByRole("heading", { name: headings[route], level: 1 }).waitFor({ timeout: 15_000 });
            } catch (error) {
              console.error(JSON.stringify({
                errors,
                pending: pending.size,
                requests: requests.map(({ path, status, error }) => ({ path, status, error })),
                h1: await page.locator("h1").count(),
              }));
              throw error;
            }
            const deadline = Date.now() + 30_000;
            while ((pending.size || Date.now() - lastActivity < 900) && Date.now() < deadline) await pause(100);
            if (pending.size) throw new Error(`Requests did not settle for ${route}`);
            if (errors.length) throw new Error(`Page errors: ${errors.join(", ")}`);

            const timing = await page.evaluate(() => {
              const nav = performance.getEntriesByType("navigation")[0];
              const resources = performance.getEntriesByType("resource")
                .filter((entry) => new URL(entry.name).origin === location.origin);
              const bytes = (pattern) => resources
                .filter((entry) => pattern.test(new URL(entry.name).pathname))
                .reduce((sum, entry) => sum + (entry.transferSize ? entry.encodedBodySize : 0), 0);
              return {
                ttfb: Math.round(nav.responseStart),
                fcp: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0),
                lcp: Math.round(window.loadTimeLcp),
                transfer: nav.transferSize + resources.reduce((sum, entry) => sum + entry.transferSize, 0),
                js: bytes(/\.js$/),
                css: bytes(/\.css$/),
              };
            });
            if (!timing.fcp || !timing.lcp) throw new Error(`Missing paint metrics for ${route}`);
            const cached = requests.filter((request) => request.cache).length;
            if (cache === "warm" && !cached) throw new Error(`No warm cache hits for ${route}`);
            const start = requests[0].start;
            const api = requests.filter(({ path }) => path.startsWith("/api/")).map((request) => ({
              path: request.path, status: request.status ?? null, error: request.error,
              start: round((request.start - start) * 1_000),
              end: request.end === undefined ? null : round((request.end - start) * 1_000),
            }));
            measurements.push({
              viewport, route, run, cache, ...timing,
              requests: requests.length,
              cached,
              static: requests.filter(({ path }) => /\.(js|css|woff2)$/.test(path))
                .map(({ path, encoding }) => ({ path, encoding })),
              api,
            });
            await page.close();
          }
          for (const measurement of measurements) console.log(JSON.stringify(measurement));
          run++;
          attempt = 1;
        } catch (error) {
          console.error(`${viewport} ${route}, pair ${run}, attempt ${attempt} failed: ${error.message.split("\n")[0]}`);
          if (attempt++ === 3) throw error;
        } finally {
          await context.close();
          await rm(userDataDir, { recursive: true, force: true });
        }
      }
    }
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
