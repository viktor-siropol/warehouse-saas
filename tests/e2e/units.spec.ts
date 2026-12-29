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
      [id, organizationId, "Browser unit test"],
    );
    return id;
  } finally { await client.end(); }
}

function actionForm(page: Page, submit: string) {
  return page.locator("form").filter({ has: page.getByRole("button", { name: submit, exact: true }) });
}

test("manages packaging and receives a purchase order with the original conversion", async ({ page, request }) => {
  test.setTimeout(180_000);
  const suffix = randomUUID();
  const account = {
    firstName: "Unit", lastName: "Browser",
    email: `unit-${suffix}@example.com`,
    password: randomBytes(24).toString("hex"),
    organizationName: `Unit ${suffix}`, organizationSlug: `unit-${suffix}`,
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
  const warehouse = await post("/warehouses", { code: "UNIT-WH", name: "Count browser warehouse" });
  const product = await post("/products", { sku: "UNIT-SKU", name: "Count browser product", categoryId });
  await page.goto(root + "/products");
  await page.getByRole("link", { name: "Units & packaging", exact: true }).click();
  await page.locator('select[name="product"]').selectOption({ value: product.id });
  await page.getByRole("button", { name: "Open product", exact: true }).click();
  const create = page.getByTestId("create");
  await create.locator('input[name="baseCode"]').fill("EA");
  await create.getByRole("button").click();
  const add = page.getByTestId("add");
  await add.locator('input[name="code"]').fill("CASE");
  await add.locator('input[name="basePerUnit"]').fill("12");
  await add.getByRole("button").click();
  const heading = (name: string) => page.getByRole("heading", { name, exact: true });
  await expect(heading("1 CASE = 12 EA · Active")).toBeVisible({ timeout: 20000 });
  const preview = page.getByTestId("preview");
  await preview.locator('select[name="code"]').selectOption("CASE");
  await preview.locator('input[name="quantity"]').fill("2");
  await preview.getByRole("button").click();
  await expect(preview.locator("output")).toHaveText("2 CASE = 24 EA");
  const supplier = await post("/suppliers", { code: "UNIT-S", name: "Unit supplier" });
  const po = await post("/purchase-orders", { warehouseId: warehouse.id, supplierId: supplier.id, currency: "PLN" });
  const path = "/purchase-orders/" + po.id;
  await page.goto(root + path);
  const form = actionForm(page, "Add item");
  await form.locator('select[name="productId"]').selectOption(product.id);
  await form.locator('select[name="packageCode"]').selectOption("CASE");
  await form.locator('input[name="orderedQuantity"]').fill("2");
  await form.locator('input[name="unitCost"]').fill("30.00");
  await form.getByRole("button", { name: "Add item" }).click();
  await expect(page.getByTestId("package-note")).toContainText("1 CASE = 12 EA", { timeout: 20000 });
  const order = await get(path);
  expect(order.items[0]).toMatchObject({ orderedQuantity: "24", unitCost: "2.5" });
  await post(path + "/submit");
  await page.goto(root + "/products/units?product=" + product.id);
  const edit = page.getByTestId("edit-CASE");
  await edit.locator('input[name="basePerUnit"]').fill("8");
  await edit.locator('input[name="isActive"]').uncheck();
  await edit.getByRole("button").click();
  await expect(heading("1 CASE = 8 EA · Inactive")).toBeVisible({ timeout: 20000 });
  await expect(preview.locator('option[value="CASE"]')).toHaveCount(0);
  await page.goto(root + path);
  const receive = actionForm(page, "Receive delivery");
  await receive.locator('select[name^="unit-"]').selectOption("CASE");
  await receive.locator('input[name^="quantity-"]').fill("1");
  await receive.getByRole("button", { name: "Receive delivery" }).click();
  await expect.poll(async () => (await get(path)).items[0].receivedQuantity, { timeout: 20000 }).toBe("12");
  await page.goto(root + "/products/units?product=" + product.id);
  await edit.locator('input[name="isActive"]').check();
  await edit.getByRole("button").click();
  await expect(heading("1 CASE = 8 EA · Active")).toBeVisible({ timeout: 20000 });
});
