import { Button, Group, Select, Stack, Text, Textarea } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Card } from "../../components/Card";
import { StatusPill } from "../../components/StatusPill";
import { toastErr, toastOk } from "../../components/ui";
import { get, patch, post } from "../../lib/api";
import { deviceContext } from "../../lib/diagnostics";
import type { Note } from "./FeedbackLayer";
import { RecordGroups } from "./Questions";

const AREAS = ["Whole app", "Purchasing", "Sales", "Stock", "Accounting and ledger", "Reports", "People and jobs"];

function suggestionStatus(status: Note["status"]) {
  if (status === "DONE") return <StatusPill status="DONE" />;
  if (status === "WONTFIX") return <StatusPill status="CANCELED" label="Won't do" />;
  return <StatusPill status="OPEN" />;
}

/** Suggestions about how the software works as a whole: workflows, rules, structure. Not pinned to a screen, never auto-built. */
export function Suggestions() {
  const queryClient = useQueryClient();
  const all = useQuery({ queryKey: ["feedback", "design"], queryFn: () => get<Note[]>("/feedback") });
  const [area, setArea] = useState<string | null>("Whole app");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const rows = (all.data ?? []).filter((note) => note.kind === "DESIGN").sort((a, b) => Number(b.status === "OPEN") - Number(a.status === "OPEN") || b.id - a.id);

  const send = async () => {
    const note = text.trim();
    if (!note) return;
    setBusy(true);
    try {
      await post("/feedback", { kind: "DESIGN", note, path: "/feedback", pageTitle: area ?? "Whole app", context: await deviceContext() });
      setText("");
      toastOk("Suggestion sent");
      await queryClient.invalidateQueries({ queryKey: ["feedback"] });
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  const setStatus = async (id: number, status: Note["status"]) => {
    try {
      await patch(`/feedback/${id}`, { status });
      await queryClient.invalidateQueries({ queryKey: ["feedback"] });
    } catch (error) {
      toastErr(error);
    }
  };

  return (
    <Stack gap="md">
      <Card title="New suggestion" subtitle="How the software should work as a whole.">
        <Stack gap="xs" maw={720}>
          <Text c="dimmed">
            Suggestions about how the software works as a whole: how a process should flow, an accounting rule, how records relate, what should happen automatically. For a problem on one screen, use the Feedback tab on that screen instead.
          </Text>
          <Select label="Area" data={AREAS} value={area} onChange={setArea} allowDeselect={false} maw={280} />
          <Textarea
            label="Your suggestion"
            placeholder="What works today, what should change, and why. An example from real work helps."
            autosize
            minRows={4}
            maxLength={8000}
            value={text}
            onChange={(event) => setText(event.currentTarget.value)}
            disabled={busy}
          />
          <Group>
            <Button onClick={send} loading={busy} disabled={!text.trim()}>Send suggestion</Button>
          </Group>
        </Stack>
      </Card>
      {all.isError ? <Text c="dimmed">Could not load the suggestions. Try again in a moment.</Text> : all.isSuccess ? (
        <RecordGroups
          label="Suggestions"
          rows={rows}
          group={(note) => ({ key: note.pageTitle || "Whole app", label: note.pageTitle || "Whole app" })}
          empty="No suggestions yet."
          render={(note) => ({
            key: String(note.id),
            node: (
              <>
                <Group gap="xs" mb={4}>
                  {suggestionStatus(note.status)}
                  {note.pageTitle ? <StatusPill status={note.pageTitle} label={note.pageTitle} /> : null}
                  <Text size="sm" c="dimmed">#{note.id} · {note.author} · {new Date(note.createdAt).toLocaleString()}</Text>
                </Group>
                <Text style={{ whiteSpace: "pre-wrap" }}>{note.note}</Text>
                <Group gap="xs" mt="xs">
                  {note.status === "OPEN" ? (
                    <>
                      <Button size="xs" variant="default" onClick={() => setStatus(note.id, "DONE")}>Done</Button>
                      <Button size="xs" variant="subtle" onClick={() => setStatus(note.id, "WONTFIX")}>Won't do</Button>
                    </>
                  ) : (
                    <Button size="xs" variant="subtle" onClick={() => setStatus(note.id, "OPEN")}>Reopen</Button>
                  )}
                </Group>
              </>
            ),
          })}
        />
      ) : null}
    </Stack>
  );
}
