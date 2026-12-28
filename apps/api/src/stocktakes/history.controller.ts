import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Min, Max } from 'class-validator';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { MembershipRole } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUDIT_ENTITY_TYPE } from '../audit/audit-log.js';

export class StocktakeHistoryQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000000) offset?: number;
}

export class StocktakeEventDto {
  @ApiProperty() id!: string;
  @ApiProperty() action!: string;
  @ApiProperty({ type: String, nullable: true }) actorUserId!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ type: Number, nullable: true }) version!: number | null;
  @ApiProperty({ type: String, nullable: true }) lineId!: string | null;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty({ type: String, nullable: true }) previousQuantity!: string | null;
  @ApiProperty({ type: String, nullable: true }) countedQuantity!: string | null;
}

@ApiBearerAuth()
@Controller('organizations/:organizationId/stocktakes/:stocktakeId')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
export class StocktakeHistoryController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('history')
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  @ApiOkResponse({ type: [StocktakeEventDto] })
  async history(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('stocktakeId', ParseUUIDPipe) id: string, @Query() q: StocktakeHistoryQueryDto): Promise<StocktakeEventDto[]> {
    const session = await this.prisma.stocktake.findFirst({ where: { organizationId, id }, select: { id: true } });
    if (!session) throw new NotFoundException('Stocktake not found');
    const events = await this.prisma.auditLog.findMany({
      where: { organizationId, entityId: id, entityType: AUDIT_ENTITY_TYPE.STOCKTAKE },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: q.limit ?? 50, skip: q.offset ?? 0,
      select: { id: true, actorUserId: true, action: true, createdAt: true, metadata: true },
    });
    return events.map(({ metadata, createdAt, ...event }) => {
      const m: Record<string, unknown> = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {};
      return { ...event, createdAt: createdAt.toISOString(),
        version: typeof m.version === 'number' ? m.version : null,
        lineId: typeof m.lineId === 'string' ? m.lineId : null,
        reason: typeof m.reason === 'string' ? m.reason : null,
        previousQuantity: typeof m.previousQuantity === 'string' ? m.previousQuantity : null,
        countedQuantity: typeof m.countedQuantity === 'string' ? m.countedQuantity : null };
    });
  }
}
