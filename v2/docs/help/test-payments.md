# Test payments: a demo checkout

The test store takes pretend payments, so you can buy like a real customer and watch the sale arrive in Profit.Doctor. Nothing is ever charged. Use the **Shopify test** company in Profit.Doctor.

## 1. Open the shop

Go to `https://profitdoctor-dev.myshopify.com` and enter the store password `profit`. Shopify keeps a password on every test store.

## 2. Buy something

1. Open a product, for example the Unitree Go2, and choose **Add to cart**.
2. Choose **Check out**.
3. Enter any email you can recognise later, and any real-looking address (for example 1 Main St, Austin TX 78701, United States).
4. Pick a shipping method.
5. Fill in the card form (Shopify's test gateway) as below, then choose **Pay now**.

Test cards:

- Card number `1` approves the payment.
- Card number `2` declines it.
- Card number `3` makes the gateway fail.
- Any future expiry date such as `12/30`, any 3-digit security code, any name.

If the payment form asks for a normal card number instead (Shopify Payments in test mode), use `4242 4242 4242 4242` with any future date and code.

## 3. What should happen

With card `1`:

- Shopify shows a thank-you page and the order appears in the Shopify admin under **Orders**, marked **Paid**.
- Within a few seconds Profit.Doctor shows an *orders/paid* event marked **Done** in **Settings > Sales channels**.
- **Sales** has a new sales order with a note like "Shopify #1004", already invoiced and paid with the payment method **SHOPIFY**, for exactly what Shopify charged (items, shipping and tax).
- The buyer becomes a customer, matched by the email you typed.
- The item's available quantity in Shopify drops by one, and stays there after **Push all stock**.

With card `2` or `3`: Shopify shows a payment error and no order is created, so nothing appears in Profit.Doctor. That is correct.

## 4. When an order lands in Needs review

Some orders stop before anything is posted, with a reason in **Settings > Sales channels**:

- *Prices include tax*: the store shows prices with tax included. We asked you how your real store works.
- *Amounts that cannot be matched to the cent*: usually a discount spread over several units.
- *Unknown SKU*: the product's SKU is not on any Profit.Doctor item.

Nothing is posted for these, so your books stay right. Fix the cause and choose **Retry**, or tell us in Feedback.

## 5. Then

Ship the order in Profit.Doctor with a tracking number and check it shows **Fulfilled** in Shopify (see the *Testing the Shopify connection* guide, step 6). To try a refund, refund the order in the Shopify admin: it shows as **Needs review** in Profit.Doctor on purpose.
