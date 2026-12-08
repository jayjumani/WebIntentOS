"""Offline safety checks: these tests cannot connect to a database."""
import importlib.util
from pathlib import Path
import contextlib
import hashlib
import io
import subprocess
import tempfile
import unittest
from unittest.mock import patch


PATH = Path(__file__).resolve().parents[2] / 'scripts/rehearse-supabase.py'
SPEC = importlib.util.spec_from_file_location('rehearsal', PATH)
rehearsal = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(rehearsal)
TLS_SPEC = importlib.util.spec_from_file_location('cli_tls_test', PATH.parents[1] / 'tests/db/test_cli_tls.py')
cli_tls_test = importlib.util.module_from_spec(TLS_SPEC)
TLS_SPEC.loader.exec_module(cli_tls_test)


class RehearsalSafetyTest(unittest.TestCase):
    def test_startup_detector_requires_a_postgres_client_message(self):
        class Peer:
            def __init__(self, data):
                self.stream = io.BytesIO(data)
            def recv(self, size):
                return self.stream.read(min(size, 2))
        self.assertTrue(cli_tls_test.has_postgres_startup(Peer(b'\x00\x00\x00\x10\x00\x03\x00\x00')))
        self.assertFalse(cli_tls_test.has_postgres_startup(Peer(b'')))
        self.assertFalse(cli_tls_test.has_postgres_startup(Peer(b'\x00\x00\x00\x08\x04\xd2\x16/')))
        self.assertFalse(cli_tls_test.has_postgres_startup(Peer(b'\x00\x00\x00\x07\x00\x03\x00\x00')))

    def test_existing_project_and_bad_targets_are_rejected(self):
        bad = [rehearsal.PRODUCTION_REF, '', 'localhost', 'a' * 20 + '.example', 'A' * 20]
        for ref in bad:
            with self.subTest(ref=ref), self.assertRaises(rehearsal.RehearsalError):
                rehearsal.target_host(ref, ref)
        with self.assertRaises(rehearsal.RehearsalError):
            rehearsal.target_host('a' * 20, 'b' * 20)
        self.assertEqual(rehearsal.target_host('a' * 20, 'a' * 20), f'db.{"a" * 20}.supabase.co')

    def test_child_environment_excludes_ambient_secrets_and_redirects(self):
        with patch.dict('os.environ', {'SUPABASE_DB_URL': 'secret', 'PGHOST': 'evil',
                                       'HTTPS_PROXY': 'evil', 'NODE_TLS_REJECT_UNAUTHORIZED': '0'}):
            env = rehearsal.private_env()
        self.assertNotIn('SUPABASE_DB_URL', env)
        self.assertNotIn('PGHOST', env)
        self.assertNotIn('HTTPS_PROXY', env)
        self.assertNotIn('NODE_TLS_REJECT_UNAUTHORIZED', env)

    def test_cli_target_and_password_are_not_interchangeable(self):
        host = rehearsal.target_host('a' * 20, 'a' * 20)
        args = rehearsal.cli_args(host, Path('/tmp/CA test.crt'), Path('/tmp/rehearsal'), dry_run=False)
        command = ' '.join(args)
        self.assertIn(f'{host}:5432/postgres?sslmode=verify-full', command)
        self.assertIn('sslrootcert=%2Ftmp%2FCA%20test.crt', command)
        self.assertNotIn('password', command.lower())
        self.assertIn('--skip-vault', args)
        self.assertNotIn('--include-seed', args)
        self.assertNotIn('--include-roles', args)
        self.assertNotIn(rehearsal.PRODUCTION_REF, command)
        self.assertEqual(rehearsal.cli_env(Path('/tmp/pgpass'))['PGPASSFILE'], '/tmp/pgpass')
        self.assertNotIn('PGPASSWORD', rehearsal.cli_env(Path('/tmp/pgpass')))

    def test_input_validation_checks_uuid_count_and_certificate(self):
        with tempfile.TemporaryDirectory() as temporary:
            ca = Path(temporary) / 'ca.crt'
            ca.write_text('synthetic')
            ids = [f'00000000-0000-0000-0000-{i:012d}' for i in range(1, 6)]
            with patch.object(rehearsal, 'checked_migrations'):
                host, selected = rehearsal.checked_inputs('a' * 20, 'a' * 20, ca, ids)
            self.assertEqual(host, f'db.{"a" * 20}.supabase.co')
            self.assertEqual(selected, ids)
            with self.assertRaises(rehearsal.RehearsalError):
                rehearsal.checked_inputs('a' * 20, 'a' * 20, ca, ids[:4])
            with self.assertRaises(rehearsal.RehearsalError):
                rehearsal.checked_inputs('a' * 20, 'a' * 20, ca, ids[:4] + ids[:1])
            with self.assertRaises(rehearsal.RehearsalError):
                rehearsal.checked_inputs('a' * 20, 'a' * 20, Path(temporary) / 'missing', ids)

    def test_unreviewed_migration_set_stops_rehearsal(self):
        with patch.object(rehearsal, 'MIGRATIONS', {}), \
             patch.object(rehearsal, 'verify_cli_tls') as tls, \
             patch.object(rehearsal, 'state') as state, \
             self.assertRaises(rehearsal.RehearsalError):
            rehearsal.run('a' * 20, Path('/tmp/synthetic-ca.crt'), [], 'dummy-password')
        tls.assert_not_called()
        state.assert_not_called()

    def test_pgpass_escaping_and_control_rejection(self):
        self.assertEqual(rehearsal.escaped_pgpass('a:b\\c'), 'a\\:b\\\\c')
        with self.assertRaises(rehearsal.RehearsalError):
            rehearsal.escaped_pgpass('secret\nother')

    def test_initial_state_rejects_wrong_server_and_foreign_objects(self):
        empty = {'version': '170012', 'database': 'postgres', 'actor': 'postgres',
                 'versions': [], 'names': [], 'private': False, 'role': False,
                 'workspaces': False, 'orders': False, 'payments': False, 'imports': False,
                 'staging': False, 'customers': False, 'workflows': False,
                 'retention_column': False, 'reader_create': False, 'rpcs': 0,
                 'staged': {**{key: False for key in {**rehearsal.STAGED_OBJECTS, **rehearsal.STAGED_FUNCTIONS}},
                            'auth_trigger': False, 'commerce_plan': False, 'commerce_results': False}}
        rehearsal.verify_state(empty, 0)
        for key, value in [('version', '160015'), ('role', True), ('versions', ['202612010001'])]:
            with self.subTest(key=key), self.assertRaises(rehearsal.RehearsalError):
                rehearsal.verify_state({**empty, key: value}, 0)

    def test_supabase_fixture_replaces_all_test_auth_ids(self):
        new_ids = [f'11111111-1111-1111-1111-{i:012d}' for i in range(1, 6)]
        text = ' '.join(rehearsal.FIXTURE_IDS)
        self.assertEqual(rehearsal.with_users(text, new_ids), ' '.join(new_ids))

    def test_manifest_rejects_missing_unexpected_modified_and_reordered(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            directory = root / 'supabase/migrations'
            directory.mkdir(parents=True)
            names = ['202612010001_first.sql', '202612010002_second.sql']
            for name in names:
                (directory / name).write_text(name)
            manifest = {name: hashlib.sha256(name.encode()).hexdigest() for name in names}
            with patch.object(rehearsal, 'ROOT', root), patch.object(rehearsal, 'MIGRATIONS', manifest):
                rehearsal.checked_migrations()
                (directory / names[0]).unlink()
                with self.assertRaises(rehearsal.RehearsalError): rehearsal.checked_migrations()
                (directory / names[0]).write_text(names[0])
                extra = directory / '202612010003_extra.sql'
                extra.write_text('extra')
                with self.assertRaises(rehearsal.RehearsalError): rehearsal.checked_migrations()
                extra.unlink()
                (directory / names[0]).write_text('modified')
                with self.assertRaises(rehearsal.RehearsalError): rehearsal.checked_migrations()
                (directory / names[0]).write_text(names[0])
                with patch.object(rehearsal, 'MIGRATIONS', dict(reversed(list(manifest.items())))):
                    with self.assertRaises(rehearsal.RehearsalError): rehearsal.checked_migrations()

    def test_repository_manifest_remains_fail_closed_for_unreviewed_ninth_migration(self):
        self.assertEqual(len(rehearsal.MIGRATIONS), 8)
        for name, expected in rehearsal.MIGRATIONS.items():
            self.assertEqual(rehearsal.digest(rehearsal.ROOT / 'supabase/migrations' / name), expected)
        with self.assertRaisesRegex(rehearsal.RehearsalError, 'does not cover'):
            rehearsal.checked_migrations()

    def test_commerce_fixtures_are_adapted_fail_closed(self):
        users = [f'11111111-1111-1111-1111-{i:012d}' for i in range(1, 6)]
        for name in ('commerce_import.sql', 'commerce_analytics.sql', 'commerce_workflows.sql',
                     'commerce_security.sql', 'commerce_reconciliation.sql'):
            original = (PATH.parents[1] / 'tests/db' / name).read_text()
            adapted = rehearsal.adapt_commerce_test(original, users)
            with self.subTest(name=name):
                self.assertNotIn('auth.users', adapted)
                self.assertNotIn('migration_owner', adapted)
                self.assertIn('rollback;', adapted)
                self.assertIn(users[0], adapted)
                with self.assertRaises(rehearsal.RehearsalError):
                    rehearsal.adapt_commerce_test(original.replace('rollback;', ''), users)
                with self.assertRaises(rehearsal.RehearsalError):
                    rehearsal.adapt_commerce_test(original.replace('rollback;', 'commit;\nrollback;'), users)
                with self.assertRaises(rehearsal.RehearsalError):
                    rehearsal.adapt_commerce_test(original + '\n\\connect other\n', users)

    def test_behavior_uses_both_claim_formats_and_all_commerce_fixtures(self):
        users = [f'11111111-1111-1111-1111-{i:012d}' for i in range(1, 6)]
        statements = []
        with patch.object(rehearsal, 'sql_run', side_effect=lambda _env, sql: statements.append(sql)), \
             patch.object(rehearsal, 'state', return_value={'reader_set': False}), \
             contextlib.redirect_stdout(io.StringIO()):
            rehearsal.run_behavior({}, users)
        reader = statements[1]
        self.assertEqual(reader.count("set_config('request.jwt.claims'"), 4)
        self.assertEqual(reader.count("raise exception 'auth.uid mismatch'"), 4)
        for user in users[:4]:
            self.assertIn(user, reader)
        self.assertEqual(len(statements), 14)  # setup, reader, six workflow, permissions, five commerce
        self.assertTrue(all('auth.users' not in sql for sql in statements[-5:]))

    def test_unexpected_rollback_catalog_or_ledger_change_stops_before_clean_push(self):
        for changed in ('catalog', 'ledger'):
            with self.subTest(changed=changed):
                calls = []
                base = {'ledger': False, 'ledger_rows': [], 'versions': [], 'names': []}
                states = [base, base, base, {**base, 'ledger_rows': ['unexpected']} if changed == 'ledger' else base]
                snapshots = [[], [], ['unexpected'] if changed == 'catalog' else []]

                def fake_process(args, env, **kwargs):
                    calls.append(args)
                    if args[0] == 'openssl':
                        return subprocess.CompletedProcess(args, 0, '', '')
                    if '--dry-run' in args:
                        count = sum('--dry-run' in call for call in calls)
                        return subprocess.CompletedProcess(args, 1 if count == 1 else 0, '',
                                                           'unable to verify certificate' if count == 1 else '')
                    return subprocess.CompletedProcess(args, 1, '', 'division by zero')

                with patch.object(rehearsal, 'checked_migrations'), patch.object(rehearsal, 'verify_cli_tls'), \
                     patch.object(rehearsal, 'verify_users'), patch.object(rehearsal, 'verify_state'), \
                     patch.object(rehearsal, 'state', side_effect=states), \
                     patch.object(rehearsal, 'catalog_snapshot', side_effect=snapshots), \
                     patch.object(rehearsal, 'run_process', side_effect=fake_process), \
                     contextlib.redirect_stdout(io.StringIO()), self.assertRaises(rehearsal.RehearsalError):
                    rehearsal.run('a' * 20, Path('/tmp/synthetic-ca.crt'), [], 'dummy-password')
                self.assertEqual(sum('--yes' in call for call in calls), 1)

    def test_failure_and_clean_migration_sequence_uses_only_approved_host(self):
        count = {'applied': 0, 'pushes': 0, 'dry': 0}

        def current(_env):
            n = count['applied']
            names = list(rehearsal.MIGRATIONS)[:n]
            return {'version': '170012', 'database': 'postgres', 'actor': 'postgres',
                    'versions': [name.split('_', 1)[0] for name in names],
                    'names': [name.split('_', 1)[1].removesuffix('.sql') for name in names],
                    'private': n >= 1, 'role': n >= 1, 'workspaces': n >= 1,
                    'orders': n >= 1, 'payments': n >= 1, 'imports': n >= 2,
                    'staging': n >= 2, 'customers': n >= 3, 'workflows': n >= 3,
                    'retention_column': n >= 3, 'reader_create': False, 'reader_set': False,
                    'permission_constraint': str(n >= 1), 'staging_constraint': str(n >= 2),
                    'rpcs': (5 if n >= 3 else 0) + (1 if n >= 4 else 0) + (3 if n >= 5 else 0)
                            + (1 if n >= 6 else 0) + (3 if n >= 7 else 0) + (1 if n >= 8 else 0),
                    'staged': {**{name: n >= stage for name, stage in
                                  {**rehearsal.STAGED_OBJECTS, **rehearsal.STAGED_FUNCTIONS}.items()},
                               'auth_trigger': n >= 4, 'commerce_plan': n >= 7, 'commerce_results': n >= 7}}

        def fake_process(args, env, **kwargs):
            if args[0] == 'openssl':
                return subprocess.CompletedProcess(args, 0, '', '')
            self.assertEqual(args[0], str(rehearsal.CLI))
            self.assertTrue(any('db.' + 'a' * 20 + '.supabase.co' in arg for arg in args))
            self.assertFalse(any(rehearsal.PRODUCTION_REF in arg for arg in args))
            self.assertNotIn('dummy-password', ' '.join(args))
            self.assertNotIn('PGPASSWORD', env)
            self.assertTrue(Path(env['PGPASSFILE']).is_file())
            self.assertEqual(kwargs['cwd'], Path(args[args.index('--workdir') + 1]))
            if '--dry-run' in args:
                count['dry'] += 1
                return subprocess.CompletedProcess(args, 1 if count['dry'] == 1 else 0,
                                                   '', 'unable to verify certificate' if count['dry'] == 1 else '')
            count['pushes'] += 1
            if count['pushes'] % 2:
                return subprocess.CompletedProcess(args, 1, '', 'division by zero')
            count['applied'] += 1
            return subprocess.CompletedProcess(args, 0, '', '')

        ids = [f'11111111-1111-1111-1111-{i:012d}' for i in range(1, 6)]
        with patch.object(rehearsal, 'state', side_effect=current), \
             patch.object(rehearsal, 'checked_migrations'), \
             patch.object(rehearsal, 'run_process', side_effect=fake_process), \
             patch.object(rehearsal, 'verify_cli_tls') as tls_gate, \
             patch.object(rehearsal, 'catalog_snapshot', return_value=[]), \
             patch.object(rehearsal, 'sql_run', return_value=''), \
             patch.object(rehearsal, 'verify_users'), \
             patch.object(rehearsal, 'run_behavior') as behavior, \
             contextlib.redirect_stdout(io.StringIO()) as output:
            rehearsal.run('a' * 20, Path('/tmp/synthetic-ca.crt'), ids, 'dummy-password')
        self.assertEqual(count, {'applied': 8, 'pushes': 16, 'dry': 2})
        tls_gate.assert_called_once()
        behavior.assert_called_once()
        self.assertNotIn('dummy-password', output.getvalue())

    def test_failed_local_tls_gate_prevents_database_access(self):
        with patch.object(rehearsal, 'checked_migrations'), \
             patch.object(rehearsal, 'verify_cli_tls', side_effect=rehearsal.RehearsalError('TLS failure')), \
             patch.object(rehearsal, 'state') as state, \
             self.assertRaises(rehearsal.RehearsalError):
            rehearsal.run('a' * 20, Path('/tmp/synthetic-ca.crt'), [], 'dummy-password')
        state.assert_not_called()


if __name__ == '__main__':
    unittest.main()
