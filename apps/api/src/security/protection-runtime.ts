import { createAwsRuntimeSecret, type SendSecretCommand } from './aws-runtime-secret.js';
import { createFieldKeyring } from './key-rotation.js';
import type { KmsTransport } from './envelope.js';
import type { SecretPurpose } from './runtime-secret.js';
import { sensitiveFields } from './sensitive-fields.js';

type Env = Readonly<Record<string, string | undefined>>;
type Transports = { kms?: KmsTransport; secrets?: SendSecretCommand };
const names = {
  database: 'WH_DATABASE_SECRET_ARN',
  jwt: 'WH_AUTH_SECRET_ARN',
  'webhook-v1': 'WH_WEBHOOK_SECRET_ARN',
} as const;

export class ProtectionRuntime {
  private readonly readers = new Map<SecretPurpose, ReturnType<typeof createAwsRuntimeSecret>>();
  private readonly ring?: ReturnType<typeof createFieldKeyring>;
  private closed = false;

  constructor(env: Env, transports: Transports = {}) {
    const active = env['WH_FIELD_KEY_ARN'];
    const previous = env['WH_PREVIOUS_FIELD_KEY_ARNS'];
    const account = env['WH_PROTECTION_ACCOUNT'];
    const configured = [active, previous, account, ...Object.values(names).map(n => env[n])];
    if (configured.every(v => v === undefined)) return;
    if (!account || !/^\d{12}$/.test(account) || configured.some(v => v !== undefined && !v.trim()) ||
        (previous && !active) || (!active && !Object.values(names).some(n => env[n]))) {
      throw new Error('Invalid protection configuration');
    }
    for (const purpose of Object.keys(names) as SecretPurpose[]) {
      const arn = env[names[purpose]];
      if (arn) this.readers.set(purpose, createAwsRuntimeSecret({
        account, region: 'eu-central-1', arn, purpose, ttlMs: 30000,
      }, transports.secrets));
    }
    if (active) this.ring = createFieldKeyring({
      account, active, previous: previous ? previous.split(',').map(s => s.trim()) : [],
    }, transports.kms);
  }

  async secret(purpose: SecretPurpose): Promise<string> {
    const reader = this.readers.get(purpose);
    if (!reader || this.closed) throw new Error('Runtime secret unavailable');
    return reader.get();
  }

  fields(): ReturnType<typeof sensitiveFields> {
    if (!this.ring || this.closed) throw new Error('Field protection unavailable');
    return sensitiveFields(this.ring);
  }

  onModuleDestroy(): void {
    this.closed = true;
    for (const reader of this.readers.values()) reader.close();
    this.readers.clear();
    this.ring?.close();
  }
}
