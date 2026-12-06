import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { client, ok, resetDb, testDb } from "./helpers";

beforeEach(resetDb);

describe("profile email", () => {
  const profile = { name: "Ada Admin", job: "ADMIN" };

  it("stores the trimmed lowercase email on profile creation", async () => {
    const { body } = ok(await client().post("/api/profiles", { ...profile, email: "  Ada@Example.COM  " }));
    expect(body.email).toBe("ada@example.com");
    expect(await testDb().profile.findUnique({ where: { id: body.id } })).toMatchObject({ email: "ada@example.com" });
  });

  it("rejects an invalid email on create and update", async () => {
    const c = client();
    const invalid = { error: "Enter a valid email address" };
    expect(await c.post("/api/profiles", { ...profile, email: "invalid" })).toEqual({ status: 400, body: invalid });
    const { body } = ok(await c.post("/api/profiles", profile));
    expect(await c.put(`/api/profiles/${body.id}`, { email: "invalid" })).toEqual({ status: 400, body: invalid });
  });

  it("adds an email to an existing profile and shows it to the selected profile", async () => {
    const c = client();
    const { body } = ok(await c.post("/api/profiles", profile));
    const selected = client(body.id);
    const { body: updated } = ok(await selected.put(`/api/profiles/${body.id}`, { email: " Ada.New@Example.COM " }));
    expect(updated.email).toBe("ada.new@example.com");
    expect(ok(await selected.get("/api/profiles")).body[0].email).toBe("ada.new@example.com");
    expect(ok(await c.get("/api/profiles")).body[0]).not.toHaveProperty("email");
  });

  it("still creates a profile without an email", async () => {
    const { body } = ok(await client().post("/api/profiles", profile));
    expect(body).toMatchObject({ ...profile, email: null });
  });
});

describe("test mail", () => {
  const payload = { to: "ada@example.com" };

  beforeEach(async () => {
    vi.stubEnv("AUTO_TOKEN", "auto-test");
    vi.stubEnv("MAIL_SECRET", "mail-test");
    vi.stubEnv("MAIL_URL", undefined);
    await testDb().profile.create({ data: { name: "Ada Admin", job: "ADMIN" } });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("returns 404 without the automation token even when there are active profiles", async () => {
    expect((await client().post("/api/mail/test", payload)).status).toBe(404);
  });

  it("returns the unconfigured result without making a network request", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const response = await client().app.inject({ method: "POST", url: "/api/mail/test", headers: { "x-auto-token": "auto-test" }, payload });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: false, error: "mail not configured" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("passes the mail request to the configured Worker and returns its message ID", async () => {
    const url = "https://example.com/internal/mail";
    const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true, messageId: "test-message" }));
    vi.stubEnv("MAIL_URL", url);
    vi.stubGlobal("fetch", fetch);
    const response = await client().app.inject({ method: "POST", url: "/api/mail/test", headers: { "x-auto-token": "auto-test" }, payload });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, messageId: "test-message" });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({
      method: "POST",
      headers: { "content-type": "application/json", "x-mail-secret": "mail-test" },
      body: JSON.stringify({ ...payload, subject: "Profit.Doctor test email", text: "This is a test email from Profit.Doctor." }),
    }));
  });
});
