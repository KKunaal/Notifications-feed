// Exact decimal arithmetic for money: amounts are held as integer thousandths.
const FACTOR = 1000n;

export function toUnits(value: string | number | bigint | null | undefined): bigint {
  if (typeof value === 'bigint') return value;
  const match = /^\s*(-)?(\d*)(?:\.(\d*))?\s*$/.exec(String(value ?? ''));
  if (!match || (!match[2] && !match[3])) return 0n;
  const units = BigInt(match[2] || '0') * FACTOR + BigInt(`${match[3] || ''}000`.slice(0, 3));
  return match[1] ? -units : units;
}

export function fromUnits(units: bigint, minDecimals = 2): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  let fraction = (abs % FACTOR).toString().padStart(3, '0');
  while (fraction.length > minDecimals && fraction.endsWith('0')) fraction = fraction.slice(0, -1);
  return `${negative ? '-' : ''}${abs / FACTOR}${fraction ? `.${fraction}` : ''}`;
}

/** Positive amount with at most two decimals, as Currencycloud accepts for USD, EUR, GBP and CAD. */
export function isAmount(text: string): boolean {
  return /^\d+(\.\d{1,2})?$/.test(text.trim()) && toUnits(text) > 0n;
}

export function formatAmount(value: string | bigint | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const text = fromUnits(toUnits(value));
  const negative = text.startsWith('-');
  const [whole, fraction] = text.replace('-', '').split('.');
  return `${negative ? '-' : ''}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction}`;
}

export function sumUnits(values: (string | null | undefined)[]): bigint {
  return values.reduce((total, value) => total + toUnits(value), 0n);
}
