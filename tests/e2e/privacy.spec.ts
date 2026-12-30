import { expect, test } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";

const API = "http://127.0.0.1:3311";
test.use({ trace: "off", video: "off", screenshot: "off" });
test("protects contacts and job pages after an owner becomes a worker", async ({ page, request }) => {
  test.setTimeout(180_000);
  const suffix = randomUUID();
  const account = {
    firstName: "Privacy", lastName: "Browser",
    email: `privacy-${suffix}@example.com`,
    password: randomBytes(24).toString("hex"),
    organizationName: `Privacy ${suffix}`, organizationSlug: `privacy-${suffix}`,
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
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Missing isolated test database URL");
  const db = new URL(url);
  const local = db.port === "55432" && db.pathname === "/warehouse_e2e" && db.username === "warehouse_e2e";
  const ci = process.env.GITHUB_ACTIONS === "true" && db.port === "5432" &&
    db.pathname === "/warehouse_ci" && db.username === "warehouse_ci";
  if (db.hostname !== "127.0.0.1" || !["postgresql:", "postgres:"].includes(db.protocol) ||
      (!local && !ci) || [...db.searchParams.keys()].some(key => key !== "schema")) {
    throw new Error("Refusing role fixture outside isolated E2E database");
  }
  const requireApi = createRequire(path.resolve("apps/api/package.json"));
  const { Client } = requireApi("pg") as typeof import("pg");
  const client = new Client({ connectionString: url });
  const contact = { code: "PRIV-22", name: "Privacy fixture", contactName: "Private Sample",
    email: "private22@example.com", phone: "+48 000 321 098" };
  const routes = ["customers", "suppliers"];
  for (const route of routes) {
    const created = await request.post(API + root + "/" + route, {
      headers, data: { ...contact, [route === "customers" ? "shippingAddress" : "address"]: "Example street 22" },
    });
    expect(created.status()).toBe(201);
    await page.goto(root + "/" + route);
    const row = page.getByRole("row").filter({ hasText: contact.code });
    await expect(row).toContainText(contact.email);
    await expect(row).toContainText(contact.contactName);
  }
  for (const route of ["sales-orders", "purchase-orders"]) {
    const response = await page.goto(root + "/" + route);
    expect(response?.status()).toBe(200);
    await expect(page.locator("select").locator("option").filter({ hasText: contact.code })).toHaveCount(1);
    expect((await page.content()).includes(contact.email)).toBe(false);
  }

  await client.connect();
  let changed = false;
  try {
    const update = await client.query(
      `UPDATE "Membership" AS m SET role = 'WORKER'
       FROM "Organization" AS o
       WHERE m."organizationId" = o.id AND o.id = $1 AND o.slug = $2
         AND m."userId" = $3 AND m.role = 'OWNER'`,
      [org, account.organizationSlug, identity.id],
    );
    changed = update.rowCount === 1;
    expect(changed).toBe(true);
    for (const route of routes) {
      await page.goto(root + "/" + route);
      const row = page.getByRole("row").filter({ hasText: contact.code });
      await expect(row.getByText("Restricted", { exact: true })).toHaveCount(2);
      const html = await page.content();
      for (const value of [contact.contactName, contact.email, contact.phone, "Example street 22"]) {
        expect(html.includes(value)).toBe(false);
      }
    }
    for (const route of ["data-jobs", "background-jobs"]) {
      await page.goto(root + "/" + route);
      await expect(page.getByText("Job access is restricted for this organization.", { exact: true })).toBeVisible();
    }
  } finally {
    try {
      if (changed) {
        const restored = await client.query(
          `UPDATE "Membership" SET role = 'OWNER' WHERE "organizationId" = $1 AND "userId" = $2 AND role = 'WORKER'`,
          [org, identity.id],
        );
        expect(restored.rowCount).toBe(1);
      }
    } finally { await client.end(); }
  }
});
