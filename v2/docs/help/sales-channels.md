# Shopify sales channels

Open **Settings > Sales channels**. Enter your shop’s `myshopify.com` address and the client ID and client secret from your Shopify app. Choose **Connect Shopify**, then **Test connection** to check that Profit.Doctor can reach the shop. A saved secret stays hidden. Enter a new one and save to replace it.

Under **Location map**, choose which Profit.Doctor warehouse supplies each Shopify location. Each warehouse can supply one location per Shopify connection. Paid orders use the warehouse mapped to Shopify’s fulfilment assignment. If Shopify has no fulfilment assignments, Profit.Doctor uses the location on the order or the **Default warehouse** when the order has no location. Choose **Subscribe webhooks** when the warehouses are ready so Shopify can send paid orders, cancellations and refunds.

Paid Shopify orders are matched to your items by SKU. When the items after discounts, shipping and tax match the Shopify charge to the cent, Profit.Doctor creates the sales order, invoices it and records a payment for the same amount. Shipping the order sends the fulfilment to Shopify. To include tracking, type the **Tracking number** and **Carrier** in the order's **Shipment** card before holding **Hold to ship remaining**. **Push all stock** queues the current available quantities for items linked to Shopify at mapped locations.

Check **Recent Shopify events** if an order or stock update is missing. A stock update waits while a paid order for that item is queued or waiting to retry. **Needs review** shows the reason. Orders assigned to more than one warehouse, an unmatched SKU or location, prices that include tax, and amounts that cannot be matched to the cent stop the import before it creates a sale. A shipment needs review if Shopify has fewer units left to ship than you shipped. If you can correct the problem, choose **Retry** after making the change. If Shopify did not confirm a shipment, check the order in Shopify. Profit.Doctor keeps the event in **Needs review** to avoid shipping it twice.

A Shopify cancellation stops any later import of that order and blocks shipping if the order is already in Profit.Doctor. Review refunds and cancellations with posted invoices against the original invoice and payment. Record any credit or refund manually.

For the person running the server, set a stable `CHANNEL_SECRET_KEY` containing 64 hexadecimal characters from a randomly generated key before saving credentials. Keep the same key across deployments so Profit.Doctor can read saved credentials.
