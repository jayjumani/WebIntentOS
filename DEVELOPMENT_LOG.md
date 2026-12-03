# Development log

## 2026-12-03 — CSV import Phase 1A review corrections

Specified the administrator importer's exact shared transaction advisory lock and lock ordering, rejected all-header imports with `EMPTY_IMPORT`, and strengthened the test-only oracle, fixtures and independent schema tests. Contract-level lock assertions do not establish database concurrency behavior; that remains for disposable PostgreSQL integration testing when the browser promotion exists. No migration, application import functionality or hosted changes were introduced.

## 2026-12-03 — CSV import Phase 1A contract

Recorded the approved narrowly scoped initial-ingestion exception to ADR-011, limits, lifecycle, authorization and source-byte retention policy. Defined the versioned three-file contract and synthetic valid/invalid fixtures with contract-reference tests. This phase does not implement a production CSV parser, upload, database migration, promotion or cleanup; the existing administrator importer and hosted Supabase remain unchanged.

## 2026-12-03 — Registration and authorization hardening

Moved registration navigation to signed-out users, made attempted signup outcomes generic without persisting signup sessions, added a browser-bound, fixed-redirect token-hash confirmation path and documented isolated Supabase email setup. Expanded the disposable PostgreSQL tests for anonymous access, cross-workspace mutation denial, function ownership, `SECURITY DEFINER`, search paths and ACLs; the sandbox could not start PostgreSQL because shared memory was denied, so the expanded suite requires a normal-Terminal rerun. Existing prior PostgreSQL 16.15 evidence remains valid for the previous suite only. CSV upload remains a documented design, not an implementation. No hosted connections or data changes were made.

## 2026-12-03 — Multi-business foundation

Added a local registration action and interface, Auth-triggered atomic workspace provisioning, owner designation and workspace-scoped dataset/import metadata in a fourth migration. Added synthetic database and registration tests, documented the bounded CSV proposal, and made the old three-migration rehearsal fail closed on the expanded migration set. The user reports the complete disposable PostgreSQL 16.15 regression suite passed in normal Mac Terminal: all eight first-slice SQL files, all seven forced assertion failures, transaction guard and injected rollback, atomic signup, ownership, RLS, duplicate and failure cases, and all four migrations under a non-superuser migration role. **Local PostgreSQL 16.15 regression suite: COMPLETED AND VERIFIED** based on that user-reported run. No hosted operation or data import was performed; PostgreSQL 17.12, actual Supabase Auth and platform-specific migration privileges remain unverified.

## 2026-12-03 — Local safety and reliability

Replaced false-success SQL assertion exits with exceptions, added forced-failure cases to the disposable database runner, restricted the dataset importer to independently approved direct Supabase endpoints with verified TLS and blocked the known production reference, and withheld unverified payment amounts from application API responses and the UI. The original migrations and source files remain unchanged. Hosted verification and unrestricted local database execution remain outstanding; no hosted operation is authorized by this work.

## 2026-12-02 — Local migration corrections

Revised migration 003 for transaction-required execution, non-superuser role transfer, RPC ACL ordering, explicit shared visibility and opt-in demo retention. Documented the privileged service-key boundary, unresolved payment-currency relationship and environment/baseline uncertainty. The local PostgreSQL 16 test harness exercises synthetic migration rollback, role/ACL behavior, RLS, history visibility, payment totals and retention. The user ran it successfully in their normal Terminal; the agent sandbox could not initialize PostgreSQL because `shmget` was denied. Top-level PostgreSQL syntax and constant dynamic grants were also parsed locally. No Supabase connection or hosted changes were made.

## 2026-12-02 — Manual read-only Supabase inspection preparation

Prepared a Terminal-run gateway key check, read-only catalog inventory, migration-version and object comparison, and operating instructions. The inspection saves an owner-only, Git-ignored metadata report and does not apply migrations. Local tests cover response classification, TLS configuration validation, report redaction and comparison logic; live remote inspection remains to be run and reviewed.

After a reported inspection failure, replaced line-based PostgreSQL JSON parsing with null-delimited record framing and added safe stage, SQLSTATE, query and progress diagnostics. Synthetic tests cover multiline records, failure reporting and verified TLS parameters; the reported remote failure's precise stage remains to be confirmed by a new Terminal run.

## 2026-12-02 — Safe database diagnostics

Expanded the read-only PostgreSQL connectivity check to classify additional authentication, TLS, network and connection-configuration failures without printing raw errors or credentials. Server errors can include an allowlisted excerpt after secret redaction; unknown failures also report fixed diagnostic signals and the client exit status. Corrected a bug where a connection URI was passed as `PGDATABASE` and treated by libpq as a literal database name. The check now supplies separate parameters and an owner-only temporary password file. Synthetic tests exercise connection parameters, TLS settings, categories and redaction. The user reported a successful read-only connection check from their terminal; the agent's sandbox could not access the database network.

## 2026-12-01 — Initialization

Inspected the empty project directory and the separate synthetic NovaMart dataset, profiled its columns, missing values, declared relationships and selected consistency checks. Initialized Git and documented the architecture, proposed technology choices, safe execution boundaries, data flow and roadmap. No dataset import, application features, infrastructure resources, dependencies or credentials were introduced. Application scaffolding is deferred until architecture choices are finalized.

## 2026-12-01 — Architecture review

Reviewed all foundation documents and the separate dataset, profiled every CSV and examined the SQL and JSON files. Documented source types, missingness, key and relationship checks, date and financial caveats, import recommendations and the unresolved refund timestamps. Added technology comparisons, proposed workflow reliability/security semantics and a pending-payment-order vertical slice for approval. No product code, resources, imports, dependencies or AI provider were added.

## 2026-12-01 — Documentation completion

Added proposed API, database, permission, action registry and business-interface specifications. Reconciled cross-document terminology and recorded the proposed API versioning decision; no earlier accepted decision changed. No application code, dependencies, dataset import or infrastructure was added.

## 2026-12-01 — Implementation readiness reconciliation

Recorded the user-approved workspace/roles, staged ingestion, demo and real clock, 90-day retention, execution retrieval and read-only recovery direction across the engineering documents. No application scaffolding, dependencies, infrastructure, data import or product features were added.

## 2026-12-01 — Dashboard foundation

Implemented a local Next.js/React/TypeScript dashboard shell with responsive layout, empty analytics states, intent-input feedback, configurable demo/real business clock, validated Supabase client factories, response helpers and a local read-only PostgreSQL connectivity check. Configured Tailwind, linting, formatting, Vitest and Playwright. Node 24 and Webpack mode were selected as recorded in ADR-020. No dataset was imported, no credentials configured, and authentication, business data, AI interpretation and workflows remain unimplemented.

Verification: production Webpack build, type checking, ESLint, formatting check, 10 unit tests and 2 Playwright browser tests passed on Node 24. The local database check was exercised without configuration and correctly reported that a URL is required; a live database connection was not tested.

## 2026-12-01 — Dashboard UI refinement

Simplified the existing responsive dashboard around the intent input and recent activity. Removed empty analytics, workspace switcher, demo clock and coverage display, and other unavailable controls; retained disabled navigation for unimplemented modules. Suggested objectives populate the input and submitting reports that execution has not run. The business-clock implementation and execution contracts remain unchanged; see ADR-021 for the presentation change. No backend functionality or data was added.

Verification: TypeScript, ESLint, Prettier, 10 unit tests and 2 Playwright tests passed. The production build passed, and the desktop and narrow layouts were inspected in a browser. Browser tests use the local server's `localhost` origin to avoid Next.js development-origin mismatches.

## 2026-12-01 — Milestone 2 partial implementation

Added a Supabase password sign-in screen and session refresh boundary, a bounded deterministic interpreter with seven-calendar-date calculation, workspace/membership/explicit-permission and source-projection migrations, restricted staging and a staged transactional importer. The importer keeps a private source snapshot, runs validation before promotion, rejects a changed rerun and records raw order/payment staging fields and a validation report without altering the originals. The payment projection now retains exact source amount for the requested future results. No source dataset was imported and no Supabase credentials or project were available.

Local verification included synthetic PostgreSQL role isolation and import rollback/idempotency tests, plus source preflight and interpreter tests. Real Supabase Auth, deployed RLS, the registered action, workflow and step persistence, audit, protected APIs, actual results, history, reload recovery and end-to-end execution remain incomplete.

Verification for this partial milestone: TypeScript, ESLint, Prettier, production build, 22 Vitest tests, 2 Python preflight tests and 3 Playwright tests passed. Isolated PostgreSQL tests covered selected role/RLS denial and import rollback, exact decimals, source preservation and repeat imports using synthetic records. A real Supabase sign-in, deployed grants/RLS, source-data import and the requested end-to-end query were not tested.

## 2026-12-02 — First read-only workflow implementation

Implemented the registered pending-payment action, controlled server-only RPCs under a non-bypass-RLS database role, workflow/step/attempt and audit persistence, protected submission/history/detail/results APIs, exact payment aggregation, customer permission and dashboard/history/results interfaces. Added customer staging and source-coverage metadata to the existing importer without running an original-data import. Source files remain unchanged.

Verification: TypeScript, ESLint, formatting, 27 Vitest tests, two Python unit tests, five Playwright tests and a production build passed. A disposable local PostgreSQL instance with synthetic records exercised RLS, permissions, payment aggregation, pagination, audit failure, recovery and import safety. Playwright results/reload use intercepted synthetic responses. The configured public Supabase Auth endpoint responded, but real authentication, migrations, RLS and end-to-end execution have not been verified. Server-only configuration and a separately approved original-data import are still required. The approved 90-day retention cleanup and administrative audit interface are not implemented.
