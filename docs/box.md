# Box register source

Both factories in `src/box.ts` return a `RegisterSource`. Use `readRegister()` for renewals and the optional budget from one read. The existing `readUpcoming()` method returns the renewal notices.

```ts
createBoxSource(options: {
  connectionId: string;
  fileId: string;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}): RegisterSource

createFixtureSource(options?: { path?: string | URL }): RegisterSource
```

## Demo register

Use [the bundled register](../fixtures/accounts.json) for local runs or upload the same JSON to a fictional demo Box account. It records a $14.99 USD Movie Club renewal on **2026-11-29**. Use **2026-11-25** as the demo's current date to put that charge four days out. The source reads the register on every call. The application applies the reminder window.

The register contains an `accounts` array. Each account has a stable `id` and a `renewals` array. Each renewal needs its own stable `id`, `service`, `amountMinor`, `currency`, and `renewalDate`. Add `cancellationCutoffDate` when known. Amounts are nonnegative integers in the currency's minor unit. Dates use `YYYY-MM-DD`.

Keep account and renewal IDs when correcting a row or changing a display name. Give every new charge a new renewal ID within its account, even when service, amount, and date match another charge. IDs use ASCII letters, digits, hyphens, and underscores. The adapter joins both IDs with a colon to form the occurrence ID. Duplicate account IDs, duplicate renewal IDs within an account, and malformed rows reject the read. Evidence references identify the original file and the occurrence within it.

The fixture factory defaults to the bundled file, resolved relative to the module. Pass a filesystem path or file URL to read another local register. Run the offline adapter tests with `bun test tests/box.test.ts`.

## Optional budget

Add a top-level `budget` object alongside `accounts`. Keep `accounts` in the file, even if its value is an empty array.

```json
{
  "currency": "USD",
  "month": "2026-11",
  "transactions": [
    { "id": "shop-1", "date": "2026-11-25", "payee": "Corner Market", "outflowMinor": 5840, "categoryId": "groceries" }
  ],
  "categories": [
    { "id": "groceries", "name": "Groceries", "availableMinor": -2345 }
  ]
}
```

The example is the value of `budget`. Dates use `YYYY-MM-DD` and the snapshot month uses `YYYY-MM`. Use stable IDs. Outflows are positive for purchases and negative for credits. Use `null` for an uncategorized transaction. A negative category balance is the amount overspent. Both monetary fields are integers in the currency's minor unit. Julius rejects a malformed budget and leaves saved check-ins intact. Omit `budget` to keep the renewal-only flow.

## Sprite download

From an authorized Sprite, use your Box connector ID and the numeric ID of the uploaded file. The adapter issues this GET, with Sprites providing credential injection. The Box connector detail page shows the gateway base URL and an API usage example. [Fly.io gateway docs](https://docs.fly.io/sprites/concepts/connectors) · [Fly.io Box connector](https://fly.io/sprites/ecosystem/#use-sprites-with-box)

```text
https://api.sprites.dev/v1/gateway/box/<connection_id>/2.0/files/<file_id>/content
```

The adapter accepts a complete HTTP 200 response from the gateway. If the gateway returns Box's HTTP 302, it reads the `Location` header and makes one separate GET to an HTTPS `boxcloud.com` subdomain. Both requests omit cookies and authorization headers. The signed URL is used only for the download. Failed requests and invalid registers reject the read. Local runs select the fixture factory explicitly. [Box file download guide](https://developer.box.com/guides/downloads/file) · [Box download domains](https://support.box.com/hc/en-us/articles/360043696434-Configuring-A-Firewall-For-Box-Applications-and-Services)
