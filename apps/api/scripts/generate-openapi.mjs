import 'reflect-metadata';

import assert from 'node:assert/strict';

import {
  mkdir,
  readFile,
  writeFile,
} from 'node:fs/promises';

import { randomBytes } from 'node:crypto';

import { dirname } from 'node:path';

import { fileURLToPath } from 'node:url';

Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL:
    'postgresql://contract:contract@127.0.0.1:1/warehouse_contract',

  JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
  JWT_ACCESS_TTL_SECONDS: '900',
  JWT_ISSUER: 'warehouse-contract',
  JWT_AUDIENCE: 'warehouse-contract',
  REFRESH_SESSION_TTL_DAYS: '7',

  DEV_SEED_ENABLED: 'false',
  PUBLIC_REGISTRATION_ENABLED: 'false',

  OUTBOX_WORKER_ENABLED: 'false',
  DATA_JOBS_WORKER_ENABLED: 'false',

  ASYNC_TRANSPORT: 'local',
  DATA_JOBS_STORAGE_DRIVER: 'database',

  LOG_FORMAT: 'pretty',
});

const {
  DocumentBuilder,
  SwaggerModule,
} = await import('@nestjs/swagger');

const {
  createWarehouseApplication,
} = await import('../dist/bootstrap.js');

const outputFile = fileURLToPath(
  new URL('../../../docs/openapi.json', import.meta.url),
);

function sortKeys(value) {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }

  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, sortKeys(value[key])]),
    );
  }

  return value;
}

const { app } = await createWarehouseApplication({
  enableShutdownHooks: false,
});

try {
  const config = new DocumentBuilder()
    .setTitle('Warehouse SaaS API')
    .setDescription(
      'Warehouse management REST API contract',
    )
    .setVersion('1.0.0')
    .addBearerAuth()
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'API key', description: 'Organization integration key. Use the full credential as a Bearer token.' }, 'integrationKey')
    .build();

  const document = SwaggerModule.createDocument(
    app,
    config,
    {
      operationIdFactory: (controller, method) =>
        `${controller}_${method}`,
    },
  );

  assert.ok(document.openapi.startsWith('3.'));
  assert.ok(document.paths['/auth/login']?.post);
  assert.ok(document.paths['/auth/me']?.get);
  assert.ok(document.paths['/health/live']?.get);
  assert.ok(document.paths['/health/ready']?.get);

  const content =
    JSON.stringify(sortKeys(document), null, 2) + '\n';

  if (process.argv.includes('--check')) {
    const existing = await readFile(outputFile, 'utf8');

    assert.equal(
      existing.replace(/\r\n/g, '\n'),
      content,
      'OpenAPI contract is outdated',
    );

    console.log('[PASS] OpenAPI contract is up to date');
  } else {
    await mkdir(dirname(outputFile), {
      recursive: true,
    });

    await writeFile(outputFile, content, 'utf8');

    console.log('[PASS] OpenAPI contract generated');
  }

  console.log('OpenAPI version:', document.openapi);
  console.log('Paths:', Object.keys(document.paths).length);
  console.log(
    'Schemas:',
    Object.keys(document.components?.schemas ?? {}).length,
  );
} finally {
  await app.close();
}
