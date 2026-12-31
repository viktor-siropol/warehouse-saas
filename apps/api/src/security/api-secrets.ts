import { ProtectionRuntime } from './protection-runtime.js';

type Env = Record<string, string | undefined>;
type Reader = Pick<ProtectionRuntime, 'secret' | 'onModuleDestroy'>;

// Called before Nest initializes its database and JWT providers.
export async function resolveApiSecrets(env: Env, factory: () => Reader = () => new ProtectionRuntime(env)): Promise<void> {
  const mode = env['WH_API_SECRET_MODE'];
  if (mode === undefined) return;
  let reader: Reader | undefined;
  try {
    if (mode !== 'verify' && mode !== 'runtime') throw new Error('Invalid operation');
    const raw = env['DATABASE_URL'];
    if (!raw || !env['WH_DATABASE_SECRET_ARN'] || !env['WH_AUTH_SECRET_ARN']) throw new Error('Invalid operation');
    const url = new URL(raw);
    if (!['postgresql:', 'postgres:'].includes(url.protocol) || !url.hostname || !url.username ||
        url.searchParams.has('password') || url.hash) throw new Error('Invalid operation');
    reader = factory();
    const [password, jwt] = await Promise.all([reader.secret('database'), reader.secret('jwt')]);
    if (!password || !jwt || Buffer.byteLength(jwt) < 32) throw new Error('Invalid operation');
    if (mode === 'verify') {
      if (decodeURIComponent(url.password) !== password || env['JWT_ACCESS_SECRET'] !== jwt) throw new Error('Invalid operation');
      return;
    }
    url.password = encodeURIComponent(password);
    if (decodeURIComponent(url.password) !== password) throw new Error('Invalid operation');
    env['DATABASE_URL'] = url.toString();
    env['JWT_ACCESS_SECRET'] = jwt;
  } catch {
    throw new Error('API secret initialization failed');
  } finally {
    reader?.onModuleDestroy();
  }
}

let ready: Promise<void> | undefined;
export function initializeApiSecrets(): Promise<void> {
  ready ??= resolveApiSecrets(process.env).catch(() => {
    ready = undefined;
    throw new Error('API secret initialization failed');
  });
  return ready;
}
