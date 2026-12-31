// Step 14 business response contracts
import { ApiBearerAuth, ApiOkResponse, ApiCreatedResponse } from '@nestjs/swagger';

import {
  CustomerListResponseDto,
  CustomerRecordResponseDto,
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

import { CreateCustomerDto } from './dto/create-customer.dto.js';

import { UpdateCustomerDto } from './dto/update-customer.dto.js';

import { CustomersService } from './customers.service.js';

@ApiBearerAuth()
@Controller('organizations/:organizationId/customers')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: [CustomerListResponseDto] })
  findAll(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId', ParseUUIDPipe)
    organizationId: string,
  ) {
    return this.customersService.findAll(organizationId, {
      userId: request.user?.id ?? '',
      organizationId,
      membership: request.membership,
    });
  }

  @Post()
  @Header('Cache-Control', 'private, no-store')
  @ApiCreatedResponse({ type: CustomerRecordResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  create(
    @Req() storageRequest: AuthenticatedRequest,
    @Param('organizationId', ParseUUIDPipe)
    organizationId: string,

    @Body()
    dto: CreateCustomerDto,
  ) {
    return this.customersService.create(organizationId, dto, {
      userId: storageRequest.user?.id ?? '', organizationId, membership: storageRequest.membership,
    });
  }

  @Patch(':customerId')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: CustomerRecordResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  update(
    @Req() storageRequest: AuthenticatedRequest,
    @Param('organizationId', ParseUUIDPipe)
    organizationId: string,

    @Param('customerId', ParseUUIDPipe)
    customerId: string,

    @Body()
    dto: UpdateCustomerDto,
  ) {
    return this.customersService.update(organizationId, customerId, dto, {
      userId: storageRequest.user?.id ?? '', organizationId, membership: storageRequest.membership,
    });
  }
}
