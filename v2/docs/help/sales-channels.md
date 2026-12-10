# Shopify sales channels

Open **Settings > Sales channels**. Enter your shop’s `myshopify.com` address and the client ID and client secret from your Shopify app. Choose **Connect Shopify**, then **Test connection** to check that Profit.Doctor can reach the shop. A saved secret stays hidden. Enter a new one and save to replace it.

Under **Location map**, choose which Profit.Doctor warehouse supplies each Shopify location. You can also set a **Default warehouse** for orders that arrive without a location. Choose **Subscribe webhooks** when the warehouses are ready so Shopify can send paid orders, cancellations and refunds.

Paid Shopify orders are matched to your items by SKU. Profit.Doctor creates the sales order, invoices it and records the Shopify payment. Shipping the order sends the fulfilment to Shopify. To include tracking, type the **Tracking number** and **Carrier** in the order's **Shipment** card before holding **Hold to ship remaining**. **Push all stock** queues the current available quantities for items linked to Shopify at mapped locations.

Check **Recent Shopify events** if an order or stock update is missing. **Needs review** shows a reason, such as an unmatched SKU or an unmapped location. Correct the problem and choose **Retry**. A totals warning means the sale was already posted. Refunds and cancellations with posted invoices need review against the original invoice and payment.

For the person running the server, set a stable `CHANNEL_SECRET_KEY` containing 64 hexadecimal characters from a randomly generated key before saving credentials. Keep the same key across deployments so Profit.Doctor can read saved credentials.
