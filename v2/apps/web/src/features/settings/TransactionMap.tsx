import { isInventoryRole } from "@pi/domain";
import { Button, Group, Modal, Select, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { AlertBanner, Card } from "../../components/Card";
import { Ruled, RuledRow } from "../../components/Ruled";
import { StatusPill } from "../../components/StatusPill";
import { Loading } from "../../components/ui";
import { get, post, put } from "../../lib/api";
import { usePhone } from "../../lib/phone";
import { formatAccount, postingAccountOptions, type PostingAccount as Account } from "./accountAssignments";

type DocumentClass = "POSTING" | "NON_POSTING";
type Side = "DEBIT" | "CREDIT";
type LineInput = { side: Side; role: string; label: string; accountId: number | null };
type MapLine = LineInput & { id: number; account: Account | null; defaultAccount: Account | null };
type MapDocument = { id: number; name: string; class: DocumentClass; builtIn: boolean; lines: MapLine[] };
type TransactionMapData = { accounts: Account[]; documents: MapDocument[] };

const mapKey = ["transaction-map"];
const classes = [
  { value: "POSTING", label: "Posting" },
  { value: "NON_POSTING", label: "Non-posting" },
];
const sides = [{ value: "DEBIT", label: "Debit" }, { value: "CREDIT", label: "Credit" }] as const;
const defaultOption = "default";

function classLabel(documentClass: DocumentClass) {
  return classes.find(({ value }) => value === documentClass)?.label ?? documentClass;
}

function summarizeLines(lines: MapLine[], side: Side) {
  const column = lines.filter((line) => line.side === side);
  if (!column.length) return "—";
  return column.map((line) => (line.account ? formatAccount(line.account) : "Choose an account")).join(", ");
}

function AccountLines({ lines, side }: { lines: MapLine[]; side: Side }) {
  const column = lines.filter((line) => line.side === side);
  if (!column.length) return <Text c="dimmed" size="sm">—</Text>;
  return (
    <Stack gap="xs">
      {column.map((line) => (
        <div key={line.id}>
          <Text size="sm">{line.account ? formatAccount(line.account) : "Choose an account"}</Text>
          {line.label.toLowerCase() !== line.account?.name.toLowerCase() && (
            <Text size="xs" c="dimmed">{line.label}</Text>
          )}
        </div>
      ))}
    </Stack>
  );
}

type DraftLine = LineInput & { key: number; defaultAccount?: Account | null };

function blankLine(side: Side, key: number): DraftLine {
  return { key, side, role: `line-${key}`, label: "", accountId: null };
}

function DocumentEditor({ document, accounts, close }: { document: MapDocument | null; accounts: Account[]; close: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(document?.name ?? "");
  const [documentClass, setClass] = useState<DocumentClass>(document?.class ?? "POSTING");
  const [lines, setLines] = useState<DraftLine[]>(() => document?.lines.map((line) => ({ ...line, key: line.id })) ?? [
    blankLine("DEBIT", 1), blankLine("CREDIT", 2),
  ]);
  const nextKey = useRef(Math.max(2, ...lines.map((line) => line.key)) + 1);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...(!document?.builtIn ? { name } : {}),
        class: documentClass,
        ...(documentClass === "POSTING" ? {
          lines: lines.map(({ side, role, label, accountId }) => ({
            side, role, accountId, label: label.trim() || accounts.find((account) => account.id === accountId)?.name || (side === "DEBIT" ? "Debit" : "Credit"),
          })),
        } : {}),
      };
      return document ? put(`/transaction-map/${document.id}`, body) : post("/transaction-map", body);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: mapKey });
      close();
    },
  });
  const editLine = (key: number, patch: Partial<LineInput>) => {
    setLines((current) => current.map((line) => line.key === key ? { ...line, ...patch } : line));
  };

  return (
    <Modal opened onClose={close} title={document ? `Edit ${document.name}` : "Add document"} size="lg">
      <form onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
        <Stack gap="md">
          {!document?.builtIn && <TextInput label="Document name" value={name} onChange={(event) => setName(event.currentTarget.value)} required maxLength={160} />}
          <Select
            label="Document class" data={classes} value={documentClass}
            onChange={(value) => { if (value) setClass(value as DocumentClass); }} allowDeselect={false}
          />
          {documentClass === "POSTING" && document?.builtIn && lines.some((line) => isInventoryRole(line.role)) && (
            <Text size="sm" c="dimmed">Changing an inventory account affects new entries only.</Text>
          )}
          {documentClass === "POSTING" && sides.map(({ value: side, label }) => (
            <Card key={side} title={label}>
              <Stack gap="sm">
                {lines.filter((line) => line.side === side).map((line, index) => {
                  const options = postingAccountOptions(accounts, document?.builtIn ? line.role : undefined);
                  return (
                    <Stack key={line.key} gap="xs">
                      <Select
                        label={document?.builtIn ? line.label : `${label} account ${index + 1}`}
                        data={document?.builtIn && line.defaultAccount
                          ? [{ value: defaultOption, label: `Use role default · ${formatAccount(line.defaultAccount)}` }, ...options]
                          : options}
                        value={line.accountId != null ? String(line.accountId) : document?.builtIn && line.defaultAccount ? defaultOption : null}
                        onChange={(value) => editLine(line.key, { accountId: value && value !== defaultOption ? Number(value) : null })}
                        searchable allowDeselect={!document?.builtIn}
                      />
                      {!document?.builtIn && (
                        <Group align="end" wrap="wrap" gap="sm">
                          <TextInput label={`${label} purpose ${index + 1}`} value={line.label} onChange={(event) => editLine(line.key, { label: event.currentTarget.value })} maxLength={160} style={{ flex: "1 1 200px" }} />
                          <Button variant="subtle" color="red" aria-label={`Remove ${label.toLowerCase()} line ${index + 1}`} onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}>Remove</Button>
                        </Group>
                      )}
                    </Stack>
                  );
                })}
                {!document?.builtIn && (
                  <Button variant="light" w="fit-content" onClick={() => {
                    const line = blankLine(side, nextKey.current++);
                    setLines((current) => [...current, line]);
                  }}>Add {label.toLowerCase()} line</Button>
                )}
              </Stack>
            </Card>
          ))}
          {documentClass === "NON_POSTING" && <Text size="sm" c="dimmed">No journal entry</Text>}
          {save.isError && (
            <AlertBanner tone="error" action={null}>
              <strong>Document could not be saved.</strong> {save.error.message}
            </AlertBanner>
          )}
          <Group justify="end">
            <Button variant="light" onClick={close}>Cancel</Button>
            <Button type="submit" loading={save.isPending}>Save document</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

export function TransactionMap() {
  const phone = usePhone();
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: mapKey, queryFn: () => get<TransactionMapData>("/transaction-map") });
  const [filter, setFilter] = useState<string | null>("ALL");
  const [editing, setEditing] = useState<MapDocument | null | undefined>();
  const visible = data?.documents.filter((document) => filter === "ALL" || document.class === filter) ?? [];

  const filterSelect = (
    <Select
      label="Filter by class"
      data={[{ value: "ALL", label: "All classes" }, ...classes]}
      value={filter}
      onChange={setFilter}
      allowDeselect={false}
      w={phone ? "100%" : 220}
    />
  );

  const phoneGroups = classes
    .filter((entry) => filter === "ALL" || entry.value === filter)
    .map((entry) => ({
      key: entry.value,
      label: entry.label,
      rows: visible.filter((document) => document.class === entry.value),
    }))
    .filter((group) => group.rows.length > 0);

  return (
    <Stack gap="md">
      <Card
        title="Transaction map"
        subtitle="Default accounts each document debits and credits."
        action={
          <Button style={{ flex: "none" }} onClick={() => setEditing(null)} disabled={!data}>
            Add document
          </Button>
        }
      >
        <Stack gap="md">
          <Group justify="space-between" align="flex-end" wrap="wrap">
            {filterSelect}
          </Group>
          {isLoading ? <Loading /> : null}
          {isError ? (
            <AlertBanner
              tone="error"
              action={
                <Button size="compact-md" variant="light" onClick={() => void refetch()}>
                  Try again
                </Button>
              }
            >
              The transaction map could not be loaded.
            </AlertBanner>
          ) : null}
          {data && !phone ? (
            <div className="data-table-scroll" data-variant="card">
              <Table aria-label="Transaction map" verticalSpacing="sm">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th scope="col">Document</Table.Th>
                    <Table.Th scope="col">Class</Table.Th>
                    <Table.Th scope="col">Debit</Table.Th>
                    <Table.Th scope="col">Credit</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {visible.map((document) => (
                    <Table.Tr key={document.id}>
                      <Table.Td>
                        <Stack gap={0}>
                          <Button variant="subtle" w="fit-content" px={0} onClick={() => setEditing(document)}>
                            {document.name}
                          </Button>
                          {!document.builtIn && <Text size="xs" c="dimmed">Not used by any screen yet</Text>}
                        </Stack>
                      </Table.Td>
                      <Table.Td>
                        <StatusPill
                          status={document.class === "POSTING" ? "OPEN" : "NONE"}
                          label={classLabel(document.class)}
                        />
                      </Table.Td>
                      {document.class === "NON_POSTING" ? (
                        <Table.Td colSpan={2}><Text size="sm" c="dimmed">No journal entry</Text></Table.Td>
                      ) : (
                        <>
                          <Table.Td><AccountLines lines={document.lines} side="DEBIT" /></Table.Td>
                          <Table.Td><AccountLines lines={document.lines} side="CREDIT" /></Table.Td>
                        </>
                      )}
                    </Table.Tr>
                  ))}
                  {!visible.length && <Table.Tr><Table.Td colSpan={4}>No documents in this class.</Table.Td></Table.Tr>}
                </Table.Tbody>
              </Table>
            </div>
          ) : null}
        </Stack>
      </Card>

      {data && phone ? (
        phoneGroups.length ? (
          <div className="phone-inset-groups" role="group" aria-label="Transaction map">
            {phoneGroups.map((group) => (
              <section key={group.key} className="phone-inset">
                <Title order={2} className="phone-group-title">{group.label}</Title>
                <Ruled label={group.label}>
                  {group.rows.map((document) => (
                    <RuledRow
                      key={document.id}
                      title={
                        <button type="button" className="row-open" onClick={() => setEditing(document)}>
                          {document.name}
                        </button>
                      }
                      meta={
                        document.class === "NON_POSTING"
                          ? "No journal entry"
                          : `Dr: ${summarizeLines(document.lines, "DEBIT")} · Cr: ${summarizeLines(document.lines, "CREDIT")}${!document.builtIn ? " · Not used by any screen yet" : ""}`
                      }
                      aside={
                        <StatusPill
                          status={document.class === "POSTING" ? "OPEN" : "NONE"}
                          label={classLabel(document.class)}
                        />
                      }
                    />
                  ))}
                </Ruled>
              </section>
            ))}
          </div>
        ) : (
          <Card>
            <Text size="sm" c="dimmed">No documents in this class.</Text>
          </Card>
        )
      ) : null}

      {data && editing !== undefined && <DocumentEditor document={editing} accounts={data.accounts} close={() => setEditing(undefined)} />}
    </Stack>
  );
}
