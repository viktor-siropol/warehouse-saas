import { defineConfig, devices } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('E2E DATABASE_URL is required');
const db = new URL(databaseUrl);
const local = db.hostname === '127.0.0.1' && db.port === '55432' && db.pathname === '/warehouse_e2e' && db.username === 'warehouse_e2e';
const ci = process.env.GITHUB_ACTIONS === 'true' && db.hostname === '127.0.0.1' && db.port === '5432' && db.pathname === '/warehouse_ci' && db.username === 'warehouse_ci';
if (!['postgresql:', 'postgres:'].includes(db.protocol) || (!local && !ci)) {
  throw new Error('Refusing to run browser E2E outside isolated test database');
}

const apiURL = 'http://127.0.0.1:3311';
const webURL = 'http://127.0.0.1:3310';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  outputDir: './test-results',
  use: {
    baseURL: webURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node dist/main.js',
      cwd: path.resolve('apps/api'),
      url: `${apiURL}/health/ready`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        NODE_ENV: 'test',
        PORT: '3311',
        DATABASE_URL: databaseUrl,
        JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
        JWT_ACCESS_TTL_SECONDS: '900',
        JWT_ISSUER: 'warehouse-browser-e2e',
        JWT_AUDIENCE: 'warehouse-browser-e2e',
        REFRESH_SESSION_TTL_DAYS: '7',
        PUBLIC_REGISTRATION_ENABLED: 'true',
        DEV_SEED_ENABLED: 'false',
        OUTBOX_WORKER_ENABLED: 'false',
        DATA_JOBS_WORKER_ENABLED: 'false',
        ASYNC_TRANSPORT: 'local',
        DATA_JOBS_STORAGE_DRIVER: 'database',
        LOG_FORMAT: 'pretty',
      },
    },
    {
      command: 'npm run dev --workspace=web -- --hostname 127.0.0.1 --port 3310',
      cwd: path.resolve('.'),
      url: `${webURL}/login`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        NODE_ENV: 'development',
        API_URL: apiURL,
        NEXT_TELEMETRY_DISABLED: '1',
      },
    },
  ],
});
