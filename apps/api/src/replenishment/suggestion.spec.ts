import { expect, it } from 'vitest';
import { suggestReorder, type ReorderInput } from './suggestion.js';

const base: ReorderInput = {
  quantity: '12', reservedQuantity: '2', reorderPoint: '10', incoming: '0',
  safetyStock: '2', dailyDemand: '2', leadTimeDays: 3, targetStock: '25',
};
const run = (change: Partial<ReorderInput>) => suggestReorder({ ...base, ...change });

it('includes the threshold', () => expect(run({}).suggestedQuantity).toBe('15'));
it('subtracts reservations once', () => expect(run({}).available).toBe('10'));
it('counts incoming stock once', () => expect(run({ incoming: '1' }).reason).toBe('SUFFICIENT'));
it('keeps zero reorder point disabled', () => expect(run({ reorderPoint: '0' }).reason).toBe('DISABLED'));
it('covers demand and safety stock', () => expect(run({ leadTimeDays: 6 }).threshold).toBe('14'));
it('rounds up to full cases', () => expect(run({ orderMultiple: '12' }).suggestedQuantity).toBe('24'));
it('keeps exact multiples', () => expect(run({ orderMultiple: '5' }).suggestedQuantity).toBe('15'));
it('keeps thousandths', () => expect(run({ quantity: '11.999' }).suggestedQuantity).toBe('15.001'));
it('supports zero lead time', () => expect(run({ leadTimeDays: 0 }).threshold).toBe('10'));
it('rejects invalid reservations', () => expect(() => run({ reservedQuantity: '13' })).toThrow());
it('rejects fractions of days', () => expect(() => run({ leadTimeDays: 0.1 })).toThrow());
it('rejects a negative amount', () => expect(() => run({ incoming: '-1' })).toThrow());
it('rejects excessive precision', () => expect(() => run({ incoming: '0.0001' })).toThrow());
it('rejects a zero multiple', () => expect(() => run({ orderMultiple: '0' })).toThrow());
it('rejects an unreachable target', () => expect(() => run({ targetStock: '10' })).toThrow());
it('rejects overflow', () => expect(() => run({ dailyDemand: '999999999999999' })).toThrow());
