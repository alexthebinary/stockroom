# Stock

Open Stock and choose Inventory. Search name, SKU, brand or barcode is the search box. All brands and All categories filter the list; clear filters to widen the results.

Rows show name (with a Bundle badge on bundles), SKU, Brand · Category, on hand quantity (plus awaiting bill and in transfer counts when present), and price; on phones, barcodes and measurements also show. Awaiting bill is physical stock counted at the dock whose bill has not been posted; it is separate from on hand and is not valued or sellable yet.

Select an item row to open Item details and edit it. The form supports SKU, Name, Serial number, Model number, Weight (lb), Length × Width × Height (in), Brand, Category, Default vendor, Reorder minimum and Reorder quantity. Save applies it.

Default vendor is a supplier. Reorder minimum is the on-hand plus still-to-receive level that lists the item on Reports, Purchases, Reorder. Reorder quantity is how many to buy; the order uses that many, or the shortfall if the shortfall is larger. Leave both blank to keep the item off that report. Bundles and serial-tracked items are not listed there.

+ Add item opens Add item; enter SKU and Name, optional measurements and grouping, then Save. Views › Download catalog (CSV) gives every item in a file you can edit in Excel; Upload catalog changes or Paste from Excel previews the edits and new items, and Apply saves them all together. Download template gives the columns for new items. Tick rows and choose Bulk edit to change prices or fields for several items at once. Details are in catalog-spreadsheet.md.

In Reports, choose Inventory and select Stock value for quantity, average cost and value across warehouses. The assistant cannot look up a particular SKU or its current quantity. Use Stock → Inventory to see those records.

## Bundles

A bundle is a sellable item made of a fixed recipe of other items, for example 2 of Part A plus 1 of Part B. It has no stock of its own: Available is how many complete bundles the components on hand can make. Bundles show a Bundle badge in Inventory.

Create bundle asks for Name, SKU, an optional price and the component rows (pick an item, set the quantity; + Add component adds a row). The Can make number updates as you build the recipe. The price is only what you enter; the component cost shown under it is a hint. Serial-tracked items cannot be components, and a bundle cannot contain another bundle. Select a bundle row to change its name, price or recipe.

Ship on a bundle row asks for Warehouse, How many and a Reference. Shipping takes every component out of that warehouse at its average cost and books the total to Cost of Goods Sold. If any component is short, nothing is shipped and the message names it. Bundles cannot be received or have their stock adjusted; receive and adjust the components instead.

## Inventory transfers

Open Stock, Transfers, then New transfer (available when two or more warehouses exist). Choose different source and destination warehouses, enter the date and any notes, and add each item and quantity. You can move only available owned stock at the source. Select the serial numbers for serial-tracked items. Transfer the components of a bundle individually.

Save a draft, then open its TR document and choose Ship. Drafts leave stock available at the source. Shipping makes the units unavailable at either warehouse until you choose Receive. If the units are already at the destination, tick Receive now and choose Post transfer to record both steps together. You can cancel a draft before shipping.

Transit units stay in inventory value at the item's company-wide average cost. Transfers have no journal entry. Inventory movement shows Transfer out and Transfer in with links to the transfer, and the Transaction Map lists both events as non-posting.

## Stock adjustments and counts

For a single opening stock entry, gain, loss or reclassification, open Stock → Stock adjustments and choose New adjustment at the top of the page.

For a shelf count, open Scanner. Choose the warehouse. When the company has only one warehouse, that warehouse is already selected.

The count starts empty. Scan a barcode or search for an item to add a line. Each line shows the SKU, the name, how many are on hand in that warehouse, and the number you counted. Use the minus and plus buttons or type the count. The difference reads short, over, or ok. Scanning or picking the same item again adds to its count.

When Photo of label is available, take a close photo of the product label. If the label matches an item, the scanner adds one to its count. If it finds no match, check the details, fill in the name and SKU if needed, and choose Save and count.

Serial-tracked items and bundles cannot be counted. They stay in the search list, disabled, with the reason. Count a serial-tracked item from its serial record. Count a bundle by counting its components.

Review lists only the lines whose count differs from on hand. Anything you did not count is left as it is. A partial count is fine. The reason defaults to Stock count and today's date, and it is stored on the adjustment. Finish count posts every difference as one ADJ document. Open that document to see each line.

## Labels

From Warehouse Home, choose Print label and pick an item. In Stock → Inventory, on a phone swipe an item row left or open its actions menu, then choose Print label. On a tablet-width screen tap Print label on the row; on a wide screen tick one or more items and choose Print labels. Each label has the SKU, the name and a barcode (the item's first barcode, or its SKU). Choose how many copies of each (up to 50), then Print. Labels print alone, 4 by 2 inches.
