import type { ContactContext } from './contact-storage.js';
import type { ProtectionRuntime } from './protection-runtime.js';
import { contactMode } from '../privacy/contact-policy.js';

const columns = {
  Customer: ['contactName', 'email', 'phone', 'shippingAddress'],
  Supplier: ['contactName', 'email', 'phone', 'address'],
  SalesOrder: ['shippingAddressSnapshot'],
} as const;
type Ref = Readonly<{ model: keyof typeof columns; organizationId: string; id: string }>;
type Values = Readonly<Record<string, string | null>>;
type Fields = ReturnType<ProtectionRuntime['fields']>;
export type MigrationWriter = (ref: Ref, original: Values, replacement: Values) => Promise<boolean>;

// Maintenance only. The store must compare tenant, id and all original fields atomically.
export async function migrateContactRow(fields: Fields, ctx: ContactContext, record: Ref,
  row: Values, commit?: MigrationWriter): Promise<'verified' | 'preview' | 'updated' | 'conflict'> {
  try {
    const ref = Object.freeze({ model: record.model, organizationId: record.organizationId, id: record.id });
    if (!Object.hasOwn(columns, ref.model) || ctx.membership?.role !== 'OWNER' ||
        contactMode(ctx, ref.organizationId, ref.model === 'Supplier' ? 'suppliers:contact:read' : 'customers:contact:read') !== 'full') {
      throw new Error('Invalid operation');
    }
    const names = columns[ref.model];
    const original = Object.freeze({ ...row });
    if (Object.keys(original).length !== names.length) throw new Error('Invalid operation');
    const plain: Record<string, string> = {};
    const sealed: Record<string, string> = {};
    for (const name of names) {
      if (!Object.hasOwn(original, name)) throw new Error('Invalid operation');
      const v = original[name];
      if (v === null) continue;
      if (typeof v !== 'string') throw new Error('Invalid operation');
      if (v.startsWith('whenc:')) sealed[name] = v;
      else plain[name] = v;
    }
    await fields.open(ctx, ref, sealed);
    if (Object.keys(plain).length === 0) return 'verified';
    const patch = await fields.seal(ctx, ref, plain);
    const check = await fields.open(ctx, ref, patch);
    if (Object.keys(plain).some(k => check[k] !== plain[k])) throw new Error('Invalid operation');
    if (!commit) return 'preview';
    const ok = await commit(ref, original, Object.freeze({ ...original, ...patch }));
    if (typeof ok !== 'boolean') throw new Error('Invalid operation');
    return ok ? 'updated' : 'conflict';
  } catch {
    throw new Error('Contact migration failed');
  }
}

// A trusted maintenance caller supplies a transaction-scoped Prisma client.
export function prismaMigrationWriter(tx: import('../generated/prisma/client.js').Prisma.TransactionClient): MigrationWriter {
  return async (ref, original, replacement) => {
    const { organizationId, id, model } = ref;
    const values = (source: Values, name: string) => {
      const v = source[name];
      if (v === undefined) throw new Error('Missing migration field');
      return v;
    };
    const contact = (s: Values) => ({
      email: values(s, 'email'), phone: values(s, 'phone'), contactName: values(s, 'contactName'),
    });
    let count: number;
    if (model === 'Customer') {
      const data = (s: Values) => ({ ...contact(s), shippingAddress: values(s, 'shippingAddress') });
      count = (await tx.customer.updateMany({ where: { organizationId, id, ...data(original) }, data: data(replacement) })).count;
    } else if (model === 'Supplier') {
      const data = (s: Values) => ({ ...contact(s), address: values(s, 'address') });
      count = (await tx.supplier.updateMany({ where: { organizationId, id, ...data(original) }, data: data(replacement) })).count;
    } else if (model === 'SalesOrder') {
      count = (await tx.salesOrder.updateMany({
        where: { organizationId, id, shippingAddressSnapshot: values(original, 'shippingAddressSnapshot') },
        data: { shippingAddressSnapshot: values(replacement, 'shippingAddressSnapshot') },
      })).count;
    } else throw new Error('Unknown migration model');
    if (count !== 0 && count !== 1) throw new Error('Unexpected migration count');
    return count === 1;
  };
}
