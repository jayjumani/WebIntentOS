#!/usr/bin/env node
// Local-only Supabase setup and app launcher. Never load the repository's .env.local.
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workdir = join(root, 'local-supabase');
const cli = join(root, 'node_modules', '.bin', 'supabase');
const envFile = join(root, '.env.webintentos-local');
const network = 'webintentos-isolated-local';
const reviewed = {
  '202612010001_workspace_and_data.sql':
    '9a9fbde9e5b0f3e3d1fd1745de47cd89ac1b99cde3bcb2bb1fc16ebf805cded3',
  '202612010002_import_staging.sql':
    'c2d3740201852407ae955228acc13d813a999e644c2fcd918d94da2cfdca301e',
  '202612010003_read_workflows.sql':
    '8d8b0064fa9dfd2591b2caf7f2a48413e6d75ade4f6036c3ce86521dca291fb1',
  '202612010004_workspace_onboarding_and_datasets.sql':
    'e5eb743145bd3b24ec2c99b7c39805a6bc1261b7b4bde5e9abb8ee221ced1de9',
  '202612010005_flat_commerce_import.sql':
    'b9abcc26deab1ece23e458019f3a93deae5550ae558e353b6fe6802fbf3b7415',
  '202612010006_commerce_analytics.sql':
    '96169169e2bac260fd75e400da4462ee7fc249abab246e4e249d47da18d5bd25',
  '202612010007_commerce_workflows.sql':
    'f75d89d00f460f907eb23b5b4359cbe6289e4e60592be35d1e77ba54caa1d443',
  '202612010008_commerce_reconciliation.sql':
    '6b16a21e7a192fa0ef776cae41a6931386a9d60ce8c7cd864d6eabe5bc8ac899',
  '202612010009_generic_datasets.sql':
    '8075a776d380cd5be30d6551d585b0a41dc1bdb16e2e15d4e36878fb1ca89753',
  '202612010010_generic_dataset_analytics.sql':
    '731cc3059d6f26458fd2be19ea7aa5ceb1a2f29274d932fbee4971f72860cced',
  '202612010011_generic_group_totals.sql':
    'ee7342fd40f6574eb767e05d9f8b6535dc534579e36ba830d1375302228c9bad',
  '202612010012_generic_workflows.sql':
    '0d4848e374b2e365faa05309345478ed9dfcc7a95cd42e147e86aceee646a95c',
};
const childEnv = {
  PATH: process.env.PATH ?? '/usr/bin:/bin:/usr/sbin:/sbin',
  HOME: homedir(),
  LC_ALL: 'C',
  DOCKER_HOST: `unix://${homedir()}/.docker/run/docker.sock`,
  SUPABASE_TELEMETRY_DISABLED: '1',
};

function fail(message) {
  throw new Error(message);
}
function command(program, args, options = {}) {
  const result = spawnSync(program, args, {
    cwd: workdir,
    env: childEnv,
    encoding: 'utf8',
    timeout: 20 * 60 * 1000,
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });
  return result;
}
function requireSuccess(result, stage) {
  if (result.status === 0) return;
  const detail = `${result.stderr ?? ''}\n${result.stdout ?? ''}`;
  const migration = detail.match(/2026120100(?:0[1-9]|1[0-2])_[a-z0-9_]+\.sql/i)?.[0];
  const sqlstate = detail.match(/SQLSTATE\s*([0-9A-Z]{5})/i)?.[1];
  fail(
    `${stage} failed${migration ? ` at ${migration}` : ''}${sqlstate ? ` (SQLSTATE ${sqlstate})` : ''}. No raw output is printed because it may contain local credentials.`,
  );
}
function checkedMigrations() {
  const source = join(root, 'supabase', 'migrations');
  const dest = join(workdir, 'supabase', 'migrations');
  const names = Object.keys(reviewed);
  const actual = readdirSync(source)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  if (JSON.stringify(actual) !== JSON.stringify(names))
    fail('Local migration list differs from the expected 001–012 set.');
  const files = names.map((name) => {
    const bytes = readFileSync(join(source, name));
    if (createHash('sha256').update(bytes).digest('hex') !== reviewed[name])
      fail(`Migration ${name} changed; review before updating its local pin.`);
    return [name, bytes];
  });
  mkdirSync(dest, { recursive: true });
  const existing = readdirSync(dest).filter((name) => name.endsWith('.sql'));
  if (existing.some((name) => !names.includes(name)))
    fail('The isolated migration directory contains an unexpected SQL file.');
  for (const [name, bytes] of files) {
    const target = join(dest, name);
    if (existsSync(target) && !readFileSync(target).equals(bytes))
      fail(`The isolated copy of ${name} differs; inspect it without deleting it.`);
    if (!existsSync(target)) writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 });
  }
}
function localUrl(value, port, protocol) {
  try {
    const url = new URL(value);
    if (
      url.protocol !== protocol ||
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      url.port !== port
    )
      throw new Error();
    return url;
  } catch {
    fail('The reported connection is not the expected isolated loopback endpoint.');
  }
}
function readSettings() {
  if (!existsSync(envFile)) fail('Local settings are missing. Run the local setup command first.');
  if (statSync(envFile).mode & 0o077)
    fail('Local settings must be private. Run chmod 600 .env.webintentos-local.');
  const values = parseEnv(readFileSync(envFile, 'utf8'));
  localUrl(values.NEXT_PUBLIC_SUPABASE_URL, '55421', 'http:');
  if (!values.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_'))
    fail('The local stack did not supply the publishable key format required by the application.');
  if (!values.SUPABASE_SECRET_KEY || values.SUPABASE_SECRET_KEY.length < 20)
    fail('The local server secret is missing.');
  return values;
}
function runDev() {
  const values = readSettings();
  const env = {
    ...childEnv,
    NEXT_PUBLIC_SUPABASE_URL: values.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: values.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    SUPABASE_SECRET_KEY: values.SUPABASE_SECRET_KEY,
    SUPABASE_DB_URL: '',
    OPENAI_API_KEY: values.OPENAI_API_KEY ?? '',
    OPENAI_MODEL: values.OPENAI_MODEL ?? '',
    WEBINTENTOS_CLOCK_MODE: values.WEBINTENTOS_CLOCK_MODE ?? 'demo',
    WEBINTENTOS_DEMO_DATE: values.WEBINTENTOS_DEMO_DATE ?? '2026-11-30',
    WEBINTENTOS_GENERIC_V2_ENABLED:
      process.env.WEBINTENTOS_GENERIC_V2_ENABLED === 'true' ? 'true' : '',
    WEBINTENTOS_GENERIC_ADVANCED_ENABLED:
      process.env.WEBINTENTOS_GENERIC_ADVANCED_ENABLED === 'true' ? 'true' : '',
    NEXT_TELEMETRY_DISABLED: '1',
  };
  console.log('Starting WebIntentOS with the isolated local Supabase settings.');
  const app = spawn('npm', ['run', 'dev', '--', '--hostname', '127.0.0.1'], {
    cwd: root,
    env,
    stdio: 'inherit',
  });
  app.on('error', () => {
    console.error('Could not start the local application.');
    process.exitCode = 1;
  });
  app.on('exit', (code) => {
    process.exitCode = code ?? 1;
  });
}

async function verify() {
  const settings = readSettings();
  const status = command(cli, ['status', '--workdir', workdir, '--output', 'env']);
  requireSuccess(status, 'Local Supabase status');
  const values = parseEnv(status.stdout);
  const api = localUrl(values.API_URL, '55421', 'http:');
  const database = localUrl(values.DB_URL, '55422', 'postgresql:');
  if (
    api.origin !== settings.NEXT_PUBLIC_SUPABASE_URL ||
    values.PUBLISHABLE_KEY !== settings.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    values.SECRET_KEY !== settings.SUPABASE_SECRET_KEY
  )
    fail('The local application settings do not match the running local stack.');

  const psql = '/Applications/Postgres.app/Contents/Versions/17/bin/psql';
  if (!existsSync(psql)) fail('Postgres.app psql is required for the local database check.');
  const sqlEnv = {
    ...childEnv,
    PGHOST: '127.0.0.1',
    PGPORT: '55422',
    PGDATABASE: decodeURIComponent(database.pathname.slice(1)),
    PGUSER: decodeURIComponent(database.username),
    PGPASSWORD: decodeURIComponent(database.password),
    PGSSLMODE: 'disable',
    PGCONNECT_TIMEOUT: '5',
  };
  const sql = `begin read only;
    with latest as (select id, email_confirmed_at from auth.users order by created_at desc, id desc limit 1)
    select json_build_object(
      'user_present', exists(select from latest),
      'email_confirmed', coalesce((select email_confirmed_at is not null from latest), false),
      'active_workspaces', (select count(*) from public.workspace_memberships m join latest u on m.user_id=u.id where m.status='active'),
      'owner_workspaces', (select count(*) from public.workspace_owners o join latest u on o.user_id=u.id
        join public.workspace_memberships m on m.workspace_id=o.workspace_id and m.user_id=o.user_id
        where m.status='active' and m.role='admin'),
      'required_grants', (select count(distinct p.permission) from public.workspace_permissions p
        join latest u on p.user_id=u.id join public.workspace_owners o on o.workspace_id=p.workspace_id and o.user_id=u.id
        where p.permission in ('intent.execute.read','orders.read','payments.read','customers.read',
          'history.read.shared','history.read.workspace','audit.read.workspace','workspace.manage','members.manage'))
    ); rollback;`;
  const result = command(psql, ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', sql], { env: sqlEnv });
  requireSuccess(result, 'Local PostgreSQL and workspace check');
  let workspace;
  try {
    workspace = JSON.parse(result.stdout.trim());
  } catch {
    fail('The local database returned an invalid workspace check response.');
  }
  console.log('PASS local PostgreSQL: read-only query succeeded.');

  const auth = await fetch(new URL('/auth/v1/health', api), {
    headers: { apikey: settings.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY },
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);
  if (!auth?.ok)
    fail(`Local Supabase Auth health check failed${auth ? ` (HTTP ${auth.status})` : ''}.`);
  console.log('PASS local Supabase Auth health.');

  const rpc = await fetch(new URL('/rest/v1/rpc/wi_registration_ready', api), {
    method: 'POST',
    headers: {
      apikey: settings.SUPABASE_SECRET_KEY,
      Authorization: `Bearer ${settings.SUPABASE_SECRET_KEY}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);
  if (!rpc?.ok || (await rpc.text()) !== 'true') fail('Local PostgREST readiness RPC failed.');
  console.log('PASS local PostgREST and registration-readiness RPC.');

  if (!workspace.user_present) {
    console.log(
      'No local Auth signup found yet. Register in the browser, confirm via Mailpit, then rerun this check.',
    );
    return;
  }
  console.log(
    `Newest local signup: email ${workspace.email_confirmed ? 'confirmed' : 'not confirmed'}; active workspaces ${workspace.active_workspaces}; active owner/admin workspaces ${workspace.owner_workspaces}; initial grants ${workspace.required_grants}/9.`,
  );
  if (
    !workspace.email_confirmed ||
    workspace.active_workspaces !== 1 ||
    workspace.owner_workspaces !== 1 ||
    workspace.required_grants !== 9
  )
    fail('The newest local signup does not yet satisfy the confirmed workspace checks.');
  console.log('PASS newest local signup confirmation, workspace ownership and initial grants.');
}

async function start() {
  checkedMigrations();
  const engine = command('docker', ['info', '--format', '{{.ServerVersion}}']);
  requireSuccess(engine, 'Docker engine check');
  let inspected = command('docker', [
    'network',
    'inspect',
    network,
    '--format',
    '{{ index .Options "com.docker.network.bridge.host_binding_ipv4" }}',
  ]);
  if (inspected.status !== 0) {
    requireSuccess(
      command('docker', [
        'network',
        'create',
        '--opt',
        'com.docker.network.bridge.host_binding_ipv4=127.0.0.1',
        network,
      ]),
      'Local Docker network creation',
    );
    inspected = command('docker', [
      'network',
      'inspect',
      network,
      '--format',
      '{{ index .Options "com.docker.network.bridge.host_binding_ipv4" }}',
    ]);
  }
  requireSuccess(inspected, 'Local Docker network check');
  if (inspected.stdout.trim() !== '127.0.0.1')
    fail('The isolated Docker network does not bind published ports to loopback.');
  console.log('Starting the isolated local Supabase stack and applying its migrations.');
  requireSuccess(
    command(cli, ['start', '--workdir', workdir, '--network-id', network]),
    'Local Supabase startup',
  );
  const status = command(cli, ['status', '--workdir', workdir, '--output', 'env']);
  requireSuccess(status, 'Local Supabase status');
  const values = parseEnv(status.stdout);
  const api = localUrl(values.API_URL, '55421', 'http:');
  const database = localUrl(values.DB_URL, '55422', 'postgresql:');
  if (!values.PUBLISHABLE_KEY?.startsWith('sb_publishable_') || !values.SECRET_KEY)
    fail(
      'The local CLI did not report compatible publishable and secret keys; no credentials were written.',
    );
  const psql = '/Applications/Postgres.app/Contents/Versions/17/bin/psql';
  if (!existsSync(psql))
    fail('Postgres.app psql is required to verify the local migration ledger.');
  const sqlEnv = {
    ...childEnv,
    PGHOST: '127.0.0.1',
    PGPORT: '55422',
    PGDATABASE: decodeURIComponent(database.pathname.slice(1)),
    PGUSER: decodeURIComponent(database.username),
    PGPASSWORD: decodeURIComponent(database.password),
    PGSSLMODE: 'disable',
    PGCONNECT_TIMEOUT: '5',
  };
  const sql =
    "select string_agg(version,',' order by version) from supabase_migrations.schema_migrations;";
  const check = command(psql, ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', sql], { env: sqlEnv });
  requireSuccess(check, 'Local migration ledger check');
  if (
    check.stdout.trim() !==
    Object.keys(reviewed)
      .map((name) => name.split('_')[0])
      .join(',')
  )
    fail(
      'The isolated migration ledger does not match 001–012. Stop and inspect the local database.',
    );
  const ready = await fetch(new URL('/rest/v1/rpc/wi_registration_ready', api), {
    method: 'POST',
    headers: {
      apikey: values.SECRET_KEY,
      Authorization: `Bearer ${values.SECRET_KEY}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);
  if (!ready?.ok || (await ready.text()) !== 'true')
    fail('Local PostgREST readiness RPC did not return true.');
  const generated = {
    NEXT_PUBLIC_SUPABASE_URL: api.origin,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: values.PUBLISHABLE_KEY,
    SUPABASE_SECRET_KEY: values.SECRET_KEY,
  };
  if (!existsSync(envFile)) {
    const contents =
      Object.entries({
        ...generated,
        OPENAI_API_KEY: '',
        OPENAI_MODEL: '',
        WEBINTENTOS_CLOCK_MODE: 'demo',
        WEBINTENTOS_DEMO_DATE: '2026-11-30',
      })
        .map(([name, value]) => `${name}=${JSON.stringify(value)}`)
        .join('\n') + '\n';
    writeFileSync(envFile, contents, { flag: 'wx', mode: 0o600 });
  } else {
    const previous = readSettings();
    if (Object.entries(generated).some(([name, value]) => previous[name] !== value))
      fail('Existing local settings do not match this stack; they were not overwritten.');
  }
  console.log(
    'Verified local migration ledger 001–012 and the PostgREST registration-readiness RPC.',
  );
  console.log('Local-only application settings are stored privately in .env.webintentos-local.');
  console.log('Mailpit: http://127.0.0.1:55424');
}

try {
  if (process.argv[2] === 'start') await start();
  else if (process.argv[2] === 'dev') runDev();
  else if (process.argv[2] === 'verify') await verify();
  else fail('Use: node scripts/local-supabase.mjs start | dev | verify');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Local setup failed.');
  process.exitCode = 1;
}
