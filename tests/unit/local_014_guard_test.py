import importlib.util
import io
import shutil
from contextlib import redirect_stdout
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch


scripts = Path(__file__).resolve().parents[2] / 'scripts'
sys.path.insert(0, str(scripts))
spec = importlib.util.spec_from_file_location('local_014_guard', scripts / 'apply_local_014.py')
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)
guard = runner.guard


class Local014GuardTest(unittest.TestCase):
    def test_file_preflight_requires_thirteen_staged_migrations(self):
        with tempfile.TemporaryDirectory() as temporary:
            staged = Path(temporary)
            for name in guard.NAMES[:-1]:
                shutil.copyfile(guard.SOURCE / name, staged / name)
            with patch.object(guard, 'STAGED', staged):
                guard.validate_files()
                (staged / guard.NAMES[-2]).write_text('changed')
                with self.assertRaisesRegex(RuntimeError, 'differs'):
                    guard.validate_files()

    def test_default_does_not_connect(self):
        with patch.object(guard, 'validate_files'), patch.object(guard, 'run') as run, \
             patch.object(sys, 'argv', ['apply_local_014.py']), redirect_stdout(io.StringIO()):
            runner.main()
        run.assert_not_called()

    def test_unexpected_ledger_aborts_before_staging(self):
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            cli = folder / 'supabase'
            cli.touch()
            status = ('DB_URL="postgresql://user:pass@127.0.0.1:55422/postgres"\n'
                      'API_URL="http://127.0.0.1:55421"')
            with patch.object(guard, 'validate_files'), patch.object(guard, 'CLI', cli), \
                 patch.object(guard, 'STAGED', folder), patch.object(guard.shutil, 'which', return_value='docker'), \
                 patch.object(guard, 'ledger', return_value='unexpected'), \
                 patch.object(guard, 'run', side_effect=['/' + guard.DB_CONTAINER + ' true',
                                                          '127.0.0.1:55422', status]) as run, \
                 patch.object(sys, 'argv', ['apply_local_014.py', '--apply-014']), redirect_stdout(io.StringIO()):
                with self.assertRaisesRegex(RuntimeError, 'ledger'):
                    runner.main()
                self.assertEqual(run.call_count, 3)
                self.assertFalse((folder / guard.NAME_014).exists())

    def test_wildcard_binding_aborts_before_status(self):
        with tempfile.TemporaryDirectory() as temporary:
            cli = Path(temporary) / 'supabase'
            cli.touch()
            with patch.object(guard, 'validate_files'), patch.object(guard, 'CLI', cli), \
                 patch.object(guard.shutil, 'which', return_value='docker'), \
                 patch.object(guard, 'run', side_effect=['/' + guard.DB_CONTAINER + ' true',
                                                          '0.0.0.0:55422\n[::]:55422']) as run, \
                 patch.object(sys, 'argv', ['apply_local_014.py', '--apply-014']), redirect_stdout(io.StringIO()):
                with self.assertRaisesRegex(RuntimeError, 'exclusively'):
                    runner.main()
                self.assertEqual(run.call_count, 2)


if __name__ == '__main__':
    unittest.main()
