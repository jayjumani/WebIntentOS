# Identifier boundary experiment: results

**Blocked.** All four PostgreSQL binaries report 17.12, but the sandbox rejected shared-memory creation during `initdb` before startup. The [failure transcript](../tests/db/phase1b_prototype/results/run-h6pc1e8a/transcript.log) is preserved. No server block size, encoding, collation, index insertion, SQLSTATE or boundary outcome has been observed. The prior 512-byte/v2 proposal remains unapproved and unproven; 512 is not a PostgreSQL documented limit. See [identifier analysis](PHASE_1B_IDENTIFIER_DECISION.md) and [test matrix](PHASE_1B_IDENTIFIER_TEST_MATRIX.md).

The draft runner is intended to print the disposable server's `block_size`, `server_encoding`, database collation, participating column collations and actual index definitions after installing existing migrations 001–004. It prepares 512-byte high-entropy ASCII IDs, a 512-byte UTF-8 payment ID, two IDs differing in the final byte, duplicate and cross-workspace FK attempts, and a 513-byte ASCII insertion into the **existing unrestricted business schema**.

The 513-byte test is intended to record either actual outcome of current schema behavior, not enforcement of the proposed browser-only limit; no v2 parser or database guard exists. Additional tests are required for every ID/reference column, ASCII and multibyte 513-byte rejection by a future approved guard, composite indexes, deterministic versus nondeterministic collation, incompressible values, `octet_length`, source and reference equality, workspace isolation and rollback.

Until those tests actually run, no conclusion about the proposed 512-byte limit or target index compatibility can be reported. Full setup and teardown instructions are in [the prototype document](PHASE_1B_AUTHORIZATION_PROTOTYPE.md).
