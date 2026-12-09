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
  ) {
    const response = await getAsOwner(
      '/warehouses/' + warehouseId + '/inventory',
    ).expect(200);

    const item = response.body.items.find(
      (entry: { product: { id: string } }) =>
        entry.product.id === productId,
    );

    expect(item).toBeDefined();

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

});
