export const MAX_BYTES = 1024 * 1024;
export const MAX_ROWS = 10000;
export const fields = [
  'order_id',
  'order_date',
  'customer_id',
  'customer_name',
  'product_id',
  'product_name',
  'region',
  'quantity',
  'unit_price',
  'currency',
] as const;
export type Field = (typeof fields)[number];
export type Mapping = Partial<Record<Field, string>>;
export type CommerceRow = Record<Exclude<Field, 'currency'>, string>;
export type CsvResult = {
  headers: string[];
  mapping: Mapping;
  rows: CommerceRow[];
  errors: string[];
};

const aliases: Record<Field, string[]> = {
  order_id: ['orderid', 'ordernumber'],
  order_date: ['orderdate', 'purchasedate', 'date'],
  customer_id: ['customerid', 'customeridentity'],
  customer_name: ['customername', 'customer'],
  product_id: ['productid', 'sku'],
  product_name: ['productname', 'product', 'itemname'],
  region: ['region', 'salesregion'],
  quantity: ['quantity', 'qty'],
  unit_price: ['unitprice', 'price', 'priceperunit'],
  currency: ['currency', 'currencycode'],
};
const optional = new Set<Field>(['customer_id', 'product_id', 'currency']);
const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

function parseRecords(text: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let value = '';
  let quoted = false;
  let closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          value += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else value += c;
    } else if (c === '"') {
      if (value || closed) throw new Error('Malformed CSV quoting.');
      quoted = true;
    } else if (c === ',' || c === '\n' || c === '\r') {
      row.push(value);
      value = '';
      closed = false;
      if (c !== ',') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        records.push(row);
        row = [];
        if (records.length > MAX_ROWS + 1)
          throw new Error(`File exceeds ${MAX_ROWS.toLocaleString()} rows.`);
      }
    } else {
      if (closed) throw new Error('Malformed CSV quoting.');
      value += c;
    }
  }
  if (quoted) throw new Error('Malformed CSV quoting.');
  if (value || row.length || closed) {
    row.push(value);
    records.push(row);
  }
  if (records.length > MAX_ROWS + 1)
    throw new Error(`File exceeds ${MAX_ROWS.toLocaleString()} rows.`);
  return records;
}

export function parseCommerceCsv(
  bytes: Uint8Array,
  currency: string,
  overrides: Mapping = {},
): CsvResult {
  if (!bytes.length) throw new Error('The file is empty.');
  if (bytes.length > MAX_BYTES) throw new Error('The file exceeds the 1 MiB limit.');
  if (!/^[A-Z]{3}$/.test(currency))
    throw new Error('Enter one three-letter currency code, such as USD.');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('The file must use UTF-8 encoding.');
  }
  if (text.includes('\0')) throw new Error('The file contains an invalid character.');
  const records = parseRecords(text);
  const headers = records.shift() ?? [];
  if (
    !headers.length ||
    headers.length > 100 ||
    headers.some((h) => !h.trim() || h.length > 200) ||
    new Set(headers).size !== headers.length
  )
    throw new Error('Headers must be unique and non-empty (maximum 100 columns).');
  const mapping: Mapping = {};
  const errors: string[] = [];
  for (const field of fields) {
    const matches = Object.hasOwn(overrides, field)
      ? overrides[field]
        ? [overrides[field]!]
        : []
      : headers.filter((h) => aliases[field].includes(normalize(h)));
    if (matches.length > 1) errors.push(`Multiple columns match ${field}; choose one.`);
    else if (matches.length === 1 && headers.includes(matches[0])) mapping[field] = matches[0];
    else if (!optional.has(field)) errors.push(`Missing required column: ${field}.`);
  }
  const used = Object.values(mapping);
  if (new Set(used).size !== used.length)
    errors.push('Each mapped field must use a different column.');
  if (!records.length) errors.push('The file contains no data rows.');
  const rows: CommerceRow[] = [];
  const orders = new Map<string, string>();
  const currencyHeaders = new Set([
    ...headers.filter((header) => aliases.currency.includes(normalize(header))),
    ...(mapping.currency ? [mapping.currency] : []),
  ]);
  for (const [index, record] of records.entries()) {
    if (errors.length >= 30) break;
    const line = index + 1;
    if (record.length !== headers.length) {
      errors.push(`Record ${line}: incorrect number of columns.`);
      continue;
    }
    const get = (field: Field) => (mapping[field] ? record[headers.indexOf(mapping[field]!)] : '');
    const row = Object.fromEntries(
      fields.filter((f) => f !== 'currency').map((f) => [f, get(f)]),
    ) as CommerceRow;
    for (const field of fields.filter((f) => f !== 'currency')) {
      if (!optional.has(field) && !row[field].trim())
        errors.push(`Record ${line}: ${field} is required.`);
      if (new TextEncoder().encode(row[field]).length > 512)
        errors.push(`Record ${line}: ${field} exceeds 512 UTF-8 bytes.`);
    }
    const date = row.order_date;
    const parsed = new Date(`${date}T00:00:00Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      date.startsWith('0000') ||
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== date
    )
      errors.push(`Record ${line}: invalid order_date; use YYYY-MM-DD.`);
    if (!/^\d{1,15}(?:\.\d{1,3})?$/.test(row.quantity) || !/[1-9]/.test(row.quantity))
      errors.push(`Record ${line}: quantity must be positive with at most 3 decimal places.`);
    if (!/^\d{1,18}(?:\.\d{1,6})?$/.test(row.unit_price))
      errors.push(`Record ${line}: unit_price must be nonnegative with at most 6 decimal places.`);
    if ([...currencyHeaders].some((header) => record[headers.indexOf(header)] !== currency))
      errors.push(`Record ${line}: currency does not match the dataset currency.`);
    const orderIdentity = JSON.stringify([
      row.order_date,
      row.customer_id,
      row.customer_name,
      row.region,
    ]);
    const previous = orders.get(row.order_id);
    if (previous !== undefined && previous !== orderIdentity)
      errors.push(`Record ${line}: the order has conflicting date, customer or region values.`);
    else orders.set(row.order_id, orderIdentity);
    rows.push(row);
  }
  return { headers, mapping, rows, errors: errors.slice(0, 30) };
}
