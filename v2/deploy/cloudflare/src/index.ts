import { DurableObject } from "cloudflare:workers";

// One container serves everything: the API and the built PWA, as on the Dell.
// It sleeps after IDLE_MS without requests; the next request wakes it
// (a few seconds: boot, `prisma migrate deploy`, then the server).
const PORT = 4100;
const IDLE_MS = 15 * 60 * 1000;

interface Env {
  APP: DurableObjectNamespace<App>;
  DATABASE_URL: string;
  APP_VERSION?: string;
  CLARIFY_URL?: string;
  CLARIFY_SECRET?: string;
  TYPESAFE_API_KEY?: string;
  AUTO_TOKEN?: string;
  NOTIFY_URL?: string;
  ANTHROPIC_API_KEY?: string;
}

const PASSED = ["DATABASE_URL", "APP_VERSION", "CLARIFY_URL", "CLARIFY_SECRET", "TYPESAFE_API_KEY", "AUTO_TOKEN", "NOTIFY_URL", "ANTHROPIC_API_KEY"] as const;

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
    return env.APP.getByName("main").fetch(request);
  },
} satisfies ExportedHandler<Env>;
