# Proposed CSV identifier contract

**Proposal only; not approved or implemented.** The existing [v1.0.0 JSON](../contracts/csv-import/v1.json), [CSV specification](CSV_UPLOAD_SPEC.md), fixtures and administrator importer are unchanged. If authorized, publish this narrowing as a new major contract version, proposed **2.0.0**, rather than silently redefining v1. See the [analysis](PHASE_1B_IDENTIFIER_DECISION.md) and [test matrix](PHASE_1B_IDENTIFIER_TEST_MATRIX.md).

## Scope and exact byte rule

Apply to all five required fields: `customers.csv.customer_id`, `orders.csv.order_id`, `orders.csv.customer_id`, `payments.csv.payment_id`, and `payments.csv.order_id`.

After strict UTF-8 decoding, optional file BOM handling, and CSV unquoting/escaped-quote decoding, the **logical field value** must:

1. Be present, not empty and not entirely whitespace as defined below; contain no U+0000.
2. Encode to **1–512 UTF-8 bytes inclusive**. Count the bytes of the decoded logical value, including leading/trailing whitespace and embedded line breaks; do not count CSV surrounding quotes or the file BOM. Enforce the existing 5 MiB/file, 15 MiB combined and row bounds independently.
3. Be stored and compared in full, exactly as decoded. No trimming, case folding, Unicode normalization, truncation, format inference, padding, replacement or substitution. Strict UTF-8 rejects invalid encodings; no replacement character may be introduced by a permissive decoder.
4. Be unique within its own entity file for primary IDs. An order customer reference must exactly equal a customer ID in the submitted customer file; a payment order reference must exactly equal an order ID in the submitted order file. Each comparison is workspace-scoped at promotion; equal IDs in different workspaces are allowed.

**Exact proposed whitespace-only predicate:** every Unicode scalar in the field belongs to this frozen set: U+0009–U+000D, U+001C–U+0020, U+0085, U+00A0, U+1680, U+2000–U+200A, U+2028–U+2029, U+202F, U+205F or U+3000. Reject empty separately. A field with at least one scalar outside that set is not whitespace-only; whitespace surrounding a non-whitespace character remains part of the identifier. This proposal freezes the set observed from Python Unicode 15.1.0 `str.isspace()`, corresponding to the current test-only oracle's `value.strip()` behavior, rather than trusting different runtime definitions of `trim`. It is a proposed clarification requiring approval and cross-runtime tests; it is not proof that all historical environments behave identically. U+0000 remains independently prohibited by v1. No other Unicode-control or punctuation restriction is added by this proposal.

The 512-byte value is a proposed product limit with substantial margin for currently defined indexes on a typical 8 KiB-page build, **not a PostgreSQL maximum or verified hosted guarantee**. Acceptance depends on tests of actual PostgreSQL 17.12 indexes, tuples, `block_size`, `server_encoding`, collations and the final staging indexes. Do not lower the value without approval if a target cannot support it.

## Examples

| Logical value or construction                                                  |                UTF-8 size | Proposed result                                                                |
| ------------------------------------------------------------------------------ | ------------------------: | ------------------------------------------------------------------------------ |
| empty string                                                                   |                         0 | Reject: `REQUIRED`.                                                            |
| space + tab                                                                    |                         2 | Reject: `REQUIRED`; whitespace-only.                                           |
| `" A "` as the decoded value, including the two spaces                         |                         3 | Accept and preserve spaces; distinct from `A`.                                 |
| ASCII `A` repeated 512 times                                                   |                       512 | Accept, subject to duplicate/reference rules.                                  |
| ASCII `A` repeated 513 times                                                   |                       513 | Reject: `IDENTIFIER_TOO_LONG`.                                                 |
| `é` (U+00E9) repeated 256 times                                                |                       512 | Accept; 256 characters are 512 UTF-8 bytes.                                    |
| 256 copies of `é` followed by `a`                                              |                       513 | Reject: `IDENTIFIER_TOO_LONG`.                                                 |
| `A` repeated 511 times followed by `B`, versus the same prefix followed by `C` |                  512 each | Both may coexist as distinct primary IDs in the same entity file.              |
| `é` (U+00E9) versus `e` followed by U+0301                                     |                2 versus 3 | Distinct IDs; no Unicode normalization.                                        |
| CSV field `"a,""b"""`                                                          | 5 decoded bytes (`a,"b"`) | Accept; compare and persist the decoded logical value, not CSV quoting syntax. |

The source file's exact quoting is not itself an identifier and raw uploaded bytes are deleted after successful promotion under the existing policy. Exact _identifier-value_ preservation does not imply raw CSV file retention.

## Errors, integrity and implementation boundary

Propose `IDENTIFIER_TOO_LONG` as the stable machine-readable rule. For a failed row, return only its fixed filename, 1-based physical starting line, fixed field name and rule; do not return the ID or log it. `REQUIRED`, `DUPLICATE_KEY` and `REFERENCE` retain their established meanings and existing error-reporting bounds. Whether field names are added to the public error shape needs explicit approval alongside the versioned contract.

Validate all five fields consistently in the browser-facing server parser and independently inside the trusted database validation/promotion operation. If structured private staging is used, enforce appropriate NOT NULL and `octet_length` checks on applicable ID columns; use only indexes whose full tuples have passed target tests. Existing business-table workspace-scoped PKs and FKs enforce final uniqueness/reference integrity. Check the same rules immediately before promotion and commit or roll back the complete import, including audit.

No global 512-byte constraint on existing business tables is proposed: it would change administrator-import behavior. Restrict the browser path through grants, policies and fixed functions. An authorized administrator or service-role SQL writer remains outside the browser-only rule. Ensure deterministic exact-value collations for all participating keys and comparisons; target settings remain unverified.

## Compatibility and explicit approvals

- Approval of this proposal is required before any contract or code change. A new major version is necessary because previously valid v1 identifiers can be rejected.
- Product handling of v1 must be explicit. Recommend that the new browser feature offer only v2 rather than advertise a v1 implementation that cannot support all its accepted values. This is a recommendation, not deletion or modification of v1.
- Existing admin importer, its source contract, source files and business table definitions remain as they are. Its own existing B-tree failure modes still apply.
- Confirm the exact whitespace predicate, error shape, maximum, actual target block size/encoding/collations, import boundary and migration plan before adopting the version. PostgreSQL 17.12 and isolated Supabase tests are mandatory before release; migration 005 requires separate explicit approval.
