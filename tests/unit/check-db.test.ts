import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const workingDirectory = mkdtempSync(path.join(tmpdir(), 'webintentos-check-'));
const script = path.resolve('scripts/check-db.mjs');
afterAll(() => rmSync(workingDirectory, { recursive: true, force: true }));

function check(connection?: string) {
  const env = { ...process.env };
  delete env.SUPABASE_DB_URL;
  if (connection) env.SUPABASE_DB_URL = connection;
  return spawnSync(process.execPath, [script], { cwd: workingDirectory, env, encoding: 'utf8' });
}

function fakePsqlCheck(error: string, connection?: string) {
  const cwd = mkdtempSync(path.join(workingDirectory, 'case-'));
  const bin = path.join(cwd, 'bin');
  mkdirSync(bin);
  const psql = path.join(bin, 'psql');
  writeFileSync(
    psql,
    '#!/bin/sh\nprintf "%s\\n%s\\n" "$WI_FAKE_ERROR" "$PGDATABASE" >&2\nprintf "%s\\n" "$PGDATABASE"\nexit "${WI_EXIT_CODE:-1}"\n',
  );
  chmodSync(psql, 0o700);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    WI_FAKE_ERROR: error,
  };
  delete env.SUPABASE_DB_URL;
  if (connection) env.SUPABASE_DB_URL = connection;
  return { cwd, env };
}

describe('read-only database check', () => {
  it('fails clearly when the connection is absent or malformed', () => {
    expect(check().stderr).toContain('set SUPABASE_DB_URL');
    expect(check('not-a-url').stderr).toContain('not a valid PostgreSQL URL');
  });
  it('rejects an insecure remote connection without leaking the URL', () => {
    const result = check('postgresql://user:secret@example.invalid/db?sslmode=disable');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('must use sslmode=verify-full');
    expect(result.stderr).not.toContain('secret');
    expect(
      check('postgresql://user:secret@example.invalid/db?sslmode=verify-full&sslmode=disable')
        .stderr,
    ).toContain('must use sslmode=verify-full');
  });
  it.each([
    [
      'could not translate host name: nodename nor servname provided',
      'hostname resolution failure',
    ],
    ['FATAL:  28P01: password authentication failed', 'authentication failure'],
    ['FATAL: Tenant or user not found', 'authentication failure'],
    ['FATAL: no pg_hba.conf entry for host', 'authentication failure'],
    ['SSL error: certificate verify failed', 'SSL certificate verification failure'],
    ['could not load root certificate file: invalid PEM', 'SSL certificate verification failure'],
    ['SSL SYSCALL error: EOF detected', 'SSL/TLS handshake or connection failure'],
    ['connection to server timed out', 'connection timeout'],
    ['ERROR:  42501: permission denied for table orders', 'permission denied'],
    ['connection to server: socket: Operation not permitted', 'network socket access denied'],
    ['connection refused', 'connection refused'],
    ['invalid percent-encoded token', 'invalid database connection configuration'],
    ['FATAL: remaining connection slots are reserved', 'server connection limit reached'],
    ['FATAL: the database system is starting up', 'database server unavailable'],
    [
      'FATAL: some unclassified problem',
      'database server or client reported an unclassified error',
    ],
    ['unrecognized detail', 'unknown connection or database error'],
  ])('reports a safe category for %s', (error, category) => {
    const connection =
      'postgresql://user:synthetic-password@example.invalid/db?sslmode=verify-full';
    const { cwd, env } = fakePsqlCheck(`${error} synthetic-secret-key`, connection);
    const result = spawnSync(process.execPath, [script], { cwd, env, encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(category);
    expect(result.stderr + result.stdout).not.toContain('synthetic-password');
    expect(result.stderr + result.stdout).not.toContain('synthetic-secret-key');
    expect(result.stderr + result.stdout).not.toContain('example.invalid');
    if (error.includes('28P01')) expect(result.stderr).toContain('PostgreSQL SQLSTATE: 28P01');
    if (error.includes('42501')) expect(result.stderr).toContain('PostgreSQL SQLSTATE: 42501');
  });
  it('preserves approved server words while redacting secrets and connection details', () => {
    const connection =
      'postgresql://test-user:synthetic%3Apassword@example.invalid/db?sslmode=verify-full&sslrootcert=/synthetic/ca.crt';
    const { cwd, env } = fakePsqlCheck(
      'FATAL: database system is starting up; synthetic:password sensitive-server-message my-private-secret example.invalid',
      connection,
    );
    env.SUPABASE_SECRET_KEY = 'my-private-secret';
    const result = spawnSync(process.execPath, [script], { cwd, env, encoding: 'utf8' });
    expect(result.stderr).toContain('Redacted psql detail: fatal database system is starting up');
    expect(result.stderr).toContain('[redacted]');
    for (const secret of [
      'synthetic:password',
      'synthetic%3Apassword',
      'sensitive-server-message',
      'my-private-secret',
      'example.invalid',
      '/synthetic/ca.crt',
    ]) {
      expect(result.stderr + result.stdout).not.toContain(secret);
    }
  });
  it('shows only fixed signals and exit status for unknown errors', () => {
    const { cwd, env } = fakePsqlCheck(
      'psql: error: connection failed with novel problem private-secret',
      'postgresql://user:synthetic-password@example.invalid/db?sslmode=verify-full&sslrootcert=/synthetic/ca.crt',
    );
    const result = spawnSync(process.execPath, [script], { cwd, env, encoding: 'utf8' });
    expect(result.stderr).toContain('Diagnostic signals: network or socket.');
    expect(result.stderr).toContain('psql exit status: 1.');
    expect(result.stderr + result.stdout).not.toContain('private-secret');
    expect(result.stderr + result.stdout).not.toContain('synthetic-password');
    expect(result.stderr + result.stdout).not.toContain('/synthetic/ca.crt');
  });
  it('loads .env.local and passes its TLS settings to libpq without printing them', () => {
    const { cwd, env } = fakePsqlCheck('FATAL: password authentication failed');
    writeFileSync(
      path.join(cwd, '.env.local'),
      'SUPABASE_DB_URL=postgresql://user:synthetic-password@example.invalid/db?sslmode=verify-full&sslrootcert=/synthetic/ca.crt\n',
    );
    const bin = path.join(cwd, 'bin', 'psql');
    writeFileSync(
      bin,
      '#!/bin/sh\nprintf "%s" "$PGPASSFILE" > "$PWD/passfile-path"\n[ "$PGHOST" = "example.invalid" ] && [ "$PGPORT" = "5432" ] && [ "$PGDATABASE" = "db" ] && [ "$PGUSER" = "user" ] && [ "$PGSSLMODE" = "verify-full" ] && [ "$PGSSLROOTCERT" = "/synthetic/ca.crt" ] && [ "$(cat "$PGPASSFILE")" = "example.invalid:5432:db:user:synthetic-password" ] && exit 0\nexit 1\n',
    );
    const result = spawnSync(process.execPath, [script], { cwd, env, encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('succeeded');
    expect(result.stdout + result.stderr).not.toContain('synthetic-password');
    expect(existsSync(readFileSync(path.join(cwd, 'passfile-path'), 'utf8'))).toBe(false);
  });
  it('passes encoded credentials through a private password file, not argv or PGDATABASE', () => {
    const { cwd, env } = fakePsqlCheck(
      '',
      'postgresql://user%3Aname:p%3Ass%5Cword@example.invalid:5432/db?sslmode=verify-full',
    );
    env.SUPABASE_SECRET_KEY = 'synthetic-secret-key';
    const bin = path.join(cwd, 'bin', 'psql');
    const expected = String.raw`example.invalid:5432:db:user\:name:p\:ss\\word`;
    writeFileSync(
      bin,
      `#!${process.execPath}\nconst fs = require('node:fs');\nconst line = fs.readFileSync(process.env.PGPASSFILE, 'utf8').trim();\nconst mode = fs.statSync(process.env.PGPASSFILE).mode & 0o777;\nprocess.exit(line === ${JSON.stringify(expected)} && mode === 0o600 && process.env.PGDATABASE === 'db' && !process.env.SUPABASE_SECRET_KEY && !process.argv.join(' ').includes('p%3Ass') ? 0 : 1);\n`,
    );
    chmodSync(bin, 0o700);
    const result = spawnSync(process.execPath, [script], { cwd, env, encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(result.stdout + result.stderr).not.toContain('p:ss');
  });
});
