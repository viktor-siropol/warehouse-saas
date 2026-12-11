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
});
