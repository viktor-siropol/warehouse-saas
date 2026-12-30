import type { RequestMembership } from '../auth/types/auth-request.type.js';

export type ContactAccess = 'customers:contact:read' | 'suppliers:contact:read';
type Context = {
  userId: string;
  organizationId: string;
  membership: RequestMembership | undefined;
};
type Contact = {
  organizationId: string;
  contactName: string | null;
  phone: string | null;
  email: string | null;
};

const grants: Readonly<Record<RequestMembership['role'], readonly ContactAccess[]>> = {
  OWNER: ['customers:contact:read', 'suppliers:contact:read'],
  ADMIN: ['customers:contact:read', 'suppliers:contact:read'],
  MANAGER: ['customers:contact:read', 'suppliers:contact:read'],
  WORKER: [],
};

// Use only the membership loaded by OrganizationMembershipGuard for this request.
export function contactMode(ctx: Context, rowOrg: string, permission: ContactAccess): 'full' | 'masked' | 'deny' {
  const m = ctx.membership;
  if (!m?.id || !ctx.userId || !ctx.organizationId || m.userId !== ctx.userId ||
      m.organizationId !== ctx.organizationId || rowOrg !== ctx.organizationId ||
      !Object.hasOwn(grants, m.role) ||
      (permission !== 'customers:contact:read' && permission !== 'suppliers:contact:read')) return 'deny';
  return grants[m.role].includes(permission) ? 'full' : 'masked';
}

function masked(value: string | null): string | null {
  return value?.trim() ? '***' : null;
}

function fields(ctx: Context, row: Contact, address: string | null, permission: ContactAccess) {
  const mode = contactMode(ctx, row.organizationId, permission);
  if (mode === 'deny') return null;
  if (mode === 'full') return { contactName: row.contactName, email: row.email, phone: row.phone, address };
  const digits = row.phone?.replace(/[^0-9]/g, '') ?? '';
  return {
    contactName: masked(row.contactName),
    email: masked(row.email),
    phone: digits.length >= 7 ? '***' + digits.slice(-2) : masked(row.phone),
    address: masked(address),
  };
}

// A null projection denies the entire record. Never spread the original row into a response.
export function customerContact(ctx: Context, row: Contact & { shippingAddress: string | null }) {
  const view = fields(ctx, row, row.shippingAddress, 'customers:contact:read');
  if (!view) return null;
  return { contactName: view.contactName, email: view.email, phone: view.phone, shippingAddress: view.address };
}

export function supplierContact(ctx: Context, row: Contact & { address: string | null }) {
  return fields(ctx, row, row.address, 'suppliers:contact:read');
}
