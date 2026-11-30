import { basename } from "node:path";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";

/** Files that must be re-checked on every load, so an update reaches installed phones. */
const ALWAYS_FRESH = new Set(["index.html", "sw.js", "registerSW.js", "manifest.webmanifest"]);

/**
 * Serve the built PWA from the API, so one container is the whole app.
 * Hashed files under /assets never change and are cached for a year; the
 * shell and the service worker are always revalidated, which is what lets
 * `autoUpdate` roll a new version out to phones on their next open.
 */
export async function serveWeb(app: FastifyInstance, root: string) {
  await app.register(fastifyStatic, {
    root,
    wildcard: false,
    cacheControl: false,
    preCompressed: true,
    globIgnore: ["**/*.br", "**/*.gz"],
    setHeaders(res, path) {
      const file = basename(path).replace(/\.(?:br|gz)$/, "");
      if (path.includes("/assets/")) res.header("Cache-Control", "public, max-age=31536000, immutable");
      else if (ALWAYS_FRESH.has(file)) res.header("Cache-Control", "no-cache");
      else res.header("Cache-Control", "public, max-age=3600");
    },
  });
  app.setNotFoundHandler((request, reply) => {
    const path = request.url.split("?", 1)[0]!;
    if (path === "/assets" || path.startsWith("/assets/") || ALWAYS_FRESH.has(path.slice(1))) {
      return reply.header("Cache-Control", "no-store").status(404).send({ error: "Not found" });
    }
    if ((request.method === "GET" || request.method === "HEAD") && !path.startsWith("/api/")) {
      return reply.header("Cache-Control", "no-cache").sendFile("index.html");
    }
    return reply.status(404).send({ error: "Not found" });
  });
}
