"""Test local runner version gating without starting or contacting a database."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


RUNNER = Path(__file__).with_name('run_local.py')


class RunnerPreflightTest(unittest.TestCase):
    def run_with_fake_tools(self, version: str) -> subprocess.CompletedProcess[str]:
        with tempfile.TemporaryDirectory() as temporary:
            for tool in ('postgres', 'initdb', 'pg_ctl', 'psql'):
                binary = Path(temporary) / tool
                binary.write_text(
                    '#!/bin/sh\n'
                    f'if [ "$1" = "--version" ]; then echo "{tool} (PostgreSQL) {version}"; exit 0; fi\n'
                    'echo "synthetic initdb refused" >&2; exit 42\n'
                )
                binary.chmod(0o700)
            return subprocess.run(
                [sys.executable, str(RUNNER), '--pg-bin', temporary],
                capture_output=True, text=True, check=False,
            )

    def test_version_mismatch_stops_before_initdb(self) -> None:
        result = self.run_with_fake_tools('16.15')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('postgres is 16.15, not 17.12', result.stderr)
        self.assertNotIn('synthetic initdb refused', result.stderr)

    def test_matching_binaries_reach_only_disposable_initialization(self) -> None:
        result = self.run_with_fake_tools('17.12')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Local PostgreSQL binaries: 17.12', result.stdout)
        self.assertIn('synthetic initdb refused', result.stderr)
        self.assertNotIn('Verified disposable server_version_num', result.stdout)


if __name__ == '__main__':
    unittest.main()
