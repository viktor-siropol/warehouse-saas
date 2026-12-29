import { expect, test } from "@playwright/test";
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


test("creates a packaged draft from a replenishment policy", async ({ page, request }) => {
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
  const supplier = await post("/suppliers", { code: "SUP1", name: "Test supplier" });
  const units = "/products/" + product.id + "/units";
  const profile = await post(units, { baseCode: "EA" });
  await post(units + "/packages", { version: profile.version, code: "CASE", basePerUnit: "12", wholeOnly: true });
  await page.goto(root + "/procurement-suggestions");
  await page.locator('select[name="warehouse"]').selectOption(warehouse.id);
  await page.locator('select[name="product"]').selectOption(product.id);
  await page.getByRole("button", { name: "Apply filters" }).click();
  for (const [name, value] of Object.entries({ reorderPoint: "10", safetyStock: "2", targetStock: "25.125", dailyDemand: "2", leadTimeDays: "3" })) {
    await page.locator('input[name="' + name + '"]').fill(value);
  }
  await page.locator('select[name="packageCode"]').selectOption("CASE");
  await page.getByRole("button", { name: "Save policy" }).click();
  const row = page.getByTestId("suggestion-" + product.id);
  await expect(row).toContainText("REORDER", { timeout: 25000 });
  await expect(row).toContainText("3 × CASE");
  await expect(row.getByText("36", { exact: true })).toBeVisible();
  await row.getByRole("checkbox").check();
  await row.getByLabel("Cost per CASE").fill("30.00");
  await page.locator('select[name="supplierId"]').selectOption(supplier.id);
  await page.getByRole("button", { name: "Create purchase draft" }).click();
  const link = page.getByRole("link", { name: "Open draft", exact: true });
  await expect(link).toBeVisible({ timeout: 25000 });
  const href = await link.getAttribute("href");
  if (!href?.startsWith(root + "/purchase-orders/")) throw new Error("Missing draft link");
  const order = await get(href.slice(root.length));
  expect(order.status).toBe("DRAFT");
  expect(order.items).toHaveLength(1);
  expect(order.items[0]).toMatchObject({ orderedQuantity: "36", unitCost: "2.5" });
  await page.goto(root + "/procurement-suggestions?warehouse=" + warehouse.id + "&mode=all");
  await row.getByRole("checkbox").check();
  await row.getByLabel("Cost per CASE").fill("30.00");
  await page.locator('select[name="supplierId"]').selectOption(supplier.id);
  await page.getByRole("button", { name: "Create purchase draft" }).click();
  await expect(page.getByText(/Conflict\. Refresh/)).toBeVisible({ timeout: 20000 });
});
