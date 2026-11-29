import { SegmentedControl, Tabs, Text, type TabsPanelProps } from "@mantine/core";
import { createContext, type PropsWithChildren, useContext, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { usePhone } from "../lib/phone";

type PageTab = { value: string; label: string; count?: number };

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

const PhoneTabs = createContext<PageTab[] | null>(null);

function TabLabel({ tab }: { tab: PageTab }) {
  return <>{tab.label}{tab.count !== undefined && <> <Text span inherit c={tab.count === 0 ? "dimmed" : undefined}>{tab.count}</Text></>}</>;
}

export function PageTabs({ tabs, value, onChange, label, keepMounted = false, children }: PropsWithChildren<{
  tabs: PageTab[]; value: string | null; onChange: (value: string) => void; label: string; keepMounted?: boolean;
}>) {
  const phone = usePhone();
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = strip.current;
    const active = container?.querySelector("label[data-active]");
    if (!container || !active) return;
    const bounds = container.getBoundingClientRect();
    const segment = active.getBoundingClientRect();
    if (segment.left < bounds.left) container.scrollLeft += segment.left - bounds.left;
    if (segment.right > bounds.right) container.scrollLeft += segment.right - bounds.right;
  }, [phone, value]);
  return (
    <PhoneTabs.Provider value={phone ? tabs : null}>
      <Tabs value={value} onChange={(tab) => { if (tab) onChange(tab); }} keepMounted={keepMounted}>
        {phone ? (
          <div ref={strip} className="page-segments" data-scroll={tabs.length > 4 || undefined}>
            <SegmentedControl fullWidth aria-label={label} value={value ?? ""} onChange={onChange}
              data={tabs.map((tab) => ({ value: tab.value, label: <TabLabel tab={tab} /> }))} />
          </div>
        ) : (
          <Tabs.List mb="md" aria-label={label}>
            {tabs.map((tab) => <Tabs.Tab key={tab.value} value={tab.value}><TabLabel tab={tab} /></Tabs.Tab>)}
          </Tabs.List>
        )}
        {children}
      </Tabs>
    </PhoneTabs.Provider>
  );
}

export function PageTabPanel(props: TabsPanelProps) {
  const phoneTabs = useContext(PhoneTabs);
  const label = phoneTabs?.find((tab) => tab.value === props.value)?.label;
  return label
    ? <Tabs.Panel {...props} role="region" aria-labelledby={undefined} aria-label={label} />
    : <Tabs.Panel {...props} />;
}

export function orderLifecycleTabs(rows: { lifecycle: string }[]) {
  return [
    { value: "OPEN", label: "Open", count: rows.filter((row) => row.lifecycle === "OPEN").length },
    { value: "CLOSED", label: "Closed / cancelled", count: rows.filter((row) => row.lifecycle === "CLOSED" || row.lifecycle === "CANCELED").length },
    { value: "ALL", label: "All", count: rows.length },
  ];
}
