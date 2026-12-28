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
      [id, organizationId, "Browser stocktake test"],
    );
    return id;
  } finally { await client.end(); }
}

function actionForm(page: Page, submit: string) {
  return page.locator("form").filter({ has: page.getByRole("button", { name: submit, exact: true }) });
}

test("counts, recounts and reconciles a stocktake with audit history", async ({ page, request }) => {
  test.setTimeout(180_000);
  const suffix = randomUUID();
  const account = {
    firstName: "Stocktake", lastName: "Browser",
    email: `stocktake-${suffix}@example.com`,
    password: randomBytes(24).toString("hex"),
    organizationName: `Stocktake ${suffix}`, organizationSlug: `stocktake-${suffix}`,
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
  const warehouse = await post("/warehouses", { code: "COUNT-WH", name: "Count browser warehouse" });
  const product = await post("/products", { sku: "COUNT-SKU", name: "Count browser product", categoryId });
  await post(`/warehouses/${warehouse.id}/inventory/receipts`, { productId: product.id, quantity: "2.125" });
  page.on("dialog", dialog => dialog.accept());
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const status = (name: string) => expect(page.getByTestId("stocktake-status")).toHaveText(new RegExp(name, "i"), { timeout: 20000 });
  await page.goto(`${root}/stocktakes`);
  const create = actionForm(page, "Create stocktake");
  const picker = create.locator('select[name="warehouseId"]');
  await expect(picker).toBeVisible({ timeout: 15000 });
  await picker.selectOption({ value: warehouse.id }, { timeout: 15000 });
  await expect(picker).toHaveValue(warehouse.id);
  await button("Create stocktake").click();
  await status("draft");
  const sessionId = new URL(page.url()).pathname.split("/").pop();
  expect(sessionId).toBeTruthy();
  await button("Start stocktake").click();
  await status("in progress");
  await expect(button("Submit counts")).toBeDisabled();
  const input = page.getByLabel("Count COUNT-SKU", { exact: true });
  await input.fill("0");
  await button("Save count").click();
  await expect(page.getByTestId("count-progress")).toContainText("1 / 1 counted");
  await expect(page.getByText("-2.125", { exact: true })).toBeVisible();
  await button("Submit counts").click();
  await status("submitted");
  await button("Request recount").click();
  await status("in progress");
  await expect(input).toHaveValue("");
  await input.fill("2,126");
  await button("Save count").click();
  await expect(page.getByText("+0.001", { exact: true })).toBeVisible();
  await button("Submit counts").click();
  await status("submitted");
  await button("Approve counts").click();
  await status("approved");
  await page.getByLabel("Reason for reconciliation").fill("Browser verified recount");
  await page.getByLabel(/I reviewed all differences/).check();
  await button("Reconcile inventory").click();
  await status("reconciled");
  await expect(page.getByText("Browser verified recount", { exact: true })).toBeVisible();
  await expect(button("Reconcile inventory")).toHaveCount(0);
  const trail = await get(`/stocktakes/${sessionId}/history`);
  expect(trail.filter((e: {action: string}) => e.action === "STOCKTAKE_RECONCILED")).toHaveLength(1);
  const result = await get(`/stocktakes/${sessionId}/lines`);
  expect(result.items[0]).toMatchObject({ countedQuantity: "2.126", difference: "0.001" });
  await page.getByRole("link", { name: /All stocktakes/ }).click();
  await expect(page.getByRole("link", { name: "Open", exact: true }).first()).toBeVisible();
});
