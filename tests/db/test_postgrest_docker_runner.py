"""Offline safety checks; these do not run containers or PostgREST."""
import subprocess
from contextlib import redirect_stderr
import io
import unittest
from unittest.mock import patch

import run_postgrest_docker


class DockerPreflightTest(unittest.TestCase):
    def test_hba_rule_is_scoped_to_private_subnet_database_roles_and_scram(self):
        subnet = run_postgrest_docker.disposable_subnet('[{"Subnet":"172.20.0.0/16"}]')
        self.assertEqual(subnet, '172.20.0.0/16')
        self.assertEqual(run_postgrest_docker.disposable_hba_rule(subnet),
                         'host postgres test_postgrest_authenticator,test_postgrest_health 172.20.0.0/16 scram-sha-256\n')
        for value in ('0.0.0.0/0', '172.16.0.0/12', '8.8.8.0/24', '172.20.0.1/16',
                      '172.20.0.0/16\nlocal all all trust'):
            with self.subTest(value=value), self.assertRaises(RuntimeError):
                run_postgrest_docker.disposable_hba_rule(value)
        for data in ('[]', '[{"Subnet":"::/0"}]', '[{"Subnet":"172.20.0.0/16"},{"Subnet":"172.21.0.0/16"}]'):
            with self.subTest(data=data), self.assertRaises(RuntimeError):
                run_postgrest_docker.disposable_subnet(data)

    def test_generated_password_is_redacted_from_logs_and_uri(self):
        password = 'synthetic-generated-password'
        run_postgrest_docker.PRIVATE_CREDENTIALS.add(password)
        try:
            output = run_postgrest_docker.redact(
                f"password '{password}' postgresql://user:{password}@db/postgres")
            self.assertNotIn(password, output)
            self.assertIn('[REDACTED]', output)
        finally:
            run_postgrest_docker.PRIVATE_CREDENTIALS.remove(password)

    @patch('run_postgrest_docker.docker')
    def test_readiness_diagnostics_include_logs_health_and_redact_credentials(self, docker):
        def output(*args, **_kwargs):
            if args[0] == 'logs':
                return subprocess.CompletedProcess([], 0, 'first log\npassword=hidden\nlast log\n', '')
            return subprocess.CompletedProcess([], 0, 'running exit=0\n', '')
        docker.side_effect = output
        stderr = io.StringIO()
        startup = ['run', '-e', 'PGRST_JWT_SECRET=another-private-value',
                   '-e', 'PGRST_SERVER_PORT=3000', '--entrypoint', 'postgrest', 'synthetic-image']
        with redirect_stderr(stderr):
            run_postgrest_docker.report_readiness_failure(
                'synthetic-db', 'synthetic-rest', startup, ConnectionError('connection refused'))
        report = stderr.getvalue()
        for expected in ('connection refused', 'PostgREST startup command', 'PGRST_SERVER_PORT=3000',
                         'PostgREST container state and exit code', 'PostgreSQL readiness',
                         'PostgreSQL health query', 'Complete PostgREST container logs',
                         'first log', 'last log'):
            self.assertIn(expected, report)
        self.assertNotIn(run_postgrest_docker.SYNTHETIC_SECRET, report)
        self.assertNotIn('another-private-value', report)
        self.assertNotIn('password=hidden', report)
        self.assertIn('password=[REDACTED]', report)
        self.assertEqual(docker.call_count, 5)

    @patch('run_postgrest_docker.time.sleep')
    @patch('run_postgrest_docker.report_readiness_failure')
    @patch('run_postgrest_docker.docker')
    @patch('run_postgrest_docker.network_request')
    def test_readiness_timeout_reports_actual_error_before_cleanup(self, network, docker, report, _sleep):
        network.side_effect = ConnectionError('connection refused')
        docker.return_value = subprocess.CompletedProcess([], 0, 'running 0', '')
        with self.assertRaisesRegex(RuntimeError, 'did not become ready'):
            run_postgrest_docker.wait_for_postgrest('synthetic-db', 'synthetic-rest', ['run'])
        self.assertEqual(network.call_count, 100)
        self.assertEqual(str(report.call_args.args[3]), 'connection refused')
        report.assert_called_once()

    @patch('run_postgrest_docker.report_readiness_failure')
    @patch('run_postgrest_docker.docker')
    @patch('run_postgrest_docker.network_request')
    def test_readiness_exit_prints_diagnostics(self, network, docker, report):
        network.side_effect = ConnectionError('address not available')
        docker.return_value = subprocess.CompletedProcess([], 0, 'exited 1', '')
        with self.assertRaisesRegex(RuntimeError, 'exited during startup'):
            run_postgrest_docker.wait_for_postgrest('synthetic-db', 'synthetic-rest', ['run'])
        self.assertEqual(str(report.call_args.args[3]), 'address not available')
        report.assert_called_once()

    @patch('run_postgrest_docker.report_readiness_failure')
    @patch('run_postgrest_docker.docker')
    @patch('run_postgrest_docker.network_request')
    def test_readiness_http_503_reports_response_code(self, network, docker, report):
        network.return_value = (503, {'code': 'PGRST000', 'message': 'database unavailable'})
        docker.return_value = subprocess.CompletedProcess([], 0, 'exited 1', '')
        with self.assertRaisesRegex(RuntimeError, 'exited during startup'):
            run_postgrest_docker.wait_for_postgrest('synthetic-db', 'synthetic-rest', ['run'])
        self.assertIn('HTTP 503', str(report.call_args.args[3]))
        self.assertIn('PGRST000', str(report.call_args.args[3]))

    @patch('run_postgrest_docker.subprocess.run')
    def test_http_request_uses_only_private_network_and_parses_cancellation(self, run):
        run.return_value = subprocess.CompletedProcess(
            [], 0, b'HTTP/1.1 500 Internal Server Error\r\nContent-Length: 16\r\n\r\n{"code":"57014"}', b'')
        status, body = run_postgrest_docker.network_request(
            'disposable-db', 'POST', '/rpc/wi_generic_run_v2', {'approved': True}, 'synthetic-token')
        self.assertEqual((status, body), (500, {'code': '57014'}))
        args = run.call_args.args[0]
        self.assertIn('disposable-db', args)
        self.assertIn('/dev/tcp/rest/3000', args[-1])
        self.assertNotIn('synthetic-token', args)
        self.assertIn(b'Authorization: Bearer synthetic-token\r\n', run.call_args.kwargs['input'])

    @patch('run_postgrest_docker.subprocess.run')
    def test_private_network_failure_is_not_reported_as_http_success(self, run):
        run.return_value = subprocess.CompletedProcess([], 1, b'', b'connection refused')
        with self.assertRaisesRegex(ConnectionError, 'connection refused'):
            run_postgrest_docker.network_request('disposable-db', 'GET', '/')

    @patch('run_postgrest_docker.docker')
    @patch('run_postgrest_docker.image_id', side_effect=['sha256:' + 'a' * 64, 'sha256:' + 'b' * 64])
    @patch('run_postgrest_docker.run_local.checked_migrations', return_value=[])
    def test_version_check_explicitly_selects_postgrest_executable(self, _migrations, _images, docker):
        docker.side_effect = [subprocess.CompletedProcess([], 0, 'PostgREST 16.6\n', ''), RuntimeError('stop')]
        with self.assertRaisesRegex(RuntimeError, 'stop'):
            run_postgrest_docker.main()
        docker.assert_any_call('run', '--rm', '--pull=never', '--network', 'none',
                               '--entrypoint', 'postgrest', 'sha256:' + 'b' * 64, '--version')

    @patch('run_postgrest_docker.docker')
    def test_requires_exact_existing_stack_image_and_immutable_id(self, docker):
        image_id = 'sha256:' + 'a' * 64
        docker.return_value = subprocess.CompletedProcess([], 0, f'{run_postgrest_docker.EXPECTED[1][1]} {image_id}\n', '')
        self.assertEqual(run_postgrest_docker.image_id(*run_postgrest_docker.EXPECTED[1]), image_id)
        self.assertEqual(docker.call_args.args[:2], ('inspect', '--format'))
        docker.return_value.stdout = 'wrong-image ' + image_id
        with self.assertRaisesRegex(RuntimeError, 'expected image'):
            run_postgrest_docker.image_id(*run_postgrest_docker.EXPECTED[1])
        docker.return_value.stdout = run_postgrest_docker.EXPECTED[1][1] + ' invalid-id'
        with self.assertRaisesRegex(RuntimeError, 'expected image'):
            run_postgrest_docker.image_id(*run_postgrest_docker.EXPECTED[1])


if __name__ == '__main__':
    unittest.main()
