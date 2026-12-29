import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { toBase } from './unit-conversion.js';

type Pack = { baseCode: string; code: string; basePerUnit: string; wholeOnly: boolean };

export async function activePackage(tx: Prisma.TransactionClient, organizationId: string,
  productId: string, code: string): Promise<Pack> {
  const row = await tx.productPackaging.findFirst({
    where: { organizationId, productId, code, isActive: true },
  });
  if (!row) throw new BadRequestException('Unknown or disabled package');
  return { code, baseCode: row.baseCode, basePerUnit: row.basePerUnit.toFixed(), wholeOnly: row.wholeOnly };
}

export function frozenPackage(value: Prisma.JsonValue, code: string): Pack {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.code !== code ||
    typeof value.baseCode !== 'string' || typeof value.basePerUnit !== 'string' ||
    typeof value.wholeOnly !== 'boolean') throw new BadRequestException('Package does not match order');
  return { code, baseCode: value.baseCode, basePerUnit: value.basePerUnit, wholeOnly: value.wholeOnly };
}

export function inboundQuantity(pack: Pack, quantity: string, serialized: boolean): string {
  try {
    return toBase({ base: pack.baseCode, units: [pack] }, pack.code, quantity, serialized);
  } catch (error) {
    if (error instanceof RangeError) throw new BadRequestException(error.message);
    throw error;
  }
}

// Input price is per package. Store only an exactly representable base-unit price.
export function basePrice(pack: Pack, cost: string): string {
  const [whole, fraction = ''] = cost.split('.');
  const [units, part = ''] = pack.basePerUnit.split('.');
  const size = BigInt(units + part.padEnd(3, '0'));
  const numerator = BigInt(whole + fraction.padEnd(2, '0')) * 1000n;
  if (size <= 0n || numerator % size !== 0n || numerator / size > 999999999999999999n) {
    throw new BadRequestException('Base cost must fit Decimal(18,2) without rounding');
  }
  const cents = numerator / size;
  return String(cents / 100n) + '.' + String(cents % 100n).padStart(2, '0');
}
