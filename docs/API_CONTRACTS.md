# API contracts

**Status: implemented locally; real Supabase integration is unverified.** The endpoints below use the same persisted workflow ID for execution and history. They are the initial unversioned HTTP API; a future breaking change requires a separate versioned route. See [first slice](FIRST_SLICE.md), [permissions](PERMISSION_MATRIX.md) and [execution](WORKFLOW_EXECUTION.md).

## Common boundary

JSON requests use the authenticated Supabase session. The server resolves the actor and exactly one active workspace; browser-supplied identity, workspace, plans, SQL and code are never accepted. Each response has `X-Correlation-ID` and `Cache-Control: private, no-store`. POST requires an exact same-origin `Origin`, JSON, at most 4096 bytes and a strictly validated body. The server verifies current grants, and database RLS applies to source projections. Stored request text is visible only to its owner; audit records do not contain it. The fixed server-only RPCs require the server secret; clients never receive it.

All errors have `{ "error": { "code": "...", "message": "...", "correlationId": "..." } }`; invalid input/cursors return 400, absent session 401, forbidden 403, invisible execution 404, idempotency conflict or unready result 409, rate limit 429, and unavailable dependency or failed response verification 503. Messages contain no SQL, credentials or result rows. Unimplemented endpoints, including the previously proposed `GET /api/demo`, are not available.

## Registration server action

`/register` submits email, password and password confirmation through a server action. Validation requires a valid email, matching passwords, at least eight characters and at most 72 UTF-8 bytes. The server checks the service-only `wi_registration_ready()` RPC before calling Supabase Auth; missing or disabled provisioning fails closed. The database trigger creates workspace and owner membership atomically with an Auth insert. Once a signup is attempted, provider success, duplicate responses and uncertain outcomes produce the same generic public message; no signup session is persisted in that step. The server logs only fixed diagnostic messages. Direct Auth sign-up must remain disabled until the trigger has been verified.

`GET /auth/confirm?token_hash=...&type=email&state=...` compares the random state sent in the signup email with an HttpOnly, SameSite=Lax browser cookie before exchanging the token hash using the cookie-backed server client. The link must open in the original browser within one hour; a successful exchange clears the state cookie. It accepts no redirect destination or extra parameters and returns a no-store redirect to a fixed sign-in success or failure state. It does not implement a PKCE `code` callback: the isolated project must use the documented token-hash email template in [README](../README.md). Real email delivery, template interpolation, session cookies and confirmation handling remain unverified on Supabase. No CSV upload API exists yet.

## `POST /api/workflows`

Requires analyst or explicitly granted admin with `intent.execute.read`, `orders.read` and `payments.read`; viewers cannot execute. Body: `{ "text": "Find orders with pending payments placed in the last seven days" }`, with 1–500 trimmed characters. `Idempotency-Key` is required: 16–128 characters from letters, numbers, `.`, `_`, `~`, `-`. A key is scoped to actor/workspace, stored as a SHA-256 digest, and bound to the stored request text; reuse with different text gives 409. Identical reuse returns the persisted execution and does not run another attempt. Existing keys currently have no automatic expiry or cleanup.

The interpreter derives the action; unsupported or ambiguous text produces a persisted `needs_clarification` execution with `question` and no action. No automatic retry occurs. Successful execution returns the same shape as execution detail below after database verification and audit persistence. If a response is lost, use history/detail to recover; an idempotency key is not needed for retrieval. New submissions are limited to 30 per actor per minute.

## `GET /api/executions?scope=mine|shared|workspace&limit=20&cursor=...`

Returns `{ "items": [{ "workflowId": "uuid", "status": "succeeded", "createdAt": "UTC timestamp", "updatedAt": "UTC timestamp", "requestText": "owner's request or null", "actionLabel": "Orders with pending payments or null" }], "nextCursor": null }`. Owner requests are visible to their owner only; other actors see sanitized shared/admin metadata. `mine` is the default for analysts/admins and `shared` for viewers. Shared access requires `history.read.shared` and the workflow's explicit workspace-visibility flag; workspace-wide access requires admin plus `history.read.workspace`. Page size is 1–100, sorted by creation time and ID descending. The HMAC-protected cursor is actor/workspace/scope-bound and expires after 30 minutes. Access, including empty lists, is audited.

## `GET /api/executions/{id}`

Returns persisted status, action label, owner-only `requestText`, clarification `question`, safe `errorCode`, timestamps, `dateRange: {start, endExclusive, timezone}`, `clock: {mode, businessDate}`, `steps: [{stepId, status}]`, `verification`, and `result`. For a successful execution, only its owner with current `orders.read` and `payments.read` receives a freshly queried first result page; others receive `result: null`. Cross-workspace or invisible records return 404. Reading can reconcile an expired claim as a failed read, without restarting it.

## `GET /api/executions/{id}/results?cursor=...`

Owner plus current order/payment grants is required. Returns `{workflowId, status, ...result}`. A result has `rows`, `nextCursor`, `matchingOrders`, `dataCoverage`, `source` and `verification`. Each row has `orderId`, `orderDate`, `orderStatus`, decimal-string order `total`, order `currency`, `paymentStatus: "pending"`, and `customer` (name or null when missing/not permitted). `dataCoverage` is null when unavailable and otherwise contains observed orders/payment coverage from the import report. Verification checks the fixed query path and response shape, date bounds, ordering and duplicate IDs; it is not independent proof of data completeness.

The existing database RPC computes `pendingTotals` and `pendingPaymentAmount` using order currency, but the source does not establish payment currency. The server strips both fields from all workflow and result responses; the UI does not display them. Database migrations and RPC definitions are unchanged. Do not expose the RPCs or their payment totals directly to users; restore them only after the source contract is verified or the calculation is corrected.

Results pages contain at most 100 orders, sorted `(order_date DESC, order_id DESC)`. An opaque random cursor is stored server-side, expires after 30 minutes and is bound to workflow and actor. Every page rechecks permission and writes an audit event before return. Pages and summaries are fresh reads, not a snapshot, so data can change. Decimal strings are never converted to floating point. The default demo window is 2026-11-24 through 2026-11-30 inclusive, represented as `[2026-11-24, 2026-12-01)` in business timezone `Asia/Kolkata`. Source timestamp timezone remains unknown.
