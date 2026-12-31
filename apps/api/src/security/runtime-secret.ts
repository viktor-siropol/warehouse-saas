// One reader per trusted server-side binding. Requests cannot choose a secret.
export type SecretPurpose = 'database' | 'jwt' | 'webhook-v1';
export type SecretBinding = Readonly<{
  purpose: SecretPurpose;
  arn: string;
  region: string;
  account: string;
  ttlMs: number;
}>;
export type CurrentSecret = Readonly<{
  arn: string;
  versionId: string;
  stages: readonly string[];
  value: string;
}>;
export type ReadCurrent = (arn: string, stage: 'AWSCURRENT') => Promise<CurrentSecret>;

export function createRuntimeSecret(
  binding: SecretBinding,
  read: ReadCurrent,
  clock: () => number = Date.now,
) {
  const { purpose, arn, region, account, ttlMs } = binding;
  const prefix = 'arn:aws:secretsmanager:' + region + ':' + account + ':secret:';
  if (!['database', 'jwt', 'webhook-v1'].includes(purpose) ||
      !/^[a-z]{2}-[a-z]+-[0-9]+$/.test(region) || !/^\d{12}$/.test(account) ||
      typeof arn !== 'string' || !arn.startsWith(prefix) ||
      !/^[A-Za-z0-9/_+=.@-]{1,512}-[A-Za-z0-9]{6}$/.test(arn.slice(prefix.length)) ||
      !Number.isSafeInteger(ttlMs) || ttlMs < 0 || ttlMs > 300_000) {
    throw new Error('Invalid runtime secret binding');
  }

  type Entry = { value: string; loaded: number };
  let cached: Entry | undefined;
  let pending: Promise<string> | undefined;
  let generation = 0;
  function invalidate(): void {
    generation++;
    cached = undefined;
    pending = undefined;
  }

  async function load(epoch: number): Promise<string> {
    try {
      const row = await read(arn, 'AWSCURRENT');
      if (epoch !== generation || row.arn !== arn || typeof row.versionId !== 'string' ||
          !row.versionId.trim() || !Array.isArray(row.stages) || !row.stages.includes('AWSCURRENT') ||
          typeof row.value !== 'string' || !row.value.trim() || Buffer.byteLength(row.value) > 65536 ||
          (purpose === 'webhook-v1' && !/^[a-f0-9]{64}$/i.test(row.value))) {
        throw new Error('Invalid response');
      }
      const loaded = clock();
      if (ttlMs > 0 && Number.isFinite(loaded)) cached = { value: row.value, loaded };
      return row.value;
    } catch {
      throw new Error('Runtime secret unavailable');
    }
  }

  function get(): Promise<string> {
    const now = clock();
    if (cached && now >= cached.loaded && now - cached.loaded < ttlMs) return Promise.resolve(cached.value);
    cached = undefined;
    if (pending) return pending;
    const epoch = generation;
    pending = load(epoch).finally(() => {
      if (epoch === generation) pending = undefined;
    });
    return pending;
  }
  return Object.freeze({ get, invalidate });
}
