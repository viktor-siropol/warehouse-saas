import { expect, it } from 'vitest';
import { fromBase, toBase } from './unit-conversion.js';

const box = { code: 'CASE', basePerUnit: '12', wholeOnly: true };
const bulk = { code: 'BAG', basePerUnit: '0.125', wholeOnly: false };
const ea = { base: 'EA', units: [box, { ...box, code: 'PALLET', basePerUnit: '480' }] };
const kg = { base: 'KG', units: [bulk] };

it('converts cases', () => expect(toBase(ea, 'CASE', '2')).toBe('24'));
it('converts pallets', () => expect(toBase(ea, 'PALLET', '2')).toBe('960'));
it('converts to cases', () => expect(fromBase(ea, 'CASE', '36')).toBe('3'));
it('keeps base precision', () => expect(toBase(ea, 'EA', '2.125')).toBe('2.125'));
it('keeps legacy fractions', () => expect(toBase(ea, 'EA', '0.010')).toBe('0.01'));
it('shows zero stock', () => expect(fromBase(ea, 'CASE', '0')).toBe('0'));
it('handles fractional factors', () => expect(toBase(kg, 'BAG', '2.4')).toBe('0.3'));
it('handles fractional display', () => expect(fromBase(kg, 'BAG', '0.3')).toBe('2.4'));
it('preserves maximum stock', () => expect(toBase(ea, 'EA', '999999999999999.999')).toBe('999999999999999.999'));
it('accepts serialized cases', () => expect(toBase(ea, 'CASE', '2', true)).toBe('24'));
it('rejects fractional serials', () => expect(() => toBase(ea, 'EA', '1.5', true)).toThrow(RangeError));
it('rejects fractional serial factors', () => expect(() => toBase(kg, 'BAG', '8', true)).toThrow(RangeError));
it('rejects fractional cases', () => expect(() => toBase(ea, 'CASE', '0.5')).toThrow(RangeError));
it('rejects partial case display', () => expect(() => fromBase(ea, 'CASE', '6')).toThrow(RangeError));
it('rejects inexact division', () => expect(() => fromBase(ea, 'CASE', '1')).toThrow(RangeError));
it('rejects rounding', () => expect(() => toBase(kg, 'BAG', '0.001')).toThrow(RangeError));
it('rejects overflow', () => expect(() => toBase(ea, 'CASE', '999999999999999')).toThrow(RangeError));
it('rejects reverse overflow', () => expect(() => fromBase(kg, 'BAG', '999999999999999')).toThrow(RangeError));
it('rejects unknown units', () => expect(() => toBase(ea, 'KG', '1')).toThrow(RangeError));
it('rejects duplicates', () => expect(() => toBase({ base: 'EA', units: [box, box] }, 'CASE', '1')).toThrow(RangeError));
it('rejects base override', () => expect(() => toBase({ base: 'CASE', units: [box] }, 'CASE', '1')).toThrow(RangeError));
it('rejects zero factor', () => expect(() => toBase({ base: 'EA', units: [{ ...box, basePerUnit: '0' }] }, 'CASE', '1')).toThrow(RangeError));
it('rejects invalid quantities', () => {
  for (const value of ['0', '0.000', '-1', '+1', '1.0001', 'NaN', '1e3', ' 1', '1,5', '', '1000000000000000']) {
    expect(() => toBase(ea, 'EA', value)).toThrow(RangeError);
  }
});
it('round trips exact cases', () => {
  for (let i = 1; i <= 100; i++) {
    expect(fromBase(ea, 'CASE', toBase(ea, 'CASE', String(i)))).toBe(String(i));
  }
});
