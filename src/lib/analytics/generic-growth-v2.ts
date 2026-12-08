/** Previous calendar bucket; missing periods are not silently skipped. */
export function previousCalendarBucket(
  value: string,
  bucket: 'day' | 'week' | 'month' | 'quarter' | 'year',
) {
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    throw new Error('Invalid date bucket');
  if (bucket === 'day' || bucket === 'week')
    date.setUTCDate(date.getUTCDate() - (bucket === 'day' ? 1 : 7));
  else if (bucket === 'month' || bucket === 'quarter')
    date.setUTCMonth(date.getUTCMonth() - (bucket === 'quarter' ? 3 : 1));
  else date.setUTCFullYear(date.getUTCFullYear() - 1);
  const result = date.toISOString().slice(0, 10);
  if (result.startsWith('0000') || result.length !== 10) return null;
  return result;
}

export function subtractDecimalStrings(left: string, right: string): string {
  const scale = Math.max((left.split('.')[1] ?? '').length, (right.split('.')[1] ?? '').length);
  const integer = (value: string) => {
    const negative = value.startsWith('-');
    const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
    const number = BigInt(whole + fraction.padEnd(scale, '0'));
    return negative ? -number : number;
  };
  const diff = integer(left) - integer(right);
  const negative = diff < BigInt(0);
  const digits = (negative ? -diff : diff).toString().padStart(scale + 1, '0');
  const whole = scale ? digits.slice(0, -scale) : digits;
  const fraction = scale ? digits.slice(-scale).replace(/0+$/, '') : '';
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}
