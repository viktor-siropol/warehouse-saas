import { selectSerialStock, changeSerialStock } from '../product-serials/serial-stock.js';
import { activePackage, inboundQuantity } from '../units/inbound.js';
import { parseReceiptSerialNumbers, recordSerialReceipt } from '../product-serials/serial-receiving.js';
import { recordLotReceipt, debitWarehouseLot, creditWarehouseLot } from '../product-lots/lot-stock.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { randomUUID } from 'node:crypto';

import {
  AUDIT_ACTION,
  AUDIT_ENTITY_TYPE,
  createAuditLogData,
} from '../audit/audit-log.js';

import { Prisma, StockMovementType } from '../generated/prisma/client.js';

import { PrismaService } from '../prisma/prisma.service.js';
import { assertUnallocatedAvailable, transferAvailableLocationStock, UNALLOCATED_CODE } from './location-stock.js';

import { AdjustStockDto } from './dto/adjust-stock.dto.js';

import { IssueStockDto } from './dto/issue-stock.dto.js';

import { ReceiptStockDto } from './dto/receipt-stock.dto.js';

import { TransferStockDto } from './dto/transfer-stock.dto.js';

const MAX_TRANSACTION_RETRIES = 3;

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  async findWarehouseInventory(organizationId: string, warehouseId: string) {
    const warehouse = await this.prisma.warehouse.findFirst({
      where: {
        id: warehouseId,

        organizationId,
        isActive: true,
      },

      select: {
        id: true,
        name: true,
        code: true,
        address: true,
      },
    });

    if (!warehouse) {
      throw new NotFoundException('Warehouse not found in this organization');
    }

    const products = await this.prisma.product.findMany({
      where: {
        organizationId,
        isActive: true,
      },

      select: {
        id: true,
        sku: true,
        name: true,
        isActive: true,

        category: {
          select: {
            id: true,
            name: true,
          },
        },

        inventories: {
          where: {
            warehouseId,
          },

          select: {
            quantity: true,
            reservedQuantity: true,
            reorderPoint: true,
            updatedAt: true,
          },

          take: 1,
        },
      },

      orderBy: {
        name: 'asc',
      },
    });

    return {
      warehouse,

      items: products.map(({ inventories, ...product }) => {
        const inventory = inventories[0];

        const quantity = inventory?.quantity ?? new Prisma.Decimal(0);

        const reservedQuantity =
          inventory?.reservedQuantity ?? new Prisma.Decimal(0);

        return {
          product,

          quantity,

          reservedQuantity,

          availableQuantity: quantity.minus(reservedQuantity),

          reorderPoint: inventory?.reorderPoint ?? new Prisma.Decimal(0),

          updatedAt: inventory?.updatedAt ?? null,
        };
      }),
    };
  }

  async receiveStock(
    organizationId: string,
    warehouseId: string,
    userId: string,
    dto: ReceiptStockDto,
    receivingLocationId?: string,
  ) {


    const operationId = randomUUID();

    const note = this.normalizeOptionalNote(dto.note);

    return this.runStockTransaction(() =>
      this.prisma.$transaction(
        async (tx) => {
          const pack = dto.packageCode === undefined ? undefined :
            await activePackage(tx, organizationId, dto.productId, dto.packageCode);
          const quantity = this.parsePositiveQuantity(pack ?
            inboundQuantity(pack, dto.quantity, dto.serialNumbers !== undefined) : dto.quantity);
          const serialNumbers = parseReceiptSerialNumbers(dto.serialNumbers, quantity);
          const warehouse = await tx.warehouse.findFirst({
            where: {
              id: warehouseId,

              organizationId,
              isActive: true,
            },

            select: {
              id: true,
            },
          });

          if (!warehouse) {
            throw new NotFoundException(
              'Warehouse not found in this organization',
            );
          }

          const product = await tx.product.findFirst({
            where: {
              id: dto.productId,

              organizationId,
              isActive: true,
            },

            select: {
              id: true,
            },
          });

          if (!product) {
            throw new NotFoundException(
              'Product not found in this organization',
            );
          }

          const inventory = await tx.inventory.upsert({
            where: {
              warehouseId_productId: {
                warehouseId,

                productId: dto.productId,
              },
            },

            create: {
              warehouseId,

              productId: dto.productId,

              quantity,
            },

            update: {
              quantity: {
                increment: quantity,
              },
            },
          });

          if (receivingLocationId !== undefined) {
            const unallocated = await tx.warehouseLocation.findUniqueOrThrow({
              where: { warehouseId_code: { warehouseId, code: UNALLOCATED_CODE } },
              select: { id: true },
            });
            await transferAvailableLocationStock(
              tx, organizationId, warehouseId, dto.productId,
              unallocated.id, receivingLocationId, quantity, 'receiving',
            );
          }

          const movement = await tx.stockMovement.create({
            data: {
              operationId,
              warehouseId,

              productId: dto.productId,

              createdById: userId,

              type: StockMovementType.RECEIPT,

              delta: quantity,

              note,
            },
          });

          if (dto.lotId !== undefined) {
            await recordLotReceipt(tx, { organizationId, warehouseId, productId: dto.productId,
              lotId: dto.lotId, locationId: receivingLocationId, quantity, userId,
              operationId, stockMovementId: movement.id });
          }
          if (serialNumbers !== undefined) {
            await recordSerialReceipt(tx, { organizationId, warehouseId, productId: dto.productId,
              lotId: dto.lotId, locationId: receivingLocationId, serialNumbers, userId,
              operationId, stockMovementId: movement.id });
          }

          await tx.auditLog.create({
            data: createAuditLogData({
              organizationId,

              actorUserId: userId,

              action: AUDIT_ACTION.INVENTORY_RECEIVED,

              entityType: AUDIT_ENTITY_TYPE.INVENTORY_OPERATION,

              entityId: operationId,

              metadata: {
                warehouseId,
                ...(pack ? { packageSnapshot: { ...pack, enteredQuantity: dto.quantity } } : {}),

                productId: dto.productId,

                quantity: quantity.toString(),

                note: note ?? null,
                ...(serialNumbers !== undefined ? { serialCount: serialNumbers.length } : {}),
                ...(receivingLocationId !== undefined ? { locationId: receivingLocationId } : {}),
                ...(dto.lotId !== undefined ? { lotId: dto.lotId } : {}),
              },
            }),
          });

          return {
            operationId,
            inventory,
            movement,
          };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,

          maxWait: 5_000,

          timeout: 10_000,
        },
      ),
    );
  }

  async issueStock(
    organizationId: string,
    warehouseId: string,
    userId: string,
    dto: IssueStockDto,
  ) {
    if (dto.serialNumbers === undefined && dto.lotId === undefined && dto.locationId !== undefined) {
      throw new BadRequestException('locationId requires lotId or serialNumbers');
    }
    const operationId = randomUUID();

    const note = this.normalizeOptionalNote(dto.note);

    return this.runStockTransaction(() =>
      this.prisma.$transaction(
        async (tx) => {
          const pack = dto.packageCode === undefined ? undefined :
            await activePackage(tx, organizationId, dto.productId, dto.packageCode);
          const quantity = this.parsePositiveQuantity(pack ?
            inboundQuantity(pack, dto.quantity, dto.serialNumbers !== undefined) : dto.quantity);
          const serialNumbers = parseReceiptSerialNumbers(dto.serialNumbers, quantity);
          const warehouse = await tx.warehouse.findFirst({
            where: {
              id: warehouseId,

              organizationId,
              isActive: true,
            },

            select: {
              id: true,
            },
          });

          if (!warehouse) {
            throw new NotFoundException(
              'Warehouse not found in this organization',
            );
          }

          const product = await tx.product.findFirst({
            where: {
              id: dto.productId,

              organizationId,
              isActive: true,
            },

            select: {
              id: true,
            },
          });

          if (!product) {
            throw new NotFoundException(
              'Product not found in this organization',
            );
          }

          const inventoryBefore = await tx.inventory.findUnique({
            where: {
              warehouseId_productId: {
                warehouseId,

                productId: dto.productId,
              },
            },
          });

          if (!inventoryBefore) {
            throw new ConflictException('Insufficient available stock');
          }

          const available = inventoryBefore.quantity.minus(
            inventoryBefore.reservedQuantity,
          );

          if (available.lt(quantity)) {
            throw new ConflictException('Insufficient available stock');
          }

          const selected = serialNumbers === undefined ? [] : await selectSerialStock(tx, {
            organizationId, warehouseId, productId: dto.productId, lotId: dto.lotId, locationId: dto.locationId, serialNumbers,
          });
          let lotLocationId: string | undefined;
          if (dto.lotId === undefined && serialNumbers === undefined) {
            await assertUnallocatedAvailable(tx, warehouseId, dto.productId, quantity);
          } else {
            lotLocationId = await debitWarehouseLot(tx, { organizationId, warehouseId,
              productId: dto.productId, lotId: dto.lotId, locationId: dto.locationId,
              quantity, requireUsable: true, selectedIds: selected.map(row => row.id) });
          }

          const inventory = await tx.inventory.update({
            where: {
              warehouseId_productId: {
                warehouseId,

                productId: dto.productId,
              },
            },

            data: {
              quantity: {
                decrement: quantity,
              },
            },
          });

          const movement = await tx.stockMovement.create({
            data: {
              operationId,
              warehouseId,

              productId: dto.productId,

              createdById: userId,

              type: StockMovementType.ISSUE,

              delta: quantity.negated(),

              note,
            },
          });

          if (serialNumbers !== undefined) await changeSerialStock(tx, selected, {
            organizationId, userId, operationId, action: 'PRODUCT_SERIAL_ISSUED', status: 'ISSUED',
            warehouseId: null, locationId: null, stockMovementId: movement.id, note,
          });

          await tx.auditLog.create({
            data: createAuditLogData({
              organizationId,

              actorUserId: userId,

              action: AUDIT_ACTION.INVENTORY_ISSUED,

              entityType: AUDIT_ENTITY_TYPE.INVENTORY_OPERATION,

              entityId: operationId,

              metadata: {
                ...(pack ? { packageSnapshot: { ...pack, enteredQuantity: dto.quantity } } : {}),
                warehouseId,

                productId: dto.productId,

                quantity: quantity.toString(),

                note: note ?? null,
                ...(dto.lotId !== undefined ? { lotId: dto.lotId, locationId: lotLocationId!, stockMovementId: movement.id } : {}),
                ...(serialNumbers === undefined ? {} : { serialCount: serialNumbers.length, locationId: lotLocationId!, stockMovementId: movement.id }),
              },
            }),
          });

          return {
            operationId,
            inventory,
            movement,
          };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,

          maxWait: 5_000,

          timeout: 10_000,
        },
      ),
    );
  }

  async adjustStock(
    organizationId: string,
    warehouseId: string,
    userId: string,
    dto: AdjustStockDto,
  ) {
    if (dto.serialNumbers === undefined && dto.lotId === undefined && dto.locationId !== undefined) {
      throw new BadRequestException('locationId requires lotId or serialNumbers');
    }
    const operationId = randomUUID();

    const note = dto.note.trim();

    return this.runStockTransaction(() =>
      this.prisma.$transaction(
        async (tx) => {
          const pack = dto.packageCode === undefined ? undefined :
            await activePackage(tx, organizationId, dto.productId, dto.packageCode);
          const sign = dto.delta.startsWith('-') ? '-' : '';
          const delta = this.parseNonZeroDelta(pack ?
            sign + inboundQuantity(pack, dto.delta.slice(sign.length), dto.serialNumbers !== undefined) : dto.delta);
          const serialNumbers = parseReceiptSerialNumbers(dto.serialNumbers, delta.abs());
          const warehouse = await tx.warehouse.findFirst({
            where: {
              id: warehouseId,

              organizationId,
              isActive: true,
            },

            select: {
              id: true,
            },
          });

          if (!warehouse) {
            throw new NotFoundException(
              'Warehouse not found in this organization',
            );
          }

          const product = await tx.product.findFirst({
            where: {
              id: dto.productId,

              organizationId,
              isActive: true,
            },

            select: {
              id: true,
            },
          });

          if (!product) {
            throw new NotFoundException(
              'Product not found in this organization',
            );
          }

          const selected = serialNumbers !== undefined && delta.lt(0) ? await selectSerialStock(tx, {
            organizationId, warehouseId, productId: dto.productId, lotId: dto.lotId, locationId: dto.locationId, serialNumbers,
          }) : [];
          let lotLocationId: string | undefined;
          if (delta.gt(0)) {
            await tx.inventory.upsert({
              where: {
                warehouseId_productId: {
                  warehouseId,

                  productId: dto.productId,
                },
              },

              create: {
                warehouseId,

                productId: dto.productId,

                quantity: delta,
              },

              update: {
                quantity: {
                  increment: delta,
                },
              },
            });
            if (dto.lotId !== undefined || serialNumbers !== undefined) {
              lotLocationId = await creditWarehouseLot(tx, { organizationId, warehouseId,
                productId: dto.productId, lotId: dto.lotId, locationId: dto.locationId, quantity: delta });
            }
          } else {
            const amount = delta.abs();

            const inventoryBefore = await tx.inventory.findUnique({
              where: {
                warehouseId_productId: {
                  warehouseId,

                  productId: dto.productId,
                },
              },
            });

            if (!inventoryBefore) {
              throw new ConflictException(
                'Adjustment would consume reserved stock or make stock negative',
              );
            }

            const available = inventoryBefore.quantity.minus(
              inventoryBefore.reservedQuantity,
            );

            if (available.lt(amount)) {
              throw new ConflictException(
                'Adjustment would consume reserved stock or make stock negative',
              );
            }

            if (dto.lotId === undefined && serialNumbers === undefined) {
              await assertUnallocatedAvailable(tx, warehouseId, dto.productId, amount);
            } else {
              lotLocationId = await debitWarehouseLot(tx, { organizationId, warehouseId,
                productId: dto.productId, lotId: dto.lotId, locationId: dto.locationId,
                quantity: amount, requireUsable: false, selectedIds: selected.map(row => row.id) });
            }

            await tx.inventory.update({
              where: {
                warehouseId_productId: {
                  warehouseId,

                  productId: dto.productId,
                },
              },

              data: {
                quantity: {
                  decrement: amount,
                },
              },
            });
          }

          const inventory = await tx.inventory.findUnique({
            where: {
              warehouseId_productId: {
                warehouseId,

                productId: dto.productId,
              },
            },
          });

          if (!inventory) {
            throw new ConflictException(
              'Inventory changed during the operation',
            );
          }

          const movement = await tx.stockMovement.create({
            data: {
              operationId,
              warehouseId,

              productId: dto.productId,

              createdById: userId,

              type: StockMovementType.ADJUSTMENT,

              delta,
              note,
            },
          });

          if (serialNumbers !== undefined) {
            if (delta.gt(0)) await recordSerialReceipt(tx, {
              organizationId, warehouseId, productId: dto.productId, lotId: dto.lotId, locationId: lotLocationId,
              serialNumbers, userId, operationId, stockMovementId: movement.id, adjustmentNote: note,
            });
            else await changeSerialStock(tx, selected, {
              organizationId, userId, operationId, action: 'PRODUCT_SERIAL_ADJUSTED_OUT', status: 'DISPOSED',
              warehouseId: null, locationId: null, stockMovementId: movement.id, note,
            });
          }

          await tx.auditLog.create({
            data: createAuditLogData({
              organizationId,

              actorUserId: userId,

              action: AUDIT_ACTION.INVENTORY_ADJUSTED,

              entityType: AUDIT_ENTITY_TYPE.INVENTORY_OPERATION,

              entityId: operationId,

              metadata: {
                ...(pack ? { packageSnapshot: { ...pack, enteredQuantity: dto.delta } } : {}),
                warehouseId,

                productId: dto.productId,

                delta: delta.toString(),
                ...(dto.lotId !== undefined ? { lotId: dto.lotId, locationId: lotLocationId!, stockMovementId: movement.id } : {}),
                ...(serialNumbers === undefined ? {} : { serialCount: serialNumbers.length, locationId: lotLocationId!, stockMovementId: movement.id }),
                note,
              },
            }),
          });

          return {
            operationId,
            inventory,
            movement,
          };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,

          maxWait: 5_000,

          timeout: 10_000,
        },
      ),
    );
  }

  async transferStock(
    organizationId: string,
    userId: string,
    dto: TransferStockDto,
  ) {
    if (dto.serialNumbers === undefined && dto.lotId === undefined && (dto.fromLocationId !== undefined || dto.toLocationId !== undefined)) {
      throw new BadRequestException('Location identifiers require lotId');
    }
    if (dto.fromWarehouseId === dto.toWarehouseId) {
      throw new BadRequestException(
        'Source and destination warehouses must be different',
      );
    }

    const operationId = randomUUID();

    const note = this.normalizeOptionalNote(dto.note);

    return this.runStockTransaction(() =>
      this.prisma.$transaction(
        async (tx) => {
          const pack = dto.packageCode === undefined ? undefined :
            await activePackage(tx, organizationId, dto.productId, dto.packageCode);
          const quantity = this.parsePositiveQuantity(pack ?
            inboundQuantity(pack, dto.quantity, dto.serialNumbers !== undefined) : dto.quantity);
          const serialNumbers = parseReceiptSerialNumbers(dto.serialNumbers, quantity);
          const warehouses = await tx.warehouse.findMany({
            where: {
              organizationId,
              isActive: true,

              id: {
                in: [dto.fromWarehouseId, dto.toWarehouseId],
              },
            },

            select: {
              id: true,
            },
          });

          if (warehouses.length !== 2) {
            throw new NotFoundException(
              'One or both warehouses were not found in this organization',
            );
          }

          const product = await tx.product.findFirst({
            where: {
              id: dto.productId,

              organizationId,
              isActive: true,
            },

            select: {
              id: true,
            },
          });

          if (!product) {
            throw new NotFoundException(
              'Product not found in this organization',
            );
          }

          const sourceBefore = await tx.inventory.findUnique({
            where: {
              warehouseId_productId: {
                warehouseId: dto.fromWarehouseId,

                productId: dto.productId,
              },
            },
          });

          if (!sourceBefore) {
            throw new ConflictException(
              'Insufficient available stock in source warehouse',
            );
          }

          const available = sourceBefore.quantity.minus(
            sourceBefore.reservedQuantity,
          );

          if (available.lt(quantity)) {
            throw new ConflictException(
              'Insufficient available stock in source warehouse',
            );
          }

          const selected = serialNumbers === undefined ? [] : await selectSerialStock(tx, {
            organizationId, warehouseId: dto.fromWarehouseId, productId: dto.productId, lotId: dto.lotId,
            locationId: dto.fromLocationId, serialNumbers,
          });
          let fromLotLocationId: string | undefined;
          let toLotLocationId: string | undefined;
          if (dto.lotId === undefined && serialNumbers === undefined) {
            await assertUnallocatedAvailable(tx, dto.fromWarehouseId, dto.productId, quantity);
          } else {
            fromLotLocationId = await debitWarehouseLot(tx, { organizationId, warehouseId: dto.fromWarehouseId,
              productId: dto.productId, lotId: dto.lotId, locationId: dto.fromLocationId, quantity, requireUsable: true, selectedIds: selected.map(row => row.id) });
          }

          const sourceInventory = await tx.inventory.update({
            where: {
              warehouseId_productId: {
                warehouseId: dto.fromWarehouseId,

                productId: dto.productId,
              },
            },

            data: {
              quantity: {
                decrement: quantity,
              },
            },
          });

          const destinationInventory = await tx.inventory.upsert({
            where: {
              warehouseId_productId: {
                warehouseId: dto.toWarehouseId,

                productId: dto.productId,
              },
            },

            create: {
              warehouseId: dto.toWarehouseId,

              productId: dto.productId,

              quantity,
            },

            update: {
              quantity: {
                increment: quantity,
              },
            },
          });

          if (dto.lotId !== undefined || serialNumbers !== undefined) {
            toLotLocationId = await creditWarehouseLot(tx, { organizationId, warehouseId: dto.toWarehouseId,
              productId: dto.productId, lotId: dto.lotId, locationId: dto.toLocationId, quantity });
          }

          await tx.stockMovement.createMany({
            data: [
              {
                operationId,

                warehouseId: dto.fromWarehouseId,

                productId: dto.productId,

                createdById: userId,

                type: StockMovementType.TRANSFER_OUT,

                delta: quantity.negated(),

                note,
              },

              {
                operationId,

                warehouseId: dto.toWarehouseId,

                productId: dto.productId,

                createdById: userId,

                type: StockMovementType.TRANSFER_IN,

                delta: quantity,

                note,
              },
            ],
          });

          if (serialNumbers !== undefined) {
            const movements = await tx.stockMovement.findMany({ where: { operationId, productId: dto.productId },
              select: { id: true, type: true } });
            const out = movements.find(row => row.type === StockMovementType.TRANSFER_OUT);
            const incoming = movements.find(row => row.type === StockMovementType.TRANSFER_IN);
            if (!out || !incoming || !toLotLocationId) throw new ConflictException('Serial transfer movements missing');
            await changeSerialStock(tx, selected, {
              organizationId, userId, operationId, action: 'PRODUCT_SERIAL_TRANSFERRED', status: 'AVAILABLE',
              warehouseId: dto.toWarehouseId, locationId: toLotLocationId, stockMovementId: out.id,
              destinationStockMovementId: incoming.id, note,
            });
          }

          await tx.auditLog.create({
            data: createAuditLogData({
              organizationId,

              actorUserId: userId,

              action: AUDIT_ACTION.INVENTORY_TRANSFERRED,

              entityType: AUDIT_ENTITY_TYPE.INVENTORY_OPERATION,

              entityId: operationId,

              metadata: {
                ...(pack ? { packageSnapshot: { ...pack, enteredQuantity: dto.quantity } } : {}),
                fromWarehouseId: dto.fromWarehouseId,

                toWarehouseId: dto.toWarehouseId,

                productId: dto.productId,

                quantity: quantity.toString(),

                note: note ?? null,
                ...(dto.lotId !== undefined ? { lotId: dto.lotId, fromLocationId: fromLotLocationId!, toLocationId: toLotLocationId! } : {}),
                ...(serialNumbers === undefined ? {} : { serialCount: serialNumbers.length, fromLocationId: fromLotLocationId!, toLocationId: toLotLocationId! }),
              },
            }),
          });

          return {
            operationId,

            from: sourceInventory,

            to: destinationInventory,
          };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,

          maxWait: 5_000,

          timeout: 10_000,
        },
      ),
    );
  }

  private parsePositiveQuantity(rawValue: string): Prisma.Decimal {
    const quantity = new Prisma.Decimal(rawValue);

    if (quantity.lte(0)) {
      throw new BadRequestException('quantity must be greater than zero');
    }

    return quantity;
  }

  private parseNonZeroDelta(rawValue: string): Prisma.Decimal {
    const delta = new Prisma.Decimal(rawValue);

    if (delta.isZero()) {
      throw new BadRequestException('delta must not be zero');
    }

    return delta;
  }

  private normalizeOptionalNote(note: string | undefined): string | undefined {
    const normalized = note?.trim();

    return normalized ? normalized : undefined;
  }

  private async runStockTransaction<T>(
    operation: () => Promise<T>,
  ): Promise<T> {
    for (let attempt = 1; attempt <= MAX_TRANSACTION_RETRIES; attempt += 1) {
      try {
        return await operation();
      } catch (error) {
        const retryable =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === 'P2034' || error.code === 'P2002');

        if (!retryable) {
          throw error;
        }

        if (attempt === MAX_TRANSACTION_RETRIES) {
          throw new ConflictException(
            'Inventory was modified concurrently. Please retry the operation.',
          );
        }

        await new Promise((resolve) => {
          setTimeout(resolve, attempt * 25);
        });
      }
    }

    throw new ConflictException('Inventory operation could not be completed');
  }
}
