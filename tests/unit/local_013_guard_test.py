import importlib.util
import io
from contextlib import redirect_stdout
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch


path = Path(__file__).resolve().parents[2] / 'scripts/apply_local_013.py'
spec = importlib.util.spec_from_file_location('local_013_guard', path)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


class LocalMigrationGuardTest(unittest.TestCase):
    def test_requires_exact_local_database_endpoint(self):
        local_api = '\nAPI_URL="http://127.0.0.1:55421"'
        guard.validate_status('DB_URL="postgresql://synthetic:password@127.0.0.1:55422/postgres"' + local_api)
        for url in ('postgresql://user:password@hosted.invalid:55422/postgres',
                    'postgresql://user:password@127.0.0.1:5432/postgres',
                    'postgresql://user:password@127.0.0.1:55422/other',
                    'https://127.0.0.1:55422/postgres'):
            with self.subTest(url=url), self.assertRaises(RuntimeError):
                guard.validate_status('DB_URL="' + url + '"' + local_api)
        with self.assertRaises(RuntimeError):
            guard.validate_status('DB_URL="postgresql://user:pass@127.0.0.1:55422/postgres"\nAPI_URL="https://hosted.invalid"')

    def test_migration_symlinks_are_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / 'source'
            path.write_text('synthetic')
            link = Path(temporary) / 'link.sql'
            link.symlink_to(path)
            with self.assertRaisesRegex(RuntimeError, 'unsafe'):
                guard.digest(link)

    def test_reviewed_014_may_be_present_but_must_match_its_pin(self):
        with tempfile.TemporaryDirectory() as temporary:
            source = Path(temporary) / 'source'
            staged = Path(temporary) / 'staged'
            source.mkdir()
            staged.mkdir()
            for name in (*guard.NAMES, guard.NAME_014):
                (source / name).touch()
            for name in guard.NAMES[:-1]:
                (staged / name).touch()
            pins = dict(zip(guard.NAMES, guard.HASHES, strict=True))
            pins[guard.NAME_014] = guard.HASH_014
            with patch.object(guard, 'SOURCE', source), patch.object(guard, 'STAGED', staged), \
                 patch.object(guard, 'digest', side_effect=lambda file: pins[file.name]):
                guard.validate_files()
                pins[guard.NAME_014] = 'changed'
                with self.assertRaisesRegex(RuntimeError, '014'):
                    guard.validate_files()

    def test_wildcard_and_multiple_port_bindings_abort(self):
        for binding in ('0.0.0.0:55422', '[::]:55422', '127.0.0.1:55422\n[::]:55422'):
            with self.subTest(binding=binding), tempfile.TemporaryDirectory() as temporary:
                cli = Path(temporary) / 'supabase'
                cli.touch()
                with patch.object(guard, 'validate_files'), patch.object(guard, 'CLI', cli), \
                     patch.object(guard.shutil, 'which', return_value='/usr/bin/docker'), \
                     patch.object(guard, 'run', side_effect=['/' + guard.DB_CONTAINER + ' true', binding]) as run, \
                     patch.object(sys, 'argv', ['apply_local_013.py', '--apply-013']), redirect_stdout(io.StringIO()):
                    with self.assertRaisesRegex(RuntimeError, 'exclusively'):
                        guard.main()
                    self.assertEqual(run.call_count, 2)

    def test_default_operation_never_connects_or_applies(self):
        with patch.object(guard, 'validate_files'), patch.object(guard, 'run') as run, \
             patch.object(sys, 'argv', ['apply_local_013.py']), redirect_stdout(io.StringIO()):
            guard.main()
        run.assert_not_called()

    def test_unexpected_ledger_aborts_before_staging_or_migration(self):
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            cli = folder / 'supabase'
            cli.touch()
            status = ('DB_URL="postgresql://user:pass@127.0.0.1:55422/postgres"\n'
                      'API_URL="http://127.0.0.1:55421"')
            with patch.object(guard, 'validate_files'), patch.object(guard, 'CLI', cli), \
                 patch.object(guard, 'STAGED', folder), patch.object(guard.shutil, 'which', return_value='/usr/bin/docker'), \
                 patch.object(guard, 'ledger', return_value='unexpected'), \
                 patch.object(guard, 'run', side_effect=['/' + guard.DB_CONTAINER + ' true', '127.0.0.1:55422', status]) as run, \
                 patch.object(sys, 'argv', ['apply_local_013.py', '--apply-013']), redirect_stdout(io.StringIO()):
                with self.assertRaisesRegex(RuntimeError, 'ledger'):
                    guard.main()
                self.assertEqual(run.call_count, 3)
                self.assertFalse((folder / guard.NAMES[-1]).exists())


if __name__ == '__main__':
    unittest.main()
