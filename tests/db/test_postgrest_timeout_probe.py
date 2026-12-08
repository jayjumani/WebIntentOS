"""Offline checks for the disposable PostgREST probe; not an HTTP integration test."""
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError

import postgrest_timeout_probe


class ProbeTest(unittest.TestCase):
    @patch('postgrest_timeout_probe.urlopen')
    @patch('postgrest_timeout_probe.subprocess.Popen')
    @patch('postgrest_timeout_probe.socket.socket')
    def test_timeout_and_retry_flow_uses_only_synthetic_credentials(self, sock, popen, urlopen):
        sock.return_value.__enter__.return_value.getsockname.return_value = ('127.0.0.1', 43123)
        proc = popen.return_value
        proc.poll.return_value = None
        success = {'status': 'succeeded', 'workflowId': '71000000-0000-4000-8000-000000000099'}
        ready = MagicMock()
        ready.__enter__.return_value = ready
        response1 = MagicMock()
        response1.__enter__.return_value = io.BytesIO(json.dumps(success).encode())
        response1.__enter__.return_value.status = 200
        response2 = MagicMock()
        response2.__enter__.return_value = io.BytesIO(json.dumps(success).encode())
        response2.__enter__.return_value.status = 200
        cancelled = HTTPError('http://127.0.0.1/', 500, 'cancelled', {},
                              io.BytesIO(b'{"code":"57014"}'))
        urlopen.side_effect = [ready, cancelled, response1, response2]
        calls = []
        with tempfile.TemporaryDirectory() as folder:
            binary = Path(folder) / 'postgrest'
            binary.touch()
            with patch('builtins.print'):
                postgrest_timeout_probe.run_postgrest_timeout_probe(
                    binary, Path(folder), {'PATH': '/synthetic'},
                    lambda *args: calls.append(args),
                    '71000000-0000-4000-8000-000000000002',
                    '71000000-0000-4000-8000-000000000003')
        env = popen.call_args.kwargs['env']
        self.assertEqual(env['PGRST_SERVER_HOST'], '127.0.0.1')
        self.assertIn('test_postgrest_authenticator', env['PGRST_DB_URI'])
        self.assertEqual(env['PGRST_DB_HOISTED_TX_SETTINGS'], 'statement_timeout')
        self.assertEqual(env['PGRST_JWT_SECRET'], 'disposable-postgrest-test-secret-only')
        self.assertIn('reset statement_timeout', calls[-1][-1])
        proc.terminate.assert_called_once()
        self.assertEqual(urlopen.call_count, 4)


if __name__ == '__main__':
    unittest.main()
