// Inventory uses Decimal(18,3). Keep the entire calculation in thousandths.
const SCALE = 1000n;
const LIMIT = 999999999999999999n;

export type UnitRule = Readonly<{
  code: string;
  basePerUnit: string;
  wholeOnly: boolean;
}>;

export type UnitProfile = Readonly<{
  base: string;
  units: readonly UnitRule[];
}>;

function check(condition: boolean, message: string): void {
  if (!condition) throw new RangeError(message);
}

function code(value: string): string {
  check(typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,15}$/.test(value), 'Invalid unit code');
  return value;
}

function read(value: string): bigint {
  check(typeof value === 'string' && /^(0|[1-9][0-9]{0,14})(\.[0-9]{1,3})?$/.test(value), 'Invalid decimal');
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole!) * SCALE + BigInt(fraction.padEnd(3, '0'));
}

function print(value: bigint): string {
  check(value <= LIMIT, 'Quantity overflow');
  const fraction = String(value % SCALE).padStart(3, '0').replace(/0+$/, '');
  return String(value / SCALE) + (fraction ? '.' + fraction : '');
}

function factor(profile: UnitProfile, unit: string, serialized: boolean): [bigint, boolean] {
  const base = code(profile.base);
  const seen = new Set([base]);
  let result: [bigint, boolean] | undefined;
  if (code(unit) === base) result = [SCALE, serialized];
  for (const rule of profile.units) {
    const key = code(rule.code);
    check(!seen.has(key), 'Duplicate unit');
    seen.add(key);
    check(typeof rule.wholeOnly === 'boolean', 'Invalid wholeOnly');
    const size = read(rule.basePerUnit);
    check(size > 0n, 'Invalid factor');
    check(!serialized || size % SCALE === 0n, 'Fractional serial factor');
    if (key === unit) result = [size, rule.wholeOnly || serialized];
  }
  if (!result) throw new RangeError('Unknown unit');
  return result;
}

// Positive movement magnitude. Direction is handled by the inventory operation.
export function toBase(profile: UnitProfile, unit: string, amount: string, serialized = false): string {
  const [size, whole] = factor(profile, unit, serialized);
  const qty = read(amount);
  check(qty > 0n, 'Positive quantity required');
  check(!whole || qty % SCALE === 0n, 'Whole units required');
  const product = qty * size;
  check(product % SCALE === 0n, 'Inexact conversion');
  return print(product / SCALE);
}

// Exact display conversion. Callers can display the base amount when inexact.
export function fromBase(profile: UnitProfile, unit: string, amount: string, serialized = false): string {
  const [size, whole] = factor(profile, unit, serialized);
  const qty = read(amount);
  check(!serialized || qty % SCALE === 0n, 'Whole serials required');
  const numerator = qty * SCALE;
  check(numerator % size === 0n, 'Inexact conversion');
  const result = numerator / size;
  check(!whole || result % SCALE === 0n, 'Whole units required');
  return print(result);
}
