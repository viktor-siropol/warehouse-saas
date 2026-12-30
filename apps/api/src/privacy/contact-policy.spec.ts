import { describe, it, expect } from 'vitest';
import { contactMode, customerContact, supplierContact } from './contact-policy.js';

const row = { organizationId: 'org', contactName: 'Sample Person', email: 'test@example.invalid',
  phone: '+48 000 123 456', address: 'Supplier Street', shippingAddress: 'Customer Street', internal: 'private' };
function context(role: 'OWNER' | 'ADMIN' | 'MANAGER' | 'WORKER') {
  return { userId: 'u', organizationId: 'org', membership: { id: 'm', userId: 'u', organizationId: 'org', role } };
}
const worker = context('WORKER');
const owner = context('OWNER');

describe('Contact field protection', () => {
  it('projects only permitted customer fields', () => {
    expect(customerContact(owner, row)).toEqual({ contactName: row.contactName, email: row.email,
      phone: row.phone, shippingAddress: row.shippingAddress });
  });
  it('keeps supplier and shipping addresses separate', () => {
    expect(supplierContact(context('ADMIN'), row)).toEqual({ contactName: row.contactName,
      email: row.email, phone: row.phone, address: row.address });
  });
  it('grants managers explicit contact permissions', () => {
    expect(contactMode(context('MANAGER'), 'org', 'customers:contact:read')).toBe('full');
    expect(contactMode(context('MANAGER'), 'org', 'suppliers:contact:read')).toBe('full');
  });
  it('masks customer contact data for a worker', () => {
    expect(customerContact(worker, row)).toEqual({ contactName: '***', email: '***', phone: '***56', shippingAddress: '***' });
  });
  it('masks supplier contact data for a worker', () => {
    expect(supplierContact(worker, row)).toEqual({ contactName: '***', email: '***', phone: '***56', address: '***' });
  });
  it('handles short and malformed inputs', () => {
    expect(supplierContact(worker, { ...row, phone: '12', email: 'x' })?.phone).toBe('***');
    expect(supplierContact(worker, { ...row, phone: 'ext' })?.phone).toBe('***');
  });
  it('preserves missing fields', () => {
    expect(supplierContact(worker, { ...row, contactName: null, email: null, phone: null, address: ' ' }))
      .toEqual({ contactName: null, email: null, phone: null, address: null });
  });
  it('denies a foreign record even for an owner', () => {
    expect(customerContact(owner, { ...row, organizationId: 'other' })).toBe(null);
  });
  it('denies an unrelated request organization', () => {
    expect(supplierContact({ ...owner, organizationId: 'other' }, row)).toBe(null);
  });
  it('denies a different authenticated user', () => {
    expect(customerContact({ ...owner, userId: 'other' }, row)).toBe(null);
  });
  it('denies missing membership', () => {
    expect(supplierContact({ ...owner, membership: undefined }, row)).toBe(null);
  });
  it('rejects unknown roles and permissions at runtime', () => {
    expect(contactMode(context('constructor' as never), 'org', 'customers:contact:read')).toBe('deny');
    expect(contactMode(owner, 'org', 'other' as never)).toBe('deny');
  });
});
