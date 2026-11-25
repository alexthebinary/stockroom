import { Badge, Card, Group, Select, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { EVENTS, ROLES, type EventType, type Role, type Side } from "@pi/domain";
import { formatAccount, LOCKED_INVENTORY_NOTE, useAccountAssignments } from "./accountAssignments";

const groups = ["Purchasing", "Sales", "Inventory", "Other"] as const;
const groupByEvent: Partial<Record<EventType, (typeof groups)[number]>> = {
  OPENING_STOCK: "Purchasing",
  BILL_POSTED: "Purchasing",
  RECEIPT_LANDED: "Purchasing",
  FREIGHT_IN_POSTED: "Purchasing",
  FREIGHT_OUT_POSTED: "Purchasing",
  VENDOR_PRICE_ALLOWANCE: "Purchasing",
  PURCHASE_RETURN: "Purchasing",
  BILL_PAYMENT: "Purchasing",
  VENDOR_REFUND: "Purchasing",
  SALES_SHIPPED: "Sales",
  BUNDLE_SHIPPED: "Sales",
  INVOICE_POSTED: "Sales",
  INVOICE_COSTED: "Sales",
  INVOICE_UNCOSTED: "Sales",
  CUSTOMER_PAYMENT: "Sales",
  INVENTORY_ADJUSTMENT_GAIN: "Inventory",
  INVENTORY_ADJUSTMENT_LOSS: "Inventory",
  INVENTORY_RECLASSIFICATION: "Inventory",
};

const events = (Object.keys(EVENTS) as EventType[]).map((type) => ({ type, ...EVENTS[type] }));
const sections = groups.map((group) => ({
  group,
  events: events.filter(({ type }) => (groupByEvent[type] ?? "Other") === group),
})).filter((section) => section.events.length > 0);

const sideOrder: Record<Side, number> = { DEBIT: 0, CREDIT: 1 };

export function TransactionMap() {
  const { accounts, rules, usable, repoint, saving } = useAccountAssignments();
  const byRole = new Map(rules.data?.map((rule) => [rule.role, rule]));

  return (
    <Stack gap="lg">
      <Stack gap="xs">
        <Text>Which accounts each transaction posts to. Changes apply to new entries only; posted entries keep their accounts. An account role is shared by every transaction that uses it.</Text>
        <Text size="sm" c="dimmed">{LOCKED_INVENTORY_NOTE}</Text>
        {rules.isError || accounts.isError ? (
          <Text size="sm" c="dimmed" role="alert">Account assignments could not be loaded.</Text>
        ) : null}
      </Stack>
      {sections.map((section) => (
        <Stack key={section.group} gap="sm" component="section" aria-label={section.group}>
          <Title order={2} size="h3">{section.group}</Title>
          {section.events.map((event) => {
            const rows = (Object.entries(event.sides) as [Role, Side][])
              .sort(([, a], [, b]) => sideOrder[a] - sideOrder[b]);
            const titleId = `txmap-${event.type}`;

            return (
              <Card key={event.type} component="article" aria-labelledby={titleId} withBorder padding="sm">
                <Stack gap="xs">
                  <Title id={titleId} order={3} size="md">{event.label}</Title>
                  {rows.map(([role, side]) => {
                    const { label, locked } = ROLES[role];
                    const account = byRole.get(role)?.account;
                    const otherEvents = locked ? [] : events
                      .filter((other) => other.type !== event.type && Object.hasOwn(other.sides, role))
                      .map((other) => other.label);
                    const otherEventsId = otherEvents.length ? `${titleId}-${role}-uses` : undefined;

                    return (
                      <SimpleGrid key={role} cols={{ base: 1, xs: 2 }} spacing="sm" verticalSpacing="xs">
                        <Group gap="xs" wrap="nowrap" py={{ base: 0, xs: "xs" }} style={{ alignSelf: "start" }}>
                          <Badge color="gray" variant="outline" size="sm" style={{ flexShrink: 0 }}>{side === "DEBIT" ? "Dr" : "Cr"}</Badge>
                          <Text size="sm">{label}</Text>
                        </Group>
                        {account ? locked ? (
                          <Badge color="gray" mt={{ base: 0, xs: "xs" }}>{formatAccount(account)} · locked</Badge>
                        ) : (
                          <Stack gap="var(--space-1)" miw={0}>
                            <Select
                              aria-label={label}
                              aria-describedby={otherEventsId}
                              placeholder={accounts.isLoading ? "Loading…" : formatAccount(account)}
                              disabled={!accounts.data || saving}
                              data={usable}
                              value={String(account.id)}
                              onChange={(value) => repoint(role, value)}
                              allowDeselect={false}
                            />
                            {otherEventsId ? (
                              <Text id={otherEventsId} size="xs" c="dimmed">Also used by: {otherEvents.join(", ")}</Text>
                            ) : null}
                          </Stack>
                        ) : (
                          <Text size="sm" c="dimmed">{rules.isLoading ? "Loading…" : "Assignment unavailable"}</Text>
                        )}
                      </SimpleGrid>
                    );
                  })}
                </Stack>
              </Card>
            );
          })}
        </Stack>
      ))}
    </Stack>
  );
}
