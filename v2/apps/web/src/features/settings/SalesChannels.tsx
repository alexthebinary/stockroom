import { Button, Checkbox, Group, Select, Stack, Table, Text, TextInput } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AlertBanner, Card } from "../../components/Card";
import { DataTable, type Column } from "../../components/DataTable";
import { useBlurErrors } from "../../components/form";
import { StatusPill } from "../../components/StatusPill";
import { Loading, Money, plural, Problem, toastErr, toastOk } from "../../components/ui";
import { get, post, put } from "../../lib/api";
import type { SalesChannel, SalesChannelEvent, SalesChannelLocation, Warehouse } from "../../lib/types";

export type ProductCandidate = { id: number; sku: string; name: string; priceCents: number };

const channelKey = ["sales-channels"];
const locationsKey = (id: string) => [...channelKey, id, "locations"];
const candidatesKey = (id: string) => [...channelKey, id, "product-candidates"];
const channelPath = (id: string) => `/channels/${encodeURIComponent(id)}`;
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

const topics: Record<string, string> = {
  "orders/paid": "Order paid", "orders/cancelled": "Order cancelled",
  "refunds/create": "Refund received", "stock.push": "Stock update", "order.fulfill": "Shipment update",
  "product.update": "Product update", "product.create": "New product",
};
const statuses = {
  RECEIVED: { tone: "OPEN", label: "Waiting" },
  DONE: { tone: "POSTED", label: "Done" },
  PARKED: { tone: "DRAFT", label: "Needs review" },
  FAILED: { tone: "FAILED", label: "Failed" },
};

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function SalesChannels() {
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const queryClient = useQueryClient();
  const channels = useQuery({ queryKey: channelKey, queryFn: () => get<SalesChannel[]>("/channels") });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => get<Warehouse[]>("/warehouses") });
  const options = (warehouses.data ?? []).map(({ id, name }) => ({ value: String(id), label: name }));
  const rows = channels.data ?? [];
  const active = rows.find(({ id }) => id === selected) ?? rows[0];
  const editing = adding ? undefined : active;

  function saved(channel: SalesChannel) {
    queryClient.setQueryData<SalesChannel[]>(channelKey, (current = []) =>
      [...current.filter(({ id }) => id !== channel.id), channel].sort((a, b) => a.shopDomain.localeCompare(b.shopDomain)));
    if (editing) void queryClient.invalidateQueries({ queryKey: locationsKey(channel.id) });
    setSelected(channel.id);
    setAdding(false);
  }

  return (
    <Stack gap="md">
      <Card title="Shopify">
        {channels.error ? <Problem error={channels.error} retry={channels.refetch} /> : channels.isLoading ? <Loading /> : (
          <Stack gap="md">
            {rows.length > 0 && (
              <Group align="flex-end">
                <Select label="Shop" data={rows.map(({ id, shopDomain }) => ({ value: id, label: shopDomain }))}
                  value={adding ? null : active?.id} allowDeselect={false} onChange={(value) => { setSelected(value); setAdding(false); }} />
                <Button variant="default" onClick={() => setAdding(!adding)}>{adding ? "Cancel" : "Connect another shop"}</Button>
              </Group>
            )}
            {warehouses.error && <Problem error={warehouses.error} retry={warehouses.refetch} />}
            <ConnectionForm key={editing?.id ?? "new"} channel={editing} warehouses={options} onSaved={saved} />
          </Stack>
        )}
      </Card>
      {editing && <ChannelDetails key={editing.id} channel={editing} warehouses={options} />}
    </Stack>
  );
}

type WarehouseOption = { value: string; label: string };

function ConnectionForm({ channel, warehouses, onSaved }: {
  channel?: SalesChannel; warehouses: WarehouseOption[]; onSaved: (channel: SalesChannel) => void;
}) {
  const [shopDomain, setShopDomain] = useState(channel?.shopDomain ?? "");
  const [clientId, setClientId] = useState(channel?.clientId ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [warehouse, setWarehouse] = useState<string | null>(channel?.defaultWarehouseId == null ? null : String(channel.defaultWarehouseId));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const errors = useBlurErrors();
  const domainError = !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(shopDomain.trim())
    ? "Enter your shop’s myshopify.com address." : null;
  const idError = !clientId.trim() ? "Enter the Shopify app’s client ID." : null;
  const secretError = !clientSecret.trim() && (!channel || clientId.trim() !== channel.clientId)
    ? "Enter the Shopify app’s client secret." : null;

  async function save() {
    if (busy || !errors.submit(!domainError && !idError && !secretError)) return;
    setBusy(true);
    setFailure("");
    try {
      const fields = { clientId: clientId.trim(), clientSecret: clientSecret.trim() || undefined,
        defaultWarehouseId: warehouse === null ? null : Number(warehouse) };
      const saved = channel
        ? await put<SalesChannel>(channelPath(channel.id), fields)
        : await post<SalesChannel>("/channels", { ...fields, shopDomain: shopDomain.trim() });
      setClientSecret("");
      errors.reset();
      onSaved(saved);
      toastOk(channel ? "Shopify settings saved" : "Shopify connection saved");
    } catch (error) {
      setFailure(message(error));
      toastErr(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form aria-label={channel ? "Shopify settings" : "Connect Shopify"} noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Stack gap="sm">
        {failure && <AlertBanner tone="error" action={null}><strong>Shopify settings could not be saved.</strong> {failure}</AlertBanner>}
        <Group align="flex-start" gap="sm" wrap="wrap">
          <TextInput label="Shop domain" placeholder="your-shop.myshopify.com" withAsterisk readOnly={Boolean(channel)}
            style={{ flex: "1 1 220px" }} value={shopDomain} onChange={(e) => setShopDomain(e.currentTarget.value)}
            onBlur={errors.blur("domain")} error={errors.show("domain", domainError)} />
          <TextInput label="Client ID" withAsterisk value={clientId} maxLength={200} style={{ flex: "1 1 170px" }}
            onChange={(e) => setClientId(e.currentTarget.value)} onBlur={errors.blur("id")} error={errors.show("id", idError)} />
          <TextInput label="Client secret" type="password" autoComplete="new-password" withAsterisk={!channel}
            placeholder={channel ? "Leave blank to keep the saved secret" : undefined}
            value={clientSecret} maxLength={500} style={{ flex: "1 1 200px" }}
            onChange={(e) => setClientSecret(e.currentTarget.value)} onBlur={errors.blur("secret")} error={errors.show("secret", secretError)} />
        </Group>
        <Group align="flex-end">
          <Select label="Default warehouse" placeholder="Choose a warehouse" clearable data={warehouses} value={warehouse}
            onChange={setWarehouse} description="Used when an order has no Shopify location." />
          <Button type="submit" loading={busy}>{channel ? "Save settings" : "Connect Shopify"}</Button>
        </Group>
      </Stack>
    </form>
  );
}

function ChannelDetails({ channel, warehouses }: { channel: SalesChannel; warehouses: WarehouseOption[] }) {
  const path = channelPath(channel.id);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState("");
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [queuedNotice, setQueuedNotice] = useState("");
  const locationQueryKey = locationsKey(channel.id);
  const candidateQueryKey = candidatesKey(channel.id);
  const locations = useQuery({ queryKey: locationQueryKey, queryFn: () => get<SalesChannelLocation[]>(`${path}/locations`), retry: false });
  const candidates = useQuery({ queryKey: candidateQueryKey, queryFn: () => get<ProductCandidate[]>(`${path}/products/candidates`), retry: false });
  const events = useQuery({ queryKey: [...channelKey, channel.id, "events"], queryFn: () => get<SalesChannelEvent[]>(`${path}/events`), refetchInterval: 5000 });

  async function run(action: string, work: () => Promise<string>) {
    if (busy) return;
    setBusy(action);
    setFailure("");
    try {
      toastOk(await work());
    } catch (error) {
      setFailure(message(error));
      toastErr(error);
    } finally {
      setBusy(null);
    }
  }

  function warehouseSelect(location: SalesChannelLocation) {
    return <Select aria-label={`Warehouse for ${location.name}`} placeholder="Choose a warehouse" clearable data={warehouses}
      value={location.warehouseId == null ? null : String(location.warehouseId)} disabled={busy !== null}
      onChange={(value) => { void run(location.id, async () => {
        const saved = await put<{ warehouseId: number | null }>(`${path}/location-map`, {
          locationId: location.id, warehouseId: value === null ? null : Number(value),
        });
        queryClient.setQueryData<SalesChannelLocation[]>(locationQueryKey,
          (current) => current?.map((row) => row.id === location.id ? { ...row, warehouseId: saved.warehouseId } : row));
        return saved.warehouseId === null ? "Location mapping cleared" : "Location mapping saved";
      }); }} />;
  }

  function eventStatus(event: SalesChannelEvent) {
    const status = statuses[event.status];
    return <StatusPill status={status.tone} label={status.label} />;
  }

  function retry(event: SalesChannelEvent) {
    if (event.status !== "FAILED" && event.status !== "PARKED") return null;
    return <Button size="xs" variant="default" loading={busy === event.id} disabled={busy !== null && busy !== event.id} onClick={() => {
      void run(event.id, async () => {
        await post(`${path}/events/${encodeURIComponent(event.id)}/retry`);
        await events.refetch();
        return "Event queued to retry";
      });
    }}>Retry</Button>;
  }

  const eventColumns: Column<SalesChannelEvent>[] = [
    { key: "time", label: "Time", render: (event) => dates.format(new Date(event.updatedAt)) },
    { key: "topic", label: "Topic", primary: true, render: (event) => topics[event.topic] ?? event.topic },
    { key: "status", label: "Status", render: eventStatus },
    { key: "reason", label: "Reason", render: (event) => event.error || "—" },
    { key: "retry", label: "Actions", srOnly: true, action: true, render: retry },
  ];

  const candidateRows = candidates.data ?? [];
  const selectedIds = candidateRows.filter((row) => picked.has(row.id)).map((row) => row.id);
  const allPicked = candidateRows.length > 0 && selectedIds.length === candidateRows.length;

  return (
    <>
      <Card title="Shop actions">
        <Stack gap="sm">
          <Group gap="sm">
            <Button variant="default" loading={busy === "test"} disabled={busy !== null && busy !== "test"} onClick={() => { void run("test", async () => {
              const result = await post<{ shop: { name: string } }>(`${path}/test`);
              return `Connected to ${result.shop.name}`;
            }); }}>Test connection</Button>
            <Button variant="default" loading={busy === "subscribe"} disabled={busy !== null && busy !== "subscribe"} onClick={() => { void run("subscribe", async () => {
              await post(`${path}/subscribe`);
              return "Shopify webhooks subscribed";
            }); }}>Subscribe webhooks</Button>
            <Button variant="default" loading={busy === "stock"} disabled={!channel.enabled || (busy !== null && busy !== "stock")} onClick={() => { void run("stock", async () => {
              const { queued } = await post<{ queued: number }>(`${path}/push-stock`);
              await Promise.all([events.refetch(), candidates.refetch()]);
              return queued ? "Stock updates queued" : "No linked stock at mapped locations";
            }); }}>Push all stock</Button>
          </Group>
          {failure && <AlertBanner tone="error" action={null}>{failure}</AlertBanner>}
        </Stack>
      </Card>
      <Card
        title="Create products in Shopify"
        subtitle="New products start as Draft, so they are not for sale until you publish them in Shopify. Add photos and descriptions in Shopify."
      >
        <Stack gap="sm">
          {queuedNotice && <AlertBanner tone="ok" action={null}>{queuedNotice}</AlertBanner>}
          {candidates.error ? <Problem error={candidates.error} retry={candidates.refetch} /> : candidates.isLoading ? <Loading /> : candidateRows.length === 0 ? (
            <Text size="sm" c="dimmed">All active, priced items with a SKU are already in Shopify.</Text>
          ) : (
            <>
              <Table.ScrollContainer minWidth={420}>
                <Table aria-label="Items ready to create in Shopify">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th w={44}>
                        <Checkbox
                          size="md"
                          aria-label="Select all items"
                          checked={allPicked}
                          indeterminate={selectedIds.length > 0 && !allPicked}
                          onChange={() => setPicked(allPicked ? new Set() : new Set(candidateRows.map((row) => row.id)))}
                        />
                      </Table.Th>
                      <Table.Th scope="col">SKU</Table.Th>
                      <Table.Th scope="col">Name</Table.Th>
                      <Table.Th scope="col" ta="right">Price</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {candidateRows.map((row) => (
                      <Table.Tr key={row.id}>
                        <Table.Td>
                          <Checkbox
                            size="md"
                            aria-label={`Select ${row.sku}`}
                            checked={picked.has(row.id)}
                            onChange={() => setPicked((cur) => {
                              const next = new Set(cur);
                              if (next.has(row.id)) next.delete(row.id);
                              else next.add(row.id);
                              return next;
                            })}
                          />
                        </Table.Td>
                        <Table.Td style={{ fontFamily: "var(--font-mono)" }}>{row.sku}</Table.Td>
                        <Table.Td>{row.name}</Table.Td>
                        <Table.Td ta="right"><Money cents={row.priceCents} /></Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
              <Group justify="space-between" align="center" wrap="wrap" gap="sm">
                <Text size="sm" c="dimmed">
                  {selectedIds.length ? `${selectedIds.length} selected` : "Tick items to create as Draft products in Shopify."}
                </Text>
                <Button
                  loading={busy === "create-products"}
                  disabled={selectedIds.length === 0 || !channel.enabled || (busy !== null && busy !== "create-products")}
                  onClick={() => {
                    void run("create-products", async () => {
                      const { queued } = await post<{ queued: number }>(`${path}/products`, { itemIds: selectedIds });
                      setPicked(new Set());
                      const notice = queued
                        ? `Queued ${plural(queued, "draft product")} for Shopify. Results appear under Recent Shopify events.`
                        : "Selected items are already linked or queued.";
                      setQueuedNotice(notice);
                      await Promise.all([events.refetch(), candidates.refetch()]);
                      return notice;
                    });
                  }}
                >
                  Create draft products
                </Button>
              </Group>
            </>
          )}
        </Stack>
      </Card>
      <Card title="Location map" subtitle="Choose which warehouse supplies each Shopify location.">
        {locations.error ? <Problem error={locations.error} retry={locations.refetch} /> : locations.isLoading ? <Loading /> : (
          <DataTable label="Shopify locations" rows={locations.data ?? []} rowKey={(row) => row.id}
            empty="Shopify returned no locations."
            columns={[
              { key: "location", label: "Shopify location", primary: true, render: (row) => row.name },
              { key: "warehouse", label: "Warehouse", render: warehouseSelect },
            ]}
            phone={(row) => ({ title: row.name, meta: warehouseSelect(row) })} />
        )}
      </Card>
      <Card title="Recent Shopify events">
        {events.error ? <Problem error={events.error} retry={events.refetch} /> : events.isLoading ? <Loading /> : (
          <DataTable label="Shopify events" rows={events.data ?? []} rowKey={(row) => row.id}
            empty="No events yet." columns={eventColumns}
            phone={(row) => ({
              title: topics[row.topic] ?? row.topic,
              meta: <Stack gap={4}><Text size="sm">{dates.format(new Date(row.updatedAt))}</Text>{eventStatus(row)}{row.error && <Text size="sm">{row.error}</Text>}</Stack>,
              aside: retry(row),
            })} />
        )}
      </Card>
    </>
  );
}
