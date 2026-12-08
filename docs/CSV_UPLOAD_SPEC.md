# CSV import contract v1.0.0

**Status: the three-file contract below has synthetic test fixtures only; its upload pipeline is not implemented.** A separate locally implemented single-file flat-commerce path is described in [README](../README.md) and ADR-030; it does not implement this three-file contract. The machine-readable field and limit contract is [v1.json](../contracts/csv-import/v1.json); [fixtures and a test-only reference oracle](../tests/fixtures/csv-import/v1) exercise examples. This contract is distinct from the unchanged administrator importer and its full-dataset manifest. See [dataset assessment](DATASET.md), [data dictionary](DATA_DICTIONARY.md), [schema](DATABASE_SCHEMA.md), [permissions](PERMISSION_MATRIX.md) and ADR-029 in [decisions](DECISIONS.md).

## Files and columns

One import requires exactly `customers.csv`, `orders.csv` and `payments.csv`; matching is case-sensitive. Each must be UTF-8 (an optional UTF-8 BOM is allowed), with a header and comma-separated fields using standard double-quote escaping; quoted commas and line breaks are allowed. Accept LF or CRLF line endings. Header names are exact and case-sensitive; column order is flexible. Reject missing required, duplicate, empty or unknown headers, unexpected files, malformed quoting, invalid UTF-8, NUL characters and inconsistent field counts. Do not construct SQL from headers.

| File            | Required columns                                                                                | Optional known columns                                                              |
| --------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `customers.csv` | `customer_id` text, `name` text                                                                 | `email`, `city`, `state`, `segment` text; `created_at` date                         |
| `orders.csv`    | `order_id`, `customer_id`, `status`, `currency` text; `order_date` date; `total_amount` decimal | `channel` text; `subtotal`, `discount_amount`, `shipping_fee`, `tax_amount` decimal |
| `payments.csv`  | `payment_id`, `order_id`, `status` text; `amount` decimal                                       | `method` text; `paid_at` date                                                       |

Required fields must be present and contain a non-whitespace value. Optional columns may be omitted; an empty optional field represents a missing value, not zero or an invented value. Preserve nonempty source text exactly: do not silently trim identifiers or case-fold status values. Matching keys and references is exact. Reject a blank row as an inconsistent record. Individual header-only files are permitted, but the combined import must contain at least one data record. Reject three header-only files with `EMPTY_IMPORT`; they cannot become an active dataset or consume the initial-import opportunity.

Only the following case-sensitive source status values are supported in v1:

- Orders: `cancelled`, `delivered`, `processing`, `returned`, `shipped`.
- Payments: `captured`, `failed`, `pending`, `refunded`.

These are values observed and documented for the supplied source, not a universal status taxonomy. An unsupported value is rejected with a safe error. An order status is not a payment status: `pending` is not an order status in this contract.

### Dates, timestamps and money

Dates are strict, valid `YYYY-MM-DD` calendar dates. The source dictionary declares `customers.created_at`, `orders.order_date` and `payments.paid_at` as dates; v1 does not accept timestamp values in those date fields. Their original text must not be assigned a timezone. `paid_at` is optional and its business meaning for pending or failed payments remains unverified; coverage is not a claim that payment occurred. The application's Asia/Kolkata business timezone and demo clock do not define the source timezone.

Decimals are nonnegative ASCII base-10 strings matching `^[0-9]+(?:\.[0-9]+)?$`; reject signs, exponent notation, NaN, Infinity, separators and whitespace. Keep their exact decimal value, never parse through binary floating point or silently round; enforce the eventual PostgreSQL numeric representability limit before promotion. Preserve nulls, not fabricated zeroes. Payment currency is not supplied and must not be inferred from an order. Multiple payments per order and amounts different from the order total are permitted: matching values in the original snapshot do not establish a general rule. Refund/payment inconsistencies must not be silently corrected; refunds are outside this three-file import.

The current business projections persist customer ID/name; order ID/customer ID/date/status/total/currency; and payment ID/order ID/status/amount. Other accepted source fields can support preview or validation and, for `paid_at`, coverage; they are not currently business projections. The future UI must disclose this limitation before confirmation. Exact original CSV bytes are deleted after a successful promotion as specified below; do not imply that optional source values can later be reconstructed from fingerprints.

## Bounds and validation

Approved limits are **5 MiB (5,242,880 bytes) per file**, **15 MiB (15,728,640 bytes) total original file bytes**, **10,000 data records per file**, and **256 KiB (262,144 bytes) per upload chunk**. Limits are inclusive; reject excess before unbounded buffering, parsing or storage. Header rows do not count as data records. Resource bounds, request limits and runtime performance remain to be tested on the selected hosting platform.

Validate the three files together before promotion:

1. Check file set, byte/record bounds, encoding, CSV syntax, headers, field counts and field types.
2. Reject duplicate `customer_id`, `order_id` or `payment_id` within their respective files. IDs are compared exactly; duplicate rows are not silently discarded or merged.
3. Each order's `customer_id` must exist in the uploaded customers; each payment's `order_id` must exist in the uploaded orders. Relationships cannot resolve against another workspace or pre-existing business data.
4. Report validation errors without promoting any records. For record errors include only the fixed filename, **1-based physical starting line** and a stable rule code; never echo source cell values in errors or logs. File-level errors may omit the line.
5. Return at most 100 error entries and include a total count when known plus an explicit truncation flag. Display at most 20 escaped preview rows per file, only to the submitting actor after rechecking `workspace.manage` and the applicable `customers.read`, `orders.read` and `payments.read` permissions. Limits apply even when errors occur early.

Nonempty optional text is source data, not a promised unique key: observed unique email values in the original snapshot do not establish a universal email-uniqueness rule. Do not reject payments solely because their amounts differ from the linked order. Validation failures retain safe rule codes and counts; invalid source bytes are restricted temporary staging, not a successful import.

## Lifecycle, authorization and recovery

The approved design is `uploading → validating → ready → promoting → completed`, with `failed` and `expired` outcomes. `uploading` and `validating` may fail or expire; `ready` may expire or move to promotion; a promotion may be marked failed only after rollback is established. A failed or expired import is not confirmable; start a new import for corrected files. An upload begins only after verifying the server session, exactly one active workspace and `workspace.manage`. Browser input never supplies a trusted actor ID, workspace ID, SQL or table name. Stage privately under the server-derived workspace and import ID, and fingerprint the exact three files plus contract version. An abandoned upload expires 24 hours after creation; a valid preview expires 24 hours after it becomes ready, using database time. The confirmation must refer to the stored preview, not browser-modified rows.

Before promotion, recheck active membership, `workspace.manage` and applicable preview/data permissions. In the promotion transaction, before checking workspace emptiness or writing import/business records, acquire the same transaction-scoped advisory lock as `scripts/import-dataset.py`:

```sql
select pg_advisory_xact_lock(hashtextextended('webintentos-import:' || workspace_id::text, 0));
```

Here `workspace_id` is the server-derived UUID, cast to its canonical PostgreSQL text representation. The administrator importer hashes the identical `webintentos-import:<canonical UUID>` string with seed `0` and takes that lock immediately after `BEGIN`, before workspace and import checks. The browser path must use this same advisory lock identity and acquire it before its emptiness checks and any conflicting workspace/import/business locks or writes, holding it until commit or rollback. Use `READ COMMITTED` so the emptiness checks after a waiting lock see the preceding import's commit; do not rely on a snapshot taken before the wait. A separate workspace row lock is not a substitute. After taking the advisory lock, reject an active dataset, a prior legacy committed import or any existing customer, order or payment records. Customer, order and payment inserts, dataset metadata, completed import status and audit must commit in one transaction; any failure, including audit failure, rolls all of them back. Dataset replacement and versioning are out of scope. Contract tests check the required lock identity and administrator SQL ordering, but only a future disposable PostgreSQL concurrency test can establish actual cross-path exclusion and deadlock behavior.

Use scoped idempotency keys and a content fingerprint. A repeated import-creation key with the same request returns the existing import; a changed request conflicts. A repeated chunk at the same index is accepted only if its bytes match; changed bytes conflict. A repeated confirmation bound to the same actor, workspace, import and fingerprint returns its existing status/outcome; reuse with different content conflicts. Status and history remain retrievable without the original idempotency key. After a timeout, reconcile persisted state and do not blindly retry an uncertain promotion. Read-only validation can resume only after its prior attempt is fenced. Database time, not the business clock, governs expiry and recovery.

## Retention and audit

As part of successful transactional promotion, delete the uploaded original CSV bytes and any duplicate raw staging copies, so completion cannot commit while database staging retains those bytes. This is logical deletion, not a guarantee of immediate physical erasure from database storage, write-ahead logs or backups; their retention is a separate operational policy. Retain filenames, byte sizes, fingerprints, import metadata, validation summaries, record counts and audit events. These retained fingerprints do not reproduce the original files. Failed and abandoned raw chunks may be retained temporarily for troubleshooting, but an authorized cleanup mechanism must delete expired raw staging using database-time expiry; access remains restricted. Expiry must deny further confirmation even if cleanup is delayed. No cleanup mechanism is implemented yet.

Do not automatically apply the 90-day demo audit/history policy to import metadata. A separate metadata retention and deletion policy and cleanup schedule remain to be defined. The original source files on the uploader's device are never modified. Preview/result reads and confirmation must recheck authorization; audit records exclude raw rows, credentials and prompts. Private staging relies on restricted schema/function privileges, not an unverified claim of RLS.

## Implementation and open questions

The approved next implementation would use fixed server handlers and a new migration; the administrator CLI remains a separate trusted mechanism and must not become a browser endpoint. Existing workflow coverage reads the administrator import report and needs an explicitly tested bridge for browser imports. The future production TypeScript parser must independently pass the shared malformed-quoting fixture and valid quoted-field cases; the test-only oracle is not production parsing code. No upload or database change is implemented in Phase 1A.

Unresolved: source payment currency/units, the meaning of `paid_at`, exact hosted request/runtime limits, import-metadata retention, cleanup scheduling and hosted Supabase authorization/transaction behavior. Do not claim PostgreSQL 17.12 or hosted integration verification. Unrecognized statuses require a future versioned contract or explicit mapping; they must not be guessed.

## Generic CSV datasets (local implementation, not yet database-verified)

A separate general-purpose upload accepts one UTF-8 CSV, with unique nonempty original header names, up to 1 MiB, 10,000 data rows and 100 columns. It preserves values as strings: unquoted empty fields are null and quoted empty strings remain text. Column types are inferred for display only. Duplicate rows are reported and retained. The server stages a preview for 24 hours; an administrator with `workspace.manage` confirms it. A transaction rechecks membership and permission and creates a workspace-owned dataset, rows and audit event together. Repeat confirmations and exact duplicate content reuse the dataset. Workspace members need `orders.read` or `workspace.manage` to read it. The list shows the latest 50 datasets. Generic datasets do not feed the commerce analytics actions; the existing commerce importer remains separate.

Migration 009, its security model and end-to-end persistence require execution and verification on an approved isolated database before use. Expired previews are removed on the next preview in their workspace; scheduled cleanup remains outstanding.
