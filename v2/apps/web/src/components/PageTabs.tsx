import { Tabs, Text } from "@mantine/core";
import { type PropsWithChildren, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";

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

export function PageTabs({ tabs, value, onChange, label, children }: PropsWithChildren<{
  tabs: PageTab[]; value: string; onChange: (value: string) => void; label: string;
}>) {
  return (
    <Tabs value={value} onChange={(tab) => { if (tab) onChange(tab); }} keepMounted={false}>
      <Tabs.List mb="md" aria-label={label}>
        {tabs.map((tab) => (
          <Tabs.Tab key={tab.value} value={tab.value}>
            {tab.label}{tab.count !== undefined && <> <Text span inherit c={tab.count === 0 ? "dimmed" : undefined}>{tab.count}</Text></>}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {children}
    </Tabs>
  );
}

export function orderLifecycleTabs(rows: { lifecycle: string }[]) {
  return [
    { value: "OPEN", label: "Open", count: rows.filter((row) => row.lifecycle === "OPEN").length },
    { value: "CLOSED", label: "Closed / cancelled", count: rows.filter((row) => row.lifecycle === "CLOSED" || row.lifecycle === "CANCELED").length },
    { value: "ALL", label: "All", count: rows.length },
  ];
}
