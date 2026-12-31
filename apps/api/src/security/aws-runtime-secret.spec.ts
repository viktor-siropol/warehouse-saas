import { describe, expect, it } from 'vitest';
import { GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { createAwsRuntimeSecret, type SendSecretCommand } from './aws-runtime-secret.js';
import type { SecretBinding } from './runtime-secret.js';

const binding: SecretBinding = {
  account: '000000000000', region: 'eu-central-1', ttlMs: 30000, purpose: 'database',
  arn: 'arn:aws:secretsmanager:eu-central-1:000000000000:secret:warehouse/test-Ab12Cd',
};
const fixture = (doc: unknown) => ({
  ARN: binding.arn, VersionId: 'v'.repeat(32), VersionStages: ['AWSCURRENT'],
  SecretString: JSON.stringify(doc),
});
const sample = { password: 'offline sample', extra: 'discard' };
const rejected = async (send: SendSecretCommand) => {
  await expect(createAwsRuntimeSecret(binding, send).get()).rejects.toEqual(new Error('Runtime secret unavailable'));
};

describe('AWS runtime secret adapter', () => {
  it('uses the pinned ARN, current stage and a cancellation signal', async () => {
    let checked = false;
    const reader = createAwsRuntimeSecret(binding, async (cmd, signal) => {
      checked = cmd instanceof GetSecretValueCommand && cmd.input.SecretId === binding.arn &&
        cmd.input.VersionStage === 'AWSCURRENT' && !signal.aborted;
      return fixture(sample);
    });
    expect(await reader.get()).toBe(sample.password);
    expect(checked).toBe(true);
    reader.close();
  });
  it('selects only the database password and preserves spaces', async () => {
    const value = ' fixture with spaces ';
    const reader = createAwsRuntimeSecret(binding, async () => fixture({ password: value, username: 'name' }));
    expect(await reader.get()).toBe(value);
    expect(JSON.stringify(reader)).toBe('{}');
  });
  it('reads the dedicated JWT field', async () => {
    const value = 'a'.repeat(64);
    const reader = createAwsRuntimeSecret({ ...binding, purpose: 'jwt' }, async () =>
      fixture({ JWT_ACCESS_SECRET: value, ...sample }));
    expect(await reader.get()).toBe(value);
  });
  it('refuses short JWT values', async () => {
    const reader = createAwsRuntimeSecret({ ...binding, purpose: 'jwt' }, async () =>
      fixture({ JWT_ACCESS_SECRET: 'short' }));
    await expect(reader.get()).rejects.toThrow('Runtime secret unavailable');
  });
  it('keeps webhook v1 validation', async () => {
    const value = 'bc'.repeat(32);
    const config = { ...binding, purpose: 'webhook-v1' as const };
    expect(await createAwsRuntimeSecret(config, async () => fixture({ WEBHOOK_SIGNING_KEY_V1: value })).get()).toBe(value);
    await expect(createAwsRuntimeSecret(config, async () => fixture({ WEBHOOK_SIGNING_KEY_V1: 'bad' })).get()).rejects.toThrow();
  });
  it('rejects invalid JSON and unexpected structures', async () => {
    for (const raw of ['{', 'null', '[]', '"raw"', '{}', '{"password":1}', '{"password":" "}']) {
      await rejected(async () => ({ ...fixture(sample), SecretString: raw }));
    }
  });
  it('rejects missing, binary and oversized values', async () => {
    await rejected(async () => ({ ...fixture(sample), SecretString: undefined }));
    await rejected(async () => ({ ...fixture(sample), SecretBinary: new Uint8Array(2) }));
    await rejected(async () => fixture({ ...sample, extra: 'a'.repeat(65536) }));
  });
  it('rejects a mismatched ARN and wrong version metadata', async () => {
    for (const change of [{ ARN: binding.arn + 'z' }, { VersionId: '' }, { VersionStages: ['AWSPREVIOUS'] }]) {
      await rejected(async () => ({ ...fixture(sample), ...change }));
    }
  });
  it('never exposes provider messages', async () => {
    await rejected(async () => { throw new Error('private upstream text'); });
  });
  it('shares reads until invalidated and then fetches again', async () => {
    let calls = 0;
    const reader = createAwsRuntimeSecret(binding, async () => fixture({ password: String(++calls) }));
    await Promise.all([reader.get(), reader.get()]);
    expect(await reader.get()).toBe('1');
    reader.invalidate();
    expect(await reader.get()).toBe('2');
  });
  it('discards pending reads at shutdown', async () => {
    const reader = createAwsRuntimeSecret(binding, async () => fixture(sample));
    const pending = reader.get();
    reader.close();
    await expect(pending).rejects.toThrow('Runtime secret unavailable');
  });
  it('does not contact the provider after close', async () => {
    let calls = 0;
    const reader = createAwsRuntimeSecret(binding, async () => { calls++; return fixture(sample); });
    reader.close();
    reader.close();
    await expect(reader.get()).rejects.toThrow('Runtime secret unavailable');
    expect(calls).toBe(0);
  });
});
