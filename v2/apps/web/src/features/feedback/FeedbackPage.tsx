import { ActionIcon, Button, Drawer, Group, Stack, Text, Tooltip } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { IconCopy, IconDownload } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertBanner, Card, KpiCard } from "../../components/Card";
import { PageTabPanel, PageTabs } from "../../components/PageTabs";
import { PullToRefresh } from "../../components/PhoneList";
import { StatusPill } from "../../components/StatusPill";
import { Loading, PageHeader, toastErr, toastOk } from "../../components/ui";
import { get, patch } from "../../lib/api";
import { usePhone } from "../../lib/phone";
import { ClarifyChat } from "./ClarifyChat";
import { feedbackNoteLink, KIND_LABEL, kindPill, type Note } from "./FeedbackLayer";
import { Questions, RecordGroups, type TeamQuestion } from "./Questions";
import { Guides } from "./Guides";
import { Suggestions } from "./Suggestions";

const STATUS_LABEL = { OPEN: "Open", DONE: "Done", WONTFIX: "Won't fix" } as const;
type Tab = keyof typeof STATUS_LABEL | "ATTENTION" | "QUESTIONS" | "DESIGN" | "GUIDES";
type FeedbackNote = Note & { turns?: { role: string; content: string }[] };

/** Open notes still waiting on an answer or a confirmed spec. */
const needsAttention = (note: Note) => note.kind !== "DESIGN" && note.status === "OPEN" && (note.autoState === "NEEDS_ANSWER" || note.specState !== "CONFIRMED");

/** Every note testers left, with what to do about it, and an export to paste into Claude. */
export function FeedbackPage() {
  const queryClient = useQueryClient();
  const phone = usePhone();
  const [chatFor, setChatFor] = useState<number | null>(null);
  const [selectedStatus, setSelectedStatus] = useState<Tab | null>(null);
  const open = useQuery({ queryKey: ["feedback", "all", "OPEN"], queryFn: () => get<FeedbackNote[]>("/feedback?status=OPEN&turns=1") });
  const questions = useQuery({ queryKey: ["questions"], queryFn: () => get<TeamQuestion[]>("/questions") });
  const openQuestions = (questions.data ?? []).filter((question) => question.status === "OPEN").length;
  const waiting = (open.data ?? []).filter(needsAttention);
  const defaultStatus: Tab | null = openQuestions > 0 ? "QUESTIONS"
    : questions.isPending || open.isPending ? null
    : waiting.length > 0 ? "ATTENTION" : "OPEN";
  const status = selectedStatus ?? defaultStatus;
  // Pick the initial view once so answering or resolving the last entry keeps the current view open.
  useEffect(() => {
    if (defaultStatus) setSelectedStatus((current) => current ?? defaultStatus);
  }, [defaultStatus]);
  const apiStatus = status === "DONE" || status === "WONTFIX" ? status : "OPEN";
  const notes = useQuery({ queryKey: ["feedback", "all", apiStatus], queryFn: () => get<FeedbackNote[]>(`/feedback?status=${apiStatus}&turns=1`), enabled: apiStatus !== "OPEN" });
  const sorted = [...(apiStatus === "OPEN" ? open.data ?? [] : notes.data ?? [])].sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)));
  const rows = status === "ATTENTION" ? waiting : sorted;
  const views = [
    { value: "ATTENTION", label: `Needs attention${waiting.length ? ` (${waiting.length})` : ""}` },
    { value: "QUESTIONS", label: `Questions for Serhii${openQuestions ? ` (${openQuestions})` : ""}` },
    { value: "DESIGN", label: "Operations & logic" },
    { value: "GUIDES", label: "Test guides" },
    ...Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label })),
  ];
  const ai = useQuery({ queryKey: ["ai-clarify"], queryFn: () => get<{ clarify: boolean }>("/ai/status") });
  const setNoteStatus = async (id: number, next: Note["status"]) => {
    try {
      await patch(`/feedback/${id}`, { status: next });
      await queryClient.invalidateQueries({ queryKey: ["feedback"] });
    } catch (error) {
      toastErr(error);
    }
  };
  const copy = async () => {
    try {
      const markdown = await (await fetch("/api/feedback/export.md")).text();
      await navigator.clipboard.writeText(markdown);
      toastOk("Open feedback copied as Markdown");
    } catch (error) {
      toastErr(error);
    }
  };
  const content = status && (
    <Stack gap="sm">
      {waiting.length && status !== "ATTENTION" ? (
        <AlertBanner action={<button type="button" className="pi-card-link" onClick={() => setSelectedStatus("ATTENTION")}>View</button>}>
          {waiting.length === 1 ? "1 note has" : `${waiting.length} notes have`} not clarified with Serhii yet: {waiting.map((n) => `#${n.id}`).join(", ")}.
        </AlertBanner>
      ) : null}
      {openQuestions > 0 ? (
        <AlertBanner action={<button type="button" className="pi-card-link" onClick={() => setSelectedStatus("QUESTIONS")}>View</button>}>
          {openQuestions === 1 ? "1 question for Serhii is waiting for an answer." : `${openQuestions} questions for Serhii are waiting for an answer.`}
        </AlertBanner>
      ) : null}
      {status === "QUESTIONS" ? <Questions /> : status === "DESIGN" ? <Suggestions /> : status === "GUIDES" ? <Guides /> : (
        <RecordGroups
          label="Feedback notes"
          rows={rows}
          group={(note) => ({ key: note.kind, label: KIND_LABEL[note.kind] })}
          mark={needsAttention}
          empty={status === "ATTENTION" ? "Every open note has a confirmed spec. Testers leave notes using the Feedback button." : `No ${STATUS_LABEL[status].toLowerCase()} feedback. Testers leave notes using the Feedback button.`}
          render={(note) => ({
            key: String(note.id),
            node: (
              <div className="fb-note">
                <div style={{ minWidth: 0 }}>
                  <Group gap="xs" mb={4}>
                    {needsAttention(note) ? <StatusPill status="OVERDUE" label="Needs attention" /> : null}
                    {kindPill(note.kind)}
                    <Text size="sm" c="dimmed">
                      #{note.id} · {note.author} · {new Date(note.createdAt).toLocaleString()}
                    </Text>
                  </Group>
                  <Text style={{ whiteSpace: "pre-wrap" }}>{note.note}</Text>
                  {needsAttention(note) && note.autoState === "NEEDS_ANSWER" && note.turns?.at(-1)?.role === "assistant" ? (
                    <Text size="sm" mt={6} className="fb-quote">{note.turns.at(-1)!.content}</Text>
                  ) : null}
                  {ai.data?.clarify && note.status === "OPEN" && note.kind !== "DESIGN" ? (
                    <Button size="xs" variant={needsAttention(note) ? "filled" : "light"} color={needsAttention(note) ? "orange" : undefined} my={needsAttention(note) ? 6 : undefined} onClick={() => setChatFor(note.id)}>{note.autoState === "NEEDS_ANSWER" ? "Answer the question" : note.specState === "CONFIRMED" ? "Change the spec" : "Clarify"}</Button>
                  ) : null}
                  <Text size="xs" c="dimmed">
                    {note.specState === "CONFIRMED" ? "Spec confirmed" : note.specState === "PROPOSED" ? "Spec waiting for confirmation" : ""}
                    {note.autoState === "SHIPPED" && note.autoCommit ? ` · Shipped in ${note.autoCommit.slice(0, 7)}` : ""}
                    {note.autoState === "FAILED" && note.autoNote ? ` · Not built yet: ${note.autoNote.replace(/\s*\(log [^)]*\)/, "")}` : ""}
                    {note.autoState === "NEEDS_ANSWER" ? " · Waiting for your answer" : ""}
                  </Text>
                  <Text size="sm" c="dimmed" mt={4}>
                    {note.path}
                    {note.anchor?.label ? ` · on “${note.anchor.label}”` : ""} · {note.context.viewport ?? "?"} · build {note.context.build ?? "?"}
                    {note.context.errors?.length ? ` · ${note.context.errors.length} recent error(s)` : ""}
                  </Text>
                  <Group gap="xs" mt="xs">
                    <Button size="xs" variant="default" component={Link} to={feedbackNoteLink(note)}>
                      Open page
                    </Button>
                    {note.status === "OPEN" ? (
                      <>
                        <Button size="xs" variant="default" onClick={() => setNoteStatus(note.id, "DONE")}>
                          Done
                        </Button>
                        <Button size="xs" variant="subtle" onClick={() => setNoteStatus(note.id, "WONTFIX")}>
                          Won't fix
                        </Button>
                      </>
                    ) : (
                      <Button size="xs" variant="subtle" onClick={() => setNoteStatus(note.id, "OPEN")}>
                        Reopen
                      </Button>
                    )}
                  </Group>
                </div>
                {note.hasScreenshot ? (
                  <a href={`/api/feedback/${note.id}/screenshot`} target="_blank" rel="noreferrer">
                    <img src={`/api/feedback/${note.id}/screenshot`} alt={`Screenshot for note ${note.id}`} className="fb-note-shot" />
                  </a>
                ) : null}
              </div>
            ),
          })}
        />
      )}
    </Stack>
  );
  return (
    <div className="pi-pilot pi-feedback">
      <PullToRefresh onRefresh={() => Promise.all([open.refetch(), questions.refetch(), notes.refetch(), ai.refetch()])}>
        <PageHeader
          title="Feedback"
          subtitle="Notes pinned to pages."
          action={
            <Group gap="xs">
              <Tooltip label="Copy open as Markdown">
                <ActionIcon variant="default" size="lg" aria-label="Copy open as Markdown" onClick={copy}>
                  <IconCopy size={18} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Download">
                <ActionIcon variant="subtle" size="lg" aria-label="Download" component="a" href="/api/feedback/export.md" download="feedback.md">
                  <IconDownload size={18} />
                </ActionIcon>
              </Tooltip>
            </Group>
          }
        />
        <Stack gap="md">
          <div className="pi-kpis">
            <KpiCard label="Needs attention" value={open.isSuccess ? waiting.length : "—"} tone={waiting.length ? "warn" : undefined} />
            <KpiCard label="Questions" value={questions.isSuccess ? openQuestions : "—"} tone={openQuestions ? "warn" : undefined} />
            <KpiCard label="Open notes" value={open.isSuccess ? open.data.length : "—"} />
          </div>
          <Card title="Inbox" className="pi-feedback-list">
            <PageTabs tabs={views} value={status} label="Feedback view" onChange={(value) => setSelectedStatus(value as Tab)}>
              {views.map(({ value }) => (
                <PageTabPanel key={value} value={value}>{value === status ? content : null}</PageTabPanel>
              ))}
            </PageTabs>
            {status === null ? <Loading /> : null}
          </Card>
        </Stack>
      </PullToRefresh>
      <Drawer
        opened={chatFor != null}
        onClose={() => setChatFor(null)}
        position={phone ? "bottom" : "right"}
        size={phone ? "auto" : 400}
        title="A few questions about your note"
        overlayProps={{ backgroundOpacity: phone ? 0.3 : 0 }}
        lockScroll={phone}
        zIndex={1002}
        className="fb-ui"
      >
        {chatFor != null ? <ClarifyChat noteId={chatFor} onDone={() => setChatFor(null)} /> : null}
      </Drawer>
    </div>
  );
}
