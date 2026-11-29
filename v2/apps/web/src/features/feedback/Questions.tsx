import { Button, Group, SegmentedControl, Stack, Text, Textarea } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Card } from "../../components/Card";
import { StatusPill } from "../../components/StatusPill";
import { toastErr, toastOk } from "../../components/ui";
import { usePhone } from "../../lib/phone";
import { get, post } from "../../lib/api";

export type TeamQuestion = {
  id: number;
  text: string;
  context: string | null;
  feedbackIds: number[];
  askedBy: string;
  status: "OPEN" | "ANSWERED" | "WITHDRAWN";
  answer: string | null;
  answeredBy: string | null;
  answeredAt: string | null;
  createdAt: string;
};

/** Desktop card list, or the phone inset groups the pilot lists use. */
export function RecordGroups<T>({
  label,
  rows,
  group,
  empty,
  mark,
  render,
}: {
  label: string;
  rows: T[];
  group: (row: T) => { key: string; label: string };
  empty: ReactNode;
  mark?: (row: T) => boolean;
  render: (row: T) => { key: string; node: ReactNode };
}) {
  const phone = usePhone();
  if (rows.length === 0) return <Text c="dimmed">{empty}</Text>;
  if (!phone) {
    return (
      <Stack gap="sm">
        {rows.map((row) => {
          const item = render(row);
          return (
            <Card key={item.key} className={mark?.(row) ? "fb-attention" : undefined}>
              {item.node}
            </Card>
          );
        })}
      </Stack>
    );
  }
  const groups = new Map<string, { label: string; rows: { key: string; node: ReactNode; attention: boolean }[] }>();
  for (const row of rows) {
    const { key, label: groupLabel } = group(row);
    const item = render(row);
    const entry = { key: item.key, node: item.node, attention: Boolean(mark?.(row)) };
    const existing = groups.get(key);
    if (existing) existing.rows.push(entry);
    else groups.set(key, { label: groupLabel, rows: [entry] });
  }
  return (
    <div className="phone-inset-groups" role="group" aria-label={label}>
      {[...groups].map(([key, grouped]) => (
        <section key={key} className="phone-inset">
          <h3 className="phone-group-title">{grouped.label}</h3>
          <div className="ruled">
            {grouped.rows.map((item) => (
              <div key={item.key} className={item.attention ? "ruled-row fb-attention" : "ruled-row"} style={{ alignItems: "start" }}>
                <div style={{ minWidth: 0 }}>{item.node}</div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** "2 hours ago" for a moment. A calendar date once it is older than a month. */
function relativeDate(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return days === 1 ? "1 day ago" : `${days} days ago`;
  return new Date(iso).toLocaleDateString();
}

function QuestionRow({ question }: { question: TeamQuestion }) {
  const queryClient = useQueryClient();
  const open = question.status === "OPEN";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const showForm = open || editing;

  const send = async () => {
    const answer = draft.trim();
    if (!answer) return;
    setBusy(true);
    try {
      await post(`/questions/${question.id}/answer`, { answer });
      setEditing(false);
      setDraft("");
      toastOk("Answer sent");
      await queryClient.invalidateQueries({ queryKey: ["questions"] });
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Text style={{ whiteSpace: "pre-wrap", lineHeight: 1.4 }}>{question.text}</Text>
      {question.context ? (
        <Text size="sm" c="dimmed" mt={4} style={{ whiteSpace: "pre-wrap", lineHeight: 1.4 }}>{question.context}</Text>
      ) : null}
      {question.feedbackIds.length ? (
        <Group gap="xs" mt="xs">
          {question.feedbackIds.map((id) => (
            <StatusPill key={id} status="OPEN" label={`#${id}`} />
          ))}
        </Group>
      ) : null}
      <Text size="sm" c="dimmed" mt="xs">
        {question.askedBy} · <time dateTime={question.createdAt}>{relativeDate(question.createdAt)}</time>
      </Text>
      {!showForm && question.answer ? (
        <>
          <Text size="sm" mt="sm" className="fb-quote">{question.answer}</Text>
          <Group gap="xs" mt="xs">
            <Text size="sm" c="dimmed">
              Answered by {question.answeredBy}
              {question.answeredAt ? <> · <time dateTime={question.answeredAt}>{relativeDate(question.answeredAt)}</time></> : null}
            </Text>
            <Button variant="subtle" onClick={() => { setDraft(question.answer ?? ""); setEditing(true); }}>Edit answer</Button>
          </Group>
        </>
      ) : null}
      {showForm ? (
        <Stack gap="xs" mt="sm">
          <Textarea
            aria-label={editing ? "Edit answer" : "Your answer"}
            placeholder="Your answer"
            autosize
            minRows={2}
            maxLength={4000}
            value={draft}
            onChange={(event) => setDraft(event.currentTarget.value)}
            disabled={busy}
          />
          <Group gap="xs">
            <Button onClick={send} loading={busy}>Send answer</Button>
            {editing ? (
              <Button variant="subtle" onClick={() => { setEditing(false); setDraft(""); }} disabled={busy}>Cancel</Button>
            ) : null}
          </Group>
        </Stack>
      ) : null}
    </>
  );
}

/** Open questions by default; answered ones one click away. Withdrawn questions stay off this list. */
export function Questions() {
  const [view, setView] = useState<"OPEN" | "ANSWERED">("OPEN");
  const questions = useQuery({ queryKey: ["questions"], queryFn: () => get<TeamQuestion[]>("/questions") });
  if (questions.isPending) return null;
  if (questions.isError) return <Text c="dimmed">Could not load the questions. Try again in a moment.</Text>;
  const rows = questions.data ?? [];
  const open = rows.filter((row) => row.status === "OPEN");
  const answered = rows.filter((row) => row.status === "ANSWERED");
  const shown = view === "OPEN" ? open : answered;
  return (
    <Stack gap="md">
      <SegmentedControl
        value={view}
        onChange={(value) => setView(value as "OPEN" | "ANSWERED")}
        data={[{ value: "OPEN", label: `Open (${open.length})` }, { value: "ANSWERED", label: `Answered (${answered.length})` }]}
        style={{ alignSelf: "flex-start" }}
      />
      <RecordGroups
        label="Questions for Serhii"
        rows={shown}
        group={(question) => ({ key: question.askedBy, label: question.askedBy })}
        empty={view === "OPEN" ? "No open questions right now." : "No answered questions yet."}
        render={(question) => ({ key: String(question.id), node: <QuestionRow question={question} /> })}
      />
    </Stack>
  );
}
