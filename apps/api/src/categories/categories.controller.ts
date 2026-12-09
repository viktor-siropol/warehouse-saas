import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';

import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';

import { ApiBearerAuth, ApiOkResponse } from '@nestjs/swagger';

import { CategoryResponseDto } from './dto/category-response.dto.js';

import { CategoriesService } from './categories.service.js';

@ApiBearerAuth()
@Controller('organizations/:organizationId/categories')
@UseGuards(OrganizationMembershipGuard)
export class CategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Get()
  @ApiOkResponse({ type: [CategoryResponseDto] })
  findAll(
    @Param('organizationId', ParseUUIDPipe)
    organizationId: string,
  ) {
    return this.categoriesService.findAll(organizationId);
  }
}
