import { Drawer, Modal } from "@mantine/core";
import { type PropsWithChildren, useRef } from "react";
import { useLocation } from "react-router-dom";
import { usePhone } from "../lib/phone";

export function useFormLink() {
  const location = useLocation();
  return (to: string) => ({ to, state: { formFrom: location } });
}

export function FormSheet({ title, onClose, children }: PropsWithChildren<{ title: string; onClose: () => void }>) {
  const phone = usePhone();
  const drag = useRef<{ id: number; y: number } | null>(null);
  const closeButtonProps = { "aria-label": "Close form" };
  if (!phone) {
    return <Modal opened onClose={onClose} title={title} closeButtonProps={closeButtonProps} size="lg" centered>{children}</Modal>;
  }
  return (
    <Drawer opened onClose={onClose} position="bottom" title={title} closeButtonProps={closeButtonProps}
      size="auto" radius="lg" classNames={{ content: "form-sheet", header: "form-sheet-header" }}>
      <div className="form-sheet-handle" aria-hidden="true"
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
