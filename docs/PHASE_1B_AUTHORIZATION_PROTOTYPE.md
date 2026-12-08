# Phase 1B disposable authorization prototype

**Status: database tests blocked during initialization.** This is a synthetic local experiment, not migration 005, application code, or authorization to deploy. Do not connect it to any hosted Supabase project. The [results](PHASE_1B_AUTHORIZATION_TEST_RESULTS.md), [identifier results](PHASE_1B_IDENTIFIER_BOUNDARY_RESULTS.md) and [security decision](PHASE_1B_SECURITY_DECISION.md) distinguish prepared tests from evidence.

## Environment and sandbox restriction

The user subsequently installed Postgres.app. On 2026-12-04, `postgres`, `initdb`, `pg_ctl` and `psql` at `/Applications/Postgres.app/Contents/Versions/17/bin` each reported **17.12**. The separate Homebrew tools on PATH are 16.15 and were not used for database execution.

The sandbox attempt failed during `initdb` before the server started: `FATAL: could not create shared memory segment: Operation not permitted`, with failed `shmget`. The [saved transcript](../tests/db/phase1b_prototype/results/run-h6pc1e8a/transcript.log) contains the diagnostic. The generated `/private/tmp/wi-p1b-prototype-5idqzkqt` directory was removed only after recording the failure; neither existing cluster was touched. A normal Mac Terminal may permit the isolated experiment. No 16.x fallback, Docker or hosted database is used.

An earlier Homebrew local metadata query attempted to initialize its core tap but failed with `Operation not permitted` before it could create the tap; no package was installed by this assistant.

## Reproducible local setup

The user has already installed the Postgres.app binaries. Do not initialize or start an app-managed server for this experiment.

In normal Terminal, after installation, verify all four binaries independently (adjust the directory if needed):

```sh
PG17_BIN=/Applications/Postgres.app/Contents/Versions/17/bin
"$PG17_BIN/postgres" --version
"$PG17_BIN/initdb" --version
"$PG17_BIN/pg_ctl" --version
"$PG17_BIN/psql" --version
```

All must say **17.12**. Review [setup.sql](../tests/db/phase1b_prototype/setup.sql) and [run.py](../tests/db/phase1b_prototype/run.py) before use; their database tests remain unexecuted and may need fixes. In normal Terminal:

```sh
cd /Users/jay/Desktop/WEBINTENTOS
python3 -B tests/db/phase1b_prototype/run.py --pg-bin "$PG17_BIN"
```

The runner verifies every binary and checks `server_version_num=170012` after startup, creates a uniquely named directory under `/private/tmp` with a private Unix socket and `listen_addresses=''`, uses synthetic records and never reads `.env.local`. It applies existing migrations 001–004 **only inside that temporary cluster**, then applies prototype-only SQL. It writes a transcript and available server log under `tests/db/phase1b_prototype/results/` before removing its own directory; it retains the directory if shutdown or log preservation fails. The failed initialization's transcript and cleanup were verified; cleanup after a running server remains unverified. Interruption outside Python's control may require inspection of a remaining `wi-p1b-prototype-*` directory and its server. It never pushes or connects to Supabase.

## Existing architecture and draft experiment

- [001](../supabase/migrations/202612010001_workspace_and_data.sql) defines membership/grant tables, workspace-scoped keys, RLS and `has_permission`; [003](../supabase/migrations/202612010003_read_workflows.sql) establishes the no-login RLS-bound reader, trusted-server actor convention and role ownership transfer.
- [004](../supabase/migrations/202612010004_workspace_onboarding_and_datasets.sql) provisions workspace, admin membership and grants in an Auth insert trigger. The [administrator importer](../scripts/import-dataset.py#L61) acquires `hashtextextended('webintentos-import:' || workspace_uuid, 0)` as a transaction lock.
- The prototype creates two no-login, no-bypass roles only in the disposable cluster. The helper receives SELECT and the UPDATE privileges required for table/row locking; its proposed RLS allows locking reads and denies UPDATE through `WITH CHECK (false)`. The executor owns one fixed prototype RPC; the synthetic service role may execute that RPC but is not granted either role. `service_role` in the synthetic fixture has `BYPASSRLS`, but is not granted authorization-table writes by the fixture: real hosted ACLs could differ.
- The intended order is workspace advisory lock → membership SHARE table lock → import-row lock → active/admin membership check → sorted permission-row SHARE locks → fixed simulated customer insertion. Separate sessions are intended to exercise revocation, phantom membership, competing imports and onboarding. The administrator comparison uses the real SQL generator with synthetic empty inputs; it does **not** test the full CLI preflight or a real import.
- The actor UUID is a trusted application-server assertion in the draft RPC. A caller controlling `service_role` can assert another actor. The prototype cannot establish end-user identity from that parameter; this is an explicit security limitation requiring a trusted server boundary or a separately designed verifiable identity mechanism.

The harness has passed Python source compilation, `--help`, rejection of 16.15 and version verification of all four 17.12 binaries. The installed ECPG 16 parser accepted 39 top-level prototype statements without connecting to a database; this does not parse PL/pgSQL bodies or prove 17.12 compatibility. Effective privileges, event synchronization and full test coverage are not yet validated. Missing or inaccurate cases must be fixed after review; a green partial run is not sufficient to approve Phase 1B.
