import { Tabs, Text, type TabsPanelProps } from "@mantine/core";
import { type ReactNode, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { usePhone } from "../lib/phone";

/** groupStart: a thin divider before this tab, to group a long pill row (Reports). */
type PageTab = { value: string; label: string; count?: number; groupStart?: boolean };

/** Page-level folder tabs live in the shell now; every in-page tab row is the pill view switch. */
const FOLDER_LABELS = new Set<string>();

export function usePageTab(tabs: PageTab[], fallback: string, initial?: string) {
  const [params, setParams] = useSearchParams();
  const [firstTab, setFirstTab] = useState(initial);
  useEffect(() => {
    if (firstTab === undefined && initial !== undefined) setFirstTab(initial);
  }, [firstTab, initial]);
  const requested = params.get("tab");
  const value = tabs.some((tab) => tab.value === requested) ? requested! : firstTab ?? initial ?? fallback;
  const onChange = (tab: string) => setParams((previous) => {
    const next = new URLSearchParams(previous);
    next.set("tab", tab);
    return next;
  }, { replace: true });
  return { value, onChange };
}

function TabLabel({ tab, folder }: { tab: PageTab; folder: boolean }) {
  if (folder) {
    return (
      <>
        {tab.label}
        {tab.count !== undefined ? (
          <span className="pi-folder-count" data-attention={tab.count > 0 ? "" : undefined}>{tab.count}</span>
        ) : null}
      </>
    );
  }
  return <>{tab.label}{tab.count !== undefined && <> <Text span inherit c={tab.count === 0 ? "dimmed" : undefined}>{tab.count}</Text></>}</>;
}

export function PageTabs({ tabs, value, onChange, label, keepMounted = false, children }: {
  tabs: PageTab[]; value: string | null; onChange: (value: string) => void; label: string; keepMounted?: boolean;
  children?: ReactNode | ((viewSwitch: ReactNode) => ReactNode);
}) {
  const phone = usePhone() === true;
  const folder = FOLDER_LABELS.has(label) && !phone;
  const many = phone && tabs.length > 3;
  const list = tabs.map((tab, index) => (
    <Tabs.Tab key={tab.value} value={tab.value} className={folder ? "pi-folder-tab" : undefined} data-first={folder && index === 0 ? "" : undefined} data-group={tab.groupStart && index > 0 ? "" : undefined}>
      <TabLabel tab={tab} folder={folder} />
    </Tabs.Tab>
  ));
  const viewSwitch = (
    <>
      {many ? (
        <label>
          <span className="visually-hidden">{label}</span>
          <select className="pi-segment-select" aria-label={label} value={value ?? ""} onChange={(event) => onChange(event.target.value)}>
            {tabs.map((tab) => (
              <option key={tab.value} value={tab.value}>{tab.label}{tab.count !== undefined ? ` ${tab.count}` : ""}</option>
            ))}
          </select>
        </label>
      ) : null}
      <Tabs.List className={folder ? "pi-folder-tabs" : many ? "visually-hidden" : "pi-view-switch"} aria-label={label}>
        {list}
      </Tabs.List>
    </>
  );
  return (
    <Tabs value={value} onChange={(tab) => { if (tab) onChange(tab); }} keepMounted={keepMounted} className={folder ? "pi-folder" : undefined}>
      {typeof children === "function" ? children(viewSwitch) : (
        <>{viewSwitch}{folder ? <section className="pi-folder-sheet">{children}</section> : children}</>
      )}
    </Tabs>
  );
}

export function PageTabPanel(props: TabsPanelProps) {
  return <Tabs.Panel {...props} />;
}

export function orderLifecycleTabs(rows: { lifecycle: string }[]) {
  return [
    { value: "OPEN", label: "Open", count: rows.filter((row) => row.lifecycle === "OPEN").length },
    { value: "CLOSED", label: "Closed / cancelled", count: rows.filter((row) => row.lifecycle === "CLOSED" || row.lifecycle === "CANCELED").length },
    { value: "ALL", label: "All", count: rows.length },
  ];
}
