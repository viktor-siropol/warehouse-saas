import { execFileSync } from 'node:child_process';
import { describe, it, expect } from 'vitest';
import { resolveApiSecrets } from './api-secrets.js';
import { migrateContactRow, prismaMigrationWriter } from './contact-migration.js';
import { ProtectionRuntime } from './protection-runtime.js';

const organizationId = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const ref = { organizationId, id, model: 'Customer' } as const;
const ctx = { organizationId, userId: 'u', membership: { id: 'm', organizationId, userId: 'u', role: 'OWNER' } } as const;
const row = { phone: null, contactName: 'Demo', email: 'demo@example.invalid', shippingAddress: 'Street 1' };
const jwt = 'x'.repeat(48);
const env = { WH_API_SECRET_MODE: 'verify', WH_AUTH_SECRET_ARN: 'fixture', WH_DATABASE_SECRET_ARN: 'fixture-db',
  DATABASE_URL: 'postgresql://demo:sample@localhost:55432/demo?sslmode=require', JWT_ACCESS_SECRET: jwt };
function provider(password = 'sample') {
  return { secret: async (name: string) => name === 'database' ? password : jwt, onModuleDestroy() {} };
}
function fields() {
  return new ProtectionRuntime({ WH_PROTECTION_ACCOUNT: '111111111111',
    WH_FIELD_KEY_ARN: 'arn:aws:kms:eu-central-1:111111111111:key/' + id }, {
    kms: async cmd => ({ KeyId: cmd.input.KeyId, Plaintext: Buffer.alloc(32, 1), CiphertextBlob: Buffer.alloc(24, 2) }),
  }).fields();
}

describe('API secret startup and contact migration', () => {
  it('does not request secrets without an explicit mode', async () => {
    let calls = 0;
    await resolveApiSecrets({}, () => { calls++; return provider(); });
    expect(calls).toBe(0);
  });
  it('verifies both bindings without changing the environment', async () => {
    const copy = { ...env };
    await resolveApiSecrets(copy, provider);
    expect(copy).toEqual(env);
    await expect(resolveApiSecrets(copy, () => provider('different'))).rejects.toThrow();
    await expect(resolveApiSecrets({ ...copy, JWT_ACCESS_SECRET: 'wrong' }, provider)).rejects.toThrow();
  });
  it('preserves database options and handles reserved characters', async () => {
    const copy = { ...env, WH_API_SECRET_MODE: 'runtime', JWT_ACCESS_SECRET: '' };
    const value = 'a@b:%?#/ +';
    await resolveApiSecrets(copy, () => provider(value));
    const url = new URL(copy.DATABASE_URL);
    expect(decodeURIComponent(url.password)).toBe(value);
    expect(url.searchParams.get('sslmode')).toBe('require');
    expect(copy.JWT_ACCESS_SECRET).toBe(jwt);
  });
  it('does not partially update on failure', async () => {
    const copy = { ...env, WH_API_SECRET_MODE: 'runtime' };
    await expect(resolveApiSecrets(copy, () => ({ ...provider(), secret: async () => { throw new Error('private'); } })))
      .rejects.toEqual(new Error('API secret initialization failed'));
    expect(copy).toEqual({ ...env, WH_API_SECRET_MODE: 'runtime' });
  });
  it('previews without mutating the source row', async () => {
    expect(await migrateContactRow(fields(), ctx, ref, row)).toBe('preview');
    expect(row.contactName).toBe('Demo');
  });
  it('verifies migrated fields, preserves nulls and skips a second write', async () => {
    const api = fields();
    let stored: Readonly<Record<string, string | null>> = {};
    expect(await migrateContactRow(api, ctx, ref, row, async (_ref, before, after) => {
      expect(before).toEqual(row);
      stored = after;
      return true;
    })).toBe('updated');
    expect(stored['phone']).toBe(null);
    expect(await api.open(ctx, ref, stored)).toEqual(row);
    expect(await migrateContactRow(api, ctx, ref, stored, async () => { throw new Error('Invalid operation'); })).toBe('verified');
  });
  it('detects conditional write conflicts', async () => {
    expect(await migrateContactRow(fields(), ctx, ref, row, async () => false)).toBe('conflict');
  });
  it('rejects invalid ciphertext, incomplete records and unauthorized operations', async () => {
    const api = fields();
    await expect(migrateContactRow(api, ctx, ref, { ...row, phone: 'whenc:1:{}' })).rejects.toThrow();
    await expect(migrateContactRow(api, ctx, ref, { phone: null })).rejects.toThrow();
    await expect(migrateContactRow(api, ctx, { ...ref, organizationId: id }, row)).rejects.toThrow();
    await expect(migrateContactRow(api, { ...ctx, membership: { ...ctx.membership, role: 'MANAGER' } }, ref, row)).rejects.toThrow();
  });
});

it('scopes Prisma writes to the original tenant, id and complete prior contact values', async () => {
  const calls: unknown[] = [];
  const tx = { customer: { updateMany: async (arg: { where: unknown }) => {
    calls.push(arg.where);
    return { count: 1 };
  } } };
  const writer = prismaMigrationWriter(tx as unknown as Parameters<typeof prismaMigrationWriter>[0]);
  expect(await migrateContactRow(fields(), ctx, ref, row, writer)).toBe('updated');
  expect(calls).toEqual([{ organizationId, id, ...row }]);
});

if (process.env['WH_TEST_LOCAL_FIELD_STORAGE'] === '1') {
  it('updates a temporary PostgreSQL record once and rejects the stale write', async () => {
    const api = fields();
    const status = await migrateContactRow(api, ctx, ref, row, async (_ref, before, after) => {
      const encoded = (v: unknown) => "convert_from(decode('" + Buffer.from(JSON.stringify(v)).toString('hex') + "', 'hex'),'UTF8')::jsonb";
      const change = 'WITH changed AS (UPDATE wh_contact_probe SET payload = ' + encoded(after) +
        " WHERE tenant = '" + organizationId + "' AND id = '" + id + "' AND payload = " + encoded(before) +
        ' RETURNING id) SELECT count(*) FROM changed;';
      const sql = [
        'BEGIN;',
        'CREATE TEMP TABLE wh_contact_probe (tenant uuid, id uuid, payload jsonb, PRIMARY KEY (tenant,id)) ON COMMIT DROP;',
        "INSERT INTO wh_contact_probe VALUES ('" + organizationId + "','" + id + "'," + encoded(before) + ');',
        change, change,
        "SELECT encode(convert_to(payload::text,'UTF8'),'hex') FROM wh_contact_probe;",
        'ROLLBACK;',
      ].join('\n');
      const result = execFileSync('docker', ['exec', '-i', 'warehouse-step14-e2e', 'psql',
        '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', 'warehouse_e2e', '-d', 'warehouse_e2e'],
        { input: sql, encoding: 'utf8', timeout: 15000 }).trim().split(/\r?\n/);
      if (result.length !== 3 || result[0] !== '1' || result[1] !== '0' || !result[2]) return false;
      const persisted = JSON.parse(Buffer.from(result[2], 'hex').toString('utf8'));
      expect(await api.open(ctx, ref, persisted)).toEqual(row);
      return true;
    });
    expect(status).toBe('updated');
  }, 20000);
}
