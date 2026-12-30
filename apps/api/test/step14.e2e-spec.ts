import 'reflect-metadata';

import { randomBytes, randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';

import request from 'supertest';

import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';

describe('Warehouse API integration', () => {
  let app: INestApplication;

  let tokenA: string;
  let tokenB: string;

  let organizationA: string;
  let organizationB: string;

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;

    if (!databaseUrl) {
      throw new Error('E2E DATABASE_URL is required');
    }

    const url = new URL(databaseUrl);

    const isolatedLocal =
      url.hostname === '127.0.0.1' &&
      url.port === '55432' &&
      url.pathname === '/warehouse_e2e' &&
      url.username === 'warehouse_e2e';

    const isolatedCI =
      process.env.GITHUB_ACTIONS === 'true' &&
      url.hostname === '127.0.0.1' &&
      url.port === '5432' &&
      url.pathname === '/warehouse_ci' &&
      url.username === 'warehouse_ci';

    if (
      !['postgresql:', 'postgres:'].includes(url.protocol) ||
      (!isolatedLocal && !isolatedCI)
    ) {
      throw new Error(
        'Refusing to run E2E outside isolated test database',
      );
    }

    Object.assign(process.env, {
      NODE_ENV: 'test',

      JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
      JWT_ACCESS_TTL_SECONDS: '900',
      JWT_ISSUER: 'warehouse-e2e',
      JWT_AUDIENCE: 'warehouse-e2e',
      REFRESH_SESSION_TTL_DAYS: '7',

      PUBLIC_REGISTRATION_ENABLED: 'true',
      DEV_SEED_ENABLED: 'false',

      OUTBOX_WORKER_ENABLED: 'false',
      DATA_JOBS_WORKER_ENABLED: 'false',

      ASYNC_TRANSPORT: 'local',
      DATA_JOBS_STORAGE_DRIVER: 'database',
    });

    const {
      createWarehouseApplication,
    } = await import('../dist/bootstrap.js');

    const application = await createWarehouseApplication({
      enableShutdownHooks: false,
    });

    app = application.app;

    await app.init();

    const password = randomBytes(24).toString('hex');

    async function createAccount() {
      const suffix = randomUUID();

      const email = `step14-${suffix}@example.com`;

      await request(app.getHttpServer())
        .post('/auth/register')
        .send({
          firstName: 'Integration',
          lastName: 'Test',
          email,
          password,
          organizationName: `E2E ${suffix}`,
          organizationSlug: `e2e-${suffix}`,
        })
        .expect(201);

      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({
          email,
          password,
        })
        .expect(200);

      const token =
        login.body.accessToken ??
        login.body.tokens?.accessToken;

      expect(typeof token).toBe('string');

      const me = await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const user = me.body.user ?? me.body;

      const membership = user.memberships?.find(
        (item: { role: string }) =>
          item.role === 'OWNER',
      );

      expect(membership).toBeDefined();

      const organizationId =
        membership.organizationId ??
        membership.organization?.id;

      expect(typeof organizationId).toBe('string');

      return {
        token,
        organizationId,
      };
    }

    const accountA = await createAccount();
    const accountB = await createAccount();

    tokenA = accountA.token;
    tokenB = accountB.token;

    organizationA = accountA.organizationId;
    organizationB = accountB.organizationId;

    expect(organizationA).not.toBe(organizationB);
  });

  afterAll(async () => {
    await app?.close();
  });

  function integrationKeys21(org: string) {
    return '/organizations/' + org + '/api-keys';
  }

  it('integration keys return the credential once and audit only safe fields', async () => {
    const { createHash } = await import('node:crypto');
    const db = await getPrisma();
    const path = integrationKeys21(organizationA);
    const created = await request(app.getHttpServer()).post(path)
      .set('Authorization', 'Bearer ' + tokenA)
      .send({ name: '  ERP test  ', scopes: ['inventory:read'], expiresInDays: 2 }).expect(201);
    const key = created.body;
    expect(created.headers['cache-control']).toContain('no-store');
    expect(key.name).toBe('ERP test');
    expect(/^wh_[a-f0-9]{24}\.[a-zA-Z0-9_-]{43}$/.test(key.secret)).toBe(true);
    expect(key.secret.startsWith(key.prefix + '.')).toBe(true);
    expect('secretHash' in key).toBe(false);
    const stored = await db.integrationApiKey.findUniqueOrThrow({ where: { id: key.id } });
    expect(stored.organizationId).toBe(organizationA);
    expect(stored.secretHash === createHash('sha256').update(key.secret).digest('hex')).toBe(true);
    expect(Math.abs(Date.parse(key.expiresAt) - Date.now() - 172800000)).toBeLessThan(60000);
    const logs = await db.auditLog.findMany({ where: { organizationId: organizationA, entityId: key.id, action: 'INTEGRATION_KEY_CREATED' } });
    expect(logs.length).toBe(1);
    expect(JSON.stringify(logs).includes(key.secret)).toBe(false);
    expect(JSON.stringify(logs).includes(stored.secretHash)).toBe(false);
    const page = await request(app.getHttpServer()).get(path + '?limit=100').set('Authorization', 'Bearer ' + tokenA).expect(200);
    expect(page.body.items.some((x: { id: string }) => x.id === key.id)).toBe(true);
    expect(page.body.items.every((x: object) => !('secret' in x) && !('secretHash' in x))).toBe(true);
    expect(page.text.includes(key.secret)).toBe(false);
  });

  it('integration keys reject invalid scopes names expiry and injected fields without writes', async () => {
    const db = await getPrisma();
    const where = { organizationId: organizationA };
    const before = await db.integrationApiKey.count({ where });
    for (const extra of [{ scopes: [] }, { scopes: ['admin:write'] }, { name: '  ' },
      { scopes: ['products:read', 'products:read'] }, { expiresInDays: 0 }, { expiresInDays: 366 },
      { expiresInDays: null }, { organizationId: randomUUID() }, { secretHash: 'invalid' }]) {
      await request(app.getHttpServer()).post(integrationKeys21(organizationA)).set('Authorization', 'Bearer ' + tokenA)
        .send({ name: 'ERP', scopes: ['products:read'], ...extra }).expect(400);
    }
    expect(await db.integrationApiKey.count({ where })).toBe(before);
  });

  it('integration keys reject anonymous requests and unrelated organizations', async () => {
    const path = integrationKeys21(randomUUID());
    await request(app.getHttpServer()).get(integrationKeys21(organizationA)).expect(401);
    await request(app.getHttpServer()).get(path).set('Authorization', 'Bearer ' + tokenA).expect(403);
    await request(app.getHttpServer()).post(path).set('Authorization', 'Bearer ' + tokenA)
      .send({ name: 'ERP', scopes: ['products:read'] }).expect(403);
  });

  it('integration keys restrict both operations to the owner', async () => {
    const db = await getPrisma();
    const auth = 'Bearer ' + tokenA;
    const me = await request(app.getHttpServer()).get('/auth/me').set('Authorization', auth).expect(200);
    const org = await db.organization.create({ data: { name: 'Integration test', slug: 'key-' + randomUUID(),
      memberships: { create: { userId: me.body.id, role: 'WORKER' } } } });
    try {
      const path = integrationKeys21(org.id);
      await request(app.getHttpServer()).get(path).set('Authorization', auth).expect(403);
      await request(app.getHttpServer()).post(path).set('Authorization', auth)
        .send({ name: 'ERP', scopes: ['products:read'] }).expect(403);
      expect(await db.integrationApiKey.count({ where: { organizationId: org.id } })).toBe(0);
    } finally {
      await db.organization.delete({ where: { id: org.id } });
    }
  });

  it('integration keys provide bounded pagination with independent secrets', async () => {
    const path = integrationKeys21(organizationA);
    const auth = 'Bearer ' + tokenA;
    const values: string[] = [];
    for (let i = 0; i < 2; i++) {
      const res = await request(app.getHttpServer()).post(path).set('Authorization', auth)
        .send({ name: 'Connector ' + i, scopes: ['products:read', 'warehouses:read'] }).expect(201);
      values.push(res.body.secret);
    }
    expect(new Set(values).size).toBe(2);
    const first = await request(app.getHttpServer()).get(path + '?limit=1').set('Authorization', auth).expect(200);
    const second = await request(app.getHttpServer()).get(path + '?limit=1&offset=1').set('Authorization', auth).expect(200);
    expect(first.body.items.length).toBe(1);
    expect(first.body.hasMore).toBe(true);
    expect(first.body.items[0].id).not.toBe(second.body.items[0].id);
    await request(app.getHttpServer()).get(path + '?limit=101').set('Authorization', auth).expect(400);
  });

  async function lifecycle21() {
    const db = await getPrisma();
    const modulePath = '../dist/integrations/keys.service.js';
    const { IntegrationKeysService } = await import(modulePath);
    const service = new IntegrationKeysService(db);
    const auth = 'Bearer ' + tokenA;
    const http = () => request(app.getHttpServer());
    const created = await http().post(integrationKeys21(organizationA)).set('Authorization', auth)
      .send({ name: 'Lifecycle test', scopes: ['inventory:read'] }).expect(201);
    const key = created.body;
    const url = integrationKeys21(organizationA) + '/' + key.id;
    const rotate = (prefix = key.prefix) => http().post(url + '/rotate').set('Authorization', auth).send({ expectedPrefix: prefix });
    const revoke = () => http().post(url + '/revoke').set('Authorization', auth);
    const scopes = (next: string[], previous = key.scopes) => http().patch(url + '/scopes').set('Authorization', auth)
      .send({ expectedPrefix: key.prefix, expectedScopes: previous, scopes: next });
    const verify = (value: string, scope = 'inventory:read', org = organizationA) => service.authorize(org, value, scope);
    const audit = (action: string) => db.auditLog.findMany({ where: { entityId: key.id, organizationId: organizationA, action } });
    return { db, key, auth, http, url, rotate, revoke, scopes, verify, audit };
  }

  it('key lifecycle validates tenant secret and endpoint permissions before recording usage', async () => {
    const f = await lifecycle21();
    await expect(f.verify('invalid')).rejects.toMatchObject({ status: 401 });
    await expect(f.verify(f.key.secret, 'inventory:read', randomUUID())).rejects.toMatchObject({ status: 401 });
    await expect(f.verify(f.key.secret, 'products:read')).rejects.toMatchObject({ status: 403 });
    const where = { id: f.key.id };
    expect((await f.db.integrationApiKey.findUniqueOrThrow({ where })).lastUsedAt).toBeNull();
    await expect(f.verify(f.key.secret)).resolves.toEqual({ organizationId: organizationA, keyId: f.key.id });
    expect((await f.db.integrationApiKey.findUniqueOrThrow({ where })).lastUsedAt).not.toBeNull();
  });

  it('key lifecycle rotates once and invalidates the previous credential without extending expiry', async () => {
    const f = await lifecycle21();
    const res = await f.rotate().expect(200);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body.id).toBe(f.key.id);
    expect(res.body.expiresAt).toBe(f.key.expiresAt);
    expect(res.body.scopes).toEqual(f.key.scopes);
    expect(res.body.prefix).not.toBe(f.key.prefix);
    expect('secretHash' in res.body).toBe(false);
    await expect(f.verify(f.key.secret)).rejects.toMatchObject({ status: 401 });
    await expect(f.verify(res.body.secret)).resolves.toMatchObject({ keyId: f.key.id });
    await f.rotate().expect(409);
    const logs = await f.audit('INTEGRATION_KEY_ROTATED');
    expect(logs.length).toBe(1);
    expect(JSON.stringify(logs).includes(res.body.secret)).toBe(false);
    expect(JSON.stringify(logs).includes(f.key.secret)).toBe(false);
  });

  it('key lifecycle applies scope changes immediately and rejects stale or invalid edits', async () => {
    const f = await lifecycle21();
    await f.scopes([]).expect(400);
    await f.scopes(['admin:write']).expect(400);
    const res = await f.scopes(['products:read']).expect(200);
    expect('secret' in res.body || 'secretHash' in res.body).toBe(false);
    await f.scopes(['warehouses:read']).expect(409);
    await f.scopes(['products:read'], ['products:read']).expect(200);
    await expect(f.verify(f.key.secret)).rejects.toMatchObject({ status: 403 });
    await expect(f.verify(f.key.secret, 'products:read')).resolves.toMatchObject({ keyId: f.key.id });
    expect((await f.audit('INTEGRATION_KEY_SCOPES_CHANGED')).length).toBe(1);
  });

  it('key lifecycle revokes idempotently and refuses subsequent use and mutation', async () => {
    const f = await lifecycle21();
    const results = await Promise.all([f.revoke().expect(200), f.revoke().expect(200)]);
    expect(results[0].body.revokedAt).toBeTruthy();
    expect(results[1].body.revokedAt).toBe(results[0].body.revokedAt);
    expect('secret' in results[0].body || 'secretHash' in results[0].body).toBe(false);
    await expect(f.verify(f.key.secret)).rejects.toMatchObject({ status: 401 });
    await f.rotate().expect(409);
    await f.scopes(['products:read']).expect(409);
    expect((await f.audit('INTEGRATION_KEY_REVOKED')).length).toBe(1);
  });

  it('key lifecycle accepts only one simultaneous rotation per prefix', async () => {
    const f = await lifecycle21();
    const [a, b] = await Promise.all([f.rotate(), f.rotate()]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    await expect(f.verify((a.status === 200 ? a : b).body.secret)).resolves.toMatchObject({ keyId: f.key.id });
    expect((await f.audit('INTEGRATION_KEY_ROTATED')).length).toBe(1);
  });

  it('key lifecycle refuses expired credentials and expired rotations', async () => {
    const f = await lifecycle21();
    await f.db.integrationApiKey.update({ where: { id: f.key.id }, data: { expiresAt: new Date(Date.now() - 60000) } });
    await expect(f.verify(f.key.secret)).rejects.toMatchObject({ status: 401 });
    await f.rotate().expect(409);
    await f.scopes(['products:read']).expect(409);
    await f.revoke().expect(200);
  });

  it('key lifecycle blocks API keys as management credentials and isolates foreign tenants', async () => {
    const f = await lifecycle21();
    await f.http().post(f.url + '/revoke').set('Authorization', 'Bearer ' + f.key.secret).expect(401);
    const foreign = integrationKeys21(randomUUID()) + '/' + f.key.id;
    await f.http().post(foreign + '/revoke').set('Authorization', f.auth).expect(403);
    await f.http().post(integrationKeys21(organizationA) + '/' + randomUUID() + '/revoke').set('Authorization', f.auth).expect(404);
    await expect(f.verify(f.key.secret)).resolves.toMatchObject({ keyId: f.key.id });
  });

  async function publicReader21(scopes: string[]) {
    const auth = 'Bearer ' + tokenA;
    const created = await request(app.getHttpServer()).post(integrationKeys21(organizationA))
      .set('Authorization', auth).send({ name: 'External ERP', scopes }).expect(201);
    const key = created.body;
    const base = (org: string) => '/public/v1/organizations/' + org + '/';
    const get = (resource: string, secret = key.secret, org = organizationA) =>
      request(app.getHttpServer()).get(base(org) + resource).set('Authorization', 'Bearer ' + secret);
    const management = integrationKeys21(organizationA) + '/' + key.id;
    return { key, auth, management, get, base };
  }

  it('public v1 requires an organization API key instead of anonymous or session access', async () => {
    const f = await publicReader21(['products:read']);
    const url = f.base(organizationA) + 'products';
    await request(app.getHttpServer()).get(url).expect(401);
    await f.get('products', tokenA).expect(401);
    await f.get('products', 'invalid').expect(401);
    await f.get('products', f.key.secret, randomUUID()).expect(401);
    await f.get('products', f.key.secret, 'invalid').expect(400);
  });

  it('public v1 checks the individual scope of each resource', async () => {
    for (const resource of ['products', 'warehouses', 'inventory']) {
      const f = await publicReader21([resource + ':read']);
      for (const path of ['products', 'warehouses', 'inventory']) {
        await f.get(path).expect(path === resource ? 200 : 403);
      }
    }
  });

  it('public v1 exposes only selected product and warehouse properties', async () => {
    await createBusinessFixture();
    const f = await publicReader21(['products:read', 'warehouses:read']);
    for (const path of ['products', 'warehouses']) {
      const r = await f.get(path + '?limit=1').expect(200);
      expect(r.headers['cache-control']).toContain('no-store');
      expect(r.body.items.length).toBe(1);
      expect(Object.keys(r.body.items[0]).sort()).toEqual(['id', 'name', 'isActive', path === 'products' ? 'sku' : 'code'].sort());
      expect(r.body.limit).toBe(1);
      expect(r.body.offset).toBe(0);
    }
  });

  it('public v1 paginates deterministically and rejects invalid or unexpected query parameters', async () => {
    await createBusinessFixture();
    await createBusinessFixture();
    const f = await publicReader21(['products:read', 'inventory:read']);
    const first = await f.get('products?limit=1').expect(200);
    const second = await f.get('products?limit=1&offset=1').expect(200);
    expect(first.body.hasMore).toBe(true);
    expect(first.body.items[0].id).not.toBe(second.body.items[0].id);
    expect((await f.get('products?limit=1').expect(200)).body).toEqual(first.body);
    for (const q of ['limit=0', 'limit=101', 'offset=-1', 'limit=1.5', 'scope=admin', 'organizationId=' + randomUUID()]) {
      await f.get('products?' + q).expect(400);
    }
    await f.get('inventory?warehouseId=broken').expect(400);
    await f.get('inventory?productId=broken').expect(400);
  });

  it('public v1 filters inventory and preserves decimal quantities without changing stock', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const f = await publicReader21(['inventory:read']);
    await postAsOwner('/warehouses/' + warehouse.id + '/inventory/receipts',
      { productId: product.id, quantity: '2.125' }).expect(201);
    const url = 'inventory?warehouseId=' + warehouse.id + '&productId=' + product.id;
    const r = await f.get(url).expect(200);
    expect(r.body.items).toEqual([{ warehouseId: warehouse.id, productId: product.id,
      quantity: '2.125', reservedQuantity: '0', unreservedQuantity: '2.125' }]);
    expect((await f.get('inventory?productId=' + randomUUID()).expect(200)).body.items).toEqual([]);
    expect((await f.get(url).expect(200)).body).toEqual(r.body);
  });

  it('public v1 enforces scope changes rotation and revocation immediately', async () => {
    const f = await publicReader21(['inventory:read']);
    await f.get('inventory').expect(200);
    await request(app.getHttpServer()).patch(f.management + '/scopes').set('Authorization', f.auth)
      .send({ expectedPrefix: f.key.prefix, expectedScopes: f.key.scopes, scopes: ['products:read'] }).expect(200);
    await f.get('inventory').expect(403);
    await f.get('products').expect(200);
    const rotated = await request(app.getHttpServer()).post(f.management + '/rotate').set('Authorization', f.auth)
      .send({ expectedPrefix: f.key.prefix }).expect(200);
    await f.get('products').expect(401);
    await f.get('products', rotated.body.secret).expect(200);
    await request(app.getHttpServer()).post(f.management + '/revoke').set('Authorization', f.auth).expect(200);
    await f.get('products', rotated.body.secret).expect(401);
  });

  it('public v1 refuses an expired key and leaves private management routes protected', async () => {
    const f = await publicReader21(['products:read']);
    await request(app.getHttpServer()).get(integrationKeys21(organizationA))
      .set('Authorization', 'Bearer ' + f.key.secret).expect(401);
    const db = await getPrisma();
    await db.integrationApiKey.update({ where: { id: f.key.id }, data: { expiresAt: new Date(Date.now() - 60000) } });
    await f.get('products').expect(401);
  });

  it('public v1 hides real stock belonging to a second organization', async () => {
    const db = await getPrisma();
    const f = await publicReader21(['inventory:read']);
    const org = await db.organization.create({ data: { name: 'External stock', slug: 'ext-' + randomUUID() } });
    try {
      const category = await db.category.create({ data: { organizationId: org.id, name: 'External' } });
      const product = await db.product.create({ data: { organizationId: org.id, categoryId: category.id, sku: 'EXT', name: 'External' } });
      const warehouse = await db.warehouse.create({ data: { organizationId: org.id, code: 'EXT', name: 'External' } });
      await db.inventory.create({ data: { warehouseId: warehouse.id, productId: product.id, quantity: '9' } });
      const url = 'inventory?warehouseId=' + warehouse.id + '&productId=' + product.id;
      expect((await f.get(url).expect(200)).body.items).toEqual([]);
      await f.get(url, f.key.secret, org.id).expect(401);
    } finally {
      await db.inventory.deleteMany({ where: { warehouse: { organizationId: org.id } } });
      await db.product.deleteMany({ where: { organizationId: org.id } });
      const warehouses = await db.warehouse.findMany({
        where: { organizationId: org.id }, select: { id: true },
      });
      await db.warehouseLocation.deleteMany({
        where: { warehouseId: { in: warehouses.map((w: { id: string }) => w.id) } },
      });
      await db.warehouse.deleteMany({ where: { organizationId: org.id } });
      await db.category.deleteMany({ where: { organizationId: org.id } });
      await db.organization.delete({ where: { id: org.id } });
    }
  });

  function webhookCase21(title: string, run: (f: Awaited<ReturnType<typeof webhookFixture21>>) => Promise<void>) {
    it('webhook subscriptions ' + title, async () => {
      const oldKey = process.env.WEBHOOK_SIGNING_KEY_V1;
      const oldHosts = process.env.WEBHOOK_ALLOWED_HOSTS;
      try {
        process.env.WEBHOOK_SIGNING_KEY_V1 = randomBytes(32).toString('hex');
        process.env.WEBHOOK_ALLOWED_HOSTS = 'hooks.example.com';
        await run(await webhookFixture21());
      } finally {
        if (oldKey === undefined) delete process.env.WEBHOOK_SIGNING_KEY_V1;
        else process.env.WEBHOOK_SIGNING_KEY_V1 = oldKey;
        if (oldHosts === undefined) delete process.env.WEBHOOK_ALLOWED_HOSTS;
        else process.env.WEBHOOK_ALLOWED_HOSTS = oldHosts;
      }
    });
  }

  async function webhookFixture21() {
    const db = await getPrisma();
    const path = '/organizations/' + organizationA + '/webhooks';
    const auth = 'Bearer ' + tokenA;
    const http = () => request(app.getHttpServer());
    const get = (suffix = '') => http().get(path + suffix).set('Authorization', auth);
    const types = (await get('/event-types').expect(200)).body as string[];
    expect(new Set(types).size).toBe(7);
    const create = (extra: object = {}) => http().post(path).set('Authorization', auth)
      .send({ name: 'Webhook test', endpoint: 'https://hooks.example.com/warehouse', eventTypes: [types[0]], ...extra });
    const patch = (id: string, field: string, data: object) =>
      http().patch(path + '/' + id + '/' + field).set('Authorization', auth).send(data);
    return { db, path, auth, http, get, types, create, patch };
  }

  webhookCase21('return the signing secret once and exclude it from storage, audit and list', async f => {
    const res = await f.create().expect(201);
    expect(res.headers['cache-control']).toContain('no-store');
    const { id, signingSecret } = res.body;
    expect(/^whsec_[A-Za-z0-9_-]{43}$/.test(signingSecret)).toBe(true);
    expect('signingSecretRef' in res.body).toBe(false);
    const stored = await f.db.webhookSubscription.findUniqueOrThrow({ where: { id } });
    const logs = await f.db.auditLog.findMany({ where: { entityId: id, action: 'WEBHOOK_CREATED' } });
    expect(logs.length).toBe(1);
    expect(JSON.stringify([stored, logs]).includes(signingSecret)).toBe(false);
    const page = await f.get('?limit=100').expect(200);
    expect(page.body.items.some((x: { id: string }) => x.id === id)).toBe(true);
    expect(page.text.includes('signingSecret')).toBe(false);
    expect(page.text.includes(signingSecret)).toBe(false);
    expect(JSON.stringify(logs).includes(stored.signingSecretRef)).toBe(false);
  });

  webhookCase21('reject invalid and unapproved endpoints', async f => {
    const good = 'https://hooks.example.com';
    for (const endpoint of ['http://hooks.example.com', 'https://127.0.0.1', 'https://[::1]',
      'https://localhost', 'https://other.example.com', 'https://user@hooks.example.com',
      good + ':444/hook', good + '/?x=1', good + '#part', good + '.example.net']) {
      await f.create({ endpoint }).expect(400);
    }
  });

  webhookCase21('reject unsupported events duplicates and user supplied secrets', async f => {
    for (const extra of [{ eventTypes: [] }, { eventTypes: ['unexpected'] },
      { eventTypes: [f.types[0], f.types[0]] }, { signingSecretRef: 'forged' }, { name: '  ' }]) {
      await f.create(extra).expect(400);
    }
    await f.get('?limit=101').expect(400);
  });

  webhookCase21('change events and serialize duplicate pause requests', async f => {
    const { id } = (await f.create().expect(201)).body;
    const patch = () => f.patch(id, 'state', { isActive: false }).expect(200);
    const results = await Promise.all([patch(), patch()]);
    expect(results.every(r => r.body.isActive === false)).toBe(true);
    expect(await f.db.auditLog.count({ where: { entityId: id, action: 'WEBHOOK_STATE_CHANGED' } })).toBe(1);
    const events = await f.patch(id, 'events', { eventTypes: [f.types[1]] }).expect(200);
    expect(events.body.eventTypes).toEqual([f.types[1]]);
    expect(events.text.includes('signingSecret')).toBe(false);
    await f.patch(id, 'state', { isActive: true }).expect(200);
    await f.patch(randomUUID(), 'state', { isActive: false }).expect(404);
  });

  webhookCase21('enforce owner role and tenant isolation', async f => {
    await f.http().get(f.path).expect(401);
    await f.http().get('/organizations/' + randomUUID() + '/webhooks').set('Authorization', f.auth).expect(403);
    const me = await f.http().get('/auth/me').set('Authorization', f.auth).expect(200);
    const org = await f.db.organization.create({ data: { name: 'Webhook role', slug: 'wh-' + randomUUID(),
      memberships: { create: { userId: me.body.id, role: 'WORKER' } } } });
    try {
      const url = '/organizations/' + org.id + '/webhooks';
      await f.http().get(url).set('Authorization', f.auth).expect(403);
      await f.http().post(url).set('Authorization', f.auth).send({}).expect(403);
    } finally { await f.db.organization.delete({ where: { id: org.id } }); }
  });

  webhookCase21('fail closed when configuration is absent', async f => {
    delete process.env.WEBHOOK_SIGNING_KEY_V1;
    await f.create().expect(503);
    delete process.env.WEBHOOK_ALLOWED_HOSTS;
    await f.create().expect(503);
  });

  webhookCase21('sign the exact bytes with timestamp and delivery ID and detect key mismatch', async f => {
    const { createHmac } = await import('node:crypto');
    const modulePath = '../dist/integrations/webhook.security.js';
    const { signWebhook } = await import(modulePath);
    const { id, signingSecret } = (await f.create().expect(201)).body;
    const row = await f.db.webhookSubscription.findUniqueOrThrow({ where: { id } });
    const delivery = randomUUID();
    const body = Buffer.from('{"name":"Łódź","qty":"2.125"}');
    const t = 1798500000;
    const signed = signWebhook(row, delivery, body, t);
    const expected = createHmac('sha256', signingSecret).update(t + '.' + delivery + '.').update(body).digest('hex');
    expect(signed['X-Warehouse-Signature'] === 'v1=' + expected).toBe(true);
    expect(signWebhook(row, delivery, Buffer.from('{}'), t)['X-Warehouse-Signature'] === 'v1=' + expected).toBe(false);
    expect(() => signWebhook({ ...row, organizationId: randomUUID() }, delivery, body, t)).toThrow();
    process.env.WEBHOOK_SIGNING_KEY_V1 = randomBytes(32).toString('hex');
    expect(() => signWebhook(row, delivery, body, t)).toThrow();
  });

  type Post21 = (url: string, body: Buffer, headers: Record<string, string>) => Promise<number>;

  async function deliveryFixture21(f: Awaited<ReturnType<typeof webhookFixture21>>) {
    const modulePath = '../dist/integrations/webhook.delivery.js';
    const { completeOutbox, deliverOne } = await import(modulePath);
    const db = f.db;
    const eventType = f.types[6];
    const sub = (await f.create({ eventTypes: [eventType] }).expect(201)).body;
    const worker = randomUUID();
    const event = await db.outboxEvent.create({ data: {
      organizationId: organizationA, eventType, aggregateType: 'SalesOrder', aggregateId: randomUUID(),
      payload: { internal: 'private' }, status: 'PROCESSING', lockedBy: worker, lockedAt: new Date(),
      createdAt: new Date(Date.now() + 1000),
    } });
    const finish = (owner = worker) => completeOutbox(db, event.id, owner);
    const cleanup = async () => {
      await db.webhookDelivery.deleteMany({ where: { eventId: event.id } });
      await db.outboxEvent.delete({ where: { id: event.id } });
      await db.webhookSubscription.delete({ where: { id: sub.id } });
    };
    try {
      expect((await finish(randomUUID())).count).toBe(0);
      const results = await Promise.all([finish(), finish()]);
      expect(results.map(r => r.count).sort()).toEqual([0, 1]);
      const where = { subscriptionId: sub.id, eventId: event.id };
      const d = await db.webhookDelivery.findFirstOrThrow({ where });
      const send = (post: Post21) => deliverOne(db, post, d.id);
      const update = (data: { nextAttemptAt?: Date; lockedUntil?: Date }) =>
        db.webhookDelivery.update({ where: { id: d.id }, data });
      const attempts = () => db.webhookAttempt.findMany({ where: { deliveryId: d.id }, orderBy: { attemptNo: 'asc' } });
      return { db, d, sub, f, send, event, update, attempts, cleanup, where };
    } catch (e) { await cleanup(); throw e; }
  }

  function deliveryCase21(title: string, run: (x: Awaited<ReturnType<typeof deliveryFixture21>>) => Promise<void>) {
    webhookCase21('delivery ' + title, async f => {
      const fixture = await deliveryFixture21(f);
      try { await run(fixture); } finally { await fixture.cleanup(); }
    });
  }

  deliveryCase21('completes owned events once without exporting private payloads', async ({ db, where, d, event }) => {
    expect(await db.webhookDelivery.count({ where })).toBe(1);
    expect((await db.outboxEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('PROCESSED');
    expect(d.payload).toMatchObject({ eventId: event.id, organizationId: organizationA, version: 1 });
    expect(JSON.stringify(d.payload)).not.toContain('private');
  });

  deliveryCase21('sends one signed body under competing claims', async ({ send, sub, d, attempts }) => {
    const { createHmac } = await import('node:crypto');
    const sent: { body: Buffer; headers: Record<string, string> }[] = [];
    const post: Post21 = async (_url, body, headers) => { sent.push({ body, headers }); return 204; };
    expect((await Promise.all([send(post), send(post)])).sort()).toEqual(['DELIVERED', 'IDLE']);
    expect(sent).toHaveLength(1);
    const { headers, body } = sent[0];
    const expected = createHmac('sha256', sub.signingSecret)
      .update(headers['X-Warehouse-Timestamp'] + '.' + d.id + '.').update(body).digest('hex');
    expect(headers['X-Warehouse-Signature']).toBe('v1=' + expected);
    expect(headers['Idempotency-Key']).toBe(d.id);
    expect(await attempts()).toMatchObject([{ httpStatus: 204, errorCode: null }]);
  });

  deliveryCase21('keeps the same body and idempotency key after 503', async ({ send, update, d }) => {
    const sent: string[] = [];
    const post: Post21 = async (_url, body, h) => {
      sent.push(h['Idempotency-Key'] + body.toString());
      return sent.length === 1 ? 503 : 200;
    };
    expect(await send(post)).toBe('RETRY');
    expect(await send(post)).toBe('IDLE');
    await update({ nextAttemptAt: new Date(0) });
    expect(await send(post)).toBe('DELIVERED');
    expect(sent).toEqual(Array(2).fill(d.id + JSON.stringify(d.payload)));
  });

  deliveryCase21('stops after five transport errors', async ({ send, update, attempts }) => {
    for (let n = 1; n <= 5; n++) {
      await update({ nextAttemptAt: new Date(0) });
      expect(await send(async () => { throw new Error('test timeout'); })).toBe(n < 5 ? 'RETRY' : 'FAILED');
    }
    expect(await send(async () => 200)).toBe('IDLE');
    expect((await attempts()).map((a: { errorCode: string | null }) => a.errorCode)).toEqual(Array(5).fill('TRANSPORT'));
  });

  deliveryCase21('rejects late completion after lease recovery', async ({ send, update, attempts }) => {
    const result = await send(async () => {
      await update({ lockedUntil: new Date(0) });
      await send(async () => 200);
      return 500;
    });
    expect(result).toBe('STALE');
    expect(await attempts()).toMatchObject([{ errorCode: 'LEASE_EXPIRED' }, { httpStatus: 200 }]);
  });

  deliveryCase21('cancels paused subscriptions before sending', async ({ f, sub, db, d, send, attempts }) => {
    await f.patch(sub.id, 'state', { isActive: false }).expect(200);
    expect(await send(async () => 200)).toBe('IDLE');
    expect(await attempts()).toHaveLength(0);
    expect((await db.webhookDelivery.findUniqueOrThrow({ where: { id: d.id } })).status).toBe('CANCELLED');
  });

  deliveryCase21('treats a redirect as permanent failure', async ({ send, attempts }) => {
    expect(await send(async () => 302)).toBe('FAILED');
    expect(await attempts()).toMatchObject([{ errorCode: 'HTTP_302' }]);
  });

  it('webhook delivery rejects non-public or mixed DNS answers', async () => {
    const modulePath = '../dist/integrations/webhook.transport.js';
    const { selectAddress } = await import(modulePath);
    const ip = '93.184.216.34';
    expect(selectAddress([ip])).toBe(ip);
    for (const other of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '::1', '192.168.5.1', '100.64.0.1']) {
      expect(() => selectAddress([ip, other])).toThrow();
    }
    expect(() => selectAddress([])).toThrow();
  });

  for (const resource22 of ['customers', 'suppliers'] as const) {
    const customer = resource22 === 'customers';
    const addressField = customer ? 'shippingAddress' : 'address';
    const countField = customer ? 'salesOrders' : 'purchaseOrders';
    const data = { code: 'PRIV-22', name: 'Contact fixture', contactName: 'Sample Contact',
      email: 'sample@example.com', phone: '+48 000 321 098', [addressField]: 'Example street 22' };
    async function fixture22() {
      const db = await getPrisma();
      const auth = 'Bearer ' + tokenA;
      const http = () => request(app.getHttpServer());
      const me = await http().get('/auth/me').set('Authorization', auth).expect(200);
      const org = await db.organization.create({ data: {
        name: 'Contact test', slug: 'privacy-' + randomUUID(),
        memberships: { create: { userId: me.body.id, role: 'OWNER' } },
      } });
      const url = '/organizations/' + org.id + '/' + resource22;
      const list = () => http().get(url).set('Authorization', auth);
      const create = (body: object) => http().post(url).set('Authorization', auth).send(body);
      const patch = (id: string, body: object) => http().patch(url + '/' + id).set('Authorization', auth).send(body);
      const role = (value: 'ADMIN' | 'MANAGER' | 'WORKER') => db.membership.update({
        where: { userId_organizationId: { userId: me.body.id, organizationId: org.id } }, data: { role: value },
      });
      const cleanup = async () => {
        if (customer) await db.customer.deleteMany({ where: { organizationId: org.id } });
        else await db.supplier.deleteMany({ where: { organizationId: org.id } });
        await db.organization.delete({ where: { id: org.id } });
      };
      return { list, create, patch, role, cleanup, org, http, auth };
    }

    function contactCase22(title: string, run: (f: Awaited<ReturnType<typeof fixture22>>) => Promise<void>) {
      it('contact protection ' + resource22 + ' ' + title, async () => {
        const f = await fixture22();
        try { await run(f); } finally { await f.cleanup(); }
      });
    }

    contactCase22('keeps authorized reads and write responses scoped', async f => {
      const res = await f.create(data).expect(201);
      expect(res.body).toMatchObject({ ...data, organizationId: f.org.id });
      const changed = await f.patch(res.body.id, { phone: '123456789' }).expect(200);
      expect(changed.body.phone).toBe('123456789');
      for (const role of ['ADMIN', 'MANAGER'] as const) {
        await f.role(role);
        const result = await f.list().expect(200);
        expect(result.body[0]).toMatchObject({ ...data, phone: '123456789' });
      }
    });

    contactCase22('masks all restricted fields after a role change', async f => {
      const res = await f.create(data).expect(201);
      expect((await f.list().expect(200)).body[0].phone).toBe(data.phone);
      await f.role('WORKER');
      const result = await f.list().expect(200);
      expect(result.body).toHaveLength(1);
      expect(result.headers['cache-control']).toContain('no-store');
      expect(result.body[0]).toEqual({
        id: res.body.id, code: data.code, name: data.name, isActive: true,
        contactName: '***', email: '***', phone: '***98', [addressField]: '***',
        createdAt: expect.any(String), updatedAt: expect.any(String), _count: { [countField]: 0 },
      });
      for (const raw of [data.contactName, data.email, data.phone, 'Example street 22']) {
        expect(result.text.includes(raw)).toBe(false);
      }
    });

    contactCase22('keeps nulls and hides short numbers', async f => {
      await f.create({ code: data.code, name: data.name, phone: '12' }).expect(201);
      await f.role('WORKER');
      expect((await f.list().expect(200)).body[0]).toMatchObject({
        contactName: null, email: null, phone: '***', [addressField]: null,
      });
    });

    contactCase22('denies worker writes and preserves stored values', async f => {
      const res = await f.create(data).expect(201);
      await f.role('WORKER');
      await f.patch(res.body.id, { phone: '0000000' }).expect(403);
      await f.create({ ...data, code: 'SECOND' }).expect(403);
      await f.role('MANAGER');
      expect((await f.list().expect(200)).body).toHaveLength(1);
      expect((await f.list().expect(200)).body[0]).toMatchObject(data);
    });

    contactCase22('rejects masked writes atomically', async f => {
      await f.create({ ...data, contactName: '***' }).expect(400);
      const res = await f.create(data).expect(201);
      await f.patch(res.body.id, { phone: ' ***98 ', name: 'Changed' }).expect(400);
      await f.patch(res.body.id, { [addressField]: '***' }).expect(400);
      expect((await f.list().expect(200)).body[0]).toMatchObject(data);
    });

    contactCase22('rejects anonymous and unrelated organization access', async f => {
      const res = await f.create(data).expect(201);
      const url = '/organizations/' + f.org.id + '/' + resource22;
      await f.http().get(url).expect(401);
      const foreign = '/organizations/' + randomUUID() + '/' + resource22;
      await f.http().get(foreign).set('Authorization', f.auth).expect(403);
      await f.http().patch('/organizations/' + organizationA + '/' + resource22 + '/' + res.body.id)
        .set('Authorization', f.auth).send({ name: 'Unauthorized' }).expect(404);
      expect((await f.list().expect(200)).body[0]).toMatchObject(data);
    });
  }

  for (const kind22 of ['sales', 'purchase'] as const) {
    const sale = kind22 === 'sales';
    const history = sale ? 'fulfillments' : 'receipts';
    const actor = sale ? 'fulfilledBy' : 'receivedBy';
    const privateNote = 'Restricted order note 22';
    const eventNote = 'Restricted event note 22';
    const address = 'Restricted delivery street 22';
    const snapshot = 'Former customer name 22';

    async function withOrder22(run: (args: {
      read: (detail: boolean, status?: number, orgOverride?: string) => Promise<{ body: any; text: string; cache: string }>;
      role: (role: 'ADMIN' | 'MANAGER' | 'WORKER') => Promise<void>;
      email: string;
    }) => Promise<void>) {
      const db = await getPrisma();
      const http = () => request(app.getHttpServer());
      const auth = 'Bearer ' + tokenA;
      const me = (await http().get('/auth/me').set('Authorization', auth).expect(200)).body;
      const org = await db.organization.create({ data: {
        name: 'Order privacy', slug: 'order-privacy-' + randomUUID(),
        memberships: { create: { userId: me.id, role: 'OWNER' } },
      } });
      const organizationId = org.id;
      const id = randomUUID();
      try {
        const warehouse = await db.warehouse.create({ data: { organizationId, name: 'Test warehouse', code: 'WH22' } });
        const warehouseId = warehouse.id;
        const party = { organizationId, code: 'CO22', name: 'Business label' };
        const order = { id, organizationId, number: 'PRIV-22', warehouseId, currency: 'PLN', note: privateNote };
        if (sale) {
          const customer = await db.customer.create({ data: party });
          await db.salesOrder.create({ data: { ...order, customerId: customer.id,
            shippingAddressSnapshot: address, customerNameSnapshot: snapshot } });
          await db.salesFulfillment.create({ data: { warehouseId, salesOrderId: id, fulfilledById: me.id, note: eventNote } });
        } else {
          const supplier = await db.supplier.create({ data: party });
          await db.purchaseOrder.create({ data: { ...order, supplierId: supplier.id } });
          await db.purchaseReceipt.create({ data: { warehouseId, purchaseOrderId: id, receivedById: me.id, note: eventNote } });
        }
        const read = async (detail: boolean, status = 200, scope = organizationId) => {
          const url = '/organizations/' + scope + '/' + kind22 + '-orders' + (detail ? '/' + id : '');
          const response = await http().get(url).set('Authorization', auth).expect(status);
          return { body: response.body, text: response.text, cache: String(response.headers["cache-control"]) };
        };
        const role = async (value: 'ADMIN' | 'MANAGER' | 'WORKER') => {
          await db.membership.update({ where: { userId_organizationId: { userId: me.id, organizationId } }, data: { role: value } });
        };
        const user = await db.user.findUniqueOrThrow({ where: { id: me.id }, select: { email: true } });
        await run({ read, role, email: user.email });
      } finally {
        if (sale) {
          await db.salesFulfillment.deleteMany({ where: { salesOrderId: id } });
          await db.salesOrder.deleteMany({ where: { organizationId, id } });
          await db.customer.deleteMany({ where: { organizationId } });
        } else {
          await db.purchaseReceipt.deleteMany({ where: { purchaseOrderId: id } });
          await db.purchaseOrder.deleteMany({ where: { organizationId, id } });
          await db.supplier.deleteMany({ where: { organizationId } });
        }
        await db.warehouse.deleteMany({ where: { organizationId } });
        await db.organization.delete({ where: { id: organizationId } });
      }
    }

    const title = 'order privacy ' + kind22 + ' ';
    it(title + 'keeps permitted fields for owners', () => withOrder22(async ({ read, email }) => {
      const result = await read(true);
      expect(result.cache).toContain('no-store');
      expect(result.body.note).toBe(privateNote);
      expect(result.body[history][0].note).toBe(eventNote);
      expect(result.body[history][0][actor].email).toBe(email);
      if (sale) expect(result.body.shippingAddressSnapshot).toBe(address);
    }));

    it(title + 'limits worker list fields', () => withOrder22(async ({ read, role }) => {
      await role('WORKER');
      const result = await read(false);
      expect(result.cache).toContain('no-store');
      expect(result.body).toHaveLength(1);
      expect(result.body[0]).toMatchObject({ number: 'PRIV-22', note: null, _count: { [history]: 1 } });
      if (sale) expect(result.body[0].customerNameSnapshot).toBe('***');
      expect(result.text).not.toContain(privateNote);
    }));

    it(title + 'hides nested notes and staff identities on detail', () => withOrder22(async ({ read, role, email }) => {
      await role('WORKER');
      const result = await read(true);
      expect(result.body.note).toBe(null);
      expect(result.body[history][0]).toMatchObject({ note: null, [actor]: null, id: expect.any(String) });
      expect(result.body[sale ? 'customer' : 'supplier'].code).toBe('CO22');
      if (sale) expect(result.body.shippingAddressSnapshot).toBe(null);
      for (const value of [email, privateNote, eventNote, address, snapshot]) expect(result.text.includes(value)).toBe(false);
    }));

    it(title + 'rechecks role without modifying the stored order', () => withOrder22(async ({ read, role }) => {
      await role('ADMIN');
      expect((await read(false)).body[0].note).toBe(privateNote);
      await role('WORKER');
      expect((await read(true)).body.note).toBe(null);
      await role('MANAGER');
      expect((await read(true)).body[history][0].note).toBe(eventNote);
    }));

    it(title + 'isolates records across organizations', () => withOrder22(async ({ read }) => {
      await read(true, 404, organizationA);
      await read(false, 403, randomUUID());
    }));
  }

  it('safe HTTP diagnostics do not return user-supplied request ids as log ids', async () => {
    const res = await request(app.getHttpServer()).get('/auth/me')
      .set('Authorization', 'Bearer ' + tokenA).set('X-Request-Id', 'client-test-2222').expect(200);
    expect(res.headers['x-request-id']).toBe('client-test-2222');
    expect(res.headers['x-diagnostic-id']).toMatch(/^[a-f0-9-]{36}$/);
    expect(res.headers['x-diagnostic-id']).not.toBe('client-test-2222');
  });

  it('safe HTTP validation avoids reflecting arbitrary input keys', async () => {
    const res = await request(app.getHttpServer()).post('/organizations/' + organizationA + '/customers')
      .set('Authorization', 'Bearer ' + tokenA)
      .send({ name: 'Validation', code: 'SAFE22', private_marker_22: 'private_value_22' }).expect(400);
    expect(res.text.includes('private_marker_22')).toBe(false);
    expect(res.text.includes('private_value_22')).toBe(false);
    expect(res.body.statusCode).toBe(400);
  });

  it('safe audit projection protects legacy metadata and actor details', async () => {
    const db = await getPrisma();
    const auth = 'Bearer ' + tokenA;
    const me = await request(app.getHttpServer()).get('/auth/me').set('Authorization', auth).expect(200);
    const action = 'PRIVACY_TEST_' + randomUUID();
    const row = await db.auditLog.create({ data: {
      organizationId: organizationA, actorUserId: me.body.id, entityType: 'SalesOrder', action,
      metadata: { note: 'legacy_private_marker', items: [{ quantity: '4', secret: 'legacy_private_marker' }] },
    } });
    try {
      const result = await request(app.getHttpServer()).get('/organizations/' + organizationA + '/audit-logs')
        .query({ action }).set('Authorization', auth).expect(200);
      expect(result.body.items).toHaveLength(1);
      expect(result.body.items[0].metadata).toEqual({ items: [{ quantity: '4' }] });
      expect(result.body.items[0].actorUser).toEqual({ id: me.body.id, firstName: '***', lastName: '***', email: '***' });
      expect(result.text.includes('legacy_private_marker')).toBe(false);
      const stored = await db.auditLog.findUniqueOrThrow({ where: { id: row.id } });
      expect(JSON.stringify(stored.metadata).includes('legacy_private_marker')).toBe(true);
    } finally { await db.auditLog.delete({ where: { id: row.id } }); }
  });

  it('safe audit creation excludes private fields before persistence', async () => {
    const modulePath = '../dist/audit/audit-log.js';
    const { createAuditLogData } = await import(modulePath);
    const data = createAuditLogData({ organizationId: organizationA, actorUserId: null,
      action: 'SALES_ORDER_CREATED', entityType: 'SalesOrder',
      metadata: { status: 'DRAFT', note: 'private', token: 'private', quantity: '1' } });
    expect(data.metadata).toEqual({ status: 'DRAFT', quantity: '1' });
  });

  describe('Report and job privacy', () => {
    async function jobContext225() {
      const db = await getPrisma();
      const auth = 'Bearer ' + tokenA;
      const server = app.getHttpServer();
      const me = await request(server).get('/auth/me').set('Authorization', auth).expect(200);
      const userId = me.body.id as string;
      const org = await db.organization.create({ data: {
        name: 'Report test', slug: 'jobs-' + randomUUID(),
        memberships: { create: { userId, role: 'OWNER' } },
      } });
      const organizationId = org.id;
      const get = (path: string, tenant = organizationId) => request(server)
        .get('/organizations/' + tenant + path).set('Authorization', auth);
      const cleanup = async () => {
        await db.dataJobError.deleteMany({ where: { dataJob: { organizationId } } });
        await db.dataJob.deleteMany({ where: { organizationId } });
        await db.outboxEvent.deleteMany({ where: { organizationId } });
        await db.auditLog.deleteMany({ where: { organizationId } });
        await db.organization.delete({ where: { id: organizationId } });
      };
      return { db, userId, organizationId, get, cleanup };
    }

    async function completedJob225(ctx: Awaited<ReturnType<typeof jobContext225>>, isImport: boolean) {
      const { db, organizationId, userId } = ctx;
      const id = randomUUID();
      const startedAt = new Date();
      const where = { id };
      // Keep pending rows invisible to other workers until the fixture is complete.
      await db.$transaction([
        db.dataJob.create({ data: {
          id, organizationId, createdById: userId,
          type: isImport ? 'PRODUCT_IMPORT' : 'PRODUCT_EXPORT',
          ...(isImport ? { inputFileName: 'hidden225.csv', inputText: 'sku,name,category,description,isActive\nTEST,Test,Test,,invalid' } : {}),
        } }),
        db.dataJob.update({ where, data: {
          status: 'PROCESSING', attempts: 1, startedAt, lockedAt: startedAt, lockedBy: 'test-' + id,
        } }),
        ...(isImport ? [db.dataJobError.create({ data: {
          dataJobId: id, rowNumber: 2, code: 'INVALID_IS_ACTIVE', message: 'hidden225', rowData: { sku: 'hidden225' },
        } })] : []),
        db.dataJob.update({ where, data: {
          completedAt: new Date(), lockedAt: null, lockedBy: null, totalRows: 1, processedRows: 1,
          ...(isImport
            ? { status: 'FAILED' as const, inputText: null, successfulRows: 0, failedRows: 1, lastError: 'hidden225' }
            : { status: 'SUCCEEDED' as const, successfulRows: 1, failedRows: 0, outputFileName: 'products-test.csv',
                outputText: 'sku,name\r\nTEST,Test\r\n' }),
        } }),
      ]);
      return { id };
    }

    it('masks dashboard actors without dropping the event', async () => {
      const { db, userId, organizationId, get, cleanup } = await jobContext225();
      try {
        const row = await db.auditLog.create({ data: {
          organizationId, actorUserId: userId, action: 'REPORT_TEST', entityType: 'Report',
          metadata: { note: 'hidden225' },
        } });
        const response = await get('/dashboard').expect(200);
        expect(response.body.recentAudit).toContainEqual(expect.objectContaining({
          id: row.id, actorUser: { id: userId, email: '***', firstName: '***', lastName: '***' },
        }));
        expect(response.text.includes('hidden225')).toBe(false);
      } finally { await cleanup(); }
    });

    it('removes private import content from both job views', async () => {
      const ctx = await jobContext225();
      const { get, cleanup } = ctx;
      try {
        const job = await completedJob225(ctx, true);
        const list = await get('/data-jobs').expect(200);
        const detail = await get('/data-jobs/' + job.id).expect(200);
        expect(list.body.items[0].id).toBe(job.id);
        expect(detail.body.createdBy.email).toBe('***');
        expect(detail.body.outputText).toBeNull();
        expect(detail.body.errors[0]).toMatchObject({ rowNumber: 2, code: 'INVALID_IS_ACTIVE', rowData: null });
        expect((list.text + detail.text).includes('hidden225')).toBe(false);
      } finally { await cleanup(); }
    });

    it('keeps completed CSV output scoped to the tenant and permitted roles', async () => {
      const ctx = await jobContext225();
      const { db, userId, organizationId, get, cleanup } = ctx;
      try {
        const job = await completedJob225(ctx, false);
        const path = '/data-jobs/' + job.id;
        expect((await get(path).expect(200)).body.outputText).toBe('sku,name\r\nTEST,Test\r\n');
        await get(path, organizationA).expect(404);
        await db.membership.update({ where: { userId_organizationId: { userId, organizationId } }, data: { role: 'WORKER' } });
        await get(path).expect(403);
        await get('/data-jobs').expect(403);
        await get('/background-jobs/outbox').expect(403);
      } finally { await cleanup(); }
    });

    it('hides outbox payload, lock owner and exception text without changing storage', async () => {
      const { db, organizationId, get, cleanup } = await jobContext225();
      try {
        const row = await db.outboxEvent.create({ data: {
          organizationId, eventType: 'TEST', aggregateType: 'Test', status: 'DEAD_LETTER',
          lockedBy: 'hidden225', lastError: 'hidden225', payload: { email: 'hidden225' },
        } });
        const path = '/background-jobs/outbox';
        const list = await get(path).expect(200);
        const detail = await get(path + '/' + row.id).expect(200);
        expect(list.body.items[0].id).toBe(row.id);
        expect(detail.body.payload).toEqual({});
        expect((list.text + detail.text).includes('hidden225')).toBe(false);
        await get(path + '/' + row.id, organizationA).expect(404);
        const stored = await db.outboxEvent.findUniqueOrThrow({ where: { id: row.id } });
        expect(stored.payload).toEqual({ email: 'hidden225' });
      } finally { await cleanup(); }
    });
  });

  it('reports liveness', async () => {
    await request(app.getHttpServer())
      .get('/health/live')
      .expect(200);
  });

  it('reports database readiness', async () => {
    const result = await request(app.getHttpServer())
      .get('/health/ready')
      .expect(200);

    expect(result.body.status).toBe('ok');
    expect(result.body.checks.database).toBe('up');
  });

  it('rejects unauthenticated access', async () => {
    await request(app.getHttpServer())
      .get('/auth/me')
      .expect(401);
  });

  it('accepts a valid access token', async () => {
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
  });

  it('rejects invalid login credentials', async () => {
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({
        email: `${randomUUID()}@example.com`,
        password: randomBytes(24).toString('hex'),
      })
      .expect(401);
  });

  it('rejects unexpected request properties', async () => {
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({
        email: 'validation@example.com',
        password: 'validation-test-password',
        unexpectedProperty: true,
      })
      .expect(400);
  });

  it('allows an owner to access their data jobs', async () => {
    await request(app.getHttpServer())
      .get(`/organizations/${organizationA}/data-jobs`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
  });

  it('rejects access to another organization', async () => {
    const result = await request(app.getHttpServer())
      .get(`/organizations/${organizationB}/data-jobs`)
      .set('Authorization', `Bearer ${tokenA}`);

    expect([403, 404]).toContain(result.status);
  });

  it('enforces tenant isolation in both directions', async () => {
    const result = await request(app.getHttpServer())
      .get(`/organizations/${organizationA}/data-jobs`)
      .set('Authorization', `Bearer ${tokenB}`);

    expect([403, 404]).toContain(result.status);
  });

  // Step 14 business integration tests

  async function inbound19() {
    const { supplier, warehouse, product } = await createBusinessFixture();
    const units = '/products/' + product.id + '/units';
    await postAsOwner(units, { baseCode: 'EA' }).expect(201);
    const pack = (await postAsOwner(units + '/packages',
      { code: 'CASE', version: 0, wholeOnly: true, basePerUnit: '12' }).expect(201)).body.packages[0];
    const po = (await postAsOwner('/purchase-orders',
      { supplierId: supplier.id, warehouseId: warehouse.id, currency: 'PLN' }).expect(201)).body;
    const path = '/purchase-orders/' + po.id;
    const item = { productId: product.id, packageCode: 'CASE', orderedQuantity: '2', unitCost: '30.00' };
    const direct = '/warehouses/' + warehouse.id + '/inventory/receipts';
    return { product, warehouse, units, pack, path, item, direct };
  }

  it('inbound units preserve the price and original case after deactivation', async () => {
    const { path, item, pack, units } = await inbound19();
    const row = (await postAsOwner(path + '/items', item).expect(201)).body;
    expect(row).toMatchObject({ orderedQuantity: '24', unitCost: '2.5', packageSnapshot: { code: 'CASE', basePerUnit: '12' } });
    await postAsOwner(path + '/submit').expect(201);
    await request(app.getHttpServer()).patch('/organizations/' + organizationA + units + '/packages/' + pack.id)
      .set('Authorization', 'Bearer ' + tokenA).send({ version: 1, wholeOnly: true, basePerUnit: '8', isActive: false }).expect(200);
    const line = { purchaseOrderItemId: row.id, packageCode: 'CASE', quantity: '1' };
    const receive = (input: object) => postAsOwner(path + '/receipts', { items: [input] });
    await receive({ ...line, packageCode: 'OTHER' }).expect(400);
    expect((await receive(line).expect(201)).body.status).toBe('PARTIALLY_RECEIVED');
    expect((await getAsOwner(path).expect(200)).body.items[0].receivedQuantity).toBe('12');
    await receive({ ...line, quantity: '2' }).expect(409);
    expect((await receive(line).expect(201)).body.status).toBe('RECEIVED');
  });

  it('inbound units reject invalid cost and package requests without creating a line', async () => {
    const { path, item } = await inbound19();
    for (const patch of [{ unitCost: '10' }, { orderedQuantity: '1.5' }, { packageCode: 'BOX' }, { packageCode: null }]) {
      await postAsOwner(path + '/items', { ...item, ...patch }).expect(400);
    }
    expect((await getAsOwner(path).expect(200)).body.items).toHaveLength(0);
  });

  it('inbound units count exact serials in base units for a named lot', async () => {
    const { product, direct, warehouse } = await inbound19();
    const lot = (await postAsOwner('/products/' + product.id + '/lots', { code: 'CASE-A' }).expect(201)).body;
    const input = { productId: product.id, packageCode: 'CASE', quantity: '1', lotId: lot.id };
    await postAsOwner(direct, { ...input, serialNumbers: ['ONLY-ONE'] }).expect(400);
    const db = await getPrisma();
    const where = { productId: product.id, warehouseId: warehouse.id };
    expect(await db.inventory.count({ where })).toBe(0);
    const serialNumbers = Array.from({ length: 12 }, () => randomUUID());
    await postAsOwner(direct, { ...input, serialNumbers }).expect(201);
    expect(await db.productSerial.count({ where: { ...where, lotId: lot.id } })).toBe(12);
    expect((await db.inventory.findFirstOrThrow({ where })).quantity.toString()).toBe('12');
  });

  it('inbound units isolate package codes by product and reject partial cases', async () => {
    const { product, direct } = await inbound19();
    const other = await createBusinessFixture();
    await postAsOwner(direct, { productId: other.product.id, quantity: '1', packageCode: 'CASE' }).expect(400);
    await postAsOwner(direct, { productId: product.id, quantity: '0.5', packageCode: 'CASE' }).expect(400);
  });

  it('inbound units serialize receipts competing for the last cases', async () => {
    const { path, item } = await inbound19();
    const row = (await postAsOwner(path + '/items', item).expect(201)).body;
    await postAsOwner(path + '/submit').expect(201);
    const receive = () => postAsOwner(path + '/receipts', {
      items: [{ purchaseOrderItemId: row.id, packageCode: 'CASE', quantity: '2' }],
    });
    const results = await Promise.all([receive(), receive()]);
    expect(results.map(r => r.status).sort()).toEqual([201, 409]);
    expect((await getAsOwner(path).expect(200)).body.items[0].receivedQuantity).toBe('24');
  });

  async function outbound19(f: Awaited<ReturnType<typeof createBusinessFixture>>) {
    const units = '/products/' + f.product.id + '/units';
    await postAsOwner(units, { baseCode: 'EA' }).expect(201);
    const pack = (await postAsOwner(units + '/packages',
      { code: 'BOX', basePerUnit: '3', wholeOnly: true, version: 0 }).expect(201)).body.packages[0];
    const so = (await postAsOwner('/sales-orders', {
      warehouseId: f.warehouse.id, customerId: f.customer.id, currency: 'PLN',
    }).expect(201)).body;
    const base = '/sales-orders/' + so.id;
    const data = { productId: f.product.id, packageCode: 'BOX', orderedQuantity: '1', unitPrice: '15.00' };
    async function confirm() {
      const row = (await postAsOwner(base + '/items', data).expect(201)).body;
      expect(row).toMatchObject({ orderedQuantity: '3', unitPrice: '5', packageSnapshot: { code: 'BOX', basePerUnit: '3' } });
      await postAsOwner(base + '/confirm').expect(201);
      return { salesOrderItemId: row.id as string, packageCode: 'BOX', quantity: '1' };
    }
    return { base, units, data, pack, confirm };
  }

  it('outbound units use the order snapshot after a package change and never convert base amounts twice', async () => {
    const f = await createBusinessFixture();
    const order = await outbound19(f);
    await postAsOwner('/warehouses/' + f.warehouse.id + '/inventory/receipts', {
      productId: f.product.id, quantity: '6',
    }).expect(201);
    const line = await order.confirm();
    await request(app.getHttpServer()).patch('/organizations/' + organizationA + order.units + '/packages/' + order.pack.id)
      .set('Authorization', 'Bearer ' + tokenA).send({ version: 1, wholeOnly: true, basePerUnit: '6', isActive: false }).expect(200);
    await postAsOwner(order.base + '/reservations', { items: [{ ...line, packageCode: 'CASE' }] }).expect(400);
    await postAsOwner(order.base + '/reservations', { items: [line] }).expect(201);
    expect((await getAsOwner(order.base).expect(200)).body.items[0].reservedQuantity).toBe('3');
    await postAsOwner(order.base + '/fulfillments', { items: [{ salesOrderItemId: line.salesOrderItemId, quantity: '3' }] }).expect(201);
    expect(Number((await readInventory(f.warehouse.id, f.product.id, 'locations')).quantity)).toBe(3);
  });

  it('outbound units reject unknown packages, partial boxes and nonrepresentable unit prices', async () => {
    const order = await outbound19(await createBusinessFixture());
    for (const patch of [{ unitPrice: '10' }, { orderedQuantity: '0.5' }, { packageCode: 'WRONG' }, { packageCode: null }]) {
      await postAsOwner(order.base + '/items', { ...order.data, ...patch }).expect(400);
    }
    expect((await getAsOwner(order.base).expect(200)).body.items).toHaveLength(0);
  });

  it('outbound units apply FEFO across lots for one box', async () => {
    const f = await createBusinessFixture();
    const { base, confirm } = await outbound19(f);
    const bin = await createFlowLocation(f.warehouse.id, 'U-FEFO', 'STORAGE');
    const early = await createFefoLot(f, bin, 'U-EARLY', '2', '2090-01-01');
    const late = await createFefoLot(f, bin, 'U-LATE', '5', '2091-01-01');
    const line = await confirm();
    await postAsOwner(base + '/reservations', { items: [{ ...line, fefo: true }] }).expect(201);
    const db = await getPrisma();
    const rows = await db.salesLotAllocation.findMany({ where: { salesOrderItemId: line.salesOrderItemId } });
    expect(rows.map(r => [r.lotId, r.quantity.toString()])).toEqual(expect.arrayContaining([[early, '2'], [late, '1']]));
  });

  it('outbound units pick pack stage and ship exactly three serialized units in one box', async () => {
    const { fixture, bin, pick, pack, ship, lotId } = await serialOrderFixture(true);
    const { base, confirm } = await outbound19(fixture);
    const line = { ...await confirm(), lotId, serialNumbers: ['SO-001', 'SO-002', 'SO-003'] };
    await postAsOwner(base + '/reservations', { items: [{ ...line, locationId: bin, serialNumbers: ['SO-001'] }] }).expect(400);
    await postAsOwner(base + '/reservations', { items: [{ ...line, locationId: bin }] }).expect(201);
    for (const [step, fromLocationId, toLocationId] of [['picks', bin, pick], ['packs', pick, pack], ['shipping-staging', pack, ship]]) {
      await postAsOwner(base + '/' + step, { ...line, fromLocationId, toLocationId }).expect(201);
    }
    await postAsOwner(base + '/shipments', { items: [line] }).expect(201);
    const db = await getPrisma();
    expect(await db.productSerial.count({ where: { productId: fixture.product.id, status: 'SHIPPED' } })).toBe(3);
  });

  it('outbound units convert issues, signed adjustments and transfers exactly once', async () => {
    const f = await createBusinessFixture();
    const other = await createBusinessFixture();
    await outbound19(f);
    const root = '/warehouses/' + f.warehouse.id + '/inventory/';
    const data = { productId: f.product.id, packageCode: 'BOX' };
    await postAsOwner(root + 'receipts', { ...data, quantity: '4' }).expect(201);
    await postAsOwner(root + 'issues', { ...data, quantity: '1' }).expect(201);
    await postAsOwner(root + 'adjustments', { ...data, delta: '-1', note: 'Outbound box correction' }).expect(201);
    await postAsOwner('/inventory/transfers', { ...data, fromWarehouseId: f.warehouse.id, toWarehouseId: other.warehouse.id, quantity: '1' }).expect(201);
    for (const id of [f.warehouse.id, other.warehouse.id]) {
      expect(Number((await readInventory(id, f.product.id, 'locations')).quantity)).toBe(3);
    }
  });

  it('outbound units allow one competing reservation for the same box', async () => {
    const f = await createBusinessFixture();
    const order = await outbound19(f);
    await postAsOwner('/warehouses/' + f.warehouse.id + '/inventory/receipts', { productId: f.product.id, quantity: '6' }).expect(201);
    const line = await order.confirm();
    const reserve = () => postAsOwner(order.base + '/reservations', { items: [line] });
    const results = await Promise.all([reserve(), reserve()]);
    expect(results.map(r => r.status).sort()).toEqual([201, 409]);
    expect(Number((await readInventory(f.warehouse.id, f.product.id, 'locations')).reservedQuantity)).toBe(3);
  });

  async function unitFixture19() {
    const { product } = await createBusinessFixture();
    const path = '/products/' + product.id + '/units';
    await postAsOwner(path, { baseCode: 'EA' }).expect(201);
    const pack = { code: 'CASE', version: 0, wholeOnly: true, basePerUnit: '12' };
    return { product, path, pack };
  }

  it('unit profile creates a base and refuses a second definition', async () => {
    const { path } = await unitFixture19();
    await postAsOwner(path, { baseCode: 'KG' }).expect(409);
    expect((await getAsOwner(path).expect(200)).body).toMatchObject({ version: 0, baseCode: 'EA', packages: [] });
  });

  it('unit profile converts exact packages and preserves inventory', async () => {
    const { product, path, pack } = await unitFixture19();
    const db = await getPrisma();
    const where = { productId: product.id };
    const before = await db.inventory.findMany({ where });
    await postAsOwner(path + '/packages', pack).expect(201);
    const input = { code: 'CASE', quantity: '2', serialized: false };
    const response = await postAsOwner(path + '/preview', input).expect(200);
    expect(response.body).toMatchObject({ baseQuantity: '24', baseCode: 'EA', version: 1 });
    await postAsOwner(path + '/preview', { ...input, quantity: '0.5' }).expect(400);
    await postAsOwner(path + '/preview', { ...input, code: 'EA', serialized: true, quantity: '1.5' }).expect(400);
    expect(await db.inventory.findMany({ where })).toEqual(before);
  });

  it('unit profile refuses invalid requests and rolls back duplicates', async () => {
    const { path, pack } = await unitFixture19();
    const url = path + '/packages';
    for (const patch of [{ code: 'EA' }, { code: 'case' }, { basePerUnit: '0' },
      { basePerUnit: '0.0001' }, { basePerUnit: 'NaN' }, { organizationId: organizationB }]) {
      await postAsOwner(url, { ...pack, ...patch }).expect(400);
    }
    await postAsOwner(url, pack).expect(201);
    await postAsOwner(url, { ...pack, version: 1 }).expect(409);
    expect((await getAsOwner(path).expect(200)).body.version).toBe(1);
  });

  it('unit profile edits a package, rejects stale changes and disables conversion', async () => {
    const { path, pack } = await unitFixture19();
    const result = await postAsOwner(path + '/packages', pack).expect(201);
    const url = '/organizations/' + organizationA + path + '/packages/' + result.body.packages[0].id;
    const edit = (version: number, isActive: boolean) => request(app.getHttpServer())
      .patch(url).set('Authorization', 'Bearer ' + tokenA)
      .send({ version, basePerUnit: '8', wholeOnly: true, isActive });
    await edit(0, true).expect(409);
    await edit(1, true).expect(200);
    const preview = () => postAsOwner(path + '/preview', { code: 'CASE', quantity: '2', serialized: false });
    expect((await preview().expect(200)).body.baseQuantity).toBe('16');
    await edit(2, false).expect(200);
    await preview().expect(400);
  });

  it('unit profile isolates tenants and limits workers to read operations', async () => {
    const { path, pack } = await unitFixture19();
    const url = '/organizations/' + organizationA + path;
    const auth = 'Bearer ' + tokenB;
    const server = app.getHttpServer();
    await request(server).get(url).expect(401);
    await request(server).get(url).set('Authorization', auth).expect(403);
    await request(server).get('/organizations/' + organizationB + path).set('Authorization', auth).expect(404);
    const db = await getPrisma();
    const me = await request(server).get('/auth/me').set('Authorization', auth).expect(200);
    const userId = (me.body.user ?? me.body).id;
    await db.membership.create({ data: { userId, organizationId: organizationA, role: 'WORKER' } });
    try {
      await request(server).get(url).set('Authorization', auth).expect(200);
      await request(server).post(url + '/packages').set('Authorization', auth).send(pack).expect(403);
    } finally {
      await db.membership.delete({ where: { userId_organizationId: { userId, organizationId: organizationA } } });
    }
  });

  it('unit profile accepts one competing change with a single additional audit event', async () => {
    const { path, pack, product } = await unitFixture19();
    const results = await Promise.all(['CASE', 'PALLET'].map(code => postAsOwner(path + '/packages', { ...pack, code })));
    expect(results.map(r => r.status).sort()).toEqual([201, 409]);
    const db = await getPrisma();
    expect(await db.auditLog.count({ where: { organizationId: organizationA, entityId: product.id, action: 'UNIT_PROFILE_CHANGED' } })).toBe(2);
    expect((await getAsOwner(path).expect(200)).body.packages).toHaveLength(1);
  });

  async function getPrisma() {
    const { PrismaService } = await import(
      '../dist/prisma/prisma.service.js'
    );

    return app.get(PrismaService);
  }

  function postAsOwner(path: string, body?: object) {
    const operation = request(app.getHttpServer())
      .post('/organizations/' + organizationA + path)
      .set('Authorization', 'Bearer ' + tokenA);

    return body ? operation.send(body) : operation;
  }

  function getAsOwner(path: string) {
    return request(app.getHttpServer())
      .get('/organizations/' + organizationA + path)
      .set('Authorization', 'Bearer ' + tokenA);
  }

  async function createBusinessFixture() {
    const prisma = await getPrisma();

    const suffix = randomUUID();

    const category = await prisma.category.create({
      data: {
        organizationId: organizationA,
        name: 'E2E Category ' + suffix,
      },
    });

    const warehouse = await prisma.warehouse.create({
      data: {
        organizationId: organizationA,
        name: 'E2E Warehouse ' + suffix,
        code: 'WH-' + suffix,
      },
    });

    const supplier = await prisma.supplier.create({
      data: {
        organizationId: organizationA,
        name: 'E2E Supplier ' + suffix,
        code: 'SUP-' + suffix,
      },
    });

    const customer = await prisma.customer.create({
      data: {
        organizationId: organizationA,
        name: 'E2E Customer ' + suffix,
        code: 'CUS-' + suffix,
      },
    });

    const input = {
      categoryId: category.id,
      sku: 'E2E-' + suffix,
      name: 'E2E Product ' + suffix,
    };

    const productResponse = await postAsOwner(
      '/products',
      input,
    ).expect(201);

    expect(productResponse.body.id).toBeTruthy();

    return {
      category,
      warehouse,
      supplier,
      customer,
      product: productResponse.body,
      input,
    };
  }

  async function readInventory(
    warehouseId: string,
    productId: string,
    mode: 'unallocated' | 'locations' = 'unallocated',
  ) {
    const response = await getAsOwner(
      '/warehouses/' + warehouseId + '/inventory',
    ).expect(200);

    const item = response.body.items.find(
      (entry: { product: { id: string } }) =>
        entry.product.id === productId,
    );

    expect(item).toBeDefined();
    if (mode === 'unallocated') {
      await expectUnallocatedBalance(warehouseId, productId);
    } else {
      const prisma = await getPrisma();

      const aggregate = await prisma.inventory.findUniqueOrThrow({
        where: {
          warehouseId_productId: { warehouseId, productId },
        },
      });

      const rows = await prisma.locationInventory.findMany({
        where: { warehouseId, productId },
        include: { location: true },
      });

      expect(rows.length).toBeGreaterThan(0);

      expect(rows.filter(row =>
        row.location.code === '__SYSTEM_UNALLOCATED__'
      )).toHaveLength(1);

      let quantity = aggregate.quantity.mul(0);
      let reserved = aggregate.reservedQuantity.mul(0);

      for (const row of rows) {
        expect(row.quantity.gte(0)).toBe(true);
        expect(row.reservedQuantity.gte(0)).toBe(true);
        expect(row.reservedQuantity.lte(row.quantity)).toBe(true);

        quantity = quantity.plus(row.quantity);
        reserved = reserved.plus(row.reservedQuantity);
      }

      expect(quantity.eq(aggregate.quantity)).toBe(true);
      expect(reserved.eq(aggregate.reservedQuantity)).toBe(true);

      expect(aggregate.quantity.eq(item.quantity)).toBe(true);
      expect(aggregate.reservedQuantity.eq(item.reservedQuantity)).toBe(true);
    }

    return item;
  }

  it('creates products and enforces SKU and category isolation', async () => {
    const fixture = await createBusinessFixture();

    const list = await getAsOwner('/products')
      .expect(200);

    expect(list.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: fixture.product.id,
          sku: fixture.input.sku,
        }),
      ]),
    );

    expect(fixture.product.category.id)
      .toBe(fixture.category.id);

    expect(fixture.product.description).toBeNull();

    await postAsOwner(
      '/products',
      fixture.input,
    ).expect(409);

    const prisma = await getPrisma();

    const foreignCategory = await prisma.category.create({
      data: {
        organizationId: organizationB,
        name: 'Foreign ' + randomUUID(),
      },
    });

    await postAsOwner('/products', {
      categoryId: foreignCategory.id,
      sku: 'FOREIGN-' + randomUUID(),
      name: 'Rejected product',
    }).expect(404);
  });

  it('receives and issues stock without allowing negative inventory', async () => {
    const { warehouse, product } =
      await createBusinessFixture();

    const base =
      '/warehouses/' + warehouse.id + '/inventory';

    await postAsOwner(base + '/receipts', {
      productId: product.id,
      quantity: '10',
    }).expect(201);

    const received = await readInventory(
      warehouse.id,
      product.id,
    );

    expect(Number(received.quantity)).toBe(10);

    await postAsOwner(base + '/issues', {
      productId: product.id,
      quantity: '3',
    }).expect(201);

    await postAsOwner(base + '/issues', {
      productId: product.id,
      quantity: '8',
    }).expect(409);

    const remaining = await readInventory(
      warehouse.id,
      product.id,
    );

    expect(Number(remaining.quantity)).toBe(7);
    expect(Number(remaining.reservedQuantity)).toBe(0);
    expect(Number(remaining.availableQuantity)).toBe(7);
  });

  it('completes a purchase order and increases inventory', async () => {
    const { supplier, warehouse, product } =
      await createBusinessFixture();

    const created = await postAsOwner('/purchase-orders', {
      supplierId: supplier.id,
      warehouseId: warehouse.id,
      currency: 'PLN',
    }).expect(201);

    const base = '/purchase-orders/' + created.body.id;

    expect(created.body.status).toBe('DRAFT');

    const item = await postAsOwner(base + '/items', {
      productId: product.id,
      orderedQuantity: '5',
      unitCost: '12.50',
    }).expect(201);

    await postAsOwner(base + '/submit')
      .expect(201);

    const submitted = await getAsOwner(base)
      .expect(200);

    expect(submitted.body.status).toBe('SUBMITTED');

    await postAsOwner(base + '/receipts', {
      items: [
        {
          purchaseOrderItemId: item.body.id,
          quantity: '5',
        },
      ],
    }).expect(201);

    const completed = await getAsOwner(base)
      .expect(200);

    expect(completed.body.status).toBe('RECEIVED');

    const inventory = await readInventory(
      warehouse.id,
      product.id,
    );

    expect(Number(inventory.quantity)).toBe(5);
  });

  it('reserves and fulfills a sales order with correct inventory balances', async () => {
    const { customer, warehouse, product } =
      await createBusinessFixture();

    await postAsOwner(
      '/warehouses/' + warehouse.id + '/inventory/receipts',
      {
        productId: product.id,
        quantity: '10',
      },
    ).expect(201);

    const created = await postAsOwner('/sales-orders', {
      customerId: customer.id,
      warehouseId: warehouse.id,
      currency: 'PLN',
    }).expect(201);

    expect(created.body.status).toBe('DRAFT');

    const base = '/sales-orders/' + created.body.id;

    const item = await postAsOwner(base + '/items', {
      productId: product.id,
      orderedQuantity: '4',
      unitPrice: '20.00',
    }).expect(201);

    await postAsOwner(base + '/confirm')
      .expect(201);

    const confirmed = await getAsOwner(base)
      .expect(200);

    expect(confirmed.body.status).toBe('CONFIRMED');

    await postAsOwner(base + '/reservations', {
      items: [
        {
          salesOrderItemId: item.body.id,
          quantity: '4',
        },
      ],
    }).expect(201);

    const reserved = await readInventory(
      warehouse.id,
      product.id,
    );

    expect(Number(reserved.quantity)).toBe(10);
    expect(Number(reserved.reservedQuantity)).toBe(4);
    expect(Number(reserved.availableQuantity)).toBe(6);

    await postAsOwner(base + '/fulfillments', {
      items: [
        {
          salesOrderItemId: item.body.id,
          quantity: '4',
        },
      ],
    }).expect(201);

    const completed = await getAsOwner(base)
      .expect(200);

    expect(completed.body.status).toBe('FULFILLED');

    const remaining = await readInventory(
      warehouse.id,
      product.id,
    );

    expect(Number(remaining.quantity)).toBe(6);
    expect(Number(remaining.reservedQuantity)).toBe(0);
    expect(Number(remaining.availableQuantity)).toBe(6);
  });


  // Step 15 location and barcode integration tests
  it('creates, lists and renames a warehouse location and rejects duplicate codes', async () => {
    const { warehouse } = await createBusinessFixture();
    const path = '/warehouses/' + warehouse.id + '/locations';
    const input = { code: 'a-01', name: ' Rack A ', kind: 'STORAGE' };
    const created = await postAsOwner(path, input).expect(201);
    expect(created.body).toMatchObject({ warehouseId: warehouse.id, code: 'A-01', name: 'Rack A', kind: 'STORAGE', isActive: true });
    await postAsOwner(path, { ...input, code: 'A-01' }).expect(409);
    await postAsOwner(path, { ...input, code: 'B-01', name: '  ' }).expect(400);
    const list = await getAsOwner(path).expect(200);
    expect(list.body).toEqual([created.body]);
    const renamed = await request(app.getHttpServer())
      .patch('/organizations/' + organizationA + path + '/' + created.body.id)
      .set('Authorization', 'Bearer ' + tokenA).send({ name: 'Rack renamed' }).expect(200);
    expect(renamed.body.name).toBe('Rack renamed');
    expect(renamed.body.code).toBe('A-01');
    const prisma = await getPrisma();
    expect(await prisma.auditLog.count({ where: { organizationId: organizationA, entityId: created.body.id, action: { in: ['WAREHOUSE_LOCATION_CREATED', 'WAREHOUSE_LOCATION_RENAMED'] } } })).toBe(2);
  });

  it('isolates locations by tenant and warehouse and protects writes by role', async () => {
    const { warehouse } = await createBusinessFixture();
    const prisma = await getPrisma();
    const foreign = await prisma.warehouse.create({ data: { organizationId: organizationB, name: 'Foreign', code: 'WH-' + randomUUID() } });
    const path = '/warehouses/' + warehouse.id + '/locations';
    const input = { code: 'A-01', name: 'Rack A', kind: 'STORAGE' };
    const created = await postAsOwner(path, input).expect(201);
    await getAsOwner('/warehouses/' + foreign.id + '/locations').expect(404);
    await postAsOwner('/warehouses/' + foreign.id + '/locations', input).expect(404);
    await request(app.getHttpServer()).get('/organizations/' + organizationB + path)
      .set('Authorization', 'Bearer ' + tokenA).expect(403);
    const second = await createBusinessFixture();
    await request(app.getHttpServer()).patch('/organizations/' + organizationA + '/warehouses/' + second.warehouse.id + '/locations/' + created.body.id)
      .set('Authorization', 'Bearer ' + tokenA).send({ name: 'Wrong warehouse' }).expect(404);
    await postAsOwner('/warehouses/' + second.warehouse.id + '/locations', input).expect(201);
    const user = await request(app.getHttpServer()).get('/auth/me').set('Authorization', 'Bearer ' + tokenB).expect(200);
    const userId = (user.body.user ?? user.body).id;
    expect(userId).toBeTruthy();
    await prisma.membership.create({ data: { userId, organizationId: organizationA, role: 'WORKER' } });
    try {
      await request(app.getHttpServer()).get('/organizations/' + organizationA + path).set('Authorization', 'Bearer ' + tokenB).expect(200);
      await request(app.getHttpServer()).post('/organizations/' + organizationA + path).set('Authorization', 'Bearer ' + tokenB).send({ ...input, code: 'A-02' }).expect(403);
    } finally {
      await prisma.membership.delete({ where: { userId_organizationId: { userId, organizationId: organizationA } } });
    }
  });

  it('preserves barcode leading zeros and enforces organization-wide uniqueness', async () => {
    const { product } = await createBusinessFixture();
    const second = await createBusinessFixture();
    const path = '/products/' + product.id + '/barcodes';
    const value = '00' + randomUUID();
    const added = await postAsOwner(path, { value }).expect(201);
    expect(added.body).toMatchObject({ organizationId: organizationA, productId: product.id, value });
    await postAsOwner('/products/' + second.product.id + '/barcodes', { value }).expect(409);
    await postAsOwner(path, { value: '  ' }).expect(400);
    expect((await getAsOwner(path).expect(200)).body).toEqual([added.body]);
    const lookup = await getAsOwner('/product-barcodes/lookup?value=' + encodeURIComponent(value)).expect(200);
    expect(lookup.body.product).toMatchObject({ id: product.id, sku: product.sku });
    await request(app.getHttpServer()).get('/organizations/' + organizationB + '/product-barcodes/lookup?value=' + encodeURIComponent(value))
      .set('Authorization', 'Bearer ' + tokenB).expect(404);
    const prisma = await getPrisma();
    const category = await prisma.category.create({ data: { organizationId: organizationB, name: 'Barcode category ' + randomUUID() } });
    const foreign = await prisma.product.create({ data: { organizationId: organizationB, categoryId: category.id, sku: 'BC-' + randomUUID(), name: 'Foreign barcode product' } });
    await postAsOwner('/products/' + foreign.id + '/barcodes', { value }).expect(404);
    await request(app.getHttpServer()).post('/organizations/' + organizationB + '/products/' + foreign.id + '/barcodes')
      .set('Authorization', 'Bearer ' + tokenB).send({ value }).expect(201);
    const otherLookup = await request(app.getHttpServer()).get('/organizations/' + organizationB + '/product-barcodes/lookup?value=' + encodeURIComponent(value))
      .set('Authorization', 'Bearer ' + tokenB).expect(200);
    expect(otherLookup.body.product.id).toBe(foreign.id);
  });

  it('removes only the requested product barcode and records an audit event', async () => {
    const { product } = await createBusinessFixture();
    const second = await createBusinessFixture();
    const path = '/products/' + product.id + '/barcodes';
    const value = 'DELETE-' + randomUUID();
    const barcode = (await postAsOwner(path, { value }).expect(201)).body;
    const remove = (productId: string) => request(app.getHttpServer())
      .delete('/organizations/' + organizationA + '/products/' + productId + '/barcodes/' + barcode.id)
      .set('Authorization', 'Bearer ' + tokenA);
    await remove(second.product.id).expect(404);
    await getAsOwner('/product-barcodes/lookup?value=' + encodeURIComponent(value)).expect(200);
    await remove(product.id).expect(204);
    await getAsOwner('/product-barcodes/lookup?value=' + encodeURIComponent(value)).expect(404);
    expect((await getAsOwner(path).expect(200)).body).toEqual([]);
    const prisma = await getPrisma();
    expect(await prisma.auditLog.count({ where: { organizationId: organizationA, entityId: barcode.id, action: { in: ['PRODUCT_BARCODE_ADDED', 'PRODUCT_BARCODE_REMOVED'] } } })).toBe(2);
  });


  // Step 15 transitional location inventory integration
  async function expectUnallocatedBalance(warehouseId: string, productId: string) {
    const prisma = await getPrisma();
    const aggregate = await prisma.inventory.findUniqueOrThrow({
      where: { warehouseId_productId: { warehouseId, productId } },
    });
    const rows = await prisma.locationInventory.findMany({
      where: { warehouseId, productId },
      include: { location: true },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].location.code).toBe('__SYSTEM_UNALLOCATED__');
    expect(rows[0].quantity.eq(aggregate.quantity)).toBe(true);
    expect(rows[0].reservedQuantity.eq(aggregate.reservedQuantity)).toBe(true);
  }

  it('mirrors receipt, issue, adjustment and transfer into unallocated stock', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const destination = (await createBusinessFixture()).warehouse;
    const base = '/warehouses/' + warehouse.id + '/inventory';
    await postAsOwner(base + '/receipts', { productId: product.id, quantity: '10.125' }).expect(201);
    await expectUnallocatedBalance(warehouse.id, product.id);
    await postAsOwner(base + '/issues', { productId: product.id, quantity: '2.125' }).expect(201);
    await expectUnallocatedBalance(warehouse.id, product.id);
    await postAsOwner(base + '/adjustments', { productId: product.id, delta: '-1.000', note: 'E2E correction' }).expect(201);
    await expectUnallocatedBalance(warehouse.id, product.id);
    await postAsOwner('/inventory/transfers', { productId: product.id, fromWarehouseId: warehouse.id, toWarehouseId: destination.id, quantity: '3.250' }).expect(201);
    await expectUnallocatedBalance(warehouse.id, product.id);
    await expectUnallocatedBalance(destination.id, product.id);
    expect(Number((await readInventory(warehouse.id, product.id)).quantity)).toBe(3.75);
    expect(Number((await readInventory(destination.id, product.id)).quantity)).toBe(3.25);
    await postAsOwner(base + '/issues', { productId: product.id, quantity: '99' }).expect(409);
    await expectUnallocatedBalance(warehouse.id, product.id);
  });

  it('mirrors zero stock from reorder settings and releases cancelled sales reservations', async () => {
    const { warehouse, product, customer } = await createBusinessFixture();
    const base = '/warehouses/' + warehouse.id + '/inventory';
    await request(app.getHttpServer()).patch('/organizations/' + organizationA + base + '/' + product.id + '/reorder-point')
      .set('Authorization', 'Bearer ' + tokenA).send({ reorderPoint: '5' }).expect(200);
    await expectUnallocatedBalance(warehouse.id, product.id);
    await postAsOwner(base + '/receipts', { productId: product.id, quantity: '10' }).expect(201);
    const order = await postAsOwner('/sales-orders', { customerId: customer.id, warehouseId: warehouse.id, currency: 'PLN' }).expect(201);
    const path = '/sales-orders/' + order.body.id;
    const item = await postAsOwner(path + '/items', { productId: product.id, orderedQuantity: '4', unitPrice: '20.00' }).expect(201);
    await postAsOwner(path + '/confirm').expect(201);
    await postAsOwner(path + '/reservations', { items: [{ salesOrderItemId: item.body.id, quantity: '4' }] }).expect(201);
    await expectUnallocatedBalance(warehouse.id, product.id);
    expect(Number((await readInventory(warehouse.id, product.id)).reservedQuantity)).toBe(4);
    await postAsOwner(path + '/cancel').expect(201);
    await expectUnallocatedBalance(warehouse.id, product.id);
    const remaining = await readInventory(warehouse.id, product.id);
    expect(Number(remaining.quantity)).toBe(10);
    expect(Number(remaining.reservedQuantity)).toBe(0);
  });


  // Step 15 receiving and putaway integration
  async function createFlowLocation(warehouseId: string, code: string, kind: string) {
    const result = await postAsOwner('/warehouses/' + warehouseId + '/locations', {
      code, name: code, kind,
    }).expect(201);
    return result.body.id as string;
  }

  async function readLocationStock(warehouseId: string, locationId: string, productId: string) {
    const response = await getAsOwner('/warehouses/' + warehouseId + '/locations/' + locationId + '/inventory').expect(200);
    return response.body.find((row: { productId: string }) => row.productId === productId);
  }

  it('receives into RECEIVING and puts stock away without changing aggregate quantity', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const base = '/warehouses/' + warehouse.id;
    const receiving = await createFlowLocation(warehouse.id, 'REC-01', 'RECEIVING');
    const storage = await createFlowLocation(warehouse.id, 'BIN-01', 'STORAGE');
    await postAsOwner(base + '/locations/' + storage + '/receipts', {
      productId: product.id, quantity: '1',
    }).expect(400);
    await postAsOwner(base + '/locations/' + receiving + '/receipts', {
      productId: product.id, quantity: '10.125',
    }).expect(201);
    expect(Number((await readLocationStock(warehouse.id, receiving, product.id)).quantity)).toBe(10.125);
    const body = { productId: product.id, fromLocationId: receiving, toLocationId: storage, quantity: '4.125' };
    const moved = await postAsOwner(base + '/locations/transfers', body).expect(201);
    expect(Number(moved.body.from.quantity)).toBe(6);
    expect(Number(moved.body.to.quantity)).toBe(4.125);
    await postAsOwner(base + '/locations/transfers', { ...body, quantity: '99' }).expect(409);
    await postAsOwner(base + '/locations/transfers', { ...body, quantity: '0' }).expect(400);
    await postAsOwner(base + '/locations/transfers', { ...body, toLocationId: receiving }).expect(400);
    const prisma = await getPrisma();
    const aggregate = await prisma.inventory.findUniqueOrThrow({ where: {
      warehouseId_productId: { warehouseId: warehouse.id, productId: product.id },
    } });
    expect(Number(aggregate.quantity)).toBe(10.125);
    const audit = await prisma.auditLog.findFirst({ where: {
      organizationId: organizationA, action: 'LOCATION_STOCK_TRANSFERRED', entityId: moved.body.operationId,
    } });
    expect(audit).not.toBeNull();
    const otherWarehouse = (await createBusinessFixture()).warehouse;
    const otherBin = await createFlowLocation(otherWarehouse.id, 'BIN-02', 'STORAGE');
    await postAsOwner(base + '/locations/transfers', { ...body, toLocationId: otherBin }).expect(404);
    await request(app.getHttpServer()).get('/organizations/' + organizationB + base + '/locations/' + receiving + '/inventory')
      .set('Authorization', 'Bearer ' + tokenB).expect(404);
    await expect(prisma.locationInventory.update({ where: {
      warehouseId_locationId_productId: { warehouseId: warehouse.id, locationId: storage, productId: product.id },
    }, data: { quantity: { increment: 1 } } })).rejects.toThrow();
    expect(Number((await readLocationStock(warehouse.id, storage, product.id)).quantity)).toBe(4.125);
  });

  it('protects reserved stock and refuses implicit depletion of physical bins', async () => {
    const { warehouse, product, customer, supplier } = await createBusinessFixture();
    const base = '/warehouses/' + warehouse.id;
    const storage = await createFlowLocation(warehouse.id, 'BIN-01', 'STORAGE');
    await postAsOwner(base + '/inventory/receipts', { productId: product.id, quantity: '10' }).expect(201);
    const prisma = await getPrisma();
    const system = await prisma.warehouseLocation.findUniqueOrThrow({
      where: { warehouseId_code: { warehouseId: warehouse.id, code: '__SYSTEM_UNALLOCATED__' } },
    });
    const move = { productId: product.id, fromLocationId: system.id, toLocationId: storage, quantity: '6' };
    await postAsOwner(base + '/locations/transfers', move).expect(201);
    await postAsOwner(base + '/inventory/issues', { productId: product.id, quantity: '5' }).expect(409);
    await postAsOwner(base + '/inventory/adjustments', { productId: product.id, delta: '-5', note: 'E2E' }).expect(409);
    const otherWarehouse = (await createBusinessFixture()).warehouse;
    await postAsOwner('/inventory/transfers', { productId: product.id, fromWarehouseId: warehouse.id,
      toWarehouseId: otherWarehouse.id, quantity: '5' }).expect(409);
    const order = await postAsOwner('/sales-orders', { customerId: customer.id, warehouseId: warehouse.id, currency: 'PLN' }).expect(201);
    const path = '/sales-orders/' + order.body.id;
    const item = await postAsOwner(path + '/items', { productId: product.id, orderedQuantity: '8', unitPrice: '20.00' }).expect(201);
    await postAsOwner(path + '/confirm').expect(201);
    await postAsOwner(path + '/reservations', { items: [{ salesOrderItemId: item.body.id, quantity: '5' }] }).expect(409);
    await postAsOwner(path + '/reservations', { items: [{ salesOrderItemId: item.body.id, quantity: '4' }] }).expect(201);
    await postAsOwner(base + '/locations/transfers', { ...move, quantity: '1' }).expect(409);
    await postAsOwner(path + '/cancel').expect(201);
    await postAsOwner(base + '/locations/transfers', { ...move, fromLocationId: storage, toLocationId: system.id, quantity: '2' }).expect(201);
    await postAsOwner(base + '/inventory/issues', { productId: product.id, quantity: '5' }).expect(201);
    expect(Number((await readLocationStock(warehouse.id, storage, product.id)).quantity)).toBe(4);
    expect(Number((await readLocationStock(warehouse.id, system.id, product.id)).quantity)).toBe(1);
    const aggregate = await prisma.inventory.findUniqueOrThrow({ where: {
      warehouseId_productId: { warehouseId: warehouse.id, productId: product.id },
    } });
    expect(Number(aggregate.quantity)).toBe(5);
    expect(Number(aggregate.reservedQuantity)).toBe(0);
    // A legacy PO receipt and SO fulfillment must preserve the physical bin.
    const po = await postAsOwner('/purchase-orders', { supplierId: supplier.id, warehouseId: warehouse.id, currency: 'PLN' }).expect(201);
    const poPath = '/purchase-orders/' + po.body.id;
    const poItem = await postAsOwner(poPath + '/items', { productId: product.id, orderedQuantity: '3', unitCost: '12.50' }).expect(201);
    await postAsOwner(poPath + '/submit').expect(201);
    await postAsOwner(poPath + '/receipts', { items: [{ purchaseOrderItemId: poItem.body.id, quantity: '3' }] }).expect(201);
    expect(Number((await readLocationStock(warehouse.id, system.id, product.id)).quantity)).toBe(4);
    const so = await postAsOwner('/sales-orders', { customerId: customer.id, warehouseId: warehouse.id, currency: 'PLN' }).expect(201);
    const soPath = '/sales-orders/' + so.body.id;
    const soItem = await postAsOwner(soPath + '/items', { productId: product.id, orderedQuantity: '2', unitPrice: '20.00' }).expect(201);
    await postAsOwner(soPath + '/confirm').expect(201);
    await postAsOwner(soPath + '/reservations', { items: [{ salesOrderItemId: soItem.body.id, quantity: '2' }] }).expect(201);
    await postAsOwner(soPath + '/fulfillments', { items: [{ salesOrderItemId: soItem.body.id, quantity: '2' }] }).expect(201);
    expect(Number((await readLocationStock(warehouse.id, storage, product.id)).quantity)).toBe(4);
    const remaining = await readLocationStock(warehouse.id, system.id, product.id);
    expect(Number(remaining.quantity)).toBe(2);
    expect(Number(remaining.reservedQuantity)).toBe(0);
    const finalAggregate = await prisma.inventory.findUniqueOrThrow({ where: {
      warehouseId_productId: { warehouseId: warehouse.id, productId: product.id },
    } });
    expect(Number(finalAggregate.quantity)).toBe(6);
    expect(Number(finalAggregate.reservedQuantity)).toBe(0);
  });

  it('serializes competing putaway operations and protects the system location', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const base = '/warehouses/' + warehouse.id;
    const a = await createFlowLocation(warehouse.id, 'BIN-A', 'STORAGE');
    const b = await createFlowLocation(warehouse.id, 'BIN-B', 'STORAGE');
    await postAsOwner(base + '/inventory/receipts', { productId: product.id, quantity: '5' }).expect(201);
    const prisma = await getPrisma();
    const system = await prisma.warehouseLocation.findUniqueOrThrow({
      where: { warehouseId_code: { warehouseId: warehouse.id, code: '__SYSTEM_UNALLOCATED__' } },
    });
    await request(app.getHttpServer()).patch('/organizations/' + organizationA + base + '/locations/' + system.id)
      .set('Authorization', 'Bearer ' + tokenA).send({ name: 'Not allowed' }).expect(409);
    const move = { productId: product.id, fromLocationId: system.id, quantity: '4' };
    const results = await Promise.all([
      postAsOwner(base + '/locations/transfers', { ...move, toLocationId: a }),
      postAsOwner(base + '/locations/transfers', { ...move, toLocationId: b }),
    ]);
    expect(results.map(result => result.status).sort()).toEqual([201, 409]);
    expect(Number((await readLocationStock(warehouse.id, system.id, product.id)).quantity)).toBe(1);
    const rows = await prisma.locationInventory.findMany({ where: { warehouseId: warehouse.id, productId: product.id } });
    expect(rows.reduce((total, row) => total + Number(row.quantity), 0)).toBe(5);
  });



  // Step 15 physical sales order workflow
  async function createLocationOrder(fixture: Awaited<ReturnType<typeof createBusinessFixture>>, orderedQuantity: string) {
    const order = await postAsOwner('/sales-orders', {
      customerId: fixture.customer.id, warehouseId: fixture.warehouse.id, currency: 'PLN',
    }).expect(201);
    const base = '/sales-orders/' + order.body.id;
    const item = await postAsOwner(base + '/items', {
      productId: fixture.product.id, orderedQuantity, unitPrice: '20.00',
    }).expect(201);
    await postAsOwner(base + '/confirm').expect(201);
    return { base, itemId: item.body.id as string };
  }

  async function createAllocatedShelf(fixture: Awaited<ReturnType<typeof createBusinessFixture>>, quantity: string) {
    const { warehouse, product } = fixture;
    const base = '/warehouses/' + warehouse.id;
    const storage = await createFlowLocation(warehouse.id, 'BIN-FLOW', 'STORAGE');
    await postAsOwner(base + '/inventory/receipts', { productId: product.id, quantity: '10' }).expect(201);
    const prisma = await getPrisma();
    const system = await prisma.warehouseLocation.findUniqueOrThrow({
      where: { warehouseId_code: { warehouseId: warehouse.id, code: '__SYSTEM_UNALLOCATED__' } },
    });
    await postAsOwner(base + '/locations/transfers', {
      productId: product.id, fromLocationId: system.id, toLocationId: storage, quantity,
    }).expect(201);
    return { storage, base, system: system.id };
  }

  it('reserves physical stock and enforces pick, pack, stage and partial shipping with legacy fulfillment', async () => {
    const fixture = await createBusinessFixture();
    const { warehouse, product } = fixture;
    const { storage, base: warehouseBase } = await createAllocatedShelf(fixture, '6');
    const picking = await createFlowLocation(warehouse.id, 'PICK-01', 'PICKING');
    const packing = await createFlowLocation(warehouse.id, 'PACK-01', 'PACKING');
    const shipping = await createFlowLocation(warehouse.id, 'SHIP-01', 'SHIPPING');
    const { base, itemId } = await createLocationOrder(fixture, '6');
    const line = (quantity: string, locationId?: string) => ({
      items: [{ salesOrderItemId: itemId, quantity, ...(locationId ? { locationId } : {}) }],
    });
    const move = (fromLocationId: string, toLocationId: string, quantity = '4') => ({
      salesOrderItemId: itemId, fromLocationId, toLocationId, quantity,
    });
    await postAsOwner(base + '/reservations', line('4', storage)).expect(201);
    await postAsOwner(base + '/reservations', line('2')).expect(201);
    const initial = await getAsOwner(base + '/allocations').expect(200);
    expect(initial.body).toEqual([expect.objectContaining({ salesOrderItemId: itemId, locationId: storage, quantity: '4' })]);
    await request(app.getHttpServer()).get('/organizations/' + organizationB + base + '/allocations')
      .set('Authorization', 'Bearer ' + tokenB).expect(404);
    await postAsOwner(base + '/shipments', line('1')).expect(409);
    await postAsOwner(base + '/fulfillments', line('3')).expect(409);
    await postAsOwner(base + '/packs', move(storage, packing)).expect(400);
    await postAsOwner(warehouseBase + '/locations/transfers', {
      productId: product.id, fromLocationId: storage, toLocationId: (await createFlowLocation(warehouse.id, 'BIN-OTHER', 'STORAGE')), quantity: '3',
    }).expect(409);
    await postAsOwner(base + '/picks', move(storage, picking)).expect(201);
    await postAsOwner(base + '/packs', move(picking, packing)).expect(201);
    await postAsOwner(base + '/shipping-staging', move(packing, shipping)).expect(201);
    const staged = await readInventory(warehouse.id, product.id, 'locations');
    expect(Number(staged.quantity)).toBe(10);
    expect(Number(staged.reservedQuantity)).toBe(6);
    await postAsOwner(base + '/shipments', line('2')).expect(201);
    expect((await getAsOwner(base + '/allocations').expect(200)).body).toEqual([
      expect.objectContaining({ locationId: shipping, quantity: '2' }),
    ]);
    await postAsOwner(base + '/shipments', line('2')).expect(201);
    await postAsOwner(base + '/fulfillments', line('2')).expect(201);
    expect((await getAsOwner(base).expect(200)).body.status).toBe('FULFILLED');
    expect((await getAsOwner(base + '/allocations').expect(200)).body).toEqual([]);
    const final = await readInventory(warehouse.id, product.id, 'locations');
    expect(Number(final.quantity)).toBe(4);
    expect(Number(final.reservedQuantity)).toBe(0);
    expect(Number((await readLocationStock(warehouse.id, storage, product.id)).quantity)).toBe(2);
  });

  it('releases physical reservations on cancellation and allows returning released picked stock', async () => {
    const fixture = await createBusinessFixture();
    const { warehouse, product } = fixture;
    const { storage, base: warehouseBase } = await createAllocatedShelf(fixture, '6');
    const picking = await createFlowLocation(warehouse.id, 'PICK-02', 'PICKING');
    const { base, itemId } = await createLocationOrder(fixture, '4');
    await postAsOwner(base + '/reservations', { items: [{ salesOrderItemId: itemId, quantity: '4', locationId: storage }] }).expect(201);
    await postAsOwner(base + '/picks', { salesOrderItemId: itemId, fromLocationId: storage, toLocationId: picking, quantity: '2' }).expect(201);
    await postAsOwner(base + '/cancel').expect(201);
    expect((await getAsOwner(base + '/allocations').expect(200)).body).toEqual([]);
    const aggregate = await readInventory(warehouse.id, product.id, 'locations');
    expect(Number(aggregate.quantity)).toBe(10);
    expect(Number(aggregate.reservedQuantity)).toBe(0);
    const picked = await readLocationStock(warehouse.id, picking, product.id);
    expect(Number(picked.quantity)).toBe(2);
    expect(Number(picked.reservedQuantity)).toBe(0);
    await postAsOwner(warehouseBase + '/locations/transfers', {
      productId: product.id, fromLocationId: picking, toLocationId: storage, quantity: '2',
    }).expect(201);
    expect(Number((await readLocationStock(warehouse.id, storage, product.id)).quantity)).toBe(6);
  });

  it('prevents competing physical reservations and picking another orders allocation', async () => {
    const fixture = await createBusinessFixture();
    const { warehouse, product } = fixture;
    const { storage } = await createAllocatedShelf(fixture, '5');
    const picking = await createFlowLocation(warehouse.id, 'PICK-03', 'PICKING');
    const first = await createLocationOrder(fixture, '4');
    const second = await createLocationOrder(fixture, '4');
    const results = await Promise.all([first, second].map(order =>
      postAsOwner(order.base + '/reservations', { items: [{ salesOrderItemId: order.itemId, quantity: '4', locationId: storage }] })
    ));
    expect(results.map(row => row.status).sort()).toEqual([201, 409]);
    const loser = results[0].status === 409 ? first : second;
    const winner = results[0].status === 201 ? first : second;
    await postAsOwner(loser.base + '/reservations', { items: [{ salesOrderItemId: loser.itemId, quantity: '1' }] }).expect(201);
    await postAsOwner(loser.base + '/picks', {
      salesOrderItemId: winner.itemId, fromLocationId: storage, toLocationId: picking, quantity: '1',
    }).expect(400);
    await postAsOwner(loser.base + '/picks', {
      salesOrderItemId: loser.itemId, fromLocationId: storage, toLocationId: picking, quantity: '1',
    }).expect(409);
    const row = await readLocationStock(warehouse.id, storage, product.id);
    expect(Number(row.quantity)).toBe(5);
    expect(Number(row.reservedQuantity)).toBe(4);
    const prisma = await getPrisma();
    await expect(prisma.locationInventory.update({
      where: { warehouseId_locationId_productId: { warehouseId: warehouse.id, locationId: storage, productId: product.id } },
      data: { reservedQuantity: { decrement: 1 } },
    })).rejects.toThrow();
    await expect(prisma.salesLocationAllocation.update({
      where: { salesOrderItemId_locationId: { salesOrderItemId: winner.itemId, locationId: storage } },
      data: { quantity: { decrement: 1 } },
    })).rejects.toThrow();
    await postAsOwner(winner.base + '/cancel').expect(201);
    await postAsOwner(loser.base + '/cancel').expect(201);
  });

  it('deactivates only empty physical locations and rejects writes to inactive locations', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const base = '/warehouses/' + warehouse.id + '/locations';
    const createLocation = async (code: string, kind: string) => (await postAsOwner(base, {
      code, name: code, kind,
    }).expect(201)).body;
    const receiving = await createLocation('REC-STATUS', 'RECEIVING');
    const storage = await createLocation('BIN-STATUS', 'STORAGE');
    const status = (locationId: string, isActive: boolean, org = organizationA, token = tokenA) =>
      request(app.getHttpServer()).patch('/organizations/' + org + base + '/' + locationId + '/status')
        .set('Authorization', 'Bearer ' + token).send({ isActive });
    const receive = () => postAsOwner(base + '/' + receiving.id + '/receipts', {
      productId: product.id, quantity: '5',
    });
    expect((await status(receiving.id, false).expect(200)).body.isActive).toBe(false);
    await receive().expect(404);
    expect((await status(receiving.id, true).expect(200)).body.isActive).toBe(true);
    await receive().expect(201);
    await status(receiving.id, false).expect(409);
    await status(storage.id, false, organizationB, tokenA).expect(403);
    await status(storage.id, false).expect(200);
    const transfer = () => postAsOwner(base + '/transfers', {
      fromLocationId: receiving.id, toLocationId: storage.id, productId: product.id, quantity: '5',
    });
    await transfer().expect(404);
    await status(storage.id, true).expect(200);
    await transfer().expect(201);
    await status(receiving.id, false).expect(200);
    await status(storage.id, false).expect(409);
    const locations = (await getAsOwner(base).expect(200)).body;
    const system = locations.find((row: { code: string }) => row.code === '__SYSTEM_UNALLOCATED__');
    expect(system).toBeTruthy();
    await status(system.id, false).expect(409);
    const prisma = await getPrisma();
    const audits = await prisma.auditLog.findMany({ where: {
      organizationId: organizationA, entityId: receiving.id, action: 'WAREHOUSE_LOCATION_STATUS_CHANGED',
    } });
    expect(audits).toHaveLength(3);
    expect((await getAsOwner(base + '/' + storage.id + '/inventory').expect(200)).body[0].quantity).toBe('5');
    const destination = await createLocation('BIN-RACE', 'STORAGE');
    const [disable, move] = await Promise.all([
      status(destination.id, false),
      postAsOwner(base + '/transfers', {
        fromLocationId: storage.id, toLocationId: destination.id, productId: product.id, quantity: '2',
      }),
    ]);
    expect([[200, 404], [409, 201]]).toContainEqual([disable.status, move.status]);
    const finalLocations = (await getAsOwner(base).expect(200)).body;
    const finalDestination = finalLocations.find((row: { id: string }) => row.id === destination.id);
    const destinationStock = (await getAsOwner(base + '/' + destination.id + '/inventory').expect(200)).body;
    expect(destinationStock.reduce((sum: number, row: { quantity: string }) => sum + Number(row.quantity), 0))
      .toBe(finalDestination.isActive ? 2 : 0);
  });

  // Step 16 lot foundation: no production lot writers are enabled yet.
  it('preserves untracked reservations and rejects invalid lot balances and product links', async () => {
    const fixture = await createBusinessFixture();
    const { warehouse, product } = fixture;
    const prisma = await getPrisma();
    await postAsOwner('/warehouses/' + warehouse.id + '/inventory/receipts', {
      productId: product.id, quantity: '10',
    }).expect(201);
    const order = await createLocationOrder(fixture, '4');
    await postAsOwner(order.base + '/reservations', {
      items: [{ salesOrderItemId: order.itemId, quantity: '4' }],
    }).expect(201);
    const system = await prisma.warehouseLocation.findUniqueOrThrow({
      where: { warehouseId_code: { warehouseId: warehouse.id, code: '__SYSTEM_UNALLOCATED__' } },
    });
    const other = await createBusinessFixture();
    const lotData = { organizationId: organizationA, productId: product.id, code: 'LOT-001' };
    await expect(prisma.productLot.create({ data: { ...lotData, organizationId: organizationB } })).rejects.toThrow();
    const lot = await prisma.productLot.create({ data: { ...lotData, expiryDate: new Date('2030-01-01T00:00:00.000Z') } });
    const foreignLot = await prisma.productLot.create({ data: {
      organizationId: organizationA, productId: other.product.id, code: 'LOT-001',
    } });
    const key = { warehouseId: warehouse.id, locationId: system.id, productId: product.id, lotId: lot.id };
    const where = { warehouseId_locationId_productId_lotId: key };
    try {
      await expect(prisma.productLot.create({ data: lotData })).rejects.toThrow();
      const valid = await prisma.lotInventory.create({ data: { ...key, quantity: '6' } });
      expect(valid.quantity.toString()).toBe('6');
      expect(valid.reservedQuantity.toString()).toBe('0');
      await expect(prisma.lotInventory.create({ data: { ...key, lotId: foreignLot.id, quantity: '0' } })).rejects.toThrow();
      // 7 tracked units would leave only 3 units for 4 legacy reservations.
      await expect(prisma.lotInventory.update({ where, data: { quantity: '7' } })).rejects.toThrow();
      await expect(prisma.lotInventory.update({ where, data: { quantity: '11' } })).rejects.toThrow();
      await expect(prisma.lotInventory.update({ where, data: { reservedQuantity: '5' } })).rejects.toThrow();
      await expect(prisma.lotInventory.update({ where, data: { quantity: '-1' } })).rejects.toThrow();
      // An aggregate write must not silently consume stock belonging to a lot.
      await expect(prisma.inventory.update({
        where: { warehouseId_productId: { warehouseId: warehouse.id, productId: product.id } },
        data: { quantity: { decrement: 1 } },
      })).rejects.toThrow();
      const balance = await readInventory(warehouse.id, product.id);
      expect(Number(balance.quantity)).toBe(10);
      expect(Number(balance.reservedQuantity)).toBe(4);
      const unchanged = await prisma.lotInventory.findUniqueOrThrow({ where });
      expect(unchanged.quantity.toString()).toBe('6');
      expect(unchanged.reservedQuantity.toString()).toBe('0');
    } finally {
      // These rows are synthetic test data; the real lot API will preserve history.
      await prisma.$transaction(async tx => {
        await tx.lotInventory.deleteMany({ where: key });
        await tx.productLot.deleteMany({ where: { id: { in: [lot.id, foreignLot.id] } } });
      });
      await postAsOwner(order.base + '/cancel').expect(201);
    }
  });


  // Step 16 lot management and receipt integration tests.
  it('manages product lots with strict calendar dates and tenant and role isolation', async () => {
    const { product } = await createBusinessFixture();
    const other = await createBusinessFixture();
    const path = '/products/' + product.id + '/lots';
    const valid = await postAsOwner(path, { code: '  0001-A  ', expiryDate: '2032-02-29' }).expect(201);
    expect(valid.body).toMatchObject({ code: '0001-A', expiryDate: '2032-02-29', recalledAt: null, productId: product.id });
    const noExpiry = await postAsOwner(path, { code: 'UNDATED' }).expect(201);
    expect(noExpiry.body.expiryDate).toBeNull();
    await postAsOwner(path, { code: '0001-A' }).expect(409);
    for (const expiryDate of ['2031-02-29', '2032-04-31', '2032-02-29T00:00:00Z', '0000-01-01', null]) {
      await postAsOwner(path, { code: 'INVALID', expiryDate }).expect(400);
    }
    await postAsOwner(path, { code: '   ' }).expect(400);
    await postAsOwner(path, { code: 'BAD\nCODE' }).expect(400);
    await postAsOwner('/products/' + other.product.id + '/lots', { code: '0001-A' }).expect(201);
    const list = await getAsOwner(path).expect(200);
    expect(list.body.map((row: { id: string }) => row.id)).toEqual([valid.body.id, noExpiry.body.id]);
    expect((await getAsOwner(path + '/' + valid.body.id + '/inventory').expect(200)).body).toEqual([]);
    await getAsOwner('/products/' + other.product.id + '/lots/' + valid.body.id + '/inventory').expect(404);
    await request(app.getHttpServer()).get('/organizations/' + organizationB + path)
      .set('Authorization', 'Bearer ' + tokenB).expect(404);
    await request(app.getHttpServer()).post('/organizations/' + organizationB + path)
      .set('Authorization', 'Bearer ' + tokenB).send({ code: 'FOREIGN' }).expect(404);
    const prisma = await getPrisma();
    const me = await request(app.getHttpServer()).get('/auth/me').set('Authorization', 'Bearer ' + tokenB).expect(200);
    const userId = (me.body.user ?? me.body).id as string;
    await prisma.membership.create({ data: { userId, organizationId: organizationA, role: 'WORKER' } });
    try {
      await request(app.getHttpServer()).get('/organizations/' + organizationA + path)
        .set('Authorization', 'Bearer ' + tokenB).expect(200);
      await request(app.getHttpServer()).post('/organizations/' + organizationA + path)
        .set('Authorization', 'Bearer ' + tokenB).send({ code: 'WORKER-DENIED' }).expect(403);
    } finally {
      await prisma.membership.delete({ where: { userId_organizationId: { userId, organizationId: organizationA } } });
    }
    expect(await prisma.auditLog.count({ where: { organizationId: organizationA, action: 'PRODUCT_LOT_CREATED', entityId: valid.body.id } })).toBe(1);
  });

  it('receives named lots and protects them from legacy issues, adjustments, transfers and reservations', async () => {
    const fixture = await createBusinessFixture();
    const { warehouse, product } = fixture;
    const other = await createBusinessFixture();
    const lotsPath = '/products/' + product.id + '/lots';
    const lot = (await postAsOwner(lotsPath, { code: 'RECEIVE-001' }).expect(201)).body;
    const expired = (await postAsOwner(lotsPath, { code: 'EXPIRED', expiryDate: '2000-01-01' }).expect(201)).body;
    const recalled = (await postAsOwner(lotsPath, { code: 'RECALLED' }).expect(201)).body;
    const foreign = (await postAsOwner('/products/' + other.product.id + '/lots', { code: 'OTHER' }).expect(201)).body;
    const prisma = await getPrisma();
    // Recall API arrives later; seed a recalled state only in this isolated test.
    await prisma.productLot.update({ where: { id: recalled.id }, data: { recalledAt: new Date() } });
    const path = '/warehouses/' + warehouse.id;
    const receiving = await createFlowLocation(warehouse.id, 'LOT-REC', 'RECEIVING');
    const storage = await createFlowLocation(warehouse.id, 'LOT-BIN', 'STORAGE');
    const receipt = (lotId: string, quantity = '1') => ({ productId: product.id, quantity, lotId });
    await postAsOwner(path + '/inventory/receipts', receipt(lot.id, '5.125')).expect(201);
    await postAsOwner(path + '/inventory/receipts', receipt(lot.id, '1')).expect(201);
    await postAsOwner(path + '/locations/' + receiving + '/receipts', receipt(lot.id, '3.875')).expect(201);
    await postAsOwner(path + '/inventory/receipts', { productId: product.id, quantity: '2' }).expect(201);
    await postAsOwner(path + '/inventory/receipts', receipt(expired.id)).expect(409);
    await postAsOwner(path + '/inventory/receipts', receipt(recalled.id)).expect(409);
    await postAsOwner(path + '/inventory/receipts', receipt(foreign.id)).expect(404);
    await postAsOwner(path + '/inventory/receipts', { productId: product.id, quantity: '1', lotId: null }).expect(400);
    await postAsOwner(path + '/locations/' + storage + '/receipts', receipt(lot.id)).expect(400);
    const result = await getAsOwner(lotsPath + '/' + lot.id + '/inventory').expect(200);
    expect(result.body).toEqual(expect.arrayContaining([
      expect.objectContaining({ locationCode: '__SYSTEM_UNALLOCATED__', quantity: '6.125', reservedQuantity: '0' }),
      expect.objectContaining({ locationId: receiving, quantity: '3.875', reservedQuantity: '0' }),
    ]));
    expect(result.body).toHaveLength(2);
    expect(Number((await readInventory(warehouse.id, product.id, 'locations')).quantity)).toBe(12);
    const system = await prisma.warehouseLocation.findUniqueOrThrow({ where: { warehouseId_code: { warehouseId: warehouse.id, code: '__SYSTEM_UNALLOCATED__' } } });
    await postAsOwner(path + '/inventory/issues', { productId: product.id, quantity: '3' }).expect(409);
    await postAsOwner(path + '/inventory/adjustments', { productId: product.id, delta: '-3', note: 'Rejected' }).expect(409);
    await postAsOwner('/inventory/transfers', { productId: product.id, quantity: '3', fromWarehouseId: warehouse.id, toWarehouseId: other.warehouse.id }).expect(409);
    await postAsOwner(path + '/locations/transfers', { productId: product.id, quantity: '1', fromLocationId: receiving, toLocationId: storage }).expect(409);
    const order = await createLocationOrder(fixture, '3');
    await postAsOwner(order.base + '/reservations', { items: [{ salesOrderItemId: order.itemId, quantity: '3' }] }).expect(409);
    await postAsOwner(order.base + '/reservations', { items: [{ salesOrderItemId: order.itemId, quantity: '1' }] }).expect(201);
    await postAsOwner(order.base + '/cancel').expect(201);
    await postAsOwner(path + '/locations/transfers', { productId: product.id, quantity: '1', fromLocationId: system.id, toLocationId: storage }).expect(201);
    await postAsOwner(path + '/inventory/issues', { productId: product.id, quantity: '1' }).expect(201);
    const balance = await readInventory(warehouse.id, product.id, 'locations');
    expect(Number(balance.quantity)).toBe(11);
    expect(Number(balance.reservedQuantity)).toBe(0);
    const logs = await prisma.auditLog.findMany({ where: { organizationId: organizationA, action: 'PRODUCT_LOT_RECEIVED', entityId: lot.id } });
    expect(logs).toHaveLength(3);
    expect((await getAsOwner(lotsPath + '/' + lot.id + '/inventory').expect(200)).body).toEqual(result.body);
  });

  it('receives purchase order batches atomically and preserves receipt traceability', async () => {
    const { warehouse, product, supplier } = await createBusinessFixture();
    const other = await createBusinessFixture();
    const lotsPath = '/products/' + product.id + '/lots';
    const lotA = (await postAsOwner(lotsPath, { code: 'PO-A' }).expect(201)).body;
    const lotB = (await postAsOwner(lotsPath, { code: 'PO-B' }).expect(201)).body;
    const wrong = (await postAsOwner('/products/' + other.product.id + '/lots', { code: 'WRONG' }).expect(201)).body;
    const receiving = await createFlowLocation(warehouse.id, 'PO-REC', 'RECEIVING');
    const created = await postAsOwner('/purchase-orders', { supplierId: supplier.id, warehouseId: warehouse.id, currency: 'PLN' }).expect(201);
    const path = '/purchase-orders/' + created.body.id;
    const item = (await postAsOwner(path + '/items', { productId: product.id, orderedQuantity: '5', unitCost: '12.50' }).expect(201)).body;
    await postAsOwner(path + '/submit').expect(201);
    const line = (lotId: string, quantity: string, receivingLocationId?: string) => ({ items: [{ purchaseOrderItemId: item.id, quantity, lotId, ...(receivingLocationId === undefined ? {} : { receivingLocationId }) }] });
    await postAsOwner(path + '/receipts', line(wrong.id, '2', receiving)).expect(404);
    const prisma = await getPrisma();
    expect(await prisma.purchaseReceipt.count({ where: { purchaseOrderId: created.body.id } })).toBe(0);
    expect(await prisma.inventory.count({ where: { warehouseId: warehouse.id, productId: product.id } })).toBe(0);
    expect((await getAsOwner(path).expect(200)).body.status).toBe('SUBMITTED');
    const first = await postAsOwner(path + '/receipts', line(lotA.id, '2', receiving)).expect(201);
    expect(first.body.status).toBe('PARTIALLY_RECEIVED');
    const second = await postAsOwner(path + '/receipts', line(lotB.id, '3')).expect(201);
    expect(second.body.status).toBe('RECEIVED');
    expect((await getAsOwner(lotsPath + '/' + lotA.id + '/inventory').expect(200)).body).toEqual([
      expect.objectContaining({ locationId: receiving, quantity: '2' }),
    ]);
    expect((await getAsOwner(lotsPath + '/' + lotB.id + '/inventory').expect(200)).body).toEqual([
      expect.objectContaining({ locationCode: '__SYSTEM_UNALLOCATED__', quantity: '3' }),
    ]);
    expect(Number((await readInventory(warehouse.id, product.id, 'locations')).quantity)).toBe(5);
    const logs = await prisma.auditLog.findMany({ where: { organizationId: organizationA,
      action: 'PRODUCT_LOT_RECEIVED', entityId: { in: [lotA.id, lotB.id] } } });
    expect(logs).toHaveLength(2);
    for (const log of logs) {
      const metadata = log.metadata as { purchaseReceiptId: string; stockMovementId: string; operationId: string };
      expect(metadata.purchaseReceiptId).toBe(metadata.operationId);
      const movement = await prisma.stockMovement.findUniqueOrThrow({ where: { id: metadata.stockMovementId } });
      expect(movement.purchaseReceiptId).toBe(metadata.purchaseReceiptId);
      expect(movement.productId).toBe(product.id);
    }
    const after = await getAsOwner(path).expect(200);
    expect(after.body.receipts).toHaveLength(2);
  });

  it('moves named lots through putaway and between warehouses without consuming untracked stock', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const other = await createBusinessFixture();
    const root = '/warehouses/' + warehouse.id;
    const lots = '/products/' + product.id + '/lots';
    const lot = (await postAsOwner(lots, { code: 'MOVE-001' }).expect(201)).body;
    const wrong = (await postAsOwner('/products/' + other.product.id + '/lots', { code: 'WRONG' }).expect(201)).body;
    const receiving = await createFlowLocation(warehouse.id, 'MOVE-REC', 'RECEIVING');
    const bin = await createFlowLocation(warehouse.id, 'MOVE-BIN', 'STORAGE');
    const dest = await createFlowLocation(other.warehouse.id, 'MOVE-DEST', 'STORAGE');
    await postAsOwner(root + '/locations/' + receiving + '/receipts', { productId: product.id, lotId: lot.id, quantity: '10.125' }).expect(201);
    const move = { productId: product.id, lotId: lot.id, fromLocationId: receiving, toLocationId: bin, quantity: '6.125' };
    await postAsOwner(root + '/locations/transfers', { ...move, lotId: wrong.id }).expect(404);
    await postAsOwner(root + '/locations/transfers', { ...move, toLocationId: dest }).expect(404);
    await postAsOwner(root + '/locations/transfers', { ...move, quantity: '11' }).expect(409);
    await postAsOwner(root + '/locations/transfers', { ...move, lotId: null }).expect(400);
    const putaway = await postAsOwner(root + '/locations/transfers', move).expect(201);
    const prisma = await getPrisma();
    const system = await prisma.warehouseLocation.findUniqueOrThrow({ where: { warehouseId_code: { warehouseId: warehouse.id, code: '__SYSTEM_UNALLOCATED__' } } });
    await postAsOwner(root + '/locations/transfers', { ...move, fromLocationId: bin, toLocationId: system.id, quantity: '1' }).expect(201);
    await postAsOwner(root + '/locations/transfers', { ...move, fromLocationId: system.id, toLocationId: bin, quantity: '1' }).expect(201);
    const transfer = { productId: product.id, lotId: lot.id, fromWarehouseId: warehouse.id, toWarehouseId: other.warehouse.id,
      fromLocationId: bin, toLocationId: dest, quantity: '2.125' };
    await postAsOwner('/inventory/transfers', { ...transfer, toLocationId: receiving }).expect(404);
    const moved = await postAsOwner('/inventory/transfers', transfer).expect(201);
    const rows = (await getAsOwner(lots + '/' + lot.id + '/inventory').expect(200)).body;
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ locationId: receiving, quantity: '4' }),
      expect.objectContaining({ locationId: bin, quantity: '4' }),
      expect.objectContaining({ locationId: dest, quantity: '2.125' }),
    ]));
    expect(Number((await readInventory(warehouse.id, product.id, 'locations')).quantity)).toBe(8);
    expect(Number((await readInventory(other.warehouse.id, product.id, 'locations')).quantity)).toBe(2.125);
    const events = await prisma.auditLog.findMany({ where: { entityId: { in: [putaway.body.operationId, moved.body.operationId] } } });
    expect(events).toHaveLength(2);
    for (const event of events) expect(event.metadata).toMatchObject({ lotId: lot.id });
    expect(await prisma.stockMovement.count({ where: { operationId: putaway.body.operationId } })).toBe(0);
    expect(await prisma.stockMovement.count({ where: { operationId: moved.body.operationId } })).toBe(2);
  });

  it('issues and adjusts a specific lot while preserving reservations and expiry restrictions', async () => {
    const fixture = await createBusinessFixture();
    const { warehouse, product } = fixture;
    const path = '/warehouses/' + warehouse.id;
    const lots = '/products/' + product.id + '/lots';
    const lot = (await postAsOwner(lots, { code: 'ADJUST-001' }).expect(201)).body;
    const bin = await createFlowLocation(warehouse.id, 'ADJUST-BIN', 'STORAGE');
    const body = { productId: product.id, lotId: lot.id, locationId: bin };
    await postAsOwner(path + '/inventory/receipts', { productId: product.id, quantity: '4' }).expect(201);
    const order = await createLocationOrder(fixture, '4');
    await postAsOwner(order.base + '/reservations', { items: [{ salesOrderItemId: order.itemId, quantity: '4' }] }).expect(201);
    await postAsOwner(path + '/inventory/adjustments', { ...body, delta: '6.500', note: 'Counted batch' }).expect(201);
    await postAsOwner(path + '/inventory/issues', { ...body, quantity: '7' }).expect(409);
    await postAsOwner(path + '/inventory/issues', { ...body, lotId: null, quantity: '1' }).expect(400);
    await postAsOwner(path + '/inventory/issues', { productId: product.id, locationId: bin, quantity: '1' }).expect(400);
    const issued = await postAsOwner(path + '/inventory/issues', { ...body, quantity: '2.125' }).expect(201);
    await postAsOwner(path + '/inventory/adjustments', { ...body, delta: '-1.375', note: 'Count correction' }).expect(201);
    const prisma = await getPrisma();
    await prisma.productLot.update({ where: { id: lot.id }, data: { expiryDate: new Date('2000-01-01T00:00:00.000Z') } });
    await postAsOwner(path + '/inventory/issues', { ...body, quantity: '1' }).expect(409);
    await postAsOwner(path + '/inventory/adjustments', { ...body, delta: '1', note: 'Not allowed' }).expect(409);
    await prisma.productLot.update({ where: { id: lot.id }, data: { expiryDate: null, recalledAt: new Date() } });
    await postAsOwner(path + '/inventory/issues', { ...body, quantity: '1' }).expect(409);
    await postAsOwner(path + '/inventory/adjustments', { ...body, delta: '-1', note: 'Recall disposal' }).expect(201);
    const balance = await readInventory(warehouse.id, product.id, 'locations');
    expect(Number(balance.quantity)).toBe(6);
    expect(Number(balance.reservedQuantity)).toBe(4);
    const rows = (await getAsOwner(lots + '/' + lot.id + '/inventory').expect(200)).body;
    expect(rows).toEqual([expect.objectContaining({ locationId: bin, quantity: '2', reservedQuantity: '0' })]);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: issued.body.operationId, action: 'INVENTORY_ISSUED' } });
    expect(audit.metadata).toMatchObject({ lotId: lot.id, locationId: bin, stockMovementId: issued.body.movement.id });
    await postAsOwner(order.base + '/cancel').expect(201);
  });

  it('serializes competing lot transfers and protects named lots from legacy operations', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const path = '/warehouses/' + warehouse.id;
    const lots = '/products/' + product.id + '/lots';
    const lot = (await postAsOwner(lots, { code: 'RACE-001' }).expect(201)).body;
    const receiving = await createFlowLocation(warehouse.id, 'RACE-REC', 'RECEIVING');
    const a = await createFlowLocation(warehouse.id, 'RACE-A', 'STORAGE');
    const b = await createFlowLocation(warehouse.id, 'RACE-B', 'STORAGE');
    await postAsOwner(path + '/locations/' + receiving + '/receipts', { productId: product.id, lotId: lot.id, quantity: '5' }).expect(201);
    const move = { productId: product.id, lotId: lot.id, fromLocationId: receiving, quantity: '4' };
    const results = await Promise.all([a, b].map(toLocationId => postAsOwner(path + '/locations/transfers', { ...move, toLocationId })));
    expect(results.map(result => result.status).sort()).toEqual([201, 409]);
    const rows = (await getAsOwner(lots + '/' + lot.id + '/inventory').expect(200)).body;
    expect(rows.reduce((sum: number, row: { quantity: string }) => sum + Number(row.quantity), 0)).toBe(5);
    const bin = rows.find((row: { locationId: string }) => row.locationId !== receiving).locationId;
    await postAsOwner(path + '/locations/transfers', { productId: product.id, fromLocationId: bin, toLocationId: bin === a ? b : a, quantity: '1' }).expect(409);
    const issues = await Promise.all([1, 2].map(() => postAsOwner(path + '/inventory/issues', { productId: product.id, lotId: lot.id, locationId: bin, quantity: '3' })));
    expect(issues.map(result => result.status).sort()).toEqual([201, 409]);
    expect(Number((await readInventory(warehouse.id, product.id, 'locations')).quantity)).toBe(2);
    const final = (await getAsOwner(lots + '/' + lot.id + '/inventory').expect(200)).body;
    expect(final.reduce((sum: number, row: { quantity: string }) => sum + Number(row.quantity), 0)).toBe(2);
  });

  // Step 16 named reservations and FEFO lifecycle.
  async function createFefoLot(fixture: Awaited<ReturnType<typeof createBusinessFixture>>, bin: string,
    code: string, quantity: string, expiryDate?: string) {
    const { warehouse, product } = fixture;
    const lot = (await postAsOwner('/products/' + product.id + '/lots', { code, ...(expiryDate ? { expiryDate } : {}) }).expect(201)).body;
    await postAsOwner('/warehouses/' + warehouse.id + '/inventory/adjustments', {
      productId: product.id, locationId: bin, lotId: lot.id, delta: quantity, note: 'Synthetic FEFO stock',
    }).expect(201);
    return lot.id as string;
  }

  it('reserves named stock by FEFO across bins, skips expired and recalled lots and rolls back shortages', async () => {
    const fixture = await createBusinessFixture();
    const { warehouse, product } = fixture;
    const a = await createFlowLocation(warehouse.id, 'FEFO-A', 'STORAGE');
    const b = await createFlowLocation(warehouse.id, 'FEFO-B', 'STORAGE');
    const future = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
    const late = await createFefoLot(fixture, b, 'FEFO-LATE', '4', future(40));
    const early = await createFefoLot(fixture, a, 'FEFO-EARLY', '3.125', future(10));
    const undated = await createFefoLot(fixture, a, 'FEFO-UNDATED', '5');
    const expired = await createFefoLot(fixture, a, 'FEFO-EXPIRED', '10');
    const recalled = await createFefoLot(fixture, b, 'FEFO-RECALLED', '10');
    const prisma = await getPrisma();
    await prisma.productLot.update({ where: { id: expired }, data: { expiryDate: new Date('2000-01-01') } });
    await prisma.productLot.update({ where: { id: recalled }, data: { recalledAt: new Date() } });
    const order = await createLocationOrder(fixture, '20');
    const reserve = (quantity: string, options: Record<string, unknown> = {}) => ({ items: [{ salesOrderItemId: order.itemId, quantity, ...options }] });
    await postAsOwner(order.base + '/reservations', reserve('1', { fefo: true, lotId: early })).expect(400);
    await postAsOwner(order.base + '/reservations', reserve('1', { fefo: null })).expect(400);
    await postAsOwner(order.base + '/reservations', reserve('1', { lotId: expired })).expect(409);
    await postAsOwner(order.base + '/reservations', reserve('1', { lotId: recalled })).expect(409);
    await postAsOwner(order.base + '/reservations', reserve('1', { lotId: early, locationId: b })).expect(409);
    await postAsOwner(order.base + '/reservations', reserve('13', { fefo: true })).expect(409);
    expect(await prisma.salesLotAllocation.count({ where: { salesOrderItemId: order.itemId } })).toBe(0);
    expect(Number((await readInventory(warehouse.id, product.id, 'locations')).reservedQuantity)).toBe(0);
    await postAsOwner(order.base + '/reservations', reserve('5', { fefo: true })).expect(201);
    let rows = await prisma.salesLotAllocation.findMany({ where: { salesOrderItemId: order.itemId } });
    expect(rows.map(row => ({ lotId: row.lotId, quantity: row.quantity.toString() }))).toEqual(expect.arrayContaining([
      { lotId: early, quantity: '3.125' }, { lotId: late, quantity: '1.875' },
    ]));
    expect(rows).toHaveLength(2);
    await postAsOwner(order.base + '/reservations', reserve('3', { fefo: true })).expect(201);
    rows = await prisma.salesLotAllocation.findMany({ where: { salesOrderItemId: order.itemId } });
    expect(rows.map(row => ({ lotId: row.lotId, quantity: row.quantity.toString() }))).toEqual(expect.arrayContaining([
      { lotId: early, quantity: '3.125' }, { lotId: late, quantity: '4' }, { lotId: undated, quantity: '0.875' },
    ]));
    expect(rows).toHaveLength(3);
    const listed = (await getAsOwner(order.base + '/allocations').expect(200)).body;
    expect(listed).toEqual(expect.arrayContaining([expect.objectContaining({ locationId: b, quantity: '4', lots: [{ lotId: late, quantity: '4' }] })]));
    const key = { warehouseId_locationId_productId_lotId: { warehouseId: warehouse.id, locationId: a, productId: product.id, lotId: early } };
    await expect(prisma.lotInventory.update({ where: key, data: { reservedQuantity: { decrement: 1 } } })).rejects.toThrow();
    await postAsOwner(order.base + '/cancel').expect(201);
    expect(await prisma.salesLotAllocation.count({ where: { salesOrderItemId: order.itemId } })).toBe(0);
    expect(Number((await readInventory(warehouse.id, product.id, 'locations')).reservedQuantity)).toBe(0);
    expect((await prisma.lotInventory.findUniqueOrThrow({ where: key })).reservedQuantity.toString()).toBe('0');
  });

  it('keeps named reservations through pick pack stage partial shipping and stock movement audit', async () => {
    const fixture = await createBusinessFixture();
    const { warehouse, product } = fixture;
    const bin = await createFlowLocation(warehouse.id, 'LOT-SALE-BIN', 'STORAGE');
    const pick = await createFlowLocation(warehouse.id, 'LOT-SALE-PICK', 'PICKING');
    const pack = await createFlowLocation(warehouse.id, 'LOT-SALE-PACK', 'PACKING');
    const ship = await createFlowLocation(warehouse.id, 'LOT-SALE-SHIP', 'SHIPPING');
    const lot = await createFefoLot(fixture, bin, 'SHIP-LOT', '7.125');
    const otherLot = await createFefoLot(fixture, bin, 'SHIP-OTHER', '2');
    const order = await createLocationOrder(fixture, '5.125');
    const line = (quantity: string, options: Record<string, unknown> = {}) => ({ items: [{ salesOrderItemId: order.itemId, quantity, ...options }] });
    await postAsOwner(order.base + '/reservations', line('5.125', { lotId: lot })).expect(201);
    await postAsOwner(order.base + '/fulfillments', line('1')).expect(409);
    await postAsOwner(order.base + '/fulfillments', line('1', { lotId: lot })).expect(400);
    await postAsOwner(order.base + '/shipments', line('1', { lotId: lot })).expect(409);
    await postAsOwner('/warehouses/' + warehouse.id + '/inventory/issues', { productId: product.id, lotId: lot, locationId: bin, quantity: '3' }).expect(409);
    const move = (fromLocationId: string, toLocationId: string, lotId = lot, quantity = '5.125') => ({ salesOrderItemId: order.itemId, fromLocationId, toLocationId, quantity, lotId });
    await postAsOwner(order.base + '/picks', move(bin, pick, otherLot)).expect(409);
    await postAsOwner(order.base + '/picks', move(bin, pick)).expect(201);
    await postAsOwner(order.base + '/packs', move(pick, pack)).expect(201);
    await postAsOwner(order.base + '/shipping-staging', move(pack, ship)).expect(201);
    const prisma = await getPrisma();
    const key = { warehouseId_locationId_productId_lotId: { warehouseId: warehouse.id, locationId: ship, productId: product.id, lotId: lot } };
    expect((await prisma.lotInventory.findUniqueOrThrow({ where: key })).reservedQuantity.toString()).toBe('5.125');
    await postAsOwner(order.base + '/shipments', line('1', { lotId: otherLot })).expect(409);
    const first = await postAsOwner(order.base + '/shipments', line('2.125', { lotId: lot })).expect(201);
    expect((await prisma.lotInventory.findUniqueOrThrow({ where: key })).quantity.toString()).toBe('3');
    // Expiry/recall API will be implemented later; simulate a recall in the test database only.
    await prisma.productLot.update({ where: { id: lot }, data: { recalledAt: new Date() } });
    await postAsOwner(order.base + '/shipments', line('3')).expect(409);
    await prisma.productLot.update({ where: { id: lot }, data: { recalledAt: null } });
    await postAsOwner(order.base + '/shipments', line('3')).expect(201);
    expect((await getAsOwner(order.base).expect(200)).body.status).toBe('FULFILLED');
    expect((await getAsOwner(order.base + '/allocations').expect(200)).body).toEqual([]);
    const balance = await readInventory(warehouse.id, product.id, 'locations');
    expect(Number(balance.quantity)).toBe(4);
    expect(Number(balance.reservedQuantity)).toBe(0);
    const audit = await prisma.auditLog.findMany({ where: { entityId: lot, action: 'PRODUCT_LOT_SHIPPED' } });
    expect(audit).toHaveLength(2);
    const firstAudit = audit.find(row => (row.metadata as { fulfillmentId?: string }).fulfillmentId === first.body.fulfillmentId);
    expect(firstAudit?.metadata).toMatchObject({ salesOrderItemId: order.itemId, productId: product.id, locationId: ship, quantity: '2.125' });
    const movementId = (firstAudit!.metadata as { stockMovementId: string }).stockMovementId;
    const movement = await prisma.stockMovement.findUniqueOrThrow({ where: { id: movementId } });
    expect(movement.delta.toString()).toBe('-2.125');
  });

  it('serializes competing FEFO reservations and releases a recalled picked lot on cancellation', async () => {
    const fixture = await createBusinessFixture();
    const { warehouse, product } = fixture;
    const bin = await createFlowLocation(warehouse.id, 'FEFO-RACE-BIN', 'STORAGE');
    const pick = await createFlowLocation(warehouse.id, 'FEFO-RACE-PICK', 'PICKING');
    const pack = await createFlowLocation(warehouse.id, 'FEFO-RACE-PACK', 'PACKING');
    const lot = await createFefoLot(fixture, bin, 'FEFO-RACE', '5');
    const a = await createLocationOrder(fixture, '4');
    const b = await createLocationOrder(fixture, '4');
    const reserve = (order: typeof a) => postAsOwner(order.base + '/reservations', { items: [{ salesOrderItemId: order.itemId, fefo: true, quantity: '4' }] });
    const results = await Promise.all([reserve(a), reserve(b)]);
    expect(results.map(row => row.status).sort()).toEqual([201, 409]);
    const winner = results[0].status === 201 ? a : b;
    const loser = results[0].status === 201 ? b : a;
    const prisma = await getPrisma();
    expect(await prisma.salesLotAllocation.count({ where: { salesOrderItemId: loser.itemId } })).toBe(0);
    await postAsOwner(winner.base + '/picks', { salesOrderItemId: winner.itemId, fromLocationId: bin, toLocationId: pick, quantity: '4' }).expect(201);
    await prisma.productLot.update({ where: { id: lot }, data: { recalledAt: new Date() } });
    await postAsOwner(winner.base + '/packs', { salesOrderItemId: winner.itemId, fromLocationId: pick, toLocationId: pack, quantity: '4' }).expect(409);
    await postAsOwner(winner.base + '/cancel').expect(201);
    expect(await prisma.salesLotAllocation.count({ where: { salesOrderItemId: winner.itemId } })).toBe(0);
    await postAsOwner('/warehouses/' + warehouse.id + '/locations/transfers', { productId: product.id, lotId: lot, fromLocationId: pick, toLocationId: bin, quantity: '4' }).expect(201);
    const balance = await readInventory(warehouse.id, product.id, 'locations');
    expect(Number(balance.quantity)).toBe(5);
    expect(Number(balance.reservedQuantity)).toBe(0);
  });

  it('recalls a lot idempotently, preserves stock and reservations, blocks use and protects access', async () => {
    const fixture = await createBusinessFixture();
    const { warehouse, product } = fixture;
    const bin = await createFlowLocation(warehouse.id, 'RECALL-BIN', 'STORAGE');
    const pick = await createFlowLocation(warehouse.id, 'RECALL-PICK', 'PICKING');
    const lot = await createFefoLot(fixture, bin, 'RECALL-API', '5');
    const base = '/products/' + product.id + '/lots/' + lot;
    const order = await createLocationOrder(fixture, '3');
    await postAsOwner(order.base + '/reservations', { items: [{ salesOrderItemId: order.itemId, quantity: '3', fefo: true }] }).expect(201);
    await postAsOwner(base + '/recall', { reason: '  ' }).expect(400);
    const other = await createBusinessFixture();
    await postAsOwner('/products/' + other.product.id + '/lots/' + lot + '/recall', { reason: 'Wrong product' }).expect(404);
    await request(app.getHttpServer()).get('/organizations/' + organizationB + base + '/trace').set('Authorization', 'Bearer ' + tokenB).expect(404);
    const prisma = await getPrisma();
    const me = await request(app.getHttpServer()).get('/auth/me').set('Authorization', 'Bearer ' + tokenB).expect(200);
    const userId = (me.body.user ?? me.body).id;
    await prisma.membership.create({ data: { userId, organizationId: organizationA, role: 'WORKER' } });
    try {
      await request(app.getHttpServer()).post('/organizations/' + organizationA + base + '/recall').set('Authorization', 'Bearer ' + tokenB).send({ reason: 'Denied' }).expect(403);
      await request(app.getHttpServer()).get('/organizations/' + organizationA + base + '/trace').set('Authorization', 'Bearer ' + tokenB).expect(403);
    } finally {
      await prisma.membership.delete({ where: { userId_organizationId: { userId, organizationId: organizationA } } });
    }
    const before = (await getAsOwner(base + '/inventory').expect(200)).body;
    const recalls = await Promise.all([1, 2].map(() => postAsOwner(base + '/recall', { reason: 'Supplier quality alert' })));
    expect(recalls.map(row => row.status)).toEqual([200, 200]);
    expect(recalls[0].body.recalledAt).toBeTruthy();
    expect(recalls[0].body.recalledAt).toBe(recalls[1].body.recalledAt);
    expect((await postAsOwner(base + '/recall', { reason: 'Different reason' }).expect(200)).body.recalledAt).toBe(recalls[0].body.recalledAt);
    expect((await getAsOwner(base + '/inventory').expect(200)).body).toEqual(before);
    let trace = (await getAsOwner(base + '/trace').expect(200)).body;
    expect(trace).toMatchObject({ quantity: '5', reservedQuantity: '3', usableQuantity: '0', allocations: [expect.objectContaining({ salesOrderItemId: order.itemId, customerId: fixture.customer.id, quantity: '3' })] });
    expect(trace.events.filter((row: { action: string }) => row.action === 'PRODUCT_LOT_RECALLED')).toEqual([expect.objectContaining({ reason: 'Supplier quality alert' })]);
    await postAsOwner(order.base + '/picks', { salesOrderItemId: order.itemId, fromLocationId: bin, toLocationId: pick, quantity: '3' }).expect(409);
    const otherOrder = await createLocationOrder(fixture, '1');
    await postAsOwner(otherOrder.base + '/reservations', { items: [{ salesOrderItemId: otherOrder.itemId, quantity: '1', fefo: true }] }).expect(409);
    await postAsOwner('/warehouses/' + warehouse.id + '/inventory/issues', { productId: product.id, lotId: lot, locationId: bin, quantity: '1' }).expect(409);
    await postAsOwner(order.base + '/cancel').expect(201);
    trace = (await getAsOwner(base + '/trace').expect(200)).body;
    expect(trace).toMatchObject({ quantity: '5', reservedQuantity: '0', usableQuantity: '0', allocations: [] });
    expect(trace.events).toEqual(expect.arrayContaining([expect.objectContaining({ action: 'SALES_ORDER_RESERVED', quantity: '3' }), expect.objectContaining({ action: 'SALES_ORDER_CANCELLED', quantity: '3' })]));
  });

  it('traces a recalled batch from supplier receipt through shipment to the customer', async () => {
    const fixture = await createBusinessFixture();
    const { warehouse, product, supplier, customer } = fixture;
    const receiving = await createFlowLocation(warehouse.id, 'TRACE-REC', 'RECEIVING');
    const bin = await createFlowLocation(warehouse.id, 'TRACE-BIN', 'STORAGE');
    const pick = await createFlowLocation(warehouse.id, 'TRACE-PICK', 'PICKING');
    const pack = await createFlowLocation(warehouse.id, 'TRACE-PACK', 'PACKING');
    const ship = await createFlowLocation(warehouse.id, 'TRACE-SHIP', 'SHIPPING');
    const lot = (await postAsOwner('/products/' + product.id + '/lots', { code: 'TRACE-API' }).expect(201)).body.id;
    const base = '/products/' + product.id + '/lots/' + lot;
    const created = await postAsOwner('/purchase-orders', { supplierId: supplier.id, warehouseId: warehouse.id, currency: 'PLN' }).expect(201);
    const po = '/purchase-orders/' + created.body.id;
    const item = (await postAsOwner(po + '/items', { productId: product.id, orderedQuantity: '6.125', unitCost: '12.50' }).expect(201)).body;
    await postAsOwner(po + '/submit').expect(201);
    await postAsOwner(po + '/receipts', { items: [{ purchaseOrderItemId: item.id, quantity: '6.125', lotId: lot, receivingLocationId: receiving }] }).expect(201);
    await postAsOwner('/warehouses/' + warehouse.id + '/locations/transfers', { productId: product.id, lotId: lot, fromLocationId: receiving, toLocationId: bin, quantity: '6.125' }).expect(201);
    const order = await createLocationOrder(fixture, '2.125');
    await postAsOwner(order.base + '/reservations', { items: [{ salesOrderItemId: order.itemId, quantity: '2.125', lotId: lot }] }).expect(201);
    const move = (fromLocationId: string, toLocationId: string) => ({ salesOrderItemId: order.itemId, lotId: lot, fromLocationId, toLocationId, quantity: '2.125' });
    await postAsOwner(order.base + '/picks', move(bin, pick)).expect(201);
    await postAsOwner(order.base + '/packs', move(pick, pack)).expect(201);
    await postAsOwner(order.base + '/shipping-staging', move(pack, ship)).expect(201);
    const fulfillment = await postAsOwner(order.base + '/shipments', { items: [{ salesOrderItemId: order.itemId, quantity: '2.125', lotId: lot }] }).expect(201);
    await postAsOwner(base + '/recall', { reason: 'Traceability test' }).expect(200);
    const trace = (await getAsOwner(base + '/trace').expect(200)).body;
    expect(trace).toMatchObject({ lot: { id: lot, code: 'TRACE-API' }, quantity: '4', reservedQuantity: '0', usableQuantity: '0', allocations: [] });
    expect(trace.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'PRODUCT_LOT_RECEIVED', quantity: '6.125', purchaseOrderId: created.body.id, supplierId: supplier.id, supplierName: supplier.name, stockMovementId: expect.any(String) }),
      expect.objectContaining({ action: 'LOCATION_STOCK_TRANSFERRED', fromLocationId: receiving, toLocationId: bin, quantity: '6.125' }),
      expect.objectContaining({ action: 'SALES_ORDER_RESERVED', quantity: '2.125' }),
      expect.objectContaining({ action: 'SALES_ORDER_PICKED', fromLocationId: bin, toLocationId: pick, quantity: '2.125' }),
      expect.objectContaining({ action: 'SALES_ORDER_PACKED', fromLocationId: pick, toLocationId: pack, quantity: '2.125' }),
      expect.objectContaining({ action: 'SALES_ORDER_STAGED', fromLocationId: pack, toLocationId: ship, quantity: '2.125' }),
      expect.objectContaining({ action: 'PRODUCT_LOT_SHIPPED', customerId: customer.id, customerName: customer.name, fulfillmentId: fulfillment.body.fulfillmentId, quantity: '2.125', stockMovementId: expect.any(String) }),
      expect.objectContaining({ action: 'PRODUCT_LOT_RECALLED', reason: 'Traceability test' }),
    ]));
    expect(trace.events.filter((row: { action: string }) => row.action === 'PRODUCT_LOT_SHIPPED')).toHaveLength(1);
  });

  it('receives exact serial identities in system and named receiving locations without double counting stock', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const base = '/warehouses/' + warehouse.id;
    const serialPath = '/products/' + product.id + '/serials';
    const lot = (await postAsOwner('/products/' + product.id + '/lots', { code: 'SERIAL-LOT' }).expect(201)).body;
    const receiving = await createFlowLocation(warehouse.id, 'SER-REC', 'RECEIVING');
    const storage = await createFlowLocation(warehouse.id, 'SER-BIN', 'STORAGE');
    const prisma = await getPrisma();
    const direct = await postAsOwner(base + '/inventory/receipts', {
      productId: product.id, quantity: '2.000', serialNumbers: [' 0001 ', 'AbC'],
    }).expect(201);
    const system = await prisma.warehouseLocation.findUniqueOrThrow({ where: {
      warehouseId_code: { warehouseId: warehouse.id, code: '__SYSTEM_UNALLOCATED__' },
    } });
    await postAsOwner(base + '/locations/' + receiving + '/receipts', {
      productId: product.id, quantity: '2', lotId: lot.id, serialNumbers: ['abc', 'LOT-2'],
    }).expect(201);
    await postAsOwner(base + '/inventory/receipts', { productId: product.id, quantity: '0.5' }).expect(201);
    const list = (await getAsOwner(serialPath).expect(200)).body;
    expect(list).toHaveLength(4);
    expect(list).toEqual(expect.arrayContaining([
      expect.objectContaining({ serialNumber: '0001', lotId: null, warehouseId: warehouse.id, locationId: system.id, status: 'AVAILABLE' }),
      expect.objectContaining({ serialNumber: 'abc', lotId: lot.id, warehouseId: warehouse.id, locationId: receiving, status: 'AVAILABLE' }),
      expect.objectContaining({ serialNumber: 'AbC', locationId: system.id }),
    ]));
    const exact = (await getAsOwner(serialPath + '?serialNumber=0001').expect(200)).body;
    expect(exact).toHaveLength(1);
    expect((await getAsOwner(serialPath + '/' + exact[0].id).expect(200)).body).toEqual(exact[0]);
    expect((await getAsOwner(serialPath + '?limit=1&offset=1').expect(200)).body).toEqual([list[1]]);
    await getAsOwner(serialPath + '?limit=201').expect(400);
    expect(Number((await readInventory(warehouse.id, product.id, 'locations')).quantity)).toBe(4.5);
    expect((await getAsOwner('/products/' + product.id + '/lots/' + lot.id + '/inventory').expect(200)).body)
      .toEqual([expect.objectContaining({ locationId: receiving, quantity: '2' })]);
    const audit = await prisma.auditLog.findMany({ where: {
      organizationId: organizationA, entityType: 'ProductSerial', action: 'PRODUCT_SERIAL_RECEIVED',
      entityId: { in: list.map((row: { id: string }) => row.id) },
    } });
    expect(audit).toHaveLength(4);
    for (const log of audit) {
      const metadata = log.metadata as { stockMovementId: string; operationId: string; quantity: string; purchaseReceiptId: string | null };
      const movement = await prisma.stockMovement.findUniqueOrThrow({ where: { id: metadata.stockMovementId } });
      expect(movement.productId).toBe(product.id);
      expect(movement.operationId).toBe(metadata.operationId);
      expect(metadata.quantity).toBe('1');
      expect(metadata.purchaseReceiptId).toBeNull();
      if (log.entityId === exact[0].id) expect(metadata.operationId).toBe(direct.body.operationId);
    }
    await postAsOwner(base + '/locations/transfers', {
      productId: product.id, lotId: lot.id, quantity: '1', fromLocationId: receiving, toLocationId: storage,
    }).expect(409);
  });

  it('rejects invalid serialized receipts and duplicate identities atomically, including across warehouses', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const other = await createBusinessFixture();
    const base = '/warehouses/' + warehouse.id + '/inventory/receipts';
    const prisma = await getPrisma();
    const valid = { productId: product.id, quantity: '2', serialNumbers: ['DUP', 'UNIQUE'] };
    await postAsOwner(base, valid).expect(201);
    for (const serialNumbers of [null, [], [''], ['  '], ['a', ' a '], ['a'], ['a', 2], ['a', 'bad\nserial'], ['a', 'x'.repeat(129)], Array.from({ length: 101 }, (_, i) => String(i))]) {
      await postAsOwner(base, { ...valid, serialNumbers }).expect(400);
    }
    await postAsOwner(base, { ...valid, quantity: '1.5' }).expect(400);
    await postAsOwner(base, { ...valid, serialNumbers: ['NEW', 'DUP'] }).expect(409);
    await postAsOwner('/warehouses/' + other.warehouse.id + '/inventory/receipts', {
      productId: product.id, quantity: '1', serialNumbers: ['DUP'],
    }).expect(409);
    expect(await prisma.inventory.count({ where: { warehouseId: other.warehouse.id, productId: product.id } })).toBe(0);
    expect(await prisma.stockMovement.count({ where: { warehouseId: warehouse.id, productId: product.id } })).toBe(1);
    expect(await prisma.productSerial.count({ where: { organizationId: organizationA, productId: product.id } })).toBe(2);
    expect(Number((await readInventory(warehouse.id, product.id)).quantity)).toBe(2);
    const expired = (await postAsOwner('/products/' + product.id + '/lots', { code: 'SER-EXP', expiryDate: '2000-01-01' }).expect(201)).body;
    await postAsOwner(base, { productId: product.id, quantity: '1', serialNumbers: ['EXPIRED'], lotId: expired.id }).expect(409);
    expect(await prisma.productSerial.count({ where: { organizationId: organizationA, productId: product.id } })).toBe(2);
    // Same text is valid on a different product, not a second unit of this product.
    await postAsOwner('/warehouses/' + other.warehouse.id + '/inventory/receipts', {
      productId: other.product.id, quantity: '1', serialNumbers: ['DUP'],
    }).expect(201);
    const serialPath = '/products/' + product.id + '/serials';
    const first = (await getAsOwner(serialPath + '?serialNumber=DUP').expect(200)).body[0];
    const cross = await request(app.getHttpServer()).get('/organizations/' + organizationA + serialPath)
      .set('Authorization', 'Bearer ' + tokenB);
    expect([403, 404]).toContain(cross.status);
    await request(app.getHttpServer()).get('/organizations/' + organizationB + serialPath)
      .set('Authorization', 'Bearer ' + tokenB).expect(404);
    await getAsOwner('/products/' + other.product.id + '/serials/' + first.id).expect(404);
    await request(app.getHttpServer()).get('/organizations/' + organizationA + serialPath).expect(401);
  });

  it('records purchase receipt identity and rolls back every PO line on serial conflicts', async () => {
    const { warehouse, product, supplier } = await createBusinessFixture();
    const other = await createBusinessFixture();
    const receiving = await createFlowLocation(warehouse.id, 'SER-PO-REC', 'RECEIVING');
    const lot = (await postAsOwner('/products/' + product.id + '/lots', { code: 'SER-PO-LOT' }).expect(201)).body;
    await postAsOwner('/warehouses/' + warehouse.id + '/inventory/receipts', {
      productId: other.product.id, quantity: '1', serialNumbers: ['EXISTING'],
    }).expect(201);
    const po = (await postAsOwner('/purchase-orders', { supplierId: supplier.id, warehouseId: warehouse.id, currency: 'PLN' }).expect(201)).body;
    const path = '/purchase-orders/' + po.id;
    const item1 = (await postAsOwner(path + '/items', { productId: product.id, orderedQuantity: '2', unitCost: '10' }).expect(201)).body;
    const item2 = (await postAsOwner(path + '/items', { productId: other.product.id, orderedQuantity: '1', unitCost: '10' }).expect(201)).body;
    await postAsOwner(path + '/submit').expect(201);
    const line1 = { purchaseOrderItemId: item1.id, quantity: '2', lotId: lot.id, receivingLocationId: receiving, serialNumbers: ['PO-001', 'PO-002'] };
    const line2 = { purchaseOrderItemId: item2.id, quantity: '1', serialNumbers: ['EXISTING'] };
    const prisma = await getPrisma();
    await postAsOwner(path + '/receipts', { items: [line1, line2] }).expect(409);
    expect(await prisma.purchaseReceipt.count({ where: { purchaseOrderId: po.id } })).toBe(0);
    expect(await prisma.productSerial.count({ where: { organizationId: organizationA, productId: product.id } })).toBe(0);
    expect(await prisma.inventory.count({ where: { warehouseId: warehouse.id, productId: product.id } })).toBe(0);
    expect((await getAsOwner(path).expect(200)).body.status).toBe('SUBMITTED');
    const first = await postAsOwner(path + '/receipts', { items: [line1] }).expect(201);
    expect(first.body.status).toBe('PARTIALLY_RECEIVED');
    const second = await postAsOwner(path + '/receipts', { items: [{ ...line2, serialNumbers: ['PO-003'] }] }).expect(201);
    expect(second.body.status).toBe('RECEIVED');
    const rows = await prisma.productSerial.findMany({ where: { organizationId: organizationA, productId: product.id } });
    expect(rows).toHaveLength(2);
    const logs = await prisma.auditLog.findMany({ where: { organizationId: organizationA,
      action: 'PRODUCT_SERIAL_RECEIVED', entityId: { in: rows.map(row => row.id) } } });
    expect(logs).toHaveLength(2);
    for (const row of rows) {
      expect(row.locationId).toBe(receiving);
      expect(row.lotId).toBe(lot.id);
    }
    for (const log of logs) {
      const metadata = log.metadata as { purchaseReceiptId: string; stockMovementId: string };
      const movement = await prisma.stockMovement.findUniqueOrThrow({ where: { id: metadata.stockMovementId } });
      expect(movement.purchaseReceiptId).toBe(metadata.purchaseReceiptId);
      const receipt = await prisma.purchaseReceipt.findUniqueOrThrow({ where: { id: metadata.purchaseReceiptId } });
      expect(receipt.purchaseOrderId).toBe(po.id);
    }
    expect(Number((await readInventory(warehouse.id, product.id, 'locations')).quantity)).toBe(2);
    expect(Number((await readInventory(warehouse.id, other.product.id, 'locations')).quantity)).toBe(2);
  });

  it('protects serialized residuals from legacy issue adjustment transfer and reservation while allowing ordinary units', async () => {
    const fixture = await createBusinessFixture();
    const { warehouse, product } = fixture;
    const other = await createBusinessFixture();
    const base = '/warehouses/' + warehouse.id;
    await postAsOwner(base + '/inventory/receipts', { productId: product.id, quantity: '2', serialNumbers: ['S1', 'S2'] }).expect(201);
    await postAsOwner(base + '/inventory/receipts', { productId: product.id, quantity: '1.5' }).expect(201);
    await postAsOwner(base + '/inventory/issues', { productId: product.id, quantity: '2' }).expect(409);
    await postAsOwner(base + '/inventory/adjustments', { productId: product.id, delta: '-2', note: 'Serial protection' }).expect(409);
    await postAsOwner('/inventory/transfers', { productId: product.id, quantity: '2', fromWarehouseId: warehouse.id, toWarehouseId: other.warehouse.id }).expect(409);
    const order = await createLocationOrder(fixture, '3');
    await postAsOwner(order.base + '/reservations', { items: [{ salesOrderItemId: order.itemId, quantity: '2' }] }).expect(409);
    await postAsOwner(order.base + '/reservations', { items: [{ salesOrderItemId: order.itemId, quantity: '1' }] }).expect(201);
    await postAsOwner(order.base + '/cancel').expect(201);
    await postAsOwner(base + '/inventory/issues', { productId: product.id, quantity: '1.5' }).expect(201);
    await postAsOwner(base + '/inventory/issues', { productId: product.id, quantity: '0.001' }).expect(409);
    expect(Number((await readInventory(warehouse.id, product.id)).quantity)).toBe(2);
    const serials = (await getAsOwner('/products/' + product.id + '/serials').expect(200)).body;
    expect(serials).toHaveLength(2);
    expect(serials.every((row: { status: string }) => row.status === 'AVAILABLE')).toBe(true);
  });

  it('excludes serialized units when FEFO allocates non-serialized named stock', async () => {
    const fixture = await createBusinessFixture();
    const { warehouse, product } = fixture;
    const prisma = await getPrisma();
    const bin = await createFlowLocation(warehouse.id, 'SER-FEFO-A', 'STORAGE');
    const destination = await createFlowLocation(warehouse.id, 'SER-FEFO-B', 'STORAGE');
    const future = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
    const early = await createFefoLot(fixture, bin, 'SER-EARLY', '3', future(10));
    const late = await createFefoLot(fixture, bin, 'SER-LATE', '2', future(30));
    // Isolated fixture only: serial-aware putaway is not available in this phase.
    await prisma.productSerial.createMany({ data: ['EARLY-1', 'EARLY-2'].map(serialNumber => ({
      organizationId: organizationA, productId: product.id, warehouseId: warehouse.id,
      locationId: bin, lotId: early, serialNumber,
    })) });
    const base = '/warehouses/' + warehouse.id;
    await postAsOwner(base + '/inventory/issues', { productId: product.id, locationId: bin, lotId: early, quantity: '2' }).expect(409);
    await postAsOwner(base + '/locations/transfers', {
      productId: product.id, lotId: early, fromLocationId: bin, toLocationId: destination, quantity: '2',
    }).expect(409);
    const order = await createLocationOrder(fixture, '4');
    const reserve = (quantity: string, options: Record<string, unknown>) => ({
      items: [{ salesOrderItemId: order.itemId, quantity, ...options }],
    });
    await postAsOwner(order.base + '/reservations', reserve('2', { lotId: early })).expect(409);
    await postAsOwner(order.base + '/reservations', reserve('4', { fefo: true })).expect(409);
    expect(await prisma.salesLotAllocation.count({ where: { salesOrderItemId: order.itemId } })).toBe(0);
    await postAsOwner(order.base + '/reservations', reserve('3', { fefo: true })).expect(201);
    const rows = await prisma.salesLotAllocation.findMany({ where: { salesOrderItemId: order.itemId } });
    expect(rows.map(row => ({ lotId: row.lotId, quantity: row.quantity.toString() }))).toEqual(expect.arrayContaining([
      { lotId: early, quantity: '1' }, { lotId: late, quantity: '2' },
    ]));
    await postAsOwner(order.base + '/cancel').expect(201);
    expect(await prisma.productSerial.count({ where: { productId: product.id, status: 'AVAILABLE' } })).toBe(2);
  });

  it('serializes competing receipts of the same identity without orphan stock or movement', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const other = await createBusinessFixture();
    const payload = { productId: product.id, quantity: '1', serialNumbers: ['RACE'] };
    const results = await Promise.all([warehouse.id, other.warehouse.id].map(id =>
      postAsOwner('/warehouses/' + id + '/inventory/receipts', payload)));
    expect(results.map(response => response.status).sort()).toEqual([201, 409]);
    const prisma = await getPrisma();
    expect(await prisma.productSerial.count({ where: { organizationId: organizationA, productId: product.id } })).toBe(1);
    expect(await prisma.stockMovement.count({ where: { productId: product.id } })).toBe(1);
    const inventory = await prisma.inventory.findMany({ where: { productId: product.id } });
    expect(inventory).toHaveLength(1);
    expect(inventory[0].quantity.toString()).toBe('1');
  });

  it('puts away exact named and untracked serials without changing warehouse totals', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const base = '/warehouses/' + warehouse.id;
    const receiving = await createFlowLocation(warehouse.id, 'EXACT-REC', 'RECEIVING');
    const storage = await createFlowLocation(warehouse.id, 'EXACT-BIN', 'STORAGE');
    const prisma = await getPrisma();
    const lot = (await postAsOwner('/products/' + product.id + '/lots', { code: 'EXACT-LOT' }).expect(201)).body;
    await postAsOwner(base + '/locations/' + receiving + '/receipts', {
      productId: product.id, lotId: lot.id, quantity: '2', serialNumbers: ['001', '002'],
    }).expect(201);
    await postAsOwner(base + '/locations/' + receiving + '/receipts', {
      productId: product.id, quantity: '1', serialNumbers: ['003'],
    }).expect(201);
    const move = { productId: product.id, lotId: lot.id, fromLocationId: receiving, toLocationId: storage, quantity: '1', serialNumbers: ['001'] };
    await postAsOwner(base + '/locations/transfers', { ...move, serialNumbers: ['003'] }).expect(409);
    await postAsOwner(base + '/locations/transfers', { ...move, quantity: '2' }).expect(400);
    const original = await prisma.productSerial.findFirstOrThrow({ where: { productId: product.id, serialNumber: '001' } });
    const result = await postAsOwner(base + '/locations/transfers', move).expect(201);
    await postAsOwner(base + '/locations/transfers', move).expect(409);
    await postAsOwner(base + '/locations/transfers', { ...move, lotId: undefined, serialNumbers: ['003'] }).expect(201);
    const rows = await prisma.productSerial.findMany({ where: { productId: product.id } });
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: original.id, serialNumber: '001', locationId: storage, lotId: lot.id, status: 'AVAILABLE' }),
      expect.objectContaining({ serialNumber: '002', locationId: receiving, lotId: lot.id }),
      expect.objectContaining({ serialNumber: '003', locationId: storage, lotId: null }),
    ]));
    expect(Number((await readInventory(warehouse.id, product.id, 'locations')).quantity)).toBe(3);
    expect(await prisma.stockMovement.count({ where: { operationId: result.body.operationId } })).toBe(0);
    const event = await prisma.auditLog.findFirstOrThrow({ where: { entityId: original.id, action: 'PRODUCT_SERIAL_LOCATION_TRANSFERRED' } });
    expect(event.metadata).toMatchObject({ operationId: result.body.operationId, fromLocationId: receiving, toLocationId: storage });
  });

  it('transfers serial identity across warehouses with and without a lot and rolls back an invalid destination', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const other = await createBusinessFixture();
    const source = await createFlowLocation(warehouse.id, 'EXACT-FROM', 'STORAGE');
    const dest = await createFlowLocation(other.warehouse.id, 'EXACT-TO', 'STORAGE');
    const base = '/warehouses/' + warehouse.id;
    const lot = (await postAsOwner('/products/' + product.id + '/lots', { code: 'EXACT-CROSS' }).expect(201)).body;
    await postAsOwner(base + '/inventory/adjustments', { productId: product.id, lotId: lot.id,
      locationId: source, delta: '2', serialNumbers: ['N-1', 'N-2'], note: 'Counted exact units' }).expect(201);
    await postAsOwner(base + '/inventory/receipts', { productId: product.id, quantity: '1', serialNumbers: ['U-1'] }).expect(201);
    const prisma = await getPrisma();
    const original = await prisma.productSerial.findFirstOrThrow({ where: { productId: product.id, serialNumber: 'N-1' } });
    const body = { productId: product.id, lotId: lot.id, fromWarehouseId: warehouse.id, toWarehouseId: other.warehouse.id,
      fromLocationId: source, toLocationId: dest, quantity: '1', serialNumbers: ['N-1'] };
    await postAsOwner('/inventory/transfers', { ...body, toLocationId: source }).expect(404);
    expect((await prisma.productSerial.findUniqueOrThrow({ where: { id: original.id } })).locationId).toBe(source);
    expect(await prisma.inventory.count({ where: { warehouseId: other.warehouse.id, productId: product.id } })).toBe(0);
    const moved = await postAsOwner('/inventory/transfers', body).expect(201);
    await postAsOwner('/inventory/transfers', body).expect(409);
    await postAsOwner('/inventory/transfers', { ...body, lotId: undefined, fromLocationId: undefined, toLocationId: undefined, serialNumbers: ['U-1'] }).expect(201);
    expect(await prisma.productSerial.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({
      warehouseId: other.warehouse.id, locationId: dest, lotId: lot.id, status: 'AVAILABLE',
    });
    expect(Number((await readInventory(warehouse.id, product.id, 'locations')).quantity)).toBe(1);
    expect(Number((await readInventory(other.warehouse.id, product.id, 'locations')).quantity)).toBe(2);
    const logs = await prisma.auditLog.findMany({ where: { entityId: original.id, action: 'PRODUCT_SERIAL_TRANSFERRED' } });
    expect(logs).toHaveLength(1);
    const movements = await prisma.stockMovement.findMany({ where: { operationId: moved.body.operationId } });
    expect(movements).toHaveLength(2);
    expect(logs[0].metadata).toMatchObject({ operationId: moved.body.operationId,
      stockMovementId: movements.find(m => m.type === 'TRANSFER_OUT')!.id,
      destinationStockMovementId: movements.find(m => m.type === 'TRANSFER_IN')!.id });
  });

  it('issues a particular serial from physical stock and keeps its lifetime identity', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const base = '/warehouses/' + warehouse.id;
    const bin = await createFlowLocation(warehouse.id, 'EXACT-ISSUE', 'STORAGE');
    const prisma = await getPrisma();
    await postAsOwner(base + '/inventory/adjustments', { productId: product.id, locationId: bin,
      delta: '2', serialNumbers: ['OUT-A', 'OUT-B'], note: 'Physical count' }).expect(201);
    const body = { productId: product.id, locationId: bin, quantity: '1', serialNumbers: ['OUT-A'] };
    await postAsOwner(base + '/inventory/issues', { ...body, serialNumbers: ['OUT-A', 'OUT-B'] }).expect(400);
    await postAsOwner(base + '/inventory/issues', { ...body, locationId: undefined }).expect(409);
    const serial = await prisma.productSerial.findFirstOrThrow({ where: { productId: product.id, serialNumber: 'OUT-A' } });
    const response = await postAsOwner(base + '/inventory/issues', body).expect(201);
    await postAsOwner(base + '/inventory/issues', body).expect(409);
    await postAsOwner(base + '/inventory/receipts', { productId: product.id, quantity: '1', serialNumbers: ['OUT-A'] }).expect(409);
    expect(await prisma.productSerial.findUniqueOrThrow({ where: { id: serial.id } })).toMatchObject({ status: 'ISSUED', warehouseId: null, locationId: null });
    expect(Number((await readInventory(warehouse.id, product.id, 'locations')).quantity)).toBe(1);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: serial.id, action: 'PRODUCT_SERIAL_ISSUED' } });
    expect(audit.metadata).toMatchObject({ stockMovementId: response.body.movement.id, fromLocationId: bin, status: 'ISSUED' });
  });

  it('adjusts whole serial units and preserves recalled lot restrictions and disposal history', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const base = '/warehouses/' + warehouse.id;
    const bin = await createFlowLocation(warehouse.id, 'EXACT-COUNT', 'STORAGE');
    const lot = (await postAsOwner('/products/' + product.id + '/lots', { code: 'EXACT-COUNT-LOT' }).expect(201)).body;
    const prisma = await getPrisma();
    const body = { productId: product.id, lotId: lot.id, locationId: bin, note: 'Count correction' };
    await postAsOwner(base + '/inventory/adjustments', { ...body, delta: '1.5', serialNumbers: ['COUNT-A'] }).expect(400);
    const added = await postAsOwner(base + '/inventory/adjustments', { ...body, delta: '2', serialNumbers: ['COUNT-A', 'COUNT-B'] }).expect(201);
    await postAsOwner(base + '/inventory/adjustments', { ...body, delta: '2', serialNumbers: ['COUNT-C', 'COUNT-A'] }).expect(409);
    expect(await prisma.productSerial.count({ where: { productId: product.id } })).toBe(2);
    await prisma.productLot.update({ where: { id: lot.id }, data: { recalledAt: new Date() } });
    await postAsOwner(base + '/inventory/issues', { ...body, quantity: '1', serialNumbers: ['COUNT-A'] }).expect(409);
    await postAsOwner(base + '/inventory/adjustments', { ...body, delta: '1', serialNumbers: ['COUNT-C'] }).expect(409);
    const removed = await postAsOwner(base + '/inventory/adjustments', { ...body, delta: '-1', serialNumbers: ['COUNT-A'] }).expect(201);
    await postAsOwner(base + '/inventory/adjustments', { ...body, delta: '-1', serialNumbers: ['COUNT-A'] }).expect(409);
    const row = await prisma.productSerial.findFirstOrThrow({ where: { productId: product.id, serialNumber: 'COUNT-A' } });
    expect(row).toMatchObject({ status: 'DISPOSED', lotId: lot.id, warehouseId: null, locationId: null });
    const events = await prisma.auditLog.findMany({ where: { entityId: row.id } });
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'PRODUCT_SERIAL_ADJUSTED_IN', metadata: expect.objectContaining({ stockMovementId: added.body.movement.id }) }),
      expect.objectContaining({ action: 'PRODUCT_SERIAL_ADJUSTED_OUT', metadata: expect.objectContaining({ stockMovementId: removed.body.movement.id }) }),
    ]));
    expect(Number((await readInventory(warehouse.id, product.id, 'locations')).quantity)).toBe(1);
  });

  it('allows only one concurrent issue of the same serial and leaves ordinary stock unchanged', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const base = '/warehouses/' + warehouse.id;
    await postAsOwner(base + '/inventory/receipts', { productId: product.id, quantity: '1', serialNumbers: ['RACE-ISSUE'] }).expect(201);
    await postAsOwner(base + '/inventory/receipts', { productId: product.id, quantity: '2' }).expect(201);
    const body = { productId: product.id, quantity: '1', serialNumbers: ['RACE-ISSUE'] };
    const results = await Promise.all([postAsOwner(base + '/inventory/issues', body), postAsOwner(base + '/inventory/issues', body)]);
    expect(results.map(r => r.status).sort()).toEqual([201, 409]);
    const prisma = await getPrisma();
    expect(await prisma.stockMovement.count({ where: { productId: product.id, type: 'ISSUE' } })).toBe(1);
    expect(Number((await readInventory(warehouse.id, product.id)).quantity)).toBe(2);
  });

  it('rejects serial operations on wrong products, wrong lots and another organization', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const other = await createBusinessFixture();
    const base = '/warehouses/' + warehouse.id;
    const receiving = await createFlowLocation(warehouse.id, 'CHECK-REC', 'RECEIVING');
    const storage = await createFlowLocation(warehouse.id, 'CHECK-BIN', 'STORAGE');
    const lot = (await postAsOwner('/products/' + product.id + '/lots', { code: 'CHECK-LOT' }).expect(201)).body;
    await postAsOwner(base + '/locations/' + receiving + '/receipts', {
      productId: product.id, lotId: lot.id, quantity: '1', serialNumbers: ['CHECK'],
    }).expect(201);
    await postAsOwner(base + '/locations/' + receiving + '/receipts', { productId: other.product.id, quantity: '1' }).expect(201);
    const body = { productId: product.id, lotId: lot.id, fromLocationId: receiving, toLocationId: storage, quantity: '1', serialNumbers: ['CHECK'] };
    await postAsOwner(base + '/locations/transfers', { ...body, lotId: undefined }).expect(409);
    await postAsOwner(base + '/locations/transfers', { ...body, productId: other.product.id, lotId: undefined }).expect(409);
    const rejected = await request(app.getHttpServer()).post('/organizations/' + organizationA + base + '/locations/transfers')
      .set('Authorization', 'Bearer ' + tokenB).send(body);
    expect([403, 404]).toContain(rejected.status);
    const prisma = await getPrisma();
    expect(await prisma.productSerial.findFirstOrThrow({ where: { productId: product.id, serialNumber: 'CHECK' } })).toMatchObject({
      locationId: receiving, status: 'AVAILABLE', lotId: lot.id,
    });
    expect(Number((await readInventory(warehouse.id, product.id, 'locations')).quantity)).toBe(1);
  });

  async function serialOrderFixture(withLot = false) {
    const fixture = await createBusinessFixture();
    const { warehouse, product } = fixture;
    const receiving = await createFlowLocation(warehouse.id, 'SO-SERIAL-REC', 'RECEIVING');
    const bin = await createFlowLocation(warehouse.id, 'SO-SERIAL-BIN', 'STORAGE');
    const pick = await createFlowLocation(warehouse.id, 'SO-SERIAL-PICK', 'PICKING');
    const pack = await createFlowLocation(warehouse.id, 'SO-SERIAL-PACK', 'PACKING');
    const ship = await createFlowLocation(warehouse.id, 'SO-SERIAL-SHIP', 'SHIPPING');
    const lotId: string | undefined = withLot
      ? (await postAsOwner('/products/' + product.id + '/lots', { code: 'SO-SERIAL-LOT' }).expect(201)).body.id
      : undefined;
    await postAsOwner('/warehouses/' + warehouse.id + '/locations/' + receiving + '/receipts', {
      productId: product.id, ...(lotId ? { lotId } : {}), quantity: '3', serialNumbers: ['SO-001', 'SO-002', 'SO-003'],
    }).expect(201);
    await postAsOwner('/warehouses/' + warehouse.id + '/locations/transfers', {
      productId: product.id, ...(lotId ? { lotId } : {}), quantity: '3',
      fromLocationId: receiving, toLocationId: bin, serialNumbers: ['SO-001', 'SO-002', 'SO-003'],
    }).expect(201);
    return { fixture, bin, pick, pack, ship, lotId };
  }

  it('reserves and ships exact serials through picking packing and staging', async () => {
    const { fixture, bin, pick, pack, ship, lotId } = await serialOrderFixture(true);
    const order = await createLocationOrder(fixture, '3');
    const line = (serialNumbers: string[]) => ({ salesOrderItemId: order.itemId, quantity: String(serialNumbers.length), lotId, serialNumbers });
    await postAsOwner(order.base + '/reservations', { items: [{ ...line(['SO-001']), locationId: bin }] }).expect(201);
    await postAsOwner(order.base + '/reservations', { items: [{ ...line(['SO-002', 'SO-003']), locationId: bin }] }).expect(201);
    const move = (fromLocationId: string, toLocationId: string, serialNumbers: string[]) => ({
      ...line(serialNumbers), fromLocationId, toLocationId,
    });
    await postAsOwner(order.base + '/picks', move(bin, pick, ['SO-001', 'SO-002', 'SO-003'])).expect(201);
    await postAsOwner(order.base + '/packs', move(pick, pack, ['SO-001', 'SO-002', 'SO-003'])).expect(201);
    await postAsOwner(order.base + '/shipping-staging', move(pack, ship, ['SO-001', 'SO-002', 'SO-003'])).expect(201);
    await postAsOwner(order.base + '/shipments', { items: [line(['SO-002'])] }).expect(201);
    await postAsOwner(order.base + '/shipments', { items: [line(['SO-002'])] }).expect(409);
    await postAsOwner(order.base + '/shipments', { items: [line(['SO-001', 'SO-003'])] }).expect(201);
    const prisma = await getPrisma();
    expect(await prisma.productSerial.count({ where: { productId: fixture.product.id, status: 'SHIPPED' } })).toBe(3);
    expect(await prisma.auditLog.count({ where: { organizationId: organizationA, action: 'PRODUCT_SERIAL_SHIPPED' } })).toBeGreaterThanOrEqual(3);
  });

  it('releases exact serial reservations on cancellation after picking', async () => {
    const { fixture, bin, pick } = await serialOrderFixture();
    const order = await createLocationOrder(fixture, '2');
    const line = { salesOrderItemId: order.itemId, quantity: '2', serialNumbers: ['SO-001', 'SO-002'] };
    await postAsOwner(order.base + '/reservations', { items: [{ ...line, locationId: bin }] }).expect(201);
    await postAsOwner(order.base + '/picks', { ...line, fromLocationId: bin, toLocationId: pick }).expect(201);
    await postAsOwner(order.base + '/cancel', {}).expect(201);
    const prisma = await getPrisma();
    expect(await prisma.productSerial.count({ where: { productId: fixture.product.id, locationId: pick,
      status: 'AVAILABLE', salesOrderItemId: null } })).toBe(2);
  });

  it('rejects duplicate serial reservations and competing orders atomically', async () => {
    const { fixture, bin } = await serialOrderFixture();
    const a = await createLocationOrder(fixture, '1');
    const b = await createLocationOrder(fixture, '1');
    const reserve = (order: typeof a) => postAsOwner(order.base + '/reservations', {
      items: [{ salesOrderItemId: order.itemId, locationId: bin, quantity: '1', serialNumbers: ['SO-001'] }],
    });
    const results = await Promise.all([reserve(a), reserve(b)]);
    expect(results.map(r => r.status).sort()).toEqual([201, 409]);
    const prisma = await getPrisma();
    expect(await prisma.productSerial.count({ where: { productId: fixture.product.id, status: 'RESERVED' } })).toBe(1);
  });

  it('rejects wrong serial quantities and generic movement of reserved serials', async () => {
    const { fixture, bin, pick } = await serialOrderFixture();
    const order = await createLocationOrder(fixture, '2');
    const line = { salesOrderItemId: order.itemId, locationId: bin, quantity: '2', serialNumbers: ['SO-001'] };
    await postAsOwner(order.base + '/reservations', { items: [line] }).expect(400);
    await postAsOwner(order.base + '/reservations', { items: [{ ...line, quantity: '1' }] }).expect(201);
    await postAsOwner(order.base + '/picks', { salesOrderItemId: order.itemId, fromLocationId: bin,
      toLocationId: pick, quantity: '1' }).expect(409);
    await postAsOwner(order.base + '/picks', { salesOrderItemId: order.itemId, fromLocationId: bin,
      toLocationId: pick, quantity: '1', serialNumbers: ['SO-002'] }).expect(409);
  });

  async function shipSerialReturnFixture() {
    const { fixture, bin, pick, pack, ship, lotId } = await serialOrderFixture(true);
    const order = await createLocationOrder(fixture, '2');
    const line = {
      salesOrderItemId: order.itemId, quantity: '2', lotId, serialNumbers: ['SO-001', 'SO-002'],
    };
    await postAsOwner(order.base + '/reservations', { items: [{ ...line, locationId: bin }] }).expect(201);
    await postAsOwner(order.base + '/picks', { ...line, fromLocationId: bin, toLocationId: pick }).expect(201);
    await postAsOwner(order.base + '/packs', { ...line, fromLocationId: pick, toLocationId: pack }).expect(201);
    await postAsOwner(order.base + '/shipping-staging', { ...line, fromLocationId: pack, toLocationId: ship }).expect(201);
    await postAsOwner(order.base + '/shipments', { items: [line] }).expect(201);

    const prisma = await getPrisma();
    async function returnScope(serialNumber: string) {
      const serial = await prisma.productSerial.findFirstOrThrow({
        where: { organizationId: organizationA, productId: fixture.product.id, serialNumber },
      });
      const base = '/products/' + fixture.product.id + '/serials/' + serial.id;
      const trace = await request(app.getHttpServer())
        .get('/organizations/' + organizationA + base + '/traceability')
        .set('Authorization', 'Bearer ' + tokenA)
        .expect(200);
      const event = trace.body.find((row: { action: string }) => row.action === 'PRODUCT_SERIAL_SHIPPED');
      expect(event.references).toMatchObject({ warehouseId: fixture.warehouse.id, salesOrderItemId: order.itemId });
      expect(event.references.fulfillmentId).toBeTruthy();
      return { serial, base, shipmentEventId: event.id as string };
    }
    return { fixture, bin, pick, lotId, prisma, returnScope };
  }

  it('returns a shipped serial to its original lot once and leaves the other unit outside stock', async () => {
    const { fixture, bin, pick, lotId, prisma, returnScope } = await shipSerialReturnFixture();
    const { serial, base, shipmentEventId } = await returnScope('SO-001');
    const other = await returnScope('SO-002');
    const qty = async () => Number((await readInventory(fixture.warehouse.id, fixture.product.id, 'locations')).quantity);
    const before = await qty();
    await postAsOwner(base + '/returns', { shipmentEventId: other.shipmentEventId, reason: 'Wrong unit' }).expect(409);
    const body = { shipmentEventId, reason: 'Packaging damaged' };
    const opened = await postAsOwner(base + '/returns', body).expect(201);
    const route = base + '/returns/' + opened.body.id;
    expect(opened.body.status).toBe('AUTHORIZED');
    expect((await postAsOwner(base + '/returns', body).expect(201)).body.id).toBe(opened.body.id);
    await postAsOwner(route + '/restock', { locationId: bin }).expect(409);
    await postAsOwner(route + '/receive').expect(200);
    expect(await qty()).toBe(before);
    await postAsOwner(route + '/restock', { locationId: pick }).expect(404);
    const restock = () => postAsOwner(route + '/restock', { locationId: bin }).expect(200);
    const results = await Promise.all([restock(), restock()]);
    expect(results.map(r => r.body.status)).toEqual(['RESTOCKED', 'RESTOCKED']);
    expect(await qty()).toBe(before + 1);
    expect(await prisma.productSerial.findUniqueOrThrow({ where: { id: serial.id } })).toMatchObject({
      status: 'AVAILABLE', lotId, locationId: bin,
    });
    expect(await prisma.stockMovement.count({ where: { operationId: opened.body.id, type: 'RECEIPT' } })).toBe(1);
    const lotStock = await prisma.lotInventory.findFirstOrThrow({
      where: { warehouseId: fixture.warehouse.id, locationId: bin, productId: fixture.product.id, lotId },
    });
    expect(Number(lotStock.quantity)).toBe(before + 1);
    expect(await prisma.productSerial.findUniqueOrThrow({ where: { id: other.serial.id } })).toMatchObject({
      status: 'SHIPPED', locationId: null,
    });
    await postAsOwner(route + '/dispose').expect(409);
  });

  it('disposes of a received return without crediting inventory and scopes history to the organization', async () => {
    const { fixture, prisma, returnScope } = await shipSerialReturnFixture();
    const { serial, base, shipmentEventId } = await returnScope('SO-002');
    const opened = await postAsOwner(base + '/returns', { shipmentEventId, reason: 'Damaged' }).expect(201);
    const route = base + '/returns/' + opened.body.id;
    await postAsOwner(route + '/dispose').expect(409);
    await postAsOwner(route + '/receive').expect(200);
    const disposed = await postAsOwner(route + '/dispose').expect(200);
    expect(disposed.body.status).toBe('DISPOSED');
    await postAsOwner(route + '/dispose').expect(200);
    expect(await prisma.productSerial.findUniqueOrThrow({ where: { id: serial.id } })).toMatchObject({
      status: 'DISPOSED', warehouseId: null, locationId: null,
    });
    expect(await prisma.stockMovement.count({ where: { operationId: opened.body.id } })).toBe(0);
    expect(Number((await readInventory(fixture.warehouse.id, fixture.product.id, 'locations')).quantity)).toBe(1);
    const isolated = await request(app.getHttpServer()).get('/organizations/' + organizationB + base + '/traceability')
      .set('Authorization', 'Bearer ' + tokenB);
    expect(isolated.status).toBe(404);
    const events = await request(app.getHttpServer()).get('/organizations/' + organizationA + base + '/traceability')
      .set('Authorization', 'Bearer ' + tokenA).expect(200);
    const disposal = events.body.filter((event: { action: string }) => event.action === 'PRODUCT_SERIAL_RETURN_DISPOSED');
    expect(disposal).toHaveLength(1);
    expect(disposal[0].references).toMatchObject({ returnId: opened.body.id, shipmentEventId });
  });

  it('creates lists filters and cancels a draft with audit and version checks', async () => {
    const { warehouse } = await createBusinessFixture();
    const path = '/stocktakes';
    const draft = (await postAsOwner(path, { warehouseId: warehouse.id }).expect(201)).body;
    expect(draft).toMatchObject({ organizationId: organizationA, warehouseId: warehouse.id, status: 'DRAFT', version: 0, lineCount: 0 });
    const detail = path + '/' + draft.id;
    await getAsOwner(detail).expect(200);
    expect((await getAsOwner(path + '?warehouseId=' + warehouse.id + '&status=DRAFT&limit=1&offset=0').expect(200)).body).toHaveLength(1);
    await postAsOwner(detail + '/cancel', { version: 2 }).expect(409);
    const cancelled = await postAsOwner(detail + '/cancel', { version: 0 }).expect(200);
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED', version: 1 });
    await postAsOwner(detail + '/start', { version: 1 }).expect(409);
    await postAsOwner(detail + '/cancel', { version: 1 }).expect(409);
    const db = await getPrisma();
    expect(await db.auditLog.count({ where: { entityId: draft.id, entityType: 'Stocktake', organizationId: organizationA } })).toBe(2);
  });

  it('validates stocktake input and rolls back an empty or inactive warehouse start', async () => {
    const { warehouse } = await createBusinessFixture();
    const input = { warehouseId: warehouse.id };
    await postAsOwner('/stocktakes', { ...input, status: 'APPROVED' }).expect(400);
    await postAsOwner('/stocktakes', { warehouseId: 'invalid' }).expect(400);
    await getAsOwner('/stocktakes?limit=101').expect(400);
    await getAsOwner('/stocktakes?status=INVALID').expect(400);
    const draft = (await postAsOwner('/stocktakes', input).expect(201)).body;
    const path = '/stocktakes/' + draft.id;
    await postAsOwner(path + '/start', { version: -1 }).expect(400);
    await postAsOwner(path + '/start', { version: 0 }).expect(409);
    const db = await getPrisma();
    await db.warehouse.update({ where: { id: warehouse.id }, data: { isActive: false } });
    await postAsOwner('/stocktakes', input).expect(409);
    await postAsOwner(path + '/start', { version: 0 }).expect(409);
    expect((await getAsOwner(path).expect(200)).body).toMatchObject({ status: 'DRAFT', version: 0, startedAt: null, lineCount: 0 });
    expect(await db.auditLog.count({ where: { entityId: draft.id, action: 'STOCKTAKE_STARTED' } })).toBe(0);
  });

  it('isolates stocktakes by tenant and allows workers to read without managing sessions', async () => {
    const { warehouse } = await createBusinessFixture();
    const db = await getPrisma();
    const input = { warehouseId: warehouse.id };
    const draft = (await postAsOwner('/stocktakes', input).expect(201)).body;
    const root = '/organizations/' + organizationA + '/stocktakes';
    const other = '/organizations/' + organizationB + '/stocktakes';
    const auth = 'Bearer ' + tokenB;
    const server = app.getHttpServer();
    await request(server).get(root).expect(401);
    await request(server).get(root).set('Authorization', auth).expect(403);
    await request(server).get(other + '/' + draft.id).set('Authorization', auth).expect(404);
    await request(server).post(other).set('Authorization', auth).send(input).expect(404);
    const user = await request(server).get('/auth/me').set('Authorization', auth).expect(200);
    const userId = (user.body.user ?? user.body).id;
    await db.membership.create({ data: { organizationId: organizationA, userId, role: 'WORKER' } });
    try {
      await request(server).get(root + '/' + draft.id).set('Authorization', auth).expect(200);
      await request(server).post(root).set('Authorization', auth).send(input).expect(403);
      for (const op of ['start', 'cancel']) {
        await request(server).post(root + '/' + draft.id + '/' + op).set('Authorization', auth).send({ version: 0 }).expect(403);
      }
    } finally {
      await db.membership.delete({ where: { userId_organizationId: { userId, organizationId: organizationA } } });
    }
  });

  it('snapshots ordinary lot and serialized stock exactly once and preserves historical lines', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const db = await getPrisma();
    const location = await createFlowLocation(warehouse.id, 'COUNT-REC', 'RECEIVING');
    const receipt = '/warehouses/' + warehouse.id + '/locations/' + location + '/receipts';
    const lotId = (await postAsOwner('/products/' + product.id + '/lots', { code: 'COUNT-LOT' }).expect(201)).body.id;
    for (const data of [{ quantity: '2.125' }, { quantity: '3', lotId }, { quantity: '1', serialNumbers: ['SC-A'] },
      { quantity: '1', lotId, serialNumbers: ['SC-B'] }]) {
      await postAsOwner(receipt, { productId: product.id, ...data }).expect(201);
    }
    const draft = (await postAsOwner('/stocktakes', { warehouseId: warehouse.id }).expect(201)).body;
    const path = '/stocktakes/' + draft.id;
    const started = (await postAsOwner(path + '/start', { version: 0 }).expect(200)).body;
    expect(started).toMatchObject({ status: 'IN_PROGRESS', version: 1, lineCount: 4 });
    const lines = await db.stocktakeLine.findMany({ where: { stocktakeId: draft.id } });
    expect(lines.filter(line => line.serialId)).toHaveLength(2);
    expect(lines.every(line => line.countedQuantity === null && line.locationId === location)).toBe(true);
    expect(lines.map(line => Number(line.expectedQuantity)).sort()).toEqual([1, 1, 2.125, 3]);
    expect(Number((await readLocationStock(warehouse.id, location, product.id)).quantity)).toBe(7.125);
    await postAsOwner(receipt, { productId: product.id, quantity: '1' }).expect(201);
    await postAsOwner(path + '/cancel', { version: 1 }).expect(200);
    const sum = await db.stocktakeLine.aggregate({ where: { stocktakeId: draft.id }, _sum: { expectedQuantity: true } });
    expect(Number(sum._sum.expectedQuantity)).toBe(7.125);
    expect(Number((await readLocationStock(warehouse.id, location, product.id)).quantity)).toBe(8.125);
  });

  it('accepts only one concurrent stocktake start and audit event', async () => {
    const { warehouse, product } = await createBusinessFixture();
    await postAsOwner('/warehouses/' + warehouse.id + '/inventory/receipts', { productId: product.id, quantity: '3' }).expect(201);
    const draft = (await postAsOwner('/stocktakes', { warehouseId: warehouse.id }).expect(201)).body;
    const start = () => postAsOwner('/stocktakes/' + draft.id + '/start', { version: 0 });
    const responses = await Promise.all([start(), start()]);
    expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
    const db = await getPrisma();
    expect(await db.stocktakeLine.count({ where: { stocktakeId: draft.id } })).toBe(1);
    expect(await db.auditLog.count({ where: { entityId: draft.id, action: 'STOCKTAKE_STARTED' } })).toBe(1);
  });

  async function countingFixture(serial = false) {
    const { warehouse, product } = await createBusinessFixture();
    const receipt = '/warehouses/' + warehouse.id + '/inventory/receipts';
    await postAsOwner(receipt, { productId: product.id, quantity: '2.125' }).expect(201);
    if (serial) {
      const lotId = (await postAsOwner('/products/' + product.id + '/lots', { code: 'PC-LOT' }).expect(201)).body.id;
      await postAsOwner(receipt, { productId: product.id, lotId, quantity: '1', serialNumbers: ['PC-' + randomUUID()] }).expect(201);
    }
    const draft = (await postAsOwner('/stocktakes', { warehouseId: warehouse.id }).expect(201)).body;
    const path = '/stocktakes/' + draft.id;
    await postAsOwner(path + '/start', { version: 0 }).expect(200);
    const page = (await getAsOwner(path + '/lines').expect(200)).body;
    const line = page.items.find((item: { serialId: string | null }) => !item.serialId);
    return { path, page, line, warehouse, product, endpoint: path + '/lines/' + line.id + '/count' };
  }

  it('physical counting distinguishes zero and missing, computes decimals and leaves stock unchanged', async () => {
    const { path, page, endpoint, warehouse, product } = await countingFixture();
    const db = await getPrisma();
    const scope = { warehouseId: warehouse.id, productId: product.id };
    const balances = async () => Promise.all([
      db.inventory.findMany({ where: scope }), db.locationInventory.findMany({ where: scope }),
      db.stockMovement.count({ where: scope }),
    ]);
    const before = await balances();
    expect(page).toMatchObject({ remaining: 1, total: 1, version: 1, items: [
      { expectedQuantity: '2.125', countedQuantity: null, difference: null, version: 0 },
    ] });
    await postAsOwner(path + '/submit', { version: 1 }).expect(409);
    await postAsOwner(endpoint, { version: 1, lineVersion: 0, countedQuantity: '0' }).expect(200);
    expect((await getAsOwner(path + '/lines').expect(200)).body).toMatchObject({
      remaining: 0, items: [{ countedQuantity: '0', difference: '-2.125', version: 1 }],
    });
    await postAsOwner(endpoint, { version: 2, lineVersion: 1, countedQuantity: '2.126' }).expect(200);
    expect((await getAsOwner(path + '/lines').expect(200)).body.items[0].difference).toBe('0.001');
    const sent = await postAsOwner(path + '/submit', { version: 3 }).expect(200);
    expect(sent.body).toMatchObject({ status: 'SUBMITTED', version: 4, submittedAt: expect.any(String) });
    await postAsOwner(endpoint, { version: 4, lineVersion: 2, countedQuantity: '3' }).expect(409);
    expect(await balances()).toEqual(before);
  });

  it('physical counting rejects invalid values, unknown fields and stale versions atomically', async () => {
    const { endpoint, path } = await countingFixture();
    const base = { version: 1, lineVersion: 0, countedQuantity: '1' };
    for (const countedQuantity of [-1, 0, null, '', '1e3', '-1', '1.0001', '1,5', '1000000000000000']) {
      await postAsOwner(endpoint, { ...base, countedQuantity }).expect(400);
    }
    await postAsOwner(endpoint, { ...base, expectedQuantity: '0' }).expect(400);
    await postAsOwner(endpoint, { ...base, version: 0 }).expect(409);
    await postAsOwner(endpoint, { ...base, lineVersion: 1 }).expect(409);
    await getAsOwner(path + '/lines?limit=101').expect(400);
    expect((await getAsOwner(path).expect(200)).body.version).toBe(1);
  });

  it('physical counting filters serials and lots, rejects fractions and reopens only one line', async () => {
    const { path, page, endpoint, line } = await countingFixture(true);
    const s = page.items.find((item: { serialId: string | null }) => item.serialId);
    const url = path + '/lines/' + s.id;
    expect(s.lotCode).toBe('PC-LOT');
    const filter = '?serialId=' + s.serialId + '&lotId=' + s.lotId + '&locationId=' + s.locationId + '&productId=' + s.productId;
    expect((await getAsOwner(path + '/lines' + filter).expect(200)).body).toMatchObject({ total: 2, matched: 1, items: [{ id: s.id }] });
    expect((await getAsOwner(path + '/lines?limit=1&offset=1').expect(200)).body.items).toHaveLength(1);
    for (const countedQuantity of ['0.5', '2']) {
      await postAsOwner(url + '/count', { version: 1, lineVersion: 0, countedQuantity }).expect(400);
    }
    await postAsOwner(url + '/count', { version: 1, lineVersion: 0, countedQuantity: '1' }).expect(200);
    await postAsOwner(path + '/submit', { version: 2 }).expect(409);
    await postAsOwner(endpoint, { version: 2, lineVersion: 0, countedQuantity: '3' }).expect(200);
    await postAsOwner(path + '/submit', { version: 3 }).expect(200);
    const opened = await postAsOwner(url + '/recount', { version: 4, lineVersion: 1 }).expect(200);
    expect(opened.body).toMatchObject({ version: 5, status: 'IN_PROGRESS', submittedAt: null });
    const check = (await getAsOwner(path + '/lines').expect(200)).body;
    expect(check.remaining).toBe(1);
    expect(check.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: s.id, countedAt: null, countedById: null, countedQuantity: null, version: 2 }),
      expect.objectContaining({ id: line.id, countedQuantity: '3', version: 1 }),
    ]));
    await postAsOwner(url + '/count', { version: 5, lineVersion: 2, countedQuantity: '0' }).expect(200);
    await postAsOwner(path + '/submit', { version: 6 }).expect(200);
    const db = await getPrisma();
    expect(await db.auditLog.count({ where: { entityId: page.id, action: 'STOCKTAKE_SUBMITTED' } })).toBe(2);
    const event = await db.auditLog.findFirstOrThrow({ where: { entityId: page.id, action: 'STOCKTAKE_RECOUNT_REQUESTED' } });
    expect(event.metadata).toMatchObject({ previousQuantity: '1', lineId: s.id });
  });

  it('physical counting rejects cross-session and cross-tenant access', async () => {
    const { path, endpoint } = await countingFixture();
    const other = await countingFixture();
    const input = { version: 1, lineVersion: 0, countedQuantity: '1' };
    await postAsOwner(path + '/lines/' + other.line.id + '/count', input).expect(404);
    const server = app.getHttpServer();
    const auth = 'Bearer ' + tokenB;
    await request(server).get('/organizations/' + organizationA + path + '/lines').expect(401);
    await request(server).get('/organizations/' + organizationB + path + '/lines').set('Authorization', auth).expect(404);
    await request(server).post('/organizations/' + organizationB + endpoint).set('Authorization', auth).send(input).expect(404);
    await postAsOwner(path + '/cancel', { version: 1 }).expect(200);
    await postAsOwner(endpoint, { ...input, version: 2 }).expect(409);
  });

  it('physical counting permits worker counting and submission but protects recount', async () => {
    const { path, endpoint, line } = await countingFixture();
    const db = await getPrisma();
    const server = app.getHttpServer();
    const auth = 'Bearer ' + tokenB;
    const user = await request(server).get('/auth/me').set('Authorization', auth).expect(200);
    const userId = (user.body.user ?? user.body).id;
    const worker = (url: string) => request(server).post('/organizations/' + organizationA + url).set('Authorization', auth);
    await db.membership.create({ data: { organizationId: organizationA, userId, role: 'WORKER' } });
    try {
      await worker(endpoint).send({ version: 1, lineVersion: 0, countedQuantity: '2' }).expect(200);
      await worker(path + '/submit').send({ version: 2 }).expect(200);
      await worker(path + '/lines/' + line.id + '/recount').send({ version: 3, lineVersion: 1 }).expect(403);
      expect((await getAsOwner(path + '/lines').expect(200)).body.items[0].countedById).toBe(userId);
    } finally {
      await db.membership.delete({ where: { userId_organizationId: { userId, organizationId: organizationA } } });
    }
  });

  it('physical counting accepts one competing write and one audit event', async () => {
    const { endpoint, page } = await countingFixture();
    const responses = await Promise.all(['1', '2'].map(countedQuantity =>
      postAsOwner(endpoint, { version: 1, lineVersion: 0, countedQuantity })));
    expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
    const db = await getPrisma();
    expect(await db.auditLog.count({ where: { entityId: page.id, action: 'STOCKTAKE_COUNTED' } })).toBe(1);
  });

  const settlement = (version: number, disposeSerialIds: string[] = []) =>
    ({ version, reason: 'Verified recount', disposeSerialIds });

  async function submittedCount(quantity: string) {
    const f = await countingFixture();
    await postAsOwner(f.endpoint, { version: 1, lineVersion: 0, countedQuantity: quantity }).expect(200);
    await postAsOwner(f.path + '/submit', { version: 2 }).expect(200);
    return f;
  }

  it('reconciliation approves without mutation, credits a decimal surplus once and links the audit', async () => {
    const { path, page, warehouse, product } = await submittedCount('2.126');
    const db = await getPrisma();
    const scope = { warehouseId: warehouse.id, productId: product.id };
    const balance = async () => (await db.inventory.findUniqueOrThrow({ where: { warehouseId_productId: scope } })).quantity.toFixed();
    await postAsOwner(path + '/reconcile', settlement(3)).expect(409);
    await postAsOwner(path + '/approve', { version: 2 }).expect(409);
    const approved = await postAsOwner(path + '/approve', { version: 3 }).expect(200);
    expect(approved.body).toMatchObject({ status: 'APPROVED', version: 4, approvedAt: expect.any(String) });
    expect(await balance()).toBe('2.125');
    await postAsOwner(path + '/reconcile', { version: 4, reason: 'Verified' }).expect(400);
    await postAsOwner(path + '/reconcile', { ...settlement(4), reason: ' ' }).expect(400);
    const result = await postAsOwner(path + '/reconcile', settlement(4)).expect(200);
    expect(result.body).toMatchObject({ status: 'RECONCILED', version: 5, reconciledAt: expect.any(String) });
    await postAsOwner(path + '/reconcile', settlement(4)).expect(409);
    await postAsOwner(path + '/cancel', { version: 5 }).expect(409);
    expect(await balance()).toBe('2.126');
    const moves = await db.stockMovement.findMany({ where: { ...scope, type: 'ADJUSTMENT' } });
    expect(moves).toHaveLength(1);
    expect(moves[0].delta.toFixed()).toBe('0.001');
    const log = await db.auditLog.findFirstOrThrow({ where: { entityId: moves[0].operationId!, action: 'INVENTORY_ADJUSTED' } });
    expect(log.metadata).toMatchObject({ stocktakeId: page.id, stockMovementId: moves[0].id });
  });

  it('reconciliation creates no movement for matching quantities', async () => {
    const { path, product, warehouse } = await submittedCount('2.125');
    await postAsOwner(path + '/approve', { version: 3 }).expect(200);
    await postAsOwner(path + '/reconcile', settlement(4)).expect(200);
    const db = await getPrisma();
    expect(await db.stockMovement.count({ where: { productId: product.id, warehouseId: warehouse.id, type: 'ADJUSTMENT' } })).toBe(0);
  });

  it('reconciliation detects a stale snapshot after approval and allows cancellation', async () => {
    const { path, warehouse, product } = await submittedCount('1');
    await postAsOwner(path + '/approve', { version: 3 }).expect(200);
    await postAsOwner('/warehouses/' + warehouse.id + '/inventory/receipts', { productId: product.id, quantity: '1' }).expect(201);
    await postAsOwner(path + '/reconcile', settlement(4)).expect(409);
    expect((await getAsOwner(path).expect(200)).body).toMatchObject({ version: 4, status: 'APPROVED', reconciledAt: null });
    await postAsOwner(path + '/cancel', { version: 4 }).expect(200);
  });

  it('reconciliation removes only a confirmed missing serial from its lot and keeps ordinary units', async () => {
    const { path, endpoint, page, warehouse, product } = await countingFixture(true);
    const s = page.items.find((i: { serialId: string | null }) => i.serialId);
    await postAsOwner(endpoint, { version: 1, lineVersion: 0, countedQuantity: '2.125' }).expect(200);
    await postAsOwner(path + '/lines/' + s.id + '/count', { version: 2, lineVersion: 0, countedQuantity: '0' }).expect(200);
    await postAsOwner(path + '/submit', { version: 3 }).expect(200);
    await postAsOwner(path + '/approve', { version: 4 }).expect(200);
    await postAsOwner(path + '/reconcile', settlement(5)).expect(409);
    await postAsOwner(path + '/reconcile', settlement(5, [randomUUID()])).expect(409);
    await postAsOwner(path + '/reconcile', settlement(5, [s.serialId])).expect(200);
    const db = await getPrisma();
    expect(await db.productSerial.findUniqueOrThrow({ where: { id: s.serialId } })).toMatchObject({
      status: 'DISPOSED', warehouseId: null, locationId: null, lotId: s.lotId,
    });
    const scope = { warehouseId: warehouse.id, productId: product.id };
    expect((await db.inventory.findUniqueOrThrow({ where: { warehouseId_productId: scope } })).quantity.toFixed()).toBe('2.125');
    const lot = await db.lotInventory.aggregate({ where: { ...scope, lotId: s.lotId }, _sum: { quantity: true } });
    expect(Number(lot._sum.quantity ?? 0)).toBe(0);
  });

  it('reconciliation protects reservations and rolls back a multi-bin correction', async () => {
    const f = await createBusinessFixture();
    const { storage } = await createAllocatedShelf(f, '6');
    const { base, itemId } = await createLocationOrder(f, '4');
    await postAsOwner(base + '/reservations', { items: [{ salesOrderItemId: itemId, quantity: '4', locationId: storage }] }).expect(201);
    const draft = (await postAsOwner('/stocktakes', { warehouseId: f.warehouse.id }).expect(201)).body;
    const path = '/stocktakes/' + draft.id;
    await postAsOwner(path + '/start', { version: 0 }).expect(200);
    const lines = (await getAsOwner(path + '/lines').expect(200)).body.items;
    expect(lines).toHaveLength(2);
    let version = 1;
    for (const l of lines) {
      await postAsOwner(path + '/lines/' + l.id + '/count', {
        version: version++, lineVersion: 0, countedQuantity: l.locationId === storage ? '3' : '5',
      }).expect(200);
    }
    await postAsOwner(path + '/submit', { version: 3 }).expect(200);
    await postAsOwner(path + '/approve', { version: 4 }).expect(200);
    const db = await getPrisma();
    const scope = { warehouseId: f.warehouse.id, productId: f.product.id };
    const before = await db.locationInventory.findMany({ where: scope, orderBy: { locationId: 'asc' } });
    await postAsOwner(path + '/reconcile', settlement(5)).expect(409);
    expect(await db.locationInventory.findMany({ where: scope, orderBy: { locationId: 'asc' } })).toEqual(before);
    expect(await db.stockMovement.count({ where: { ...scope, type: 'ADJUSTMENT' } })).toBe(0);
    expect(await db.auditLog.count({ where: { entityId: draft.id, action: 'STOCKTAKE_RECONCILED' } })).toBe(0);
  });

  it('reconciliation scopes approval and execution to supervisors in the correct organization', async () => {
    const { path } = await submittedCount('1');
    const db = await getPrisma();
    const server = app.getHttpServer();
    const auth = 'Bearer ' + tokenB;
    const root = '/organizations/' + organizationA + path;
    await request(server).post(root + '/approve').send({ version: 3 }).expect(401);
    await request(server).post('/organizations/' + organizationB + path + '/approve').set('Authorization', auth).send({ version: 3 }).expect(404);
    const user = await request(server).get('/auth/me').set('Authorization', auth).expect(200);
    const userId = (user.body.user ?? user.body).id;
    await db.membership.create({ data: { organizationId: organizationA, userId, role: 'WORKER' } });
    try {
      await request(server).post(root + '/approve').set('Authorization', auth).send({ version: 3 }).expect(403);
      await postAsOwner(path + '/approve', { version: 3 }).expect(200);
      await request(server).post(root + '/reconcile').set('Authorization', auth).send(settlement(4)).expect(403);
    } finally {
      await db.membership.delete({ where: { userId_organizationId: { userId, organizationId: organizationA } } });
    }
  });

  it('reconciliation commits one of two competing debits and records one event', async () => {
    const { path, page, warehouse, product } = await submittedCount('0');
    await postAsOwner(path + '/approve', { version: 3 }).expect(200);
    const run = () => postAsOwner(path + '/reconcile', settlement(4));
    const results = await Promise.all([run(), run()]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const db = await getPrisma();
    expect(await db.auditLog.count({ where: { entityId: page.id, action: 'STOCKTAKE_RECONCILED' } })).toBe(1);
    const scope = { warehouseId: warehouse.id, productId: product.id };
    const movement = await db.stockMovement.findFirstOrThrow({ where: { ...scope, type: 'ADJUSTMENT' } });
    expect(movement.delta.toFixed()).toBe('-2.125');
    expect((await db.inventory.findUniqueOrThrow({ where: { warehouseId_productId: scope } })).quantity.toFixed()).toBe('0');
  });

  it('reconciliation credits a named lot in physical storage without crediting the system bin twice', async () => {
    const { warehouse, product } = await createBusinessFixture();
    const locationId = await createFlowLocation(warehouse.id, 'REC-BIN', 'STORAGE');
    const lotId = (await postAsOwner('/products/' + product.id + '/lots', { code: 'REC-LOT' }).expect(201)).body.id;
    await postAsOwner('/warehouses/' + warehouse.id + '/inventory/adjustments', {
      productId: product.id, locationId, lotId, delta: '2', note: 'Initial balance',
    }).expect(201);
    const draft = (await postAsOwner('/stocktakes', { warehouseId: warehouse.id }).expect(201)).body;
    const path = '/stocktakes/' + draft.id;
    await postAsOwner(path + '/start', { version: 0 }).expect(200);
    const line = (await getAsOwner(path + '/lines').expect(200)).body.items[0];
    await postAsOwner(path + '/lines/' + line.id + '/count', { version: 1, lineVersion: 0, countedQuantity: '3' }).expect(200);
    await postAsOwner(path + '/submit', { version: 2 }).expect(200);
    await postAsOwner(path + '/approve', { version: 3 }).expect(200);
    await postAsOwner(path + '/reconcile', settlement(4)).expect(200);
    const db = await getPrisma();
    const scope = { warehouseId: warehouse.id, productId: product.id };
    expect((await db.lotInventory.findFirstOrThrow({ where: { ...scope, lotId, locationId } })).quantity.toFixed()).toBe('3');
    expect((await db.inventory.findUniqueOrThrow({ where: { warehouseId_productId: scope } })).quantity.toFixed()).toBe('3');
    expect(Number((await readLocationStock(warehouse.id, locationId, product.id)).quantity)).toBe(3);
  });

  it('stocktake safeguards expose only scoped, paginated history and preserve count details', async () => {
    const { path, line } = await submittedCount('1');
    await postAsOwner(path + '/approve', { version: 3 }).expect(200);
    await postAsOwner(path + '/reconcile', settlement(4)).expect(200);
    const url = path + '/history';
    const rows = (await getAsOwner(url).expect(200)).body;
    expect(rows).toHaveLength(6);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'STOCKTAKE_COUNTED', lineId: line.id, countedQuantity: '1', version: 2 }),
      expect.objectContaining({ action: 'STOCKTAKE_RECONCILED', reason: 'Verified recount', version: 5 }),
    ]));
    expect(rows[0]).not.toHaveProperty('metadata');
    expect((await getAsOwner(url + '?limit=2&offset=2').expect(200)).body).toEqual(rows.slice(2, 4));
    await getAsOwner(url + '?limit=101').expect(400);
    await getAsOwner(url + '?offset=-1').expect(400);
    const server = app.getHttpServer();
    await request(server).get('/organizations/' + organizationA + url).expect(401);
    await request(server).get('/organizations/' + organizationB + url).set('Authorization', 'Bearer ' + tokenB).expect(404);
  });

  it('stocktake safeguards enforce worker, manager and admin access after role changes', async () => {
    const { path } = await submittedCount('2.125');
    const auth = 'Bearer ' + tokenB;
    const server = app.getHttpServer();
    const me = await request(server).get('/auth/me').set('Authorization', auth).expect(200);
    const userId = (me.body.user ?? me.body).id;
    const db = await getPrisma();
    const row = await db.membership.create({ data: { userId, organizationId: organizationA, role: 'WORKER' } });
    const root = '/organizations/' + organizationA + path;
    const history = () => request(server).get(root + '/history').set('Authorization', auth);
    const reconcile = () => request(server).post(root + '/reconcile').set('Authorization', auth).send(settlement(4));
    try {
      await history().expect(403);
      await db.membership.update({ where: { id: row.id }, data: { role: 'MANAGER' } });
      await history().expect(200);
      await request(server).post(root + '/approve').set('Authorization', auth).send({ version: 3 }).expect(200);
      await db.membership.update({ where: { id: row.id }, data: { role: 'WORKER' } });
      await reconcile().expect(403);
      await db.membership.update({ where: { id: row.id }, data: { role: 'ADMIN' } });
      await reconcile().expect(200);
    } finally {
      await db.membership.delete({ where: { id: row.id } });
    }
    await history().expect(403);
  });

  it('stocktake safeguards detect an offsetting receipt and issue before approval', async () => {
    const { path, warehouse, product } = await submittedCount('1');
    const root = '/warehouses/' + warehouse.id + '/inventory/';
    const data = { productId: product.id, quantity: '1' };
    await postAsOwner(root + 'receipts', data).expect(201);
    await postAsOwner(root + 'issues', data).expect(201);
    await postAsOwner(path + '/approve', { version: 3 }).expect(409);
    expect((await getAsOwner(path).expect(200)).body).toMatchObject({ status: 'SUBMITTED', version: 3, approvedAt: null });
    expect((await getAsOwner(path + '/history').expect(200)).body).toHaveLength(4);
  });

  it('stocktake safeguards reject transfers after approval', async () => {
    const { path, product, warehouse } = await submittedCount('2');
    const other = await createBusinessFixture();
    await postAsOwner(path + '/approve', { version: 3 }).expect(200);
    await postAsOwner('/inventory/transfers', {
      productId: product.id, quantity: '1', fromWarehouseId: warehouse.id, toWarehouseId: other.warehouse.id,
    }).expect(201);
    await postAsOwner(path + '/reconcile', settlement(4)).expect(409);
    expect((await getAsOwner(path).expect(200)).body.status).toBe('APPROVED');
  });

  it('stocktake safeguards allow only one competing settlement across two sessions', async () => {
    const first = await submittedCount('1');
    const second = '/stocktakes/' + (await postAsOwner('/stocktakes', { warehouseId: first.warehouse.id }).expect(201)).body.id;
    await postAsOwner(second + '/start', { version: 0 }).expect(200);
    const line = (await getAsOwner(second + '/lines').expect(200)).body.items[0];
    await postAsOwner(second + '/lines/' + line.id + '/count', { version: 1, lineVersion: 0, countedQuantity: '1' }).expect(200);
    await postAsOwner(second + '/submit', { version: 2 }).expect(200);
    const paths = [first.path, second];
    for (const path of paths) await postAsOwner(path + '/approve', { version: 3 }).expect(200);
    const results = await Promise.all(paths.map(path => postAsOwner(path + '/reconcile', settlement(4))));
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const db = await getPrisma();
    expect(await db.stockMovement.count({ where: { warehouseId: first.warehouse.id, type: 'ADJUSTMENT' } })).toBe(1);
    const sessions = await db.stocktake.findMany({ where: { warehouseId: first.warehouse.id } });
    expect(sessions.map(s => s.status).sort()).toEqual(['APPROVED', 'RECONCILED']);
  });

  it('stocktake safeguards serialize cancel versus reconciliation', async () => {
    const { path, warehouse } = await submittedCount('1');
    await postAsOwner(path + '/approve', { version: 3 }).expect(200);
    const results = await Promise.all([
      postAsOwner(path + '/cancel', { version: 4 }), postAsOwner(path + '/reconcile', settlement(4)),
    ]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const db = await getPrisma();
    const final = (await getAsOwner(path).expect(200)).body;
    expect(final.version).toBe(5);
    expect(final.status).toBe(results[0].status === 200 ? 'CANCELLED' : 'RECONCILED');
    expect(await db.stockMovement.count({ where: { warehouseId: warehouse.id, type: 'ADJUSTMENT' } }))
      .toBe(final.status === 'CANCELLED' ? 0 : 1);
  });

  it('stocktake safeguards honor a new sales reservation after approval', async () => {
    const fixture = await createBusinessFixture();
    const { warehouse, product } = fixture;
    await postAsOwner('/warehouses/' + warehouse.id + '/inventory/receipts', { productId: product.id, quantity: '5' }).expect(201);
    const path = '/stocktakes/' + (await postAsOwner('/stocktakes', { warehouseId: warehouse.id }).expect(201)).body.id;
    await postAsOwner(path + '/start', { version: 0 }).expect(200);
    const line = (await getAsOwner(path + '/lines').expect(200)).body.items[0];
    await postAsOwner(path + '/lines/' + line.id + '/count', { version: 1, lineVersion: 0, countedQuantity: '1' }).expect(200);
    await postAsOwner(path + '/submit', { version: 2 }).expect(200);
    await postAsOwner(path + '/approve', { version: 3 }).expect(200);
    const order = await createLocationOrder(fixture, '3');
    await postAsOwner(order.base + '/reservations', { items: [{ salesOrderItemId: order.itemId, quantity: '3' }] }).expect(201);
    await postAsOwner(path + '/reconcile', settlement(4)).expect(409);
    const db = await getPrisma();
    const stock = await db.inventory.findUniqueOrThrow({ where: { warehouseId_productId: { warehouseId: warehouse.id, productId: product.id } } });
    expect([stock.quantity.toFixed(), stock.reservedQuantity.toFixed()]).toEqual(['5', '3']);
  });

  for (const restriction of ['expired', 'recalled']) {
    it('stocktake safeguards roll back both credits when the second lot becomes ' + restriction, async () => {
      const { warehouse, product } = await createBusinessFixture();
      const bin = await createFlowLocation(warehouse.id, 'SAFE-BIN', 'STORAGE');
      for (const code of ['SAFE-A', 'SAFE-B']) {
        const lotId = (await postAsOwner('/products/' + product.id + '/lots', { code }).expect(201)).body.id;
        await postAsOwner('/warehouses/' + warehouse.id + '/inventory/adjustments', {
          productId: product.id, locationId: bin, lotId, delta: '2', note: 'Initial balance',
        }).expect(201);
      }
      const path = '/stocktakes/' + (await postAsOwner('/stocktakes', { warehouseId: warehouse.id }).expect(201)).body.id;
      await postAsOwner(path + '/start', { version: 0 }).expect(200);
      const lines = (await getAsOwner(path + '/lines').expect(200)).body.items;
      expect(lines).toHaveLength(2);
      let version = 1;
      for (const line of lines) {
        await postAsOwner(path + '/lines/' + line.id + '/count', { version: version++, lineVersion: 0, countedQuantity: '3' }).expect(200);
      }
      await postAsOwner(path + '/submit', { version: 3 }).expect(200);
      await postAsOwner(path + '/approve', { version: 4 }).expect(200);
      const db = await getPrisma();
      await db.productLot.update({ where: { id: lines[1].lotId }, data: restriction === 'expired'
        ? { expiryDate: new Date('2000-01-01T00:00:00Z') } : { recalledAt: new Date() } });
      const scope = { warehouseId: warehouse.id, productId: product.id };
      const before = await db.stockMovement.count({ where: scope });
      await postAsOwner(path + '/reconcile', settlement(5)).expect(409);
      expect(await db.stockMovement.count({ where: scope })).toBe(before);
      const lots = await db.lotInventory.findMany({ where: scope });
      expect(lots.map(l => l.quantity.toFixed())).toEqual(['2', '2']);
      expect((await db.inventory.findUniqueOrThrow({ where: { warehouseId_productId: scope } })).quantity.toFixed()).toBe('4');
      expect((await getAsOwner(path).expect(200)).body).toMatchObject({ status: 'APPROVED', version: 5 });
      expect((await getAsOwner(path + '/history').expect(200)).body).toHaveLength(6);
    });
  }

  it('stocktake safeguards ignore unrelated warehouse movements', async () => {
    const a = await submittedCount('2');
    const b = await createBusinessFixture();
    await postAsOwner('/warehouses/' + b.warehouse.id + '/inventory/receipts', { productId: b.product.id, quantity: '4' }).expect(201);
    await postAsOwner(a.path + '/approve', { version: 3 }).expect(200);
    await postAsOwner(a.path + '/reconcile', settlement(4)).expect(200);
  });

  for (const operation of ['receipts', 'issues', 'transfer']) {
    it('stocktake safeguards preserve the actual balance during concurrent ' + operation, async () => {
      const { warehouse, product, path } = await submittedCount('1.125');
      const other = await createBusinessFixture();
      await postAsOwner(path + '/approve', { version: 3 }).expect(200);
      const data = { productId: product.id, quantity: '1' };
      const move = operation === 'transfer'
        ? postAsOwner('/inventory/transfers', { ...data, fromWarehouseId: warehouse.id, toWarehouseId: other.warehouse.id })
        : postAsOwner('/warehouses/' + warehouse.id + '/inventory/' + operation, data);
      const [moved, settled] = await Promise.all([move, postAsOwner(path + '/reconcile', settlement(4))]);
      expect(moved.status).toBe(201);
      expect([200, 409]).toContain(settled.status);
      const db = await getPrisma();
      const scope = { warehouseId: warehouse.id, productId: product.id };
      const stock = await db.inventory.findUniqueOrThrow({ where: { warehouseId_productId: scope } });
      const expected = 2.125 + (operation === 'receipts' ? 1 : -1) - (settled.status === 200 ? 1 : 0);
      expect(Number(stock.quantity)).toBe(expected);
      expect(await db.stockMovement.count({ where: { ...scope, type: 'ADJUSTMENT' } })).toBe(settled.status === 200 ? 1 : 0);
      expect((await getAsOwner(path).expect(200)).body.status).toBe(settled.status === 200 ? 'RECONCILED' : 'APPROVED');
    });
  }

  async function policyFixture20() {
    const { product, warehouse } = await createBusinessFixture();
    const base = '/warehouses/' + warehouse.id + '/inventory/' + product.id;
    const path = base + '/replenishment-policy';
    const root = '/organizations/' + organizationA;
    const input = { version: 0, targetStock: '25.125', safetyStock: '2', dailyDemand: '2',
      leadTimeDays: 3, reorderPoint: '10' };
    const save = (changes: object = {}, token = tokenA, org = organizationA) =>
      request(app.getHttpServer()).put('/organizations/' + org + path)
        .set('Authorization', 'Bearer ' + token).send({ ...input, ...changes });
    const read = () => getAsOwner(path);
    const legacy = () => request(app.getHttpServer()).patch(root + base + '/reorder-point')
      .set('Authorization', 'Bearer ' + tokenA).send({ reorderPoint: '4' });
    const db = await getPrisma();
    const audit = () => db.auditLog.count({ where: { organizationId: organizationA,
      entityId: product.id, action: 'REPLENISHMENT_POLICY_SAVED' } });
    return { product, warehouse, input, path, save, read, legacy, audit, db };
  }

  it('replenishment policy creates, reads and disables without changing balances', async () => {
    const f = await policyFixture20();
    await postAsOwner('/warehouses/' + f.warehouse.id + '/inventory/receipts',
      { productId: f.product.id, quantity: '3.125' }).expect(201);
    await f.read().expect(404);
    await f.save().expect(200);
    expect((await f.read().expect(200)).body).toMatchObject({ ...f.input, version: 1, packageCode: null });
    await f.save({ version: 1, reorderPoint: '0' }).expect(200);
    expect((await f.read()).body).toMatchObject({ version: 2, reorderPoint: '0' });
    const row = await f.db.inventory.findUniqueOrThrow({ where: { warehouseId_productId: {
      warehouseId: f.warehouse.id, productId: f.product.id } } });
    expect(row.quantity.toFixed()).toBe('3.125');
    expect(row.reservedQuantity.toFixed()).toBe('0');
    expect(await f.audit()).toBe(2);
  });

  it('replenishment policy validates quantities and target before writes', async () => {
    const f = await policyFixture20();
    for (const bad of [{ safetyStock: '-1' }, { dailyDemand: '0.0001' }, { targetStock: '10' },
      { leadTimeDays: 1.5 }, { version: -1 }, { extra: 'x' }, { packageCode: 'UNKNOWN' },
      { reorderPoint: '0', targetStock: '8' }]) await f.save(bad).expect(400);
    await f.read().expect(404);
    expect(await f.audit()).toBe(0);
  });

  it('replenishment policy protects version and the legacy reorder endpoint', async () => {
    const f = await policyFixture20();
    await f.legacy().expect(200);
    await f.save().expect(200);
    await f.legacy().expect(409);
    await f.save({ reorderPoint: '3' }).expect(409);
    expect((await f.read()).body).toMatchObject({ version: 1, reorderPoint: '10' });
    expect(await f.audit()).toBe(1);
  });

  it('replenishment policy scopes reads and writes to the organization', async () => {
    const f = await policyFixture20();
    await f.save().expect(200);
    const server = app.getHttpServer();
    await request(server).get('/organizations/' + organizationA + f.path).expect(401);
    await request(server).get('/organizations/' + organizationB + f.path)
      .set('Authorization', 'Bearer ' + tokenB).expect(404);
    await f.save({ version: 1 }, tokenB, organizationB).expect(404);
    expect([403, 404]).toContain((await f.save({ version: 1 }, tokenB)).status);
    expect(await f.audit()).toBe(1);
  });

  it('replenishment policy workers read while managers and admins write', async () => {
    const f = await policyFixture20();
    await f.save().expect(200);
    const server = app.getHttpServer();
    const auth = 'Bearer ' + tokenB;
    const me = await request(server).get('/auth/me').set('Authorization', auth).expect(200);
    const userId = (me.body.user ?? me.body).id;
    const member = await f.db.membership.create({ data: { userId, organizationId: organizationA, role: 'WORKER' } });
    try {
      await request(server).get('/organizations/' + organizationA + f.path).set('Authorization', auth).expect(200);
      await f.save({ version: 1 }, tokenB).expect(403);
      await f.db.membership.update({ where: { id: member.id }, data: { role: 'MANAGER' } });
      await f.save({ version: 1 }, tokenB).expect(200);
      await f.db.membership.update({ where: { id: member.id }, data: { role: 'ADMIN' } });
      await f.save({ version: 2 }, tokenB).expect(200);
    } finally {
      await f.db.membership.delete({ where: { id: member.id } });
    }
    expect(await f.audit()).toBe(3);
  });

  it('replenishment policy accepts one competing update and one audit event', async () => {
    const f = await policyFixture20();
    await f.save().expect(200);
    const results = await Promise.all([f.save({ version: 1, reorderPoint: '11' }),
      f.save({ version: 1, reorderPoint: '12' })]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await f.read()).body).toMatchObject({ version: 2,
      reorderPoint: results.find(r => r.status === 200)?.body.reorderPoint });
    expect(await f.audit()).toBe(2);
  });

  it('replenishment policy accepts active packaging and rejects inactive packages', async () => {
    const f = await policyFixture20();
    const path = '/products/' + f.product.id + '/units';
    const profile = await postAsOwner(path, { baseCode: 'EA' }).expect(201);
    const pack = await postAsOwner(path + '/packages', { version: profile.body.version,
      code: 'CASE', basePerUnit: '12', wholeOnly: true }).expect(201);
    await f.save({ packageCode: 'CASE' }).expect(200);
    expect((await f.read()).body.packageCode).toBe('CASE');
    await f.db.productPackaging.update({ where: { id: pack.body.packages[0].id }, data: { isActive: false } });
    await f.save({ version: 1, packageCode: 'CASE' }).expect(400);
    await f.save({ version: 1, packageCode: null }).expect(200);
    expect((await f.read()).body.packageCode).toBeNull();
    expect(await f.audit()).toBe(2);
  });

  async function procurementFixture20() {
    const { warehouse, product, supplier, customer } = await createBusinessFixture();
    const base = '/warehouses/' + warehouse.id + '/inventory/';
    const policy = (extra: object = {}) => request(app.getHttpServer())
      .put('/organizations/' + organizationA + base + product.id + '/replenishment-policy')
      .set('Authorization', 'Bearer ' + tokenA)
      .send({ version: 0, targetStock: '25.125', safetyStock: '2', dailyDemand: '2',
        leadTimeDays: 3, reorderPoint: '10', ...extra });
    const query = '/procurement-suggestions?warehouseId=' + warehouse.id + '&productId=' + product.id;
    const list = (suffix = '') => getAsOwner(query + suffix);
    const first = async () => (await list('&mode=all').expect(200)).body.items[0];
    const po = async (quantity: string, warehouseId = warehouse.id) => {
      const created = await postAsOwner('/purchase-orders', { warehouseId, supplierId: supplier.id, currency: 'PLN' }).expect(201);
      const path = '/purchase-orders/' + created.body.id;
      const item = await postAsOwner(path + '/items', { productId: product.id, orderedQuantity: quantity, unitCost: '2.50' }).expect(201);
      const receive = (amount: string) => postAsOwner(path + '/receipts', {
        items: [{ purchaseOrderItemId: item.body.id, quantity: amount }],
      }).expect(201);
      return { path, receive };
    };
    return { warehouse, product, customer, base, query, list, first, policy, po };
  }

  it('procurement suggestions preserve fractional stock and do not write orders', async () => {
    const f = await procurementFixture20();
    await f.policy().expect(200);
    await postAsOwner(f.base + 'receipts', { productId: f.product.id, quantity: '3.125' }).expect(201);
    const one = await f.first();
    expect(one).toMatchObject({ incoming: '0', available: '3.125', projected: '3.125',
      threshold: '10', suggestedQuantity: '22', reason: 'REORDER' });
    expect(await f.first()).toEqual(one);
    const db = await getPrisma();
    expect(await db.purchaseOrder.count({ where: { warehouseId: f.warehouse.id } })).toBe(0);
  });

  it('procurement suggestions exclude drafts and cancelled orders', async () => {
    const f = await procurementFixture20();
    await f.policy().expect(200);
    const po = await f.po('15');
    expect((await f.first()).incoming).toBe('0');
    await postAsOwner(po.path + '/submit').expect(201);
    expect((await f.list().expect(200)).body.items).toHaveLength(0);
    expect(await f.first()).toMatchObject({ incoming: '15', reason: 'SUFFICIENT', suggestedQuantity: '0' });
    await postAsOwner(po.path + '/cancel').expect(201);
    expect((await f.first()).incoming).toBe('0');
  });

  it('procurement suggestions count each partial and completed receipt once', async () => {
    const f = await procurementFixture20();
    await f.policy().expect(200);
    const po = await f.po('8.125');
    await postAsOwner(po.path + '/submit').expect(201);
    await po.receive('3');
    expect(await f.first()).toMatchObject({ available: '3', incoming: '5.125', projected: '8.125', suggestedQuantity: '17' });
    await po.receive('5.125');
    expect(await f.first()).toMatchObject({ available: '8.125', incoming: '0', projected: '8.125', suggestedQuantity: '17' });
  });

  it('procurement suggestions sum confirmed orders only in the requested warehouse', async () => {
    const f = await procurementFixture20();
    await f.policy().expect(200);
    const other = await createBusinessFixture();
    for (const po of [await f.po('3'), await f.po('4'), await f.po('18', other.warehouse.id)]) {
      await postAsOwner(po.path + '/submit').expect(201);
    }
    expect(await f.first()).toMatchObject({ incoming: '7', suggestedQuantity: '18.125' });
  });

  it('procurement suggestions round cases and flag inactive packaging', async () => {
    const f = await procurementFixture20();
    const path = '/products/' + f.product.id + '/units';
    const profile = await postAsOwner(path, { baseCode: 'EA' }).expect(201);
    const pack = await postAsOwner(path + '/packages', { code: 'CASE', version: profile.body.version,
      wholeOnly: true, basePerUnit: '12' }).expect(201);
    await f.policy({ packageCode: 'CASE' }).expect(200);
    expect(await f.first()).toMatchObject({ packageCount: '3', suggestedQuantity: '36' });
    const db = await getPrisma();
    await db.productPackaging.update({ where: { id: pack.body.packages[0].id }, data: { isActive: false } });
    expect(await f.first()).toMatchObject({ reason: 'PACKAGE_UNAVAILABLE', suggestedQuantity: null });
  });

  it('procurement suggestions exclude unsellable lot balances once', async () => {
    const f = await procurementFixture20();
    await f.policy().expect(200);
    const db = await getPrisma();
    for (const code of ['EXPIRED', 'RECALLED']) {
      const lot = await postAsOwner('/products/' + f.product.id + '/lots', { code }).expect(201);
      await postAsOwner(f.base + 'receipts', { productId: f.product.id, quantity: '4',
        lotId: lot.body.id }).expect(201);
      await db.productLot.update({ where: { id: lot.body.id }, data: code === 'EXPIRED'
        ? { expiryDate: new Date('2000-01-01T00:00:00Z') } : { recalledAt: new Date() } });
    }
    expect(await f.first()).toMatchObject({ quantity: '8', available: '0', excluded: '8', suggestedQuantity: '25.125' });
  });

  it('procurement suggestions validate filters and omit disabled policies', async () => {
    const f = await procurementFixture20();
    await f.policy().expect(200);
    await f.list('&limit=101').expect(400);
    await f.list('&mode=invalid').expect(400);
    await f.list('&unexpected=1').expect(400);
    expect((await f.list('&limit=1&offset=1').expect(200)).body.items).toHaveLength(0);
    await f.policy({ version: 1, reorderPoint: '0' }).expect(200);
    expect((await f.list('&mode=all').expect(200)).body.items).toHaveLength(0);
  });

  it('procurement suggestions isolate tenants and restrict workers', async () => {
    const f = await procurementFixture20();
    await f.policy().expect(200);
    const server = app.getHttpServer();
    const url = '/organizations/' + organizationA + f.query;
    await request(server).get(url).expect(401);
    const auth = 'Bearer ' + tokenB;
    const other = await request(server).get('/organizations/' + organizationB + f.query).set('Authorization', auth).expect(200);
    expect(other.body.items).toHaveLength(0);
    const me = await request(server).get('/auth/me').set('Authorization', auth).expect(200);
    const db = await getPrisma();
    const member = await db.membership.create({ data: { userId: (me.body.user ?? me.body).id,
      organizationId: organizationA, role: 'WORKER' } });
    try {
      await request(server).get(url).set('Authorization', auth).expect(403);
      await db.membership.update({ where: { id: member.id }, data: { role: 'MANAGER' } });
      await request(server).get(url).set('Authorization', auth).expect(200);
    } finally {
      await db.membership.delete({ where: { id: member.id } });
    }
  });

  it('procurement suggestions subtract sales reservations and restore availability on cancellation', async () => {
    const f = await procurementFixture20();
    await f.policy().expect(200);
    await postAsOwner(f.base + 'receipts', { productId: f.product.id, quantity: '12' }).expect(201);
    const order = await postAsOwner('/sales-orders', { warehouseId: f.warehouse.id, customerId: f.customer.id, currency: 'PLN' }).expect(201);
    const path = '/sales-orders/' + order.body.id;
    const item = await postAsOwner(path + '/items', { productId: f.product.id, orderedQuantity: '4', unitPrice: '20.00' }).expect(201);
    await postAsOwner(path + '/confirm').expect(201);
    await postAsOwner(path + '/reservations', { items: [{ salesOrderItemId: item.body.id, quantity: '4' }] }).expect(201);
    expect(await f.first()).toMatchObject({ reservedQuantity: '4', available: '8', suggestedQuantity: '17.125' });
    await postAsOwner(path + '/cancel').expect(201);
    expect(await f.first()).toMatchObject({ reservedQuantity: '0', available: '12', reason: 'SUFFICIENT' });
  });

  async function draftFixture20() {
    const { supplier, warehouse, product } = await createBusinessFixture();
    const db = await getPrisma();
    const configure = (productId: string, extra: object = {}) => request(app.getHttpServer())
      .put('/organizations/' + organizationA + '/warehouses/' + warehouse.id + '/inventory/' + productId + '/replenishment-policy')
      .set('Authorization', 'Bearer ' + tokenA)
      .send({ version: 0, targetStock: '25.125', reorderPoint: '10', safetyStock: '2', dailyDemand: '2', leadTimeDays: 3, ...extra })
      .expect(200);
    const item = { productId: product.id, suggestedQuantity: '25.125', version: 1, unitCost: '2.50' };
    const create = (items: object[], extra: object = {}, token = tokenA, org = organizationA) =>
      request(app.getHttpServer()).post('/organizations/' + org + '/procurement-suggestions/purchase-orders')
        .set('Authorization', 'Bearer ' + token)
        .send({ warehouseId: warehouse.id, supplierId: supplier.id, currency: 'pln', items, ...extra });
    const orders = () => db.purchaseOrder.count({ where: { warehouseId: warehouse.id } });
    return { db, warehouse, product, supplier, configure, item, create, orders };
  }

  it('suggested drafts create multiple lines and one audit without submitting', async () => {
    const f = await draftFixture20();
    const other = await createBusinessFixture();
    await f.configure(f.product.id);
    await f.configure(other.product.id);
    const res = await f.create([f.item, { ...f.item, productId: other.product.id }]).expect(201);
    expect(res.body).toMatchObject({ status: 'DRAFT', currency: 'PLN', itemCount: 2, supplierId: f.supplier.id });
    const po = await f.db.purchaseOrder.findUniqueOrThrow({ where: { id: res.body.id }, include: { items: true } });
    expect(po.items).toHaveLength(2);
    expect(po.items.every(i => i.orderedQuantity.toFixed() === '25.125' && i.unitCost.toFixed() === '2.5')).toBe(true);
    expect(await f.db.auditLog.count({ where: { organizationId: organizationA, entityId: po.id,
      action: 'PROCUREMENT_DRAFT_CREATED' } })).toBe(1);
    expect(await f.db.stockMovement.count({ where: { warehouseId: f.warehouse.id } })).toBe(0);
  });

  it('suggested drafts reject all lines when one suggestion changes', async () => {
    const f = await draftFixture20();
    const other = await createBusinessFixture();
    await f.configure(f.product.id);
    await f.configure(other.product.id);
    await postAsOwner('/warehouses/' + f.warehouse.id + '/inventory/receipts',
      { productId: other.product.id, quantity: '1' }).expect(201);
    await f.create([f.item, { ...f.item, productId: other.product.id }]).expect(409);
    expect(await f.orders()).toBe(0);
  });

  it('suggested drafts validate prices, duplicate products and false quantities', async () => {
    const f = await draftFixture20();
    await f.configure(f.product.id);
    await f.create([]).expect(400);
    await f.create([f.item, f.item]).expect(400);
    await f.create([{ ...f.item, unitCost: '2.001' }]).expect(400);
    await f.create([{ ...f.item, suggestedQuantity: '200' }]).expect(409);
    await f.create([{ ...f.item, version: 2 }]).expect(409);
    await f.create([f.item], { currency: 'PLNX' }).expect(400);
    expect(await f.orders()).toBe(0);
  });

  it('suggested drafts preserve package conversion and require exact money', async () => {
    const f = await draftFixture20();
    const path = '/products/' + f.product.id + '/units';
    const profile = await postAsOwner(path, { baseCode: 'EA' }).expect(201);
    await postAsOwner(path + '/packages', { code: 'CASE', version: profile.body.version,
      wholeOnly: true, basePerUnit: '12' }).expect(201);
    await f.configure(f.product.id, { packageCode: 'CASE' });
    const item = { ...f.item, packageCode: 'CASE', basePerUnit: '12', suggestedQuantity: '36', unitCost: '30.00' };
    await f.create([{ ...item, basePerUnit: '6' }]).expect(409);
    await f.create([{ ...item, unitCost: '1.00' }]).expect(400);
    expect(await f.orders()).toBe(0);
    const res = await f.create([item]).expect(201);
    const line = await f.db.purchaseOrderItem.findFirstOrThrow({ where: { purchaseOrderId: res.body.id } });
    expect(line.packageSnapshot).toMatchObject({ code: 'CASE', basePerUnit: '12', orderedQuantity: '3', unitCost: '30.00' });
    expect(line.orderedQuantity.toFixed()).toBe('36');
    expect(line.unitCost.toFixed()).toBe('2.5');
  });

  it('suggested drafts prevent duplicates and allow a fresh draft after cancellation', async () => {
    const f = await draftFixture20();
    await f.configure(f.product.id);
    const result = await f.create([f.item]).expect(201);
    await f.create([f.item]).expect(409);
    await postAsOwner('/purchase-orders/' + result.body.id + '/cancel').expect(201);
    await f.create([f.item]).expect(201);
    expect(await f.orders()).toBe(2);
  });

  it('suggested drafts serialize competing purchase requests', async () => {
    const f = await draftFixture20();
    await f.configure(f.product.id);
    const responses = await Promise.all([f.create([f.item]), f.create([f.item])]);
    expect(responses.map(r => r.status).sort()).toEqual([201, 409]);
    expect(await f.orders()).toBe(1);
  });

  it('suggested drafts recheck incoming orders after submission', async () => {
    const f = await draftFixture20();
    await f.configure(f.product.id);
    const draft = await f.create([f.item]).expect(201);
    await postAsOwner('/purchase-orders/' + draft.body.id + '/submit').expect(201);
    await f.create([f.item]).expect(409);
    expect(await f.orders()).toBe(1);
  });

  it('suggested drafts isolate tenants, workers and inactive suppliers', async () => {
    const f = await draftFixture20();
    await f.configure(f.product.id);
    await f.create([f.item], {}, tokenB, organizationB).expect(404);
    const me = await request(app.getHttpServer()).get('/auth/me').set('Authorization', 'Bearer ' + tokenB).expect(200);
    const member = await f.db.membership.create({ data: { userId: (me.body.user ?? me.body).id,
      organizationId: organizationA, role: 'WORKER' } });
    try {
      await f.create([f.item], {}, tokenB).expect(403);
      await f.db.membership.update({ where: { id: member.id }, data: { role: 'MANAGER' } });
      await f.db.supplier.update({ where: { id: f.supplier.id }, data: { isActive: false } });
      await f.create([f.item], {}, tokenB).expect(404);
      await f.db.supplier.update({ where: { id: f.supplier.id }, data: { isActive: true } });
      await f.create([f.item], {}, tokenB).expect(201);
    } finally {
      await f.db.membership.delete({ where: { id: member.id } });
    }
    expect(await f.orders()).toBe(1);
  });
});
