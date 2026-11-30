import { formatUsd } from "@pi/domain";
import { Alert, Button, Group, Skeleton, Stack, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconAlertTriangle } from "@tabler/icons-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { usePhone } from "../lib/phone";
import { isCalendarDay, toInputDate } from "../lib/dates";
import { usePageActions } from "./nav/pageActions";
import { StatusPill } from "./StatusPill";

export { toInputDate };

export const usd = (cents: number | null | undefined) => (cents == null ? "—" : formatUsd(cents));

/** "1 unit", "2 units" — counts read as words, not "unit(s)". */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function Money({ cents, strong }: { cents: number | null | undefined; strong?: boolean }) {
  return (
    <Text span inherit fw={strong ? 600 : undefined} style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
      {usd(cents)}
    </Text>
  );
}

/** A whole number that counts up once when it first appears. Still on reduced motion, and on later changes. */
function CountUp({ to }: { to: number }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (!Number.isInteger(to) || to <= 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setShown(to); return; }
    const started = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - started) / 400);
      setShown(Math.round(to * (1 - (1 - t) ** 3)));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [to]);
  return <>{shown}</>;
}

/** A money figure that eases to a new amount. The first paint is the real value. */
export function TweenFigure({ cents }: { cents: number }) {
  const [shown, setShown] = useState(cents);
  const from = useRef(cents);
  useEffect(() => {
    const start = from.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (start === cents || reduced) {
      from.current = cents;
      setShown(cents);
      return;
    }
    const started = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - started) / 400);
      const eased = 1 - (1 - t) ** 3;
      const next = Math.round(start + (cents - start) * eased);
      setShown(next);
      if (t < 1) frame = requestAnimationFrame(tick);
      else from.current = cents;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [cents]);
  return <>{usd(shown)}</>;
}

/** A measured figure, not a card: label above, value below, one rule. */
export function Stat({ label, value, signal, hint, tone }: { label: string; value: ReactNode; signal?: boolean; hint?: ReactNode; tone?: "warn" }) {
  return (
    <div className="stat" data-tone={tone}>
      <div className="stat-label">{label}</div>
      <div className="stat-value" data-signal={signal ? "true" : undefined}>
        {typeof value === "number" ? <CountUp to={value} /> : value}
      </div>
      {hint ? (
        <Text size="sm" c="dimmed">
          {hint}
        </Text>
      ) : null}
    </div>
  );
}

export function PageHeader({ title, subtitle, action, back }: { title: string; subtitle?: ReactNode; action?: ReactNode; back?: { to: string; label: string } }) {
  const phone = usePhone();
  const pageActions = usePageActions();
  const docked = pageActions.dock && pageActions.host != null && action != null;
  const marker = useRef<HTMLSpanElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    const anchor = marker.current;
    const bar = document.getElementById("shell-page-title")?.closest("header");
    if (!phone || !anchor || !bar || typeof IntersectionObserver === "undefined") return;
    const height = bar.getBoundingClientRect().bottom;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setCollapsed(entry.boundingClientRect.bottom <= height);
    }, { rootMargin: `-${height}px 0px 0px` });
    observer.observe(anchor);
    return () => observer.disconnect();
  }, [phone]);
  const slot = phone && collapsed ? document.getElementById("shell-page-title") : null;
  const header = (
    <Group className="page-header" justify="space-between" align="flex-start" gap="sm">
      {phone ? <span ref={marker} className="page-title-marker" aria-hidden="true" /> : null}
      {slot ? createPortal(<span className="shell-page-title">{title}</span>, slot) : null}
      <Stack gap={4} style={{ minWidth: 0, flex: "1 1 260px" }}>
        {back ? <Link to={back.to} className="back-link">← {back.label}</Link> : null}
        <Title order={1}>{title}</Title>
        {/* The subtitle line is always reserved so switching between tabs of a section never shifts the page. */}
        <Text c="dimmed" size="sm" className="page-subtitle" aria-hidden={subtitle ? undefined : true}>
          {subtitle ?? "\u00a0"}
        </Text>
      </Stack>
      {docked ? createPortal(action, pageActions.host!) : action}
    </Group>
  );
  if (!phone && pageActions.titleHost) return createPortal(header, pageActions.titleHost);
  return header;
}

export function StatusBadge(props: { status: string; label?: string }) {
  return <StatusPill {...props} legacy />;
}

export function ReceivingBadge({ status, held }: { status: string; held?: number }) {
  if (status === "PARTIAL") return <StatusBadge status="PARTIAL" label={held ? "Part received · awaiting bill" : "Part received"} />;
  if (status === "RECEIVED" && held) return <StatusBadge status="PENDING_BILL" label="Received · awaiting bill" />;
  return <StatusBadge status={status} />;
}

/** Placeholder rows in the shape of a list, so the page keeps its layout while it loads. */
export function Loading() {
  return (
    <div className="skeleton-page" role="status" aria-label="Loading">
      <Skeleton height={20} width="38%" radius="sm" />
      {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} height={48} radius="sm" opacity={1 - i * 0.14} />)}
    </div>
  );
}

export function Problem({ error, retry }: { error: unknown; retry?: () => void }) {
  const message = error instanceof Error ? error.message : String(error);
  // A record that does not exist is not a failed load: say so, and offer the way back.
  if (/not found/i.test(message)) {
    return (
      <Stack gap="xs" align="flex-start" py="xl" role="alert">
        <Title order={1}>We couldn't find that</Title>
        <Text c="dimmed" maw="52ch">It may have been removed, or the link is wrong.</Text>
        <Button component="a" href="/" variant="default">Back to Home</Button>
      </Stack>
    );
  }
  return (
    <Alert color="orange" styles={{ root: { background: "var(--warn-bg)", border: "1px solid transparent" }, title: { color: "var(--warn-fg)" }, icon: { color: "var(--warn-fg)" } }} icon={<IconAlertTriangle size={18} />} title="That didn't load">
      <Stack gap="xs" align="flex-start">
        <Text size="sm">{message}</Text>
        {retry ? (
          <Button size="xs" variant="light" onClick={retry}>
            Try again
          </Button>
        ) : null}
      </Stack>
    </Alert>
  );
}

export const toastOk = (message: string) => notifications.show({ message, color: "lime.4", autoClose: 3000 });
export const toastErr = (error: unknown) => notifications.show({ title: "Not saved", message: error instanceof Error ? error.message : String(error), color: "orange", autoClose: 7000 });

/**
 * A calendar day (a due date, a bill date) is stored as midnight UTC: it is shown as that day everywhere,
 * not shifted to the evening before in US time zones. A real moment (created, posted) shows in local time.
 */
export const formatDate = (iso: string | Date | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", ...(isCalendarDay(iso) ? { timeZone: "UTC" } : {}) }) : "—";
