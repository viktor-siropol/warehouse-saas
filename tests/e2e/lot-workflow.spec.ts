import { expect, test, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";

const API = "http://127.0.0.1:3311";

// A new organization may not yet have any categories. The API has no
// category creation endpoint, so create only this fixture in the test DB.
async function createCategory(organizationId: string): Promise<string> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Missing isolated test database URL");
  const db = new URL(url);
  const local = db.hostname === "127.0.0.1" && db.port === "55432" &&
    db.pathname === "/warehouse_e2e" && db.username === "warehouse_e2e";
  const ci = process.env.GITHUB_ACTIONS === "true" && db.hostname === "127.0.0.1" &&
    db.port === "5432" && db.pathname === "/warehouse_ci" && db.username === "warehouse_ci";
  if (!["postgresql:", "postgres:"].includes(db.protocol) || (!local && !ci)) {
    throw new Error("Refusing fixture write outside isolated E2E database");
  }
  const requireApi = createRequire(path.resolve("apps/api/package.json"));
  const { Client } = requireApi("pg") as typeof import("pg");
  const client = new Client({ connectionString: url });
  const id = randomUUID();
  await client.connect();
  try {
    await client.query(
      'INSERT INTO "Category" (id, "organizationId", name, "createdAt", "updatedAt") VALUES ($1, $2, $3, NOW(), NOW())',
      [id, organizationId, "Browser location test"],
    );
    return id;
  } finally { await client.end(); }
}

function actionForm(page: Page, submit: string) {
  return page.locator("form").filter({ has: page.getByRole("button", { name: submit, exact: true }) });
}

test("creates a lot, reserves using FEFO, ships, and recalls with traceability", async ({ page, request }) => {
  test.setTimeout(180_000);
  const suffix = randomUUID();
  const account = {
    firstName: "Location", lastName: "Browser",
    email: `location-${suffix}@example.com`,
    password: randomBytes(24).toString("hex"),
    organizationName: `Location ${suffix}`, organizationSlug: `location-${suffix}`,
  };
  const registration = await request.post(`${API}/auth/register`, { data: account });
  expect(registration.status()).toBe(201);
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/organizations\/?$/);
  const access = (await page.context().cookies()).find(cookie => cookie.name === "warehouse_access");
  if (!access) throw new Error("Missing browser access cookie");
  const headers = { Authorization: `Bearer ${access.value}` };
  const me = await request.get(`${API}/auth/me`, { headers });
  expect(me.status()).toBe(200);
  const identity = await me.json();
  const org: string = identity.memberships.find((row: { role: string }) => row.role === "OWNER")?.organization.id;
  expect(org).toBeTruthy();
  const root = `/organizations/${org}`;

  async function post(url: string, data?: object) {
    const response = await request.post(`${API}${root}${url}`, { headers, ...(data ? { data } : {}) });
    expect(response.status(), url).toBe(201);
    return response.json();
  }
  async function get(url: string) {
    const response = await request.get(`${API}${root}${url}`, { headers });
    expect(response.status(), url).toBe(200);
    return response.json();
  }

  const categories = await get("/categories");
  const categoryId = categories[0]?.id ?? await createCategory(org);
  const warehouse = await post("/warehouses", { code: "LOT-WH", name: "Lot browser warehouse" });
  const customer = await post("/customers", { code: "LOT-CUSTOMER", name: "Lot browser customer" });
  const product = await post("/products", { sku: "LOT-SKU", name: "Lot browser product", categoryId });
  const locations: Record<string, string> = {};
  for (const [code, kind] of [["REC", "RECEIVING"], ["BIN", "STORAGE"], ["PICK", "PICKING"], ["PACK", "PACKING"], ["SHIP", "SHIPPING"]]) {
    const row = await post(`/warehouses/${warehouse.id}/locations`, { code, kind, name: code });
    locations[code] = row.id;
  }
  const lotPath = `${root}/products/lots`;
  await page.goto(`${root}/products`);
  await page.getByRole("link", { name: "Product lots", exact: true }).click();
  await page.getByLabel("Product", { exact: true }).selectOption(product.id);
  await page.getByRole("button", { name: "Load lots" }).click();
  const create = actionForm(page, "Create lot");
  await create.getByLabel("Lot code").fill("BROWSER-LOT");
  const future = new Date(); future.setUTCFullYear(future.getUTCFullYear() + 2);
  await create.getByLabel("Expiry date (optional)").fill(future.toISOString().slice(0, 10));
  await create.getByRole("button", { name: "Create lot" }).click();
  await page.getByRole("link", { name: "BROWSER-LOT", exact: true }).click();
  const lots = await get(`/products/${product.id}/lots`);
  const lot = lots.find((row: { code: string }) => row.code === "BROWSER-LOT");
  expect(lot).toBeTruthy();
  const receipt = actionForm(page, "Receive lot into REC");
  await receipt.getByLabel("Quantity").fill("10");
  await receipt.getByRole("button", { name: "Receive lot into REC", exact: true }).click();
  await expect(page.getByRole("button", { name: "Move lot from REC", exact: true })).toBeVisible();
  const supplier = await post("/suppliers", { code: "LOT-SUPPLIER", name: "Lot browser supplier" });
  const purchase = await post("/purchase-orders", { warehouseId: warehouse.id, supplierId: supplier.id, currency: "PLN" });
  const purchaseLine = await post(`/purchase-orders/${purchase.id}/items`, { productId: product.id, orderedQuantity: "2.125", unitCost: "12.50" });
  await post(`/purchase-orders/${purchase.id}/submit`);
  await page.goto(`${root}/purchase-orders/${purchase.id}`);
  const receivePO = actionForm(page, "Receive delivery");
  await receivePO.locator(`input[name="quantity-${purchaseLine.id}"]`).fill("2.125");
  await receivePO.getByLabel("Lot (optional)").selectOption(lot.id);
  await receivePO.getByLabel("Receiving location (optional)").selectOption(locations.REC);
  await receivePO.getByRole("button", { name: "Receive delivery", exact: true }).click();
  await expect.poll(async () => (await get(`/products/${product.id}/lots/${lot.id}/trace`)).quantity).toBe("12.125");
  const selectedLotPath = `${lotPath}?${new URLSearchParams({ product: product.id, lot: lot.id, warehouse: warehouse.id })}`;
  await page.goto(selectedLotPath);
  const move = actionForm(page, "Move lot from REC");
  await move.getByLabel("Destination location").selectOption(locations.BIN);
  await move.getByLabel("Quantity").fill("12.125");
  await move.getByRole("button", { name: "Move lot from REC", exact: true }).click();
  await expect(page.getByRole("button", { name: "Move lot from REC", exact: true })).toHaveCount(0);
  const issue = actionForm(page, "Issue lot from BIN");
  await issue.getByLabel("Quantity").fill("1");
  await issue.getByRole("button", { name: "Issue lot from BIN", exact: true }).click();
  await expect.poll(async () => (await get(`/products/${product.id}/lots/${lot.id}/trace`)).quantity).toBe("11.125");
  await page.goto(selectedLotPath);
  const adjust = actionForm(page, "Adjust lot in BIN");
  await adjust.getByLabel("Delta").fill("-1");
  await adjust.getByLabel("Reason").fill("Browser stock correction");
  await adjust.getByRole("button", { name: "Adjust lot in BIN", exact: true }).click();
  await expect.poll(async () => (await get(`/products/${product.id}/lots/${lot.id}/trace`)).quantity).toBe("10.125");
  const destination = await post("/warehouses", { code: "LOT-DEST", name: "Destination warehouse" });
  await page.goto(selectedLotPath);
  const transfer = actionForm(page, "Transfer lot from BIN");
  await transfer.getByLabel("Destination warehouse").selectOption(destination.id);
  await transfer.getByLabel("Quantity").fill("2");
  await transfer.getByRole("button", { name: "Transfer lot from BIN", exact: true }).click();
  await expect.poll(async () => {
    const rows = await get(`/products/${product.id}/lots/${lot.id}/inventory`);
    return rows.find((row: { warehouseId: string }) => row.warehouseId === destination.id)?.quantity;
  }).toBe("2");
  const order = await post("/sales-orders", { warehouseId: warehouse.id, customerId: customer.id, currency: "PLN" });
  await post(`/sales-orders/${order.id}/items`, { productId: product.id, orderedQuantity: "4", unitPrice: "20.00" });
  await post(`/sales-orders/${order.id}/confirm`);
  await page.goto(`${root}/sales-orders/${order.id}/locations`);
  const reserve = actionForm(page, "Reserve from location");
  await reserve.getByLabel("Automatic FEFO").check();
  await reserve.getByLabel("Quantity").fill("4");
  await reserve.getByRole("button", { name: "Reserve from location" }).click();
  await expect(page.getByText("Lot: BROWSER-LOT · 4", { exact: true })).toBeVisible();
  for (const [button, code] of [["Pick stock", "PICK"], ["Pack stock", "PACK"], ["Stage for shipping", "SHIP"]]) {
    const form = actionForm(page, button);
    await form.getByLabel("Destination location").selectOption(locations[code]);
    await form.getByLabel("Reserved lot (optional)").selectOption(lot.id);
    await form.getByLabel("Quantity").fill("4");
    await form.getByRole("button", { name: button, exact: true }).click();
  }
  const ship = actionForm(page, "Ship stock");
  await ship.getByLabel("Reserved lot (optional)").selectOption(lot.id);
  await ship.getByLabel("Quantity").fill("4");
  await ship.getByRole("button", { name: "Ship stock" }).click();
  await expect(page.getByText("No physical reservations.", { exact: true })).toBeVisible();
  expect((await get(`/sales-orders/${order.id}`)).status).toBe("FULFILLED");
  await page.goto(`${lotPath}?${new URLSearchParams({ product: product.id, lot: lot.id, warehouse: warehouse.id })}`);
  await expect(page.getByText("PRODUCT_LOT_SHIPPED", { exact: false })).toBeVisible();
  await expect(page.getByText("Lot browser customer", { exact: false }).first()).toBeVisible();
  await expect(page.getByText("Lot browser supplier", { exact: false }).first()).toBeVisible();
  const recall = actionForm(page, "Recall lot");
  await recall.getByLabel("Recall reason").fill("Browser quality alert");
  await recall.getByLabel("Confirm permanent recall").check();
  await recall.getByRole("button", { name: "Recall lot", exact: true }).click();
  await expect(page.getByRole("heading", { name: "BROWSER-LOT · RECALLED" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Receive lot into REC", exact: true })).toHaveCount(0);
  const trace = await get(`/products/${product.id}/lots/${lot.id}/trace`);
  expect(Number(trace.quantity)).toBe(6.125);
  expect(trace.events.some((event: { supplierId: string | null }) => event.supplierId === supplier.id)).toBe(true);
  expect(Number(trace.reservedQuantity)).toBe(0);
  expect(Number(trace.usableQuantity)).toBe(0);
  expect(trace.events.some((event: { action: string }) => event.action === "PRODUCT_LOT_RECALLED")).toBe(true);
});
