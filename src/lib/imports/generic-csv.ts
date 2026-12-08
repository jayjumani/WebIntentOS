import { MAX_BYTES, MAX_ROWS } from './commerce-csv';

export type Cell = string | null;
export type Column = {
  name: string;
  type: 'text' | 'integer' | 'decimal' | 'date' | 'boolean' | 'empty';
  missing: number;
};

export function parseGenericCsv(bytes: Uint8Array) {
  if (!bytes.length) throw new Error('The file is empty.');
  if (bytes.length > MAX_BYTES) throw new Error('The file exceeds the 1 MiB limit.');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('The file must use UTF-8 encoding.');
  }
  if (text.includes('\0')) throw new Error('The file contains an invalid character.');
  if (text.startsWith('\ufeff')) text = text.slice(1);
  const records: Cell[][] = [];
  let row: Cell[] = [],
    value = '',
    quoted = false,
    wasQuoted = false,
    closed = false;
  const cell = () => {
    row.push(!wasQuoted && value === '' ? null : value);
    value = '';
    wasQuoted = false;
    closed = false;
  };
  const record = () => {
    records.push(row);
    row = [];
    if (records.length > MAX_ROWS + 1) throw new Error('The file exceeds 10,000 rows.');
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        value += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
        closed = true;
      } else value += c;
    } else if (c === '"') {
      if (value || closed) throw new Error('Malformed CSV quoting.');
      quoted = true;
      wasQuoted = true;
    } else if (c === ',' || c === '\n' || c === '\r') {
      cell();
      if (c !== ',') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        record();
      }
    } else {
      if (closed) throw new Error('Malformed CSV quoting.');
      value += c;
    }
  }
  if (quoted) throw new Error('Malformed CSV quoting.');
  if (value || row.length || closed) {
    cell();
    record();
  }
  const header = records.shift();
  if (
    !header ||
    !header.length ||
    header.length > 100 ||
    header.some((h) => h === null || !h.trim() || h.length > 200)
  )
    throw new Error('Headers must be non-empty and at most 200 characters (maximum 100 columns).');
  const headers = header as string[];
  if (new Set(headers).size !== headers.length) throw new Error('Column names must be unique.');
  if (!records.length) throw new Error('The file contains no data rows.');
  for (const [index, item] of records.entries())
    if (item.length !== headers.length)
      throw new Error(
        `Record ${index + 1} has ${item.length} columns; expected ${headers.length}.`,
      );
  const columns: Column[] = headers.map((name, index) => {
    const values = records.map((item) => item[index]).filter((v): v is string => v !== null);
    let type: Column['type'] = 'text';
    if (!values.length) type = 'empty';
    else if (values.every((v) => /^(true|false)$/i.test(v))) type = 'boolean';
    else if (values.every((v) => /^[+-]?\d+$/.test(v))) type = 'integer';
    else if (values.every((v) => /^[+-]?\d+(?:\.\d+)?$/.test(v))) type = 'decimal';
    else if (
      values.every(
        (v) =>
          /^\d{4}-\d{2}-\d{2}$/.test(v) &&
          !v.startsWith('0000') &&
          !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
          new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v,
      )
    )
      type = 'date';
    return { name, type, missing: records.length - values.length };
  });
  const seen = new Set<string>();
  let duplicates = 0;
  for (const item of records) {
    const key = JSON.stringify(item);
    if (seen.has(key)) duplicates++;
    else seen.add(key);
  }
  return { columns, rows: records, rowCount: records.length, duplicateRows: duplicates };
}
