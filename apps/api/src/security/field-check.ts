import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';
import { createFieldKeyring } from './key-rotation.js';

// Direct IAM invocation only. No caller-supplied data, writes, or HTTP route.
export function isFieldCheck(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.keys(value).length === 1 && Object.hasOwn(value, 'warehouseCheck') &&
    Reflect.get(value, 'warehouseCheck') === 'field-v1';
}

export async function fieldCheck() {
  const account = process.env['WH_PROTECTION_ACCOUNT'];
  const active = process.env['WH_FIELD_KEY_ARN'];
  if (!account || !active) throw new Error('Field check unavailable');
  const keys = createFieldKeyring({ account, active, previous: [] });
  const db = new PrismaService(new ConfigService());
  try {
    const identity = { organizationId: randomUUID(), recordId: randomUUID(), field: 'Customer.phone' };
    const value = randomUUID();
    const encrypted = await keys.encrypt(identity, value);
    if (await keys.decrypt(identity, encrypted) !== value) throw new Error('Field check failed');
    const before = process.env['WH_CONTACT_STORAGE'] === 'legacy' && process.env['WH_FIELD_FREEZE'] === 'yes';
    if (!before && process.env['WH_CONTACT_STORAGE'] !== 'strict') throw new Error('Unexpected mode');
    const condition = before ? { not: null } : { not: { startsWith: 'whenc:1:' } };
    const [customers, suppliers, orders, localAccounts] = await db.$transaction([
      db.customer.count({ where: { OR: [
        { contactName: condition }, { email: condition }, { phone: condition }, { shippingAddress: condition },
      ] } }),
      db.supplier.count({ where: { OR: [
        { contactName: condition }, { email: condition }, { phone: condition }, { address: condition },
      ] } }),
      db.salesOrder.count({ where: { shippingAddressSnapshot: condition } }),
      db.user.count({
        where: { email: { endsWith: '@warehouse.local', mode: 'insensitive' } },
      }),
    ], { isolationLevel: 'RepeatableRead' });
    return { statusCode: 200, body: JSON.stringify({ probe: 'field-v1', before, customers, suppliers, orders, localAccounts }) };
  } catch {
    throw new Error('Field check failed');
  } finally {
    keys.close();
    await db.$disconnect();
  }
}
