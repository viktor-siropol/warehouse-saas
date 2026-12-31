// Step 14 business response contracts
import { ApiBearerAuth, ApiOkResponse, ApiCreatedResponse } from '@nestjs/swagger';

import {
  SupplierListResponseDto,
  SupplierRecordResponseDto,
} from '../common/dto/business-response.dto.js';

import {
  Body,
  Controller,
  Get,
  Req,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';

import type { AuthenticatedRequest } from '../auth/types/auth-request.type.js';
import { Roles } from '../auth/decorators/roles.decorator.js';

import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';

import { RolesGuard } from '../auth/guards/roles.guard.js';

import { MembershipRole } from '../generated/prisma/client.js';

import { CreateSupplierDto } from './dto/create-supplier.dto.js';

import { UpdateSupplierDto } from './dto/update-supplier.dto.js';

import { SuppliersService } from './suppliers.service.js';

@ApiBearerAuth()
@Controller('organizations/:organizationId/suppliers')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
export class SuppliersController {
  constructor(private readonly suppliersService: SuppliersService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: [SupplierListResponseDto] })
  findAll(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId', ParseUUIDPipe)
    organizationId: string,
  ) {
    return this.suppliersService.findAll(organizationId, {
      userId: request.user?.id ?? '',
      organizationId,
      membership: request.membership,
    });
  }

  @Post()
  @Header('Cache-Control', 'private, no-store')
  @ApiCreatedResponse({ type: SupplierRecordResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  create(
    @Req() storageRequest: AuthenticatedRequest,
    @Param('organizationId', ParseUUIDPipe)
    organizationId: string,

    @Body()
    dto: CreateSupplierDto,
  ) {
    return this.suppliersService.create(organizationId, dto, {
      userId: storageRequest.user?.id ?? '', organizationId, membership: storageRequest.membership,
    });
  }

  @Patch(':supplierId')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SupplierRecordResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  update(
    @Req() storageRequest: AuthenticatedRequest,
    @Param('organizationId', ParseUUIDPipe)
    organizationId: string,

    @Param('supplierId', ParseUUIDPipe)
    supplierId: string,

    @Body()
    dto: UpdateSupplierDto,
  ) {
    return this.suppliersService.update(organizationId, supplierId, dto, {
      userId: storageRequest.user?.id ?? '', organizationId, membership: storageRequest.membership,
    });
  }
}
