import { Button, Checkbox, Group, Menu, Text, Title } from "@mantine/core";
import { IconColumns3 } from "@tabler/icons-react";
import { useLocalStore } from "../lib/localStore";
import { useMediaQuery } from "@mantine/hooks";
import { type ReactNode, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { usePhone } from "../lib/phone";
import { ListToolbar, type ListToolbarProps } from "./ListToolbar";
import { PageTabPanel } from "./PageTabs";
import { SwipeRow } from "./PhoneList";
import { Ruled, RuledRow } from "./Ruled";
import { StatusPill } from "./StatusPill";
import { computeTotals, PhoneTotalsSummary, TableTotalsFoot, type TotalSpec } from "./TableTotals";

export type Column<T> = {
  key: string;
  label: string;
  /** A status column can return its status code to render a pill in card tables. */
  render: (row: T) => ReactNode;
  /** Fixed pixel width; the one column without a width takes the spare room. */
  width?: number;
  /** Reserve this much room for the flexible column before scrolling the table. */
  minWidth?: number;
  align?: "right";
  mono?: boolean;
  strong?: boolean;
  /** Holds the row's name and its link; exactly one per table. */
  primary?: boolean;
  /** Buttons inside the row: a click here does not open the row. */
  action?: boolean;
  /** Header text is only for screen readers. */
  srOnly?: boolean;
};

/** Tick boxes beside rows (wide screens). Selected rows can be exported and given extra actions. */
export type Selectable<T> = {
  /** One CSV line per selected row: header name -> value. */
  csv?: (row: T) => Record<string, string | number | null | undefined>;
  filename: string;
  /** Extra buttons in the selection bar; `clear` empties the selection. */
  actions?: (selected: T[], clear: () => void) => ReactNode;
};

function downloadCsv(filename: string, rows: Record<string, string | number | null | undefined>[]) {
  if (rows.length === 0) return;
  const headers = Object.keys(rows[0]!);
  const cell = (v: string | number | null | undefined) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const text = [headers.map(cell).join(","), ...rows.map((r) => headers.map((h) => cell(r[h])).join(","))].join("\r\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

type Props<T> = {
  rows: T[];
  variant?: "card" | "ruled";
  rowKey: (row: T) => string | number;
  columns: Column<T>[];
  label: string;
  /** Opens a page. */
  to?: (row: T) => string;
  /** Opens something in place (a dialog). */
  onOpen?: (row: T) => void;
  empty: ReactNode;
  /** The two-line version for phones. */
  phone: (row: T, grouped: boolean) => { title: ReactNode; meta?: ReactNode; aside?: ReactNode };
  /** Group compact rows by their vendor or customer on phones. */
  phoneGroup?: (row: T) => { key: string | number; label: string };
  phoneInset?: boolean;
  phoneActions?: (row: T) => ReactNode;
  selectable?: Selectable<T>;
  /** Names this table so each person can choose which columns show (kept in this browser). */
  id?: string;
  /** Called when a row is hovered or focused, to warm the page it opens. */
  prefetch?: (row: T) => void;
  /** Buttons shown just left of Columns. */
  toolbar?: ReactNode;
  listToolbar?: ListToolbarProps;
  /** When part of PageTabs, start the panel after the toolbar. */
  tabPanel?: string;
  /** Buttons in the selection bar, immediately left of Export CSV. */
  selectionActions?: (selected: T[]) => ReactNode;
  /** Optional summary totals rendered in a footer over selected rows (when any) or all shown rows. */
  totals?: TotalSpec<T>[];
};

const DOCUMENT_LABEL = /^(bill|order|invoice|receipt|shipment|document|transfer|return|credit|adjustment)$/i;

/** Document numbers stay on one line. A fixed 104px bill column was clipping BILL-00008. */
function isDocumentColumn(column: { key: string; label: string; primary?: boolean }) {
  return column.key === "number" || (Boolean(column.primary) && DOCUMENT_LABEL.test(column.label.trim()));
}

/** One list pattern for every document and item list: a one-line-per-row table on wide screens, ruled rows on phones. */
export function DataTable<T>({ rows, variant = "card", rowKey, columns: allColumns, label, to, onOpen, empty, phone, phoneGroup, phoneInset, phoneActions, selectable, id, prefetch, toolbar, listToolbar, tabPanel, selectionActions, totals }: Props<T>) {
  const isPhone = usePhone();
  const wide = useMediaQuery("(min-width: 900px)") ?? true;
  const navigate = useNavigate();
  const [hidden, setHidden] = useLocalStore<string[]>(`pi.cols.${id ?? "_"}`, []);
  const optional = allColumns.filter((c) => !c.primary && !c.action);
  const columns = id ? allColumns.filter((c) => c.primary || c.action || !hidden.includes(c.key)) : allColumns;
  const [picked, setPicked] = useState<Set<string | number>>(new Set());
  // Only rows still in the list stay selected (a filter or refresh can drop some).
  const selected = useMemo(() => rows.filter((r) => picked.has(rowKey(r))), [rows, picked, rowKey]);
  const toggle = (key: string | number) => setPicked((cur) => { const next = new Set(cur); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const allOn = selected.length === rows.length && rows.length > 0;
  const clear = () => setPicked(new Set());
  const selectedCount = selectable ? selected.length : 0;
  const totalResults = useMemo(
    () => (totals && totals.length > 0 ? computeTotals(selectedCount > 0 ? selected : rows, totals) : []),
    [totals, selectedCount, selected, rows],
  );
  const primary = columns.find((c) => c.primary);
  const rowName = (row: T) => { const v = primary?.render(row); return typeof v === "string" || typeof v === "number" ? String(v) : String(rowKey(row)); };
  const columnMenu = wide && id && optional.length > 1 ? (
    <Menu position="bottom-end" closeOnItemClick={false} width={220}>
      <Menu.Target>
        <Button variant="subtle" size={listToolbar ? undefined : "compact-md"} leftSection={<IconColumns3 size={16} aria-hidden="true" />}>Columns{hidden.length ? ` (${optional.length - hidden.length} of ${optional.length})` : ""}</Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>Show columns</Menu.Label>
        {optional.map((c) => (
          <Menu.Item key={c.key} component="div" p="xs">
            <Checkbox label={c.label} checked={!hidden.includes(c.key)} onChange={() => setHidden(hidden.includes(c.key) ? hidden.filter((k) => k !== c.key) : [...hidden, c.key])} />
          </Menu.Item>
        ))}
        {hidden.length ? <Menu.Item onClick={() => setHidden([])}>Show all</Menu.Item> : null}
      </Menu.Dropdown>
    </Menu>
  ) : null;
  const render = (body: ReactNode) => (
    <>
      {listToolbar ? <ListToolbar {...listToolbar} columns={columnMenu} /> : wide && rows.length > 0 && (toolbar || columnMenu) ? (
        <Group justify="flex-end" mb="xs" className="no-print" gap="xs">
          {toolbar}
          {columnMenu}
        </Group>
      ) : null}
      {tabPanel ? <PageTabPanel value={tabPanel} className="tab-fade">{body}</PageTabPanel> : body}
    </>
  );
  if (rows.length === 0) return render(<Ruled label={label} empty={empty} />);

  if (!wide) {
    const grouped = isPhone && phoneGroup != null;
    const phoneTotals = totalResults.length > 0 ? (
      <PhoneTotalsSummary results={totalResults} shownCount={rows.length} selectedCount={selectedCount} />
    ) : null;
    const renderRow = (row: T) => {
      const { title, meta, aside } = phone(row, grouped);
      const actions = isPhone && phoneActions?.(row);
      const content = (
        <RuledRow key={rowKey(row)} to={to?.(row)} meta={meta} aside={aside}
          title={onOpen && !to ? <button type="button" className="row-open" onClick={() => onOpen(row)}>{title}</button> : title} />
      );
      return actions ? <SwipeRow key={rowKey(row)} actions={actions} label={typeof title === "string" ? title : rowName(row)}>{content}</SwipeRow> : content;
    };
    if (grouped) {
      const groups = new Map<string | number, { label: string; rows: T[] }>();
      for (const row of rows) {
        const { key, label: groupLabel } = phoneGroup(row);
        const group = groups.get(key);
        if (group) group.rows.push(row);
        else groups.set(key, { label: groupLabel, rows: [row] });
      }
      return render(
        <>
          <div className="phone-inset-groups" role="group" aria-label={label}>
            {[...groups].map(([key, group]) => (
              <section key={key} className="phone-inset">
                <Title order={2} className="phone-group-title">{group.label}</Title>
                <Ruled label={group.label}>{group.rows.map(renderRow)}</Ruled>
              </section>
            ))}
          </div>
          {phoneTotals}
        </>
      );
    }
    const list = <Ruled label={label}>{rows.map(renderRow)}</Ruled>;
    if (isPhone && phoneInset) return render(<div className="phone-inset">{list}{phoneTotals}</div>);
    return render(phoneTotals ? <>{list}{phoneTotals}</> : list);
  }

  const basis = (column: Column<T>) => (isDocumentColumn(column) ? Math.max(column.width ?? 0, column.minWidth ?? 0, 148) : (column.width ?? column.minWidth ?? 0));
  const minWidth = columns.some((column) => column.minWidth || isDocumentColumn(column))
    ? columns.reduce((sum, column) => sum + basis(column), selectable ? 44 : 0)
    : undefined;
  const open = (row: T) => (to ? navigate(to(row)) : onOpen?.(row));
  const clickable = Boolean(to || onOpen);
  return render(
    <>
    {selectable && selected.length > 0 ? (
      <Group className="select-bar" role="toolbar" aria-label="Selected rows" justify="space-between" wrap="wrap" gap="xs">
        <Text fw={600} role="status">{selected.length} selected</Text>
        <Group gap="xs">
          {selectionActions?.(selected)}
          {selectable.csv ? (
            <Button size="compact-md" variant="default" onClick={() => downloadCsv(selectable.filename, selected.map(selectable.csv!))}>Export CSV</Button>
          ) : null}
          {selectable.actions?.(selected, clear)}
          <Button size="compact-md" variant="subtle" onClick={clear}>Clear</Button>
        </Group>
      </Group>
    ) : null}
    <div className="data-table-scroll" data-variant={variant}>
    <table className="data-table" style={{ minWidth }}>
      <caption className="visually-hidden">{label}</caption>
      <colgroup>
        {selectable ? <col style={{ width: 44 }} /> : null}
        {columns.map((c) => <col key={c.key} className={isDocumentColumn(c) ? "doc" : undefined} style={isDocumentColumn(c) || !c.width ? undefined : { width: c.width }} />)}
      </colgroup>
      <thead>
        <tr>
          {selectable ? (
            <th scope="col" className="sel">
              <Checkbox size="md" aria-label={`Select all ${label.toLowerCase()}`} checked={allOn} indeterminate={selected.length > 0 && !allOn} onChange={() => setPicked(allOn ? new Set() : new Set(rows.map(rowKey)))} />
            </th>
          ) : null}
          {columns.map((c) => (
            <th key={c.key} scope="col" className={[c.align === "right" ? "num" : "", isDocumentColumn(c) ? "doc" : ""].filter(Boolean).join(" ") || undefined}>
              {c.srOnly ? <span className="visually-hidden">{c.label}</span> : c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={rowKey(row)} className={clickable ? "data-row" : undefined} data-selected={picked.has(rowKey(row)) ? "true" : undefined} onMouseEnter={prefetch ? () => prefetch(row) : undefined} onFocus={prefetch ? () => prefetch(row) : undefined} onClick={clickable ? () => open(row) : undefined}>
            {selectable ? (
              <td className="sel" onClick={(e) => e.stopPropagation()}>
                <Checkbox size="md" aria-label={`Select ${rowName(row)}`} checked={picked.has(rowKey(row))} onChange={() => toggle(rowKey(row))} />
              </td>
            ) : null}
            {columns.map((c) => {
              const cls = [c.align === "right" ? "num" : "", c.mono ? "mono" : "", c.strong ? "strong" : "", c.primary ? "name" : "", c.action ? "act" : "", isDocumentColumn(c) ? "doc" : ""].filter(Boolean).join(" ");
              const rendered = c.render(row);
              const content = variant === "card" && c.key === "status" && typeof rendered === "string" ? <StatusPill status={rendered} /> : rendered;
              const title = typeof content === "string" || typeof content === "number" ? String(content) : undefined;
              return (
                <td key={c.key} className={cls || undefined} data-status-column={c.key === "status" || undefined} title={title} onClick={c.action ? (e) => e.stopPropagation() : undefined}>
                  {c.primary && clickable ? (
                    to ? (
                      <Link className="row-link" to={to(row)} onClick={(e) => e.stopPropagation()}>{content}</Link>
                    ) : (
                      <button type="button" className="row-link" onClick={(e) => { e.stopPropagation(); onOpen?.(row); }}>{content}</button>
                    )
                  ) : content}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
      {totalResults.length > 0 ? (
        <TableTotalsFoot
          columns={columns}
          results={totalResults}
          shownCount={rows.length}
          selectedCount={selectedCount}
          selectable={Boolean(selectable)}
        />
      ) : null}
    </table>
    </div>
    </>
  );
}
