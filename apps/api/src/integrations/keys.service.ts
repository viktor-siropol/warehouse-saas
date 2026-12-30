import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE, createAuditLogData } from '../audit/audit-log.js';
import type { Prisma } from '../generated/prisma/client.js';
import { allowedScopes } from './keys.dto.js';
import type { RotateIntegrationKeyDto, ChangeIntegrationScopesDto, CreateIntegrationKeyDto, IntegrationKeyQueryDto, IntegrationKeyPageDto, CreatedIntegrationKeyDto } from './keys.dto.js';

function issueCredential() {
    const prefix = 'wh_' + randomBytes(12).toString('hex');
    const secret = prefix + '.' + randomBytes(32).toString('base64url');
    const secretHash = createHash('sha256').update(secret).digest('hex');
    return { prefix, secret, secretHash };
}

const visible = {
  id: true, name: true, prefix: true, scopes: true, createdAt: true,
  expiresAt: true, lastUsedAt: true, revokedAt: true,
} as const;

@Injectable()
export class IntegrationKeysService {
  constructor(private readonly db: PrismaService) {}

  async create(organizationId: string, actorUserId: string, input: CreateIntegrationKeyDto): Promise<CreatedIntegrationKeyDto> {
    const name = input.name.trim();
    if (!name || Array.from(name).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) {
      throw new BadRequestException('Invalid key name');
    }
    const { prefix, secret, secretHash } = issueCredential();
    const expiresAt = new Date(Date.now() + (input.expiresInDays ?? 90) * 86400000);
    const key = await this.db.$transaction(async tx => {
      const row = await tx.integrationApiKey.create({
        data: { organizationId, name, prefix, secretHash, scopes: input.scopes, expiresAt },
        select: visible,
      });
      await tx.auditLog.create({ data: createAuditLogData({
        organizationId, actorUserId, action: AUDIT_ACTION.INTEGRATION_KEY_CREATED,
        entityType: AUDIT_ENTITY_TYPE.INTEGRATION_KEY, entityId: row.id,
        metadata: { prefix, scopes: input.scopes, expiresAt: expiresAt.toISOString() },
      }) });
      return row;
    });
    return { ...key, secret };
  }

  async list(organizationId: string, query: IntegrationKeyQueryDto): Promise<IntegrationKeyPageDto> {
    const { limit = 25, offset = 0 } = query;
    const rows = await this.db.integrationApiKey.findMany({
      where: { organizationId }, select: visible, skip: offset, take: limit + 1,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return { items: rows.slice(0, limit), hasMore: rows.length > limit, limit, offset };
  }
  private async lock(tx: Prisma.TransactionClient, organizationId: string, id: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "IntegrationApiKey"
      WHERE "id" = ${id}::uuid AND "organizationId" = ${organizationId}::uuid FOR UPDATE
    `;
    if (!rows.length) throw new NotFoundException('Key not found');
    return tx.integrationApiKey.findUniqueOrThrow({ where: { id }, select: visible });
  }

  private assertActive(key: { prefix: string; revokedAt: Date | null; expiresAt: Date | null }, prefix: string) {
    if (key.revokedAt || key.prefix !== prefix || (key.expiresAt && key.expiresAt.getTime() <= Date.now())) {
      throw new ConflictException('Refresh keys: key has changed, expired or been revoked');
    }
  }

  rotate(organizationId: string, id: string, actorUserId: string, input: RotateIntegrationKeyDto) {
    return this.db.$transaction(async tx => {
      const current = await this.lock(tx, organizationId, id);
      this.assertActive(current, input.expectedPrefix);
      const { prefix, secret, secretHash } = issueCredential();
      const row = await tx.integrationApiKey.update({
        where: { id }, data: { prefix, secretHash, lastUsedAt: null }, select: visible,
      });
      await tx.auditLog.create({ data: createAuditLogData({
        organizationId, actorUserId, action: AUDIT_ACTION.INTEGRATION_KEY_ROTATED,
        entityType: AUDIT_ENTITY_TYPE.INTEGRATION_KEY, entityId: id,
        metadata: { previousPrefix: current.prefix, prefix },
      }) });
      return { ...row, secret };
    });
  }

  changeScopes(organizationId: string, id: string, actorUserId: string, input: ChangeIntegrationScopesDto) {
    return this.db.$transaction(async tx => {
      const current = await this.lock(tx, organizationId, id);
      this.assertActive(current, input.expectedPrefix);
      const same = (values: string[]) => current.scopes.length === values.length && values.every(v => current.scopes.includes(v));
      if (!same(input.expectedScopes)) throw new ConflictException('Refresh scopes');
      if (same(input.scopes)) return current;
      const row = await tx.integrationApiKey.update({ where: { id }, data: { scopes: input.scopes }, select: visible });
      await tx.auditLog.create({ data: createAuditLogData({
        organizationId, actorUserId, action: AUDIT_ACTION.INTEGRATION_KEY_SCOPES_CHANGED,
        entityType: AUDIT_ENTITY_TYPE.INTEGRATION_KEY, entityId: id,
        metadata: { previousScopes: current.scopes, scopes: row.scopes },
      }) });
      return row;
    });
  }

  revoke(organizationId: string, id: string, actorUserId: string) {
    return this.db.$transaction(async tx => {
      const current = await this.lock(tx, organizationId, id);
      if (current.revokedAt) return current;
      const row = await tx.integrationApiKey.update({ where: { id }, data: { revokedAt: new Date() }, select: visible });
      await tx.auditLog.create({ data: createAuditLogData({
        organizationId, actorUserId, action: AUDIT_ACTION.INTEGRATION_KEY_REVOKED,
        entityType: AUDIT_ENTITY_TYPE.INTEGRATION_KEY, entityId: id,
        metadata: { prefix: current.prefix },
      }) });
      return row;
    });
  }

  // The trusted endpoint supplies requiredScope. Never take it from a client query.
  async authorize(organizationId: string, credential: string, requiredScope: string) {
    if (typeof credential !== 'string' || credential.length !== 71 ||
        !/^wh_[a-f0-9]{24}\.[A-Za-z0-9_-]{43}$/.test(credential)) throw new UnauthorizedException('Invalid API key');
    const prefix = credential.slice(0, 27);
    const secretHash = createHash('sha256').update(credential).digest('hex');
    return this.db.$transaction(async tx => {
      const rows = await tx.$queryRaw<{ id: string; scopes: string[]; expiresAt: Date | null }[]>`
        SELECT "id", "scopes", "expiresAt" FROM "IntegrationApiKey"
        WHERE "organizationId" = ${organizationId}::uuid AND "prefix" = ${prefix}
          AND "secretHash" = ${secretHash} AND "revokedAt" IS NULL FOR UPDATE
      `;
      const row = rows[0];
      if (!row || (row.expiresAt && row.expiresAt.getTime() <= Date.now())) throw new UnauthorizedException('Invalid API key');
      if (!allowedScopes.includes(requiredScope) || !row.scopes.includes(requiredScope)) {
        throw new ForbiddenException('Insufficient API key permissions');
      }
      await tx.integrationApiKey.update({ where: { id: row.id }, data: { lastUsedAt: new Date() }, select: { id: true } });
      return { organizationId, keyId: row.id };
    });
  }
}
