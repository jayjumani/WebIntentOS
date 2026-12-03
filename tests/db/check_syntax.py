"""Check top-level PostgreSQL syntax with the locally installed ECPG parser.

Function bodies and dynamic SQL remain opaque strings and need a database test.
"""
from pathlib import Path
import re
import shutil
import subprocess
import tempfile


def statements(sql: str) -> list[str]:
    result, start, pos = [], 0, 0
    while pos < len(sql):
        if sql.startswith('--', pos):
            end = sql.find('\n', pos)
            pos = len(sql) if end < 0 else end + 1
        elif sql[pos] in "'\"":
            quote = sql[pos]
            pos += 1
            while pos < len(sql):
                if sql[pos] == quote:
                    if pos + 1 < len(sql) and sql[pos + 1] == quote:
                        pos += 2
                        continue
                    pos += 1
                    break
                pos += 1
            else:
                raise ValueError('Unterminated SQL quote')
        elif sql[pos] == '$' and (match := re.match(r'\$[A-Za-z_0-9]*\$', sql[pos:])):
            tag = match.group()
            end = sql.find(tag, pos + len(tag))
            if end < 0:
                raise ValueError('Unterminated dollar quote')
            pos = end + len(tag)
        elif sql[pos] == ';':
            result.append(sql[start:pos])
            pos += 1
            start = pos
        else:
            pos += 1
    if sql[start:].strip():
        raise ValueError('SQL file has an unterminated statement')
    return result


def main() -> None:
    ecpg = shutil.which('ecpg')
    if not ecpg:
        raise SystemExit('PostgreSQL ecpg parser is not installed.')
    root = Path(__file__).resolve().parents[2]
    for migration in sorted((root / 'supabase/migrations').glob('*.sql')):
        contents = migration.read_text()
        chunks = statements(contents)
        # Constant EXECUTE strings in PL/pgSQL are parsed separately, not run.
        dynamic = re.findall(r"\bexecute\s+'(grant\s+[^']+)'\s*;", contents, re.IGNORECASE)
        with tempfile.TemporaryDirectory(prefix='wi-sql-parse-') as directory:
            source = Path(directory) / 'migration.pgc'
            source.write_text('int main(void) {\n' + ''.join('EXEC SQL\n' + chunk + ';\n' for chunk in chunks + dynamic) + 'return 0;\n}\n')
            result = subprocess.run([ecpg, str(source)], text=True, capture_output=True)
            if result.returncode:
                raise SystemExit(f'{migration.name}: parse failed\n{result.stderr}')
        print(f'PASS {migration.name}: {len(chunks)} top-level statements, {len(dynamic)} constant dynamic statements')
    print('Function bodies and dynamic SQL require execution tests on disposable PostgreSQL.')


if __name__ == '__main__':
    main()
