import { describe, expect, it } from 'vitest';
import { createRuntimeSecret, type CurrentSecret, type SecretBinding } from './runtime-secret.js';

const binding: SecretBinding = {
  purpose: 'jwt', region: 'eu-central-1', account: '000000000000', ttlMs: 100,
  arn: 'arn:aws:secretsmanager:eu-central-1:000000000000:secret:warehouse/test-Ab12Cd',
};
function row(value = 'fixture'): CurrentSecret {
  return { arn: binding.arn, versionId: 'v1', stages: ['AWSCURRENT'], value };
}
const source = async () => row();

describe('Runtime secret reader', () => {
  it('pins the full ARN and current stage', async () => {
    const seen: string[] = [];
    const reader = createRuntimeSecret(binding, async (arn, stage) => { seen.push(arn, stage); return row(); });
    await reader.get();
    expect(seen).toEqual([binding.arn, 'AWSCURRENT']);
  });
  it('rejects a foreign account and region', () => {
    for (const change of [{ account: '111111111111' }, { region: 'us-east-1' }]) {
      expect(() => createRuntimeSecret({ ...binding, ...change }, source)).toThrow();
    }
  });
  it('rejects partial, empty and wildcard references', () => {
    for (const arn of ['', 'warehouse/test', binding.arn.slice(0, -7), binding.arn + '*']) {
      expect(() => createRuntimeSecret({ ...binding, arn }, source)).toThrow();
    }
  });
  it('bounds cache lifetime', () => {
    for (const ttlMs of [-1, 0.5, 300001, Number.NaN]) {
      expect(() => createRuntimeSecret({ ...binding, ttlMs }, source)).toThrow();
    }
  });
  it('coalesces concurrent reads', async () => {
    let calls = 0;
    const reader = createRuntimeSecret(binding, async () => { calls++; return row(); });
    await Promise.all([reader.get(), reader.get(), reader.get()]);
    expect(calls).toBe(1);
  });
  it('reads the new value at expiry', async () => {
    let now = 0;
    let calls = 0;
    const reader = createRuntimeSecret(binding, async () => row(String(++calls)), () => now);
    expect(await reader.get()).toBe('1');
    now = 99;
    expect(await reader.get()).toBe('1');
    now = 100;
    expect(await reader.get()).toBe('2');
  });
  it('allows caching to be disabled', async () => {
    let calls = 0;
    const reader = createRuntimeSecret({ ...binding, ttlMs: 0 }, async () => row(String(++calls)));
    await reader.get();
    expect(await reader.get()).toBe('2');
  });
  it('rejects a wrong ARN, missing version or wrong stage', async () => {
    for (const change of [{ arn: binding.arn + 'x' }, { versionId: '' }, { stages: ['AWSPREVIOUS'] }]) {
      const reader = createRuntimeSecret(binding, async () => ({ ...row(), ...change }));
      await expect(reader.get()).rejects.toThrow('Runtime secret unavailable');
    }
  });
  it('rejects blank and oversized responses', async () => {
    for (const value of [' ', 'x'.repeat(65537)]) {
      await expect(createRuntimeSecret(binding, async () => row(value)).get()).rejects.toThrow();
    }
  });
  it('checks webhook v1 key encoding', async () => {
    const config = { ...binding, purpose: 'webhook-v1' as const };
    await expect(createRuntimeSecret(config, source).get()).rejects.toThrow();
    const sample = 'ab'.repeat(32);
    expect(await createRuntimeSecret(config, async () => row(sample)).get()).toBe(sample);
  });
  it('fails closed without leaking provider details and recovers on retry', async () => {
    let calls = 0;
    let now = 0;
    const reader = createRuntimeSecret(binding, async () => {
      if (++calls === 2) throw new Error('private upstream text');
      return row(String(calls));
    }, () => now);
    await reader.get();
    now = 100;
    await expect(reader.get()).rejects.toEqual(new Error('Runtime secret unavailable'));
    expect(await reader.get()).toBe('3');
    expect(JSON.stringify(reader)).toBe('{}');
  });
  it('discards an in-flight value invalidated during rotation', async () => {
    let calls = 0;
    const reader = createRuntimeSecret(binding, async () => row(String(++calls)));
    const first = reader.get();
    reader.invalidate();
    const second = reader.get();
    await expect(first).rejects.toThrow();
    expect(await second).toBe('2');
    expect(await reader.get()).toBe('2');
  });
});
