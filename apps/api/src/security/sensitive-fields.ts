import { contactMode } from '../privacy/contact-policy.js';
import type { createFieldCipher } from './envelope.js';

type Context = Parameters<typeof contactMode>[0];
type Cipher = Pick<ReturnType<typeof createFieldCipher>, 'encrypt' | 'decrypt'>;
const fields = {
  Customer: ['contactName', 'email', 'phone', 'shippingAddress'],
  Supplier: ['contactName', 'email', 'phone', 'address'],
  SalesOrder: ['shippingAddressSnapshot'],
} as const;
type Model = keyof typeof fields;
type Ref = Readonly<{ model: Model; organizationId: string; id: string }>;
type Patch = Readonly<Record<string, string | null>>;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const prefix = 'whenc:1:';

export function sensitiveFields(cipher: Cipher) {
  async function transform(ctx: Context, ref: Ref, source: Patch, write: boolean): Promise<Patch> {
    const { model, organizationId, id } = ref;
    if (typeof model !== 'string' || !Object.hasOwn(fields, model) ||
        typeof organizationId !== 'string' || !uuid.test(organizationId) ||
        typeof id !== 'string' || !uuid.test(id)) throw new Error('Invalid field reference');
    const mode = contactMode(ctx, organizationId,
      model === 'Supplier' ? 'suppliers:contact:read' : 'customers:contact:read');
    if (mode === 'deny' || (write && mode !== 'full')) throw new Error('Field access denied');
    if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('Invalid field patch');
    const names: readonly string[] = fields[model];
    const entries = Object.entries(source);
    for (const [name, value] of entries) {
      if (!names.includes(name) || (value !== null && typeof value !== 'string')) throw new Error('Invalid field patch');
      if (value === null) continue;
      if (write && (value.startsWith('whenc:') || /^\*{3}(?:\d{2})?$/.test(value.trim()) ||
          Buffer.byteLength(value) > 65536)) throw new Error('Invalid field value');
      if (!write && (!value.startsWith(prefix) || value.length > 100000)) throw new Error('Invalid stored field');
    }
    const result: Record<string, string | null> = {};
    for (const [name, value] of entries) {
      if (value === null) {
        result[name] = null;
      } else if (mode === 'masked') {
        result[name] = model === 'SalesOrder' ? null : '***';
      } else {
        const identity = { organizationId, recordId: id, field: model + '.' + name };
        try {
          if (write) {
            result[name] = prefix + JSON.stringify(await cipher.encrypt(identity, value));
          } else {
            const raw = value.slice(prefix.length);
            const envelope: unknown = JSON.parse(raw);
            if (JSON.stringify(envelope) !== raw) throw new Error('Noncanonical envelope');
            result[name] = await cipher.decrypt(identity, envelope);
          }
        } catch {
          throw new Error('Protected field operation failed');
        }
      }
    }
    return Object.freeze(result);
  }
  return Object.freeze({
    // Caller must authorize the business operation separately and supply trusted record IDs.
    seal: (ctx: Context, ref: Ref, patch: Patch) => transform(ctx, ref, patch, true),
    open: (ctx: Context, ref: Ref, stored: Patch) => transform(ctx, ref, stored, false),
  });
}
