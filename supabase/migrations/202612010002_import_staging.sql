-- Restricted provenance and raw-field staging; not exposed to browser roles.
create table app_private.import_runs (
  id uuid primary key,
  workspace_id uuid not null unique references public.workspaces(id),
  source_fingerprint text not null,
  validation_version text not null,
  report jsonb not null,
  imported_at timestamptz not null default now()
);
create table app_private.import_staging_rows (
  run_id uuid not null references app_private.import_runs(id),
  source_file text not null check (source_file in ('orders.csv', 'payments.csv')),
  source_line integer not null check (source_line >= 2),
  source_fields jsonb not null,
  primary key (run_id, source_file, source_line)
);
revoke all on app_private.import_runs, app_private.import_staging_rows from public, anon, authenticated;
