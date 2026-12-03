import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

export function classifyApi(valid, invalid) {
  if (valid >= 200 && valid < 300 && [401, 403].includes(invalid))
    return 'accepted by target gateway';
  if ([401, 403].includes(valid) && [401, 403].includes(invalid))
    return 'rejected or access denied';
  return 'inconclusive';
}

export function compareHistory(local, history) {
  if (!history?.present || history.versions.includes('[nonstandard]')) {
    return { status: 'unknown', reason: 'History table absent or contains nonstandard versions.' };
  }
  const remote = history.versions;
  return {
    status: 'compared by version only',
    localOnly: local.filter((version) => !remote.includes(version)),
    remoteOnly: remote.filter((version) => !local.includes(version)),
    matching: local.filter((version) => remote.includes(version)),
    note: 'Matching versions do not establish identical SQL contents or schema state.',
  };
}

export function redactReport(value, secrets) {
  const variants = [
    ...new Set(secrets.filter(Boolean).flatMap((secret) => [secret, encodeURIComponent(secret)])),
  ].sort((a, b) => b.length - a.length);
  const redact = (item) => {
    if (typeof item === 'string')
      return variants.reduce((text, secret) => text.split(secret).join('[redacted]'), item);
    if (Array.isArray(item)) return item.map(redact);
    if (item && typeof item === 'object')
      return Object.fromEntries(Object.entries(item).map(([key, child]) => [key, redact(child)]));
    return item;
  };
  return redact(value);
}

async function apiStatus(url, key) {
  try {
    const response = await fetch(new URL('/auth/v1/health', url), {
      headers: { apikey: key },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    await response.body?.cancel();
    return response.status;
  } catch {
    return null;
  }
}

export function databaseConfig(value) {
  const url = new URL(value);
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.hostname ||
    url.hash ||
    [...url.searchParams.keys()].some((key) => !['sslmode', 'sslrootcert'].includes(key)) ||
    url.searchParams.getAll('sslmode').length !== 1 ||
    url.searchParams.get('sslmode') !== 'verify-full' ||
    url.searchParams.getAll('sslrootcert').length !== 1 ||
    !url.searchParams.get('sslrootcert')
  )
    throw new Error();
  const config = {
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port || '5432',
    database: decodeURIComponent(url.pathname.replace(/^\//, '')),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ca: url.searchParams.get('sslrootcert'),
  };
  if (
    !config.database ||
    !config.user ||
    !config.password ||
    !path.isAbsolute(config.ca) ||
    Object.values(config).some((part) => /[\r\n]/.test(part))
  )
    throw new Error();
  readFileSync(config.ca);
  return config;
}

const sectionsExpected = [
  'identity',
  'schemas',
  'relations',
  'columns',
  'constraints',
  'indexes',
  'functions',
  'triggers',
  'policies',
  'roles',
  'role_memberships',
  'grants',
  'migration_history',
];

class InspectionError extends Error {
  constructor(stage, details = {}) {
    super(stage);
    this.stage = stage;
    this.details = details;
  }
}

export function parseInventoryOutput(output, requireComplete = true) {
  const sections = [];
  for (const record of output.split('\0')) {
    if (!record.trim()) continue;
    let item;
    try {
      item = JSON.parse(record);
    } catch {
      throw new InspectionError('database output parsing', {
        completed: sections.map((item) => item.section),
      });
    }
    if (
      !item ||
      !sectionsExpected.includes(item.section) ||
      sections.some((seen) => seen.section === item.section)
    )
      throw new InspectionError('database output validation', {
        completed: sections.map((item) => item.section),
      });
    sections.push(item);
  }
  const identity = sections.find((item) => item.section === 'identity');
  if (identity && identity.rows?.read_only !== 'on')
    throw new InspectionError('read-only transaction verification', {
      completed: sections.map((item) => item.section),
    });
  if (requireComplete && (!identity || sections.length !== sectionsExpected.length))
    throw new InspectionError('database output validation', {
      completed: sections.map((item) => item.section),
    });
  return Object.fromEntries(
    sections.map((item) => [item.section, item.section === 'migration_history' ? item : item.rows]),
  );
}

export function catalogForLine(sql, line) {
  if (!Number.isInteger(line) || line < 1) return 'unknown';
  const prefix = sql.split(/\r?\n/).slice(0, line).join('\n');
  const matches = [...prefix.matchAll(/json_build_object\('section', '([a-z_]+)'/g)];
  const section = matches.at(-1)?.[1];
  if (prefix.includes("SELECT (to_regclass('supabase_migrations.schema_migrations')"))
    return 'migration_history';
  return sectionsExpected.includes(section) ? section : 'transaction setup';
}

function safeErrorCode(error) {
  return typeof error?.code === 'string' && /^E[A-Z0-9]{1,20}$/.test(error.code)
    ? error.code
    : 'unavailable';
}

export function inventory(config, run = spawnSync) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !key.startsWith('PG') &&
        !key.startsWith('SUPABASE_') &&
        !key.startsWith('NEXT_PUBLIC_SUPABASE_'),
    ),
  );
  Object.assign(env, {
    PGHOST: config.host,
    PGPORT: config.port,
    PGDATABASE: config.database,
    PGUSER: config.user,
    PGCONNECT_TIMEOUT: '10',
    PGSSLMODE: 'verify-full',
    PGSSLROOTCERT: config.ca,
    LC_ALL: 'C',
  });
  let directory;
  try {
    directory = mkdtempSync(path.join(tmpdir(), 'webintentos-inspection-'));
  } catch (error) {
    throw new InspectionError('temporary credential directory', { code: safeErrorCode(error) });
  }
  const passwordFile = path.join(directory, 'pgpass');
  try {
    const escape = (value) => value.replaceAll('\\', '\\\\').replaceAll(':', '\\:');
    try {
      writeFileSync(
        passwordFile,
        [config.host, config.port, config.database, config.user, config.password]
          .map(escape)
          .join(':') + '\n',
        { mode: 0o600, flag: 'wx' },
      );
    } catch (error) {
      throw new InspectionError('temporary credential file', { code: safeErrorCode(error) });
    }
    env.PGPASSFILE = passwordFile;
    const sqlPath = fileURLToPath(new URL('./supabase-inventory.sql', import.meta.url));
    const result = run(
      'psql',
      [
        '--no-psqlrc',
        '--no-password',
        '--quiet',
        '--no-align',
        '--tuples-only',
        '--record-separator-zero',
        '--set',
        'ON_ERROR_STOP=1',
        '--set',
        'VERBOSITY=verbose',
        '--file',
        sqlPath,
      ],
      { env, encoding: 'utf8', timeout: 120000, maxBuffer: 32 * 1024 * 1024 },
    );
    if (result.error || result.status !== 0) {
      const state = result.stderr?.match(/\b(?:ERROR|FATAL|PANIC):\s+([0-9A-Z]{5}):/)?.[1];
      const line = result.stderr?.match(/psql:[^\r\n]*:(\d+):\s*(?:ERROR|FATAL|PANIC):/)?.[1];
      let completed = [];
      try {
        completed = Object.keys(parseInventoryOutput(result.stdout ?? '', false));
      } catch {
        /* Leave progress unknown. */
      }
      throw new InspectionError('database connection or catalog query', {
        code: safeErrorCode(result.error),
        sqlstate: state ?? 'not provided',
        line: line ?? 'not provided',
        query: line ? catalogForLine(readFileSync(sqlPath, 'utf8'), Number(line)) : 'unknown',
        completed,
        exit: Number.isInteger(result.status) ? result.status : 'unavailable',
      });
    }
    return parseInventoryOutput(result.stdout);
  } finally {
    try {
      if (existsSync(passwordFile)) unlinkSync(passwordFile);
      rmdirSync(directory);
    } catch (error) {
      throw new InspectionError('temporary credential cleanup', { code: safeErrorCode(error) });
    }
  }
}

export function findConflicts(inventoryData) {
  const relations = [
    ['001', 'public', 'workspaces'],
    ['001', 'public', 'workspace_memberships'],
    ['001', 'public', 'workspace_permissions'],
    ['001', 'public', 'orders'],
    ['001', 'public', 'payments'],
    ['002', 'app_private', 'import_runs'],
    ['002', 'app_private', 'import_staging_rows'],
    ['003', 'public', 'customers'],
    ['003', 'app_private', 'workflows'],
    ['003', 'app_private', 'workflow_steps'],
    ['003', 'app_private', 'workflow_attempts'],
    ['003', 'app_private', 'audit_events'],
    ['003', 'app_private', 'result_cursors'],
  ];
  const functions = [
    ['001', 'app_private', 'has_permission'],
    ['003', 'app_private', 'use_actor'],
    ['003', 'app_private', 'pending_results'],
    ...['wi_begin', 'wi_start', 'wi_execute', 'wi_detail', 'wi_history'].map((name) => [
      '003',
      'public',
      name,
    ]),
  ];
  const found = [
    ...relations
      .filter(([, schema, name]) =>
        inventoryData.relations?.some((item) => item.schema === schema && item.name === name),
      )
      .map(([migration, schema, name]) => ({ migration, type: 'relation', schema, name })),
    ...functions
      .filter(([, schema, name]) =>
        inventoryData.functions?.some((item) => item.schema === schema && item.name === name),
      )
      .map(([migration, schema, name]) => ({
        migration,
        type: 'function name; check signature',
        schema,
        name,
      })),
  ];
  if (inventoryData.roles?.some((item) => item.name === 'webintent_backend_reader'))
    found.push({ migration: '001', type: 'role', name: 'webintent_backend_reader' });
  if (inventoryData.schemas?.some((item) => item.name === 'app_private'))
    found.push({
      migration: '001',
      type: 'existing schema; migration revokes schema privileges',
      name: 'app_private',
    });
  if (
    inventoryData.columns?.some(
      (item) =>
        item.schema === 'public' && item.relation === 'orders' && item.name === 'customer_id',
    )
  )
    found.push({ migration: '003', type: 'column', schema: 'public', name: 'orders.customer_id' });
  for (const [migration, name] of [
    ['001', 'orders_workspace_date_id_idx'],
    ['001', 'payments_workspace_order_status_idx'],
    ['003', 'workflows_workspace_time_idx'],
    ...['workspaces', 'workspace_memberships', 'workspace_permissions', 'orders', 'payments'].map(
      (name) => ['001', `${name}_pkey`],
    ),
    ...['import_runs', 'import_staging_rows'].map((name) => ['002', `${name}_pkey`]),
    ...[
      'customers',
      'workflows',
      'workflow_steps',
      'workflow_attempts',
      'audit_events',
      'result_cursors',
    ].map((name) => ['003', `${name}_pkey`]),
  ]) {
    if (
      inventoryData.indexes?.some(
        (item) => item.name === name && ['public', 'app_private'].includes(item.schema),
      )
    )
      found.push({ migration, type: 'index name; check schema', name });
  }
  return found;
}

let currentStage = 'local configuration';

async function main() {
  if (process.versions.node !== '24.10.0') throw new Error('Use Node 24.10.0 as instructed.');
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0')
    throw new Error('TLS verification is disabled in the shell; enable it before inspection.');
  const values = parseEnv(readFileSync('.env.local', 'utf8'));
  const apiUrl = new URL(values.NEXT_PUBLIC_SUPABASE_URL || values.SUPABASE_URL);
  const publicKey = values.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || values.SUPABASE_ANON_KEY;
  const secretKey = values.SUPABASE_SECRET_KEY;
  if (
    apiUrl.protocol !== 'https:' ||
    !/^[a-z0-9-]+\.supabase\.co$/.test(apiUrl.hostname) ||
    apiUrl.username ||
    apiUrl.password ||
    apiUrl.port ||
    apiUrl.pathname !== '/' ||
    apiUrl.search ||
    apiUrl.hash ||
    !publicKey ||
    !secretKey
  ) {
    throw new Error('Missing or invalid standard Supabase project URL or API keys in .env.local.');
  }
  const db = databaseConfig(values.SUPABASE_DB_URL);
  currentStage = 'API credential checks';
  console.log('Checking the target project gateway with both keys and an invalid-key control...');
  const [bad, publishable, secret] = await Promise.all([
    apiStatus(apiUrl, 'sb_publishable_invalid_inspection_control'),
    apiStatus(apiUrl, publicKey),
    apiStatus(apiUrl, secretKey),
  ]);
  const api = {
    invalid_control_http: bad,
    publishable_http: publishable,
    secret_http: secret,
    publishable: classifyApi(publishable, bad),
    secret: classifyApi(secret, bad),
    api_database_host_reference:
      db.host === `db.${apiUrl.hostname}`
        ? 'matching host syntax only'
        : 'not confirmed (possibly pooler or different project)',
  };
  console.log(`Publishable key: ${api.publishable}; secret key: ${api.secret}.`);
  console.log('Inspecting database catalogs in a read-only transaction...');
  currentStage = 'database inspection';
  const data = inventory(db);
  console.log(
    'Read-only transaction confirmed; all catalog and migration-history queries completed.',
  );
  currentStage = 'local migration comparison';
  const migrationDir = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
  const { readdirSync } = await import('node:fs');
  const local = readdirSync(migrationDir)
    .map((name) => name.match(/^(\d+)_.*\.sql$/)?.[1])
    .filter(Boolean)
    .sort();
  const report = {
    generated_at: new Date().toISOString(),
    api,
    history: compareHistory(local, data.migration_history),
    potential_existing_objects: findConflicts(data),
    inventory: data,
    dependencies: {
      missing_supabase_roles: ['anon', 'authenticated', 'service_role'].filter(
        (name) => !data.roles?.some((item) => item.name === name),
      ),
      auth_users_present:
        data.relations?.some((item) => item.schema === 'auth' && item.name === 'users') ?? false,
      note: '001 and 002 create other dependencies needed by 003. Verify ownership, role grants and constraints before deciding compatibility.',
    },
    caveats: [
      'Existing objects may be expected if a migration was previously applied.',
      'Definitions, policy predicates, function bodies, row data and migration SQL are omitted.',
      'Catalog names can themselves be sensitive; review before sharing.',
      'This inventory does not prove role privileges or RLS behavior end to end.',
    ],
  };
  const secrets = [
    publicKey,
    secretKey,
    values.SUPABASE_DB_URL,
    db.password,
    ...Object.entries(values)
      .filter(([key]) => /(?:PASSWORD|PASSWD|SECRET|TOKEN|KEY|CREDENTIAL)/i.test(key))
      .map(([, value]) => value),
  ].filter(Boolean);
  currentStage = 'report serialization';
  const output = JSON.stringify(redactReport(report, secrets), null, 2);
  const directory = path.resolve('exports');
  currentStage = 'report directory creation';
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const destination = path.join(directory, `supabase-inspection-${Date.now()}.json`);
  currentStage = 'report file writing';
  writeFileSync(destination, output + '\n', { mode: 0o600, flag: 'wx' });
  console.log(`Read-only inspection report saved: ${destination}`);
  console.log(
    `Migration history: ${report.history.status}; potential pre-existing objects: ${report.potential_existing_objects.length}.`,
  );
  console.log('Review the report for sensitive metadata before sharing it.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    const stage = error instanceof InspectionError ? error.stage : currentStage;
    const details =
      error instanceof InspectionError ? error.details : { code: safeErrorCode(error) };
    console.error(`Inspection failed at stage: ${stage}.`);
    if (details.code) console.error(`Local error code: ${details.code}.`);
    if (details.sqlstate) console.error(`PostgreSQL SQLSTATE: ${details.sqlstate}.`);
    if (details.line)
      console.error(`SQL file line: ${details.line}; catalog section: ${details.query}.`);
    if (details.exit !== undefined) console.error(`psql exit status: ${details.exit}.`);
    if (details.completed) {
      console.error(
        `Read-only transaction: ${details.completed.includes('identity') ? 'confirmed' : 'not confirmed'}.`,
      );
      console.error(
        `Completed catalog sections: ${details.completed.join(', ') || 'none confirmed'}.`,
      );
    }
    console.error('Inspection did not complete; any report file may be incomplete.');
    process.exitCode = 1;
  });
}
