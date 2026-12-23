import { Injectable, NotFoundException } from '@nestjs/common';
import type { ProductSerial } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ListProductSerialsDto } from './product-serials.dto.js';
import { normalizeSerialNumber } from './serial-receiving.js';

function serialize(row: ProductSerial) {
  return { ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

@Injectable()
export class ProductSerialsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(organizationId: string, productId: string, query: ListProductSerialsDto) {
    const product = await this.prisma.product.findFirst({ where: { id: productId, organizationId }, select: { id: true } });
    if (!product) throw new NotFoundException('Product not found in this organization');
    const serialNumber = query.serialNumber === undefined ? undefined : normalizeSerialNumber(query.serialNumber);
    const rows = await this.prisma.productSerial.findMany({
      where: { organizationId, productId, ...(serialNumber === undefined ? {} : { serialNumber }) },
      orderBy: [{ serialNumber: 'asc' }, { id: 'asc' }],
      skip: query.offset ?? 0, take: query.limit ?? 100,
    });
    return rows.map(serialize);
  }

  async findOne(organizationId: string, productId: string, serialId: string) {
    const row = await this.prisma.productSerial.findFirst({ where: { id: serialId, organizationId, productId } });
    if (!row) throw new NotFoundException('Serial not found for this product in this organization');
    return serialize(row);
  }
}
