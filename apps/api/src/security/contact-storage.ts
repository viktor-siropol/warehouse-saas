import { ServiceUnavailableException } from '@nestjs/common';
import { contactMode } from '../privacy/contact-policy.js';
import type { ProtectionRuntime } from './protection-runtime.js';

export type ContactContext = Parameters<typeof contactMode>[0];
type Model = 'Customer' | 'Supplier' | 'SalesOrder';
type Row = { id: string; organizationId: string };
type Ref = Row & { model: Model };
const names = {
  Customer: ['contactName', 'email', 'phone', 'shippingAddress'],
  Supplier: ['contactName', 'email', 'phone', 'address'],
  SalesOrder: ['shippingAddressSnapshot'],
} as const;

export class ContactStorage {
  private readonly maintenance: boolean;
  private readonly fields?: ReturnType<ProtectionRuntime['fields']>;
  constructor(runtime: ProtectionRuntime, mode: string | undefined) {
    this.maintenance = process.env['WH_FIELD_FREEZE'] === 'yes';
    if (mode === 'strict') this.fields = runtime.fields();
    else if (mode !== undefined && mode !== 'legacy') throw new Error('Invalid contact storage mode');
  }

  private async transform<T extends object>(ctx: ContactContext, ref: Ref, source: T, write: boolean): Promise<T> {
    const mode = contactMode(ctx, ref.organizationId,
      ref.model === 'Supplier' ? 'suppliers:contact:read' : 'customers:contact:read');
    if (mode === 'deny' || (write && mode !== 'full')) throw new Error('Contact operation denied');
    const patch: Record<string, string | null> = {};
    for (const field of names[ref.model]) {
      if (!Object.hasOwn(source, field)) continue;
      const value: unknown = Reflect.get(source, field);
      if (value === undefined) continue;
      if (value !== null && typeof value !== 'string') throw new Error('Invalid contact field');
      if (!this.fields && typeof value === 'string' && value.startsWith('whenc:')) {
        throw new Error('Protected field requires strict mode');
      }
      patch[field] = value;
    }
    if (!this.fields) return source;
    const values = write ? await this.fields.seal(ctx, ref, patch) : await this.fields.open(ctx, ref, patch);
    return { ...source, ...values };
  }

  write<T extends object>(ctx: ContactContext, ref: Ref, patch: T): Promise<T> {
    if (this.maintenance) throw new ServiceUnavailableException('Contact writes paused');
    return this.transform(ctx, ref, patch, true);
  }
  read<T extends object>(ctx: ContactContext, ref: Ref, row: T): Promise<T> {
    return this.transform(ctx, ref, row, false);
  }
  async snapshot(ctx: ContactContext, organizationId: string, customer: { id: string; shippingAddress: string | null }, id: string) {
    if (contactMode(ctx, organizationId, 'customers:contact:read') !== 'full') throw new Error('Snapshot denied');
    const opened = await this.read(ctx, { model: 'Customer', organizationId, id: customer.id }, customer);
    return this.write(ctx, { model: 'SalesOrder', organizationId, id }, { shippingAddressSnapshot: opened.shippingAddress });
  }
}
