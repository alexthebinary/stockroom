import { DurableObject } from "cloudflare:workers";

// One container serves everything: the API and the built PWA, as on the Dell.
// It sleeps after IDLE_MS without requests; the next request wakes it
// (a few seconds: boot, `prisma migrate deploy`, then the server).
const PORT = 4100;
const IDLE_MS = 15 * 60 * 1000;
const DEFAULT_LABEL_MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";

interface Env {
  APP: DurableObjectNamespace<App>;
  EMAIL: SendEmail;
  AI: Ai;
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
  AI_SECRET?: string;
  AI_URL?: string;
  LABEL_MODEL?: string;
  CHANNEL_SECRET_KEY?: string;
}

const PASSED = ["DATABASE_URL", "APP_VERSION", "CLARIFY_URL", "CLARIFY_SECRET", "TYPESAFE_API_KEY", "AUTO_TOKEN", "NOTIFY_URL", "ANTHROPIC_API_KEY", "MAIL_SECRET", "MAIL_URL", "AI_SECRET", "AI_URL", "CHANNEL_SECRET_KEY"] as const;

async function matchesSecret(supplied: string | null, secret: string | undefined): Promise<boolean> {
  if (!supplied || !secret) return false;
  const encoder = new TextEncoder();
  // Compare fixed-length digests so inputs of different lengths use the same comparison.
  const [actual, expected] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(supplied)),
    crypto.subtle.digest("SHA-256", encoder.encode(secret)),
  ]);
  return crypto.subtle.timingSafeEqual(actual, expected);
}

async function sendMail(request: Request, env: Env): Promise<Response> {
  if (!await matchesSecret(request.headers.get("x-mail-secret"), env.MAIL_SECRET)) return new Response(null, { status: 404 });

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

async function readLabel(request: Request, env: Env): Promise<Response> {
  if (!await matchesSecret(request.headers.get("x-ai-secret"), env.AI_SECRET)) return new Response(null, { status: 404 });

  const body = await request.json<{ image?: unknown; prompt?: unknown }>().catch(() => null);
  if (!body || typeof body.image !== "string" || !body.image.startsWith("data:image/") || typeof body.prompt !== "string") {
    return new Response(null, { status: 400 });
  }

  const model = env.LABEL_MODEL || DEFAULT_LABEL_MODEL;
  const input = {
    messages: [{
      role: "user",
      content: [{ type: "image_url", image_url: { url: body.image } }, { type: "text", text: body.prompt }],
    }],
    max_tokens: 512,
    temperature: 0,
  } satisfies Ai_Cf_Meta_Llama_3_2_11B_Vision_Instruct_Messages;
  try {
    const result = await env.AI.run(model, input);
    return Response.json({ text: result.response ?? "", model });
  } catch {
    return new Response(null, { status: 502 });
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
    if (request.method === "POST") {
      const path = new URL(request.url).pathname;
      if (path === "/internal/mail") return sendMail(request, env);
      if (path === "/internal/ai/label") return readLabel(request, env);
    }
    return env.APP.getByName("main").fetch(request);
  },
} satisfies ExportedHandler<Env>;
