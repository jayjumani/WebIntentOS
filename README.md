# WebIntentOS

WebIntentOS is an intent-driven business application. The first read-only slice is implemented locally: an authorized analyst can submit a supported request for orders with pending payments, inspect verified results, and return to persisted execution history. It has **not** been verified end to end against a real Supabase project or the original dataset. Demo retention cleanup is defined locally but is not scheduled or deployed.

## Set up a non-production workspace

Use Node.js 24, npm, Python 3 and `psql`. Install dependencies with `npm ci` if needed. Copy `.env.example` to `.env.local` only if that file does not already exist; never overwrite an existing configuration. Set:

- `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to the non-production project URL and publishable key. These are browser-visible.
- `SUPABASE_SECRET_KEY` to the project's server-only secret key. The application uses fixed workflow RPCs, but the key itself is a privileged service credential that can bypass RLS and access other resources granted to `service_role`. Never put it in a `NEXT_PUBLIC_` variable or commit it.
- `WEBINTENTOS_CLOCK_MODE=demo` (default) or `real`; `WEBINTENTOS_DEMO_DATE` defaults to `2026-11-30`. The business timezone is `Asia/Kolkata`. The source timestamp timezone is unknown.
- `SUPABASE_DB_URL` in the shell environment for connectivity checks and approved imports; it is a secret, never browser-visible. Remote connections require `sslmode=verify-full` and a trusted CA. Shell commands do not automatically load `.env.local`.

`npm run check:db` explicitly loads `.env.local` and performs a read-only `SELECT 1` through `psql`. It supplies discrete libpq connection parameters and a temporary, owner-only password file that it removes after use; credentials are not placed in command-line arguments. On failure it prints a fixed error category and, when available from PostgreSQL, a SQLSTATE. Server errors can also include an allowlisted, redacted excerpt; unknown failures show fixed diagnostic signals and the process exit status. It does not print the connection URL or raw database errors. A shell-provided database URL takes precedence over `.env.local`. Supported database URL options are `sslmode` and `sslrootcert`.

The project owner reports that the inspected Supabase dashboard identifies its main branch as **PRODUCTION**, and its SQL editor reports PostgreSQL **17.12** (`server_version_num` 170012). Never use it for synthetic tests. The inspection found no application objects but did not find a migration-history table, so it does not prove a migration ledger baseline. A trusted administrator must reconcile that baseline and obtain explicit approval before any hosted changes. Creating a Supabase dashboard branch can initialize migration history on the main project; use a separate isolated project for platform testing and do not create a production-linked branch without approval. See [deployment readiness](docs/POSTGRES_17_READINESS.md).

Review all four files in `supabase/migrations` in filename order. Migration 003 requires a single transaction and a runner that stops on the first error; it rejects an unwrapped stop-on-error execution. Migration 004 must also execute transactionally and requires permission to create a trigger on `auth.users`; that platform privilege has not been verified. A manual `psql` runner must use `--single-transaction` and `ON_ERROR_STOP=1`, but running migrations manually does not by itself maintain the Supabase migration ledger. The existing three-file rehearsal refuses the new migration set until reviewed and updated. Verify the chosen managed runner on a disposable Supabase project before any approved hosted deployment. PostgreSQL 17.12 compatibility has not been verified. See the [proposed rehearsal plan](docs/SUPABASE_MIGRATION_REHEARSAL.md).

The 90-day demo cleanup is `app_private.prune_demo_history`, an administrator-only, manually invoked function. All workspaces start with retention profile `unconfigured`; an administrator must explicitly mark a confirmed demo workspace `demo_90_days` before it will run. It protects active/uncertain workflows and retained linked audit records, cleans dependent rows transactionally, and limits each pass. Nothing schedules it. Establish and approve a schedule separately for demo use; this is not a production retention policy. See [database schema](docs/DATABASE_SCHEMA.md).

Migration 004 defines an Auth insert trigger that creates one workspace, owner-designated admin membership and initial explicit grants in the same transaction as the Auth user. Do not separately create another workspace for new users after that trigger is enabled. Existing users are not backfilled; reconcile them through a separately reviewed process. Keep direct Supabase sign-up disabled until the migration, trigger, ownership, permissions and registration path are verified on an approved isolated project. The server-side registration action checks a service-only readiness RPC before calling Auth, but that check cannot control clients calling Supabase Auth directly. Viewer accounts cannot execute intents, and a user with more than one active workspace is rejected until a workspace selector exists.

For a separately approved isolated environment, configure its Auth Site URL and allowlisted redirect URL for the intended application origin, enable email confirmation, and set the **Confirm signup** email link to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&state={{ .Data.confirmation_state }}`. Registration generates a random browser-bound state; the confirmation link must be opened in the same browser within one hour. This prevents a different browser's signup link from silently switching the user's session. This app supports the token-hash flow at `/auth/confirm`, not a PKCE authorization-code callback. The server checks the state, exchanges the token using the cookie-backed client and redirects to a fixed local sign-in state; expired or malformed links fail safely. Test actual email template interpolation, delivery, browser binding and session cookies before enabling signup. Do not make these configuration changes on the existing production project. See [Supabase's Next.js confirmation guidance](https://supabase.com/docs/guides/getting-started/tutorials/with-nextjs).

## Dataset import: separate approval required

The original dataset at `/Users/jay/Desktop/WebIntentOS_Demo_Dataset` has not been modified or imported. The read-only preflight in [reports/dataset-preflight.json](reports/dataset-preflight.json) is not evidence of an import. The importer fails closed unless a trusted administrator independently verifies and approves a separate non-production Supabase project and lists its reference in the Git-ignored `.import-approved-projects.json`, a JSON array such as `["<approved-non-production-project-ref>"]`. No allowlist file is supplied or created automatically. The known production project is always rejected, even if listed. This file is an administrative attestation, not automatic proof that a project is non-production. The importer accepts only the approved direct database hostname on port 5432, database/user `postgres`, `sslmode=verify-full`, and an absolute readable `sslrootcert`; poolers and local endpoints are rejected. A matching reference and CA-verified hostname identify the endpoint, not its environment classification.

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

Playwright requires its Chromium browser or an installed Chrome configured through `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. Browser tests include synthetic intercepted API responses; they do not establish hosted integration. `python3 tests/db/check_syntax.py` parses top-level migration syntax with local PostgreSQL `ecpg`; it cannot validate PL/pgSQL bodies. `python3 tests/db/run_local.py --pg-bin /path/to/postgresql-17.12/bin` requires and verifies PostgreSQL 17.12 by default, then creates a new, socket-only disposable cluster and runs only synthetic fixtures; it never reads `.env.local` or connects to an existing database. No PostgreSQL 17.12 test run has yet been completed. Local verification does not establish production suitability. The cleanup has no scheduler, and administrative audit and user-management interfaces are not implemented.

See [first slice](docs/FIRST_SLICE.md), [API contracts](docs/API_CONTRACTS.md), [database schema](docs/DATABASE_SCHEMA.md), [permissions](docs/PERMISSION_MATRIX.md), [workflow execution](docs/WORKFLOW_EXECUTION.md), [dataset assessment](docs/DATASET.md) and [decisions](docs/DECISIONS.md).
