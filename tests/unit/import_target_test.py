import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch


path = Path(__file__).resolve().parents[2] / 'scripts' / 'import-dataset.py'
spec = importlib.util.spec_from_file_location('import_dataset', path)
importer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(importer)


class ImportTargetTest(unittest.TestCase):
    def test_target_must_be_independently_approved_and_match_verified_direct_endpoint(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            ca = root / 'ca.crt'
            ca.write_text('synthetic certificate')
            approvals = root / 'approved.json'
            ref = 'a' * 20
            approvals.write_text(json.dumps([ref, importer.PRODUCTION_REF]))
            valid = f'postgresql://postgres:synthetic@db.{ref}.supabase.co:5432/postgres?sslmode=verify-full&sslrootcert={ca}'
            with patch.object(importer, 'APPROVED_TARGETS', approvals):
                self.assertEqual(importer.verified_target(valid, ref)[0].hostname, f'db.{ref}.supabase.co')
                cases = [
                    (valid, 'b' * 20),
                    (valid.replace(ref, 'b' * 20), ref),
                    (valid.replace(ref, importer.PRODUCTION_REF), importer.PRODUCTION_REF),
                    (valid.replace(f'db.{ref}.supabase.co', '127.0.0.1'), ref),
                    (valid.replace(f'db.{ref}.supabase.co', f'db.{ref}.supabase.co.example.invalid'), ref),
                    (valid.replace('sslmode=verify-full', 'sslmode=require'), ref),
                    (valid + '&sslmode=disable', ref),
                    (valid.replace(str(ca), 'relative-ca.crt'), ref),
                    (valid.replace(str(ca), str(root / 'missing.crt')), ref),
                    (valid.replace('/postgres?', '/other?'), ref),
                ]
                for url, claimed in cases:
                    with self.subTest(url=url.replace('synthetic', 'redacted'), ref=claimed):
                        with self.assertRaises((ValueError, OSError)):
                            importer.verified_target(url, claimed)
                approvals.write_text('not json')
                with self.assertRaises(ValueError):
                    importer.verified_target(valid, ref)
                approvals.unlink()
                with self.assertRaises(OSError):
                    importer.verified_target(valid, ref)

    def test_unapproved_target_stops_before_any_subprocess(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            approvals = root / 'approved.json'
            approvals.write_text('[]')
            args = ['import-dataset.py', str(root), '--workspace', '00000000-0000-4000-8000-000000000001',
                    '--report', str(root / 'report.json'), '--project-ref', 'a' * 20, '--confirm-nonproduction']
            with patch.object(importer, 'APPROVED_TARGETS', approvals), patch.object(sys, 'argv', args), \
                 patch.dict(os.environ, {'SUPABASE_DB_URL': 'postgresql://postgres:synthetic@db.' + 'a' * 20 + '.supabase.co/postgres'}), \
                 patch.object(importer.subprocess, 'run') as run:
                self.assertEqual(importer.main(), 2)
                run.assert_not_called()
                self.assertFalse((root / 'report.json').exists())


if __name__ == '__main__':
    unittest.main()
