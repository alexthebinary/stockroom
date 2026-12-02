import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const questionId = (id) => `q${id}`;
export const isQuestion = (id) => typeof id === "string" && /^q\d+$/.test(id);
export const label = (id) => isQuestion(id) ? `Q#${id.slice(1)}` : `#${id}`;

export function questionClient({ api, token, fetchImpl = fetch }) {
  const call = async (query, body) => {
    try {
      const response = await fetchImpl(`${api}/api/questions${query}`, {
        method: body ? "POST" : "GET",
        headers: { "content-type": "application/json", "x-auto-token": token },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      if (response.ok) return { ok: true, row: await response.json() };
      return { ok: false, status: response.status };
    } catch { return { ok: false, status: 0 }; }
  };
  return { answered: () => call("?status=ANSWERED"), all: () => call(""), post: (body) => call("", body) };
}

export function openAnswers({ stateDir, dryRun }, now) {
  const path = join(stateDir, "answers.json");
  let entries;
  try { entries = JSON.parse(readFileSync(path, "utf8")); }
  catch (err) { if (err.code !== "ENOENT") throw err; }
  const save = () => {
    if (dryRun) return;
    writeFileSync(`${path}.tmp`, JSON.stringify(entries, null, 2) + "\n", { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  };
  return {
    unseeded: entries === undefined,
    seed(rows) {
      if (entries !== undefined) return null;
      const at = now().toISOString();
      entries = Object.fromEntries(rows.map((q) => [q.id, { state: "SEEDED", at }]));
      save();
      return rows.map((q) => questionId(q.id));
    },
    eligible(rows, authors, pending) {
      return rows.filter((q) => {
        if (!q.answeredAt || !q.answer || !authors.includes(q.answeredBy) || pending.has(questionId(q.id))) return false;
        const previous = entries[q.id];
        return !previous || (previous.state === "FAILED" && !previous.retried && previous.answeredAt !== q.answeredAt);
      });
    },
    record(id, answeredAt, state, commit) {
      const key = id.slice(1);
      const previous = entries[key];
      if (previous?.state === state && previous.answeredAt === answeredAt) return;
      entries[key] = { state, at: now().toISOString(), answeredAt, ...(commit ? { commit } : {}),
        ...(state === "FAILED" && previous?.state === "FAILED" ? { retried: true } : {}) };
      save();
    },
  };
}

/** Recover a follow-up posted before a restart, and count the parent chain. */
export async function followUp({ client, question, text, dryRun }) {
  const all = await client.all();
  if (!all.ok || !Array.isArray(all.row)) return { ok: false, reason: "question chain could not be read" };
  const context = `follow-up to Q#${question.id}`;
  const byId = new Map(all.row.map((q) => [q.id, q]));
  let ancestor = question;
  for (let round = 0; round < 2; round++) {
    const parent = ancestor.context?.match(/^follow-up to Q#(\d+)$/);
    if (!parent || !(ancestor = byId.get(Number(parent[1])))) break;
    if (round === 1) return { ok: false, reason: "two follow-up rounds exhausted", exhausted: true };
  }
  const hasFollowUp = (rows) => Array.isArray(rows) && rows.some((q) => q.context === context);
  if (dryRun || hasFollowUp(all.row)) return { ok: true };
  const posted = await client.post({ text, context, feedbackIds: question.feedbackIds });
  if (posted.ok) return posted;
  // The server may have created it even when the response was lost.
  if (posted.status === 0 || posted.status >= 500) {
    const current = await client.all();
    if (current.ok && hasFollowUp(current.row)) return { ok: true };
  }
  return { ok: false, reason: "follow-up could not be posted" };
}

/** Adapt synthetic release entries to the local ledger and the existing linked-note routes. */
export function withAnswers(feedback, { ledger, journal }) {
  return {
    ...feedback,
    release: (id, ...args) => isQuestion(id) ? { ok: true } : feedback.release(id, ...args),
    async outcome(id, payload) {
      if (!isQuestion(id)) return feedback.outcome(id, payload);
      const { runId, revision, autoState, autoCommit } = payload;
      if (autoState === "SHIPPED") {
        const events = journal.readNotes(runId);
        const accepted = events.find((e) => e.id === id && e.revision === revision && e.event === "accepted");
        if (accepted?.linked?.length) {
          const list = await feedback.list();
          if (!list.ok) return list;
          const byId = new Map(list.row.map((n) => [n.id, n]));
          const standalone = new Set(events.filter((e) => e.event === "accepted" && !isQuestion(e.id)).map((e) => e.id));
          for (const linked of accepted.linked) {
            const note = byId.get(linked.id);
            if (note?.status !== "OPEN" || note.revision !== linked.revision) continue;
            if (note.autoClaim == null) {
              const claim = await feedback.claim(note.id, runId, note.revision);
              if (!claim.ok && [404, 409].includes(claim.status)) continue;
              if (!claim.ok) return claim;
            } else if (note.autoClaim !== runId || note.autoRevision !== note.revision || standalone.has(note.id)) continue;
            const posted = await feedback.outcome(note.id, { ...payload, revision: note.revision });
            if (!posted.ok && posted.status !== 409) return posted;
            if (!posted.ok) {
              const released = await feedback.release(note.id, runId, note.revision);
              if (!released.ok) return { ...released, status: 0 };
            }
          }
        }
      }
      ledger.record(id, revision, autoState, autoCommit);
      journal.noteEvent(runId, { id, question: label(id), revision, event: autoState, ...(autoCommit ? { sha: autoCommit } : {}) });
      return { ok: true };
    },
  };
}
