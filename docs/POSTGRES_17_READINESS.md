# PostgreSQL 17.12 and production deployment readiness

Status: **not ready for production deployment**. This assessment uses the owner's SQL Editor and dashboard observations and the earlier read-only inventory; this verification did not connect to the project. The owner reports PostgreSQL 17.12 (`server_version_num = 170012`), database `postgres`, a missing `supabase_migrations.schema_migrations` relation, and a main branch labeled PRODUCTION. Treat the project as production regardless of its original intended use.

**Update, 2026-12-04:** The owner reports that the full synthetic regression suite passed in a disposable PostgreSQL 17.12 cluster (`server_version_num = 170012`), with all eight migrations applied under a non-superuser migration role. The run included the PostgreSQL 17 `MAINTAIN` assertions, migration rollback, RLS, onboarding, commerce import, analytics, workflows, reconciliation, concurrent approvals and revocation races. See the [development log](../DEVELOPMENT_LOG.md) for the reported output. The sandbox itself could not initialize PostgreSQL shared memory. This is local PostgreSQL evidence, not a Supabase rehearsal.

The original review below covers migrations 001–003; migrations 004–007 have since been added. Migration 004's trigger on platform-owned `auth.users`, function ownership, grants, registration readiness, RLS, rollback and migration-ledger behavior still require a separate platform review and rehearsal.

Migration 004's provisioning and readiness functions are `SECURITY DEFINER` with empty `search_path`; the provisioning function is revoked from `PUBLIC`, `anon`, `authenticated` and `service_role`, while readiness is granted only to `service_role` among those roles. Their owner is the migration role, which must remain trusted and able to write the workspace, membership, owner and permission tables. Creating the trigger requires sufficient privilege on platform-owned `auth.users`; the local fixture explicitly grants `TRIGGER` and gives its synthetic migration owner `BYPASSRLS`, neither of which establishes hosted privileges. The Auth trigger creates its records inside the Auth insert transaction. Dataset and import-history browser roles have SELECT subject to RLS and no direct writes; the broad Supabase `service_role` may bypass RLS and must remain server-only. Check actual ownership, inherited/default grants, role attributes, trigger execution, ACLs and RLS on an approved isolated project. Never add permanent grants merely to pass a test.

The earlier PostgreSQL 16.15 evidence and subsequent local PostgreSQL 17.12 regression are distinct from HTTP and platform verification; database tests do not establish real Supabase Auth or browser-to-database authorization.

## Migration review

The three files must run in filename order. Their current SHA-256 hashes are:

| Migration                           | SHA-256                                                            |
| ----------------------------------- | ------------------------------------------------------------------ |
| 202612010001_workspace_and_data.sql | `9a9fbde9e5b0f3e3d1fd1745de47cd89ac1b99cde3bcb2bb1fc16ebf805cded3` |
| 202612010002_import_staging.sql     | `c2d3740201852407ae955228acc13d813a999e644c2fcd918d94da2cfdca301e` |
| 202612010003_read_workflows.sql     | `8d8b0064fa9dfd2591b2caf7f2a48413e6d75ade4f6036c3ce86521dca291fb1` |

- **001:** Creates the workspace, membership, permission, order and payment structures, RLS policies, a trusted `SECURITY DEFINER` permission helper, and the non-login RLS-bound reader role. It requires the existing Supabase Auth schema and roles, the ability to create the reader role and grant it `authenticated`, and sufficient schema privileges. The helper's owner must remain trusted and able to read its membership/permission tables without recursive RLS. The earlier inventory reported relevant privileges for the inspected session, but the actual deployment identity and inherited/default grants still need verification at deployment time.
- **002:** Depends on 001's private schema and workspaces. Creates staging and provenance tables, their keys and access revocations. No specific PostgreSQL 17 incompatibility was identified by inspection; verify effective inherited privileges in the real Supabase configuration.
- **003:** Depends on both earlier files, including their specifically named constraints, reader role, tables and policies. The ownership changes require role-membership `SET` privileges, public-schema `CREATE` and suitable ownership privileges. It revokes client RPC execution and grants `service_role` execution before ownership transfers. The temporary role and schema privileges are then revoked. Fixed RPCs and the permission helper use an empty `search_path`; `service_role` remains a broad privileged credential and is not RPC-only. The file contains a transaction guard but relies on the chosen migration runner executing the **whole file in one transaction** and stopping on error; the guard alone does not protect a runner that ignores errors. The proposed deployment runner's actual behavior must be demonstrated.

PostgreSQL 17 adds the `MAINTAIN` table privilege. The migrations' `REVOKE ALL` covers this privilege for the named grantees, but inherited or other role grants and platform default privileges can still affect effective access. The synthetic deployment checks now test `anon` and `authenticated` for `MAINTAIN` on business tables on PostgreSQL 17+. They do not establish the absence of all other platform role memberships or grants. [PostgreSQL privileges](https://www.postgresql.org/docs/17/ddl-priv.html) and [GRANT](https://www.postgresql.org/docs/17/sql-grant.html) describe these privileges. No definite PostgreSQL 17 syntax incompatibility was found statically; this is not proof of execution compatibility.

The public workspace and business tables have RLS, but the private staging, workflow and audit tables do not. Their protection depends on private-schema access, table/function ACLs, trusted RPCs and server-side checks; RLS must not be claimed as their enforcement mechanism. Verify effective Supabase grants and the real `auth.uid()` behavior in platform tests, including all indirect role memberships. Treat the service credential as privileged even if particular private tables are not directly exposed to it.

The earlier catalog inventory found no expected application tables, `app_private` schema, reader role or `wi_*` functions. It is a point-in-time observation, not a permanent guarantee or a complete history. Recheck conflicts and prerequisites on the actual target immediately before any separately approved deployment.

## Test evidence and missing coverage

The owner previously ran the then-current SQL migration suite on a disposable PostgreSQL **16.15** cluster. That earlier run is separate from the later owner-reported PostgreSQL 17.12 suite, which included the `MAINTAIN` assertion.

The subsequent harness review found that workflow slice and recovery tests used `\quit 1`, which does not signal failure to `psql` 16 or 17. The tests now use SQL exceptions. The owner reports that the updated disposable PostgreSQL 16.15 suite passed, including all seven forced-failure cases, transaction guard and injected rollback, onboarding and four migrations under a non-superuser migration role. The owner later reported the expanded PostgreSQL 17.12 suite also passed. Neither run establishes hosted Supabase behavior. The owner also reports three successful local Supabase CLI 3.5.0 TLS tests covering a valid CA and hostname, invalid CA, invalid DNS name and invalid IP. See [the rehearsal plan](SUPABASE_MIGRATION_REHEARSAL.md) for the results and remaining harness blockers.

The owner subsequently installed PostgreSQL 17.12 through Postgres.app and ran the suite in normal Terminal. The local runner rejects mismatched client/server binaries and validates `server_version_num` before running fixtures. The reported command was:

```sh
cd /Users/jay/Desktop/WEBINTENTOS
python3 tests/db/run_local.py --pg-bin /Applications/Postgres.app/Contents/Versions/17/bin --expected-version 17.12
```

This creates a new socket-only local cluster and synthetic fixtures; it never targets the configured Supabase project. It exercises the SQL migration suite, not the separate importer test scripts. The local harness uses an Auth fixture and a synthetic non-superuser migration role and therefore does not prove Supabase-specific role, API, default-privilege or migration-runner behavior.

Preferred platform verification is a **separately created disposable non-production Supabase project**, not a branch linked to the existing production project. Before any hosted action, obtain approval for creation, cost and synthetic test writes; independently verify its project identity, `server_version_num = 170012`, platform settings and deployment role. If Supabase provisions a different patch version, record the mismatch rather than claiming exact-version testing. A dedicated hosted test harness has been prepared, but its [review blockers](SUPABASE_MIGRATION_REHEARSAL.md#review-blockers-before-a-hosted-run) must be resolved first. The socket-only local runner must never be pointed at a hosted database, and its synthetic Auth and superuser setup cannot simply be run on Supabase. Run the same migration and behavioral assertions, including failure injection in an isolated transactional rehearsal, role ownership, effective ACLs, RLS, cross-workspace and shared-history checks, service/anon/authenticated RPC access, audit failures and demo retention. Verify no synthetic test touches production or real business data. Collect and review results before production approval.

## Missing migration ledger and safe baseline

An absent ledger may mean the Supabase migration tooling has not initialized it; it does **not** prove that the database has never been changed manually or that every possible object is absent. The owner-reported absence and prior catalog inventory support treating these three files as **unrecorded**, not as successfully applied or conclusively never run in any form. Supabase notes that its migration command can initialize the ledger while applying migrations; that command is a write and must not be used as a harmless inspection or initialization step. See [Supabase's explanation](https://supabase.com/kb/troubleshooting/error-relation-supabase_migrationsschema_migrations-does-not-exist-a787d6) and [migration tracking](https://supabase.com/docs/guides/deployment/database-migrations).

1. Preserve the read-only inventory, platform configuration, schema and privilege evidence, the three hashes above, and the fact that history was absent. Establish what existing custom objects and out-of-band changes exist; distinguish platform-managed objects from application objects. Do not fabricate a historical ledger.
2. Rehearse the exact pinned migration tool and identity on the separate disposable project, including its handling of an absent ledger, per-file transactions, errors, role grants and failure recovery. Record precisely which metadata it creates and when. Do not mark these three versions as applied when they have not executed successfully.
3. Agree on a production backup and tested recovery plan, deployment window, operator and explicit authorization. After those gates, use only the rehearsed managed deployment procedure. It must create or initialize the ledger truthfully and record each version only when that migration succeeds. Do not manually create a guessed ledger or use repair to claim unexecuted migrations ran. A schema baseline, if needed for pre-existing objects, must truthfully represent those objects and must not mask these files.
4. After an authorized deployment, reconcile actual schema, ownership, effective ACLs, policies and migration records, and stop on any mismatch. A failure after 001 or 002 commits can leave a partially migrated database even when each file is atomic; recovery requires the rehearsed per-file plan, not an assumed three-file rollback. No migrations or production changes are authorized by this document.

Creating a dashboard branch is not a guaranteed read-only alternative: Supabase says its branching workflow can initialize the base project's migration-history table, and merging a branch can trigger deployment. See [Supabase Branching](https://supabase.com/docs/guides/deployment/branching). Do not create, merge or link a production branch merely to inspect or test this baseline.

## Currency contract

`orders.csv` has `currency`; `payments.csv` has `payment_id`, `order_id`, `method`, `amount`, `status`, and `paid_at`, but no payment currency. The result builder associates each pending amount with its order's currency. Matching numeric amounts or passing synthetic multi-currency arithmetic tests do not establish the units.

Obtain a versioned source-system schema/data contract or written confirmation from the authoritative dataset owner that **each `payments.amount` is the transaction amount in its linked order's `orders.currency`**, including pending and split payments, across all applicable records and time periods. The contract must specify major/minor units and precision, and how cross-currency payments, conversions, fees, settlement amounts and exceptions are represented. If this is not true, obtain the authoritative per-payment currency and conversion basis (rate, timestamp and rounding), then revise and test the calculation before use. Until the required evidence or a corrected contract exists, currency-labeled payment sums must not be presented as reliable business totals.

## Production gates

- Exact PostgreSQL 17.12 synthetic migration suite and privilege assertion: **passed, owner-reported**; does not verify platform-specific behavior.
- Same-version isolated Supabase rehearsal with the real tool, roles, defaults, RPCs, RLS and audit/recovery behavior: **not run**.
- Production inventory and migration baseline reconciliation, named deployment identity and runner transaction/error semantics: **not complete**.
- Verified backup/restore, per-file failure recovery, operational approvals and production deployment authorization: **not complete**.
- Payment amount currency source contract: **not established**; blocks relying on currency-labeled payment amounts.
- Demo-only 90-day retention remains manual, opt-in and unscheduled. Production retention and its operational controls require separate approval.

No hosted project, migration ledger, application object or business data was changed during this assessment.
