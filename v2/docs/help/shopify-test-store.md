# Shopify test store data

We have a Shopify test store with fake products and a test payment gateway. A test company is already connected to it, so you do not need to enter any keys:

- Test company: **Shopify test**. Open **Settings > Companies** and switch to it.
- Shopify store: `profitdoctor-dev.myshopify.com`. The shop pages ask for a password: `profit` (Shopify keeps a password on test stores; the Shopify admin does not need it).
- Test payments: the store uses Shopify's test gateway, so nothing is charged. At checkout use card number `1` (approved), `2` (declined) or `3` (gateway error), any future expiry such as `12/30`, any 3-digit security code and any name. If checkout shows Shopify Payments in test mode instead, use `4242 4242 4242 4242`.
- Client ID: `040412fae0ecb555b843aae4736dbee0`
- Client secret: already saved in the Shopify test company (it stays hidden). It is not written here on purpose: Alex can give it to you privately if you connect a new test company.
- Warehouses: **MAIN** (mapped to Shopify's *Shop location*) and **SHOW** (mapped to *My Custom Location*).
- Items and SKUs, the same in both apps: a small robotics catalogue of 11 items with 20 in MAIN each. Humanoids: `01-007-000158` Unitree G1, `RB-UNI-H2` Unitree H2, `RB-AGI-A2` AgiBot A2, `RB-AGI-X2` AgiBot X2. Quadrupeds: `02-005-00085` Unitree Go2, `RB-UNI-B2` Unitree B2. Robotic arms: `09-017-00069` Unitree Z1, `RB-ARM-C3` C3 collaborative arm. Parts: `14-007-00339` joint actuator, `RB-GRP-010` gripper, `RB-BAT-050` battery pack. Prices in the test store are for testing only.

In the Shopify test company, steps 1 to 3 of the *Testing the Shopify connection* guide are done. Open **Settings > Sales channels**, choose **Test connection** to see it work, and start at step 4. To place orders in step 5 you use the test store's Shopify admin: you have been invited as a store administrator (an email from Shopify; accept it within 7 days and set up a passkey or two-step sign-in). Then open `https://admin.shopify.com/store/profitdoctor-dev`.

To try a fresh connection of your own, create a new test company in **Settings > Companies** (it starts empty) and follow every step.
