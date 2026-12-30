import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PublicPageQuery, PublicStockQuery, PublicProductPage, PublicStockPage, PublicWarehousePage } from './public.dto.js';

function paging({ limit = 25, offset = 0 }: PublicPageQuery) {
  return { take: limit + 1, skip: offset };
}

function page<T>(items: T[], { limit = 25, offset = 0 }: PublicPageQuery) {
  return { items: items.slice(0, limit), limit, offset, hasMore: items.length > limit };
}

@Injectable()
export class PublicReadService {
  constructor(private readonly db: PrismaService) {}

  async products(organizationId: string, query: PublicPageQuery): Promise<PublicProductPage> {
    const rows = await this.db.product.findMany({
      where: { organizationId }, ...paging(query), orderBy: [{ sku: 'asc' }, { id: 'asc' }],
      select: { id: true, sku: true, name: true, isActive: true },
    });
    return page(rows, query);
  }

  async warehouses(organizationId: string, query: PublicPageQuery): Promise<PublicWarehousePage> {
    const rows = await this.db.warehouse.findMany({
      where: { organizationId }, ...paging(query), orderBy: [{ code: 'asc' }, { id: 'asc' }],
      select: { id: true, code: true, name: true, isActive: true },
    });
    return page(rows, query);
  }

  async inventory(organizationId: string, query: PublicStockQuery): Promise<PublicStockPage> {
    const rows = await this.db.inventory.findMany({
      where: {
        warehouse: { organizationId }, product: { organizationId },
        ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
        ...(query.productId ? { productId: query.productId } : {}),
      },
      ...paging(query), orderBy: [{ warehouseId: 'asc' }, { productId: 'asc' }],
      select: { warehouseId: true, productId: true, quantity: true, reservedQuantity: true },
    });
    return page(rows.map(r => ({
      warehouseId: r.warehouseId, productId: r.productId, quantity: r.quantity.toFixed(),
      reservedQuantity: r.reservedQuantity.toFixed(),
      unreservedQuantity: r.quantity.minus(r.reservedQuantity).toFixed(),
    })), query);
  }
}
