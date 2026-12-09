import { ApiOkResponse } from '@nestjs/swagger';

import {
  DatabaseHealthResponseDto,
} from './common/dto/auxiliary-response.dto.js';

import { Controller, Get } from '@nestjs/common';
import { PrismaService } from './prisma/prisma.service.js';
import { Public } from './auth/decorators/public.decorator.js';

@Controller()
export class AppController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get('health/database')
  @ApiOkResponse({ type: DatabaseHealthResponseDto })
  async databaseHealth() {
    const users = await this.prisma.user.count();

    return {
      status: 'ok',
      database: 'connected',
      users,
    };
  }
}
