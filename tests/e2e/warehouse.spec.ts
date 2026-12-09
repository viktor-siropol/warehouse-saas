import { expect, test, type Page, type APIRequestContext } from '@playwright/test';
import { randomBytes, randomUUID } from 'node:crypto';

const API = 'http://127.0.0.1:3311';

function account() {
  const suffix = randomUUID();
  return {
    firstName: 'Browser',
    lastName: 'Test',
    email: `browser-${suffix}@example.com`,
    password: randomBytes(24).toString('hex'),
    organizationName: `Browser ${suffix}`,
    organizationSlug: `browser-${suffix}`,
  };
}

async function checkSession(page: Page, request: APIRequestContext, email: string) {
  await expect(page).toHaveURL(/\/organizations\/?$/);
  const cookies = await page.context().cookies();
  const access = cookies.find(cookie => cookie.name === 'warehouse_access');
  const refresh = cookies.find(cookie => cookie.name === 'warehouse_refresh');
  expect(Boolean(access?.value && access.httpOnly)).toBe(true);
  expect(Boolean(refresh?.value && refresh.httpOnly)).toBe(true);
  if (!access) throw new Error('Missing access cookie');
  const me = await request.get(`${API}/auth/me`, {
    headers: { Authorization: `Bearer ${access.value}` },
  });
  expect(me.status()).toBe(200);
  const user = await me.json();
  expect(user.email).toBe(email);
  const membership = user.memberships.find((item: { role: string }) => item.role === 'OWNER');
  expect(Boolean(membership?.organization?.id)).toBe(true);
  return membership.organization.id as string;
}

test('unauthenticated browser is redirected to login', async ({ page }) => {
  await page.goto('/organizations');
  await expect(page).toHaveURL(/\/login(?:[/?#]|$)/);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
});

test('registers a new owner through the real web form', async ({ page, request }) => {
  const input = account();
  await page.goto('/register');
  await page.getByLabel('First name', { exact: true }).fill(input.firstName);
  await page.getByLabel('Last name', { exact: true }).fill(input.lastName);
  await page.getByLabel('Email', { exact: true }).fill(input.email);
  await page.getByLabel('Password', { exact: true }).fill(input.password);
  await page.getByLabel('Organization name', { exact: true }).fill(input.organizationName);
  await page.getByLabel('Organization slug', { exact: true }).fill(input.organizationSlug);
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await checkSession(page, request, input.email);
});

test('rejects invalid login, accepts valid login and opens products', async ({ page, request }) => {
  const input = account();
  const registered = await request.post(`${API}/auth/register`, { data: input });
  expect(registered.status()).toBe(201);

  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(input.email);
  await page.getByLabel('Password', { exact: true }).fill(randomBytes(24).toString('hex'));
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('form').getByRole('alert')).toBeVisible();
  await expect(page).toHaveURL(/\/login(?:[/?#]|$)/);

  // Refill both fields after the failed form action.
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();

  const emailWasCleared =
    (await page.getByLabel('Email', { exact: true }).inputValue()) === '';

  console.log('Email cleared after failed login:', emailWasCleared);

  await page.getByLabel('Email', { exact: true }).fill(input.email);
  await page.getByLabel('Password', { exact: true }).fill(input.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const id = await checkSession(page, request, input.email);
  const destination = `/organizations/${id}/products`;
  const response = await page.goto(destination);
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL(new RegExp(`/organizations/${id}/products/?$`));
});
