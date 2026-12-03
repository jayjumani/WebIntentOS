import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  classifyApi,
  compareHistory,
  catalogForLine,
  databaseConfig,
  findConflicts,
  inventory,
  parseInventoryOutput,
  redactReport,
} from '../../scripts/inspect-supabase.mjs';

test('API verification needs success and a rejected invalid-key control', () => {
  assert.equal(classifyApi(200, 401), 'accepted by target gateway');
  assert.equal(classifyApi(200, 200), 'inconclusive');
  assert.equal(classifyApi(null, null), 'inconclusive');
  assert.equal(classifyApi(401, 401), 'rejected or access denied');
});

const inventorySections = [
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

function syntheticOutput() {
  return (
    inventorySections
      .map((section) =>
        JSON.stringify(
          {
            section,
            ...(section === 'migration_history'
              ? { present: false, versions: [] }
              : {
                  rows:
                    section === 'identity'
                      ? { read_only: 'on' }
                      : [{ name: 'first' }, { name: 'second' }],
                }),
          },
          null,
          2,
        ),
      )
      .join('\0') + '\0'
  );
}

test('catalog framing accepts multiline JSON records and requires read-only identity', () => {
  const result = parseInventoryOutput(syntheticOutput());
  assert.equal(result.identity.read_only, 'on');
  assert.equal(result.schemas.length, 2);
  assert.equal(result.migration_history.present, false);
  assert.throws(
    () => parseInventoryOutput(syntheticOutput().replace('"on"', '"off"')),
    /read-only transaction verification/,
  );
  assert.throws(() => parseInventoryOutput('{bad\0'), /database output parsing/);
  assert.throws(() => parseInventoryOutput(''), /database output validation/);
});

test('inventory passes verified TLS and a private password file, and cleans it up', () => {
  let passwordPath;
  const config = {
    host: 'example.invalid',
    port: '5432',
    database: 'example',
    user: 'example',
    password: 'synthetic-password',
    ca: '/test/ca.crt',
  };
  const result = inventory(config, (command, args, options) => {
    assert.equal(command, 'psql');
    assert.ok(args.includes('--record-separator-zero'));
    assert.ok(!args.join(' ').includes(config.password));
    assert.equal(options.env.PGSSLMODE, 'verify-full');
    assert.equal(options.env.PGSSLROOTCERT, config.ca);
    passwordPath = options.env.PGPASSFILE;
    assert.equal(statSync(passwordPath).mode & 0o777, 0o600);
    assert.ok(readFileSync(passwordPath, 'utf8').includes(config.password));
    return { status: 0, stdout: syntheticOutput(), stderr: '' };
  });
  assert.equal(result.identity.read_only, 'on');
  assert.equal(existsSync(passwordPath), false);
});

test('failed query reports only safe progress, SQLSTATE and mapped section', () => {
  const sql = readFileSync(
    new URL('../../scripts/supabase-inventory.sql', import.meta.url),
    'utf8',
  );
  const line = sql.split('\n').findIndex((row) => row.includes("'section', 'columns'")) + 1;
  assert.equal(catalogForLine(sql, line), 'columns');
  const stdout = JSON.stringify({ section: 'identity', rows: { read_only: 'on' } }) + '\0';
  assert.throws(
    () =>
      inventory(
        {
          host: 'example.invalid',
          port: '5432',
          database: 'example',
          user: 'example',
          password: 'synthetic-password',
          ca: '/test/ca.crt',
        },
        () => ({
          status: 3,
          stdout,
          stderr: `psql:/tmp/file.sql:${line}: ERROR:  42501: synthetic-password\n`,
        }),
      ),
    (error) =>
      error.stage === 'database connection or catalog query' &&
      error.details.sqlstate === '42501' &&
      error.details.query === 'columns' &&
      error.details.completed.includes('identity') &&
      !JSON.stringify(error.details).includes('synthetic-password'),
  );
});

test('migration history distinguishes missing history and version differences', () => {
  assert.equal(compareHistory(['1'], { present: false, versions: [] }).status, 'unknown');
  assert.equal(
    compareHistory(['1'], { present: true, versions: ['[nonstandard]'] }).status,
    'unknown',
  );
  assert.deepEqual(compareHistory(['1', '2'], { present: true, versions: ['1', '3'] }), {
    status: 'compared by version only',
    localOnly: ['2'],
    remoteOnly: ['3'],
    matching: ['1'],
    note: 'Matching versions do not establish identical SQL contents or schema state.',
  });
});

test('conflicts include existing schema, role, relation and added column', () => {
  const conflicts = findConflicts({
    schemas: [{ name: 'app_private' }],
    roles: [{ name: 'webintent_backend_reader' }],
    relations: [{ schema: 'public', name: 'orders' }],
    columns: [{ schema: 'public', relation: 'orders', name: 'customer_id' }],
  });
  assert.deepEqual(
    conflicts.map((item) => item.type),
    ['relation', 'role', 'existing schema; migration revokes schema privileges', 'column'],
  );
});

test('inventory SQL uses a read-only transaction and does not run migrations', () => {
  const sql = readFileSync(
    new URL('../../scripts/supabase-inventory.sql', import.meta.url),
    'utf8',
  );
  assert.match(sql, /BEGIN READ ONLY;/);
  assert.match(sql, /ROLLBACK;\s*$/);
  assert.doesNotMatch(
    sql,
    /\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|COPY)\s+(?:TABLE|INTO|FROM|ROLE|SCHEMA)/i,
  );
});

test('report redacts configured secrets and URL-encoded secrets without breaking JSON', () => {
  const secret = 'a:b"secret';
  const report = redactReport(
    { entries: [`value ${secret}`, encodeURIComponent(secret), 'safe'] },
    [secret],
  );
  assert.deepEqual(report, { entries: ['value [redacted]', '[redacted]', 'safe'] });
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(report)));
});

test('database configuration requires verify-full and a readable absolute CA path', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'webintent-test-ca-'));
  try {
    const ca = path.join(directory, 'ca.crt');
    writeFileSync(ca, 'test certificate');
    const url = `postgresql://example:password@example.invalid/database?sslmode=verify-full&sslrootcert=${encodeURIComponent(ca)}`;
    assert.equal(databaseConfig(url).ca, ca);
    assert.throws(() => databaseConfig(url.replace('verify-full', 'require')));
    assert.throws(() => databaseConfig(url + '&sslmode=verify-full'));
    assert.throws(() => databaseConfig(url.replace(encodeURIComponent(ca), 'relative.crt')));
    assert.throws(() => databaseConfig(url + '&options=unsafe'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
