# NovaMart dataset assessment

Inspected 2026-12-01 at `/Users/jay/Desktop/WebIntentos_Demo_Dataset` without changing or importing the source. The supplied README says the data is fictional, locally generated and intended for demos. Treat customer-like fields as potentially sensitive in handling anyway. Counts below were computed from the CSVs and match `manifest.json`; no raw records are reproduced here.

## Inventory and columns

| File | Rows | Columns |
|---|---:|---|
| customers.csv | 300 | customer_id, name, email, city, state, segment, created_at |
| products.csv | 84 | product_id, name, category, sku, unit_price, cost_price, active |
| orders.csv | 1,200 | order_id, customer_id, order_date, status, channel, subtotal, discount_amount, shipping_fee, tax_amount, total_amount, currency |
| order_items.csv | 3,024 | order_item_id, order_id, product_id, quantity, unit_price, line_total |
| payments.csv | 1,200 | payment_id, order_id, method, amount, status, paid_at |
| shipments.csv | 1,085 | shipment_id, order_id, carrier, tracking_number, shipped_at, delivered_at, status |
| tracking_events.csv | 2,170 | event_id, shipment_id, event_time, event_type, location, description |
| refunds.csv | 52 | refund_id, order_id, amount, reason, status, requested_at, processed_at |
| support_tickets.csv | 165 | ticket_id, customer_id, order_id, created_at, category, priority, status, subject |
| inventory.csv | 84 | product_id, warehouse_id, on_hand, reserved, reorder_level, updated_at |
| scenarios.csv | 10 | scenario_id, scenario_type, description, entity_ids |
| approval_requests.csv | 3 | approval_id, action_type, entity_id, requested_by, amount, reason, status, created_at, approved_by, approved_at, executed_at |
| investigations.csv | 6 | investigation_id, user_query, title, intent, created_at, status, result_summary, layout_key |

Other files: `README.md` describes provenance, joins, intended demonstrations and safety; `manifest.json` contains table dictionaries, counts and seed 42; `query_catalog.json` provides 10 illustrative intents, including one approval-required refund example; `schema.sql` is a proposed PostgreSQL schema, not an installed migration. The schema declares date, timestamp, numeric, integer and boolean types as well as foreign keys; these types have not been exhaustively validated against every CSV value. No other files were present in the inspected directory.

## Relationships and checks

The supplied schema declares customers → orders → order_items ← products; orders → payments, shipments, refunds and support tickets; shipments → tracking_events; customers → support tickets; products → inventory. Inventory has a composite product/warehouse key. Scenario entity IDs and approval entity IDs are not declared foreign keys; approval requests and investigations are demo workflow records, not proof of real actions.

All 10 declared foreign-key paths were checked against the CSVs and had zero missing referenced IDs. Ticket customer IDs agreed with their linked orders. The IDs profiled as primary keys were unique; inventory product IDs were unique in this snapshot, so its composite keys are unique. Customer emails, product SKUs and shipment tracking numbers had no duplicate nonempty values. There are 296 distinct order customers, 1,200 distinct order IDs in order items and payments, 1,085 in shipments, and 84 products in both items and inventory. These observed cardinalities are not future constraints.

Using decimal arithmetic, all order totals matched subtotal minus discount plus shipping and tax; all item line totals matched quantity times unit price; all order subtotals matched summed item lines; all payment amounts matched their order totals. These are selected checks, not a comprehensive financial or semantic audit.

## Missing data and caveats

- `refunds.processed_at` is empty in all 52 rows, including all 22 marked `processed`. The other 30 are 15 `approved` and 15 `pending_approval`. Processing-time analysis cannot be trusted without a source or documented remediation.
- `shipments.delivered_at` is empty for 124 rows, all in transit; all 961 marked delivered have a date. Null is consistent with the status in this check, not proof of correct timing.
- All 10 `scenarios.entity_ids` are empty. All three approval rows are pending and have empty `approved_by`, `approved_at` and `executed_at`; two have empty `amount`. These may be expected for pending or non-monetary examples, but action-specific validation remains necessary. All other CSV columns have no blank fields.
- All 1,200 orders use INR. Payment statuses are 1,033 captured, 68 pending, 47 failed and 52 refunded. `paid_at` is populated even for pending and failed records; its meaning needs confirmation before time-based payment metrics.
- Orders span 2025-09-07 to 2026-11-30; payment dates have the same range. Shipment dates span 2025-09-10 to 2026-12-03, including dates after the inspection date. Relative-period and transit metrics need a clear as-of date and future-date policy.
- The dataset README proposes captured payments minus processed refunds as a demo net metric, but the 52 refunded payments have a distinct `refunded` status, and the available status/time data do not by themselves establish a complete accounting ledger. Do not subtract refunds blindly or claim a financial definition until inclusion, timing and potential double counting are resolved.
- Supplied `schema.sql` leaves many fields nullable and does not establish production authorization, RLS, comprehensive constraints, or audit integrity. It must not be imported as a finished design. The source README's import suggestions are not authorization to import now.

## Supported candidates and limitations

The records can support scoped order filtering; product and customer summaries; payment-status analysis; inventory and reorder views; shipment/tracking and carrier analysis; refund and support queues; and aggregated analytics or reports. Exports would be a new application capability requiring authorization and data-minimization rules, not a supplied dataset feature. Comparisons and date-based metrics need explicit filters and definitions; no diagnosis of a payment failure is guaranteed by the available payment columns. Sensitive refunds, cancellation and inventory changes should be simulated only with explicit approval and auditing. Existing approval/investigation rows are examples, not executable instructions.

Before import, agree ownership/access and source-of-truth rules; validate types, dates, status consistency and complete keys; resolve or explicitly surface quality issues; define financial and timezone semantics; create reproducible transformations on working copies; and test migrations and authorization. The original files remain untouched and outside the repository.

## Deep validation, 2026-12-01

The [data dictionary](DATA_DICTIONARY.md) lists every CSV column, source-declared type, key, relationship and blank count. The dataset directory contains exactly the 13 CSVs above plus `schema.sql`, `manifest.json`, `query_catalog.json` and `README.md`; both JSON files parse successfully and manifest row counts and column order match the CSVs. SQL was inspected as text, not executed against PostgreSQL. CSV was parsed with Python's standard CSV parser. All rows have the expected column count and headers match the SQL declaration in order; there are zero duplicate complete records, zero duplicate declared single-column primary keys or declared unique values, and the inventory composite key is unique. Empty CSV fields were counted as blanks; whether a blank represents SQL NULL is an import decision.

All nonempty date, decimal, integer and boolean fields parsed under the inspection's standard-library checks; numeric fields tested as finite decimals. This is not a PostgreSQL import test or a complete business-validity audit. **93 of 93 populated `timestamptz` values have no offset:** inventory.updated_at (84), approval_requests.created_at (3), investigations.created_at (6). They parse as naive ISO timestamps; PostgreSQL can accept them but interprets them using the session timezone. Do not label them UTC, and do not import as instants until the source timezone is established; quarantine or exclude those fields meanwhile. Empty approval timestamps are not included in the 93.

Additional selected cross-field checks: no negative values in order amounts, item quantities/prices/totals, product prices/costs, payment/refund amounts or inventory counts; all item quantities are positive; no refund exceeds its order total and no reserved quantity exceeds on-hand. Zero payment-before-order, shipment-before-order, delivery-before-shipment, refund-request-before-order, ticket-before-order or tracking-after-delivery cases were found. **Eight tracking events precede their associated shipment date.** On the inspection date, 3 shipment dates, 20 delivery dates, 23 tracking-event dates and 7 support-ticket creation dates were later than 2026-12-01; some are future-dated rather than logically impossible in a synthetic dataset, but require explicit as-of filtering. `delivered_at` extends to 2026-12-09. Date ranges and counts are snapshot observations, not permanent constraints.

### Investigation of processed refunds

All 52 refund `processed_at` fields are blank, including the 22 marked processed. Every one of the 52 linked payments has status `refunded`, even for the 15 refunds awaiting approval and the 15 merely approved. The supplied schema, README, manifest and query catalog supply no processing timestamps or rules from which the 22 dates can be reliably recovered. A payment's `paid_at` and refund's `requested_at` are not evidence of processing time; inferring or fabricating one would misstate the data. Preserve missingness and flag the conflict; resolve with the dataset owner or replace the synthetic fixture through an approved, documented process. Avoid processed-refund timing and refund lifecycle or net-revenue claims until resolved.

### Metrics: suitability

- Candidate counts and lists: orders by recorded order status/date, pending **payment** orders, product quantities, customer order counts, low-stock comparisons, current refund/ticket statuses. Define status scope and as-of date. Historical snapshots cannot be reconstructed from only current status.
- Candidate delivery durations use only dates that pass chronology and future-date rules, with excluded counts and denominator disclosed. Do not treat erroneous tracking events as reliable transit history.
- Order value and captured-payment sums can be calculated under explicit status, date and currency filters, but must be labeled as operational aggregates, not audited revenue. Payments have no currency column, and the available documentation does not establish whether a payment's amount is denominated in its order's currency. Verify that relationship before relying on the application's order-currency payment totals. Sales by product must say whether cancelled/returned orders are excluded. `paid_at` is populated on failed and pending payments, so it is not necessarily a payment settlement time.
- Unsupported or unreliable: actual payment-failure causes (no reason field); true historical state or order timestamps (order dates only); processed refund dates, accurate refund lifecycle, net revenue and refund processing time; historical stock movement; profitability without a stated cost/time policy; definitive event timelines affected by chronology errors; and a complete report/export or approval execution capability from static source files.

### Recommended table and import plan

Do not import yet. For the first slice, create minimal versioned schema and load only required `orders` and `payments` fields plus server-assigned workspace scoping; add `customers` only if a chosen FK design truly needs it, or stage and validate source FKs before projecting the slice. Source keys are not tenant keys. For later approved slices, the operational CSVs `customers`, `products`, `orders`, `order_items`, `payments`, `shipments`, `tracking_events`, `refunds`, `support_tickets` and `inventory` are candidates for relational tables with migrations and appropriate checks. Map dependencies in source order: customers/products → orders → items/payments/shipments/refunds/tickets → tracking events; inventory follows products.

Keep `scenarios` and `query_catalog.json` as reference/test-fixture inputs only when needed, not authoritative live workflow rows. Do not import `approval_requests` or `investigations` as real authorization, audit or execution history; fresh application-owned history must be generated by actual execution. `manifest.json` is ingestion metadata, README is context, and `schema.sql` is reference rather than an executable migration. If demo UI later needs these examples, expose them as clearly labeled, non-executable fixtures under a separately reviewed plan.

On approval: take a read-only snapshot/checksums, validate all files into a restricted staging area, enforce types, keys, relationships and semantic checks, assign workspace explicitly, quarantine failures with counts and no raw values in logs, and apply a documented timezone/quality policy. Load transactionally in dependency order with reproducible versioned transformations, compare source/staged/loaded counts, test grants and RLS, and record import provenance. Do not alter the originals, silently coerce ambiguous timestamps, or commit raw data. Decide how to handle the missing refund dates and status conflicts before including refunds.


## Milestone 2 local preflight

A new read-only validation pass is recorded in [dataset-preflight.json](../reports/dataset-preflight.json); it lists source hashes and non-sensitive row references rather than source records. A staged transactional order/payment import tool has been written and exercised only with synthetic data. It has not imported the external dataset or connected to Supabase. Original timestamps and refund/payment inconsistencies remain unchanged; timestamps without offsets are identified for field quarantine.
