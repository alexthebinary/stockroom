import { Anchor } from "@mantine/core";
import { Link } from "react-router-dom";
import { usd } from "./ui";
import { BIN_GROUPS, BIN_LABELS, type BinAmount, binAmounts, binsListed, type DocSource, sourceHref } from "../lib/bins";

function amountText(amount: BinAmount) {
  return amount.valueCents != null ? `${amount.qty} · ${usd(amount.valueCents)}` : String(amount.qty);
}

/** Group heading, then each bin with its own quantity and value when the row has one. */
export function BinGroups({ row }: { row: object | null | undefined }) {
  if (!binsListed(row)) return <>—</>;
  const amounts = binAmounts(row);
  return (
    <div>
      {BIN_GROUPS.map((group) => (
        <div key={group.id} style={{ marginTop: 4 }}>
          <div style={{ fontWeight: 600 }}>{group.label}</div>
          {group.bins.map((kind) => (
            <div key={kind} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span>{BIN_LABELS[kind]}</span>
              <span style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{amountText(amounts[kind])}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function SourceLink({ source }: { source: DocSource | null }) {
  if (!source) return <>—</>;
  return (
    <Anchor component={Link} to={sourceHref(source)}>
      {source.number}
    </Anchor>
  );
}
