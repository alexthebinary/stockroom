# Settings and chart of accounts

Settings has Team, Warehouses & vendors, Accounts, Transaction map and Company tabs. Team lists people and their jobs (Warehouse, Accounting or Admin); Remove deactivates a profile. People add themselves from Who's working? The avatar menu's Switch person returns there. Warehouses & vendors lists warehouses, supplier/carrier kinds and payment terms; Add a vendor like a warehouse, with the form under the Vendors list: Name, Kind (Supplier or Freight carrier), Terms (days) and an optional Email, then Add vendor. Paste rows adds many vendors at once. Company contains company settings.

Accounts shows Account assignment and Chart of accounts. The Code, Name and type fields add a posting account. Header accounts only total children; entries use active non-header accounts. Account assignment maps the meaning of a posting line to an account. Changing an assignment affects new entries only. Existing entries retain their original accounts.

1200 Inventory Asset is the default account for owned stock, including billed goods still at the vendor. Inventory roles can use any active asset posting account. The check also tracks inventory shipped before invoicing under the previous sales flow.

Default accounts include 1000 Bank / Cash, 2000 Accounts Payable, 3000 Opening Balance Equity, 5000 Cost of Goods Sold, 6100 Outbound Shipping Expense, 6900 Inventory Adjustment Loss, 4900 Inventory Adjustment Gain and 6950 Vendor Return Variance. A return's difference between the vendor credit and stock cost removed uses the returnVariance role, default 6950, rather than 5000. See Account assignment for the current configuration.

The assistant can explain which accounts the app uses and how to change them.

## Transaction map

Open **Settings > Transaction map** to see each financial document, its class and the accounts for its debit and credit lines. Filter by **All classes**, **Posting** or **Non-posting**. Posting documents write journal entries. Warehouse Issue, Warehouse Receipt, Transfer Shipped and Transfer Received show **No journal entry** and record stock movements. A screen that needs a journal entry refuses to post if its document class is set to **Non-posting**.

Select a document name to edit its class or choose accounts from the Chart of Accounts. **Use role default** follows the assignment in **Accounts**. A specific account applies to future entries for that document. Inventory lines offer active asset posting accounts. Choose **Add document** to define a new document and its debit and credit lines. User-created definitions display **Not used by any screen yet**.

## Test companies

To try Profit.Doctor from the very first screen, make a test company: **Settings > Company > Test companies**, type a name and choose **Create and open** (or use **Switch company…** in the menu under your initial at the top right). A test company starts completely empty: setup opens, and you add yourself, a warehouse, vendors and items as a new customer would. The main company and its books are not touched.

While you are in a test company, an orange **Test company: name · Switch** button sits at the bottom of every screen; tap it to go back to the main company or to another test company. Switching companies asks who's working again. A test company can be deleted from the same list; that removes everything in it and can't be undone. The main company can't be deleted.

Feedback notes left in a test company go to the same Feedback list as everything else, marked with the test company they came from.

Feedback opens on Questions for Serhii when there are unanswered questions. Otherwise it opens on Needs attention when notes are waiting for an answer or a confirmed spec, or on Open. It also has an Operations & logic tab for whole-app workflow suggestions, plus Done and Won't fix.
