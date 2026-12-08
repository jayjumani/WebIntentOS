# WebIntentOS

WebIntentOS is an intent-driven business application. The first read-only slice is implemented locally: an authorized analyst can submit a supported request for orders with pending payments, inspect verified results, and return to persisted execution history. It has **not** been verified end to end against a real Supabase project or the original dataset. Demo retention cleanup is defined locally but is not scheduled or deployed.

The advanced generic analytics path is implemented behind default-off gates. It asks the provider for a structured plan, requires a signed approval, calculates from an authorized database snapshot and atomically persists after the database rechecks permissions and snapshot identity. It requires migrations 013 and 014: the last reported isolated Supabase ledger contained 001–012, while the user reports the disposable PostgreSQL suite passed all 14. The path has not been verified against the running Supabase database or a real AI provider; the running workflow therefore remains limited to the existing v1 actions.

## Set up a non-production workspace

### Isolated local Supabase

The separate `local-supabase` configuration uses Docker, loopback-bound local ports and a local Mailpit inbox. With Docker Desktop running and Node 24 available, start it from a normal terminal:

```sh
node scripts/local-supabase.mjs start
```

The launcher copies only the reviewed migrations 001–008 into the isolated local project, starts the local stack, checks its migration ledger and registration-readiness RPC, and creates the ignored, owner-only `.env.webintentos-local` file without displaying its keys. It does not read or replace `.env.local`, link a project, or use the hosted database. Initial image downloads can take several minutes. It refuses unexpected migration files, different hashes, non-loopback endpoints or a local public key that the application cannot validate.

Add your `OPENAI_API_KEY` and `OPENAI_MODEL` privately to `.env.webintentos-local` when ready for real AI requests. Then run:

```sh
node scripts/local-supabase.mjs dev
```

Open `http://127.0.0.1:3000`; signup confirmation emails appear at `http://127.0.0.1:55424`. Open the confirmation link in the same browser used to register. The launcher supplies local environment values to Next.js explicitly, so they take precedence over the existing `.env.local`. Never paste the local settings file or keys into chat. Local signup, sample CSV persistence and the four analytics endpoints have been verified; the complete AI-powered journey has not.

### Hosted or other non-production configuration

Use Node.js 24, npm, Python 3 and `psql`. Install dependencies with `npm ci` if needed. Copy `.env.example` to `.env.local` only if that file does not already exist; never overwrite an existing configuration. Set:

- `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to the non-production project URL and publishable key. These are browser-visible.
- `SUPABASE_SECRET_KEY` to the project's server-only secret key. The application uses fixed workflow RPCs, but the key itself is a privileged service credential that can bypass RLS and access other resources granted to `service_role`. Never put it in a `NEXT_PUBLIC_` variable or commit it.
- `WEBINTENTOS_CLOCK_MODE=demo` (default) or `real`; `WEBINTENTOS_DEMO_DATE` defaults to `2026-11-30`. The business timezone is `Asia/Kolkata`. The source timestamp timezone is unknown.
- `SUPABASE_DB_URL` in the shell environment for connectivity checks and approved imports; it is a secret, never browser-visible. Remote connections require `sslmode=verify-full` and a trusted CA. Shell commands do not automatically load `.env.local`.

`npm run check:db` explicitly loads `.env.local` and performs a read-only `SELECT 1` through `psql`. It supplies discrete libpq connection parameters and a temporary, owner-only password file that it removes after use; credentials are not placed in command-line arguments. On failure it prints a fixed error category and, when available from PostgreSQL, a SQLSTATE. Server errors can also include an allowlisted, redacted excerpt; unknown failures show fixed diagnostic signals and the process exit status. It does not print the connection URL or raw database errors. A shell-provided database URL takes precedence over `.env.local`. Supported database URL options are `sslmode` and `sslrootcert`.

The project owner reports that the inspected Supabase dashboard identifies its main branch as **PRODUCTION**, and its SQL editor reports PostgreSQL **17.12** (`server_version_num` 170012). Never use it for synthetic tests. The inspection found no application objects but did not find a migration-history table, so it does not prove a migration ledger baseline. A trusted administrator must reconcile that baseline and obtain explicit approval before any hosted changes. Creating a Supabase dashboard branch can initialize migration history on the main project; use a separate isolated project for platform testing and do not create a production-linked branch without approval. See [deployment readiness](docs/POSTGRES_17_READINESS.md).

Review all eight files in `supabase/migrations` in filename order. Migrations must be run transactionally with a runner that stops on the first error. Migration 003 rejects an unwrapped execution; migration 004 requires permission to create a trigger on `auth.users`; migrations 005–008 add commerce import, analytics, approved workflows and recovery. Platform privileges and these migrations have not been verified on Supabase. A manual `psql` runner must use `--single-transaction` and `ON_ERROR_STOP=1`, but running migrations manually does not by itself maintain the Supabase migration ledger. The separate rehearsal harness pins all eight migrations; its hosted execution remains unverified. Verify the chosen managed runner on a disposable Supabase project before any approved hosted deployment. See the [rehearsal plan](docs/SUPABASE_MIGRATION_REHEARSAL.md).

The 90-day demo cleanup is `app_private.prune_demo_history`, an administrator-only, manually invoked function. All workspaces start with retention profile `unconfigured`; an administrator must explicitly mark a confirmed demo workspace `demo_90_days` before it will run. It protects active/uncertain workflows and retained linked audit records, cleans dependent rows transactionally, and limits each pass. Nothing schedules it. Establish and approve a schedule separately for demo use; this is not a production retention policy. See [database schema](docs/DATABASE_SCHEMA.md).

Migration 004 defines an Auth insert trigger that creates one workspace, owner-designated admin membership and initial explicit grants in the same transaction as the Auth user. Do not separately create another workspace for new users after that trigger is enabled. Existing users are not backfilled; reconcile them through a separately reviewed process. Keep direct Supabase sign-up disabled until the migration, trigger, ownership, permissions and registration path are verified on an approved isolated project. The server-side registration action checks a service-only readiness RPC before calling Auth, but that check cannot control clients calling Supabase Auth directly. Viewer accounts cannot execute intents, and a user with more than one active workspace is rejected until a workspace selector exists.

For a separately approved isolated environment, configure its Auth Site URL and allowlisted redirect URL for the intended application origin, enable email confirmation, and set the **Confirm signup** email link to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&state={{ .Data.confirmation_state }}`. Registration generates a random browser-bound state; the confirmation link must be opened in the same browser within one hour. This prevents a different browser's signup link from silently switching the user's session. This app supports the token-hash flow at `/auth/confirm`, not a PKCE authorization-code callback. The server checks the state, exchanges the token using the cookie-backed client and redirects to a fixed local sign-in state; expired or malformed links fail safely. Test actual email template interpolation, delivery, browser binding and session cookies before enabling signup. Do not make these configuration changes on the existing production project. See [Supabase's Next.js confirmation guidance](https://supabase.com/docs/guides/getting-started/tutorials/with-nextjs).

## Dataset import: separate approval required

The original dataset at `/Users/jay/Desktop/WebIntentOS_Demo_Dataset` has not been modified or imported. The read-only preflight in [reports/dataset-preflight.json](reports/dataset-preflight.json) is not evidence of an import. The importer fails closed unless a trusted administrator independently verifies and approves a separate non-production Supabase project and lists its reference in the Git-ignored `.import-approved-projects.json`, a JSON array such as `["<approved-non-production-project-ref>"]`. No allowlist file is supplied or created automatically. The known production project is always rejected, even if listed. This file is an administrative attestation, not automatic proof that a project is non-production. The importer accepts only the approved direct database hostname on port 5432, database/user `postgres`, `sslmode=verify-full`, and an absolute readable `sslrootcert`; poolers and local endpoints are rejected. A matching reference and CA-verified hostname identify the endpoint, not its environment classification.

The local flat-commerce upload at `/dataset` accepts one UTF-8 `.csv` up to 1 MiB and 10,000 order-item rows. Required columns are order ID, order date (`YYYY-MM-DD`), customer name, product name, region, quantity and unit price; customer ID, product ID and a currency column are optional. Repeated order IDs are allowed for multiple items, but date, customer and region must agree across the order. Reasonable header aliases can be corrected in the preview. An administrator explicitly supplies one three-letter dataset currency, and any recognized or mapped currency column must match on every row. Decimal values are stored as exact PostgreSQL numerics. The implemented commerce analytics calculate revenue as quantity times unit price and average order value as revenue divided by the number of distinct orders. Only mapped fields are imported; order items do not create order statuses or payment records. The existing pending-payment workflow therefore does not query this dataset. Migration 005 is required for upload; 006 and 007 add analytics and approved workflows, and 008 adds recovery lookup. The owner reports all eight migrations passed the local synthetic suite; isolated Supabase verification remains outstanding and no hosted migration has been applied. Preview records expire after 24 hours but are physically cleaned on a later preview request for that workspace; unattended cleanup needs a scheduler before production use. See ADR-030.

Only after confirming the target and migrations, obtaining explicit approval for the original-data import, creating an empty target workspace and privately setting `SUPABASE_DB_URL` for that project, an administrator can run:

```sh
python3 scripts/import-dataset.py /Users/jay/Desktop/WebIntentOS_Demo_Dataset --workspace '<workspace UUID>' --report /private/tmp/webintentos-import-report.json --project-ref '<approved-project-ref>' --confirm-nonproduction
```

The importer snapshots and validates the files, stages source values, and promotes customers, orders and payments in a transaction. A committed identical rerun is a no-op; a changed source or an untracked nonempty workspace is rejected. A file report covers validation only; a committed restricted `app_private.import_runs` record proves promotion. If the connection is lost, check that record before any retry. Source timestamps are preserved without assigning a timezone and source inconsistencies are not silently corrected. No project is approved by default; do not add a reference until the owner has approved it and its environment has been independently verified.

## Run and test

Start with `npm run dev`, open [http://localhost:3000](http://localhost:3000), sign in with the configured project user, submit “Find orders with pending payments placed in the last seven days”, and open the resulting execution or history after a reload. The seven dates include the configured business date; in default demo mode they are November 24–30, 2026. Results show the date window, clock mode and available import coverage. With no imported records, results may be empty; no records or metrics are fabricated. Only the owner with current order/payment grants can retrieve rows. The current-page filter does not search unloaded pages.

```sh
npm run typecheck
npm run lint
npm run format:check
npm test
python3 -m unittest discover -s tests/unit -p '*_test.py'
npm run test:e2e
npm run build
```

Playwright requires its Chromium browser or an installed Chrome configured through `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. Browser tests include synthetic intercepted API responses; they do not establish hosted integration. `python3 tests/db/check_syntax.py` parses top-level migration syntax with local PostgreSQL `ecpg`; it cannot validate PL/pgSQL bodies. `python3 tests/db/run_local.py --pg-bin /path/to/postgresql-17.12/bin` requires and verifies PostgreSQL 17.12 by default, then creates a new, socket-only disposable cluster and runs only synthetic fixtures; it never reads `.env.local` or connects to an existing database. The owner reports that this full suite passed on PostgreSQL 17.12 for all eight migrations. A separate authorization/identifier prototype is not a hosted test. Local verification does not establish production suitability. The cleanup has no scheduler, and administrative audit and user-management interfaces are not implemented.

See [first slice](docs/FIRST_SLICE.md), [API contracts](docs/API_CONTRACTS.md), [database schema](docs/DATABASE_SCHEMA.md), [permissions](docs/PERMISSION_MATRIX.md), [workflow execution](docs/WORKFLOW_EXECUTION.md), [dataset assessment](docs/DATASET.md) and [decisions](docs/DECISIONS.md).

### Commerce question planning

To enable local AI plan review, privately edit the existing `.env.webintentos-local` and set `OPENAI_API_KEY` and `OPENAI_MODEL` to your API key and a model your account can use with the Responses API and structured outputs. Keep the other settings intact, save the file, stop the existing local development server, and restart it with `node scripts/local-supabase.mjs dev`. Never put the key in a `NEXT_PUBLIC_` variable or paste it into chat. The question is sent to OpenAI and requests may incur charges; avoid sensitive data in questions. With no provider configured, the planner shows an unavailable message and does not execute. Review the validated proposal and explicitly approve it to run the registered analytics actions. Completed or failed runs can be revisited in execution history. “Last N months” includes the current business month through the configured business date. Review the displayed date range and operations before approval. See [API contracts](docs/API_CONTRACTS.md).

Generic dataset question results are hidden when a new question is entered or planned; earlier executions remain available in history. Prior analysis is sent as context only when the user explicitly selects that option. Generic plans support whole-dataset counts, selected numeric statistics and sums grouped by a text or boolean category. The grouped operation excludes and reports rows with missing group or value, returns at most 100 groups and indicates truncation. Derived revenue formulas, grouped distinct counts or averages, filtering, HAVING, rankings, percentage contributions, time-period comparisons and cross-file joins are not supported. Duplicate and returned rows are not silently excluded; users must not assume revenue or return policies that have not been explicitly defined.
