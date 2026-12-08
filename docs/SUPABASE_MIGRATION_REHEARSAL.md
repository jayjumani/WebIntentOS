# Disposable Supabase migration rehearsal

**Status: expanded locally; hosted behavior remains unverified.** Do not create or connect to a project or run migrations until the owner authorizes those actions. The existing WebIntentOS project and production branch are excluded. The owner reports the separate disposable local PostgreSQL 17.12 suite passed for migrations 001–008; the Supabase-specific harness and platform behavior remain unverified.

The harness pins all eight ordered migrations and fails closed on a missing, unexpected, reordered or modified migration. It checks stage-specific objects and exact signatures through onboarding, commerce import, analytics, workflow execution and reconciliation. A changed migration requires explicit review and an updated pin; never update a pin to bypass review.

## Safety and local evidence

The dedicated [rehearsal harness](../scripts/rehearse-supabase.py) rejects the known existing project reference, requires a separately confirmed 20-letter project reference, builds the direct hostname solely from that reference, and accepts no URL or alternate host. It checks `server_version_num = 170012`, database and migration role, refuses existing application objects or history, and stops on an unknown outcome. Its working directory is a new private temporary directory without `.env.local`, copied Supabase links, seeds, or inherited `PG*`, proxy, `SUPABASE_*`, or TLS environment variables. It pins the reviewed local CLI binary and all eight migration hashes. It prompts for a password without echo, places it in an owner-only temporary pgpass file, captures rather than prints subprocess diagnostics, and removes the temporary directory on normal exit. Run only on a trusted workstation: same-user processes can still access process memory and owner-readable files.

The installed CLI binary reports **3.5.0**. The [v3.5.0 source](https://raw.githubusercontent.com/supabase/cli/v3.5.0/apps/cli/src/command-internal/db-connection.sql-pg.layer.ts) maps `verify-full` to CA and hostname verification and loads the requested root certificate; its default TLS behavior is weaker. The owner reported that the original loopback test observed the server-side handshake complete with a mismatched IP address. This does **not** establish whether the CLI accepted the certificate: the server can finish its TLS handshake before the client completes hostname verification. It also does not prove the CLI is safe. The revised test observes whether the actual pinned CLI sends a PostgreSQL startup message, verifies the synthetic certificate SANs, and tests both mismatched DNS names and IP addresses. The harness refuses all hosted connections until that local test succeeds. It also explicitly selects `verify-full`, supplies the CA, uses only the direct database hostname, and performs a wrong-CA negative test and a correct-CA dry run before writing.

The local loopback test below checks the installed binary with a synthetic CA, a wrong CA and a mismatching hostname; it uses a fake TLS peer and no Supabase connection or credentials:

```sh
cd /Users/jay/Desktop/WEBINTENTOS
python3 -m unittest tests/db/test_cli_tls.py
```

The owner reports three consecutive successful runs of the revised test in normal Mac Terminal with Supabase CLI **3.5.0**. Each reported `correct=True; wrong_ca=False; wrong_dns=False; wrong_ip=False` and `Ran 1 test ... OK`. Treat CA and hostname verification as locally verified for these synthetic cases. The Codex sandbox denies loopback socket binding with `EPERM`, so these are owner-reported results rather than independently repeated sandbox results. This does not verify a hosted connection, migration execution, or PostgreSQL 17.12 compatibility. The harness still reruns the local gate before any hosted connection. `psql` uses the same explicit CA and `verify-full`; no certificate verification may be disabled.

### Remaining verification before a hosted run

- Workflow slice and recovery fixtures now raise SQL errors under `ON_ERROR_STOP` instead of using `\quit 1`. The owner reports that all seven forced-failure cases passed in both the disposable PostgreSQL 16.15 and later 17.12 suites in normal Mac Terminal. This does not verify them on Supabase.
- Failure checks now compare ledger rows and relevant schema, relation, column, constraint, index, function, trigger, policy, reader-role and membership definitions before and after the injected failure. This is not a snapshot of every database object or external side effect. The CLI may create an empty platform ledger table; no migration row may be added by a failed attempt.
- Direct-reader fixtures now set both `request.jwt.claim.sub` and `request.jwt.claims`, then assert `auth.uid()` for each actor. Actual Supabase claim behavior is unverified until a separately approved hosted rehearsal.
- The five commerce SQL tests are adapted to pre-created synthetic users and transactional workspace fixtures. They do not insert platform Auth records, and therefore do not establish that a real Auth signup invokes the trigger. Test real signup, email configuration and atomic provisioning separately in an approved isolated project.
- The extended catalog SQL and adapted fixtures have not yet executed in hosted Supabase. Supabase trigger privileges on `auth.users`, role ownership/ACLs, platform defaults, PostgREST, and real authentication are still platform-specific checks. The local TLS gate is blocked inside the Codex sandbox by loopback `EPERM`; earlier three owner-reported successful runs remain evidence for the unchanged CLI TLS test.

The local orchestration test mocks database and CLI operations and is not evidence of hosted behavior. Further review and explicit approval remain required before a hosted rehearsal.

For local verification without Supabase, run the following in a normal Mac Terminal. The second command creates a new temporary, socket-only PostgreSQL 17.12 cluster with synthetic Auth objects and a synthetic migration ledger; it checks each migration's state and injected rollback, the catalog SQL and adapted behavior fixtures, then stops and removes only that temporary cluster. It is not a Supabase simulation and does not exercise the CLI's hosted push or actual Auth implementation.

```sh
cd /Users/jay/Desktop/WEBINTENTOS
python3 -m unittest discover -s tests/unit -p 'rehearsal_test.py' -v
python3 tests/db/test_rehearsal_postgres.py
python3 tests/db/test_cli_tls.py
```

## Dashboard checklist — only after approval to create the project

1. In the intended organization, create a **new standalone project** with a distinctive disposable name. Review plan limits and charges. Do not create a branch of the existing WebIntentOS project, connect a repository, copy data or enable deployment automation. A new project's own default main branch can be labeled `PRODUCTION`; the isolation requirement is a different standalone project and reference.
2. Record the new project's name, organization, region and project reference. Confirm the reference is different from the existing project. Never share database passwords, connection URLs containing passwords, or service keys.
3. In that new project's SQL Editor, verify the selected project and run only:

   ```sql
   select current_setting('server_version') as server_version,
          current_setting('server_version_num') as server_version_num,
          current_database() as database_name,
          current_user as sql_editor_role,
          to_regclass('supabase_migrations.schema_migrations') as migration_history;
   ```

   Stop unless the version number is **170012** and database is `postgres`. A newly provisioned project may have a different patch version; do not change versions or claim 17.12 based on the major version. An existing migration ledger requires reconciliation and the harness requires it to have no migration entries.

4. In the new project's **Database Settings → SSL Configuration**, download its CA certificate. In **Connect**, confirm that its direct database hostname corresponds to the new project reference and that direct IPv6 connectivity is available. The harness deliberately does not accept pooler hosts or transaction pooling. The database password must be available privately for the later interactive prompt. Do not reuse or edit the existing `.env.local`. See [Supabase TLS guidance](https://supabase.com/docs/guides/platform/ssl-enforcement).
5. Only after approval for synthetic user creation, create **five new test-only Auth users** in the new project's Authentication dashboard. Use no real personal information and do not send invitations. Record the five UUIDs in this order: analyst A, viewer A, revoked analyst B, admin A, viewer B. They are input to the harness; the harness creates synthetic workspace membership and business fixtures. Do not create workspaces or import original business data manually.

## Migration and behavioral sequence — only after explicit write approval

After local TLS verification and the dashboard checklist, an operator can run the following from a normal Mac Terminal, replacing placeholders with the disposable project reference, its CA path, and the five synthetic Auth UUIDs. The script requires a second typed reference confirmation and prompts privately for the new project's database password. The project reference and user UUIDs are identifiers; no passwords, service keys or full credential-bearing URLs belong in command arguments. Do not run this command against any non-disposable project.

```sh
cd /Users/jay/Desktop/WEBINTENTOS
python3 scripts/rehearse-supabase.py \
  --project-ref '<new-project-ref>' --confirm-ref '<new-project-ref>' \
  --ca '<new-project-ca-path>' \
  --user '<analyst-a-uuid>' --user '<viewer-a-uuid>' --user '<revoked-analyst-b-uuid>' \
  --user '<admin-a-uuid>' --user '<viewer-b-uuid>'
```

Before writes, the harness checks the actual target catalog and exact server version with `psql` using CA and hostname verification; verifies an incorrect CA causes the CLI to reject a connection; and requires a successful CLI dry run that leaves the database state unchanged. It never uses `supabase db push` with a default or linked target: the isolated command explicitly addresses only the validated direct rehearsal hostname. It skips seed, custom roles and vault deployment.

For each migration in order, the harness stages a temporary copy with `select 1 / 0;` appended. It expects that exact error, compares the relevant catalog snapshot and migration ledger rows, then restores the exact reviewed file, applies it and verifies its ledger version and name. The failure copy never changes the repository. Earlier successful files remain committed if a later file fails: atomicity is per file, not across all eight files. A timeout or unexpected result stops the run; inspect the **disposable** project's catalog and ledger before any further action. Never repair history to claim a failed migration ran.

After the clean migrations, the harness checks function owners, ACLs and `SECURITY DEFINER` search paths, reader attributes and temporary privileges, public-table RLS, and the PostgreSQL 17 `MAINTAIN` privilege. It uses the real project's `auth.uid()` and the pre-created synthetic users to check analyst, viewer, revoked membership, admin and cross-workspace permissions. Direct reader RLS checks temporarily grant the migration identity `SET` access to the reader inside a transaction and roll the grant back. If the Supabase migration identity lacks the necessary admin option, that check fails and requires an independently reviewed test identity; do not grant a permanent membership to make it pass. It adapts the workflow and commerce import, analytics, workflow security and reconciliation SQL tests to those users. The commerce fixtures and their changes roll back, while the original workflow fixtures persist in the disposable project. These tests use SQL role switching and do not yet prove end-to-end Auth sign-in or PostgREST gateway enforcement; those remain separate hosted checks. Private workflow/audit/staging tables rely on private schema/function ACLs and trusted RPCs, not RLS. The service role remains privileged; it is not restricted to RPC access by these checks.

The harness is locally unit-tested with mocked subprocesses. Its CLI/pgpass integration, Supabase-specific Auth fixtures, real platform roles, negative-CA check, migration rollback/ledger behavior and SQL assertions have **not** run against hosted Supabase. The separate local PostgreSQL 17.12 runner passed, as reported by the owner, but it does not exercise this Supabase-specific harness. A failed check must not be patched by granting additional permanent privileges. Review the error safely and preserve the disposable environment for investigation.

The source payment file has no currency field. Passing synthetic arithmetic checks does not establish that `payments.amount` uses the associated order currency; source-owner documentation is still required before relying on currency-labeled payment totals.

## Cleanup

After tests, save a redacted report with project identity, server/tool versions, migration hashes and test results. Do not retain passwords, tokens or full credential-bearing connection strings. Separately confirm deletion of the exact disposable name and reference. In the selected disposable project's **Settings → General → Delete project**, review the irreversible warning, enter its exact name and confirm; then check that the disposable project disappeared and the original project remains intact. Deletion removes the database, Auth users, keys, configuration and backups. Do not use database reset as a shortcut. [Supabase deletion guidance](https://supabase.com/docs/guides/platform/delete-project).
