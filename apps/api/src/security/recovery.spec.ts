import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { GenerateDataKeyCommand } from '@aws-sdk/client-kms';
import { describe, expect, it } from 'vitest';
import type { KmsTransport } from './envelope.js';
import { createFieldKeyring } from './key-rotation.js';
import { sensitiveFields } from './sensitive-fields.js';
import { createRuntimeSecret } from './runtime-secret.js';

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
const email = 'restore@example.invalid';
const expected = { email };
function fixture() {
  const keys = new Map<string, Buffer>();
  const unavailable = new Set<string>();
  const send: KmsTransport = async command => {
    const { KeyId, EncryptionContext } = command.input;
    if (!KeyId || unavailable.has(KeyId)) throw new Error('test provider unavailable');
    const scope = JSON.stringify([KeyId, EncryptionContext]);
    if (command instanceof GenerateDataKeyCommand) {
      const wrapped = randomBytes(48);
      const key = randomBytes(32);
      keys.set(scope + wrapped.toString('hex'), key);
      return { KeyId, CiphertextBlob: wrapped, Plaintext: Buffer.from(key) };
    }
    const key = keys.get(scope + Buffer.from(command.input.CiphertextBlob ?? []).toString('hex'));
    if (!key) throw new Error('unrecoverable test key');
    return { KeyId, Plaintext: Buffer.from(key) };
  };
  const start = (current = active, history: string[] = [old]) =>
    createFieldKeyring({ account, active: current, previous: history }, send);
  async function seed(current = old) {
    const writer = start(current, []);
    try {
      const row = await sensitiveFields(writer).seal(ctx, customer, expected);
      return row['email']!;
    } finally {
      writer.close();
    }
  }
  return { start, seed, unavailable };
}

describe('Recovery rehearsal', () => {
  it('restores a mixed-key backup after restarting all readers', async () => {
    const f = fixture();
    const snapshot = JSON.stringify([await f.seed(), await f.seed(active)]);
    const api = sensitiveFields(f.start());
    for (const raw of JSON.parse(snapshot) as string[]) {
      expect(await api.open(ctx, customer, { email: raw })).toEqual(expected);
    }
  });
  it('fails closed until access to the historical key returns', async () => {
    const f = fixture();
    const row = { email: await f.seed() };
    f.unavailable.add(old);
    const api = sensitiveFields(f.start());
    await expect(api.open(ctx, customer, row)).rejects.toEqual(new Error('Protected field operation failed'));
    f.unavailable.delete(old);
    expect(await api.open(ctx, customer, row)).toEqual(expected);
  });
  it('cannot recover from database contents alone', async () => {
    const snapshot = await fixture().seed();
    const empty = sensitiveFields(fixture().start());
    await expect(empty.open(ctx, customer, { email: snapshot })).rejects.toThrow();
  });
  it('supports rollback to an older writer while retaining both readers', async () => {
    const f = fixture();
    const previous = await f.seed(active);
    const rollback = sensitiveFields(f.start(old, [active]));
    const recovered = await rollback.open(ctx, customer, { email: previous });
    const row = await rollback.seal(ctx, customer, recovered);
    expect(await sensitiveFields(f.start(old, [])).open(ctx, customer, row)).toEqual(expected);
  });
  it('reconciles an ambiguous commit by reloading before retry', async () => {
    const f = fixture();
    const ring = f.start();
    let value = await f.seed();
    let updates = 0;
    await expect(ring.rotateStored(identity, value, async (_ref, _before, after) => {
      value = after;
      updates++;
      throw new Error('ack lost');
    })).rejects.toThrow();
    ring.close();
    const restarted = f.start();
    expect(await restarted.rotateStored(identity, value, async () => { updates++; return true; })).toBe('current');
    expect(updates).toBe(1);
    expect(await sensitiveFields(restarted).open(ctx, customer, { email: value })).toEqual(expected);
  });
  it('restores the original snapshot after an interrupted rotation', async () => {
    const f = fixture();
    const original = await f.seed();
    let after = '';
    await f.start().rotateStored(identity, original, async (_ref, _before, next) => { after = next; return true; });
    f.unavailable.add(active);
    const api = sensitiveFields(f.start());
    await expect(api.open(ctx, customer, { email: after })).rejects.toThrow();
    expect(await api.open(ctx, customer, { email: original })).toEqual(expected);
  });
  it('preserves role restrictions and tenant isolation on recovery', async () => {
    const f = fixture();
    const row = { email: await f.seed() };
    const api = sensitiveFields(f.start());
    const worker = { ...ctx, membership: { ...ctx.membership, role: 'WORKER' } } as const;
    expect(await api.open(worker, customer, row)).toEqual({ email: '***' });
    await expect(api.open(ctx, { ...customer, organizationId: id }, row)).rejects.toThrow();
    await expect(api.open(ctx, { ...customer, id: org }, row)).rejects.toThrow();
  });
  it('refuses expired cached credentials and recovers with a fresh current version', async () => {
    let now = 0;
    let version = 'one';
    const reader = createRuntimeSecret({
      purpose: 'database', region: 'eu-central-1', account, ttlMs: 1000,
      arn: 'arn:aws:secretsmanager:eu-central-1:' + account + ':secret:fixture-Ab1234',
    }, async (arn, stage) => {
      if (!version) throw new Error('fixture outage');
      return { arn, stages: [stage], versionId: version, value: 'sample-' + version };
    }, () => now);
    expect(await reader.get()).toBe('sample-one');
    now = 1000;
    version = '';
    await expect(reader.get()).rejects.toEqual(new Error('Runtime secret unavailable'));
    version = 'two';
    expect(await reader.get()).toBe('sample-two');
  });
});

if (process.env['WH_TEST_LOCAL_FIELD_STORAGE'] === '1') {
  it('exports and restores encrypted data in separate local PostgreSQL sessions', async () => {
    const f = fixture();
    const raw = await f.seed();
    const run = (sql: string) => execFileSync('docker', ['exec', '-i', 'warehouse-step14-e2e', 'psql',
      '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', 'warehouse_e2e', '-d', 'warehouse_e2e'],
      { input: sql, encoding: 'utf8', timeout: 15000 }).trim().replace(/\r/g, '');
    const begin = 'BEGIN; CREATE TEMP TABLE wh_restore (payload text NOT NULL) ON COMMIT DROP;\n';
    const encoded = Buffer.from(raw).toString('hex');
    const backup = run(begin + "INSERT INTO wh_restore VALUES (convert_from(decode('" + encoded +
      "', 'hex'), 'UTF8'));\nCOPY (SELECT encode(convert_to(payload,'UTF8'),'hex') FROM wh_restore) TO STDOUT;\nROLLBACK;\n");
    if (backup !== encoded || !/^[0-9a-f]+$/.test(backup)) throw new Error('Invalid test backup');
    const restored = run(begin + 'COPY wh_restore FROM STDIN;\n' + backup + '\n\\.\n' +
      "SELECT convert_from(decode(payload,'hex'),'UTF8') FROM wh_restore;\nROLLBACK;\n");
    expect(restored === raw).toBe(true);
    expect(await sensitiveFields(f.start()).open(ctx, customer, { email: restored })).toEqual(expected);
  }, 35000);
}
