import { Alert, Badge, Button, Group, Modal, Select, Stack, Table, Text, TextInput } from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { get, post, put } from "../../lib/api";
import { formatAccount } from "./accountAssignments";

type DocumentClass = "POSTING" | "NON_POSTING";
type Side = "DEBIT" | "CREDIT";
type Account = { id: number; code: string; name: string; isHeader: boolean; isActive: boolean };
type LineInput = { side: Side; role: string; label: string; accountId: number | null };
type MapLine = LineInput & { id: number; account: Account | null; defaultAccount: Account | null; locked: boolean };
type MapDocument = { id: number; name: string; class: DocumentClass; builtIn: boolean; lines: MapLine[] };
type TransactionMapData = { accounts: Account[]; documents: MapDocument[] };

const mapKey = ["transaction-map"];
const classes = [
  { value: "POSTING", label: "Posting" },
  { value: "NON_POSTING", label: "Non-posting" },
];
const sides = [{ value: "DEBIT", label: "Debit" }, { value: "CREDIT", label: "Credit" }] as const;
const defaultOption = "default";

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

type DraftLine = LineInput & { key: number; locked?: boolean; defaultAccount?: Account | null; account?: Account | null };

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
  const inventoryIds = new Set(accounts.filter((account) => account.code === "1200").map((account) => account.id));
  const options = accounts
    .filter((account) => !account.isHeader && account.isActive && (!document?.builtIn || !inventoryIds.has(account.id)))
    .map((account) => ({ value: String(account.id), label: formatAccount(account) }));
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
        <Stack>
          {!document?.builtIn && <TextInput label="Document name" value={name} onChange={(event) => setName(event.currentTarget.value)} required maxLength={160} />}
          <Select
            label="Document class" data={classes} value={documentClass}
            onChange={(value) => { if (value) setClass(value as DocumentClass); }} allowDeselect={false}
          />
          {documentClass === "POSTING" && sides.map(({ value: side, label }) => (
            <Stack key={side} gap="xs">
              <Text fw={600}>{label}</Text>
              {lines.filter((line) => line.side === side).map((line, index) => (
                <Stack key={line.key} gap="xs">
                  {line.locked ? (
                    <Text size="sm">{line.account ? formatAccount(line.account) : line.label} · locked</Text>
                  ) : (
                    <Select
                      label={document?.builtIn ? line.label : `${label} account ${index + 1}`}
                      data={document?.builtIn && line.defaultAccount
                        ? [{ value: defaultOption, label: `Use role default · ${formatAccount(line.defaultAccount)}` }, ...options]
                        : options}
                      value={line.accountId != null ? String(line.accountId) : document?.builtIn && line.defaultAccount ? defaultOption : null}
                      onChange={(value) => editLine(line.key, { accountId: value && value !== defaultOption ? Number(value) : null })}
                      searchable allowDeselect={!document?.builtIn}
                    />
                  )}
                  {!document?.builtIn && (
                    <Group align="end" wrap="nowrap">
                      <TextInput label={`${label} purpose ${index + 1}`} value={line.label} onChange={(event) => editLine(line.key, { label: event.currentTarget.value })} maxLength={160} flex={1} />
                      <Button variant="subtle" aria-label={`Remove ${label.toLowerCase()} line ${index + 1}`} onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}>Remove</Button>
                    </Group>
                  )}
                </Stack>
              ))}
              {!document?.builtIn && <Button variant="default" w="fit-content" onClick={() => {
                const line = blankLine(side, nextKey.current++);
                setLines((current) => [...current, line]);
              }}>Add {label.toLowerCase()} line</Button>}
            </Stack>
          ))}
          {documentClass === "NON_POSTING" && <Text size="sm" c="dimmed">No journal entry</Text>}
          {save.isError && <Alert role="alert" title="Document could not be saved">{save.error.message}</Alert>}
          <Group justify="end">
            <Button variant="default" onClick={close}>Cancel</Button>
            <Button type="submit" loading={save.isPending}>Save document</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

export function TransactionMap() {
  const { data, isLoading, isError } = useQuery({ queryKey: mapKey, queryFn: () => get<TransactionMapData>("/transaction-map") });
  const [filter, setFilter] = useState<string | null>("ALL");
  const [editing, setEditing] = useState<MapDocument | null | undefined>();
  const visible = data?.documents.filter((document) => filter === "ALL" || document.class === filter) ?? [];

  return (
    <Stack>
      <Group justify="space-between" align="end">
        <Select
          label="Filter by class" data={[{ value: "ALL", label: "All classes" }, ...classes]}
          value={filter} onChange={setFilter} allowDeselect={false}
        />
        <Button onClick={() => setEditing(null)} disabled={!data}>Add document</Button>
      </Group>
      {isLoading && <Text c="dimmed">Loading transaction map…</Text>}
      {isError && <Alert role="alert">The transaction map could not be loaded.</Alert>}
      {data && (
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
                    <Button variant="subtle" w="fit-content" px={0} onClick={() => setEditing(document)}>{document.name}</Button>
                    {!document.builtIn && <Text size="xs" c="dimmed">Not used by any screen yet</Text>}
                  </Stack>
                </Table.Td>
                <Table.Td>
                  <Badge color={document.class === "POSTING" ? "ink" : "gray"} variant={document.class === "POSTING" ? "filled" : "outline"}>
                    {classes.find(({ value }) => value === document.class)?.label}
                  </Badge>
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
      )}
      {data && editing !== undefined && <DocumentEditor document={editing} accounts={data.accounts} close={() => setEditing(undefined)} />}
    </Stack>
  );
}
