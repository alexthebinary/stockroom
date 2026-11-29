import { ActionIcon, Loader, Text } from "@mantine/core";
import { IconDots } from "@tabler/icons-react";
import { type PointerEvent, type PropsWithChildren, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { usePhone } from "../lib/phone";

type Gesture = { id: number; x: number; y: number; active: boolean };
const point = (event: PointerEvent): Gesture => ({ id: event.pointerId, x: event.clientX, y: event.clientY, active: false });

export function SwipeRow({ children, actions, label }: PropsWithChildren<{ actions: ReactNode; label: string }>) {
  const id = useId();
  const tray = useRef<HTMLDivElement>(null);
  const gesture = useRef<(Gesture & { width: number }) | null>(null);
  const dragged = useRef(false);
  const [open, setOpen] = useState(false);
  const [offset, setOffset] = useState<number | null>(null);
  const width = () => tray.current?.offsetWidth ?? 0;

  return (
    <div className="swipe-row" role="presentation"
      onPointerDown={(event) => {
        dragged.current = false;
        if (event.pointerType === "mouse" || !event.isPrimary || (event.target as Element).closest("[data-swipe-control]")) return;
        gesture.current = { ...point(event), width: width() };
      }}
      onPointerMove={(event) => {
        const start = gesture.current;
        if (!start || start.id !== event.pointerId) return;
        const x = event.clientX - start.x;
        const y = event.clientY - start.y;
        if (!start.active) {
          if (Math.abs(y) > 10 && Math.abs(y) >= Math.abs(x)) { gesture.current = null; return; }
          if (Math.abs(x) < 10 || Math.abs(x) <= Math.abs(y) || (open ? x < 0 : x > 0)) return;
          start.active = true;
          dragged.current = true;
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }
        setOffset(Math.min(0, Math.max(-start.width, (open ? -start.width : 0) + x)));
      }}
      onPointerUp={(event) => {
        const start = gesture.current;
        if (!start || start.id !== event.pointerId) return;
        const x = event.clientX - start.x;
        if (start.active && Math.abs(x) >= Math.min(40, start.width / 2)) setOpen(x < 0);
        gesture.current = null;
        setOffset(null);
      }}
      onPointerCancel={() => { gesture.current = null; setOffset(null); }}
      onClickCapture={(event) => {
        if (!dragged.current || event.detail === 0) return;
        dragged.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}>
      <div className="swipe-row-main" data-dragging={offset !== null || undefined}
        style={{ transform: `translateX(${offset ?? (open ? -width() : 0)}px)` }}>
        <div inert={open}>{children}</div>
        <ActionIcon className="swipe-row-toggle" variant="subtle" size={44} data-swipe-control
          aria-label={`${open ? "Hide" : "Show"} actions for ${label}`} aria-expanded={open} aria-controls={id}
          onClick={() => setOpen(!open)}>
          <IconDots size={19} aria-hidden="true" />
        </ActionIcon>
      </div>
      <div ref={tray} id={id} className="swipe-row-actions" inert={!open} data-swipe-control
        data-open={open || undefined} data-dragging={offset !== null || undefined}>
        {actions}
      </div>
    </div>
  );
}

const pullDistance = 64;

export function PullToRefresh({ children, onRefresh }: PropsWithChildren<{ onRefresh: () => Promise<unknown> }>) {
  const phone = usePhone();
  const list = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const pulled = useRef(false);
  const [distance, setDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const target = list.current;
    if (!phone || !target) return;
    // Keep the browser's vertical scroll unless this touch starts a downward pull at the top.
    const keepPull = (event: TouchEvent) => {
      const start = gesture.current;
      const touch = event.touches[0];
      if (!start || !touch || event.touches.length !== 1 || !event.cancelable) return;
      if (start.active || (touch.clientY - start.y > 7 && touch.clientY - start.y > Math.abs(touch.clientX - start.x))) {
        event.preventDefault();
      }
    };
    target.addEventListener("touchmove", keepPull, { passive: false });
    return () => target.removeEventListener("touchmove", keepPull);
  }, [phone]);

  if (!phone) return <>{children}</>;
  return (
    <div ref={list}
      onPointerDown={(event) => {
        pulled.current = false;
        if (!event.isPrimary || event.pointerType !== "touch" || window.scrollY > 1 || refreshing ||
          (event.target as Element).closest("button, input, textarea, select, [data-swipe-control], .page-segments")) return;
        gesture.current = point(event);
      }}
      onPointerMove={(event) => {
        const start = gesture.current;
        if (!start || start.id !== event.pointerId) return;
        const y = event.clientY - start.y;
        const x = Math.abs(event.clientX - start.x);
        if (!start.active) {
          if (y < -7 || (x > 7 && x > y)) { gesture.current = null; return; }
          if (y <= 7) return;
          start.active = true;
          pulled.current = true;
        }
        setDistance(Math.min(pullDistance, Math.max(0, y)));
      }}
      onPointerUp={(event) => {
        const start = gesture.current;
        gesture.current = null;
        setDistance(0);
        if (!start?.active || start.id !== event.pointerId || event.clientY - start.y < pullDistance) return;
        setRefreshing(true);
        void onRefresh().finally(() => setRefreshing(false));
      }}
      onPointerCancel={() => { gesture.current = null; setDistance(0); }}
      onClickCapture={(event) => {
        if (!pulled.current || event.detail === 0) return;
        pulled.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}>
      {distance || refreshing ? (
        <div className="pull-refresh-status" role="status">
          {refreshing ? <Loader size="xs" /> : null}
          <Text size="xs">{refreshing ? "Refreshing…" : distance >= pullDistance ? "Release to refresh" : "Pull to refresh"}</Text>
        </div>
      ) : null}
      {children}
    </div>
  );
}
