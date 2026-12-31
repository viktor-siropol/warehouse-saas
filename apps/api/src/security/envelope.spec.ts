import { randomBytes } from 'node:crypto';
import { GenerateDataKeyCommand } from '@aws-sdk/client-kms';
import { describe, expect, it } from 'vitest';
import { createFieldCipher, type KmsTransport } from './envelope.js';

const org = '11111111-1111-4111-8111-111111111111';
const record = '22222222-2222-4222-8222-222222222222';
const arn = 'arn:aws:kms:eu-central-1:111111111111:key/' + org;
const id = { organizationId: org, recordId: record, field: 'Demo.note' };
function setup() {
  const keys = new Map<string, Buffer>();
  const buffers: Uint8Array[] = [];
  const send: KmsTransport = async (command, signal) => {
    expect(signal.aborted).toBe(false);
    expect(command.input.KeyId).toBe(arn);
    expect(command.input.EncryptionContext).toEqual({
      application: 'warehouse-saas', environment: 'production', purpose: 'field-v1', organizationId: org,
    });
    if (command instanceof GenerateDataKeyCommand) {
      expect(command.input.KeySpec).toBe('AES_256');
      const blob = randomBytes(48);
      const key = randomBytes(32);
      keys.set(blob.toString('base64'), Buffer.from(key));
      buffers.push(key);
      return { KeyId: arn, Plaintext: key, CiphertextBlob: blob };
    }
    const key = keys.get(Buffer.from(command.input.CiphertextBlob ?? []).toString('base64'));
    if (!key) throw new Error('Rejected');
    const copy = Buffer.from(key);
    buffers.push(copy);
    return { KeyId: arn, Plaintext: copy };
  };
  return { cipher: createFieldCipher(arn, send), buffers };
}

describe('Field envelope', () => {
  it('round trips UTF-8 and clears returned data keys', async () => {
    const { cipher, buffers } = setup();
    const text = 'Zażółć 📦';
    const item = await cipher.encrypt(id, text);
    expect(JSON.stringify(item)).not.toContain(text);
    expect(await cipher.decrypt(id, JSON.parse(JSON.stringify(item)))).toBe(text);
    expect(buffers).toHaveLength(2);
    expect(buffers.every(b => b.every(x => x === 0))).toBe(true);
  });
  it('supports empty and maximum size fields', async () => {
    const { cipher } = setup();
    for (const s of ['', 'a'.repeat(65536)]) expect(await cipher.decrypt(id, await cipher.encrypt(id, s))).toBe(s);
  });
  it('requests fresh data keys and nonces', async () => {
    const { cipher } = setup();
    const a = await cipher.encrypt(id, 'same');
    const b = await cipher.encrypt(id, 'same');
    expect(a.wrapped).not.toBe(b.wrapped);
    expect(a.iv).not.toBe(b.iv);
    await expect(cipher.decrypt(id, { ...a, wrapped: b.wrapped })).rejects.toThrow('Field decryption failed');
  });
  it('binds tenant, record and field even if the transport returns the same key', async () => {
    const cipher = createFieldCipher(arn, async () => ({
      KeyId: arn, Plaintext: Buffer.alloc(32, 1), CiphertextBlob: Buffer.alloc(8, 2),
    }));
    const item = await cipher.encrypt(id, 'a');
    for (const change of [{ organizationId: record }, { recordId: org }, { field: 'Demo.other' }]) {
      await expect(cipher.decrypt({ ...id, ...change }, item)).rejects.toThrow('Field decryption failed');
    }
  });
  it('rejects altered authenticated components', async () => {
    const { cipher, buffers } = setup();
    const item = await cipher.encrypt(id, 'a');
    for (const name of ['data', 'iv', 'tag', 'wrapped'] as const) {
      const s = item[name];
      const changed = (s.startsWith('A') ? 'B' : 'A') + s.slice(1);
      await expect(cipher.decrypt(id, { ...item, [name]: changed })).rejects.toThrow('Field decryption failed');
    }
    expect(buffers.every(b => b.every(x => x === 0))).toBe(true);
  });
  it('rejects unknown metadata before KMS', async () => {
    const { cipher, buffers } = setup();
    const item = await cipher.encrypt(id, 'a');
    for (const change of [{ v: 2 }, { alg: 'other' }, { keyArn: arn + 'x' }, { extra: true },
      { tag: '' }, { iv: 'bad' }, { wrapped: '*' }, { data: item.data + ' ' }]) {
      await expect(cipher.decrypt(id, { ...item, ...change })).rejects.toThrow('Field decryption failed');
    }
    expect(buffers).toHaveLength(1);
  });
  it('rejects invalid key references and oversized inputs', async () => {
    expect(() => createFieldCipher('alias/demo')).toThrow();
    const { cipher, buffers } = setup();
    await expect(cipher.encrypt(id, 'a'.repeat(65537))).rejects.toThrow();
    await expect(cipher.encrypt({ ...id, organizationId: '*' }, 'a')).rejects.toThrow();
    expect(buffers).toHaveLength(0);
  });
  it('clears malformed replies and rejects unexpected key IDs', async () => {
    for (const [KeyId, size] of [[arn, 31], [arn + 'x', 32]] as const) {
      const key = Buffer.alloc(size, 3);
      const cipher = createFieldCipher(arn, async () => ({ KeyId, Plaintext: key, CiphertextBlob: randomBytes(32) }));
      await expect(cipher.encrypt(id, 'a')).rejects.toThrow('Field encryption failed');
      expect(key.every(x => x === 0)).toBe(true);
    }
  });
  it('fails closed without leaking provider diagnostics', async () => {
    const cipher = createFieldCipher(arn, async () => { throw new Error('private diagnostic'); });
    await expect(cipher.encrypt(id, 'a')).rejects.toEqual(new Error('Field encryption failed'));
    const { cipher: local, buffers } = setup();
    local.close();
    await expect(local.encrypt(id, 'a')).rejects.toThrow();
    expect(buffers).toHaveLength(0);
  });
});
