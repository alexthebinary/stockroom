type Mail = { to: string; subject: string; text: string; replyTo?: string };
type MailResult = { ok: boolean; messageId?: string; error?: string };

export async function sendMail(mail: Mail): Promise<MailResult> {
  const { MAIL_URL, MAIL_SECRET } = process.env;
  if (!MAIL_URL || !MAIL_SECRET) return { ok: false, error: "mail not configured" };

  try {
    const response = await fetch(MAIL_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-mail-secret": MAIL_SECRET },
      body: JSON.stringify(mail),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    const result: unknown = await response.json().catch(() => null);
    if (result && typeof result === "object") {
      if (response.ok && "ok" in result && result.ok === true && "messageId" in result && typeof result.messageId === "string") {
        return { ok: true, messageId: result.messageId };
      }
      if ("error" in result && typeof result.error === "string") return { ok: false, error: result.error };
    }
    return { ok: false, error: `Mail service returned HTTP ${response.status}` };
  } catch {
    return { ok: false, error: "Could not reach mail service" };
  }
}
