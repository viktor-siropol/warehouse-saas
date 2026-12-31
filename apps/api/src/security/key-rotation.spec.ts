import { randomBytes } from 'node:crypto';
import { GenerateDataKeyCommand } from '@aws-sdk/client-kms';
import { describe, expect, it } from 'vitest';
import type { KmsTransport } from './envelope.js';
import { createFieldKeyring, type ReplaceField } from './key-rotation.js';
import { sensitiveFields } from './sensitive-fields.js';

const account = '111111111111';
const org = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const base = 'arn:aws:kms:eu-central-1:' + account + ':key/';
const old = base + org;
const active = base + id;
const identity = { organizationId: org, recordId: id, field: 'Customer.email' };
const customer = { organizationId: org, id, model: 'Customer' } as const;
const ctx = { organizationId: org, userId: 'u', membership: {
  id: 'm', organizationId: org, userId: 'u', role: 'OWNER',
} } as const;
const config = { account, active, previous: [old] };
const text = 'sample@example.invalid';

function setup() {
  const vault = new Map<string, Buffer>();
  const writes: string[] = [];
  let calls = 0;
  let offline = false;
  const send: KmsTransport = async cmd => {
    calls++;
    const KeyId = cmd.input.KeyId;
    if (!KeyId || (offline && KeyId === active)) throw new Error('internal detail');
    if (cmd instanceof GenerateDataKeyCommand) {
      writes.push(KeyId);
      const blob = randomBytes(32);
      const key = randomBytes(32);
      vault.set(KeyId + blob.toString('hex'), key);
      return { KeyId, Plaintext: Buffer.from(key), CiphertextBlob: blob };
    }
    const key = vault.get(KeyId + Buffer.from(cmd.input.CiphertextBlob ?? []).toString('hex'));
    if (!key) throw new Error('Missing fixture');
    return { KeyId, Plaintext: Buffer.from(key) };
  };
  const legacy = createFieldKeyring({ account, active: old, previous: [] }, send);
  const ring = createFieldKeyring(config, send);
  async function seed() {
    const row = await sensitiveFields(legacy).seal(ctx, customer, { email: text });
    return row['email']!;
  }
  return { legacy, ring, seed, send, writes, calls: () => calls, outage: () => { offline = true; } };
}

describe('Field key rotation', () => {
  it('reads historical fields but writes only with the active key', async () => {
    const f = setup();
    const api = sensitiveFields(f.ring);
    const row = await api.open(ctx, customer, { email: await f.seed() });
    expect(row).toEqual({ email: text });
    await api.seal(ctx, customer, row);
    expect(f.writes).toEqual([old, active]);
  });
  it('rejects duplicate, foreign and malformed key references', () => {
    for (const arn of [active, old.replace(account, '333333333333'), old.replace('eu-central-1', 'us-east-1'), '*', 'alias/demo']) {
      expect(() => createFieldKeyring({ ...config, previous: [arn] })).toThrow();
    }
  });
  it('does not contact KMS for unknown keys or versions', async () => {
    const f = setup();
    for (const input of [{ keyArn: 'unknown' }, { keyArn: active, v: 2 }]) {
      await expect(f.ring.decrypt(identity, input)).rejects.toThrow();
    }
    expect(f.calls()).toBe(0);
  });
  it('rotates a field and reads it after removing the previous key', async () => {
    const f = setup();
    const before = await f.seed();
    let after = '';
    const status = await f.ring.rotateStored(identity, before, async (ref, expected, next) => {
      expect(ref).toEqual(identity);
      expect(expected).toBe(before);
      after = next;
      return true;
    });
    expect(status).toBe('rotated');
    expect(after).not.toContain(text);
    const reader = sensitiveFields(createFieldKeyring({ account, active, previous: [] }, f.send));
    expect(await reader.open(ctx, customer, { email: after })).toEqual({ email: text });
    await expect(reader.open(ctx, customer, { email: before })).rejects.toThrow();
  });
  it('authenticates current values without rewriting them', async () => {
    const f = setup();
    const row = await sensitiveFields(f.ring).seal(ctx, customer, { email: text });
    const skip = async () => { throw new Error('Unexpected write'); };
    expect(await f.ring.rotateStored(identity, row['email']!, skip)).toBe('current');
    await expect(f.ring.rotateStored({ ...identity, field: 'Customer.phone' }, row['email']!, skip)).rejects.toThrow();
    expect(f.writes).toEqual([active]);
  });
  it('permits one conditional replacement under concurrency', async () => {
    const f = setup();
    const before = await f.seed();
    let current = before;
    const update: ReplaceField = async (_ref, expected, next) => {
      if (current !== expected) return false;
      current = next;
      return true;
    };
    const results = await Promise.all([f.ring.rotateStored(identity, before, update),
      f.ring.rotateStored(identity, before, update)]);
    expect(results.sort()).toEqual(['conflict', 'rotated']);
  });
  it('does not replace a field during a KMS outage', async () => {
    const f = setup();
    const before = await f.seed();
    f.outage();
    let writes = 0;
    await expect(f.ring.rotateStored(identity, before, async () => { writes++; return true; }))
      .rejects.toEqual(new Error('Field rotation failed'));
    expect(writes).toBe(0);
    expect(f.writes).toEqual([old]);
  });
  it('rejects invalid formats and wrong record identity before storage writes', async () => {
    const f = setup();
    let writes = 0;
    for (const raw of ['plain', 'whenc:2:{}', 'whenc:1:{', await f.seed()]) {
      await expect(f.ring.rotateStored({ ...identity, recordId: org }, raw,
        async () => { writes++; return true; })).rejects.toThrow();
    }
    expect(writes).toBe(0);
  });
  it('hides storage diagnostics', async () => {
    const f = setup();
    await expect(f.ring.rotateStored(identity, await f.seed(), async () => { throw new Error('private'); }))
      .rejects.toEqual(new Error('Field rotation failed'));
  });
  it('closes all key clients', async () => {
    const f = setup();
    const row = await f.legacy.encrypt(identity, text);
    f.ring.close();
    f.ring.close();
    await expect(f.ring.decrypt(identity, row)).rejects.toThrow();
    await expect(f.ring.encrypt(identity, text)).rejects.toThrow();
    expect(f.calls()).toBe(1);
  });
});
