import { ActionIcon, Button, Collapse, Menu, Text, TextInput } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { IconAdjustmentsHorizontal, IconBookmark, IconSearch, IconX } from "@tabler/icons-react";
import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { SavedViews } from "./SavedViews";
import { plural } from "./ui";

export type ListToolbarProps = {
  label: string;
  viewSwitch?: ReactNode;
  search: { label: string; placeholder: string; value: string; onChange: (value: string) => void };
  filters?: ReactNode;
  filterCount?: number;
  savedViews?: ComponentProps<typeof SavedViews>;
  /** More Views-menu entries under the saved views, such as import and export. */
  viewsExtra?: ReactNode;
  count?: { shown: number; total?: number; noun: string; plural?: string };
  clear?: () => void;
};

export function ListToolbar({ label, viewSwitch, search, filters, filterCount = 0, savedViews, viewsExtra, count, clear, columns }: ListToolbarProps & { columns?: ReactNode }) {
  const filterId = useId();
  const stacked = useMediaQuery("(max-width: 1099px)");
  const [filtersOpen, setFiltersOpen] = useState<boolean>();
  const expanded = filtersOpen ?? filterCount > 0;
  const searchInput = (
    <TextInput
      className="list-toolbar-search"
      aria-label={search.label}
      placeholder={search.placeholder}
      value={search.value}
      onChange={(event) => search.onChange(event.currentTarget.value)}
      leftSection={<IconSearch size={16} aria-hidden="true" />}
      rightSection={clear ? (
        <ActionIcon size={32} variant="subtle" aria-label="Clear filters" title="Clear filters" onClick={clear}>
          <IconX size={16} aria-hidden="true" />
        </ActionIcon>
      ) : undefined}
    />
  );
  return (
    <div className="list-toolbar no-print">
      <div className="list-toolbar-row" role="group" aria-label={label}>
        {stacked ? searchInput : null}
        {viewSwitch ? <div className="list-toolbar-switch">{viewSwitch}</div> : null}
        {stacked ? null : searchInput}
        {filters || savedViews ? (
          <div className="list-toolbar-actions">
            {filters ? (
              <Button variant="default" leftSection={<IconAdjustmentsHorizontal size={16} aria-hidden="true" />}
                onClick={() => setFiltersOpen(!expanded)} aria-expanded={expanded} aria-controls={filterId}>
                Filters{filterCount ? ` (${filterCount})` : ""}
              </Button>
            ) : null}
            {savedViews ? (
              <Menu position="bottom-end" width="min(320px, calc(100vw - 32px))" closeOnItemClick={false}>
                <Menu.Target>
                  <Button variant="default" leftSection={<IconBookmark size={16} aria-hidden="true" />}>Views</Button>
                </Menu.Target>
                <Menu.Dropdown>
                  <SavedViews {...savedViews} />
                  {viewsExtra ? <><Menu.Divider />{viewsExtra}</> : null}
                </Menu.Dropdown>
              </Menu>
            ) : null}
          </div>
        ) : null}
        {count ? (
          <Text className="list-toolbar-count" size="sm" c="dimmed" role="status"
            aria-label={count.total === undefined ? undefined : `${count.shown} of ${plural(count.total, count.noun, count.plural)}`}>
            {count.total === undefined ? `${plural(count.shown, count.noun, count.plural)} shown` : `${count.shown} of ${count.total}`}
          </Text>
        ) : null}
        {columns ? <div className="list-toolbar-columns">{columns}</div> : null}
      </div>
      {filters ? (
        <Collapse expanded={expanded} id={filterId}>
          <div className="list-toolbar-filters">{filters}</div>
        </Collapse>
      ) : null}
    </div>
  );
}

export function matchesListSearch(query: string, ...fields: (string | null | undefined)[]) {
  const needle = query.trim().toLocaleLowerCase();
  return fields.some((field) => field?.toLocaleLowerCase().includes(needle));
}
