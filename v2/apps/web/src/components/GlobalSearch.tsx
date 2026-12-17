import { Box, Button, Loader, Modal, Stack, Text, TextInput, UnstyledButton } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { IconSearch } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { get } from "../lib/api";
import { usePhone } from "../lib/phone";
import { useProfile } from "../lib/profile";
import "./global-search.css";

type Result = { type: string; id: number; title: string; subtitle: string; url: string };
type Results = Partial<Record<keyof typeof LABELS, Result[]>>;
/** Things to do, not just records to find. Shown first, filtered by what is typed. */
const ACTIONS: { title: string; subtitle: string; url: string; words: string }[] = [
  { title: "Receive a delivery", subtitle: "Scan boxes at the dock", url: "/receive", words: "receive delivery scan dock" },
  { title: "New purchase order", subtitle: "Order from a vendor", url: "/orders/new", words: "new purchase order buy" },
  { title: "Scanner", subtitle: "Count stock and post the differences", url: "/stocktake", words: "stocktake count cycle adjust" },
  { title: "Print labels", subtitle: "Choose items on Stock", url: "/items", words: "print labels barcode" },
  { title: "Reorder report", subtitle: "Items at or under their minimum", url: "/reports?tab=reorder", words: "reorder low stock minimum replenish" },
  { title: "Bills to review", subtitle: "Accounting inbox", url: "/bills", words: "bills review post invoice" },
  { title: "Unpaid bills", subtitle: "What we owe, by vendor", url: "/bills?tab=unpaid", words: "payables pay owe due overdue" },
  { title: "Unpaid invoices", subtitle: "What customers owe, by customer", url: "/sales/invoices?tab=unpaid", words: "receivables customer payments due overdue" },
  { title: "Reports", subtitle: "Accounting, purchases and inventory reports", url: "/reports", words: "reports" },
  { title: "Books check", subtitle: "Check the ledger against stock and open bills", url: "/reports?tab=books", words: "books report" },
  { title: "Trial balance", subtitle: "Account balances and totals", url: "/reports?tab=tb", words: "trial balance report" },
  { title: "Journal entries", subtitle: "Debits and credits by transaction", url: "/reports?tab=journal", words: "journal report" },
  { title: "Stock value", subtitle: "Compare stock value with the ledger", url: "/reports?tab=stock", words: "stock value valuation report" },
  { title: "Stock", subtitle: "Items, receipts, adjustments", url: "/items", words: "stock inventory items" },
  { title: "Settings", subtitle: "Team, warehouses, accounts", url: "/settings", words: "settings team warehouses accounts" },
  { title: "About", subtitle: "How the purchase to stock flow works", url: "/guide", words: "guide help how works" },
];
function searchShortcut() {
  if (typeof navigator === "undefined") return "Ctrl K";
  return /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘K" : "Ctrl K";
}

/** A typed question goes to Help as well as to the record search; it leads when it reads like a question. */
const QUESTION = /\?\s*$|^(?:how|what|why|where|when|which|who|can|could|do|does|is|are|should)\b/i;

const LABELS = {
  help: "Ask Help",
  actions: "Go to",
  purchaseOrders: "Purchase orders",
  bills: "Bills",
  vendors: "Vendors",
  items: "Stock",
  journalEntries: "Journal entries",
  credits: "Vendor credits",
  payments: "Payments",
};

export function GlobalSearch() {
  const { profile } = useProfile();
  const phone = usePhone();
  const navigate = useNavigate();
  const [opened, setOpened] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const trimmed = query.trim();
  const [debounced] = useDebouncedValue(trimmed, 200);
  const ready = opened && trimmed.length >= 2 && trimmed === debounced;
  const search = useQuery({
    queryKey: ["global-search", profile?.id, debounced],
    queryFn: () => get<Results>(`/search?q=${encodeURIComponent(debounced)}`),
    enabled: ready,
    retry: false,
  });
  const actions = useMemo(() => {
    const q = trimmed.toLowerCase();
    const hits = ACTIONS.filter((a) => !q || a.title.toLowerCase().includes(q) || a.words.includes(q));
    return hits.slice(0, q ? 4 : 6).map((a, i): Result => ({ type: "action", id: i, title: a.title, subtitle: a.subtitle, url: a.url }));
  }, [trimmed]);
  const helpStatus = useQuery({ queryKey: ["help-status"], queryFn: () => get<{ configured: boolean }>("/help/status"), staleTime: 5 * 60_000, enabled: opened });
  const canAsk = !!helpStatus.data?.configured;
  const groups = useMemo(() => {
    const found = ready && search.data
      ? (Object.keys(LABELS) as (keyof typeof LABELS)[]).flatMap((key) => search.data[key]?.length ? [{ key, results: search.data[key]! }] : [])
      : [];
    const all = actions.length ? [{ key: "actions" as const, results: actions }, ...found] : found;
    if (!canAsk || trimmed.length < 3) return all;
    const ask = { key: "help" as const, results: [{ type: "help", id: 0, title: `Ask Help: “${trimmed}”`, subtitle: "Get an answer from the help pages", url: "" }] };
    return QUESTION.test(trimmed) ? [ask, ...all] : [...all, ask];
  }, [ready, search.data, actions, canAsk, trimmed]);
  const results = useMemo(() => groups.flatMap((group) => group.results), [groups]);
  const busy = trimmed.length >= 2 && (!ready || search.isFetching);
  const open = () => {
    setQuery("");
    setSelected(0);
    setOpened(true);
  };
  const choose = (result: Result) => {
    setOpened(false);
    if (result.type === "help") window.dispatchEvent(new CustomEvent("pi:help", { detail: { question: trimmed } }));
    else navigate(result.url);
  };

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      // Let an existing editor, feedback dialog, or other modal own its keys.
      if (!opened && document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const typing = target?.isContentEditable || target?.closest('input, textarea, select, [role="textbox"]');
      const commandK = (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k";
      const slash = event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !typing;
      if (!commandK && !slash) return;
      event.preventDefault();
      if (opened) input.current?.focus();
      else open();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [opened]);

  useEffect(() => setSelected(0), [trimmed, search.data]);
  useEffect(() => {
    if (opened) document.getElementById(`${listId}-${selected}`)?.scrollIntoView({ block: "nearest" });
  }, [opened, selected, listId, results]);

  return (
    <>
      <Button className="shell-search" variant="subtle" onClick={open} aria-label="Search" aria-keyshortcuts="Control+K Meta+K">
        <IconSearch size={20} />
        <span className="shell-search-label">Search</span>
        <kbd className="shell-search-kbd">{searchShortcut()}</kbd>
      </Button>
      {/* A command palette, not a form dialog: the field is the header, the page behind is blurred so it
          doesn't compete, and the row picked by the arrow keys is marked the way the app marks "selected". */}
      <Modal.Root opened={opened} onClose={() => setOpened(false)} size="lg" yOffset="10dvh" fullScreen={!!phone}
        transitionProps={phone ? { transition: "fade", duration: 160 } : undefined}
        onEnterTransitionEnd={() => input.current?.focus()}>
        <Modal.Overlay backgroundOpacity={0.35} blur={4} />
        <Modal.Content className="gs-panel" aria-label="Search or go to">
          <Modal.Body className="gs-body" p={0}>
            <div className="gs-head">
              <TextInput ref={input} data-autofocus variant="unstyled" className="gs-field" size="md"
                placeholder="Search records or jump to an action…" aria-label="Search records"
                leftSection={<IconSearch size={20} />} rightSection={busy ? <Loader size="xs" /> : undefined}
                value={query} onChange={(event) => setQuery(event.currentTarget.value)}
                role="combobox" aria-expanded={results.length > 0} aria-controls={listId} aria-autocomplete="list"
                aria-activedescendant={results[selected] ? `${listId}-${selected}` : undefined}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if ((event.key === "ArrowDown" || event.key === "ArrowUp") && results.length) {
                    event.preventDefault();
                    setSelected((index) => (index + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
                  } else if (event.key === "Enter" && results[selected] && (!busy || results[selected].type === "help")) {
                    event.preventDefault();
                    choose(results[selected]);
                  }
                }} />
              <UnstyledButton className="gs-close" onClick={() => setOpened(false)} aria-label="Close search">
                {phone ? "Cancel" : <kbd>Esc</kbd>}
              </UnstyledButton>
            </div>
            <div className="gs-scroll">
              <Box role="status" aria-live="polite" className="gs-status">
                {trimmed.length === 1 ? <Text size="sm" c="dimmed">Type one more letter to search records.</Text>
                  : busy && !actions.length ? <Text size="sm" c="dimmed">Searching…</Text>
                  : search.isError ? <Text size="sm" c="red">{search.error.message}</Text>
                  : trimmed.length >= 2 && !results.length && !busy ? <Text size="sm" c="dimmed">No results for “{trimmed}”</Text> : null}
              </Box>
              <Box id={listId} role="listbox" aria-label="Search results" aria-busy={busy}>
                {groups.map((group) => (
                  <Box key={group.key} role="group" aria-labelledby={`${listId}-${group.key}`} className="gs-group">
                    <Text id={`${listId}-${group.key}`} className="gs-group-label">{LABELS[group.key]}</Text>
                    <Stack gap={2}>
                      {group.results.map((result) => {
                        const index = results.indexOf(result);
                        return <UnstyledButton key={`${result.type}-${result.id}`} id={`${listId}-${index}`} role="option" aria-selected={selected === index}
                          className="gs-option" data-selected={selected === index || undefined}
                          tabIndex={-1} onMouseMove={() => setSelected(index)} onClick={() => choose(result)}>
                          <span className="gs-option-text">
                            <Text size="sm" fw={600} truncate>{result.title}</Text>
                            <Text size="xs" c="dimmed" truncate>{result.subtitle}</Text>
                          </span>
                          <kbd className="gs-enter" aria-hidden="true">↵</kbd>
                        </UnstyledButton>;
                      })}
                    </Stack>
                  </Box>
                ))}
              </Box>
            </div>
            <div className="gs-foot" aria-hidden="true">
              <span><kbd>↑</kbd><kbd>↓</kbd> to select</span>
              <span><kbd>↵</kbd> to open</span>
              <span><kbd>Esc</kbd> to close</span>
              {trimmed.length < 2 && <span className="gs-foot-tip">Type 2 letters to search records</span>}
            </div>
          </Modal.Body>
        </Modal.Content>
      </Modal.Root>
    </>
  );
}
