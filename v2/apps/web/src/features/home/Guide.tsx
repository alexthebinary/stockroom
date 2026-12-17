import { Anchor, Button } from "@mantine/core";
import { IconArrowRight, IconSettings } from "@tabler/icons-react";
import { Link } from "react-router-dom";
import { PageHeader } from "../../components/ui";
import { GuideReference } from "./GuideReference";
import { Callout, Facts, Figure, Flow, Tag, Timeline, WikiSection } from "./guideParts";
import "./guide.css";

const contents: [string, string][] = [
  ["overview", "How it fits together"],
  ["buying", "Buying"],
  ["selling", "Selling"],
  ["stock", "Where stock sits"],
  ["cost", "Average landed cost"],
  ["shopify", "Shopify and sales channels"],
  ["reference", "Screen reference"],
];

const numbers: [string, string][] = [
  ["PO-00001", "Purchase order"], ["BILL-00001", "Vendor bill"], ["WH-IN", "Warehouse receipt"],
  ["PAY-00001", "Vendor payment"], ["VC-00001", "Vendor credit"], ["SO-00001", "Sales order"],
  ["CP-00001", "Customer payment"], ["WH-OUT", "Warehouse issue"], ["ADJ-00001", "Stock adjustment"],
  ["TR-00001", "Transfer"], ["JE-000001", "Journal entry"],
];

const arrow = <IconArrowRight size={16} aria-hidden="true" />;

/** How the system works: an internal wiki, diagrams first, the full screen text folded at the end. */
export function Guide() {
  return (
    <div className="guide">
      <PageHeader title="About" subtitle="How Profit.Doctor works, for everyone on the team." />
      <div className="guide-layout">
        <nav className="guide-toc" aria-label="On this page">
          <span className="g-kicker">On this page</span>
          <ol>
            {contents.map(([id, label]) => <li key={id}><a href={`#${id}`}>{label}</a></li>)}
          </ol>
        </nav>

        <article className="guide-body">
          <WikiSection id="overview" kicker="Start here" title="How it fits together"
            lead="Every screen writes one of three kinds of document. The kind tells you whether money moved, boxes moved, or neither.">
            <Figure caption="The three kinds of document. Only the middle column writes the journal." wide>
              <div className="g-lanes">
                <div className="g-lane" data-tone="none">
                  <Tag tone="none">Posts nothing</Tag>
                  <h3>Commit</h3>
                  <p>An order promises a deal and tells the dock what to expect.</p>
                  <ul><li>Purchase order</li><li>Sales order</li></ul>
                </div>
                <div className="g-lane" data-tone="money">
                  <Tag tone="money">Writes the journal</Tag>
                  <h3>Money</h3>
                  <p>These post debits and credits, valued at average landed cost.</p>
                  <ul><li>Vendor bill and freight bill</li><li>Invoice and sales return</li><li>Payments and vendor credits</li><li>Stock adjustment</li></ul>
                </div>
                <div className="g-lane" data-tone="move">
                  <Tag tone="move">Moves units</Tag>
                  <h3>Movement</h3>
                  <p>Boxes arrive, leave or change warehouse, with no journal entry.</p>
                  <ul><li>Warehouse receipt (WH-IN)</li><li>Warehouse issue (WH-OUT)</li><li>Transfer</li></ul>
                </div>
              </div>
            </Figure>
            <Facts items={[
              ["Your job picks the screens", "Warehouse, Accounting or Admin. Each has its own Home and navigation."],
              ["One cost per item", "Each item has one average landed cost, shared by every warehouse."],
              ["No password today", "Pick your name on Who's working. Switch person is in the avatar menu."],
              ["Search anything", "Ctrl+K, ⌘K or / jumps to actions and searches records."],
            ]} />
            <div className="g-numbers" role="list" aria-label="Document numbers">
              {numbers.map(([code, name]) => (
                <span role="listitem" key={code}><code>{code}</code> {name}</span>
              ))}
            </div>
          </WikiSection>

          <WikiSection id="buying" kicker="Purchases" title="Buying"
            lead="The order commits, the bill posts the money, the receipt moves the boxes. Billing, payment and receiving each move on their own.">
            <Figure caption="Buying, from order to paid bill." wide>
              <Flow label="Buying flow" steps={[
                { code: "PO-00001", title: "Purchase order", tag: { tone: "none", text: "Posts nothing" }, body: "Commits to buy and tells the dock what to expect." },
                { code: "BILL-00001", title: "Vendor bill", tag: { tone: "money", text: "Dr Inventory · Cr AP" }, body: "Posts at landed cost: price, less discounts, plus freight spread over the lines." },
                { code: "WH-IN", title: "Warehouse receipt", tag: { tone: "move", text: "Moves units" }, body: "Moves billed goods from Vendor-Held into the warehouse. Needs a posted bill." },
                { code: "PAY-00001", title: "Vendor payment", tag: { tone: "money", text: "Dr AP · Cr Bank" }, body: "Full or partial, by ACH, wire, check, card, bank or cash." },
              ]} />
            </Figure>
            <Callout title="When the boxes arrive before the bill">
              <div className="g-mini-flow" role="group" aria-label="Boxes before the bill">
                <span>Counted at the dock</span>{arrow}
                <span data-tone="review">Awaiting bill: visible, not sellable, not valued</span>{arrow}
                <span data-tone="money">Accounting posts the bill</span>{arrow}
                <span data-tone="move">On hand at landed cost</span>
              </div>
              Only a bill may create the financial entry, so the dock's count waits as a draft under Bills, To review.
            </Callout>
            <Facts items={[
              ["Freight bill", "Bringing stock in adds to the cost of the orders it carried. Shipping to customers debits Outbound Shipping Expense."],
              ["Vendor credit", "Return units or take a price discount. Returned units wait in Vendor Returns Pending Issue until Ship back."],
              ["Unknown items", "An unrecognised box at the dock is offered as a one-tap match. A person always confirms."],
            ]} />
          </WikiSection>

          <WikiSection id="selling" kicker="Sales" title="Selling"
            lead="The same pattern in reverse. Invoicing, payment and shipping each move on their own.">
            <Figure caption="Selling, from order to paid invoice." wide>
              <Flow label="Selling flow" steps={[
                { code: "SO-00001", title: "Sales order", tag: { tone: "none", text: "Posts nothing" }, body: "Commits to sell from one warehouse." },
                { title: "Invoice", tag: { tone: "money", text: "Dr AR · Cr Revenue" }, body: "Posts revenue, and cost at average landed cost. Units still here move to Customer Custodial." },
                { code: "WH-OUT", title: "Warehouse issue", tag: { tone: "move", text: "Moves units" }, body: "Hold to ship remaining. Invoiced units leave Customer Custodial." },
                { code: "CP-00001", title: "Customer payment", tag: { tone: "money", text: "Dr Bank · Cr AR" }, body: "In full or in part, never more than is still open." },
              ]} />
            </Figure>
            <Figure caption="A sales return credits the invoice at once. Where the units go depends on whether they shipped.">
              <div className="g-branch">
                <div className="g-node g-branch-root">
                  <strong className="g-node-title">Sales return</strong>
                  <Tag tone="money">Credits the invoice</Tag>
                  <span className="g-node-body">From a posted invoice, choose Return items.</span>
                </div>
                <div className="g-branch-arms">
                  <div className="g-node">
                    <span className="g-code">Before shipment</span>
                    <strong className="g-node-title">Back to available stock</strong>
                    <span className="g-node-body">Units in Customer Custodial return at once, with no warehouse receipt.</span>
                  </div>
                  <div className="g-node">
                    <span className="g-code">After shipment</span>
                    <strong className="g-node-title">Customer Returns Pending Receipt</strong>
                    <span className="g-node-body">Owned and valued, off the shelf until Receive return writes a WH-IN.</span>
                  </div>
                </div>
              </div>
            </Figure>
          </WikiSection>

          <WikiSection id="stock" kicker="Warehouse" title="Where stock sits"
            lead="A unit is always in one place. Inventory and Stock value list these bins beside on hand whenever they hold quantity or value.">
            <Figure caption="Inbound, on hand and outbound bins, and the documents that move units between them." wide>
              <div className="g-bins">
                <div className="g-bin-col">
                  <span className="g-kicker">Inbound inventory</span>
                  <div className="g-bin" data-tone="move"><strong>Vendor-Held</strong><span>Billed, still with the vendor. Valued.</span></div>
                  <div className="g-bin" data-tone="move"><strong>Customer Returns Pending Receipt</strong><span>Returned after shipping. Owned and valued.</span></div>
                </div>
                <div className="g-bin-arrow"><span>WH-IN</span>{arrow}</div>
                <div className="g-bin-col">
                  <span className="g-kicker">In the warehouse</span>
                  <div className="g-bin g-bin-main"><strong>On hand</strong><span>On the shelf and sellable.</span></div>
                  <div className="g-bin" data-tone="review"><strong>Awaiting bill</strong><span>Counted, not sellable, not valued.</span></div>
                  <div className="g-bin"><strong>In transfer</strong><span>Between warehouses. Value unchanged.</span></div>
                </div>
                <div className="g-bin-arrow"><span>Invoice or vendor credit</span>{arrow}</div>
                <div className="g-bin-col">
                  <span className="g-kicker">Outbound inventory</span>
                  <div className="g-bin" data-tone="move"><strong>Customer Custodial</strong><span>Invoiced, not shipped yet.</span></div>
                  <div className="g-bin" data-tone="move"><strong>Vendor Returns Pending Issue</strong><span>Credited to the vendor, waiting to ship back. No longer owned.</span></div>
                </div>
                <div className="g-bin-arrow"><span>WH-OUT</span>{arrow}</div>
                <div className="g-bin-col">
                  <span className="g-kicker">Gone</span>
                  <div className="g-bin"><strong>Left the building</strong><span>Shipped to the customer or back to the vendor.</span></div>
                </div>
              </div>
            </Figure>
            <Facts items={[
              ["Stock count", "Scanner posts every difference as one ADJ. Items you did not count are left as they are."],
              ["Transfers", "Ship, then Receive. Both steps are non-posting and leave inventory value unchanged."],
              ["Bundles", "A fixed recipe of other items with no stock of its own. Ship one and its components leave at average cost."],
            ]} />
          </WikiSection>

          <WikiSection id="cost" kicker="Costing" title="Average landed cost"
            lead="Each item has one average cost across all warehouses. New stock joins it at landed cost.">
            <Figure caption="How a vendor bill line becomes landed cost.">
              <div className="g-formula" role="group" aria-label="Landed cost equals price, less discounts, plus freight share">
                <span>Price</span><b>−</b><span>Discounts</span><b>+</b><span>Freight share</span><b>=</b><span data-tone="money">Landed cost</span>
              </div>
            </Figure>
            <Figure caption="Where a later freight bill or price discount lands, by where the units are.">
              <div className="g-table-wrap">
                <table className="g-table">
                  <thead><tr><th scope="col">Units are…</th><th scope="col">Freight bill</th><th scope="col">Price discount</th></tr></thead>
                  <tbody>
                    <tr><th scope="row">Not here yet</th><td>Cost more on arrival</td><td>Cost less on arrival</td></tr>
                    <tr><th scope="row">On the shelf</th><td>Raise the average</td><td>Lower the average</td></tr>
                    <tr><th scope="row">Already gone</th><td>Cost of goods sold</td><td>Cost of goods sold</td></tr>
                  </tbody>
                </table>
              </div>
            </Figure>
            <Callout title="Returns to a vendor">
              Received units leave at average cost. If the vendor credits a different amount, the difference posts to Vendor Return Variance.
            </Callout>
          </WikiSection>

          <WikiSection id="shopify" kicker="Integrations" title="Shopify and sales channels"
            lead="Shopify sells. Profit.Doctor keeps the stock and the books. Each side tells the other only what it owns.">
            <Button component={Link} to="/settings?tab=channels" variant="light" leftSection={<IconSettings size={18} />} className="g-open">
              Open Sales channels
            </Button>

            <Figure caption="What travels each way. Every message is logged under Recent Shopify events." wide>
              <div className="g-sync">
                <div className="g-end"><strong>Shopify</strong><span>Storefront, checkout, photos, descriptions, publishing</span></div>
                <div className="g-band" data-dir="in">
                  <span className="g-band-label">Shopify sends, signature checked</span>
                  <ul><li>Order paid</li><li>Order cancelled</li><li>Refund created</li></ul>
                </div>
                <div className="g-band" data-dir="out">
                  <span className="g-band-label">Profit.Doctor sends</span>
                  <ul><li>Available stock</li><li>Shipments and tracking</li><li>Draft products</li><li>Name and price changes</li><li>Refunds for cancelled orders</li></ul>
                </div>
                <div className="g-end" data-side="pd"><strong>Profit.Doctor</strong><span>Items, stock, sales orders, invoices, payments, journal</span></div>
              </div>
            </Figure>

            <h3 className="g-sub">A paid Shopify order, step by step</h3>
            <Timeline label="Paid Shopify order" beats={[
              { who: "Shopify", title: "The buyer pays", body: "Shopify sends Order paid to Profit.Doctor." },
              { who: "Profit.Doctor", title: "Checks the order", body: "Matches each line to an item by SKU, picks the warehouse from the location map, and checks items after discounts, shipping and tax against the Shopify charge to the cent." },
              { who: "Profit.Doctor", title: "Books the sale", body: "Creates the sales order, invoices it, and records a payment for the same amount. The customer is found by Shopify customer, then by email, or added." },
              { who: "You", title: "Ship from the sales order", body: "Type the Tracking number and Carrier in the Shipment card, then Hold to ship remaining." },
              { who: "Profit.Doctor", title: "Sends the shipment", body: "Shopify marks the order fulfilled and emails the buyer the shipping confirmation." },
              { who: "Profit.Doctor", title: "Updates stock", body: "Any change to on hand at a mapped warehouse sends the new available quantity for linked items." },
            ]} />

            <h3 className="g-sub">Settings, Sales channels, card by card</h3>
            <ol className="g-cards">
              <li>
                <div className="g-mock" aria-hidden="true">
                  <span className="g-mock-title">Shopify</span>
                  <span className="g-mock-row"><i>Shop domain</i><i>Client ID</i><i>Client secret</i></span>
                  <span className="g-mock-row"><i>Default warehouse</i><b>Connect Shopify</b></span>
                </div>
                <div><strong>Connection.</strong> The shop's myshopify.com address, and the client ID and secret from your Shopify app. A saved secret stays hidden. Default warehouse is used when an order has no Shopify location. Connect another shop adds a second store.</div>
              </li>
              <li>
                <div className="g-mock" aria-hidden="true">
                  <span className="g-mock-title">Shop actions</span>
                  <span className="g-mock-row"><b>Test connection</b><b>Subscribe webhooks</b><b>Push all stock</b></span>
                </div>
                <div><strong>Shop actions.</strong> Test connection checks that Profit.Doctor can reach the shop. Subscribe webhooks asks Shopify to send paid orders, cancellations and refunds. Push all stock queues the current available quantity of every linked item at mapped locations.</div>
              </li>
              <li>
                <div className="g-mock" aria-hidden="true">
                  <span className="g-mock-title">Create products in Shopify</span>
                  <span className="g-mock-row"><i>SKU · Name · Price</i></span>
                  <span className="g-mock-row"><b>Create draft products</b></span>
                </div>
                <div><strong>Create products.</strong> Lists active, priced items whose SKU is not in Shopify yet; an item whose SKU already is gets linked when this card loads. New products start as Draft, so they are not for sale until you publish them in Shopify. Once linked, changing an item's name or sale price here overwrites the Shopify title or price.</div>
              </li>
              <li>
                <div className="g-mock" aria-hidden="true">
                  <span className="g-mock-title">Location map</span>
                  <span className="g-mock-row"><i>Shopify location</i>{arrow}<i>Warehouse</i></span>
                </div>
                <div><strong>Location map.</strong> Which warehouse supplies each Shopify location. Each warehouse can supply one location per connection. Paid orders ship from the warehouse mapped to Shopify's fulfilment assignment. See <Anchor href="#location-map">Location map, explained</Anchor> below.</div>
              </li>
              <li>
                <div className="g-mock" aria-hidden="true">
                  <span className="g-mock-title">Recent Shopify events</span>
                  <span className="g-mock-row"><i>Time · Topic</i><Tag tone="review">Needs review</Tag><b>Retry</b></span>
                </div>
                <div><strong>Recent Shopify events.</strong> Every message in and out, refreshed every few seconds. Look here first when an order or a stock update is missing.</div>
              </li>
            </ol>

            <h3 className="g-sub g-anchor" id="location-map">Location map, explained</h3>
            <p className="g-lead-p">
              Shopify keeps stock at <b>locations</b>, such as a warehouse, a store or a fulfilment partner. Profit.Doctor keeps it in <b>warehouses</b>.
              The Location map says which is which, for each connected shop. It decides two things: where a paid order ships from, and which Shopify location shows a warehouse's stock.
            </p>
            <Figure wide caption="Example only. Each Shopify location points to one warehouse, and each warehouse to one location in that shop. Orders come in along the top arrow; available stock goes back out along the bottom one.">
              <div className="g-locmap" role="table" aria-label="Example location map">
                <div className="g-locmap-row g-locmap-head" role="row">
                  <span role="columnheader">In Shopify</span><span role="columnheader" className="g-locmap-mid">What travels</span><span role="columnheader">In Profit.Doctor</span>
                </div>
                <div className="g-locmap-row" role="row">
                  <span role="cell" className="g-locmap-end">Main location</span>
                  <span role="cell" className="g-locmap-mid"><span className="g-locmap-arrow" data-dir="in">Paid orders</span><span className="g-locmap-arrow" data-dir="out">Available stock</span></span>
                  <span role="cell" className="g-locmap-end" data-side="pd">Main warehouse</span>
                </div>
                <div className="g-locmap-row" role="row">
                  <span role="cell" className="g-locmap-end">Retail store</span>
                  <span role="cell" className="g-locmap-mid"><span className="g-locmap-arrow" data-dir="in">Paid orders</span><span className="g-locmap-arrow" data-dir="out">Available stock</span></span>
                  <span role="cell" className="g-locmap-end" data-side="pd">Store stockroom</span>
                </div>
                <div className="g-locmap-row" role="row">
                  <span role="cell" className="g-locmap-end">Fulfilment partner</span>
                  <span role="cell" className="g-locmap-mid"><span className="g-locmap-none">Nothing until mapped</span></span>
                  <span role="cell" className="g-locmap-end" data-side="none"><Tag tone="review">Not mapped</Tag></span>
                </div>
              </div>
            </Figure>

            <Facts items={[
              ["One to one", "In one shop, a location maps to one warehouse and a warehouse to one location. Picking a warehouse that another location already uses is refused. A second shop has its own map."],
              ["Clearing", "Clear the warehouse to remove a mapping. Updates to that location stop, and Shopify keeps the last quantity sent."],
              ["Default warehouse", "Set on the shop's connection. Used only when Shopify gives an order no location at all."],
            ]} />

            <h4 className="g-sub-sm">Which warehouse a paid order ships from</h4>
            <Figure caption="Profit.Doctor follows Shopify's own decision about where the order is fulfilled. It never picks a warehouse by stock level.">
              <ol className="g-decide">
                <li>
                  <span className="g-decide-q">Has Shopify assigned the order to one or more locations?</span>
                  <span className="g-decide-a"><Tag tone="money">Yes</Tag> Ship from the warehouse mapped to those locations. They must all map to the same warehouse.</span>
                </li>
                <li>
                  <span className="g-decide-q">If not, does the order itself carry a location?</span>
                  <span className="g-decide-a"><Tag tone="money">Yes</Tag> Ship from that location's warehouse.</span>
                </li>
                <li>
                  <span className="g-decide-q">Neither?</span>
                  <span className="g-decide-a"><Tag tone="money">Default</Tag> Ship from the shop's Default warehouse.</span>
                </li>
              </ol>
              <div className="g-decide-stop">
                <Tag tone="review">Needs review</Tag>
                <span>The location is not mapped, the locations map to two different warehouses, or there is no location and no Default warehouse. Fix the map, then choose Retry on the event.</span>
              </div>
            </Figure>

            <h4 className="g-sub-sm">How stock reaches Shopify</h4>
            <Figure caption="Shopify's Available number at a location is replaced with Profit.Doctor's number for the mapped warehouse.">
              <div className="g-formula" aria-label="Available equals on hand minus reserved">
                <span>On hand at the warehouse</span><b aria-hidden="true">−</b><span>Reserved</span><b aria-hidden="true">=</b><span data-tone="money">Available at the Shopify location</span>
              </div>
            </Figure>
            <Facts items={[
              ["When it is sent", "When on hand changes at a mapped warehouse, when an item is linked to a Shopify product, and when you press Push all stock. Only items linked to the shop are sent."],
              ["Mapping alone sends nothing", "After you map or change a location, press Push all stock so Shopify shows the right numbers there."],
              ["Unmapped warehouse", "Its stock never reaches Shopify."],
              ["New at a location", "If a product is not stocked at that location in Shopify yet, Profit.Doctor stocks it there only when at least one unit is available."],
              ["Orders come first", "A stock update waits while a paid order for the same SKU is still being imported, so it never overwrites a sale."],
            ]} />

            <Figure caption="Setting up a shop, in order.">
              <ol className="g-steps">
                <li>Enter the shop domain, client ID and client secret, then <b>Connect Shopify</b>.</li>
                <li><b>Test connection</b>.</li>
                <li>Map each Shopify location to a warehouse, and pick a default warehouse.</li>
                <li><b>Subscribe webhooks</b> once the warehouses are ready.</li>
                <li>Create draft products for items Shopify does not have, then <b>Push all stock</b>.</li>
              </ol>
            </Figure>

            <h3 className="g-sub">Event statuses</h3>
            <Figure caption="Every event starts as Waiting. Failed tries again by itself. Needs review waits for you.">
              <div className="g-states">
                <div className="g-state-row">
                  <Tag tone="none">Waiting</Tag>{arrow}<Tag tone="money">Done</Tag>
                </div>
                <div className="g-state-row">
                  <Tag tone="none">Waiting</Tag>{arrow}<Tag tone="fail">Failed</Tag>
                  <span className="g-state-note">Shopify or the connection had a problem. It tries again on its own, waiting longer each time, up to an hour.</span>
                </div>
                <div className="g-state-row">
                  <Tag tone="none">Waiting</Tag>{arrow}<Tag tone="review">Needs review</Tag>
                  <span className="g-state-note">Something needs a person. Fix the cause, then choose Retry.</span>
                </div>
              </div>
            </Figure>

            <h3 className="g-sub">What stops for review</h3>
            <div className="g-table-wrap">
              <table className="g-table">
                <thead><tr><th scope="col">Situation</th><th scope="col">What to do</th></tr></thead>
                <tbody>
                  <tr><th scope="row">Unknown SKU or unmapped location</th><td>Add the SKU to the item or map the location, then Retry.</td></tr>
                  <tr><th scope="row">Order assigned to more than one warehouse</th><td>Decide where it ships from. Split orders are not imported.</td></tr>
                  <tr><th scope="row">Prices include tax, or amounts do not match to the cent</th><td>Review the order in Shopify. Nothing is created until the amounts match.</td></tr>
                  <tr><th scope="row">Shopify has fewer units left to ship than you shipped</th><td>Check the order in Shopify. The event stays here so it never ships twice.</td></tr>
                  <tr><th scope="row">Cancelled after shipping, or paid by manual payment or gift card</th><td>Handle the refund and the return yourself.</td></tr>
                  <tr><th scope="row">Refund created in Shopify</th><td>Always stops here. Record the return or credit against the invoice.</td></tr>
                </tbody>
              </table>
            </div>

            <Callout title="Cancelled in Shopify">
              A cancellation stops any later import and blocks shipping. For an invoiced order not yet shipped and paid by card or digital wallet, Profit.Doctor refunds the buyer and voids the invoice and payment. If Shopify already refunded the buyer, it only voids.
            </Callout>
            <Callout tone="warn" title="Kept manual on purpose">
              Standalone Shopify refunds are never booked automatically, because a refund can mean a return, a credit or neither. Photos, descriptions and publishing stay in Shopify.
            </Callout>
            <p className="g-small">
              For the person running the server: set a stable <code>CHANNEL_SECRET_KEY</code> of 64 hexadecimal characters before saving credentials, and keep it across deployments so saved secrets can be read.
            </p>
          </WikiSection>

          <WikiSection id="reference" kicker="Reference" title="Screen reference"
            lead="Every screen, button by button. Open a topic to read it.">
            <div className="g-ref">
              <GuideReference />
            </div>
            <p className="g-small">
              Still stuck? Ask how something works from Home or the help button, or go back to <Anchor href="#overview">How it fits together</Anchor>.
            </p>
          </WikiSection>
        </article>
      </div>
    </div>
  );
}
