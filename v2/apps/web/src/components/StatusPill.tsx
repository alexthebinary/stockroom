import { IconAlertTriangle, IconBan, IconCheck, IconCircleDashed, IconClockHour4 } from "@tabler/icons-react";

type Tone = "none" | "progress" | "done" | "attention" | "void";
const TONE_ICON: Record<Tone, typeof IconCheck> = { void: IconBan, none: IconCircleDashed, progress: IconClockHour4, done: IconCheck, attention: IconAlertTriangle };
const STATUS_MEANING: Record<string, { tone: Tone; label: string }> = {
  NOT_BILLED: { tone: "none", label: "Not billed" },
  NOT_INVOICED: { tone: "none", label: "Not invoiced" },
  INVOICED: { tone: "done", label: "Invoiced" },
  NOT_SHIPPED: { tone: "none", label: "Not shipped" },
  SHIPPED: { tone: "done", label: "Shipped" },
  DRAFT: { tone: "attention", label: "Draft" },
  BILLED: { tone: "done", label: "Billed" },
  UNPAID: { tone: "none", label: "Unpaid" },
  PARTIAL: { tone: "progress", label: "Part paid" },
  PAID: { tone: "done", label: "Paid" },
  REFUND_DUE: { tone: "attention", label: "Refund due" },
  NOT_RECEIVED: { tone: "none", label: "Not received" },
  RECEIVED: { tone: "done", label: "Received" },
  PENDING_BILL: { tone: "attention", label: "Awaiting bill" },
  POSTED: { tone: "done", label: "Posted" },
  OVERDUE: { tone: "attention", label: "Overdue" },
  FAILED: { tone: "void", label: "Failed" },
  VOID: { tone: "void", label: "Void" },
  OPEN: { tone: "progress", label: "Open" },
  SUBMITTED: { tone: "done", label: "Done" },
  CANCELED: { tone: "none", label: "Cancelled" },
};

export function StatusPill({ status, label, legacy }: { status: string; label?: string; legacy?: boolean }) {
  const meaning = STATUS_MEANING[status] ?? { tone: "none" as const, label: status };
  const Icon = TONE_ICON[meaning.tone];
  return (
    <span className={legacy ? "chip" : "pi-status"} data-tone={meaning.tone}>
      {legacy ? <Icon size={13} aria-hidden="true" /> : null}
      {label ?? meaning.label}
    </span>
  );
}
