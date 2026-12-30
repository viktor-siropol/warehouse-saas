import { BadRequestException, CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isUUID } from 'class-validator';
import { IntegrationKeysService } from './keys.service.js';

const required = 'warehouse.integration.scope';
export const RequireScope = (scope: 'products:read' | 'warehouses:read' | 'inventory:read') =>
  SetMetadata(required, scope);

@Injectable()
export class PublicApiGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly keys: IntegrationKeysService) {}

  async canActivate(context: ExecutionContext) {
    const scope = this.reflector.get<string>(required, context.getHandler());
    if (!scope) throw new ForbiddenException('API key scope required');
    const req = context.switchToHttp().getRequest<{
      params: { organizationId: string }; headers: { authorization?: string };
    }>();
    const org = req.params.organizationId;
    if (typeof org !== 'string' || !isUUID(org)) throw new BadRequestException('Invalid organization ID');
    const header = req.headers.authorization;
    const match = typeof header === 'string' && /^Bearer ([^\s,]+)$/i.exec(header);
    if (!match) throw new UnauthorizedException('Bearer API key required');
    await this.keys.authorize(org, match[1], scope);
    return true;
  }
}
