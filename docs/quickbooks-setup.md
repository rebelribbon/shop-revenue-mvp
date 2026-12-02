# QuickBooks connector activation

The prepared connector performs owner-only OAuth authorization, verifies the connected company, encrypts rotating tokens, checks access, and revokes access on disconnect. It does not export invoices, payments, or customers. No Intuit credentials are configured in production yet.

1. Create the Shop Revenue app at https://developer.intuit.com/ and choose the QuickBooks Online Accounting scope (`com.intuit.quickbooks.accounting`). Do not enable the Payments scope for this connector.
2. Register `https://www.shoprevenue.app/quickbooks/callback` as the production redirect URI. Use the exact preview origin plus `/quickbooks/callback` for the sandbox app.
3. Add `QUICKBOOKS_CLIENT_ID` and `QUICKBOOKS_CLIENT_SECRET` to the appropriate encrypted deployment environment. Set `QUICKBOOKS_ENVIRONMENT=sandbox` for sandbox testing and `production` for live. Use separate app credentials. Never paste secrets into chat, source control, screenshots, or logs.
4. Complete Intuit's production activation requirements before enabling live credentials. Redeploy, then the shop owner opens Settings → Billing & payments → QuickBooks connection and chooses Connect to QuickBooks.
5. Test cancellation, expired and replayed callback links, connection checks, token rotation, disconnect, and reconnect against the actual sandbox company. Unit tests use a mock provider; they do not prove Intuit activation or live API access.
6. Before accounting sync is released, verify customer/item/income-account/payment-account and sales-tax mappings with a real sandbox company. Implement provider request IDs and a durable per-document export ledger; test retries, refunds, voids, deposits, partial approvals and totals against the bookkeeper's expected results. Do not represent the connector alone as accounting sync.

References: [OAuth setup](https://static.developer.intuit.com/output_html/qbo/docs/develop/authentication-and-authorization/oauth-2.0.html), [token rotation](https://static.developer.intuit.com/output_html/qbo/docs/develop/authentication-and-authorization/faq.html), [CompanyInfo request](https://static.developer.intuit.com/output_html/qbo/docs/get-started/start-developing-your-app.html).
