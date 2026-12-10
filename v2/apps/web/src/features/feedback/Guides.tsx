import { List, SegmentedControl, Stack, Text, Title } from "@mantine/core";
import { useState, type ReactNode } from "react";
import { Card } from "../../components/Card";
import scannerTest from "../../../../../docs/help/scanner-test-guide.md?raw";
import shopifyTest from "../../../../../docs/help/shopify-test-guide.md?raw";
import shopifyStore from "../../../../../docs/help/shopify-test-store.md?raw";
import testPayments from "../../../../../docs/help/test-payments.md?raw";

/** Step-by-step test guides for Serhii, kept in docs/help so the help assistant reads the same text. */
const GUIDES = [
  { id: "shopify-test", label: "Shopify", source: shopifyTest },
  { id: "shopify-store", label: "Test store data", source: shopifyStore },
  { id: "test-payments", label: "Test payments", source: testPayments },
  { id: "scanner-test", label: "Scanner", source: scannerTest },
];

/** Inline markdown used by the help pages: **bold**, *italic* and `code`. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g).filter(Boolean).map((part, i) => {
    if (part.startsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
    if (part.startsWith("*")) return <em key={i}>{part.slice(1, -1)}</em>;
    return part;
  });
}

function Guide({ source }: { source: string }) {
  const blocks = source.trim().split(/\n\s*\n/);
  const title = blocks[0]!.replace(/^#\s+/, "");
  return (
    <Card title={title}>
      <Stack gap="sm">
        {blocks.slice(1).map((block, i) => {
          if (block.startsWith("## ")) return <Title key={i} order={3} size="h4" mt="sm">{inline(block.slice(3))}</Title>;
          const lines = block.split("\n");
          if (lines.every((line) => line.startsWith("- "))) {
            return <List key={i} spacing={4}>{lines.map((line, j) => <List.Item key={j}>{inline(line.slice(2))}</List.Item>)}</List>;
          }
          if (lines.every((line) => /^\d+\. /.test(line))) {
            return <List key={i} type="ordered" spacing={4}>{lines.map((line, j) => <List.Item key={j}>{inline(line.replace(/^\d+\. /, ""))}</List.Item>)}</List>;
          }
          return <Text key={i}>{inline(block.replace(/\n/g, " "))}</Text>;
        })}
      </Stack>
    </Card>
  );
}

export function Guides() {
  const [current, setCurrent] = useState(GUIDES[0]!.id);
  const guide = GUIDES.find(({ id }) => id === current) ?? GUIDES[0]!;
  return (
    <Stack gap="md">
      <Text c="dimmed" size="sm">Walk-throughs for testing new features. The help assistant knows them too.</Text>
      <Text fw={600}>Choose a guide</Text>
      <SegmentedControl aria-label="Choose a guide" value={guide.id} onChange={setCurrent} color="dark" size="md" radius="xl"
        withItemsBorders={false} data={GUIDES.map(({ id, label }) => ({ value: id, label }))} fullWidth />
      <Guide key={guide.id} source={guide.source} />
    </Stack>
  );
}
