import { existsSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadEnvFile } from 'node:process';

try {
  if (existsSync('.env.local')) loadEnvFile('.env.local');
} catch {
  console.error('Database check unavailable: unable to load .env.local.');
  process.exit(1);
}
const connection = process.env.SUPABASE_DB_URL;
if (!connection) {
  console.error('Database check unavailable: set SUPABASE_DB_URL in .env.local or your shell.');
  process.exit(1);
}
let isLocal;
let parsedUrl;
let pgHost;
let pgPort;
let pgDatabase;
let pgUser;
let pgPassword;
let caPath;
try {
  const url = new URL(connection);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || url.hash)
    throw new Error();
  isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ([...url.searchParams.keys()].some((key) => !['sslmode', 'sslrootcert'].includes(key))) {
    console.error('Database check unavailable: unsupported database URL option.');
    process.exit(1);
  }
  const sslModes = url.searchParams.getAll('sslmode');
  if (!isLocal && sslModes.some((mode) => mode !== 'verify-full')) {
    console.error('Database check unavailable: remote connections must use sslmode=verify-full.');
    process.exit(1);
  }
  if (sslModes.length > 1 || url.searchParams.getAll('sslrootcert').length > 1) throw new Error();
  pgHost = url.hostname.replace(/^\[|\]$/g, '');
  pgPort = url.port || '5432';
  pgDatabase = decodeURIComponent(url.pathname.replace(/^\//, ''));
  pgUser = decodeURIComponent(url.username);
  pgPassword = decodeURIComponent(url.password);
  caPath = url.searchParams.get('sslrootcert');
  if (
    !pgDatabase ||
    !pgUser ||
    [pgHost, pgDatabase, pgUser, pgPassword].some((s) => /[\r\n]/.test(s))
  )
    throw new Error();
  parsedUrl = url;
} catch {
  console.error('Database check unavailable: SUPABASE_DB_URL is not a valid PostgreSQL URL.');
  process.exit(1);
}

// PGDATABASE is only a database name, not a libpq connection string. Use discrete
// parameters and a private temporary password file; never put credentials in argv.
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !key.startsWith('PG') && !key.startsWith('SUPABASE_'),
  ),
);
Object.assign(env, {
  PGHOST: pgHost,
  PGPORT: pgPort,
  PGDATABASE: pgDatabase,
  PGUSER: pgUser,
  PGCONNECT_TIMEOUT: '5',
  PGSSLMODE: isLocal ? parsedUrl.searchParams.get('sslmode') || 'prefer' : 'verify-full',
  PGOPTIONS: '-c statement_timeout=5000',
  LC_ALL: 'C',
});
if (caPath) env.PGSSLROOTCERT = caPath;
let temporaryDirectory;
let passwordFile;
let result;
try {
  if (pgPassword) {
    temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'webintentos-pgpass-'));
    passwordFile = path.join(temporaryDirectory, 'pgpass');
    const escape = (value) => value.replaceAll('\\', '\\\\').replaceAll(':', '\\:');
    writeFileSync(
      passwordFile,
      [pgHost, pgPort, pgDatabase, pgUser, pgPassword].map(escape).join(':') + '\n',
      { mode: 0o600, flag: 'wx' },
    );
    env.PGPASSFILE = passwordFile;
  }
  // Use a read-only transaction and capture output without echoing it.
  result = spawnSync(
    'psql',
    [
      '--no-psqlrc',
      '--set',
      'ON_ERROR_STOP=1',
      '--set',
      'VERBOSITY=verbose',
      '--tuples-only',
      '--no-align',
      '-c',
      'BEGIN READ ONLY; SELECT 1; ROLLBACK;',
    ],
    { env, encoding: 'utf8', timeout: 10000 },
  );
} catch {
  console.error('Database check unavailable: could not prepare the local connection securely.');
  process.exitCode = 1;
} finally {
  if (passwordFile && existsSync(passwordFile)) unlinkSync(passwordFile);
  if (temporaryDirectory) rmdirSync(temporaryDirectory);
}
if (!result) process.exit(1);
if (result.error?.code === 'ENOENT') {
  console.error('Database check unavailable: install the psql client.');
  process.exit(1);
}
if (result.error || result.status !== 0) {
  // Redact connection and secret values before deriving any output from libpq's stderr.
  const sensitive = [
    connection,
    parsedUrl.hostname,
    parsedUrl.username,
    parsedUrl.password,
    ...parsedUrl.searchParams.values(),
    ...Object.entries(process.env)
      .filter(([key]) =>
        /(?:PASSWORD|PASSWD|SECRET|TOKEN|KEY|CREDENTIAL|DATABASE_URL|DB_URL)/i.test(key),
      )
      .map(([, value]) => value),
  ].filter(Boolean);
  for (const value of [...sensitive]) {
    try {
      sensitive.push(decodeURIComponent(value), encodeURIComponent(value));
    } catch {
      // Keep the original value if it is not valid percent-encoded text.
    }
  }
  const diagnostic = (result.stderr ?? '').split(connection).join('[connection]');
  let redactedDiagnostic = diagnostic;
  for (const value of [...new Set(sensitive)].sort((a, b) => b.length - a.length)) {
    redactedDiagnostic = redactedDiagnostic.split(value).join('[redacted]');
  }
  const sqlstate = diagnostic.match(/\b(?:ERROR|FATAL|PANIC):\s+([0-9A-Z]{5}):/)?.[1];
  let category = 'unknown connection or database error';
  if (result.error?.code === 'ETIMEDOUT' || /timed?\s*out|timeout expired/i.test(diagnostic)) {
    category = 'connection timeout';
  } else if (
    /could not translate host name|name or service not known|nodename nor servname|temporary failure in name resolution|getaddrinfo/i.test(
      diagnostic,
    )
  ) {
    category = 'hostname resolution failure';
  } else if (
    sqlstate?.startsWith('28') ||
    /password authentication failed|authentication failed|no password supplied|role .* does not exist|tenant or user not found|invalid login credentials|no pg_hba\.conf entry/i.test(
      diagnostic,
    )
  ) {
    category = 'authentication failure';
  } else if (
    /certificate verify failed|certificate verification failed|certificate .* (?:does not match|has expired|not yet valid)|root certificate file|certificate chain/i.test(
      diagnostic,
    )
  ) {
    category = 'SSL certificate verification failure';
  } else if (/ssl (?:error|syscall)|tls (?:error|handshake)|ssl negotiation/i.test(diagnostic)) {
    category = 'SSL/TLS handshake or connection failure';
  } else if (/socket/i.test(diagnostic) && /operation not permitted/i.test(diagnostic)) {
    category = 'network socket access denied (operation not permitted)';
  } else if (
    sqlstate === '42501' ||
    /permission denied|operation not permitted|insufficient privilege/i.test(diagnostic) ||
    ['EACCES', 'EPERM'].includes(result.error?.code)
  ) {
    category = 'permission denied';
  } else if (/connection refused/i.test(diagnostic)) {
    category = 'connection refused';
  } else if (
    /network is unreachable|no route to host|connection reset|could not connect to server|server closed the connection|could not receive data|end of file detected|eof detected/i.test(
      diagnostic,
    )
  ) {
    category = 'network connection failure';
  } else if (
    /invalid (?:connection option|uri|percent-encoded)|missing.*connection string/i.test(diagnostic)
  ) {
    category = 'invalid database connection configuration';
  } else if (
    /too many clients|too many connections|remaining connection slots|connection limit exceeded/i.test(
      diagnostic,
    )
  ) {
    category = 'server connection limit reached';
  } else if (
    /database system is starting up|database system is shutting down|project is paused/i.test(
      diagnostic,
    )
  ) {
    category = 'database server unavailable';
  } else if (/database .* does not exist/i.test(diagnostic)) {
    category = 'database does not exist';
  } else if (/\b(?:FATAL|PANIC|ERROR):/.test(diagnostic)) {
    category = 'database server or client reported an unclassified error';
  }
  console.error(`Database connection check failed: ${category}.`);
  console.error(`PostgreSQL SQLSTATE: ${sqlstate ?? 'not provided by psql'}.`);
  // An allowlist preserves common server messages without printing unknown data.
  const serverLine = redactedDiagnostic
    .split(/\r?\n/)
    .find((line) => /\b(?:FATAL|PANIC|ERROR):/.test(line));
  if (serverLine) {
    const message = serverLine.slice(serverLine.search(/\b(?:FATAL|PANIC|ERROR):/));
    const vocabulary = new Set(
      'fatal panic error no pg_hba.conf entry for host user database password authentication failed role does not exist access denied certificate ssl tls connection server client invalid configuration parameter is the system starting up shutting down project paused suspended unavailable restarting maintenance active status billing due exceeded too many clients connections remaining slots reserved non-replication superuser superusers administrator connection limit exceeded maximum reached cannot connect to requested network encryption required disabled enabled off on terminating due command could open file permission out of memory circuit breaker bad startup packet protocol version unsupported internal malformed statement timeout read only read-only'.split(
        ' ',
      ),
    );
    const words = message.match(/[A-Za-z][A-Za-z0-9_.-]*/g) ?? [];
    const safe = [];
    for (const word of words.slice(0, 80)) {
      const normalized = word.toLowerCase();
      const part = vocabulary.has(normalized) ? normalized : '[redacted]';
      if (part !== '[redacted]' || safe.at(-1) !== part) safe.push(part);
    }
    console.error(`Redacted psql detail: ${safe.join(' ') || '[redacted]'}.`);
  }
  if (category === 'unknown connection or database error' || category.includes('unclassified')) {
    const checks = [
      ['TLS or certificate', /\b(?:ssl|tls|certificate)\b/i],
      ['authentication', /\b(?:authentication|password|role|user|tenant)\b/i],
      ['network or socket', /\b(?:connection|connect|socket|network|host)\b/i],
      ['connection configuration', /\b(?:uri|option|parameter)\b/i],
      ['server error response', /\b(?:FATAL|PANIC|ERROR):/],
    ];
    const signals = checks
      .filter(([, pattern]) => pattern.test(diagnostic))
      .map(([label]) => label);
    console.error(`Diagnostic signals: ${signals.join(', ') || 'none recognized'}.`);
    console.error(
      `psql exit status: ${Number.isInteger(result.status) ? result.status : 'unavailable'}.`,
    );
  }
  process.exit(1);
}
console.log('Database connection check succeeded (read-only SELECT 1).');
