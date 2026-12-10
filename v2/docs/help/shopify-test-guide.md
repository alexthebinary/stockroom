# Testing the Shopify connection, step by step

This is a walk-through for a first test of Shopify with Profit.Doctor. It takes about 20 minutes. Do it in a **test company**, so your real books are not touched.

## Our test store (already connected)

We have a Shopify test store with fake products and a test payment gateway. A test company is already connected to it, so you do not need to enter any keys:

- Test company: **Shopify test**. Open **Settings > Companies** and switch to it.
- Shopify store: `profitdoctor-dev.myshopify.com`
- Client ID: `040412fae0ecb555b843aae4736dbee0`
- Client secret: already saved in the Shopify test company (it stays hidden). It is not written here on purpose: Alex can give it to you privately if you connect a new test company.
- Warehouses: **MAIN** (mapped to Shopify's *Shop location*) and **SHOW** (mapped to *My Custom Location*).
- Items and SKUs, the same in both apps: a small robotics catalogue of 11 items with 20 in MAIN each. Humanoids: `01-007-000158` Unitree G1, `RB-UNI-H2` Unitree H2, `RB-AGI-A2` AgiBot A2, `RB-AGI-X2` AgiBot X2. Quadrupeds: `02-005-00085` Unitree Go2, `RB-UNI-B2` Unitree B2. Robotic arms: `09-017-00069` Unitree Z1, `RB-ARM-C3` C3 collaborative arm. Parts: `14-007-00339` joint actuator, `RB-GRP-010` gripper, `RB-BAT-050` battery pack. Prices in the test store are for testing only.

In the Shopify test company, steps 1 to 3 below are done. Open **Settings > Sales channels**, choose **Test connection** to see it work, and start at step 4. To place orders in step 5 you use the test store's Shopify admin: you have been invited as a store administrator (an email from Shopify; accept it within 7 days and set up a passkey or two-step sign-in). Then open `https://admin.shopify.com/store/profitdoctor-dev`.

To try a fresh connection of your own, create a new test company in **Settings > Companies** (it starts empty) and follow every step.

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

**Check in Shopify:** the order shows **Fulfilled**, with the tracking number and a tracking link. Sales channels shows an *order.fulfill* event marked **Done**.

## 7. Refund (what "Needs review" means)

In Shopify, refund the order. Sales channels shows a *refunds/create* event marked **Needs review**, with the reason *"Review the Shopify refund against the original invoice, inventory return and customer credit."*

**Needs review** means Profit.Doctor received the event but did not post anything, on purpose, because it needs a person's decision. Refunds are not posted automatically yet: was the item returned to stock or not, a full or partial refund, a credit or money back? Make the return or credit yourself in Profit.Doctor (Sales > Returns) the way you normally would.

Other reasons you may see under **Needs review**:

- *Unknown SKU*: the Shopify product's SKU is not on any item. Add the item (or fix the SKU), then choose **Retry** on that event.
- *Unmapped Shopify location*: an order came from a location with no warehouse. Map it, then **Retry**.
- *The Shopify order has a posted invoice* (a cancellation): cancel or credit it yourself after checking the payment.

**Failed** is different: it means a temporary problem (Shopify did not answer, for example). Profit.Doctor tries again by itself.

## 8. Scanner: count stock with the phone camera

Use a phone, in the **Shopify test** company.

1. Give the item a barcode to scan. Easiest: **Stock > Inventory**, open the item's actions and choose **Print label**. The label carries the item's barcode, or its SKU when it has none. You can also scan the barcode straight off a screen, or add the product's own barcode to the item.
2. Open **Stock > Scanner** and choose the warehouse (**MAIN**).
3. Choose **Open scanner**. The first time, allow the camera when the phone asks. Aim the barcode into the white frame. A buzz and a lime frame mean it counted. Orange means check the screen.
4. Scan the same item again to add one more, or use the minus and plus buttons, or type the number you counted.
5. **Review** lists only the items whose count differs from what Profit.Doctor has on hand. Items you did not count are left alone.
6. **Finish count** posts every difference as one stock adjustment (an ADJ document).

**Check in Shopify:** for a linked item, the available quantity follows the new count within a few seconds. Sales channels shows a *stock.push* event marked **Done**.

Also try the scanner on **Receive** (**Open scanner** while receiving a purchase order) the same way.

**Photo of label.** On **Stock > Scanner**, choose **Photo of label** and photograph a product label. Profit.Doctor reads the name, brand, SKU, barcode and model number. If one of them matches an item, it adds that item to the count. If not, it opens a new item filled in from the label: check every field, especially the barcode and serial, then save. Try it on a printed label from step 1, then on a real box label.

## What is safe

- If Shopify sends the same order twice, only one sales order is created.
- A message that does not come from your Shopify shop is refused.
- Stock in Shopify is only changed by **Push all stock** and by stock movements in Profit.Doctor for linked items. Your Shopify products, prices and descriptions are never changed.

## When you are done

Delete any test company you made yourself in **Settings > Companies** (keep **Shopify test**, it is the shared one). In Shopify, you can archive or delete the test order. Tell us anything that looked wrong with the **Feedback** button.
