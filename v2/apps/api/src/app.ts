import { DERIVED, DomainError, MACHINES } from "@pi/domain";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import type { Clarifier } from "./ai/clarifier";
import type { HelpModel } from "./ai/help";
import type { JevHelp } from "./ai/jev";
import type { Reader } from "./ai/reader";
import { CHANNEL_WEBHOOK_PATH, registerChannels } from "./channels/routes";
import { type Companies, scopedDb } from "./companies";
import type { Db } from "./db";
import type { Profile } from "./generated/prisma/client";
import { parse, sendError } from "./http";
import { sendMail } from "./mail";
import { registerAccounting } from "./routes/accounting";
import { registerAdjustments } from "./routes/adjustments";
import { registerAi } from "./routes/ai";
import { registerBundles } from "./routes/bundles";
import { registerCompanies } from "./routes/companies";
import { registerCatalog } from "./routes/catalog";
import { registerFeedback, requireAutoToken } from "./routes/feedback";
import { registerQuestions } from "./routes/questions";
import { registerHelp } from "./routes/help";
import { registerItemsBatch } from "./routes/itemsBatch";
import { registerMargin } from "./routes/margin";
import { registerVendorsBatch } from "./routes/vendorsBatch";
import { registerPayables } from "./routes/payables";
import { registerOverview } from "./routes/overview";
import { registerPurchasing } from "./routes/purchasing";
import { registerReports } from "./routes/reports";
import { registerSales } from "./routes/sales";
import { registerSalesReturns } from "./routes/sales-returns";
import { registerReturns } from "./routes/returns";
import { registerSearch } from "./routes/search";
import { registerSetup } from "./routes/setup";
import { registerTransactionMap } from "./routes/transaction-map";
import { registerTransfers } from "./routes/transfers";

declare module "fastify" {
  interface FastifyRequest {
    profile: Profile | null;
  }
}

/** db is the request's company (see companies.ts); companies is null in tests and single-company installs.
 *  typesafeApiKey and judgeFetch inject Jev for judge(). Omit the key to read the env or the key file. */
export type Deps = { db: Db; reader: Reader | null; clarifier?: Clarifier | null; helpModel?: HelpModel | null; jevHelp?: JevHelp | null; companies?: Companies | null; typesafeApiKey?: string | null; judgeFetch?: typeof fetch };

const OPEN_WITHOUT_PROFILE = ["/api/companies", "/api/setup", "/api/profiles", "/api/health", "/api/feedback", "/api/questions"];
const MAIL_TEST_PATH = "/api/mail/test";
const mailTestBody = z.object({ to: z.string().trim().email() });

/**
 * Sent with every response. The app is reachable from the open internet with
 * no login (operator decision), so the browser is told exactly what the page
 * may do: run its own scripts and its WebAssembly barcode decoder, open the
 * camera on this origin only, talk only to this origin, and never be framed.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
  "X-Frame-Options": "DENY",
  // An open, login-free app: keep its address out of search results.
  "X-Robots-Tag": "noindex, nofollow",
};

export function buildApp(input: Deps): FastifyInstance {
  const main = input.db;
  const deps: Deps = { ...input, db: input.companies ? scopedDb(main) : main };
  const app = Fastify({
    logger: process.env.LOG_LEVEL || process.env.NODE_ENV === "production" ? { level: process.env.LOG_LEVEL || "info" } : false,
    bodyLimit: 15 * 1024 * 1024,
    // Cloudflared reaches us from the local Docker network. Public peers
    // cannot choose their quota identity by supplying forwarding headers.
    trustProxy: ["loopback", "uniquelocal"],
  });

  app.addHook("onSend", async (_request, reply, payload) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) reply.header(name, value);
    if (!reply.hasHeader("Cache-Control")) reply.header("Cache-Control", "no-store");
    return payload;
  });

  app.decorateRequest("profile", null);
  const companies = deps.companies;
  if (companies) app.addHook("onRequest", (request, reply, done) => {
    if (request.routeOptions.url === CHANNEL_WEBHOOK_PATH) return done();
    return companies.hook(request, reply, done);
  });

  /**
   * "Who's working" — no sign-in (operator decision). The device sends the
   * chosen profile on every request; it is stamped on whatever they do. Once
   * the team exists, a change without a profile is refused so nothing is
   * booked to nobody.
   */
  app.addHook("preHandler", async (request) => {
    if (request.routeOptions.url === MAIL_TEST_PATH || request.routeOptions.url === CHANNEL_WEBHOOK_PATH) return;
    const raw = request.headers["x-profile"];
    if (raw) {
      const id = Number(raw);
      const profile = Number.isInteger(id) ? await deps.db.profile.findUnique({ where: { id } }) : null;
      if (!profile || !profile.isActive) throw new DomainError("That profile is no longer active. Pick who's working again.", 401);
      request.profile = profile;
      return;
    }
    const isChange = !["GET", "HEAD", "OPTIONS"].includes(request.method);
    const open = OPEN_WITHOUT_PROFILE.some((prefix) => request.url.startsWith(prefix));
    if (isChange && !open && (await deps.db.profile.count({ where: { isActive: true } })) > 0) {
      throw new DomainError("Pick who's working first", 401);
    }
  });

  app.setErrorHandler((error: Error & { code?: string; statusCode?: number; meta?: unknown }, request, reply) => {
    if (error instanceof DomainError) return sendError(reply, error.status, error.message);
    const message = String(error.message ?? "");
    // Prisma's known errors, and Postgres errors surfaced through the driver adapter.
    if (error.code === "P2002" || /unique constraint/i.test(message)) return sendError(reply, 409, "That already exists");
    if (error.code === "P2025") return sendError(reply, 404, "That record was not found");
    if (error.code === "P2034" || /could not serialize|deadlock detected/i.test(message)) {
      return sendError(reply, 409, "Someone else changed this at the same moment. Try again.");
    }
    if (/violates check constraint|does not balance/i.test(message)) {
      return sendError(reply, 409, "That would break a stock or money rule (it may have changed while you were working). Refresh and try again.");
    }
    if (error.statusCode && error.statusCode < 500) return sendError(reply, error.statusCode, message);
    request.log.error(error);
    return sendError(reply, 500, "Something went wrong on our side. Nothing was saved.");
  });

  // Liveness for the deploy scripts: a real database round-trip, and which commit is running.
  app.get("/api/state-machines", async () => ({ machines: MACHINES, derived: DERIVED }));

  app.get("/api/health", async (_request, reply) => {
    const build = process.env.APP_VERSION ?? "dev";
    try {
      await deps.db.$queryRaw`SELECT 1`;
      return { ok: true, build };
    } catch {
      return reply.status(503).send({ ok: false, build });
    }
  });

  app.post(MAIL_TEST_PATH, { onRequest: async (request) => requireAutoToken(request) }, async (request) => {
    const { to } = parse(mailTestBody, request.body);
    return sendMail({ to, subject: "Profit.Doctor test email", text: "This is a test email from Profit.Doctor." });
  });

  registerSetup(app, deps);
  registerItemsBatch(app, deps);
  registerCatalog(app, deps);
  registerVendorsBatch(app, deps);
  registerAccounting(app, deps);
  registerTransactionMap(app, deps);
  registerPurchasing(app, deps);
  registerSales(app, deps);
  registerChannels(app, deps.db, main, deps.companies);
  registerSalesReturns(app, deps);
  registerReturns(app, deps);
  registerPayables(app, deps);
  registerReports(app, deps);
  registerMargin(app, deps);
  registerOverview(app, deps);
  registerSearch(app, deps);
  registerAdjustments(app, deps);
  registerTransfers(app, deps);
  registerBundles(app, deps);
  registerAi(app, deps);
  registerCompanies(app, deps);
  // Feedback and the questions for Serhii are one queue for the whole install, whichever company the tester is in.
  registerFeedback(app, { ...deps, db: main });
  registerQuestions(app, { ...deps, db: main });
  registerHelp(app, { ...deps, db: main });
  return app;
}
