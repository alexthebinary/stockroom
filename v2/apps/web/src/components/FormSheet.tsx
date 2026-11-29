import { Drawer, Modal } from "@mantine/core";
import { type CSSProperties, type PropsWithChildren, useRef } from "react";
import { useLocation } from "react-router-dom";
import { usePhone } from "../lib/phone";

const titleStyle: CSSProperties = {
  color: "var(--text-strong)",
  fontSize: "var(--text-lg)",
  fontWeight: 600,
  lineHeight: 1.3,
};

const surfaceStyle: CSSProperties = {
  background: "var(--surface)",
  color: "var(--text)",
  border: "1px solid var(--surface-border)",
  boxShadow: "var(--shadow-card)",
};

export function useFormLink() {
  const location = useLocation();
  return (to: string) => ({ to, state: { formFrom: location } });
}

/** Desktop dialog and phone bottom sheet share the card surface. Props stay `{ title, onClose, children }`. */
export function FormSheet({ title, onClose, children }: PropsWithChildren<{ title: string; onClose: () => void }>) {
  const phone = usePhone();
  const drag = useRef<{ id: number; y: number } | null>(null);
  const closeButtonProps = {
    "aria-label": "Close form",
    style: { minWidth: 44, minHeight: 44 },
  };
  const header = { background: "transparent" };
  const body = { color: "var(--text)" };
  if (!phone) {
    return (
      <Modal
        opened
        onClose={onClose}
        title={title}
        closeButtonProps={closeButtonProps}
        size="lg"
        centered
        styles={{
          content: { ...surfaceStyle, borderRadius: "var(--radius-card)" },
          header,
          title: titleStyle,
          body,
        }}
      >
        {children}
      </Modal>
    );
  }
  return (
    <Drawer
      opened
      onClose={onClose}
      position="bottom"
      title={title}
      closeButtonProps={closeButtonProps}
      size="auto"
      radius="lg"
      classNames={{ content: "form-sheet", header: "form-sheet-header" }}
      styles={{ content: surfaceStyle, header, title: titleStyle, body }}
    >
      <div
        className="form-sheet-handle"
        aria-hidden="true"
        style={{ width: "var(--space-7)", height: "var(--space-7)" }}
        onPointerDown={(event) => {
          drag.current = { id: event.pointerId, y: event.clientY };
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerUp={(event) => {
          const start = drag.current;
          drag.current = null;
          if (start?.id === event.pointerId && event.clientY - start.y >= 48) onClose();
        }}
        onPointerCancel={() => { drag.current = null; }}
      />
      {children}
    </Drawer>
  );
}
