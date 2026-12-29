// Inputs are base units for one product in one warehouse.
// Incoming is the unreceived confirmed amount due within the lead-time window.
export type ReorderInput = Readonly<{
  quantity: string;
  reservedQuantity: string;
  reorderPoint: string;
  incoming: string;
  safetyStock: string;
  dailyDemand: string;
  leadTimeDays: number;
  targetStock: string;
  orderMultiple?: string;
}>;

const max = 999999999999999999n;

function quantity(text: string): bigint {
  if (typeof text !== 'string' || !/^[0-9]{1,15}(?:\.[0-9]{1,3})?$/.test(text)) {
    throw new RangeError('Invalid quantity');
  }
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole!) * 1000n + BigInt(fraction.padEnd(3, '0'));
}

function display(value: bigint): string {
  if (value > max) throw new RangeError('Quantity overflow');
  const fraction = String(value % 1000n).padStart(3, '0').replace(/0+$/, '');
  return String(value / 1000n) + (fraction ? '.' + fraction : '');
}

export function suggestReorder(input: ReorderInput) {
  const stock = quantity(input.quantity);
  const reserved = quantity(input.reservedQuantity);
  const point = quantity(input.reorderPoint);
  const target = quantity(input.targetStock);
  const multiple = quantity(input.orderMultiple === undefined ? '0.001' : input.orderMultiple);
  const days = input.leadTimeDays;
  if (!Number.isSafeInteger(days) || days < 0 || reserved > stock || multiple === 0n) {
    throw new RangeError('Invalid policy or inventory');
  }
  const available = stock - reserved;
  const projected = available + quantity(input.incoming);
  const forecast = quantity(input.dailyDemand) * BigInt(days) + quantity(input.safetyStock);
  const threshold = point > forecast ? point : forecast;
  if (point > 0n && target <= threshold) throw new RangeError('Target must exceed threshold');
  const needed = point > 0n && projected <= threshold ? target - projected : 0n;
  const rounded = ((needed + multiple - 1n) / multiple) * multiple;
  return {
    available: display(available),
    projected: display(projected),
    threshold: display(threshold),
    suggestedQuantity: display(rounded),
    reason: point === 0n ? 'DISABLED' : needed > 0n ? 'REORDER' : 'SUFFICIENT',
  };
}
