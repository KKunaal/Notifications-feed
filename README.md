# Currencycloud console

A small web console for the PhonePe Cross Border Connector flows on Currencycloud (CC): merchant sub-accounts, balances,
merchant → house transfers, home sweeps with SWIFT status, inbound funds with accept/reject, one event feed, an API log and an
open notification bell that records CC webhooks.

React (Vite, TypeScript) in the browser; a thin Node backend (`server/`, Node core only) that signs in to CC and proxies an
allowlisted set of CC calls. The same handlers run under `npm run dev`, `npm start` and Vercel (`api/`).

## Pages

| Page | What it does | Main CC APIs |
| --- | --- | --- |
| Sign in | Login ID + API key. Required for everything except notifications. | `POST /v2/authenticate/api`, `GET /v2/accounts/current`, `GET /v2/contacts/current` |
| Accounts | House account and merchant sub-accounts; **New merchant sub-account** creates the account and its contact (idempotent on `your_reference = cbc_acct_<reference>`); funding details per account. | `POST /v2/accounts/find`, `POST /v2/accounts/create`, `POST /v2/contacts/create`, `GET /v2/funding_accounts/find` |
| Balances | House balances per currency and merchant sub-account balances. Available = balance − pending debits. Each merchant balance has a **To house** action that moves any amount up to the available balance to the PhonePe house account. Outside production, one **Add funds (demo)** button at the top emulates a buyer payment: pick the merchant, currency, amount and buyer details (name, reference, address, country, account number, routing code). A **Demo top-ups** table tracks each one (Sent → Pending credit → Credited) and refreshes balances once credited. | `GET /v2/balances/find`, `GET /v2/transactions/find`, `GET /v2/funding_accounts/find`, `POST /v2/demo/funding/create`, `POST /v2/transfers/create` |
| Home sweep | Every currency sweeps to the same India (IN) payee: one settlement bank account, shown once at the top. Currencycloud keeps one beneficiary record per currency, so if a currency has no record yet, the first sweep registers one with the same bank details. One click per currency pays the whole sweepable house balance. Each sweep shows payment status and SWIFT status (UETR, gpi tracking). | `POST /v2/beneficiaries/find`, `POST /v2/beneficiaries/create`, `POST /v2/payments/create`, `GET /v2/payments/find`, `GET /v2/payments/{id}/tracking_info`, `GET /v2/payments/{id}/submission_info` |
| Inbound funds | Collections with status (Pending credit, Credited, Rejected), merchant filter, sender details, **Accept / Reject** for pending funds and a demo **Simulate inbound** button. Each credited merchant fund has **Transfer to house**, which moves exactly that fund's amount; afterwards the row shows the transfer's status (To house · Pending / Completed). | `GET /v2/transactions/find`, `GET /v2/funding_transactions/{id}`, `PUT /v2/collections_screening/{id}/complete`, `POST /v2/demo/funding/create`, `POST /v2/transfers/create`, `GET /v2/transfers/find` |
| Event feed | Transfers, inbound funds and home sweeps in one timeline, filterable by merchant and type; sweeps include SWIFT status. | the list calls above |
| API log | Every CC call made by this browser tab: method, path, payload, HTTP status, time taken and response. | — |
| Bell (top right, also on the sign-in page) | Unread count of CC webhooks and a paginated drop-down list. Open to everyone. | none (reads `/api/notifications`) |

Request keys follow the CBC format and go into `unique_request_id`: `cbc_th_TR-…`
(merchant balance → house), `cbc_th_<inbound fund reference>` (one credited fund → house, so each fund moves at most once)
and `cbc_st_HS-<CCY>-…` (home sweep). Repeating a request with the same key cannot pay twice.

## Notifications

Point CC push notifications at `https://<host>/api/notifications`. The endpoint is intentionally public:

- `POST` stores the raw body (max 8 KB). Exact repeats are de-duplicated.
- `GET ?page=1&per_page=10` returns the newest first. `GET ?view=index` returns only IDs and times; the bell uses it for the unread count.
- Read/unread state is kept per browser in `localStorage`; every notification counts as unread on a first visit.
- If CC signs webhooks with an `X-HMAC-Digest-SHA-512` header, set `CC_WEBHOOK_SECRET`; unsigned or mismatched posts are then rejected with 401.

```sh
curl -i https://<host>/api/notifications -H 'Content-Type: application/json' \
  --data '{"header":{"notification_type":"test"},"body":{"status":"ok"}}'
```

Anyone who knows the URL can post. Never send secrets, and rate-limit at the host before sharing it widely.

## Run locally

Node 20 or newer.

```sh
npm install
npm run dev                      # http://localhost:5173 against the CC demo (devapi.currencycloud.com)
npm run build && npm start       # production build on http://127.0.0.1:3000
```

Sign in with your CC demo login ID and API key. The key is sent once to start a CC session and is never stored; the CC
auth token lives only inside an encrypted cookie. Local runs also write a redacted journal of CC calls to
`logs/cc-YYYY-MM-DD.jsonl` and keep notifications in `data/notifications.json`.

### Offline demo with the fake Currencycloud

`test/fake-cc.js` emulates the CC endpoints the console uses, settles transfers and inbound funds after a short delay,
releases payouts with a UETR, and posts webhooks to the console.

```sh
# terminal 1: fake CC on :4010, webhooks to the dev server
FAKE_CC_PORT=4010 FAKE_TRACKING=1 NOTIFY_URL=http://localhost:5173/api/notifications node test/fake-cc.js
# terminal 2
CC_BASE_URL=http://127.0.0.1:4010 npm run dev
```

Sign in with `demo@example.com` and an API key of 64 `a` characters. For `npm start`, use `NOTIFY_URL=http://127.0.0.1:3000/api/notifications`.
`FAKE_SCREENING=0` makes inbound funds credit without waiting for accept/reject; `FAKE_TRACKING=1` returns SWIFT gpi
tracking (the real demo returns 403 for it).

## Tests

```sh
npm test          # unit and API tests (vitest)
npm run build     # type check + production build
npm run e2e       # browser run of every page against the fake CC (needs Google Chrome; add -- --headed to watch)
```

`npm run e2e` needs a fresh `npm run build`, and writes screenshots to `test-artifacts/`.

## Deploy on Vercel

Import the repository (framework preset Vite; `vercel.json` sets the build and security headers). Set these environment variables:

| Variable | Required | Purpose |
| --- | --- | --- |
| `SESSION_SECRET` | yes | 32+ random characters; encrypts the session cookie. Locally a random key is used per process. |
| `FEED_TOKEN` | yes | Fine-grained GitHub token for this repository with Contents read/write; notifications are committed to `docs/feed.json`. |
| `FEED_REPO` | if needed | `owner/repo`; defaults to Vercel's Git system variables. |
| `NODEJS_HELPERS` | with a webhook secret | Set to `0` so the webhook signature is checked on the raw body. Otherwise signed JSON posts fail with `raw_body_unavailable`. |
| `CC_WEBHOOK_SECRET` | no | Enables the HMAC check described above. |
| `CC_BASE_URL` | no | Default `https://devapi.currencycloud.com`. |
| `CC_TIMEOUT_MS` | no | Default `20000`. |
| `FEED_PATH`, `FEED_BRANCH`, `FEED_LIMIT` | no | Defaults `docs/feed.json`, the default branch, `100` entries (older ones stay in Git history). |

Local-only variables: `PORT` (3000), `HOST` (127.0.0.1), `CC_LOG_DIR` (`logs`; empty disables the journal),
`NOTIFICATIONS_FILE` (`data/notifications.json`). Commits that only touch `docs/feed.json` do not trigger a redeploy.

## Security notes

- The browser never sees the API key after sign-in or the CC auth token. Sessions use an AES-256-GCM sealed, HttpOnly,
  SameSite=Strict cookie, and every state-changing call needs the `x-ccx` header.
- `/api/cc` only forwards the operations listed in `server/allowlist.js`, with validated parameter names.
- CC locks an API user after 4 failed sign-ins in a row and ends idle sessions after about 30 minutes; the console then
  returns to the sign-in page.
- An API key that has been shared in chat, tickets or logs should be rotated in the CC portal.

## Currencycloud demo behaviour

- Collection screening (`PUT /v2/collections_screening/…`) returns 403 for most demo users, so inbound funds credit
  automatically. Accept/Reject is shown only while a fund is pending.
- `tracking_info` returns 403 on the demo; the SWIFT panel then falls back to `submission_info` (status, reference and
  the UETR read from the SWIFT message).
- The demo releases payouts in batches, usually 6–9 minutes after creation.

## Layout

```
api/          Vercel functions (session, cc, notifications) -> server/handlers.js
server/       handlers, CC client, allowlist, sealed sessions, notification stores, journal, local server
src/          React app: pages/, components/, lib/ (CC calls, formatting, keys, notifications)
test/         fake Currencycloud and the browser e2e
```
