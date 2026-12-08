"""Read-only preflight for a separate WebIntentOS integration environment.

This command does not create or start an environment, apply migrations, or
inspect the existing WebIntentOS containers, volumes, or network.
"""
import hashlib
import importlib.util
import os
from pathlib import Path
import socket
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]
PROJECT = 'wi-analytics-e2e'
CONTAINERS = tuple(PROJECT + '-' + part for part in ('db', 'auth', 'rest', 'gateway', 'mail'))
NETWORK = PROJECT + '-network'
VOLUMES = (PROJECT + '-db',)
PORTS = (('API gateway', 58421), ('PostgreSQL', 58422), ('Mailpit', 58424), ('application', 3301))
ENV = {
    'PATH': os.environ.get('PATH', '/usr/bin:/bin:/usr/sbin:/sbin'),
    'HOME': str(Path.home()),
    'DOCKER_HOST': 'unix://' + str(Path.home() / '.docker/run/docker.sock'),
    'LC_ALL': 'C',
}


def check_migrations():
    spec = importlib.util.spec_from_file_location('migration_pins', ROOT / 'scripts/apply_local_013.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    names = (*module.NAMES, module.NAME_014)
    hashes = (*module.HASHES, module.HASH_014)
    source = ROOT / 'supabase/migrations'
    if source.is_symlink() or tuple(sorted(p.name for p in source.glob('*.sql'))) != names:
        raise RuntimeError('Migration files do not match the expected 001–014 list.')
    for name, expected in zip(names, hashes, strict=True):
        path = source / name
        if path.is_symlink() or not path.is_file():
            raise RuntimeError('A migration file is missing or is a symlink: ' + name)
        if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise RuntimeError('A migration checksum differs from its reviewed pin: ' + name)
    print('PASS: source migrations 001–014 match their checksum pins.')


def docker(*arguments):
    try:
        result = subprocess.run(['docker', *arguments], env=ENV, text=True,
                                capture_output=True, timeout=20, check=False)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise RuntimeError('The local Docker command is unavailable.') from error
    if result.returncode:
        raise RuntimeError('The local Docker command failed; no resources were created.')
    return result


def check_ports():
    for label, port in PORTS:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            sock.bind(('127.0.0.1', port))
        except OSError as error:
            raise RuntimeError(f'The proposed {label} port {port} is unavailable.') from error
        finally:
            sock.close()
    print('PASS: proposed loopback ports are currently available (availability can change).')


def main():
    check_migrations()
    docker('info', '--format', '{{.ServerVersion}}')
    containers = set(docker('container', 'ls', '--all', '--format', '{{.Names}}').stdout.splitlines())
    networks = set(docker('network', 'ls', '--format', '{{.Name}}').stdout.splitlines())
    volumes = set(docker('volume', 'ls', '--format', '{{.Name}}').stdout.splitlines())
    for container in CONTAINERS:
        if container in containers:
            raise RuntimeError('A proposed integration container name already exists: ' + container)
    if NETWORK in networks:
        raise RuntimeError('The proposed integration network name already exists.')
    for volume in VOLUMES:
        if volume in volumes:
            raise RuntimeError('A proposed integration volume name already exists: ' + volume)
    print('PASS: proposed integration Docker names are not in use.')
    check_ports()
    print('Preflight only: no integration environment has been created or verified.')


if __name__ == '__main__':
    try:
        main()
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
