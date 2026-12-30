# Taking a courier live

Every courier runs in demo until its API keys are set on the server. Set **all** the keys for a courier and restart the app, and it books live. Nothing else changes: the screens, rates, scorecards and WhatsApp groups stay the same.

| Courier | Keys to set on Azure | What the courier gives you |
|---|---|---|
| Delhivery | `DELHIVERY_API_TOKEN` | API token from the Delhivery One panel |
| Xpressbees | `XPRESSBEES_EMAIL`, `XPRESSBEES_PASSWORD` | The API login of the Xpressbees account |
| Shadowfax | `SHADOWFAX_API_TOKEN` | API token from the Shadowfax 360 portal (Resources) |
| Ekart | `EKART_CLIENT_ID`, `EKART_USERNAME`, `EKART_PASSWORD` | Client id and API login from the Ekart team |
| Blue Dart | `BLUEDART_CLIENT_ID`, `BLUEDART_CLIENT_SECRET`, `BLUEDART_LOGIN_ID`, `BLUEDART_LICENCE_KEY`, `BLUEDART_CUSTOMER_CODE` | API gateway app keys, plus the account login id, licence key and customer code |
| Amazon Shipping | `AMAZON_SHIPPING_CLIENT_ID`, `AMAZON_SHIPPING_CLIENT_SECRET`, `AMAZON_SHIPPING_REFRESH_TOKEN` | The app's client id and secret, and the refresh token from authorising it |

Blitz and Pikndel (same-day local) stay in demo: their APIs are shared only with partners, so their live connection is written once they share it.

## Before the first real parcel

1. **Get test keys first**, if the courier has a test system, and set the courier's `*_BASE_URL` to it (for example `SHADOWFAX_BASE_URL`).
2. **Check the field names** against the API document the courier shares at onboarding. Each courier's fields are in one file, `apps/api/src/couriers/live/<courier>.adapter.ts`. The connections were built from the couriers' published API guides, but couriers change fields per account, so expect small changes.
3. **Load the contract rate card**, so quotes use the agreed rates.
4. **Restart, then check the connection.** On the Couriers screen the morning connection check shows "API login works", or the courier's own error.
5. **Book one test parcel** to our own warehouse address, check the label and the first tracking scan, then cancel it.

## Safe by design

- A booking is sent once and never retried, so a slow answer cannot create two AWBs. If the courier does not answer, booking stops and a case asks a person to check the courier's panel.
- If a courier refuses a booking, the reason is shown in plain words and the next courier is offered.
- With `GO_LIVE=true`, a courier without its keys is never offered, so a real order never gets a demo AWB.
