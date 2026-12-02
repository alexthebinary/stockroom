import { Button, CloseButton, Drawer, FileButton, Group, Menu, Popover, Portal, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { IconBug, IconBulb, IconCamera, IconCheck, IconEyeOff, IconHelp, IconList, IconMapPin, IconMessageReport, IconPhoto } from "@tabler/icons-react";
import { type PointerEvent, useEffect, useState } from "react";
import { Link, parsePath, useLocation, useNavigate } from "react-router-dom";
import { AlertBanner, Card } from "../../components/Card";
import { Chips } from "../../components/onboarding/Onboarding";
import { StatusPill } from "../../components/StatusPill";
import { toastErr, toastOk } from "../../components/ui";
import { get, patch, post } from "../../lib/api";
import { deviceContext } from "../../lib/diagnostics";
import { usePhone } from "../../lib/phone";
import { useProfile } from "../../lib/profile";
import type { Setup } from "../../lib/types";
import { type Anchor, anchorAt, locate, targetOf } from "./anchor";
import { ClarifyChat, type Spec } from "./ClarifyChat";
import "./feedback.css";

export type Kind = "BUG" | "IDEA" | "QUESTION" | "DESIGN";
export type Note = { id: number; kind: Kind; status: "OPEN" | "DONE" | "WONTFIX"; note: string; path: string; pageTitle: string | null; anchor: Anchor | null; author: string; authorJob: string | null; hasScreenshot: boolean; createdAt: string; context: { viewport?: string; build?: string; errors?: unknown[] }; spec: Spec | null; specState: "NONE" | "PROPOSED" | "CONFIRMED"; autoState: string; autoNote: string | null; autoCommit: string | null; turnCount: number };

// Old notes keep the path where they were captured. Their links open the merged tab.
const mergedFeedbackPaths = new Map([["/payables", "/bills"], ["/sales/receivables", "/sales/invoices"]]);
export function feedbackNoteLink(note: Pick<Note, "id" | "path">) {
  const { pathname = "/", search } = parsePath(note.path);
  const merged = mergedFeedbackPaths.get(pathname);
  const params = new URLSearchParams(search);
  if (merged) params.set("tab", "unpaid");
  params.set("feedback", String(note.id));
  return `${merged ?? pathname}?${params}`;
}

export const KIND_LABEL: Record<Kind, string> = { BUG: "Bug", IDEA: "Idea", QUESTION: "Question", DESIGN: "Operations & logic" };
export function kindPill(kind: Kind) {
  return <StatusPill status={kind === "BUG" ? "FAILED" : kind} label={KIND_LABEL[kind]} />;
}
const KIND_OPTIONS = [
  { value: "BUG" as Kind, label: "Bug", icon: <IconBug size={20} /> },
  { value: "IDEA" as Kind, label: "Idea", icon: <IconBulb size={20} /> },
  { value: "QUESTION" as Kind, label: "Question", icon: <IconHelp size={20} /> },
];
const NAME_KEY = "pi.feedbackName";
const MINE_KEY = "pi.myNotes";
const SEEN_KEY = "pi.seenFixed";
const readIds = (key: string): number[] => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "[]");
  } catch {
    return [];
  }
};
const addIds = (key: string, ids: number[]) => {
  try {
    localStorage.setItem(key, JSON.stringify([...new Set([...readIds(key), ...ids])]));
  } catch {
    // Private window: the banner just won't remember.
  }
};

/** A photo or capture, shrunk on the device to at most 1600px wide, as a JPEG data URL. */
async function shrink(source: CanvasImageSource & { width: number; height: number }): Promise<string> {
  const scale = Math.min(1, 1600 / source.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(source.width * scale);
  canvas.height = Math.round(source.height * scale);
  canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.82);
}
const fromFile = (file: File) => createImageBitmap(file).then(shrink);

/** One frame of this tab, through the browser's own "share your screen" prompt (laptops). */
async function captureTab(): Promise<string> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: "browser" }, preferCurrentTab: true } as DisplayMediaStreamOptions);
  try {
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await new Promise((resolve) => setTimeout(resolve, 350));
    return await shrink(Object.assign(video, { width: video.videoWidth, height: video.videoHeight }));
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}

/**
 * Beta feedback on every screen: a tab on the right edge; "Mark something"
 * drops a pin on what you tap and opens a note. Pins come back on the page
 * they were left on.
 */
export function FeedbackLayer({ inShell }: { inShell: boolean }) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { profile } = useProfile();
  const phone = usePhone();
  const narrow = useMediaQuery("(max-width: 899px)");
  const inHeader = narrow && !phone && inShell;
  const slot = inHeader ? "#shell-feedback" : phone && inShell ? "#shell-phone-feedback" : null;
  const setup = useQuery({ queryKey: ["setup"], queryFn: () => get<Setup>("/setup") });
  const ai = useQuery({ queryKey: ["ai-clarify"], queryFn: () => get<{ clarify: boolean }>("/ai/status") });
  const notes = useQuery({ queryKey: ["feedback", pathname], queryFn: () => get<Note[]>(`/feedback?path=${encodeURIComponent(pathname)}&status=OPEN`) });
  const [mine, setMine] = useState(() => readIds(MINE_KEY));
  const [seen, setSeen] = useState(() => readIds(SEEN_KEY));
  const done = useQuery({ queryKey: ["feedback", "done"], queryFn: () => get<Note[]>("/feedback?status=DONE"), enabled: mine.length > 0 });
  const fixed = (done.data ?? []).filter((note) => mine.includes(note.id) && !seen.includes(note.id));
  const [showFixed, setShowFixed] = useState(false);
  const params = new URLSearchParams(search);
  const focus = Number(params.get("feedback")) || null;
  const originalPath = params.get("tab") === "unpaid"
    ? [...mergedFeedbackPaths].find(([, path]) => path === pathname)?.[0]
    : undefined;
  const originalNotes = useQuery({
    queryKey: ["feedback", originalPath],
    queryFn: () => get<Note[]>(`/feedback?path=${encodeURIComponent(originalPath!)}&status=OPEN`),
    enabled: Boolean(focus && originalPath),
  });

  const [hidden, setHidden] = useState(false);
  const [showPins, setShowPins] = useState(false);
  const [picking, setPicking] = useState(false);
  const [hover, setHover] = useState<DOMRect | null>(null);
  const [draft, setDraft] = useState<Anchor | null>(null);
  const [savedNote, setSavedNote] = useState<{ id: number; note: string } | null>(null);
  const [kind, setKind] = useState<Kind>("BUG");
  const [text, setText] = useState("");
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? "");
  const [shot, setShot] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);

  useEffect(() => {
    if (focus) setShowPins(true);
  }, [focus]);
  // Pages settle as their data loads: keep the pins on their elements.
  useEffect(() => {
    if (!showPins && !draft) return;
    const timer = window.setInterval(() => setTick((t) => t + 1), 1000);
    const onResize = () => setTick((t) => t + 1);
    window.addEventListener("resize", onResize);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("resize", onResize);
    };
  }, [showPins, draft]);

  if (hidden || pathname.startsWith("/receive") || pathname.startsWith("/stocktake") || pathname.startsWith("/labels") || setup.data?.company.feedbackEnabled === false) return null;

  const under = (event: PointerEvent) => document.elementsFromPoint(event.clientX, event.clientY).find((el) => !el.closest(".fb-ui"));
  const pick = (event: PointerEvent) => {
    const el = under(event);
    if (!el) return;
    setDraft(anchorAt(targetOf(el), event.clientX, event.clientY));
    setPicking(false);
    setHover(null);
  };
  const close = () => {
    setDraft(null);
    setText("");
    setShot(null);
    setSavedNote(null);
  };
  const dismiss = () => {
    if (savedNote) toastOk("Saved — you can finish it from the Feedback page");
    close();
  };
  const send = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      if (!profile && name.trim()) localStorage.setItem(NAME_KEY, name.trim());
      const { id } = await post<{ id: number }>("/feedback", {
        kind,
        note: text,
        path: pathname,
        pageTitle: document.querySelector("h1")?.textContent?.trim() || null,
        anchor: draft,
        context: await deviceContext(),
        author: name.trim() || null,
        screenshot: shot,
      });
      addIds(MINE_KEY, [id]);
      setMine(readIds(MINE_KEY));
      if (ai.data?.clarify) {
        setSavedNote({ id, note: text });
      } else {
        toastOk("Thanks, your note was sent");
        close();
      }
      setShowPins(true);
      await queryClient.invalidateQueries({ queryKey: ["feedback"] });
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  const capture = async () => {
    setCapturing(true);
    try {
      await new Promise((resolve) => setTimeout(resolve, 250));
      setShot(await captureTab());
    } catch {
      // Cancelled the browser's prompt: nothing to do.
    } finally {
      setCapturing(false);
    }
  };
  const resolve = async (id: number) => {
    try {
      await patch(`/feedback/${id}`, { status: "DONE" });
      await queryClient.invalidateQueries({ queryKey: ["feedback"] });
    } catch (error) {
      toastErr(error);
    }
  };

  const originalNote = originalNotes.data?.find((note) => note.id === focus);
  const open = [...(notes.data ?? []), ...(originalNote ? [originalNote] : [])];
  const canCapture = !phone && typeof navigator.mediaDevices?.getDisplayMedia === "function";
  const draftAt = draft ? locate(draft) : null;
  const trigger = (
    <Menu.Target>
      <button type="button" className={inHeader ? "fb-header-button fb-ui" : "fb-tab fb-ui"} aria-label="Feedback">
        <IconMessageReport size={20} />
        {!inHeader ? <span className="fb-tab-label">Feedback</span> : null}
        {open.length ? <span className="fb-tab-count">{open.length}</span> : null}
      </button>
    </Menu.Target>
  );

  return (
    <div className="fb-ui no-print">
      <Menu position={inHeader ? "bottom-end" : phone ? "top-end" : "left"} offset={8} width={250} zIndex={1001}>
        {slot ? <Portal target={slot}>{trigger}</Portal> : trigger}
        <Menu.Dropdown>
          <Menu.Item leftSection={<IconMapPin size={18} />} onClick={() => setPicking(true)}>
            Mark something on this page
          </Menu.Item>
          <Menu.Item leftSection={<IconMessageReport size={18} />} onClick={() => setShowPins(!showPins)}>
            <Group gap="xs" wrap="nowrap">
              {showPins ? "Hide notes on this page" : "Show notes on this page"}
              {open.length ? <StatusPill status="OPEN" label={String(open.length)} /> : null}
            </Group>
          </Menu.Item>
          <Menu.Item leftSection={<IconList size={18} />} component={Link} to="/feedback">
            All feedback
          </Menu.Item>
          <Menu.Divider />
          <Menu.Item leftSection={<IconEyeOff size={18} />} onClick={() => setHidden(true)}>
            Hide until reload
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>

      {picking ? (
        <div
          className="fb-overlay"
          onPointerMove={(event) => {
            const el = event.pointerType === "mouse" ? under(event) : null;
            setHover(el ? targetOf(el).getBoundingClientRect() : null);
          }}
          onClick={pick as never}
        >
          <div className="fb-banner" onClick={(event) => event.stopPropagation()}>
            <IconMapPin size={18} />
            <span>Tap what you want to comment on</span>
            <Button size="xs" variant="white" onClick={() => setPicking(false)}>
              Cancel
            </Button>
          </div>
          {hover ? <div className="fb-hover" style={{ left: hover.left, top: hover.top, width: hover.width, height: hover.height }} /> : null}
        </div>
      ) : null}

      {showPins
        ? open.map((note, i) => {
            if (!note.anchor) return null;
            const at = locate(note.anchor);
            return (
              <Popover key={note.id} position="bottom" withArrow width={300} defaultOpened={note.id === focus} withinPortal={false} zIndex={960}>
                <Popover.Target>
                  <button type="button" className="fb-pin" data-focus={note.id === focus || undefined} style={{ left: at.x, top: at.y }} aria-label={`Note ${i + 1}: ${note.note}`}>
                    {i + 1}
                  </button>
                </Popover.Target>
                <Popover.Dropdown>
                  <Group gap="xs">
                    {kindPill(note.kind)}
                    <Text size="xs" c="dimmed">
                      {note.author} · {new Date(note.createdAt).toLocaleString()}
                    </Text>
                  </Group>
                  <Text size="sm" mt={4} style={{ whiteSpace: "pre-wrap" }}>
                    {note.note}
                  </Text>
                  <Group gap="xs" mt="sm">
                    <Button size="xs" variant="default" leftSection={<IconCheck size={14} />} onClick={() => resolve(note.id)}>
                      Mark done
                    </Button>
                    <Button size="xs" variant="subtle" onClick={() => navigate("/feedback")}>
                      All feedback
                    </Button>
                  </Group>
                </Popover.Dropdown>
              </Popover>
            );
          })
        : null}
      {draftAt ? <span className="fb-pin" data-draft="true" style={{ left: draftAt.x, top: draftAt.y }} /> : null}

      {fixed.length ? (
        <div className="fb-fixed">
          <AlertBanner
            tone="ok"
            action={
              <Group gap="xs">
                <Button size="xs" variant="subtle" onClick={() => setShowFixed(!showFixed)}>
                  {showFixed ? "Hide" : "Show"}
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => {
                    addIds(SEEN_KEY, fixed.map((note) => note.id));
                    setSeen(readIds(SEEN_KEY));
                    setShowFixed(false);
                  }}
                >
                  Got it
                </Button>
              </Group>
            }
          >
            Updated: {fixed.length === 1 ? "1 of your notes is fixed" : `${fixed.length} of your notes are fixed`}
          </AlertBanner>
          {showFixed ? (
            <Card title="Fixed notes">
              <ul className="fb-fixed-list">
                {fixed.map((note) => (
                  <li key={note.id}>
                    {kindPill(note.kind)} {note.note}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      ) : null}

      <Drawer
        opened={draft != null && !capturing}
        onClose={dismiss}
        position={phone ? "bottom" : "right"}
        size={phone ? "auto" : 400}
        title={savedNote ? "A few questions about your note" : "Leave a note"}
        overlayProps={{ backgroundOpacity: phone ? 0.3 : 0 }}
        lockScroll={phone}
        zIndex={1002}
        className="fb-ui"
      >
        {savedNote ? (
          <Stack gap="md">
            <Card title="Your note">
              <Text size="sm" c="dimmed" lineClamp={3} style={{ whiteSpace: "pre-wrap" }}>
                “{savedNote.note}”
              </Text>
            </Card>
            <ClarifyChat noteId={savedNote.id} mode="compose" onDone={close} />
          </Stack>
        ) : (
          <Card title="Note">
          <Stack gap="md">
            {draft?.label ? (
              <Text size="sm" c="dimmed" lineClamp={2}>
                On “{draft.label}”
              </Text>
            ) : null}
            <Chips label="Kind of note" value={kind} onChange={setKind} options={KIND_OPTIONS} />
            <Textarea label="What happened, and what did you expect?" autosize minRows={4} value={text} onChange={(e) => setText(e.currentTarget.value)} data-autofocus />
            {!profile ? <TextInput label="Your name" value={name} onChange={(e) => setName(e.currentTarget.value)} /> : null}
            {shot ? (
              <div className="fb-shot">
                <img src={shot} alt="Screenshot to send" />
                <CloseButton aria-label="Remove screenshot" onClick={() => setShot(null)} />
              </div>
            ) : (
              <Group gap="xs">
                {canCapture ? (
                  <Button variant="default" leftSection={<IconCamera size={18} />} onClick={capture}>
                    Capture this screen
                  </Button>
                ) : null}
                <FileButton accept="image/*" onChange={(file) => file && fromFile(file).then(setShot).catch(toastErr)}>
                  {(props) => (
                    <Button {...props} variant="default" leftSection={<IconPhoto size={18} />}>
                      Attach an image
                    </Button>
                  )}
                </FileButton>
              </Group>
            )}
            <Text size="xs" c="dimmed">
              We'll include this page, your screen size, browser and any recent errors.
            </Text>
            <Button size="md" onClick={send} loading={busy} disabled={!text.trim()}>
              {ai.data?.clarify ? "Next" : "Send"}
            </Button>
          </Stack>
          </Card>
        )}
      </Drawer>
    </div>
  );
}
