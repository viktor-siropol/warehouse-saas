import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { createRuntimeSecret, type SecretBinding, type SecretPurpose } from './runtime-secret.js';

type SecretReply = {
  ARN?: string | undefined;
  VersionId?: string | undefined;
  VersionStages?: readonly string[] | undefined;
  SecretString?: string | undefined;
  SecretBinary?: Uint8Array | undefined;
};

export type SendSecretCommand = (command: GetSecretValueCommand, signal: AbortSignal) => Promise<SecretReply>;

const fields: Record<SecretPurpose, string> = {
  database: 'password',
  jwt: 'JWT_ACCESS_SECRET',
  'webhook-v1': 'WEBHOOK_SIGNING_KEY_V1',
};

function decode(purpose: SecretPurpose, raw: string): string {
  const obj: unknown = JSON.parse(raw);
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || !Object.hasOwn(obj, fields[purpose])) {
    throw new Error('Invalid secret document');
  }
  const value = (obj as Record<string, unknown>)[fields[purpose]];
  if (typeof value !== 'string' || !value.trim() || value.includes('\0') ||
    (purpose === 'jwt' && Buffer.byteLength(value) < 32)) {
    throw new Error('Invalid secret field');
  }
  return value;
}

// Only trusted bootstrap code supplies the binding. The injected transport is for offline tests.
export function createAwsRuntimeSecret(binding: SecretBinding, transport?: SendSecretCommand) {
  const { region, purpose } = binding;
  let closed = false;
  let client: SecretsManagerClient | undefined;
  const reader = createRuntimeSecret(binding, async (arn, stage) => {
    const command = new GetSecretValueCommand({ SecretId: arn, VersionStage: stage });
    const signal = AbortSignal.timeout(5000);
    let response: SecretReply;
    if (transport) {
      response = await transport(command, signal);
    } else {
      client ??= new SecretsManagerClient({ region, maxAttempts: 2 });
      response = await client.send(command, { abortSignal: signal });
    }
    const { ARN, VersionId, VersionStages, SecretString, SecretBinary } = response;
    if (closed || signal.aborted || ARN !== arn || !VersionId || !VersionStages?.includes(stage) ||
        SecretBinary !== undefined || typeof SecretString !== 'string' || Buffer.byteLength(SecretString) > 65536) {
      throw new Error('Invalid Secrets Manager response');
    }
    return { arn: ARN, versionId: VersionId, stages: VersionStages, value: decode(purpose, SecretString) };
  });
  return Object.freeze({
    get(): Promise<string> {
      if (closed) return Promise.reject(new Error('Runtime secret unavailable'));
      return reader.get();
    },
    invalidate: reader.invalidate,
    close(): void {
      if (closed) return;
      closed = true;
      reader.invalidate();
      client?.destroy();
      client = undefined;
    },
  });
}
