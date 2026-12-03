# NovaMart source data dictionary

Source: external dataset as inspected 2026-12-01. CSV values are text on disk; types below are declared by the supplied `schema.sql`, not evidence of a deployed database. `blank` is the observed count, not a nullable constraint. PK columns are implicitly NOT NULL in PostgreSQL; all other columns are nullable in the supplied schema. Timestamps with no offset have unresolved timezone semantics. No source record values are included.

See [dataset assessment](DATASET.md) for relationships, quality checks, ingestion recommendations and file inventory.

## customers (300 rows)

| Column | Declared type | Source constraints / relationship | Blank |
|---|---|---|---:|
| `customer_id` | `text` | PK | 0 |
| `name` | `text` | — | 0 |
| `email` | `text` | unique | 0 |
| `city` | `text` | — | 0 |
| `state` | `text` | — | 0 |
| `segment` | `text` | — | 0 |
| `created_at` | `date` | — | 0 |

## products (84 rows)

| Column | Declared type | Source constraints / relationship | Blank |
|---|---|---|---:|
| `product_id` | `text` | PK | 0 |
| `name` | `text` | — | 0 |
| `category` | `text` | — | 0 |
| `sku` | `text` | unique | 0 |
| `unit_price` | `numeric` | — | 0 |
| `cost_price` | `numeric` | — | 0 |
| `active` | `boolean` | — | 0 |

## orders (1,200 rows)

| Column | Declared type | Source constraints / relationship | Blank |
|---|---|---|---:|
| `order_id` | `text` | PK | 0 |
| `customer_id` | `text` | FK → customers.customer_id | 0 |
| `order_date` | `date` | — | 0 |
| `status` | `text` | — | 0 |
| `channel` | `text` | — | 0 |
| `subtotal` | `numeric` | — | 0 |
| `discount_amount` | `numeric` | — | 0 |
| `shipping_fee` | `numeric` | — | 0 |
| `tax_amount` | `numeric` | — | 0 |
| `total_amount` | `numeric` | — | 0 |
| `currency` | `text` | — | 0 |

## order_items (3,024 rows)

| Column | Declared type | Source constraints / relationship | Blank |
|---|---|---|---:|
| `order_item_id` | `text` | PK | 0 |
| `order_id` | `text` | FK → orders.order_id | 0 |
| `product_id` | `text` | FK → products.product_id | 0 |
| `quantity` | `integer` | — | 0 |
| `unit_price` | `numeric` | — | 0 |
| `line_total` | `numeric` | — | 0 |

## payments (1,200 rows)

| Column | Declared type | Source constraints / relationship | Blank |
|---|---|---|---:|
| `payment_id` | `text` | PK | 0 |
| `order_id` | `text` | FK → orders.order_id | 0 |
| `method` | `text` | — | 0 |
| `amount` | `numeric` | — | 0 |
| `status` | `text` | — | 0 |
| `paid_at` | `date` | — | 0 |

## shipments (1,085 rows)

| Column | Declared type | Source constraints / relationship | Blank |
|---|---|---|---:|
| `shipment_id` | `text` | PK | 0 |
| `order_id` | `text` | FK → orders.order_id | 0 |
| `carrier` | `text` | — | 0 |
| `tracking_number` | `text` | unique | 0 |
| `shipped_at` | `date` | — | 0 |
| `delivered_at` | `date` | — | 124 |
| `status` | `text` | — | 0 |

## tracking_events (2,170 rows)

| Column | Declared type | Source constraints / relationship | Blank |
|---|---|---|---:|
| `event_id` | `text` | PK | 0 |
| `shipment_id` | `text` | FK → shipments.shipment_id | 0 |
| `event_time` | `date` | — | 0 |
| `event_type` | `text` | — | 0 |
| `location` | `text` | — | 0 |
| `description` | `text` | — | 0 |

## refunds (52 rows)

| Column | Declared type | Source constraints / relationship | Blank |
|---|---|---|---:|
| `refund_id` | `text` | PK | 0 |
| `order_id` | `text` | FK → orders.order_id | 0 |
| `amount` | `numeric` | — | 0 |
| `reason` | `text` | — | 0 |
| `status` | `text` | — | 0 |
| `requested_at` | `date` | — | 0 |
| `processed_at` | `date` | — | 52 |

## support_tickets (165 rows)

| Column | Declared type | Source constraints / relationship | Blank |
|---|---|---|---:|
| `ticket_id` | `text` | PK | 0 |
| `customer_id` | `text` | FK → customers.customer_id | 0 |
| `order_id` | `text` | FK → orders.order_id | 0 |
| `created_at` | `date` | — | 0 |
| `category` | `text` | — | 0 |
| `priority` | `text` | — | 0 |
| `status` | `text` | — | 0 |
| `subject` | `text` | — | 0 |

## inventory (84 rows)

| Column | Declared type | Source constraints / relationship | Blank |
|---|---|---|---:|
| `product_id` | `text` | composite PK, FK → products.product_id | 0 |
| `warehouse_id` | `text` | composite PK | 0 |
| `on_hand` | `integer` | — | 0 |
| `reserved` | `integer` | — | 0 |
| `reorder_level` | `integer` | — | 0 |
| `updated_at` | `timestamptz` | — | 0 |

## scenarios (10 rows)

| Column | Declared type | Source constraints / relationship | Blank |
|---|---|---|---:|
| `scenario_id` | `text` | PK | 0 |
| `scenario_type` | `text` | — | 0 |
| `description` | `text` | — | 0 |
| `entity_ids` | `text` | — | 10 |

## approval_requests (3 rows)

| Column | Declared type | Source constraints / relationship | Blank |
|---|---|---|---:|
| `approval_id` | `text` | PK | 0 |
| `action_type` | `text` | — | 0 |
| `entity_id` | `text` | — | 0 |
| `requested_by` | `text` | — | 0 |
| `amount` | `numeric` | — | 2 |
| `reason` | `text` | — | 0 |
| `status` | `text` | — | 0 |
| `created_at` | `timestamptz` | — | 0 |
| `approved_by` | `text` | — | 3 |
| `approved_at` | `timestamptz` | — | 3 |
| `executed_at` | `timestamptz` | — | 3 |

## investigations (6 rows)

| Column | Declared type | Source constraints / relationship | Blank |
|---|---|---|---:|
| `investigation_id` | `text` | PK | 0 |
| `user_query` | `text` | — | 0 |
| `title` | `text` | — | 0 |
| `intent` | `text` | — | 0 |
| `created_at` | `timestamptz` | — | 0 |
| `status` | `text` | — | 0 |
| `result_summary` | `text` | — | 0 |
| `layout_key` | `text` | — | 0 |
