# Change prices in Excel

Open Stock and choose Inventory. Open Views.

Download catalog (CSV) saves every item except bundles. The columns are id, SKU, name, brand, category, model and serial, weight and size in pounds and inches, vendor, reorder point and quantity, price in dollars, and active. Tracking, condition, average cost, on hand, a row hash and the company are in the file too. On hand and average cost sit beside the price so a markup formula in Excel has a cost to read. They are not written back. Edit the price column. To add an item, leave id empty and fill in a SKU, a name and a price. Do not change tracking, condition or cost: a stocked item cannot change those here.

Upload catalog changes and choose the saved file. Paste from Excel takes a block copied from a sheet, header row included. A block with only sku and price, and no id, updates the matching items. The SKU match ignores case.

The preview lists every row before anything is saved. The chips count rows to change, rows to add, rows unchanged and rows to fix. Show unchanged is off until you turn it on. Each row is Add, Change, Same, Conflict or Fix. Amber text under a row is a warning. A renamed SKU says that the old SKU stops scanning and past documents will print the new SKU. Grey text, Matched by SKU (no id in file), means the row had no id. Apply stays unavailable while any row is a conflict or needs a fix. Fix those rows in the file and upload again. Nothing is saved until you choose Apply, and then every row is saved together or none of them are.

If an item changed after the file was downloaded, Apply does not save. The preview refreshes and a notice says the catalog changed since your preview. Check the new preview, then apply again.

On a wide screen, tick the rows and choose Bulk edit. Add one or more steps. Price from cost can use markup or margin, on average cost or last cost. A margin step shows a live example: 40% margin is cost $10.00 → $16.67, which is not the same as 40% markup. Adjust price takes a percent or a dollar amount. Round price can land on .99, .95, .00 or the nearest 0.05, up, down or to the nearest. Set field writes brand, category, vendor, reorder minimum, reorder quantity or active. Find and replace edits name, brand, category or model number. Preview changes opens the same preview as an upload. The bulk edit button is on wide screens only. Upload, paste and the preview also work on a phone.
