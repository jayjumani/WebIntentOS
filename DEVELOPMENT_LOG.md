# Development log

## 2026-12-03 — CSV import Phase 1A review corrections

Specified the administrator importer's exact shared transaction advisory lock and lock ordering, rejected all-header imports with `EMPTY_IMPORT`, and strengthened the test-only oracle, fixtures and independent schema tests. Contract-level lock assertions do not establish database concurrency behavior; that remains for disposable PostgreSQL integration testing when the browser promotion exists. No migration, application import functionality or hosted changes were introduced.

## 2026-12-03 — CSV import Phase 1A contract

Recorded the approved narrowly scoped initial-ingestion exception to ADR-011, limits, lifecycle, authorization and source-byte retention policy. Defined the versioned three-file contract and synthetic valid/invalid fixtures with contract-reference tests. This phase does not implement a production CSV parser, upload, database migration, promotion or cleanup; the existing administrator importer and hosted Supabase remain unchanged.

## 2026-12-03 — Registration and authorization hardening

Moved registration navigation to signed-out users, made attempted signup outcomes generic without persisting signup sessions, added a browser-bound, fixed-redirect token-hash confirmation path and documented isolated Supabase email setup. Expanded the disposable PostgreSQL tests for anonymous access, cross-workspace mutation denial, function ownership, `SECURITY DEFINER`, search paths and ACLs; the sandbox could not start PostgreSQL because shared memory was denied, so the expanded suite requires a normal-Terminal rerun. Existing prior PostgreSQL 16.15 evidence remains valid for the previous suite only. CSV upload remains a documented design, not an implementation. No hosted connections or data changes were made.

## 2026-12-03 — Multi-business foundation

Added a local registration action and interface, Auth-triggered atomic workspace provisioning, owner designation and workspace-scoped dataset/import metadata in a fourth migration. Added synthetic database and registration tests, documented the bounded CSV proposal, and made the old three-migration rehearsal fail closed on the expanded migration set. The user reports the complete disposable PostgreSQL 16.15 regression suite passed in normal Mac Terminal: all eight first-slice SQL files, all seven forced assertion failures, transaction guard and injected rollback, atomic signup, ownership, RLS, duplicate and failure cases, and all four migrations under a non-superuser migration role. **Local PostgreSQL 16.15 regression suite: COMPLETED AND VERIFIED** based on that user-reported run. No hosted operation or data import was performed. The later PostgreSQL 17.12 run is recorded below; actual Supabase Auth and platform-specific migration privileges remain unverified.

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

## 2026-12-04 — Flat commerce upload

Added a local implementation of a single-file, workspace-scoped order-item upload with bounded CSV validation, mapping corrections, preview, transactional confirmation, import history, audit and a revisitable dataset page. Migration 005 introduces private preview storage and a separate RLS-protected order-item table; it does not alter the administrator importer or infer payment/order status. This is separate from the three-file v1 contract and has not been deployed to Supabase. See ADR-030.

At that point the PostgreSQL 17.12 disposable suite was prepared with synthetic import, rollback, grant and isolation cases, but sandbox shared-memory restrictions prevented execution. Playwright could not bind its local test server in the sandbox. The later owner-reported runs are recorded in the Phase 4 verification entry below. The existing Supabase rehearsal and earlier Phase 1B prototype intentionally reject the expanded migration set until reviewed and updated.

### Commerce analytics foundation

Added a local-only migration and authenticated fixed-operation API for revenue summary, region, product and time-trend calculations over flat-commerce imports. Monetary values remain PostgreSQL numerics and are returned as strings; access is workspace-scoped and audited. The existing pending-payment workflow is unchanged. At that stage the analytics endpoint did not yet integrate with intent interpretation or execution history; the later approved workflow integration and verification are recorded below.

### Commerce intent planning

Added a separate authenticated plan-review endpoint and dashboard entry point. A server-only OpenAI adapter requests structured proposals; strict validation permits only registered commerce actions and resolves calendar-month ranges against the business clock. Interpretation alone does not execute or persist a plan; the subsequent phase added explicitly approved execution. Provider responses and interpretation tests use deterministic stubs unless explicitly stated otherwise. The user reported the disposable PostgreSQL 17.12 suite passed for all six migrations, including `commerce_analytics.sql`; this is distinct from hosted Supabase verification.

### Approved commerce workflows

Added a local migration and server path for explicitly approved, signed commerce plans. Operations call the existing analytics RPC in one transaction, persist results and linked audit, and reuse workflow history. Duplicate confirmations share an idempotency key; failed operations do not persist partial results. The PostgreSQL 17.12 regression result and limitations are recorded below. No hosted integration is implied.

### Phase 4 verification — 2026-12-04

**Local database regression: passed, as reported by the owner from normal Mac Terminal.** The disposable, synthetic PostgreSQL 17.12 run applied all seven migrations under a non-superuser migration role. It covered the four analytics operations, persisted workflow and history, cross-workspace and revoked-permission denial, audited success, injected operation failure and rollback, and a two-session simultaneous-approval replay. The earlier concurrency test runner attempted to log in as the `NOLOGIN` service role; it now connects as the disposable cluster's synthetic superuser and switches to `service_role`, checks the effective role, and reports subprocess errors. The concurrency assertion still requires distinct sessions, observed blocking and one workflow.

The owner provided the following complete result:

```text
Local PostgreSQL binaries: 17.12
Verified disposable server_version_num: 170012
PASS deployment_checks.sql
PASS workspace_rls.sql
PASS workflow_slice.sql
PASS workflow_security.sql
PASS history_visibility.sql
PASS workflow_recovery.sql
PASS workflow_audit_failure.sql
PASS demo_retention.sql
PASS workflow_slice.sql: 4 forced assertion failures
PASS workflow_recovery.sql: 3 forced assertion failures
PASS transaction guard and injected migration rollback
PASS onboarding_and_datasets.sql: atomic signup, ownership, RLS, duplicate and failure cases
PASS commerce_import.sql: atomic import, authorization, isolation and rollback
PASS commerce_analytics.sql: calculations, audit and isolation
PASS commerce_workflows.sql: approval execution, replay, failure and isolation
PASS concurrent identical approvals: blocked replay and one successful workflow
PASS all seven migrations under a non-superuser migration role
```

The owner separately reported **11/11 sequential Playwright tests passed**, including the approval-and-results journey; its intercepted API responses are synthetic. The sandbox could not initialize PostgreSQL shared memory or bind the browser-test server. Prior local checks included 145 Vitest tests, 36 Python unit tests and seven runner/preflight tests; these do not substitute for a live integration run.

**Still unverified:** a real AI provider response and interpretation quality; the complete browser-to-Supabase Auth, upload, planning, approval, database and history journey; platform-specific grants, RLS and migration behavior; same-workspace non-owner commerce-history redaction; revocation racing an in-flight commerce transaction; approval/completion audit failure and uncertain commit recovery. A full transaction failure may leave no durable failed workflow, so a lost response requires history reconciliation rather than an assumption of failure. No hosted Supabase testing or deployment is implied.

### Phase 5 Milestone 1 — 2026-12-04

**Local security regression: passed, as reported by the owner from normal Mac Terminal.** The expanded PostgreSQL 17.12 suite tested same-workspace non-owner admin redaction, non-admin and cross-workspace denial, approval and completion audit failure rollback, concurrent membership deactivation, and revocation of each required analytics permission. The concurrency tests observed blocking in both transaction orderings and checked that later execution is forbidden. These are synthetic local PostgreSQL tests; they do not establish real Supabase Auth, HTTP authorization or hosted platform behavior.

The owner provided the following output:

```text
Local PostgreSQL binaries: 17.12
Verified disposable server_version_num: 170012
PASS deployment_checks.sql
PASS workspace_rls.sql
PASS workflow_slice.sql
PASS workflow_security.sql
PASS history_visibility.sql
PASS workflow_recovery.sql
PASS workflow_audit_failure.sql
PASS demo_retention.sql
PASS workflow_slice.sql: 4 forced assertion failures
PASS workflow_recovery.sql: 3 forced assertion failures
PASS transaction guard and injected migration rollback
PASS onboarding_and_datasets.sql: atomic signup, ownership, RLS, duplicate and failure cases
PASS commerce_import.sql: atomic import, authorization, isolation and rollback
PASS commerce_analytics.sql: calculations, audit and isolation
PASS commerce_workflows.sql: approval execution, replay, failure and isolation
PASS commerce_security.sql: same-workspace redaction and audit failure rollback
PASS concurrent identical approvals: blocked replay and one successful workflow
PASS concurrent revocation in both orders: membership
PASS concurrent revocation in both orders: intent.execute.read
PASS concurrent revocation in both orders: orders.read
PASS concurrent revocation in both orders: customers.read
PASS all seven migrations under a non-superuser migration role
```

The earlier list of unverified cases in the Phase 4 entry describes that earlier point in time. Same-workspace redaction, membership/permission revocation races and approval/completion audit failures now have the local synthetic evidence above. Concurrent insertion of another active membership, real Auth sessions and the hosted platform remain unverified. Phase 5 recovery and idempotency verification is ongoing.

### Phase 5 recovery — 2026-12-04

Migration 008 adds a service-only, workspace- and actor-authorized lookup of an approved commerce attempt using the hash of an opaque recovery ID. It returns the matching workflow ID and status, or `unknown` when no committed row is visible; absence is not treated as proof of rollback. The server derives actor and workspace from the session, rechecks permissions, and the lookup does not execute or retry a workflow. The browser retains only the opaque ID in session storage for refresh recovery, not the signed approval token or question. A user must explicitly check the outcome; the existing signed approval remains time-limited for execution.

**Local PostgreSQL 17.12 regression: passed, as reported by the owner from normal Mac Terminal.** The runner uses an exact ordered migration manifest and applied all eight migrations under a non-superuser role. The owner provided this complete output:

```text
Local PostgreSQL binaries: 17.12
Verified disposable server_version_num: 170012
PASS deployment_checks.sql
PASS workspace_rls.sql
PASS workflow_slice.sql
PASS workflow_security.sql
PASS history_visibility.sql
PASS workflow_recovery.sql
PASS workflow_audit_failure.sql
PASS demo_retention.sql
PASS workflow_slice.sql: 4 forced assertion failures
PASS workflow_recovery.sql: 3 forced assertion failures
PASS transaction guard and injected migration rollback
PASS onboarding_and_datasets.sql: atomic signup, ownership, RLS, duplicate and failure cases
PASS commerce_import.sql: atomic import, authorization, isolation and rollback
PASS commerce_analytics.sql: calculations, audit and isolation
PASS commerce_workflows.sql: approval execution, replay, failure and isolation
PASS commerce_security.sql: same-workspace redaction and audit failure rollback
PASS commerce_reconciliation.sql: actor, workspace, permission and opaque-key isolation
PASS concurrent identical approvals: blocked replay and one successful workflow
PASS concurrent revocation in both orders: membership
PASS concurrent revocation in both orders: intent.execute.read
PASS concurrent revocation in both orders: orders.read
PASS concurrent revocation in both orders: customers.read
PASS retry after commit: one persisted workflow
PASS retry after rollback: one persisted workflow
PASS all eight migrations under a non-superuser migration role
```

The commit/rollback retry cases control transaction outcomes directly; they do not simulate every network failure or establish how a hosted gateway behaves during a lost response. The local browser test uses mocked APIs. Storage-disabled or closed-tab recovery, in-flight lookup timing, and real Auth/database/browser/provider integration remain unverified. The subsequent rehearsal-harness extension is recorded below; no hosted project was contacted.

The owner reported a sequential Playwright run with 11 passing tests and one failure in the existing pending-payment dashboard navigation test. The failure context was subsequently cleared when a sandboxed Playwright attempt could not bind its local server. The test now waits for client-rendered activity, checks the populated objective and asserts the submitted request before checking navigation. The owner later reported that the targeted dashboard suite passed 6/6; the full suite result for the latest revision is recorded below. The precise cause of the earlier navigation failure was not established.

### Sequential browser regression — 2026-12-04

The owner reports that the targeted dataset mapping diagnostic passed **1/1** in 6.2 seconds and the complete sequential Playwright suite passed **12/12** in 16.8 seconds in normal Mac Terminal. The dataset test now uses a synthetic CSV with all required columns, validates it with the real CSV parser, and synchronizes the initial mock response explicitly instead of using a fixed delay. The captured trace shows the first preview produced a validation error and the second preview returned HTTP 200 with the corrected mapping. The original timeout's cause was not established from its saved snapshot.

These browser tests use synthetic intercepted API responses and blank Supabase and AI-provider settings. They do not verify real Auth, hosted RLS or actual provider/database execution. The sandbox could not bind the local test server, so the browser results above are owner-reported; the saved targeted and full run status files both report success.

### Supabase rehearsal extension — 2026-12-04

The local rehearsal manifest now pins migrations 001–008 in order and checks their hashes before connecting. The harness adds stage-specific catalog checks, broader rollback snapshots and ledger comparisons, Auth claim checks, Supabase-specific commerce ownership/ACL/RLS checks, and adapted synthetic commerce SQL tests. The existing production-reference rejection and TLS gates remain in place. Commerce fixtures use pre-created synthetic users, so they do not prove real Auth signup or trigger behavior.

Offline Python orchestration tests pass with mocked CLI/database processes. The sandbox blocks both PostgreSQL shared-memory initialization and the TLS test's loopback bind. A separate disposable PostgreSQL 17.12 rehearsal test was prepared for normal Terminal; its result must be recorded when run. Supabase-specific privileges, actual CLI migration behavior, the Auth trigger and hosted integration remain unverified. No hosted connection or migration was attempted.

### Commerce import confirmation — 2026-12-04

The dataset page now checks the authorized dataset response against the confirmed dataset ID and previewed row count before reporting a successful import. An unavailable or mismatched result produces a verification warning instead of a success message; a failed retrieval can be retried without repeating the import. The dataset screen links directly to the existing commerce analytics planner. The owner reports 13 sequential Playwright tests passed on the earlier confirmation revision, including the synthetic mismatch case; later UI additions remain unverified in a browser. These checks do not establish hosted Supabase persistence; that remains unverified until an approved isolated integration run.

### Isolated local Supabase setup — 2026-12-04

Prepared a separate local Supabase configuration, signup email template and local-only startup/application launcher. The launcher checks the eight migration hashes, uses a loopback-bound Docker network, suppresses credential-bearing CLI output and supplies local application settings ahead of Next.js `.env.local` loading. It is designed to verify the local migration ledger and readiness RPC before creating a private ignored settings file. Docker socket access is denied inside the Codex sandbox; the owner reported Docker Engine 29.6.2 is running in normal Terminal, where the launcher still needs to be run. No local service startup, migrations or end-to-end integration were verified in this session. The existing hosted project and `.env.local` were not modified.

The owner subsequently reported that the local launcher completed in normal Terminal and verified ledger entries 001–008 and the PostgREST registration-readiness RPC. This does not yet establish successful signup, email confirmation, workspace provisioning, CSV persistence or analytics. A read-only local health command was added to check PostgreSQL, Auth, PostgREST and the newest signup's workspace and grants without displaying credentials or user identifiers. Docker access remains blocked in the sandbox.

### Local commerce integration and AI readiness — 2026-12-04

The owner confirmed local Auth signup, email confirmation and an active owner workspace with the nine initial grants. In the local application, the sample CSV was previewed and confirmed in USD; both rows were visible after a browser refresh. The four authenticated analytics endpoints returned HTTP 200 against the saved local dataset; revenue was USD 27.50, distinct orders 2, West USD 20.00 and East USD 7.50. This does not establish hosted Supabase behavior or an AI-powered execution.

The existing commerce planner, structured provider, approval-bound execution, history and result views were retained. Whitespace-only OpenAI settings now fail with the same safe configuration error as missing settings. Commerce details explicitly show approval and explain the calculation for each operation. With local provider settings blank, the real local browser showed the configuration error and no approval. No provider call was made. TypeScript, ESLint, Prettier, the production build, 159 Vitest tests, 41 Python tests and 44 focused Vitest tests passed. The updated Playwright test could not start because the sandbox denied the test server bind; it remains unverified pending a normal Terminal run. Live provider interpretation, approval-to-history with real provider output, and hosted Supabase remain unverified.

### Dashboard UI refresh — 2026-12-04

Refreshed the existing workspace with a dark navigation rail, a prominent commerce planner, responsive overview cards, monthly revenue and regional breakdowns, import entry point, and a recent-activity panel. The overview obtains dataset and analytics data through the existing authenticated API routes; it shows empty, signed-out or unavailable states instead of invented figures. The older orders-and-payments workflow remains available. The existing CSV page now supports drag-and-drop in addition to file selection, retaining its validation, mapping, preview and confirmation logic. Commerce result tables can be expanded or collapsed and scroll on narrow screens. No authentication, API, migration, authorization or provider configuration was changed.

TypeScript, ESLint, Prettier and 159 Vitest tests passed; the production build passed with Supabase and provider values blanked. Two dashboard Playwright tests were added for synthetic populated and empty overview states, but they have not been run. Browser inspection was blocked by the browser URL policy; visual layout, drag-and-drop, and the updated browser tests remain unverified. No live OpenAI or hosted Supabase request was made.

### Generic CSV datasets — 2026-12-04

Added a separate general-purpose CSV preview and confirmation path, migration 009, workspace-scoped generic tables, and dataset selection on the dashboard and Business Data page. Existing commerce tables and importer remain separate. The server enforces a 1 MiB, 10,000 row, 100 column limit; inferred types are metadata, while source strings are preserved. Unquoted empty fields become null; quoted empty fields remain empty strings. Repeated confirmation and exact duplicate content are designed to return the existing dataset. Preview data expires after 24 hours and is cleaned on a subsequent preview for that workspace. The dataset list currently returns the latest 50 datasets.

The focused parser/API tests passed (15 tests); full Vitest passed (174 tests), TypeScript, ESLint, Prettier and a production build passed. The PostgreSQL 17.12 disposable runner stopped at initdb: the sandbox denied shared memory. The sandbox also denied access to the local Supabase gateway (EPERM). Migration 009 has not been applied, and generic persistence, SQL/RLS behavior and browser-to-database operation remain unverified. The hosted rehearsal intentionally remains fail-closed until migration 009 is separately reviewed and added to its staged checks.

A synthetic generic browser test was added, but its Playwright server could not bind 127.0.0.1:3214 in the sandbox (`EPERM`), so it did not execute. Python unit tests passed (41); the hosted rehearsal test explicitly confirms the harness remains fail-closed with the new, not-yet-rehearsed migration.

### Generic upload investigation — 2026-12-04

The user reported an upload failure. The supplied CSV was inspected locally: 36 rows, 15 unique headers, 17 empty fields and one exact duplicate; the generic parser returned the same field values as Python's CSV reader after normalizing null and empty strings, and produced a 20-row preview with inferred types. This is parser verification only. The actual browser/network response, running local migration ledger and database were inaccessible from the sandbox; loopback networking and Docker returned EPERM. A disposable PostgreSQL 17.12 test was also blocked during shared-memory initialization. Thus the missing-migration hypothesis and database persistence remain unconfirmed; migration 009 was not applied.

Added allowlisted generic RPC error-code logging and a specific PGRST202 message without exposing database details; the dataset UI no longer presents a load failure as an empty workspace. The dashboard explicitly identifies its separately loaded commerce dataset and says generic datasets are excluded. Neither change establishes successful database or browser integration.

### Dataset-aware overview — 2026-12-04

Traced the generic integration break to a generic-only localStorage selection and a 20-row preview RPC, while dashboard and interpreter used commerce-only operations. Added shared selection, selection-bound generic profile API, additive migration 010 with fixed PostgreSQL numeric/category/date aggregates and audit, and a dataset-aware overview. Commerce-only query controls are hidden for a generic selection to prevent displaying or executing analytics for the wrong dataset. Added API and disposable SQL tests and a synthetic browser switching test. These changes are partial: generic AI interpretation/execution/history, complete dynamic charting, and the full requested analytical operations remain unimplemented. No database migration was applied in this work, and actual Supabase, PostgreSQL execution and browser integration remain unverified due to the known sandbox restrictions. The migration rehearsal remains fail-closed until extended.

### Phase 1 local database update — 2026-12-04

The owner reports that the complete disposable PostgreSQL 17.12 migration/security suite passed and that migration 010 was applied to the isolated local Supabase database, with both its ledger entry and `wi_generic_profile` verified. This is owner-reported; the sandbox cannot inspect the Docker socket or local gateway. Real browser import, switching and four-row dashboard results remain unverified.

Migration 010 reports category frequencies rather than sums by category. Added additive migration 011 with a fixed workspace-authorized grouped-numeric RPC, a bounded authenticated endpoint and a table where the user explicitly chooses the grouping and numeric columns. Added a four-row database test, runner rollback check and API validation test; the migration 011 database tests and real integration have not run. The prior migration 010 file is unchanged, and no migration was applied by this agent.

### Generic dataset visualizations — 2026-12-04

The owner reports that the four-row generic CSV uploaded and that the real dashboard profile showed Sales count 4, sum 10000, average 2500, minimum 1000 and maximum 4000; Quantity count 4, sum 20, average 5, minimum 2 and maximum 8; and Region frequencies West 2, East 1 and North 1. The earlier paragraph's statement that real import and four-row profiles remain unverified is superseded by this owner report; refresh and switching were not independently established by that report.

The profile's category frequencies do not calculate sums by category, and the initial comparison UI only offered a table on request. The new unapplied migration 011 adds fixed, workspace-authorized grouped totals and a bounded numeric-pair RPC. The selected dataset dashboard now requests compatible category totals automatically, can recalculate user-selected columns, draws frequency donuts, total bars and numeric relationships, and retains exact values in tables. Queries exclude and report missing values; grouped output is bounded to 100 and scatter points to the first 200. Chart positions use approximate JavaScript numbers and are suppressed for unsafe magnitudes. Dataset selection changes abort old requests and validate returned dataset and column identities. Database execution of migration 011, actual chart rendering, switching and refresh are not yet verified. Migration 010 remains unchanged.

The owner subsequently reports the complete disposable PostgreSQL 17.12 suite passed with migration 011, including generic grouped totals, existing generic/commerce/security tests, rollback and concurrent authorization checks. The running isolated Supabase database has not yet been confirmed to contain migration 011; browser rendering and dataset switching remain unverified.

The owner also reports that migration 011 was subsequently applied to the existing isolated local Supabase database and that its ledger entry and both grouped-totals and numeric-points RPC signatures exist. The owner saw HTTP 503 responses for the chart API routes, but their timing and underlying error have not yet been established. A fresh authenticated browser diagnostic and a synthetic switching test are pending. Playwright can now explicitly reuse the existing loopback development server; the switching test aborts unmocked API requests in that mode.

The owner reports that fresh authenticated local browser requests returned HTTP 200 for the generic profile, grouped totals (three groups) and numeric points (four points), and that Sales-by-Region bars, Sales-vs-Quantity scatter and Customer/Region donuts rendered. The owner also confirmed the previously reported Sales/Quantity summaries. Earlier 503 responses did not recur and their original error category was not captured, so their cause is unknown. Actual browser switching and refresh remain pending. The first synthetic Playwright switching run reached the app but failed on an ambiguous label appearing in both chart and table; the assertion was scoped to the chart and the rerun is pending.

The owner reports the corrected dataset-switching Playwright test passed (1 test, 3.6 seconds) against the existing local development server with intercepted synthetic API responses. The test checks chart rendering, switching between two synthetic generic profiles, refresh, and switching to the commerce empty state. This does not prove switching against the real database; that manual check remains outstanding. A safe process-environment inspection did not expose the effective Supabase URL, so the running server's exact gateway remains to be independently confirmed.

A subsequent owner-run process-tree check observed PID 70138 or a descendant connecting to the isolated 127.0.0.1:55421 gateway while refreshing the dashboard. Together with the successful authenticated local profile and chart RPC calls, this is strong evidence of local-gateway use; the exact effective environment variable was not directly observable through `ps`.

### Checkpoint 1: real dataset switching — 2026-12-05

Reviewed the current dataset selector, local-storage synchronization, generic profile/chart requests, commerce overview requests and the existing Playwright switching test. The selector persists `webintentos-active-dataset` in browser local storage; it is a presentation preference and not a database authorization control. Generic selection mounts an ID-keyed overview which checks returned dataset and column IDs and aborts obsolete chart requests; commerce selection loads the commerce dataset and analytics separately. The previously owner-reported 1/1 Playwright switching pass used intercepted synthetic API responses and does not verify real persistence or real dataset switching.

The owner previously reported real generic profiling and chart requests returned HTTP 200 and the charts rendered. During this checkpoint, the Codex browser attachment was blocked because the desktop browser attachment requires a network policy; no real browser switch, refresh, or API request was performed by the agent. A read-only manual real-data switching and refresh check was requested from the owner. Until those observations are provided, Checkpoint 1 remains incomplete. No database records, application environment variables, or running services were changed for this checkpoint.

### Dataset lifecycle work — 2026-12-05

Inspected generic and commerce imports, selection, analytics, workflow persistence and history before making changes. Generic datasets are retained independently and selected through browser storage; commerce currently uses a single active `public.datasets` record, and its analytics/workflows resolve that record implicitly. Existing commerce workflow records do not contain a dataset ID, and generic profiling does not create workflow history. Therefore historical dataset identity cannot be safely inferred, and fully dataset-bound replay needs additive database and workflow changes.

The import page now renders the commerce panel only when commerce is selected, and hides an old generic preview while the user prepares another upload. A generic file's default display name includes its CSV filename. Existing imported rows are not deleted. Added two component-rendering checks for selected commerce/generic visibility. Full Vitest passed (186 tests); TypeScript, ESLint, Prettier and `git diff --check` passed. Actual browser behavior remains unverified because browser attachment is blocked by the desktop network policy. Dataset-bound execution, history association, repeat execution, and multi-commerce import are not implemented by these UI changes; the Sales/Retail end-to-end acceptance scenario has not passed.

### Generic AI analyst groundwork — 2026-12-05

Inspected the existing commerce Responses API adapter, four-operation registry, approval and history workflow, generic CSV storage/profiling and workspace authorization before implementation. The generic parser currently limits uploads to 1 MiB and 10,000 rows and reads the uploaded file into memory. Commerce workflows use the workspace's single active commerce dataset and do not record a generic dataset ID; generic profiles are not persisted workflow executions. Existing generic profile and grouped-total RPCs calculate over database rows, not only the 20-row preview.

Added an internal generic plan validator and executor for row count, non-null count, numeric sum/average/min/max, text/boolean distinct count and categorical numeric grouped sums. The executor reuses the existing database RPCs, validates dataset/column identity and bounded results, retains PostgreSQL decimal strings, and fails closed on invalid data. It is not exposed as a user-facing route because approval, permission locking across the entire execution, dataset-bound workflow persistence and history have not been implemented. It is not a complete generic analyst.

Extended the existing Responses transport with a metadata-only generic planning mode, preserving the commerce-facing interface. The new generic interpreter validates the output against authoritative column metadata, rejects incompatible actions, and supports a non-executable clarification response. Routine tests use synthetic data and a mocked provider; no live OpenAI calls were made. Generic execution via a real local database, browser interaction, follow-up context, advanced comparisons, larger-file ingestion and real provider integration remain unverified or unimplemented.

Added an internal signed generic-approval token bound to the authenticated actor, workspace, dataset ID, plan and 30-minute expiry. This token has no user-facing endpoint and does not itself execute or persist a workflow; the issuer must first authorize the dataset and validate the plan. Focused tests reject altered, expired and cross-actor/workspace tokens. After these changes the full Vitest suite passed (210 tests); TypeScript, ESLint, Prettier and `git diff --check` passed. The Python unit suite passed 41 tests. No live OpenAI requests were made, no migration was added or applied, and no browser or real-database end-to-end test was run in this phase.

### Dataset-bound generic workflows — 2026-12-05

Added an additive migration 012 for generic workflow dataset references, plans and results. It reuses the existing profile and grouped-total functions inside the approved workflow transaction, rechecks workspace membership and grants, persists audit and history, and uses the signed approval nonce as the idempotency key. Generic detail responses preserve the existing owner/workspace visibility boundary. The owner reports that the disposable PostgreSQL 17.12 suite passed all twelve migrations under a non-superuser role, including the new generic workflow success, replay, failure and isolation test and injected migration rollback. Existing concurrent approval and revocation tests exercise commerce workflows; generic-specific concurrent sessions have not been verified.

The dashboard and server APIs now prepare dataset-bound generic plans, require an explicit approval, execute through the transactional RPC, and retrieve persisted history. Follow-up planning may use an authorized prior question and validated plan for the same dataset; unsupported filters, comparisons and other operations still require clarification. Automated provider tests use mocks, and no OpenAI calls were made. If a response is lost, the same approval can be retried while it remains valid; after refresh or expiry the user must check history, since generic reconciliation by opaque key has not been implemented. Migration 012 has not been applied to the isolated Supabase stack, and real browser-to-database and live-provider verification remain outstanding.

The owner reports the dedicated generic workflow Playwright test passed 1/1 with synthetic API responses. A full existing-server run passed 14 and failed 6: three commerce input locator ambiguities, a hard-coded port in an origin test, a generic alert locator ambiguity, and a pending-payment navigation failure whose trace did not establish a cause. The test locators and origin were corrected without changing application security; a traced rerun is pending. The generic browser test was subsequently extended for an expired approval, so that added case is not yet verified. The app now permits a fresh plan when the first approval attempt was already expired, while preserving the uncertain-outcome warning for a previously submitted attempt. Full Vitest passed 217 tests; TypeScript, ESLint, formatting, Python unit tests (41), runner preflight tests (4), and concurrency-harness tests (5) passed. The production build succeeded in a separate temporary copy after the final expired-approval UI change, leaving the running server untouched. The earlier synthetic Playwright pass does not verify the real database journey.

### Local generic workflow verification — 2026-12-05

The owner reports that the six previously failing Playwright tests passed 6/6, the generic workflow test passed 1/1 and the complete sequential Playwright suite passed 20/20. These browser tests use synthetic API responses and do not verify browser-to-database execution. All twelve migration source files match the local launcher's pinned checksums; staged migration files 001–011 match their source and 012 was not staged during this verification. The existing local Docker socket returned permission denied, local database TCP returned EPERM, and browser attachment was rejected by the desktop network policy. A request for unsandboxed Docker inspection was rejected by the automatic approval policy. The running migration ledger and migration 012 status could not be independently inspected or changed.

Added a separate two-session generic approval case to the disposable PostgreSQL runner: it requires the second session to block, both sessions to return the same successful workflow, and exactly one workflow with the expected database-calculated result. Python compilation, the five concurrency-harness unit tests and four migration-preflight tests passed. The new generic concurrency case itself was not executed, because this sandbox cannot start the disposable PostgreSQL cluster. No migration or database record was modified and no OpenAI calls were made in this verification.

A direct attempt to run the updated disposable PostgreSQL 17.12 suite in the sandbox stopped at `initdb`: `shmget` returned `Operation not permitted`. No database tests, including the new generic concurrency case, ran in that attempt. The temporary cluster was removed by its runner; no existing cluster or data was touched.

### Phase 2 local-access retry — 2026-12-05

Retried with the permissions available to this task and without requesting escalation. Docker inspection returned permission denied for the local Docker socket; TCP connections to 127.0.0.1 ports 55421 and 55422 returned EPERM. Attaching to the existing local Chrome tab returned the desktop browser network-policy error. The disposable PostgreSQL 17.12 runner again stopped during `initdb` because `shmget` returned `Operation not permitted`; it did not run the new generic concurrency test. The runner removed its own temporary directory and did not modify an existing database.

The twelve source migration names and pinned SHA-256 checksums match. Focused generic workflow/approval Vitest tests passed 9/9; the concurrency-harness and migration-preflight Python unit tests passed 5/5 and 4/4. These checks use mocks or process fixtures and do not verify a running database. Migration 012 was not applied by this task, and the live ledger, actual generic execution, persisted history, isolation, concurrent approvals, expiry and failure recovery remain unverified. No OpenAI calls or hosted Supabase operations were performed.

### Phase 2 authorized continuation — 2026-12-05

The owner authorized local-only verification and migration 012, but this task's sandbox approval policy does not allow the host Docker and loopback access required to execute it; no new access was granted. The existing isolated configuration and pinned migration 012 checksum were checked again. The focused generic workflow and approval Vitest tests passed 9/9, and the concurrency-harness and migration-preflight unit tests passed 5/5 and 4/4. These results do not verify a running PostgreSQL database or the newly added two-session generic concurrency case. No database, migration, browser session, hosted service or OpenAI API was contacted or modified during this continuation; the live migration ledger and all real end-to-end checks remain unverified.

### Generic analyst stale-result correction — 2026-12-05

The user reported unsupported revenue formulas, grouped distinct counts and rankings, along with old results remaining visible under a new question. The currently implemented generic plan and PostgreSQL workflow accept only whole-dataset metrics and grouped numeric sums; the provider instructions explicitly prohibit derived formulas, filtering, grouping beyond sums, ranking and comparisons. For the reported validation errors, the exact provider output was not captured, so a more specific cause is not established. Numeric-typed identifiers are additionally rejected by the current distinct-count validator. These limits have not been removed.

The generic dashboard now hides its previous execution result when the question changes or a new plan is requested, while retaining the previous execution as follow-up context and in persisted history. An existing synthetic Playwright scenario was extended to check that a failed new plan does not display the older answer. Full Vitest passed 217 tests; Python unit tests passed 41; TypeScript, ESLint and the production build passed. Browser verification of this new assertion is pending because this task cannot attach to the local browser. No database migrations or hosted services were modified, and no OpenAI calls were made.

### Grounded generic result explanations — 2026-12-05

The generic analyst now summarizes existing validated, persisted metric and grouped-sum results, identifies highest/lowest groups and top/bottom five for complete group results, and displays exact-decimal percentage shares for complete non-negative groups with a positive total. It explicitly reports excluded rows, rounding, truncation and the existing inclusion of duplicates. These calculations run on returned results without additional provider calls or SQL. The question interface shows the active dataset and supported examples; its provider instructions allow the corresponding fixed grouped-sum plan. Filters, joins, formulas, grouped averages and distinct counts, time comparisons and arbitrary ranking limits remain unsupported and are not represented as completed.

The requested Olist folder was found at `~/Desktop/WEBINTOS-ECOMMERCE-DATABASE`; its payments file has 8,352 rows and fits the 1 MiB limit. The existing CSV parser successfully read it locally with five inferred columns and no duplicate rows; no upload or database import was performed. Order items exceed 1 MiB and separate Olist files are not automatically joined. Browser-to-database and real OpenAI verification remain outstanding. A local browser attempt to `127.0.0.1:3000` returned connection refused; the earlier synthetic history-navigation failure also remains unresolved. No migration was added or applied and no hosted service or OpenAI call was used.

Final checks for these changes: TypeScript, ESLint, Prettier, `git diff --check`, 226 Vitest tests and 41 Python unit tests passed. A production build succeeded in a separate temporary copy without credentials. The focused synthetic result rendering tests passed; no new browser-to-database test or PostgreSQL regression was executed. Previously reported PostgreSQL and Playwright results do not verify this later UI change.

### Local sign-in diagnostics — 2026-12-05

The sign-in action now requires a returned user and session before reporting success, distinguishes recognized invalid credentials from unavailable Auth, and writes only an allowlisted Auth code, HTTP status and fixed stage to the server log; raw provider messages, passwords and session tokens are not logged. Sign-out redirects outside its exception handler. Synthetic tests cover sign-in redirects, invalid credentials, missing sessions, failure handling and the Next.js cookie adapter. The isolated settings specify the expected loopback gateway, while the default environment differs; sandbox restrictions prevent checking the running process environment or reaching the gateway, so the actual cause of the reported login failure remains unverified. The running browser session, local Supabase and database were not modified by this diagnostic work.

The actual Supabase SSR SDK was also tested with a synthetic Auth transport: its session survives recreation of the server client, `getUser` returns the synthetic user and sign-out removes the cookie. TypeScript, ESLint, Prettier and all 235 Vitest tests passed. A targeted Playwright attempt could not launch Chrome in the sandbox (`SIGABRT`/`EPERM`). The user did not know how the currently running server was launched; a local launcher restart and real browser authentication are pending. No credential, account, migration or database changes were made.

### Generic analyst plan consistency — 2026-12-05

The previous UI automatically sent the last successful workflow with each new question, and it displayed rankings and percentage shares for every grouped sum despite those operations not appearing in the approved plan. The UI now uses previous context only when the user opts in and displays only approved metrics and grouped totals. It validates the returned question and dataset before displaying a proposal. The provider prompt no longer advertises rankings or percentages that the persisted plan cannot express. Exact provider output for the reported invalid plans was not captured, so its specific cause is unknown. The advanced operations requested by the user require an authorization-preserving database execution extension and are not yet implemented.

The existing retail CSV parser was exercised locally against `/Users/jay/Desktop/retail_sales_test_5000.csv` without importing it. It parsed 5,000 rows; independent exact-decimal checks produced sales 14,900,295.50, profit 4,053,881.96 and quantity 9,516. These checks do not verify PostgreSQL execution or live AI interpretation.

Verification: 235 Vitest tests, 41 Python unit tests, TypeScript, ESLint, Prettier, `git diff --check` and a production build in an isolated temporary copy passed. The updated Playwright workflow test was attempted but Chrome could not launch in the sandbox (`SIGABRT`/`EPERM`), so the browser regression has not passed. No migration was added or applied, no existing database was changed and no provider calls were made. Validation of model intent against natural language remains probabilistic: structural and authorization checks cannot prove that a provider's otherwise valid action captures the user's entire question.

### Generic analytics version 2 — contract and compatibility

Added separate local-only version 2 plan, result and approval contracts. These validate bounded filters, date-only buckets, arithmetic expressions, conditional metrics, explicit percentage dependencies, ordering and deterministic ranking. Results are checked against the authorized dataset identity, source row count and approved plan, including exact decimal percentage and ranking checks. The existing version 1 API, workflow and history contracts remain unchanged; the version 1 execution endpoint rejects version 2 approval tokens. See [the contract](docs/GENERIC_ANALYTICS_V2_CONTRACT.md). No version 2 provider or database executor has been connected, and no migration was created or applied.

Verification: TypeScript, ESLint, Prettier, `git diff --check`, 271 Vitest tests and 41 offline Python unit tests passed. A production build passed in an isolated temporary copy without environment files or database configuration. No database or provider was contacted. Version 2 contracts, approval and result validation are not evidence of database execution or full version 2 history integration; those remain for a later approved phase.

### Generic analytics version 2 — transactional foundation

Migration `202612010013_generic_advanced_analytics.sql` adds a plan-version marker and service-only execution and detail functions. Its only supported version 2 operation is an unfiltered scalar row count; other operations fail closed. The internal server helper verifies the signed, actor/workspace/dataset-bound approval and compares the persisted plan and result. The privileged database function trusts the server's actor and approval flag; the service credential must remain server-side. The existing version 1 executor and commerce SQL were not replaced. Version 2 is not connected to a public API, UI or existing history route.

The user reports that the complete disposable PostgreSQL 17.12 suite passed on their Mac, including `generic_workflows_v2.sql`, migration 013, statement-timeout cancellation, concurrent identical version 2 approvals, workspace isolation and all thirteen migrations under a non-superuser migration role. The runner also contains version 2 rollback, audit-failure, dataset isolation and version 1 detail checks. This is user-reported local disposable-cluster evidence, not hosted Supabase verification. The commerce regression scripts in the runner run before migration 013, so post-013 commerce execution has not been independently demonstrated by that suite.

In this review, 56 focused Vitest tests, TypeScript, focused ESLint, four runner preflight tests and five concurrency-harness tests passed. An initial Python unittest invocation using package paths failed because the test modules import `run_local` from their own directory; both suites passed when run with unittest discovery. The sandbox attempt to initialize PostgreSQL failed because shared-memory creation was denied; no SQL tests ran in that attempt.

Migration 013 was not applied to the existing local Supabase database by this work. The disposable runner uses a separate temporary socket-only cluster, and neither it nor this review contacted hosted Supabase. The running local migration ledger was not queried in this review, so its current state has not been independently confirmed. The existing local launcher remains fail-closed on its pinned migration manifest and must not be used to apply 013 automatically.

Remaining review gates: the timeout must be active before the executing database statement, and actual PostgREST session enforcement is unverified; the guard cannot prove when the setting was established. Version 2 history routing, PostgREST role behavior, post-013 commerce execution, and version 2 permission-revocation races require separate integration verification. No conclusion that all security or transactional issues are absent is warranted from the disposable tests alone.

### Generic analytics v2 — verification gap follow-up

The disposable PostgreSQL runner now repeats the commerce analytics and workflow tests after migration 013 and contains two-session v2 membership and `intent.execute.read` revocation races in both orders. A test-only audit trigger also forces a running v2 RPC to exceed a previously configured statement timeout, checks SQLSTATE 57014, and checks for workflow and audit rollback. A separate case checks why setting a timeout inside an already running statement is insufficient. These additions are test infrastructure only and do not enable additional analytics.

The user subsequently reports that the updated disposable PostgreSQL 17.12 suite passed, including all thirteen migrations under a non-superuser migration role, post-013 commerce analytics and workflows, v2 timeout SQLSTATE 57014 with rollback, concurrent v2 approvals, membership and permission revocation in both orders, and retries after commit and rollback. The user also reports a read-only inspection of the isolated local Supabase ledger: 001–012 are recorded and 013 is not applied. These are user-reported local results; the sandbox did not independently access either database.

The server-only helper has no callers or public route. It verifies the signed actor-, workspace- and dataset-bound approval before invoking the privileged service-role RPC, which itself checks membership, permissions and dataset workspace; the RPC trusts the service credential for actor and approval identity. The actual PostgREST pre-statement timeout remains unconfigured and unverified, and the HTTP abort timeout does not establish it. Do not enable v2 execution until an actual PostgREST integration test proves cancellation and rollback under the intended database session configuration.

In this follow-up, 277 Vitest tests, 41 Python unit tests, four runner preflight tests, five concurrency-harness tests, TypeScript, ESLint and Prettier passed. The first Prettier check identified a formatting issue in the v2 unit test; it passed after formatting. Docker socket access was denied, and a disposable PostgreSQL initialization failed because shared-memory creation was denied; the subsequent successful checks above were run by the user. No migration was applied to the running database, no environment configuration changed and no hosted service was contacted.

### PostgREST timeout gate investigation

The v2 server helper uses the Supabase service client to call the PostgREST RPC and has no public route. Its HTTP abort signal is not a PostgreSQL statement timeout. PostgREST documents hoisting a function's `statement_timeout` into transaction settings before its main RPC query. A function-specific setting is a candidate that avoids imposing a global limit on commerce and v1, but remains unimplemented for the real migration and unverified on the target PostgREST version and configuration. In particular, if hoisting is disabled, a function-level setting is visible inside the function without necessarily arming its already-running statement; the existing guard alone cannot detect that failure.

An optional disposable-cluster probe (`tests/db/postgrest_timeout_probe.py`, invoked by `run_local.py --postgrest-bin PATH`) prepares the candidate setting only in its temporary database, starts a separate local PostgREST with synthetic credentials, invokes the v2 RPC over HTTP with a test-only slow audit trigger, checks for SQLSTATE 57014 and rollback, and tests same-key retry and replay. It does not exercise the actual Supabase gateway, its deployed settings, or a real application route. Its offline mock test validates probe control flow only. A PostgREST binary was not available in the sandbox, and Docker access was denied, so the probe and its PostgreSQL assertions have not been executed.

The internal v2 helper now maps PostgreSQL cancellation code 57014 to a controlled 503 without exposing database details; a mocked unit test checks the same approval keeps the same idempotency key on retry. V2 remains unwired and must not be enabled until the actual application-to-PostgREST path proves timeout, rollback and safe retry under the intended configuration. No migration was applied to an existing database, and no hosted service was contacted.

Checks in this investigation: all 278 Vitest tests, the probe's one offline mock test, four runner preflight tests, five concurrency-harness tests, TypeScript, ESLint, Prettier and `git diff --check` passed. The mock probe test is not evidence of PostgreSQL or PostgREST execution. No production timeout setting has been installed; choosing and enabling it remains gated on a real integration test and review of the direct-SQL guard implications.

### Disposable Docker PostgREST rehearsal

The user identified the existing isolated stack's images as `public.ecr.aws/supabase/postgres:17.12.0.006` and `public.ecr.aws/supabase/postgrest:v16.6`. The opt-in `python3 tests/db/run_postgrest_docker.py` runner requires those exact image references and their existing local immutable image IDs, uses `--pull=never`, and creates a separate internal Docker network and disposable PostgreSQL/PostgREST containers. Neither service publishes a host port; the disposable PostgreSQL container makes HTTP requests to the disposable PostgREST container over the private network. It initializes synthetic roles and records, applies migrations 001–013 only to that disposable database, and removes only the containers and network it created.

The runner prepares a candidate 150 ms function setting in that disposable database and explicitly configures PostgREST to hoist the timeout. It is designed to check a successful HTTP RPC, a deliberately delayed RPC yielding 57014 with no workflow or audit writes, a same-key retry and replay, and v1/commerce regressions. It does not enable v2 in the application or change migration 013. A successful result would establish behavior for the test configuration, not prove that the existing Supabase gateway has the same hoisting configuration or that direct SQL execution is protected by the same timer.

The Docker socket is denied in the sandbox, so the integration runner has not executed here; its offline preflight unit test and focused v2/commerce unit tests passed. No new claim of a real PostgREST integration result is made until the isolated runner completes. The existing local and hosted Supabase databases and credentials were not accessed by this work.

The user attempted the runner and reported that the initial Docker version check failed before starting the isolated database: Docker treated `--version` as the executable. The version check now explicitly selects `postgrest` as the entrypoint, and an offline regression test asserts the Docker argument order. The real Docker integration remains pending a rerun.

In the next user-run attempt, PostgreSQL 17.12, all thirteen migrations, and the post-013 commerce and v2 SQL tests passed, but Docker reported no published PostgREST port. The output did not establish whether port publishing failed or the PostgREST container had exited. The runner now avoids port publishing entirely, explicitly selects the PostgREST executable, and checks container state when private-network requests fail. Four offline Docker-runner tests and one mocked native probe test passed; the revised real HTTP test remains unverified pending a rerun.

### Generic analytics v2 integration preparation

The user reports that the disposable Docker/PostgREST 16.6 test passed all thirteen migrations, v1/commerce regressions, an 8-second inherited authenticator timeout with SQLSTATE 57014 and workflow/audit rollback, same-key retry/replay, and a fresh connection with timeout zero and hoisting disabled rejecting v2 without writes. The running isolated Supabase ledger was separately reported as 001–012; 013 remains unapplied.

The existing v1 engine remains the default and supports numeric summaries, categorical distinct counts and grouped sums. A separately gated v2 row-count path now issues dataset/actor/workspace-bound approvals, reloads authorized metadata before execution, calls the existing v2 RPC and renders version-aware history. The gate defaults off and requires `WEBINTENTOS_GENERIC_V2_ENABLED=true` in the isolated launcher process. V2 supports only unfiltered row count; v2 follow-up context remains unavailable. Approved v1 grouped results now include a chart based on their persisted totals, with exact values retained in the table.

`scripts/apply_local_013.py` prepares an explicit local-only migration operation: its default mode checks files without a database connection. The `--apply-013` operation is not authorized or executed by this work; it checks pinned migration hashes, local loopback endpoints and the 001–012 ledger before staging 013 and invoking the local migration tool. Migration 013 SHA-256 is `36a193c5e58514714b982ec82fb5db2e746935e5a421d62ee16e118e3c86bc10`. The normal launcher still fails closed on its existing 001–012 manifest and does not automatically apply 013.

The isolated OpenAI key and model are configured, but no provider call was made. The running app was not restarted; no existing database or hosted Supabase was contacted. Actual local PostgREST execution, v2 browser history and live OpenAI interpretation remain unverified.

Local verification for this preparation: 284 Vitest tests, 45 Python unit tests, ten offline Docker-runner tests, TypeScript, ESLint, Prettier, `git diff --check`, and a production build in a temporary copy without environment files passed. The guarded migration's default file-only preflight passed; the operation that applies 013 was not run. The user-reported disposable PostgREST result above remains distinct from these local unit checks and does not verify the existing running stack.

### Advanced generic calculations: local foundation only

The live provider contract still supports only v1 metrics and grouped sums, and `wi_generic_run` rejects other operations. The gated v2 database function supports only an unfiltered row count. These boundaries explain why richer model output cannot be executed; changing the provider prompt alone would misrepresent unsupported operations.

Added a deterministic v2 calculator for validated plans over supplied rows, with exact decimal arithmetic, typed filters, grouped and conditional aggregates, distinct counts, date buckets, grouped or scalar percentages, ranking and calendar-period growth. Results are checked against the v2 result contract. The v2 result component displays grouped, percentage, growth and ranked values. **This calculator is not connected to the provider, authorization, database or history and is not a completed customer workflow.** Existing routes retain their previous restrictions. The retail CSV is read only in an explicitly opted-in local test; it is not imported or sent to an AI provider.

The v1 interpreter now includes the `unavailable` flag in metadata when relevant, so the provider is informed when a numeric column cannot support statistics. This does not enable advanced v1 plans. With `WI_RETAIL_TEST_FILE` pointing to the local 5,000-row CSV, the complete Vitest suite passed (38 files, 297 tests), including exact totals and grouped/ranked, percentage, distinct, monthly growth and filtered calculations checked against independent Python Decimal calculations. TypeScript, ESLint and `git diff --check` passed. No live provider call, database execution, browser test or migration was performed in this work.

### Advanced generic execution integration, pending database verification

Added migration 014 with service-only, workspace-authorized snapshot and commit functions. The application checks an actor/workspace/dataset-bound signed approval, calculates from the returned snapshot, and submits the result for an atomic commit that locks authorization and dataset rows, verifies the snapshot hash, persists workflow and audit records, and handles duplicate requests. Calculation is in the server process outside the database transaction; the commit rechecks snapshot identity and permissions. The new OpenAI structured-plan interpreter, dashboard approval, and follow-up paths are behind the default-off advanced gate. Existing v1 and the simple v2 count path remain separate.

Migration 014 requires 013 and neither was applied to the existing local Supabase database. The sandbox's disposable PostgreSQL attempt failed during initdb because shared-memory creation was denied. The user subsequently reports that the same PostgreSQL 17.12 disposable suite passed in normal Terminal, including migrations 001–014, `generic_workflows_v2.sql`, `generic_advanced_execution.sql`, transactional persistence and isolation, and the runner's existing concurrent v2 approval/revocation and recovery cases. Those concurrency cases exercise the pre-existing v2 function; separate concurrent tests of migration 014's snapshot/commit path remain outstanding. One explicitly requested live OpenAI attempt failed before receiving an HTTP response; token usage and any provider-side charge are unknown. No real plan, local Supabase execution or browser journey was verified. Keep both v2 gates disabled until the new concurrency cases and actual local end-to-end workflow pass.

### Local integration preparation

The explicit migration 013 guard now recognizes the independently pinned 014 source file while still staging only 013 and rejecting wildcard or multiple database port bindings. A separate explicit 014 guard requires the reviewed 001–013 ledger and staged files, checks the same local endpoint restrictions, and verifies the service-only RPC privileges after application. Neither command was run with its apply flag, and the previously reported wildcard binding still fails these guards. The script checksums changed and any database operation remains subject to the user's prior approval requirements.

Ten offline migration guard tests, 65 focused Vitest tests, TypeScript, focused ESLint, Prettier and `git diff --check` passed. The local environment has an OpenAI key and a model configured; an unauthenticated browser request reached the provider and reported missing authentication. A separate sandbox request failed DNS resolution, so this does not verify the application's authenticated provider call. Provider failures now log only a safe network category or HTTP status, without credentials, prompts or response bodies. The browser dashboard was reachable but was not signed in. No migration was applied, no database was modified, and the advanced browser-to-database journey remains unverified.

The complete Vitest suite subsequently passed 308 tests with the local retail fixture, and the complete ESLint check passed.

The v2 execution helper now rechecks the advanced feature flag for an already-issued advanced approval before requesting a dataset snapshot. Disabling the advanced flag therefore prevents that approval from starting advanced execution while leaving the separately gated simple v2 count path unchanged. Two focused Vitest files passed (25 tests), as did TypeScript, focused ESLint and `git diff --check`. The existing database and migration guards were not changed in this follow-up; actual provider and browser-to-database execution remain unverified.

### Independent local integration preparation

Added `scripts/independent-local-preflight.py` as a read-only host preflight for a proposed separate project. It verifies all fourteen source migration hashes, checks proposed Docker resource names and local port availability, and does not start services or access the existing database. The script parsed and its migration checksum check passed in the sandbox; Docker and port checks have not run on the host. The separate Supabase setup, migration application, authentication, OpenAI calls and browser-to-database workflow remain unimplemented or unverified.

Added `scripts/run_independent_integration.py` for host execution. It pins a public Supabase self-hosted commit, constructs an isolated four-service Compose configuration with explicit IPv4 loopback ports, checks migration hashes, runs real Auth/PostgREST and database checks, and removes only run-labeled disposable resources. Offline mocked checks exercised configuration rejection, cleanup ownership and API control flow; syntax, migration checksum validation and `git diff --check` passed. Docker was not invoked and none of the real integration checks have run from this runner. It does not call OpenAI or test the application browser journey.

### Generic advanced result charts

The v2 result view previously rendered a chart only for results with exactly one metric. It now renders a separately labelled bar chart for each suitable grouped metric, retains exact table values, and identifies unavailable values and charts limited to the first twelve groups. The focused result, calculator and execution Vitest files passed (21 tests), along with TypeScript and focused ESLint. Actual v2 execution, provider interpretation and browser rendering remain unverified; the advanced route remains gated until the required local database integration is verified.

### High-cardinality generic analytics

The v2 calculator now retains up to 10,000 intermediate groups, including all inputs to percentage and ranking steps. The result contract allows up to 8 MiB in its expanded form; the existing migration 014 still enforces its 262,144-byte stored JSONB limit. Large results are encoded losslessly using a versioned compact representation and decoded and validated for execution details and follow-up context. Results that cannot fit are rejected explicitly; no groups are silently discarded. Existing small results keep their original format.

With the local 5,000-row retail CSV as an offline fixture, all 40 Vitest files and 316 tests passed, including complete 5,000-order grouping, ranking, contribution and compact-result round trips. TypeScript, ESLint, Prettier and `git diff --check` passed. The user reports that the updated disposable PostgreSQL 17.12 suite passed, including all fourteen migrations and the new compact-result persistence and replay checks. This does not establish that the running application or its existing Supabase database executed the new path.

No migration was applied to the existing local Supabase database. Its last user-reported ledger contained 001–012. The existing migration guard still rejects the previously observed wildcard PostgreSQL port bindings, and both v2 feature flags remain default-off. The 013 file-only preflight passed; 014's file-only preflight requires 013 to have been staged first. Real provider interpretation, application-to-database execution, charts, and persisted history on the user's uploaded dataset remain unverified.

### Generic v2 result clarity

Immediate v2 results and authorized history details now include column names from the server-loaded dataset profile, while redacted non-owner details cannot include them. Result tables use those names and distinguish null from empty grouping values. Aggregate results also display considered-row, missing, invalid and division-by-zero diagnostics from the calculator. The history schema remains compatible with existing records that do not include names. Six focused Vitest files passed (49 tests), including offline calculations using the 5,000-row retail CSV, execution and history routes, and redaction; TypeScript, focused ESLint, Prettier and `git diff --check` passed. These checks do not establish a live OpenAI, local Supabase or browser-to-database journey. No database, Docker or environment configuration was changed.

### Generic v2 business explanations

The v2 results component now labels aggregate metrics using authorized column names, explains percentage denominators and applicable filters, and shows the first ranked group with its exact calculated value. It does not ask the AI to calculate an answer. The chart remains limited to the first twelve displayed groups with an explicit notice; complete calculated results remain in the table.

Five focused Vitest files passed (45 tests) with the local 5,000-row retail CSV fixture. A server-rendered result from that fixture displayed the highest-ranked product and its calculated profit, as well as a chart; this was an offline component test, not browser-to-database verification. TypeScript and focused ESLint passed. One real OpenAI adapter attempt supplied the question and column metadata only, but failed at DNS resolution before receiving a provider response. No real OpenAI plan or token usage was verified. No database, Docker, migration or environment configuration was changed.

### Real provider planning check

With network permission for this turn, DNS resolved and the existing OpenAI Responses adapter received three HTTP 200 responses using the configured isolated provider settings. The first structurally valid plan for regional percentage of total lacked a separate overall-total aggregate; a second correctly used an ungrouped denominator but guessed an unrequested ranking limit. The planner instructions now explicitly require a separate total denominator for contribution and clarification instead of guessing an unspecified ranking limit. These are instructions, not a guarantee of semantic correctness; users must review each proposed plan.

The third request explicitly asked for the top ten regions. Its validated four-step plan was calculated against the local 5,000-row CSV fixture and matched independently checked regional shares and ranking. This was a real provider response followed by an offline fixture calculation, not execution of the uploaded database dataset or a browser journey. Only the question and column metadata were sent to OpenAI, not CSV rows. Reported provider usage was 8,724 tokens total across the three requests (8,013 input and 711 output). Five focused Vitest files passed (78 tests), along with TypeScript and focused ESLint. No migration, local database, Docker resource, hosted Supabase project or environment file was changed.

### Category comparison across periods

Added the explicitly approved `period_compare` v2 operation. It compares two named calendar buckets for one category dimension, applies the requested strict increase/decrease conditions to the preceding aggregate's metrics, and records groups missing a period, with unavailable metrics or with undated rows. It preserves exact values, distinct-count behavior, approval binding, compact history encoding and plan/result validation. The results view names the bucket size, periods, metrics and missing-data counts. It does not infer comparison periods or replace missing values with zero.

Against the local 5,000-row fixture, an independently calculated February-to-March 2024 comparison found Fashion: sales 150935.50 to 142761.00 and distinct orders 44 to 47. Focused tests cover this fixture, missing periods, unavailable values, undated rows, tampering, invalid periods and compact storage. Seven focused Vitest files passed (87 tests); TypeScript and focused ESLint passed. This is offline fixture verification, not database or browser verification.

Three real OpenAI calls for the new operation each returned HTTP 200, but none yielded a verified complete comparison: one failed validation, one added an unrequested status filter and an unsupported rank, and one returned only an aggregate with an unrequested non-empty filter. The interpreter now fails closed when a high-confidence opposing-trend selection lacks both comparison directions; provider instructions were also clarified. These changes have not been reverified with a live provider, and the heuristic does not ensure general plan fidelity. The calls used 9,704 tokens total (8,985 input and 719 output). One diagnostic call sent the fixture's per-column missing counts in addition to names, types and indexes; no CSV rows or credentials were sent. The normal application interpreter strips those counts before calling the provider. No hosted Supabase, local database, Docker resource, migration or environment configuration was modified.

The full Vitest suite subsequently passed 319 tests across 40 files with the retail fixture. Full ESLint and Prettier checks passed, as did an isolated production build without environment files. These results do not change the live-provider or uploaded-database status above.

### Comparison changes and calendar trends

Added an explicitly approved `period_change` step using `(later - earlier) / earlier` with decimal rounding and an unavailable result for a zero denominator. Added quarter buckets and ranking of calendar-growth results. The retail fixture's February-to-March category comparison independently matched Fashion sales change -5.42% and distinct-order change +6.82%; monthly extrema and quarterly totals also matched independent calculations. These are fixture calculations, not uploaded-database results.

One real OpenAI request returned a structurally valid comparison and percentage-change plan, but also invented an empty-text filter. The interpreter now asks for clarification when a provider-supplied text-filter literal is empty or absent from the user's question or explicitly selected prior question. This conservative safeguard can reject synonyms and does not prove all other filters match user intent. The new filter guard has not been reverified with a live provider. That request used 3,573 tokens (3,213 input, 360 output); only question and column metadata were sent, not rows.

The guarded 013 migration attempt stopped at Docker access before staging or applying a migration. The user previously reported wildcard database port bindings, which the unchanged guard rejects. No Docker configuration, database, migration, environment file or hosted Supabase project was changed. The full Vitest suite passed 322 tests across 40 files with the fixture; TypeScript, ESLint and Prettier passed. An isolated build initially could not find Next.js in its temporary environment; after correcting that temporary PATH, the production build passed. The five requested browser-to-database questions and live persistence remain unverified.

The final text-filter safeguard also checks word boundaries, so a proposed value such as `East` is not treated as explicitly requested merely because it appears inside another word. The full 322-test suite, TypeScript, ESLint, Prettier and the isolated production build passed again after this change. The safeguard has not been verified against another live OpenAI response.
