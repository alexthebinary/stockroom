# Testing the Scanner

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
