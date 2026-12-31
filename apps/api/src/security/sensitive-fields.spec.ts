import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { GenerateDataKeyCommand } from '@aws-sdk/client-kms';
import { describe, expect, it } from 'vitest';
import { createFieldCipher } from './envelope.js';
import { sensitiveFields } from './sensitive-fields.js';

const org = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const arn = 'arn:aws:kms:eu-central-1:111111111111:key/' + org;
const customer = { model: 'Customer', organizationId: org, id } as const;
const supplier = { ...customer, model: 'Supplier' } as const;
const order = { ...customer, model: 'SalesOrder' } as const;
const owner = { userId: 'u', organizationId: org,
  membership: { id: 'm', userId: 'u', organizationId: org, role: 'OWNER' } } as const;
const worker = { ...owner, membership: { ...owner.membership, role: 'WORKER' } } as const;
const sample = { contactName: 'Próba', phone: '+48000000000', email: 'demo@example.invalid' };
function setup() {
  let calls = 0;
  const keys = new Map<string, Buffer>();
  const cipher = createFieldCipher(arn, async command => {
    calls++;
    if (command instanceof GenerateDataKeyCommand) {
      const wrapped = randomBytes(48);
      const key = randomBytes(32);
      keys.set(wrapped.toString('base64'), Buffer.from(key));
      return { KeyId: arn, Plaintext: key, CiphertextBlob: wrapped };
    }
    const key = keys.get(Buffer.from(command.input.CiphertextBlob ?? []).toString('base64'));
    if (!key) throw new Error('No matching key');
    return { KeyId: arn, Plaintext: Buffer.from(key) };
  });
  return { ...sensitiveFields(cipher), calls: () => calls };
}

describe('Protected contact storage', () => {
  it('round trips the four customer fields', async () => {
    const api = setup();
    const patch = { ...sample, shippingAddress: 'Test 1' };
    const stored = await api.seal(owner, customer, patch);
    for (const value of Object.values(patch)) expect(JSON.stringify(stored)).not.toContain(value);
    expect(await api.open(owner, customer, stored)).toEqual(patch);
  });
  it('round trips supplier contacts and order snapshots', async () => {
    const api = setup();
    const patch = { ...sample, address: 'Test 2' };
    expect(await api.open(owner, supplier, await api.seal(owner, supplier, patch))).toEqual(patch);
    const snapshot = { shippingAddressSnapshot: 'Test 3' };
    expect(await api.open(owner, order, await api.seal(owner, order, snapshot))).toEqual(snapshot);
  });
  it('preserves partial updates, empty strings and null', async () => {
    const api = setup();
    const patch = { email: null, contactName: '' };
    expect(await api.open(owner, customer, await api.seal(owner, customer, patch))).toEqual(patch);
    expect(api.calls()).toBe(2);
  });
  it('denies unrelated membership and tenant before KMS', async () => {
    const api = setup();
    await expect(api.seal(owner, { ...customer, organizationId: id }, sample)).rejects.toThrow();
    await expect(api.open({ ...owner, userId: 'other' }, customer, {})).rejects.toThrow();
    expect(api.calls()).toBe(0);
  });
  it('masks worker reads and denies writes without key access', async () => {
    const api = setup();
    const a = await api.seal(owner, customer, { phone: sample.phone });
    const b = await api.seal(owner, order, { shippingAddressSnapshot: 'Demo' });
    expect(await api.open(worker, customer, a)).toEqual({ phone: '***' });
    expect(await api.open(worker, order, b)).toEqual({ shippingAddressSnapshot: null });
    await expect(api.seal(worker, customer, sample)).rejects.toThrow();
    expect(api.calls()).toBe(2);
  });
  it('rejects unknown fields before encrypting any field', async () => {
    const api = setup();
    for (const name of ['address', 'secretHash', 'signingSecretRef', 'organizationId', 'constructor']) {
      await expect(api.seal(owner, customer, { ...sample, [name]: 'x' })).rejects.toThrow();
    }
    expect(api.calls()).toBe(0);
  });
  it('rejects masks and double encryption', async () => {
    const api = setup();
    for (const value of ['***', ' ***45 ', 'whenc:1:{}']) {
      await expect(api.seal(owner, supplier, { phone: value })).rejects.toThrow();
    }
    expect(api.calls()).toBe(0);
  });
  it('rejects plaintext, malformed and unsupported formats', async () => {
    const api = setup();
    for (const email of ['demo', 'whenc:1:{', 'whenc:1:{}', 'whenc:2:{}']) {
      await expect(api.open(owner, customer, { email })).rejects.toThrow();
    }
    expect(api.calls()).toBe(0);
  });
  it('rejects copying between fields, models and records', async () => {
    const api = setup();
    const stored = await api.seal(owner, customer, { email: sample.email });
    await expect(api.open(owner, customer, { phone: stored['email']! })).rejects.toThrow();
    await expect(api.open(owner, supplier, stored)).rejects.toThrow();
    await expect(api.open(owner, { ...customer, id: org }, stored)).rejects.toThrow();
  });
  it('fails the whole patch on a provider failure', async () => {
    const api = setup();
    const stored = await api.seal(owner, customer, sample);
    const foreign = await setup().seal(owner, customer, sample);
    await expect(api.open(owner, customer, { ...stored, phone: foreign['phone']! }))
      .rejects.toEqual(new Error('Protected field operation failed'));
  });
});

if (process.env['WH_TEST_LOCAL_FIELD_STORAGE'] === '1') {
  it('round trips a protected address in a temporary local PostgreSQL table', async () => {
    const api = setup();
    const patch = { shippingAddress: 'Próba 1' };
    const stored = await api.seal(owner, customer, patch);
    const hex = Buffer.from(stored['shippingAddress']!).toString('hex');
    const sql = [
      'BEGIN;',
      'CREATE TEMP TABLE wh_field_probe (payload text NOT NULL) ON COMMIT DROP;',
      "INSERT INTO wh_field_probe VALUES (convert_from(decode('" + hex + "', 'hex'), 'UTF8'));",
      "SELECT encode(convert_to(payload,'UTF8'),'hex') FROM wh_field_probe;",
      'ROLLBACK;',
    ].join('\n');
    const output = execFileSync('docker', ['exec', '-i', 'warehouse-step14-e2e', 'psql',
      '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', 'warehouse_e2e', '-d', 'warehouse_e2e'],
      { input: sql, encoding: 'utf8', timeout: 15000 }).trim();
    expect(output === hex).toBe(true);
    const shippingAddress = Buffer.from(output, 'hex').toString('utf8');
    expect(await api.open(owner, customer, { shippingAddress })).toEqual(patch);
  }, 20000);
}
