"""Exercise the installed CLI against a fake loopback-only PostgreSQL TLS peer.

No external network, database, environment files or credentials are used.
"""
from pathlib import Path
import hashlib
import socket
import ssl
import subprocess
import tempfile
import threading
import unittest
from urllib.parse import quote


ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT / 'node_modules/@supabase/cli-darwin-arm64/bin/supabase'
CLI_SHA256 = '124d96159873a5f64d060cee3bb0bce054af513e0ef568a37fe717b1a6ec7232'
ENV = {'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'LC_ALL': 'C', 'SUPABASE_TELEMETRY_DISABLED': '1'}


def command(*args: str, cwd: Path) -> None:
    subprocess.run(args, cwd=cwd, env=ENV, capture_output=True, check=True, timeout=30)


def has_postgres_startup(secured) -> bool:
    header = b''
    while len(header) < 8:
        chunk = secured.recv(8 - len(header))
        if not chunk:
            return False
        header += chunk
    length = int.from_bytes(header[:4], 'big')
    return 8 <= length <= 65536 and header[4:] == b'\x00\x03\x00\x00'


class CliTlsTest(unittest.TestCase):
    def test_verify_full_checks_ca_and_hostname(self):
        try:
            probe = socket.socket()
            probe.bind(('127.0.0.1', 0))
            probe.close()
        except PermissionError as error:
            self.fail(f'Loopback listener unavailable: {error}; run this test in the normal Mac Terminal.')
        with tempfile.TemporaryDirectory(prefix='wi-cli-tls-') as temporary:
            root = Path(temporary)
            (root / 'supabase').mkdir()
            (root / 'supabase/config.toml').write_text('project_id = "local-tls-test"\n')
            self.assertEqual(hashlib.sha256(CLI.read_bytes()).hexdigest(), CLI_SHA256,
                             'CLI binary does not match the rehearsal harness')
            version = subprocess.run([str(CLI), '--version'], cwd=root, env=ENV, text=True,
                                     capture_output=True, check=True, timeout=10)
            self.assertEqual(version.stdout.strip(), '3.5.0', 'Unexpected installed CLI version')
            for host in ('localhost', '127.0.0.1'):
                resolved = socket.getaddrinfo(host, None, socket.AF_INET, socket.SOCK_STREAM)
                self.assertIn('127.0.0.1', {item[4][0] for item in resolved})
            for prefix in ('ca', 'wrong'):
                command('openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
                        '-keyout', str(root / f'{prefix}.key'), '-out', str(root / f'{prefix}.crt'),
                        '-days', '1', '-subj', f'/CN={prefix}-test-only', cwd=root)
            command('openssl', 'req', '-newkey', 'rsa:2048', '-nodes',
                    '-keyout', str(root / 'server.key'), '-out', str(root / 'server.csr'),
                    '-subj', '/CN=localhost', cwd=root)
            contexts = {}
            for label, san in (('correct', 'localhost'), ('mismatch', 'wrong.invalid')):
                (root / 'extensions.cnf').write_text(f'subjectAltName=DNS:{san}\n')
                command('openssl', 'x509', '-req', '-in', str(root / 'server.csr'),
                        '-CA', str(root / 'ca.crt'), '-CAkey', str(root / 'ca.key'), '-CAcreateserial',
                        '-out', str(root / f'{label}.crt'), '-days', '1',
                        '-extfile', str(root / 'extensions.cnf'), cwd=root)
                cert = ssl._ssl._test_decode_cert(str(root / f'{label}.crt'))
                self.assertEqual(cert.get('subjectAltName'), (('DNS', san),))
                context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
                context.minimum_version = ssl.TLSVersion.TLSv1_2
                context.maximum_version = ssl.TLSVersion.TLSv1_2
                context.load_cert_chain(root / f'{label}.crt', root / 'server.key')
                contexts[label] = context

            def try_connection(host: str, ca: Path, context: ssl.SSLContext) -> tuple[dict, str]:
                server = socket.socket()
                server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                server.bind(('127.0.0.1', 0))
                server.listen(1)
                server.settimeout(15)
                port = server.getsockname()[1]
                outcome = {'accepted': False, 'tls': False, 'startup': False}

                def peer():
                    try:
                        conn, _ = server.accept()
                        outcome['accepted'] = True
                        with conn:
                            conn.settimeout(10)
                            request = b''
                            while len(request) < 8:
                                chunk = conn.recv(8 - len(request))
                                if not chunk:
                                    return
                                request += chunk
                            if request != b'\x00\x00\x00\x08\x04\xd2\x16/':
                                return
                            conn.sendall(b'S')
                            with context.wrap_socket(conn, server_side=True) as secured:
                                outcome['tls'] = True
                                # The server handshake can finish before the client rejects
                                # the certificate. A PostgreSQL startup message proves that
                                # the client proceeded beyond its own TLS verification.
                                outcome['startup'] = has_postgres_startup(secured)
                    except (OSError, ssl.SSLError):
                        pass
                    finally:
                        server.close()

                thread = threading.Thread(target=peer, daemon=True)
                thread.start()
                url = f'postgresql://postgres@{host}:{port}/postgres?sslmode=verify-full&sslrootcert={quote(str(ca), safe="")}'
                result = subprocess.run([str(CLI), 'db', 'query', 'select 1', '--read-only',
                                         f'--remote={url}', '--workdir', str(root)],
                                        cwd=root, env=ENV, text=True, capture_output=True, timeout=25)
                thread.join(timeout=17)
                self.assertTrue(outcome['accepted'], 'CLI never reached the local TLS peer')
                return outcome, (result.stdout + result.stderr).lower()

            good, _ = try_connection('localhost', root / 'ca.crt', contexts['correct'])
            bad_ca, ca_error = try_connection('localhost', root / 'wrong.crt', contexts['correct'])
            bad_dns, dns_error = try_connection('localhost', root / 'ca.crt', contexts['mismatch'])
            bad_ip, ip_error = try_connection('127.0.0.1', root / 'ca.crt', contexts['correct'])
            print(f"CLI {version.stdout.strip()}: correct={good['startup']}; "
                  f"wrong_ca={bad_ca['startup']}; wrong_dns={bad_dns['startup']}; "
                  f"wrong_ip={bad_ip['startup']}", flush=True)
            self.assertTrue(good['startup'], 'CLI did not send startup with the correct CA and hostname')
            self.assertFalse(bad_ca['startup'], 'CLI sent startup after an incorrect CA')
            self.assertFalse(bad_dns['startup'], 'CLI sent startup after a DNS hostname mismatch')
            self.assertFalse(bad_ip['startup'], 'CLI sent startup after an IP hostname mismatch')
            self.assertRegex(ca_error, r'certificate|issuer|self.signed')
            self.assertRegex(dns_error, r'hostname|altname|certificate|host')
            self.assertRegex(ip_error, r'hostname|altname|certificate|ip address')


if __name__ == '__main__':
    unittest.main()
