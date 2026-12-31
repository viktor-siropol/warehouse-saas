import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { DecryptCommand, GenerateDataKeyCommand, KMSClient } from '@aws-sdk/client-kms';

export type FieldIdentity = Readonly<{ organizationId: string; recordId: string; field: string }>;
export type FieldEnvelope = Readonly<{
  v: 1; alg: 'A256GCM'; keyArn: string; wrapped: string; iv: string; tag: string; data: string;
}>;
type Reply = {
  KeyId?: string | undefined;
  Plaintext?: Uint8Array | undefined;
  CiphertextBlob?: Uint8Array | undefined;
};
export type KmsTransport = (request: GenerateDataKeyCommand | DecryptCommand, signal: AbortSignal) => Promise<Reply>;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const limit = 65536;
function requireValid(value: unknown): asserts value {
  if (!value) throw new Error('Invalid field envelope');
}

function bytes(s: unknown, max: number, min = 1) {
  requireValid(typeof s === 'string' && s.length <= 4 * Math.ceil(max / 3));
  const b = Buffer.from(s, 'base64');
  requireValid(b.length >= min && b.length <= max && b.toString('base64') === s);
  return b;
}

function binding(identity: FieldIdentity, arn: string) {
  const { organizationId, recordId, field } = identity;
  requireValid(typeof organizationId === 'string' && uuid.test(organizationId) &&
    typeof recordId === 'string' && uuid.test(recordId) &&
    typeof field === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,62}\.[A-Za-z][A-Za-z0-9_]{0,62}$/.test(field));
  const context = { application: 'warehouse-saas', environment: 'production', purpose: 'field-v1', organizationId };
  const aad = (wrapped: string) => Buffer.from(JSON.stringify([
    1, 'A256GCM', arn, wrapped, context.application, context.environment, context.purpose, organizationId, recordId, field,
  ]));
  return { context, aad };
}

export function createFieldCipher(keyArn: string, transport?: KmsTransport) {
  const prefix = 'arn:aws:kms:eu-central-1:';
  requireValid(typeof keyArn === 'string' && keyArn.startsWith(prefix) &&
    /^\d{12}:key\//.test(keyArn.slice(prefix.length)) && uuid.test(keyArn.slice(prefix.length + 17)));
  let closed = false;
  const client = transport ? undefined : new KMSClient({ region: 'eu-central-1', maxAttempts: 2 });
  const send: KmsTransport = transport ?? (async (request, signal) => {
    requireValid(client);
    if (request instanceof GenerateDataKeyCommand) return client.send(request, { abortSignal: signal });
    return client.send(request, { abortSignal: signal });
  });
  async function withKey<T>(request: GenerateDataKeyCommand | DecryptCommand,
    use: (key: Uint8Array, reply: Reply) => T): Promise<T> {
    requireValid(!closed);
    const signal = AbortSignal.timeout(5000);
    const reply = await send(request, signal);
    const key = reply.Plaintext;
    try {
      requireValid(!closed && !signal.aborted && reply.KeyId === keyArn && key instanceof Uint8Array && key.length === 32);
      return use(key, reply);
    } finally {
      if (key instanceof Uint8Array) key.fill(0);
    }
  }
  return Object.freeze({
    async encrypt(identity: FieldIdentity, value: string): Promise<FieldEnvelope> {
      try {
        requireValid(typeof value === 'string' && Buffer.byteLength(value) <= limit &&
          Buffer.from(value).toString('utf8') === value);
        const { context, aad } = binding(identity, keyArn);
        return await withKey(new GenerateDataKeyCommand({
          KeyId: keyArn, KeySpec: 'AES_256', EncryptionContext: context,
        }), (key, reply): FieldEnvelope => {
          const blob = reply.CiphertextBlob;
          requireValid(blob instanceof Uint8Array && blob.length > 0 && blob.length <= 6144);
          const wrapped = Buffer.from(blob).toString('base64');
          const iv = randomBytes(12);
          const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
          cipher.setAAD(aad(wrapped));
          const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
          return { v: 1, alg: 'A256GCM', keyArn, wrapped, iv: iv.toString('base64'),
            tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
        });
      } catch {
        throw new Error('Field encryption failed');
      }
    },
    async decrypt(identity: FieldIdentity, input: unknown): Promise<string> {
      try {
        const { context, aad } = binding(identity, keyArn);
        requireValid(input && typeof input === 'object' && !Array.isArray(input) &&
          Object.keys(input).sort().join(',') === 'alg,data,iv,keyArn,tag,v,wrapped');
        const { v, alg, keyArn: arn, iv, wrapped, tag, data } = input as Record<string, unknown>;
        requireValid(v === 1 && alg === 'A256GCM' && arn === keyArn && typeof wrapped === 'string');
        const blob = bytes(wrapped, 6144);
        const nonce = bytes(iv, 12, 12);
        const auth = bytes(tag, 16, 16);
        const ciphertext = bytes(data, limit, 0);
        return await withKey(new DecryptCommand({
          KeyId: keyArn, EncryptionContext: context, CiphertextBlob: blob,
        }), key => {
          const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
          decipher.setAAD(aad(wrapped));
          decipher.setAuthTag(auth);
          const pending = decipher.update(ciphertext);
          try {
            const end = decipher.final();
            return pending.toString('utf8') + end.toString('utf8');
          } finally {
            pending.fill(0);
          }
        });
      } catch {
        throw new Error('Field decryption failed');
      }
    },
    close(): void {
      closed = true;
      client?.destroy();
    },
  });
}
