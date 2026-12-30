import { expect, test } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
const API = "http://127.0.0.1:3311";
test.use({ trace: "off", video: "off", screenshot: "off" });
test("manages integration credentials and verifies public API access", async ({ page, request }) => {
  test.setTimeout(180_000);
  const suffix = randomUUID();
  const account = {
    firstName: "Integration", lastName: "Browser",
    email: `integration-${suffix}@example.com`,
    password: randomBytes(24).toString("hex"),
    organizationName: `Integration ${suffix}`, organizationSlug: `integration-${suffix}`,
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
  await page.goto(root + "/integrations");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const input = page.getByTestId("new-key");
  const secret = page.getByTestId("new-secret");
  const row = page.getByTestId("key-row");
  const readOnce = async (pattern: RegExp) => {
    await expect(secret).toBeVisible({ timeout: 25000 });
    const text = await secret.innerText();
    await button("Dismiss secret").click();
    await expect(secret).toHaveCount(0);
    expect(pattern.test(text)).toBe(true);
    return text;
  };
  const status = async (token: string, resource: string) => {
    const response = await fetch(API + "/public/v1" + root + "/" + resource, {
      headers: { Authorization: "Bearer " + token }, redirect: "error", signal: AbortSignal.timeout(10000),
    });
    await response.body?.cancel();
    return response.status;
  };
  await input.getByLabel("Key name").fill("Warehouse ERP");
  await input.getByLabel("products:read").check();
  await button("Create API key").click();
  const pattern = /^wh_[a-f0-9]{24}\.[A-Za-z0-9_-]{43}$/;
  const first = await readOnce(pattern);
  expect(await status(first, "products")).toBe(200);
  expect(await status(first, "warehouses")).toBe(403);
  await page.reload();
  await expect(secret).toHaveCount(0);
  await row.getByLabel("warehouses:read").check();
  await button("Save permissions").click();
  await expect.poll(() => status(first, "warehouses"), { timeout: 20000 }).toBe(200);
  page.on("dialog", dialog => dialog.accept());
  await button("Rotate key").click();
  const second = await readOnce(pattern);
  expect(await status(first, "products")).toBe(401);
  expect(await status(second, "products")).toBe(200);
  await button("Revoke key").click();
  await expect(row).toContainText("Revoked", { timeout: 20000 });
  expect(await status(second, "products")).toBe(401);
  await page.getByRole("link", { name: "Webhooks", exact: true }).click();
  const form = page.getByTestId("new-hook");
  await expect(form.getByRole("checkbox")).toHaveCount(7);
  await form.getByLabel("Webhook name").fill("ERP events");
  await form.getByLabel("Approved HTTPS endpoint").fill("https://hooks.example.com/warehouse");
  await form.getByRole("checkbox").first().check();
  await button("Create webhook").click();
  if (!process.env.WEBHOOK_ALLOWED_HOSTS && !process.env.WEBHOOK_SIGNING_KEY_V1) {
    await expect(page.getByText(/Webhook configuration unavailable/)).toBeVisible({ timeout: 20000 });
    return;
  }
  await readOnce(/^whsec_[A-Za-z0-9_-]{43}$/);
  const hook = page.getByTestId("hook-row");
  await hook.getByRole("checkbox").nth(1).check();
  await button("Save events").click();
  await expect.poll(async () => {
    const r = await request.get(API + root + "/webhooks", { headers });
    return (await r.json()).items[0]?.eventTypes.length;
  }, { timeout: 20000 }).toBe(2);
  await button("Pause").click();
  await expect(hook).toContainText("Paused", { timeout: 20000 });
  await button("Resume").click();
  await expect(hook).toContainText("Active", { timeout: 20000 });
  await page.reload();
  await expect(secret).toHaveCount(0);
  await expect(hook.locator("input:checked")).toHaveCount(2);
});
