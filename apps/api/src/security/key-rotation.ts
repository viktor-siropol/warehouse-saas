import { createFieldCipher, type FieldIdentity, type KmsTransport } from './envelope.js';

export type FieldKeys = Readonly<{
  account: string;
  active: string;
  previous: readonly string[];
}>;
export type ReplaceField = (identity: FieldIdentity, expected: string, replacement: string) => Promise<boolean>;
const prefix = 'whenc:1:';
const fail = () => new Error('Field rotation failed');

export function createFieldKeyring(config: FieldKeys, transport?: KmsTransport) {
  const { active, account, previous } = config;
  if (typeof account !== 'string' || !/^\d{12}$/.test(account) || !Array.isArray(previous)) {
    throw new Error('Invalid field key configuration');
  }
  const arns: string[] = [active, ...previous];
  const base = 'arn:aws:kms:eu-central-1:' + account + ':key/';
  if (new Set(arns).size !== arns.length || arns.some(arn =>
    typeof arn !== 'string' || !arn.startsWith(base) ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(arn.slice(base.length)))) {
    throw new Error('Invalid field key configuration');
  }
  const writer = createFieldCipher(active, transport);
  const readers = new Map([[active, writer]]);
  for (const arn of arns.slice(1)) readers.set(arn, createFieldCipher(arn, transport));
  let closed = false;

  async function decrypt(identity: FieldIdentity, input: unknown): Promise<string> {
    if (!closed && input && typeof input === 'object' && Object.hasOwn(input, 'keyArn')) {
      const arn = (input as { keyArn?: unknown }).keyArn;
      const reader = typeof arn === 'string' ? readers.get(arn) : undefined;
      if (reader) return reader.decrypt(identity, input);
    }
    throw new Error('Field decryption failed');
  }

  // Trusted maintenance job only. The caller must enforce tenant and field authorization.
  async function rotateStored(identity: FieldIdentity, stored: string, replace: ReplaceField):
    Promise<'current' | 'rotated' | 'conflict'> {
    try {
      if (closed || typeof stored !== 'string' || stored.length > 100000 || !stored.startsWith(prefix)) throw fail();
      const raw = stored.slice(prefix.length);
      const input: unknown = JSON.parse(raw);
      if (!input || typeof input !== 'object' || JSON.stringify(input) !== raw) throw fail();
      const target = Object.freeze({ organizationId: identity.organizationId, recordId: identity.recordId,
        field: identity.field });
      const value = await decrypt(target, input);
      if (closed) throw fail();
      if ((input as { keyArn?: unknown }).keyArn === active) return 'current';
      const next = await writer.encrypt(target, value);
      const verified = await writer.decrypt(target, next);
      if (closed || verified !== value) throw fail();
      const updated = await replace(target, stored, prefix + JSON.stringify(next));
      if (typeof updated !== 'boolean') throw fail();
      return updated ? 'rotated' : 'conflict';
    } catch {
      throw fail();
    }
  }

  return Object.freeze({
    encrypt: writer.encrypt,
    decrypt,
    rotateStored,
    close(): void {
      if (closed) return;
      closed = true;
      for (const reader of readers.values()) reader.close();
      readers.clear();
    },
  });
}
