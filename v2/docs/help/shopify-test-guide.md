# Testing the Shopify connection, step by step

This is a walk-through for a first test of Shopify with Profit.Doctor. It takes about 20 minutes. Do it in a **test company**, so your real books are not touched. The **Shopify test** company is already connected to our test store: see the *Shopify test store data* guide for its address, keys, warehouses and items, and start at step 4.

## 1. Get the shop ready

- In the test company, add a warehouse (for example MAIN) and add the items you will sell, with **the same SKU as in Shopify**. Profit.Doctor matches Shopify products to items by SKU only. A product without a SKU in Shopify cannot be matched.
- Give each item some stock: an opening-stock adjustment of, say, 20 units at their cost.
- You need the Shopify app's **client ID** and **client secret**. For our test store they are listed above (the secret from Alex). For a real store they come from the Shopify app that Profit.Doctor uses for that store.

## 2. Connect

Open **Settings > Sales channels**. Enter the shop address (`your-shop.myshopify.com`), the client ID and the client secret. Choose **Connect Shopify**, then **Test connection**. It should show the shop's name.

## 3. Map locations

Under **Location map**, each Shopify location (a store, a warehouse) gets one Profit.Doctor warehouse. Stock for that location is taken from that warehouse, and orders from that location take their stock from it. Set a **Default warehouse** too: it is used for online orders that come with no location.

Then choose **Subscribe webhooks**. This tells Shopify to send paid orders, cancellations and refunds to Profit.Doctor.

## 4. Push stock

Choose **Push all stock**. Profit.Doctor finds each item's product in Shopify by SKU, then sets Shopify's *available* quantity to what you have free to sell: on hand minus anything already sold and waiting to ship.

**Check in Shopify:** Products > the product > Inventory. Available should match Profit.Doctor (20 in our example). The event list on the Sales channels screen shows one *stock.push* line per item and location, marked **Done**.

## 5. Place a test order

In Shopify, create an order for one of the items and mark it paid. (Shopify admin > Orders > Create order, add the product and a customer email, then **Collect payment > Mark as paid**.)

Within a few seconds:

- **Sales channels** shows an *orders/paid* event marked **Done**.
- **Sales** shows a new sales order. Its note says "Shopify #1001" (the Shopify order number). It is already invoiced and paid; the payment method is **SHOPIFY**.
- The customer is created from the Shopify email, or matched if a customer with that email exists.
- Shopify's available stock drops by one (19). Profit.Doctor counts that unit as sold and waiting to ship, so pushing stock again keeps 19.

## 6. Ship it

Open the sales order. In the **Shipment** card, type the **Tracking number** and the **Carrier** (optional, but this is what the customer sees), then hold **Hold to ship remaining**.

**Check in Shopify:** the order shows **Fulfilled**, with the tracking number and a tracking link. Shopify also emails the buyer its shipping confirmation, with the tracking if you entered it. Sales channels shows an *order.fulfill* event marked **Done**.

## 7. Cancel an unshipped order and check refunds

Place another paid test order and check that Profit.Doctor has recorded the invoice and payment. Cancel the order in Shopify before shipping any items. Confirm in Shopify that the full payment including shipping went back to the test card. In Profit.Doctor, the sales order should be **Canceled** and the invoice and payment should be **Void**. If Shopify refunds the card during cancellation, Profit.Doctor only needs to void its own records. Manual or gift-card payments and cancellations after shipping go to **Needs review**.

To test a standalone refund, refund the order you shipped in step 6. Sales channels shows a *refunds/create* event marked **Needs review**. Review the original invoice, payment and any returned stock, then record the return or credit under **Sales > Returns**.

Other reasons you may see under **Needs review**:

- *Unknown SKU*: the Shopify product's SKU is not on any item. Add the item (or fix the SKU), then choose **Retry** on that event.
- *Unmapped Shopify location*: an order came from a location with no warehouse. Map it, then **Retry**.
- *Shopify may have refunded this order*: check the refund in Shopify before choosing **Retry**.

**Failed** is different: it means a temporary problem (Shopify did not answer, for example). Profit.Doctor tries again by itself.

## 8. Create a draft product

Add an item in Profit.Doctor with a SKU and a sale price that does not exist in Shopify yet. In **Settings > Sales channels**, under **Create products in Shopify**, tick the item and choose **Create draft products**.

**Check in Shopify:** Products shows the new product with status **Draft**, your item's name, SKU, price and tracked inventory at your mapped locations. It stays hidden from buyers until you add photos or a description and publish it in Shopify.

## What is safe

- If Shopify sends the same order twice, only one sales order is created.
- A message that does not come from your Shopify shop is refused.
- Descriptions, photos and publishing stay in Shopify. Stock, product title and variant price for linked items are updated from Profit.Doctor, and new products created from Profit.Doctor start as **Draft**.

## When you are done

Delete any test company you made yourself in **Settings > Companies** (keep **Shopify test**, it is the shared one). In Shopify, you can archive or delete the test order. Tell us anything that looked wrong with the **Feedback** button.
