import { NestFactory } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { ProtectionModule } from './protection.module.js';
import { ProtectionRuntime } from './protection-runtime.js';

const account = '111111111111';
const org = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const arn = 'arn:aws:secretsmanager:eu-central-1:' + account + ':secret:fixture-Ab1234';
const env = { WH_PROTECTION_ACCOUNT: account, WH_DATABASE_SECRET_ARN: arn };

describe('Protection runtime', () => {
  it('resolves the exported provider in Nest and closes the context', async () => {
    const app = await NestFactory.createApplicationContext(ProtectionModule, { logger: false, abortOnError: false });
    try {
      expect(app.get(ProtectionRuntime) instanceof ProtectionRuntime).toBe(true);
    } finally {
      await app.close();
    }
  });
  it('denies access without configuration', async () => {
    const runtime = new ProtectionRuntime({});
    expect(() => runtime.fields()).toThrow();
    await expect(runtime.secret('jwt')).rejects.toThrow();
  });
  it('rejects partial, foreign and unpinned bindings', () => {
    expect(() => new ProtectionRuntime({ WH_DATABASE_SECRET_ARN: arn })).toThrow();
    expect(() => new ProtectionRuntime({ ...env, WH_PROTECTION_ACCOUNT: '222222222222' })).toThrow();
    expect(() => new ProtectionRuntime({ ...env, WH_PREVIOUS_FIELD_KEY_ARNS: 'x' })).toThrow();
    expect(() => new ProtectionRuntime({ ...env, WH_FIELD_KEY_ARN: 'alias/demo' })).toThrow();
  });
  it('fetches a current secret lazily and invalidates access on shutdown', async () => {
    let calls = 0;
    const runtime = new ProtectionRuntime(env, { secrets: async command => {
      calls++;
      expect(command.input.VersionStage).toBe('AWSCURRENT');
      return { ARN: arn, VersionId: 'v1', VersionStages: ['AWSCURRENT'],
        SecretString: JSON.stringify({ password: 'offline sample' }) };
    } });
    expect(calls).toBe(0);
    expect(await runtime.secret('database')).toBe('offline sample');
    expect(await runtime.secret('database')).toBe('offline sample');
    expect(calls).toBe(1);
    await expect(runtime.secret('jwt')).rejects.toThrow();
    runtime.onModuleDestroy();
    await expect(runtime.secret('database')).rejects.toThrow();
  });
  it('uses the field adapter through the runtime and closes existing handles', async () => {
    const runtime = new ProtectionRuntime({ WH_PROTECTION_ACCOUNT: account,
      WH_FIELD_KEY_ARN: 'arn:aws:kms:eu-central-1:' + account + ':key/' + id }, {
      kms: async cmd => ({ KeyId: cmd.input.KeyId, Plaintext: Buffer.alloc(32, 1), CiphertextBlob: Buffer.alloc(16, 2) }),
    });
    const ctx = { organizationId: org, userId: 'u', membership: {
      id: 'm', organizationId: org, userId: 'u', role: 'OWNER',
    } } as const;
    const ref = { organizationId: org, id, model: 'Customer' } as const;
    const fields = runtime.fields();
    const patch = { email: 'demo@example.invalid' };
    const stored = await fields.seal(ctx, ref, patch);
    expect(await fields.open(ctx, ref, stored)).toEqual(patch);
    runtime.onModuleDestroy();
    await expect(fields.open(ctx, ref, stored)).rejects.toThrow();
  });
});
