"""Exercise the disposable runner's process protocol without a PostgreSQL server."""
from pathlib import Path
import subprocess
import sys
import unittest

import run_local


class ConcurrencyHarnessTest(unittest.TestCase):
    def process(self, source: str) -> subprocess.Popen[str]:
        return subprocess.Popen([sys.executable, '-u', '-c', source], stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

    def test_sessions_log_in_as_fixture_superuser_then_assume_service_role(self) -> None:
        fixture = (Path(__file__).parent / 'auth_fixture.sql').read_text()
        self.assertIn('create role service_role nologin', fixture.lower())
        command = run_local.concurrent_psql_base(Path('/synthetic/bin'), Path('/synthetic/socket'))
        self.assertEqual(command[command.index('-U') + 1], 'synthetic_superuser')
        sql = run_local.service_role_sql('select 1;')
        self.assertTrue(sql.startswith('set role service_role;\n'))
        self.assertIn("current_user <> 'service_role'", sql)
        self.assertTrue(sql.endswith('select 1;'))

    def test_leader_returns_validated_workflow_and_backend_ids(self) -> None:
        process = self.process("print('70000000-0000-4000-8000-000000000001|1234', flush=True)")
        try:
            self.assertEqual(run_local.read_concurrent_leader(process),
                             ('70000000-0000-4000-8000-000000000001', 1234))
            process.communicate(timeout=5)
            self.assertEqual(process.returncode, 0)
        finally:
            if process.poll() is None:
                process.kill()
                process.communicate()

    def test_leader_connection_failure_exposes_stderr_and_exit_status(self) -> None:
        process = self.process("import sys; print('FATAL: role is not permitted to log in', file=sys.stderr); sys.exit(2)")
        with self.assertRaises(RuntimeError) as error:
            run_local.read_concurrent_leader(process)
        self.assertIn('Leader exit status: 2', str(error.exception))
        self.assertIn('FATAL: role is not permitted to log in', str(error.exception))
        self.assertIn("first stdout line: ''", str(error.exception))

    def test_unexpected_leader_output_is_not_treated_as_a_success(self) -> None:
        process = self.process("print('not-a-workflow', flush=True)")
        with self.assertRaises(RuntimeError) as error:
            run_local.read_concurrent_leader(process)
        self.assertIn('not-a-workflow', str(error.exception))

    def test_stalled_leader_fails_without_accepting_missing_output(self) -> None:
        process = self.process('import time; time.sleep(10)')
        with self.assertRaises(RuntimeError) as error:
            run_local.read_concurrent_leader(process, timeout=0.1)
        self.assertIn('did not return a workflow ID', str(error.exception))
        self.assertIsNotNone(process.poll())


if __name__ == '__main__':
    unittest.main()
