import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE, createAuditLogData } from '../audit/audit-log.js';
import { BarcodeValueDto } from './dto/barcode.dto.js';

@Injectable()
export class ProductBarcodesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(organizationId: string, productId: string) {
    await this.requireProduct(this.prisma, organizationId, productId, false);
    return this.prisma.productBarcode.findMany({
      where: { organizationId, productId }, orderBy: { value: 'asc' },
    });
  }

  async add(organizationId: string, productId: string, userId: string, dto: BarcodeValueDto) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.requireProduct(tx, organizationId, productId, true);
        const barcode = await tx.productBarcode.create({
          data: { organizationId, productId, value: dto.value.trim() },
        });
        await tx.auditLog.create({ data: createAuditLogData({
          organizationId, actorUserId: userId,
          action: AUDIT_ACTION.PRODUCT_BARCODE_ADDED,
          entityType: AUDIT_ENTITY_TYPE.PRODUCT_BARCODE,
          entityId: barcode.id, metadata: { productId, value: barcode.value },
        }) });
        return barcode;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Barcode already exists in this organization');
      }
      throw error;
    }
  }

  async lookup(organizationId: string, dto: BarcodeValueDto) {
    const barcode = await this.prisma.productBarcode.findFirst({
      where: { organizationId, value: dto.value.trim(), product: { isActive: true, organizationId } },
      include: { product: { select: { id: true, sku: true, name: true } } },
    });
    if (!barcode) throw new NotFoundException('Barcode not found in this organization');
    return barcode;
  }

  async remove(organizationId: string, productId: string, barcodeId: string, userId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const barcode = await tx.productBarcode.findFirst({
        where: { id: barcodeId, organizationId, productId },
      });
      if (!barcode) throw new NotFoundException('Barcode not found for this product');
      const deleted = await tx.productBarcode.deleteMany({ where: { id: barcodeId, organizationId, productId } });
      if (deleted.count !== 1) throw new NotFoundException('Barcode not found for this product');
      await tx.auditLog.create({ data: createAuditLogData({
        organizationId, actorUserId: userId,
        action: AUDIT_ACTION.PRODUCT_BARCODE_REMOVED,
        entityType: AUDIT_ENTITY_TYPE.PRODUCT_BARCODE,
        entityId: barcodeId, metadata: { productId, value: barcode.value },
      }) });
    });
  }

  private async requireProduct(tx: Prisma.TransactionClient, organizationId: string, productId: string, active: boolean) {
    const product = await tx.product.findFirst({
      where: { id: productId, organizationId, ...(active ? { isActive: true } : {}) },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Product not found in this organization');
  }
}
