import { CustomersService } from '../customers/customers.service.js';
import { describe, expect, it } from 'vitest';
import { ContactStorage } from './contact-storage.js';
import { ProtectionRuntime } from './protection-runtime.js';

const organizationId = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const orderId = '33333333-3333-4333-8333-333333333333';
const ctx = { organizationId, userId: 'u', membership: { id: 'm', organizationId, userId: 'u', role: 'OWNER' } } as const;
const worker = { ...ctx, membership: { ...ctx.membership, role: 'WORKER' } } as const;
const ref = { organizationId, id, model: 'Customer' } as const;
const row = { id, shippingAddress: 'Test Street', phone: '123456789', name: 'Sample' };
function strict() {
  const runtime = new ProtectionRuntime({ WH_PROTECTION_ACCOUNT: '111111111111',
    WH_FIELD_KEY_ARN: 'arn:aws:kms:eu-central-1:111111111111:key/' + id }, {
    kms: async cmd => ({ KeyId: cmd.input.KeyId, Plaintext: Buffer.alloc(32, 4), CiphertextBlob: Buffer.alloc(24, 5) }),
  });
  return new ContactStorage(runtime, 'strict');
}
describe('Contact persistence', () => {
  it('keeps the existing storage format until activation', async () => {
    const storage = new ContactStorage(new ProtectionRuntime({}), undefined);
    expect(await storage.write(ctx, ref, row)).toEqual(row);
    await expect(storage.read(ctx, ref, { phone: 'whenc:1:{}' })).rejects.toThrow();
  });
  it('requires a configured key in strict mode', () => {
    expect(() => new ContactStorage(new ProtectionRuntime({}), 'strict')).toThrow();
    expect(() => new ContactStorage(new ProtectionRuntime({}), 'invalid')).toThrow();
  });
  it('preserves public fields and rebinds shipping snapshots', async () => {
    const api = strict();
    const stored = await api.write(ctx, ref, row);
    expect(stored.name).toBe(row.name);
    expect(stored.shippingAddress).not.toBe(row.shippingAddress);
    const snapshot = await api.snapshot(ctx, organizationId, stored, orderId);
    expect(snapshot.shippingAddressSnapshot).not.toBe(stored.shippingAddress);
    const order = { organizationId, id: orderId, model: 'SalesOrder' } as const;
    expect(await api.read(ctx, order, snapshot)).toEqual({ shippingAddressSnapshot: row.shippingAddress });
    await expect(api.read(ctx, order, { shippingAddressSnapshot: stored.shippingAddress })).rejects.toThrow();
  });
  it('keeps supplier updates partial and masks worker views', async () => {
    const api = strict();
    const supplier = { ...ref, model: 'Supplier' } as const;
    const stored = await api.write(ctx, supplier, { address: 'Example', email: null });
    expect(await api.read(worker, supplier, stored)).toEqual({ address: '***', email: null });
    expect(await api.read(ctx, supplier, stored)).toEqual({ address: 'Example', email: null });
    await expect(api.write(worker, supplier, stored)).rejects.toThrow();
  });
  it('rejects plaintext, cross-tenant access and unauthorized snapshots', async () => {
    const api = strict();
    await expect(api.read(ctx, ref, row)).rejects.toThrow();
    await expect(api.write(ctx, { ...ref, organizationId: orderId }, row)).rejects.toThrow();
    await expect(api.snapshot(worker, organizationId, row, orderId)).rejects.toThrow();
  });
});

it('passes encrypted customer fields to Prisma and returns the decoded projection', async () => {
  let persisted: Record<string, unknown> = {};
  const prisma = {
    customer: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        persisted = { ...data };
        return persisted;
      },
    },
  };
  const service = new CustomersService(prisma as unknown as ConstructorParameters<typeof CustomersService>[0], strict());
  const dto = { name: 'Sample', code: 'DEMO', email: 'demo@example.invalid', shippingAddress: 'Test Street' };
  const result = await service.create(organizationId, dto as Parameters<CustomersService['create']>[1], ctx);
  expect(String(persisted['email']).startsWith('whenc:1:')).toBe(true);
  expect(String(persisted['shippingAddress']).startsWith('whenc:1:')).toBe(true);
  expect(result.email).toBe(dto.email);
  expect(result.shippingAddress).toBe(dto.shippingAddress);
});
