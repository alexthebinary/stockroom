import { DomainError, FEEDBACK_AUTO_OUTCOMES, FEEDBACK_JOB_STATUSES, FEEDBACK_STATUSES, State } from "@pi/domain";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ClarifyNote, Spec, Turn } from "../ai/clarifier";
import type { Deps } from "../app";
import { currentCompanyId, MAIN } from "../companies";
import { idParam, notFound, parse } from "../http";
import { notify } from "../notify";
import { transition } from "../transition";

export const UNAVAILABLE = "I'll ask you later — your note is saved.";

/** Accident guard for the build team's routes on a login-free demo. A missing or wrong token is a 404, the same as a route that is not there. */
export function requireAutoToken(request: { headers: Record<string, unknown> }): void {
  const token = process.env.AUTO_TOKEN;
  if (!token || request.headers["x-auto-token"] !== token) throw notFound("That route");
}
const SAVED_AS_IS = "Your note is saved as is.";
// Match the whole reply: "TEST — change the Items heading" remains actionable.
const STOP = /^(?:next|stop|skip|done|that['’]?s all|send as is|(?:i['’]?m )?just testing|what['’]?s the question)[.!?]*$/i;

const feedbackBody = z.object({
  kind: z.enum(["BUG", "IDEA", "QUESTION", "DESIGN"]),
  note: z.string().trim().min(1),
  path: z.string(),
  pageTitle: z.string().nullish(),
  anchor: z.record(z.string(), z.unknown()).nullish(),
  context: z.record(z.string(), z.unknown()).default({}),
  author: z.string().trim().nullish(),
  /** A data URL from the device: data:image/jpeg;base64,… */
  screenshot: z.string().nullish(),
});

const listQuery = z.object({ path: z.string().optional(), status: z.enum(FEEDBACK_STATUSES).optional(), turns: z.literal("1").optional() });
const LIST_FIELDS = { id: true, kind: true, status: true, note: true, path: true, pageTitle: true, anchor: true, context: true, author: true, authorJob: true, screenshotType: true, createdAt: true, updatedAt: true, spec: true, specState: true, autoState: true, autoNote: true, autoCommit: true, revision: true, autoRevision: true, autoClaim: true, _count: { select: { turns: true } } } as const;
const shape = <T extends { screenshotType: string | null; _count: { turns: number } }>({ _count, ...row }: T) => ({ ...row, hasScreenshot: row.screenshotType != null, turnCount: _count.turns });

/** Beta feedback: notes pinned to a spot in the app, with what the device knew. */
export function registerFeedback(app: FastifyInstance, { db, clarifier }: Deps) {
  app.post("/api/feedback", async (request, reply) => {
    const body = parse(feedbackBody, request.body);
    const shot = body.screenshot?.match(/^data:(image\/[a-z+]+);base64,(.+)$/);
    const row = await db.feedback.create({
      data: {
        kind: body.kind,
        note: body.note,
        path: body.path,
        pageTitle: body.pageTitle ?? null,
        anchor: (body.anchor ?? undefined) as never,
        context: (currentCompanyId() === MAIN ? body.context : { ...body.context, company: currentCompanyId() }) as never,
        author: request.profile?.name ?? (body.author || "Tester"),
        authorJob: request.profile?.job ?? null,
        screenshot: shot?.[2] ? new Uint8Array(Buffer.from(shot[2], "base64")) : null,
        screenshotType: shot?.[2] ? (shot[1] ?? null) : null,
      },
      select: { id: true, author: true },
    });
    const origin = `${request.protocol}://${request.headers.host}`;
    notify(`New ${body.kind.toLowerCase()} from ${row.author}`, `${body.note.slice(0, 240)}\n${body.path}`, { click: `${origin}/feedback`, tags: [body.kind === "BUG" ? "beetle" : body.kind === "IDEA" ? "bulb" : body.kind === "DESIGN" ? "building_construction" : "question"] });
    return reply.status(201).send({ id: row.id });
  });

  app.get("/api/feedback", async (request) => {
    const { turns, ...where } = parse(listQuery, request.query);
    const rows = await db.feedback.findMany({ where, orderBy: { id: "desc" }, select: { ...LIST_FIELDS, ...(turns === "1" ? { turns: { orderBy: { id: "asc" as const }, select: { role: true, content: true } } } : {}) } });
    return rows.map(shape);
  });

  const turnsOf = async (feedbackId: number): Promise<Turn[]> =>
    (await db.feedbackTurn.findMany({ where: { feedbackId }, orderBy: { id: "asc" }, select: { role: true, content: true } })) as Turn[];
  const state = async (id: number, text: string | null, extra: { unavailable?: true } = {}) => {
    const row = await db.feedback.findUniqueOrThrow({ where: { id }, select: { spec: true, specState: true, revision: true } });
    return { text, ...extra, spec: (row.spec as Spec | null) ?? null, specState: row.specState, revision: row.revision, turns: await turnsOf(id) };
  };

  app.post("/api/feedback/:id/clarify", async (request) => {
    const { id } = parse(idParam, request.params);
    const { message } = parse(z.object({ message: z.string().trim().min(1).max(2000).optional() }), request.body ?? {});
    const { row, rev, lastTurn } = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Feedback" WHERE id = ${id} FOR UPDATE`;
      let row = await tx.feedback.findUnique({ where: { id } });
      if (!row) throw notFound("That note");
      if (message) {
        await tx.feedbackTurn.create({ data: { feedbackId: id, role: "user", content: message } });
        await transition({
          machine: "feedbackSpec",
          to: State.feedbackSpec.NONE,
          label: "Spec",
          apply: async (sources, to) => (await tx.feedback.updateMany({
            where: { id, specState: { in: sources } },
            data: { revision: { increment: 1 }, specState: to },
          })).count,
          current: async () => (await tx.feedback.findUnique({ where: { id }, select: { specState: true } }))?.specState ?? null,
        });
        row = await tx.feedback.findUniqueOrThrow({ where: { id } });
      }
      const lastTurn = await tx.feedbackTurn.findFirst({ where: { feedbackId: id }, orderBy: { id: "desc" }, select: { id: true, role: true } });
      return { row, rev: row.revision, lastTurn };
    });
    if (!message && lastTurn?.role === "assistant") return state(id, null);
    const lastTurnId = lastTurn?.id ?? null;
    const turns = await turnsOf(id);
    // Conservative upper bound: a prior assistant reply consumes one question slot.
    const questionsAsked = turns.filter((t) => t.role === "assistant").length;
    const finish = questionsAsked >= 2 || STOP.test(message ?? turns.at(-1)?.content ?? "");
    if (!clarifier) return state(id, UNAVAILABLE, { unavailable: true });
    const anchor = (row.anchor ?? {}) as { label?: string };
    const ctx = row.context as { errors?: { message?: string }[] };
    const input: ClarifyNote = { kind: row.kind, note: row.note, path: row.path, pageTitle: row.pageTitle, anchorLabel: anchor.label ?? "", previousSpec: row.spec as Spec | null, errors: (ctx.errors ?? []).map((e) => String(e.message ?? "")).slice(-5) };
    const result = await clarifier.clarify({ note: input, turns: turns.slice(-10), questionsAsked, finish });
    if (!result.ok && !finish) return state(id, UNAVAILABLE, { unavailable: true });
    const answer = result.ok ? result : { text: SAVED_AS_IS, spec: null };
    // Enforce the limit even if the model ignores the prompt. Never invent a spec.
    const text = answer.spec ? "Here is what I understood. Please confirm it." : finish ? SAVED_AS_IS : answer.text;
    const saved = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Feedback" WHERE id = ${id} FOR UPDATE`;
      const current = await tx.feedback.findUniqueOrThrow({ where: { id }, select: { revision: true } });
      const newest = await tx.feedbackTurn.findFirst({ where: { feedbackId: id }, orderBy: { id: "desc" }, select: { id: true } });
      if (current.revision !== rev || (newest?.id ?? null) !== lastTurnId) return false;
      await tx.feedbackTurn.create({ data: { feedbackId: id, role: "assistant", content: text } });
      if (answer.spec) {
        const spec = answer.spec;
        await transition({
          machine: "feedbackSpec",
          to: State.feedbackSpec.PROPOSED,
          label: "Spec",
          apply: async (sources, to) => (await tx.feedback.updateMany({
            where: { id, specState: { in: sources } },
            data: { spec, specState: to, revision: { increment: 1 } },
          })).count,
          current: async () => (await tx.feedback.findUnique({ where: { id }, select: { specState: true } }))?.specState ?? null,
        });
      }
      return true;
    });
    return state(id, saved ? text : null);
  });

  app.post("/api/feedback/:id/confirm", async (request) => {
    const { id } = parse(idParam, request.params);
    const { revision } = parse(z.object({ revision: z.number().int().positive() }), request.body);
    const row = await db.feedback.findUnique({ where: { id }, select: { author: true, path: true } });
    if (!row) throw notFound("That note");
    await transition({
      machine: "feedbackSpec",
      to: State.feedbackSpec.CONFIRMED,
      from: [State.feedbackSpec.PROPOSED],
      label: "Spec",
      message: "There is no proposed spec to confirm",
      apply: async (sources, to) => (await db.feedback.updateMany({
        where: { id, specState: { in: sources }, revision },
        data: { specState: to, revision: { increment: 1 } },
      })).count,
      current: async () => (await db.feedback.findUnique({ where: { id }, select: { specState: true } }))?.specState ?? null,
    });
    notify(`Spec confirmed #${id} by ${row.author}`, row.path, { click: `${request.protocol}://${request.headers.host}/feedback` });
    return state(id, null);
  });

  app.get("/api/feedback/:id/screenshot", async (request, reply) => {
    const { id } = parse(idParam, request.params);
    const row = await db.feedback.findUnique({ where: { id }, select: { screenshot: true, screenshotType: true } });
    if (!row?.screenshot) throw notFound("That screenshot");
    return reply.header("Content-Type", row.screenshotType ?? "image/jpeg").send(Buffer.from(row.screenshot));
  });

  app.patch("/api/feedback/:id", async (request) => {
    const { id } = parse(idParam, request.params);
    const { status } = parse(z.object({ status: z.enum(FEEDBACK_STATUSES) }), request.body);
    if (!(await db.feedback.findUnique({ where: { id }, select: { id: true } }))) throw new DomainError("That record was not found", 404);
    await transition({
      machine: "feedbackStatus",
      to: status,
      label: "Note",
      message: "That record was not found",
      apply: async (sources, to) => (await db.feedback.updateMany({
        where: { id, status: { in: sources } },
        data: { status: to },
      })).count,
      current: async () => (await db.feedback.findUnique({ where: { id }, select: { status: true } }))?.status ?? null,
    });
    return shape(await db.feedback.findUniqueOrThrow({ where: { id }, select: LIST_FIELDS }));
  });

  /** Everything still open, as Markdown to paste into Claude (or curl from the Dell). */
  app.get("/api/feedback/export.md", async (request, reply) => {
    const { status = State.feedbackStatus.OPEN } = parse(listQuery, request.query);
    const rows = await db.feedback.findMany({ where: { status }, orderBy: { id: "asc" }, select: { ...LIST_FIELDS, turns: { orderBy: { id: "asc" }, select: { role: true, content: true } } } });
    const origin = `${request.protocol}://${request.headers.host}`;
    const sections = rows.map((row) => {
      const anchor = (row.anchor ?? {}) as { label?: string; selector?: string };
      const ctx = row.context as { viewport?: string; userAgent?: string; build?: string; colorScheme?: string; errors?: { at: string; message: string }[] };
      const lines = [
        `## #${row.id} ${row.kind.toLowerCase()} · \`${row.path}\`${row.pageTitle ? ` (${row.pageTitle})` : ""}`,
        `${row.author}${row.authorJob ? ` (${row.authorJob.toLowerCase()})` : ""} · ${row.createdAt.toISOString().replace("T", " ").slice(0, 16)} UTC · ${ctx.viewport ?? "?"} · ${ctx.colorScheme ?? ""} · build ${ctx.build ?? "?"}`,
        "",
        ...row.note.split("\n").map((line) => `> ${line}`),
        "",
      ];
      if (anchor.label || anchor.selector) lines.push(`On: "${anchor.label ?? ""}" \`${anchor.selector ?? ""}\``);
      if (ctx.userAgent) lines.push(`Browser: ${ctx.userAgent}`);
      if (ctx.errors?.length) lines.push("Recent errors:", ...ctx.errors.map((e) => `- ${e.at} ${e.message}`));
      if (row.screenshotType) lines.push(`Screenshot: ${origin}/api/feedback/${row.id}/screenshot`);
      if (row.autoState !== State.feedbackAuto.NONE) lines.push(`Auto: ${row.autoState.toLowerCase()}${row.autoNote ? ` — ${row.autoNote}` : ""}`);
      const spec = row.spec as Spec | null;
      if (spec) lines.push("", `Spec (${row.specState.toLowerCase()}):`, `- Problem: ${spec.problem}`, `- Expected: ${spec.expected}`, `- Where: ${spec.where}`, ...spec.doneWhen.map((d) => `- Done when: ${d}`));
      if (row.turns.length) lines.push("", "Chat:", ...row.turns.map((t) => `${t.role === "user" ? "Tester" : "AI"}: ${t.content.replace(/\n/g, " ")}`));
      return lines.join("\n");
    });
    return reply.header("Content-Type", "text/markdown; charset=utf-8").send(`# Feedback (${status.toLowerCase()}, ${rows.length})\n\n${sections.join("\n\n")}\n`);
  });

  // ── The daily auto-apply job (Plan B). The token is an accident guard on a login-free demo, not auth. ──
  const jobBody = z.object({ runId: z.string().min(1).max(80), revision: z.number().int().positive() });
  const guard = requireAutoToken;
  const moved = "The note moved on or is held by another run";
  const jobRow = async (id: number) => shape(await db.feedback.findUniqueOrThrow({ where: { id }, select: LIST_FIELDS }));

  app.post("/api/feedback/:id/auto/claim", async (request) => {
    guard(request);
    const { id } = parse(idParam, request.params);
    const { runId, revision } = parse(jobBody, request.body);
    await transition({
      machine: "feedbackAuto",
      to: State.feedbackAuto.QUEUED,
      label: "Auto",
      message: moved,
      apply: async (sources, to) => (await db.feedback.updateMany({
        where: { id, revision, autoClaim: null, status: State.feedbackStatus.OPEN, autoState: { in: sources } },
        data: { autoClaim: runId, autoRevision: revision, autoState: to },
      })).count,
      current: async () => (await db.feedback.findUnique({ where: { id }, select: { autoState: true } }))?.autoState ?? null,
    });
    return jobRow(id);
  });

  app.post("/api/feedback/:id/auto/outcome", async (request) => {
    guard(request);
    const { id } = parse(idParam, request.params);
    const body = parse(jobBody.extend({ autoState: z.enum(FEEDBACK_AUTO_OUTCOMES), autoNote: z.string().max(2000).nullish(), autoCommit: z.string().max(80).nullish(), status: z.enum(FEEDBACK_JOB_STATUSES).optional() }), request.body);
    try {
      await transition({
        machine: "feedbackAuto",
        to: body.autoState,
        label: "Auto",
        message: moved,
        apply: async (sources, to) => (await db.feedback.updateMany({
          where: { id, autoClaim: body.runId, autoRevision: body.revision, revision: body.revision, autoState: { in: sources } },
          data: { autoState: to, autoNote: body.autoNote ?? null, autoCommit: body.autoCommit ?? null, autoClaim: null, ...(body.status ? { status: body.status } : {}) },
        })).count,
        current: async () => (await db.feedback.findUnique({ where: { id }, select: { autoState: true } }))?.autoState ?? null,
      });
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      const row = await db.feedback.findUnique({ where: { id }, select: LIST_FIELDS });
      if (row && row.autoClaim === null && row.autoRevision === body.revision && row.revision === body.revision && row.autoState === body.autoState && (row.autoCommit ?? null) === (body.autoCommit ?? null) && (body.status === undefined || row.status === body.status)) return shape(row);
      throw error;
    }
    return jobRow(id);
  });

  app.post("/api/feedback/:id/auto/question", async (request) => {
    guard(request);
    const { id } = parse(idParam, request.params);
    const { runId, revision, text } = parse(jobBody.extend({ text: z.string().trim().min(1).max(2000) }), request.body);
    await db.$transaction(async (tx) => {
      await transition({
        machine: "feedbackAuto",
        to: State.feedbackAuto.NEEDS_ANSWER,
        label: "Auto",
        message: moved,
        apply: async (sources, to) => (await tx.feedback.updateMany({
          where: { id, autoClaim: runId, autoRevision: revision, revision, autoState: { in: sources } },
          data: { autoState: to, autoClaim: null },
        })).count,
        current: async () => (await tx.feedback.findUnique({ where: { id }, select: { autoState: true } }))?.autoState ?? null,
      });
      await tx.feedbackTurn.create({ data: { feedbackId: id, role: "assistant", content: text } });
    });
    return jobRow(id);
  });

  app.post("/api/feedback/:id/auto/release", async (request) => {
    guard(request);
    const { id } = parse(idParam, request.params);
    const { runId, revision } = parse(jobBody, request.body);
    const { count } = await db.feedback.updateMany({ where: { id, autoClaim: runId, autoRevision: revision }, data: { autoClaim: null } });
    return { released: count === 1 };
  });
}
