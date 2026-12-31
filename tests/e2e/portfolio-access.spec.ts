import { expect, test } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";

const api = "http://127.0.0.1:3311";

test("keeps product lists and product creation private to each organization", async ({ request }) => {
  test.setTimeout(90000);
  async function owner() {
    const id = randomUUID();
    const credentials = {
      email: `access-${id}@example.com`,
      password: randomBytes(24).toString("hex"),
    };
    const registered = await request.post(api + "/auth/register", {
      data: {
        ...credentials,
        firstName: "Local",
        lastName: "Owner",
        organizationName: "Private " + id,
        organizationSlug: "private-" + id,
      },
      maxRedirects: 0,
    });
    expect(registered.status()).toBe(201);
    const login = await request.post(api + "/auth/login", { data: credentials, maxRedirects: 0 });
    expect(login.ok()).toBe(true);
    const session = await login.json();
    const token = session.tokens?.accessToken ?? session.accessToken;
    expect(Boolean(token)).toBe(true);
    const headers = { Authorization: "Bearer " + token };
    const me = await request.get(api + "/auth/me", { headers, maxRedirects: 0 });
    expect(me.status()).toBe(200);
    const identity = await me.json();
    const memberships = identity.memberships;
    expect(memberships.length).toBe(1);
    expect(memberships[0].role).toBe("OWNER");
    return { headers, org: String(memberships[0].organization.id) };
  }

  const a = await owner();
  const b = await owner();
  expect(a.org).not.toEqual(b.org);
  for (const [target, outsider] of [[a, b], [b, a]]) {
    const url = api + "/organizations/" + target.org + "/products";
    const own = await request.get(url, { headers: target.headers, maxRedirects: 0 });
    expect(own.status()).toBe(200);
    const marker = "PRIVATE-" + randomBytes(5).toString("hex");
    const data = { name: marker, sku: marker, categoryId: randomUUID() };
    const anonymous = await request.get(url, { maxRedirects: 0 });
    expect([401, 403]).toContain(anonymous.status());
    const anonymousWrite = await request.post(url, { data, maxRedirects: 0 });
    expect([401, 403]).toContain(anonymousWrite.status());
    const other = { headers: outsider.headers, maxRedirects: 0 };
    expect((await request.get(url, other)).status()).toBe(403);
    expect((await request.post(url, { ...other, data })).status()).toBe(403);
    const after = await request.get(url, { headers: target.headers, maxRedirects: 0 });
    expect(after.status()).toBe(200);
    expect((await after.text()).includes(marker)).toBe(false);
  }
});
