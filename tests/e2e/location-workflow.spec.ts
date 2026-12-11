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

test("manages bins and barcodes and ships a physically reserved order", async ({ page, request }) => {
  test.setTimeout(120_000);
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
  const warehouse = await post("/warehouses", { code: "WH-BROWSER", name: "Browser warehouse" });
  const customer = await post("/customers", { code: "CUSTOMER-BROWSER", name: "Browser customer" });
  const product = await post("/products", { sku: "SKU-BROWSER", name: "Browser product", categoryId });
  const warehousePath = `${root}/warehouses/${warehouse.id}/locations`;
  await page.goto(`${root}/warehouses`);
  await page.getByRole("link", { name: "Locations", exact: true }).and(page.locator(`a[href="${warehousePath}"]`)).click();
  await expect(page).toHaveURL(warehousePath);

  for (const [code, kind] of [["REC-01", "RECEIVING"], ["BIN-01", "STORAGE"], ["PICK-01", "PICKING"], ["PACK-01", "PACKING"], ["SHIP-01", "SHIPPING"]]) {
    const form = actionForm(page, "Create location");
    await form.getByLabel("Location code").fill(code);
    await form.getByLabel("Location name").fill(`${kind} location`);
    await form.getByLabel("Location kind").selectOption(kind);
    await form.getByRole("button", { name: "Create location", exact: true }).click();
    await expect(page.getByRole("link", { name: `${code} · ${kind}`, exact: true })).toBeVisible();
  }
  const locations: { id: string; code: string }[] = await get(`/warehouses/${warehouse.id}/locations`);
  const loc = (code: string) => {
    const result = locations.find(row => row.code === code);
    if (!result) throw new Error(`Missing location ${code}`);
    return result.id;
  };
  await page.getByRole("link", { name: "BIN-01 · STORAGE", exact: true }).click();
  const rename = actionForm(page, "Rename location");
  await rename.getByLabel("New location name").fill("Renamed storage");
  await rename.getByRole("button", { name: "Rename location" }).click();
  await expect(page.getByText("Renamed storage · STORAGE", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Deactivate location", exact: true }).click();
  await expect(page.getByRole("link", { name: "BIN-01 · STORAGE (inactive)", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reactivate location", exact: true }).click();
  await expect(page.getByRole("link", { name: "BIN-01 · STORAGE", exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Scan barcode", exact: true }).click();
  await page.getByLabel("Select product", { exact: true }).selectOption(product.id);
  await page.getByRole("button", { name: "Load barcodes" }).click();
  const barcode = "0012345678905";
  await page.getByLabel("New barcode", { exact: true }).fill(barcode);
  await page.getByRole("button", { name: "Add barcode" }).click();
  await expect(page.locator("code").filter({ hasText: barcode })).toHaveCount(1);
  await page.getByLabel("Scan barcode", { exact: true }).fill(barcode);
  await page.getByLabel("Scan barcode", { exact: true }).press("Enter");
  await expect(page.getByRole("link", { name: "Use product in location operations" })).toBeVisible();
  await page.getByRole("link", { name: "Use product in location operations" }).click();
  await page.getByRole("link", { name: "REC-01 · RECEIVING", exact: true }).click();
  const receipt = actionForm(page, "Receive stock");
  await expect(receipt.getByLabel("Product", { exact: true })).toHaveValue(product.id);
  await receipt.getByLabel("Quantity").fill("10");
  await receipt.getByRole("button", { name: "Receive stock" }).click();
  await expect(page.getByRole("row").filter({ hasText: "SKU-BROWSER" })).toBeVisible();

  const transfer = actionForm(page, "Move stock");
  await transfer.getByLabel("Product to move").selectOption(product.id);
  await transfer.getByLabel("Destination location").selectOption(loc("BIN-01"));
  await transfer.getByLabel("Quantity").fill("10");
  await transfer.getByRole("button", { name: "Move stock" }).click();
  await expect(transfer).toHaveCount(0); // receiving has no available stock left
  await page.getByRole("link", { name: "BIN-01 · STORAGE", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: "SKU-BROWSER" }).getByRole("cell", { name: "10", exact: true })).toHaveCount(2);

  const order = await post("/sales-orders", { warehouseId: warehouse.id, customerId: customer.id, currency: "PLN" });
  await post(`/sales-orders/${order.id}/items`, { productId: product.id, orderedQuantity: "4", unitPrice: "20.00" });
  await post(`/sales-orders/${order.id}/confirm`);
  await page.goto(`${root}/sales-orders/${order.id}`);
  await page.getByRole("link", { name: "Physical location workflow", exact: true }).click();
  await expect(page).toHaveURL(`${root}/sales-orders/${order.id}/locations`);

  const reserve = actionForm(page, "Reserve from location");
  await reserve.getByLabel("Storage location").selectOption(loc("BIN-01"));
  await reserve.getByLabel("Quantity").fill("4");
  await reserve.getByRole("button", { name: "Reserve from location" }).click();
  for (const [button, code] of [["Pick stock", "PICK-01"], ["Pack stock", "PACK-01"], ["Stage for shipping", "SHIP-01"]]) {
    const form = actionForm(page, button);
    await form.getByLabel("Destination location").selectOption(loc(code));
    await form.getByLabel("Quantity").fill("4");
    await form.getByRole("button", { name: button, exact: true }).click();
  }
  const shipping = actionForm(page, "Ship stock");
  await shipping.getByLabel("Quantity").fill("4");
  await shipping.getByRole("button", { name: "Ship stock" }).click();
  await expect(page.getByText("No physical reservations.", { exact: true })).toBeVisible();
  const after = await get(`/warehouses/${warehouse.id}/inventory`);
  const stock = after.items.find((row: { product: { id: string } }) => row.product.id === product.id);
  expect(Number(stock.quantity)).toBe(6);
  expect(Number(stock.reservedQuantity)).toBe(0);
  expect((await get(`/sales-orders/${order.id}`)).status).toBe("FULFILLED");
  expect(await get(`/sales-orders/${order.id}/allocations`)).toEqual([]);

  await page.goto(`${root}/products`);
  await page.getByRole("link", { name: "Product barcodes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Product barcodes" })).toBeVisible();
  await page.goto(`${root}/products/barcodes?product=${product.id}`);
  await page.getByRole("button", { name: "Remove barcode" }).click();
  await expect(page.getByText("No barcodes assigned", { exact: true })).toBeVisible();
});
