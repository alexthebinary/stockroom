import { DurableObject } from "cloudflare:workers";

// One container serves everything: the API and the built PWA, as on the Dell.
// It sleeps after IDLE_MS without requests; the next request wakes it
// (a few seconds: boot, `prisma migrate deploy`, then the server).
const PORT = 4100;
const IDLE_MS = 15 * 60 * 1000;

interface Env {
  APP: DurableObjectNamespace<App>;
  EMAIL: SendEmail;
  DATABASE_URL: string;
  APP_VERSION?: string;
  CLARIFY_URL?: string;
  CLARIFY_SECRET?: string;
  TYPESAFE_API_KEY?: string;
  AUTO_TOKEN?: string;
  NOTIFY_URL?: string;
  ANTHROPIC_API_KEY?: string;
  MAIL_SECRET?: string;
  MAIL_URL?: string;
  CHANNEL_SECRET_KEY?: string;
}

const PASSED = ["DATABASE_URL", "APP_VERSION", "CLARIFY_URL", "CLARIFY_SECRET", "TYPESAFE_API_KEY", "AUTO_TOKEN", "NOTIFY_URL", "ANTHROPIC_API_KEY", "MAIL_SECRET", "MAIL_URL", "CHANNEL_SECRET_KEY"] as const;

async function sendMail(request: Request, env: Env): Promise<Response> {
  const supplied = request.headers.get("x-mail-secret");
  if (!supplied || !env.MAIL_SECRET) return new Response(null, { status: 404 });
  const encoder = new TextEncoder();
  // Compare fixed-length digests so inputs of different lengths use the same comparison.
  const [actual, expected] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(supplied)),
    crypto.subtle.digest("SHA-256", encoder.encode(env.MAIL_SECRET)),
  ]);
  if (!crypto.subtle.timingSafeEqual(actual, expected)) return new Response(null, { status: 404 });

  const body = await request.json<{
    to?: unknown;
    subject?: unknown;
    text?: unknown;
    replyTo?: unknown;
  }>().catch(() => null);
  if (!body || typeof body.to !== "string" || typeof body.subject !== "string" || typeof body.text !== "string"
      || (body.replyTo !== undefined && typeof body.replyTo !== "string")) {
    return Response.json({ ok: false, error: "Invalid mail request" }, { status: 400 });
  }

  try {
    const { messageId } = await env.EMAIL.send({
      to: body.to,
      from: { email: "mail@profit.doctor", name: "Profit.Doctor" },
      subject: body.subject,
      text: body.text,
      replyTo: body.replyTo,
    });
    return Response.json({ ok: true, messageId });
  } catch (error) {
    return Response.json({ ok: false, error: error instanceof Error ? error.message : "Email sending failed" }, { status: 502 });
  }
}

export class App extends DurableObject<Env> {
  private starting: Promise<void> | undefined;
  private ready = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    if (ctx.container?.running) {
      void ctx.blockConcurrencyWhile(() => ctx.container!.setInactivityTimeout(IDLE_MS));
    }
  }

  async fetch(request: Request): Promise<Response> {
    if (!this.ready || !this.ctx.container!.running) this.starting ??= this.start().finally(() => {
      this.starting = undefined;
    });
    if (this.starting) await this.starting;

    const url = new URL(request.url);
    const forwarded = new Request(`http://container${url.pathname}${url.search}`, request);
    // The app builds absolute links and secure cookies from these.
    forwarded.headers.set("x-forwarded-proto", "https");
    forwarded.headers.set("x-forwarded-host", url.host);
    return this.ctx.container!.getTcpPort(PORT).fetch(forwarded);
  }

  private async start(): Promise<void> {
    const container = this.ctx.container!;
    const version = this.env.APP_VERSION ?? "dev";
    if (container.running) {
      // A deploy leaves the old container running; replace it once per new build.
      const info = await container.inspect();
      if (info && (info.image !== container.images.base || info.labels?.version !== version)) {
        await container.destroy();
        for (let i = 0; i < 100 && container.running; i++) await scheduler.wait(100);
      }
    }
    if (!container.running) {
      const env: Record<string, string> = { PORT: String(PORT) };
      for (const key of PASSED) {
        const value = this.env[key];
        if (value) env[key] = value;
      }
      container.start({ image: container.images.base, instance: "basic", enableInternet: true, env, labels: { version } });
      this.ctx.waitUntil(container.monitor().catch((error: unknown) => console.error("container exited:", error)));
    }
    await container.setInactivityTimeout(IDLE_MS);

    const port = container.getTcpPort(PORT);
    for (let attempt = 0; attempt < 300; attempt++) {
      try {
        const response = await port.fetch("http://container/api/health", { signal: AbortSignal.timeout(1000) });
        await response.body?.cancel();
        if (response.ok) {
          this.ready = true;
          return;
        }
      } catch {
        // not listening yet
      }
      await scheduler.wait(200);
    }
    throw new Error(`container did not answer /api/health on ${PORT}`);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "POST" && new URL(request.url).pathname === "/internal/mail") {
      return sendMail(request, env);
    }
    return env.APP.getByName("main").fetch(request);
  },
} satisfies ExportedHandler<Env>;
