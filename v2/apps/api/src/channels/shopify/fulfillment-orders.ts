import type { clientFor } from "./client";

type FulfillmentOrder = {
  id: string;
  status: string;
  assignedLocation: { location: { id: string } | null };
  lineItems: {
    nodes: { id: string; sku: string | null; remainingQuantity: number }[];
    pageInfo: { hasNextPage: boolean };
  };
};
type FulfillmentOrderPage = { nodes: FulfillmentOrder[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
type FulfillmentOrdersResponse = { order: { fulfillmentOrders: FulfillmentOrderPage } | null };

export async function getFulfillmentOrders(client: ReturnType<typeof clientFor>, id: string, purpose: "import" | "shipment") {
  const maxOrders = 50;
  const nodes: FulfillmentOrder[] = [];
  let after: string | null = null;
  for (;;) {
    // Import needs the assignments in one query. Shipment needs the lines too,
    // so request a smaller batch of orders to stay within Shopify's query cost limit.
    const first = purpose === "import" ? maxOrders : Math.min(8, maxOrders - nodes.length);
    const lines = purpose === "import" ? 1 : 100;
    const response: FulfillmentOrdersResponse = await client.graph<FulfillmentOrdersResponse>(
      `query ChannelFulfillmentOrders($id: ID!, $first: Int!, $after: String, $lines: Int!) {
        order(id: $id) {
          fulfillmentOrders(first: $first, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id status assignedLocation { location { id } }
              lineItems(first: $lines) { nodes { id sku remainingQuantity } pageInfo { hasNextPage } }
            }
          }
        }
      }`, { id, first, after, lines },
    );
    if (!response.order) return undefined;
    const { pageInfo, nodes: page } = response.order.fulfillmentOrders;
    nodes.push(...page);
    if (!pageInfo.hasNextPage || purpose === "import" || nodes.length >= maxOrders) return { nodes, pageInfo };
    if (!pageInfo.endCursor || pageInfo.endCursor === after || !page.length) {
      throw new Error("Shopify did not return the next fulfillment assignments page");
    }
    after = pageInfo.endCursor;
  }
}
