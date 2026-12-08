"""Explicit, fail-closed migration 014 operation for the isolated local stack.

Do not invoke with --apply-014 until the operation and checksum are approved.
Never reads .env.local or connects to a hosted database.
"""
import argparse
import sys

import apply_local_013 as guard


guard.NAMES = (*guard.NAMES, guard.NAME_014)
guard.HASHES = (*guard.HASHES, guard.HASH_014)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply-014', action='store_true')
    args = parser.parse_args()
    guard.validate_files()
    print('Reviewed migration 014 SHA-256:', guard.HASH_014)
    if not args.apply_014:
        print('File-only preflight passed. No database connection or migration was attempted.')
        return
    if not guard.CLI.is_file() or not guard.shutil.which('docker'):
        raise RuntimeError('Local Supabase CLI or Docker is unavailable.')
    identity = guard.run(['docker', 'inspect', '--format', '{{.Name}} {{.State.Running}}',
                          guard.DB_CONTAINER]).strip()
    if identity != '/' + guard.DB_CONTAINER + ' true':
        raise RuntimeError('The expected isolated database container is not running.')
    ports = guard.run(['docker', 'port', guard.DB_CONTAINER, '5432/tcp']).strip()
    if ports not in ('127.0.0.1:55422', 'localhost:55422'):
        raise RuntimeError('The isolated database is not published exclusively on the expected loopback port.')
    guard.validate_status(guard.run([str(guard.CLI), 'status', '--workdir', str(guard.WORKDIR),
                                     '--output', 'env']))
    expected_before = ','.join(name[:12] for name in guard.NAMES[:-1])
    if guard.ledger() != expected_before:
        raise RuntimeError('Local migration ledger is not exactly 001–013; nothing was applied.')
    destination = guard.STAGED / guard.NAMES[-1]
    if not destination.exists():
        with destination.open('xb') as output:
            output.write((guard.SOURCE / guard.NAMES[-1]).read_bytes())
    guard.validate_files()
    guard.run([str(guard.CLI), 'migration', 'up', '--workdir', str(guard.WORKDIR)])
    if guard.ledger() != ','.join(name[:12] for name in guard.NAMES):
        raise RuntimeError('Migration command returned but the expected local ledger could not be verified.')
    check = guard.run(['docker', 'exec', '-e', 'PGOPTIONS=-c default_transaction_read_only=on',
                       guard.DB_CONTAINER, 'psql', '-X', '-U', 'postgres', '-d', 'postgres',
                       '-v', 'ON_ERROR_STOP=1', '-Atc',
                       """select count(*)=2 and coalesce(bool_and(prosecdef
                         and not has_function_privilege('anon',oid,'execute')
                         and not has_function_privilege('authenticated',oid,'execute')
                         and has_function_privilege('service_role',oid,'execute')),false)
                         from pg_proc where oid in (
                           to_regprocedure('public.wi_generic_snapshot_v2(uuid,uuid,uuid,uuid)'),
                           to_regprocedure('public.wi_generic_commit_v2(uuid,uuid,uuid,text,text,date,text,jsonb,text,jsonb,boolean,bigint,uuid)'));"""]).strip()
    if check != 't':
        raise RuntimeError('Local ledger contains 014 but advanced RPC security or privileges could not be verified.')
    print('PASS local migration 014 recorded and advanced RPC privileges verified.')


if __name__ == '__main__':
    try:
        main()
    except (RuntimeError, OSError, guard.subprocess.TimeoutExpired) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
