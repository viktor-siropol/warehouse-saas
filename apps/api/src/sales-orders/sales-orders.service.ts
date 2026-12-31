import { ContactStorage, type ContactContext } from '../security/contact-storage.js';
import { contactMode } from '../privacy/contact-policy.js';
import { activePackage, basePrice, frozenPackage, inboundQuantity as convertQuantity } from '../units/inbound.js';
import { assertUnallocatedAvailable } from '../inventory/location-stock.js';
import { reserveSerials, moveSerials, shipSerials, releaseSerials, guardSerialAllocation } from './location-allocations.js';
import { lockStock, reservePhysical, reserveNamed, releasePhysical, consumeShipping, allocatedQuantity, moveAllocation } from './location-allocations.js';
import { MoveSalesAllocationDto } from './dto/location-allocation.dto.js';
import {
  BadRequestException,
  ForbiddenException,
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

import {
  Prisma,
  SalesOrderStatus,
  StockMovementType,
} from '../generated/prisma/client.js';

import {
  OUTBOX_AGGREGATE_TYPE,
  OUTBOX_EVENT_TYPE,
  createOutboxEventData,
} from '../outbox/outbox-event.js';

import { PrismaService } from '../prisma/prisma.service.js';

import { AddSalesOrderItemDto } from './dto/add-sales-order-item.dto.js';

import { CreateSalesOrderDto } from './dto/create-sales-order.dto.js';

import { FulfillSalesOrderDto } from './dto/fulfill-sales-order.dto.js';

import { ReserveSalesOrderDto } from './dto/reserve-sales-order.dto.js';

const MAX_TRANSACTION_RETRIES = 3;

@Injectable()
export class SalesOrdersService {
  constructor(private readonly prisma: PrismaService, private readonly storage: ContactStorage) {}

  async findAll(organizationId: string, context: Parameters<typeof contactMode>[0]) {
    const mode = contactMode(context, organizationId, 'customers:contact:read');
    if (mode === 'deny') throw new ForbiddenException('Order access denied');
    const full = mode === 'full';
    const rows = await this.prisma.salesOrder.findMany({
      where: {
        organizationId,
      },

      select: {
        id: true,
        number: true,
        status: true,
        currency: true,
        note: full,
        customerNameSnapshot: full,
        confirmedAt: true,
        fulfilledAt: true,
        cancelledAt: true,
        createdAt: true,
        updatedAt: true,

        customer: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },

        warehouse: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },

        _count: {
          select: {
            items: true,

            fulfillments: true,
          },
        },
      },

      orderBy: [
        {
          createdAt: 'desc',
        },

        {
          id: 'desc',
        },
      ],

      take: 100,
    });
    return full ? rows : rows.map(row => ({
      id: row.id, number: row.number, status: row.status, currency: row.currency,
      note: null, customerNameSnapshot: '***',
      confirmedAt: row.confirmedAt, fulfilledAt: row.fulfilledAt,
      createdAt: row.createdAt, updatedAt: row.updatedAt, cancelledAt: row.cancelledAt,
      customer: { id: row.customer.id, code: row.customer.code, name: row.customer.name },
      warehouse: { id: row.warehouse.id, code: row.warehouse.code, name: row.warehouse.name },
      _count: { items: row._count.items, fulfillments: row._count.fulfillments },
    }));
  }

  async findOne(
    organizationId: string,

    salesOrderId: string,
    context: Parameters<typeof contactMode>[0],
  ) {
    const mode = contactMode(context, organizationId, 'customers:contact:read');
    if (mode === 'deny') throw new ForbiddenException('Order access denied');
    const full = mode === 'full';
    const salesOrder = await this.prisma.salesOrder.findFirst({
      where: {
        id: salesOrderId,

        organizationId,
      },

      select: {
        id: true,
        number: true,
        status: true,
        currency: true,
        note: full,
        customerNameSnapshot: full,
        shippingAddressSnapshot: full,
        confirmedAt: true,
        fulfilledAt: true,
        cancelledAt: true,
        createdAt: true,
        updatedAt: true,
        warehouseId: true,

        customer: {
          select: {
            id: true,
            code: true,
            name: true,
            isActive: true,
          },
        },

        warehouse: {
          select: {
            id: true,
            code: true,
            name: true,
            isActive: true,
          },
        },

        items: {
          select: {
            id: true,
            productId: true,
            orderedQuantity: true,
            reservedQuantity: true,
            fulfilledQuantity: true,
            unitPrice: true, packageSnapshot: true,

            product: {
              select: {
                id: true,
                sku: true,
                name: true,
              },
            },
          },

          orderBy: {
            createdAt: 'asc',
          },
        },

        fulfillments: {
          select: {
            id: true,
            note: full,
            createdAt: true,

            fulfilledBy: full ? {
              select: {
                id: true,
                email: true,
                firstName: true,
                lastName: true,
              },
            } : false,
          },

          orderBy: {
            createdAt: 'desc',
          },
        },
      },
    });

    if (!salesOrder) {
      throw new NotFoundException('Sales order not found in this organization');
    }

    const productIds = salesOrder.items.map((item) => item.productId);

    const inventories =
      productIds.length > 0
        ? await this.prisma.inventory.findMany({
            where: {
              warehouseId: salesOrder.warehouseId,

              productId: {
                in: productIds,
              },
            },

            select: {
              productId: true,
              quantity: true,
              reservedQuantity: true,
            },
          })
        : [];

    const inventoryByProduct = new Map(
      inventories.map((inventory) => [inventory.productId, inventory]),
    );

    return {
      ...salesOrder,
      ...(full ? await this.storage.read(context,
        { model: 'SalesOrder', organizationId, id: salesOrderId },
        { shippingAddressSnapshot: salesOrder.shippingAddressSnapshot }) : {}),
      ...(!full ? {
        note: null, customerNameSnapshot: '***', shippingAddressSnapshot: null,
        fulfillments: salesOrder.fulfillments.map(entry => ({
          id: entry.id, createdAt: entry.createdAt, note: null, fulfilledBy: null,
        })),
      } : {}),

      items: salesOrder.items.map((item) => {
        const inventory = inventoryByProduct.get(item.productId);

        const warehouseOnHandQuantity =
          inventory?.quantity ?? new Prisma.Decimal(0);

        const warehouseReservedQuantity =
          inventory?.reservedQuantity ?? new Prisma.Decimal(0);

        return {
          ...item,

          remainingToReserve: item.orderedQuantity
            .minus(item.fulfilledQuantity)
            .minus(item.reservedQuantity),

          remainingToFulfill: item.orderedQuantity.minus(
            item.fulfilledQuantity,
          ),

          warehouseOnHandQuantity,

          warehouseReservedQuantity,

          warehouseAvailableQuantity: warehouseOnHandQuantity.minus(
            warehouseReservedQuantity,
          ),
        };
      }),
    };
  }

  async create(
    organizationId: string,

    userId: string,

    dto: CreateSalesOrderDto,
    storageContext: ContactContext,
  ) {
    const [customer, warehouse] = await Promise.all([
      this.prisma.customer.findFirst({
        where: {
          id: dto.customerId,

          organizationId,
          isActive: true,
        },

        select: {
          id: true,
          name: true,
          shippingAddress: true,
        },
      }),

      this.prisma.warehouse.findFirst({
        where: {
          id: dto.warehouseId,

          organizationId,
          isActive: true,
        },

        select: {
          id: true,
        },
      }),
    ]);

    if (!customer) {
      throw new NotFoundException(
        'Active customer not found in this organization',
      );
    }

    if (!warehouse) {
      throw new NotFoundException(
        'Active warehouse not found in this organization',
      );
    }

    const currency = dto.currency.trim().toUpperCase();

    const note = this.normalizeOptionalText(dto.note);

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const number = this.generateSalesOrderNumber();
      const snapshotId = randomUUID();
      const snapshot = await this.storage.snapshot(storageContext, organizationId, customer, snapshotId);

      try {
        return await this.prisma.salesOrder.create({
          data: {
            organizationId,

            customerId: dto.customerId,

            warehouseId: dto.warehouseId,

            createdById: userId,

            number,
            currency,
            note,

            customerNameSnapshot: customer.name,

            id: snapshotId,
            shippingAddressSnapshot: snapshot.shippingAddressSnapshot,
          },

          select: {
            id: true,
            number: true,
            status: true,
            currency: true,
            createdAt: true,
          },
        });
      } catch (error) {
        const numberCollision =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002';

        if (numberCollision && attempt < 3) {
          continue;
        }

        throw error;
      }
    }

    throw new ConflictException('Could not generate sales order number');
  }

  async addItem(
    organizationId: string,

    salesOrderId: string,

    dto: AddSalesOrderItemDto,
  ) {
    try {
      return await this.runSerializableTransaction(() => this.prisma.$transaction(async tx => {
        const salesOrder = await tx.salesOrder.findFirst({
          where: {
            id: salesOrderId,

            organizationId,
          },

          select: {
            id: true,
            status: true,
          },
        });

        if (!salesOrder) {
          throw new NotFoundException('Sales order not found in this organization');
        }

        if (salesOrder.status !== SalesOrderStatus.DRAFT) {
          throw new ConflictException(
            'Items can only be changed while the sales order is in DRAFT status',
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
            'Active product not found in this organization',
          );
        }

        const pack = dto.packageCode === undefined ? undefined :
          await activePackage(tx, organizationId, dto.productId, dto.packageCode);
        const orderedQuantity = this.parsePositiveQuantity(pack ?
          convertQuantity(pack, dto.orderedQuantity, false) : dto.orderedQuantity);

        const unitPrice = this.parseNonNegativeMoney(pack ? basePrice(pack, dto.unitPrice) : dto.unitPrice);

        return tx.salesOrderItem.create({
            data: {
              salesOrderId,

              productId: dto.productId,

              orderedQuantity,
              unitPrice,
              ...(pack ? { packageSnapshot: { ...pack, orderedQuantity: dto.orderedQuantity, unitPrice: dto.unitPrice } } : {}),
            },

            select: {
              id: true,
              orderedQuantity: true,
              reservedQuantity: true,
              fulfilledQuantity: true,
              unitPrice: true, packageSnapshot: true,

              product: {
                select: {
                  id: true,
                  sku: true,
                  name: true,
                },
              },
            },
          });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'This product is already present on the sales order',
        );
      }

      throw error;
    }
  }

  async removeItem(
    organizationId: string,

    salesOrderId: string,

    itemId: string,
  ): Promise<void> {
    const salesOrder = await this.prisma.salesOrder.findFirst({
      where: {
        id: salesOrderId,

        organizationId,
      },

      select: {
        id: true,
        status: true,
      },
    });

    if (!salesOrder) {
      throw new NotFoundException('Sales order not found in this organization');
    }

    if (salesOrder.status !== SalesOrderStatus.DRAFT) {
      throw new ConflictException(
        'Items can only be removed while the sales order is in DRAFT status',
      );
    }

    const result = await this.prisma.salesOrderItem.deleteMany({
      where: {
        id: itemId,

        salesOrderId,
      },
    });

    if (result.count !== 1) {
      throw new NotFoundException('Sales order item not found');
    }
  }

  async confirm(
    organizationId: string,

    salesOrderId: string,

    userId: string,
  ) {
    return this.runSerializableTransaction(() =>
      this.prisma.$transaction(
        async (tx) => {
          const salesOrder = await tx.salesOrder.findFirst({
            where: {
              id: salesOrderId,

              organizationId,
            },

            select: {
              id: true,
              number: true,
              status: true,

              customer: {
                select: {
                  isActive: true,
                },
              },

              warehouse: {
                select: {
                  isActive: true,
                },
              },

              _count: {
                select: {
                  items: true,
                },
              },
            },
          });

          if (!salesOrder) {
            throw new NotFoundException(
              'Sales order not found in this organization',
            );
          }

          if (salesOrder.status !== SalesOrderStatus.DRAFT) {
            throw new ConflictException(
              'Only DRAFT sales orders can be confirmed',
            );
          }

          if (salesOrder._count.items === 0) {
            throw new BadRequestException(
              'Sales order must contain at least one item',
            );
          }

          if (!salesOrder.customer.isActive) {
            throw new ConflictException('Customer is inactive');
          }

          if (!salesOrder.warehouse.isActive) {
            throw new ConflictException('Warehouse is inactive');
          }

          const updatedSalesOrder = await tx.salesOrder.update({
            where: {
              id: salesOrderId,
            },

            data: {
              status: SalesOrderStatus.CONFIRMED,

              confirmedAt: new Date(),
            },
          });

          await tx.auditLog.create({
            data: createAuditLogData({
              organizationId,

              actorUserId: userId,

              action: AUDIT_ACTION.SALES_ORDER_CONFIRMED,

              entityType: AUDIT_ENTITY_TYPE.SALES_ORDER,

              entityId: salesOrderId,
            }),
          });

          await tx.outboxEvent.create({
            data: createOutboxEventData({
              organizationId,

              eventType: OUTBOX_EVENT_TYPE.SALES_ORDER_CONFIRMED,

              aggregateType: OUTBOX_AGGREGATE_TYPE.SALES_ORDER,

              aggregateId: salesOrderId,

              payload: {
                number: salesOrder.number,

                status: SalesOrderStatus.CONFIRMED,
              },
            }),
          });

          return updatedSalesOrder;
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,

          maxWait: 5_000,

          timeout: 10_000,
        },
      ),
    );
  }

  async reserve(
    organizationId: string,

    salesOrderId: string,

    userId: string,

    dto: ReserveSalesOrderDto,
  ) {
    const uniqueItemIds = new Set(
      dto.items.map((item) => item.salesOrderItemId),
    );

    if (uniqueItemIds.size !== dto.items.length) {
      throw new BadRequestException(
        'Each sales order item may appear only once in a reservation request',
      );
    }

    const requestedItems = dto.items.map((item) => ({
      packageCode: item.packageCode, enteredQuantity: item.quantity,
      salesOrderItemId: item.salesOrderItemId,

      quantity: this.parsePositiveQuantity(item.quantity),
      locationId: item.locationId,
      lotId: item.lotId,
      serialNumbers: item.serialNumbers,
      fefo: item.fefo,
    }));

    return this.runSerializableTransaction(() =>
      this.prisma.$transaction(
        async (tx) => {
          const salesOrder = await tx.salesOrder.findFirst({
            where: {
              id: salesOrderId,

              organizationId,
            },

            select: {
              id: true,
              number: true,
              warehouseId: true,
              status: true,

              warehouse: {
                select: {
                  isActive: true,
                },
              },

              items: {
                select: {
                  id: true,
                  productId: true,
                  orderedQuantity: true, packageSnapshot: true,
                  reservedQuantity: true,
                  fulfilledQuantity: true,
                },
              },
            },
          });

          if (!salesOrder) {
            throw new NotFoundException(
              'Sales order not found in this organization',
            );
          }

          const reservableStatuses: SalesOrderStatus[] = [
            SalesOrderStatus.CONFIRMED,
            SalesOrderStatus.PARTIALLY_RESERVED,
            SalesOrderStatus.RESERVED,
            SalesOrderStatus.PARTIALLY_FULFILLED,
          ];

          if (!reservableStatuses.includes(salesOrder.status)) {
            throw new ConflictException(
              'Sales order is not open for reservation',
            );
          }

          if (!salesOrder.warehouse.isActive) {
            throw new ConflictException('Sales order warehouse is inactive');
          }

          const itemsById = new Map(
            salesOrder.items.map((item) => [item.id, item]),
          );
          const parsedItems = requestedItems.map(line => {
            if (line.packageCode === undefined) return line;
            const row = itemsById.get(line.salesOrderItemId);
            if (!row) throw new BadRequestException('Unknown sales order item');
            const pack = frozenPackage(row.packageSnapshot, line.packageCode);
            return { ...line, quantity: this.parsePositiveQuantity(
              convertQuantity(pack, line.enteredQuantity, line.serialNumbers !== undefined)) };
          });

          for (const line of parsedItems) {
            const item = itemsById.get(line.salesOrderItemId);

            if (!item) {
              throw new BadRequestException(
                'Reservation contains an item that does not belong to this sales order',
              );
            }

            const remainingToReserve = item.orderedQuantity
              .minus(item.fulfilledQuantity)
              .minus(item.reservedQuantity);

            if (line.quantity.gt(remainingToReserve)) {
              throw new ConflictException(
                'Reservation quantity exceeds the remaining unreserved order quantity',
              );
            }
          }

          const productIds = parsedItems.map((line) => {
            const item = itemsById.get(line.salesOrderItemId);

            if (!item) {
              throw new BadRequestException('Sales order item not found');
            }

            return item.productId;
          });

          const inventories = await tx.inventory.findMany({
            where: {
              warehouseId: salesOrder.warehouseId,

              productId: {
                in: productIds,
              },
            },
          });

          const inventoryByProduct = new Map(
            inventories.map((inventory) => [inventory.productId, inventory]),
          );
          const namedReservations = new Map<string, Awaited<ReturnType<typeof reserveNamed>>>();

          for (const line of parsedItems) {
            const item = itemsById.get(line.salesOrderItemId);

            if (!item) {
              throw new BadRequestException('Sales order item not found');
            }

            const inventory = inventoryByProduct.get(item.productId);

            if (!inventory) {
              throw new ConflictException('Insufficient available stock');
            }

            const available = inventory.quantity.minus(
              inventory.reservedQuantity,
            );

            if (available.lt(line.quantity)) {
              throw new ConflictException('Insufficient available stock');
            }

            await lockStock(tx, salesOrder.warehouseId, item.productId);
            if (line.fefo && line.lotId !== undefined) throw new BadRequestException('Choose FEFO or a specific lot, not both');
            if (line.serialNumbers !== undefined) {
              if (line.fefo) throw new BadRequestException('Choose serialNumbers or FEFO');
              await reserveSerials(tx, { organizationId, userId, orderId: salesOrder.id },
                salesOrder.warehouseId, item, line.locationId, line.lotId, line.serialNumbers, line.quantity);
            } else if (line.fefo || line.lotId !== undefined) {
              const lots = await reserveNamed(tx, organizationId, salesOrder.warehouseId, item, line.quantity, line.locationId, line.lotId);
              namedReservations.set(item.id, lots);
            } else if (line.locationId !== undefined) {
              await reservePhysical(tx, salesOrder.warehouseId, item, line.locationId, line.quantity);
            } else {
              await assertUnallocatedAvailable(tx, salesOrder.warehouseId, item.productId, line.quantity);
            }

            await tx.inventory.update({
              where: {
                warehouseId_productId: {
                  warehouseId: salesOrder.warehouseId,

                  productId: item.productId,
                },
              },

              data: {
                reservedQuantity: {
                  increment: line.quantity,
                },
              },
            });

            await tx.salesOrderItem.update({
              where: {
                id: item.id,
              },

              data: {
                reservedQuantity: {
                  increment: line.quantity,
                },
              },
            });
          }

          const updatedItems = await tx.salesOrderItem.findMany({
            where: {
              salesOrderId: salesOrder.id,
            },

            select: {
              orderedQuantity: true,

              reservedQuantity: true,

              fulfilledQuantity: true,
            },
          });

          const nextStatus = this.determineReservationStatus(updatedItems);

          await tx.salesOrder.update({
            where: {
              id: salesOrder.id,
            },

            data: {
              status: nextStatus,
            },
          });

          await tx.auditLog.create({
            data: createAuditLogData({
              organizationId,

              actorUserId: userId,

              action: AUDIT_ACTION.SALES_ORDER_RESERVED,

              entityType: AUDIT_ENTITY_TYPE.SALES_ORDER,

              entityId: salesOrder.id,

              metadata: {
                status: nextStatus,

                items: parsedItems.map((item) => ({
                  salesOrderItemId: item.salesOrderItemId,

                  quantity: item.quantity.toString(),
                  ...(item.packageCode ? { packageCode: item.packageCode, enteredQuantity: item.enteredQuantity } : {}),
                  ...(item.locationId === undefined ? {} : { locationId: item.locationId }),
                  ...(item.fefo ? { fefo: true } : {}),
                  ...(namedReservations.has(item.salesOrderItemId) ? { lots: namedReservations.get(item.salesOrderItemId)! } : {}),
                })),
              },
            }),
          });

          await tx.outboxEvent.create({
            data: createOutboxEventData({
              organizationId,

              eventType: OUTBOX_EVENT_TYPE.SALES_ORDER_RESERVED,

              aggregateType: OUTBOX_AGGREGATE_TYPE.SALES_ORDER,

              aggregateId: salesOrder.id,

              payload: {
                number: salesOrder.number,

                status: nextStatus,
              },
            }),
          });

          return {
            salesOrderId: salesOrder.id,

            status: nextStatus,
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

  async fulfill(
    organizationId: string,

    salesOrderId: string,

    userId: string,

    dto: FulfillSalesOrderDto,
    shipping = false,
  ) {
    const uniqueItemIds = new Set(
      dto.items.map((item) => item.salesOrderItemId),
    );

    if (uniqueItemIds.size !== dto.items.length) {
      throw new BadRequestException(
        'Each sales order item may appear only once in a fulfillment request',
      );
    }

    const requestedItems = dto.items.map((item) => ({
      packageCode: item.packageCode, enteredQuantity: item.quantity,
      salesOrderItemId: item.salesOrderItemId,

      quantity: this.parsePositiveQuantity(item.quantity),
      lotId: item.lotId,
      serialNumbers: item.serialNumbers,
    }));

    if (!shipping && requestedItems.some(line => line.serialNumbers !== undefined)) throw new BadRequestException('Serials require physical shipping');
    if (!shipping && requestedItems.some(line => line.lotId !== undefined)) throw new BadRequestException('lotId requires physical shipment');
    const note = this.normalizeOptionalText(dto.note);

    return this.runSerializableTransaction(() =>
      this.prisma.$transaction(
        async (tx) => {
          const salesOrder = await tx.salesOrder.findFirst({
            where: {
              id: salesOrderId,

              organizationId,
            },

            select: {
              id: true,
              number: true,
              warehouseId: true,
              status: true,

              warehouse: {
                select: {
                  isActive: true,
                },
              },

              items: {
                select: {
                  id: true,
                  productId: true,
                  orderedQuantity: true, packageSnapshot: true,
                  reservedQuantity: true,
                  fulfilledQuantity: true,
                },
              },
            },
          });

          if (!salesOrder) {
            throw new NotFoundException(
              'Sales order not found in this organization',
            );
          }

          const fulfillmentStatuses: SalesOrderStatus[] = [
            SalesOrderStatus.PARTIALLY_RESERVED,
            SalesOrderStatus.RESERVED,
            SalesOrderStatus.PARTIALLY_FULFILLED,
          ];

          if (!fulfillmentStatuses.includes(salesOrder.status)) {
            throw new ConflictException(
              'Sales order has no stock available for fulfillment',
            );
          }

          if (!salesOrder.warehouse.isActive) {
            throw new ConflictException('Sales order warehouse is inactive');
          }

          const itemsById = new Map(
            salesOrder.items.map((item) => [item.id, item]),
          );
          const parsedItems = requestedItems.map(line => {
            if (line.packageCode === undefined) return line;
            const row = itemsById.get(line.salesOrderItemId);
            if (!row) throw new BadRequestException('Unknown sales order item');
            const pack = frozenPackage(row.packageSnapshot, line.packageCode);
            return { ...line, quantity: this.parsePositiveQuantity(
              convertQuantity(pack, line.enteredQuantity, line.serialNumbers !== undefined)) };
          });

          for (const line of parsedItems) {
            const item = itemsById.get(line.salesOrderItemId);

            if (!item) {
              throw new BadRequestException(
                'Fulfillment contains an item that does not belong to this sales order',
              );
            }

            if (line.quantity.gt(item.reservedQuantity)) {
              throw new ConflictException(
                'Fulfillment quantity exceeds the currently reserved quantity',
              );
            }
          }

          const fulfillment = await tx.salesFulfillment.create({
            data: {
              salesOrderId: salesOrder.id,

              warehouseId: salesOrder.warehouseId,

              fulfilledById: userId,

              note,
            },

            select: {
              id: true,
              createdAt: true,
            },
          });

          for (const line of parsedItems) {
            const item = itemsById.get(line.salesOrderItemId);

            if (!item) {
              throw new BadRequestException('Sales order item not found');
            }

            const inventory = await tx.inventory.findUnique({
              where: {
                warehouseId_productId: {
                  warehouseId: salesOrder.warehouseId,

                  productId: item.productId,
                },
              },
            });

            if (!inventory) {
              throw new ConflictException('Inventory reservation is missing');
            }

            if (
              inventory.reservedQuantity.lt(line.quantity) ||
              inventory.quantity.lt(line.quantity)
            ) {
              throw new ConflictException(
                'Inventory reservation state is inconsistent',
              );
            }

            await lockStock(tx, salesOrder.warehouseId, item.productId);
            let shippedLots: Awaited<ReturnType<typeof consumeShipping>> = [];
            if (shipping) {
              if (line.serialNumbers !== undefined) {
                shippedLots = await shipSerials(tx, { organizationId, userId, orderId: salesOrder.id, fulfillmentId: fulfillment.id },
                  salesOrder.warehouseId, item, line.quantity, line.lotId, line.serialNumbers);
              } else {
                await guardSerialAllocation(tx, item, undefined, true);
                shippedLots = await consumeShipping(tx, salesOrder.warehouseId, item, line.quantity, line.lotId);
              }
            } else {
              const physical = await allocatedQuantity(tx, item.id);
              if (item.reservedQuantity.minus(physical).lt(line.quantity)) {
                throw new ConflictException('Physical reservations must be shipped through the location workflow');
              }
            }

            await tx.inventory.update({
              where: {
                warehouseId_productId: {
                  warehouseId: salesOrder.warehouseId,

                  productId: item.productId,
                },
              },

              data: {
                quantity: {
                  decrement: line.quantity,
                },

                reservedQuantity: {
                  decrement: line.quantity,
                },
              },
            });

            await tx.salesOrderItem.update({
              where: {
                id: item.id,
              },

              data: {
                reservedQuantity: {
                  decrement: line.quantity,
                },

                fulfilledQuantity: {
                  increment: line.quantity,
                },
              },
            });

            await tx.salesFulfillmentItem.create({
              data: {
                fulfillmentId: fulfillment.id,

                salesOrderItemId: item.id,

                quantity: line.quantity,
              },
            });

            const movement = await tx.stockMovement.create({
              data: {
                operationId: fulfillment.id,

                salesFulfillmentId: fulfillment.id,

                warehouseId: salesOrder.warehouseId,

                productId: item.productId,

                createdById: userId,

                type: StockMovementType.ISSUE,

                delta: line.quantity.negated(),

                note: note
                  ? `SO ${salesOrder.number}: ${note}`
                  : `SO ${salesOrder.number}`,
              },
            });
            for (const lot of shippedLots) {
              await tx.auditLog.create({ data: createAuditLogData({
                organizationId, actorUserId: userId, action: AUDIT_ACTION.PRODUCT_LOT_SHIPPED,
                entityType: AUDIT_ENTITY_TYPE.PRODUCT_LOT, entityId: lot.lotId,
                metadata: { productId: item.productId, warehouseId: salesOrder.warehouseId,
                  salesOrderId: salesOrder.id, salesOrderItemId: item.id, fulfillmentId: fulfillment.id,
                  stockMovementId: movement.id, locationId: lot.locationId, quantity: lot.quantity },
              }) });
            }
          }

          const updatedItems = await tx.salesOrderItem.findMany({
            where: {
              salesOrderId: salesOrder.id,
            },

            select: {
              orderedQuantity: true,

              fulfilledQuantity: true,
            },
          });

          const fullyFulfilled = updatedItems.every((item) =>
            item.fulfilledQuantity.eq(item.orderedQuantity),
          );

          const nextStatus = fullyFulfilled
            ? SalesOrderStatus.FULFILLED
            : SalesOrderStatus.PARTIALLY_FULFILLED;

          await tx.salesOrder.update({
            where: {
              id: salesOrder.id,
            },

            data: {
              status: nextStatus,

              fulfilledAt: fullyFulfilled ? new Date() : null,
            },
          });

          await tx.auditLog.create({
            data: createAuditLogData({
              organizationId,

              actorUserId: userId,

              action: AUDIT_ACTION.SALES_ORDER_FULFILLED,

              entityType: AUDIT_ENTITY_TYPE.SALES_ORDER,

              entityId: salesOrder.id,

              metadata: {
                fulfillmentId: fulfillment.id,

                status: nextStatus,

                note: note ?? null,

                items: parsedItems.map((item) => ({
                  salesOrderItemId: item.salesOrderItemId,

                  quantity: item.quantity.toString(),
                  ...(item.packageCode ? { packageCode: item.packageCode, enteredQuantity: item.enteredQuantity } : {}),
                })),
              },
            }),
          });

          await tx.outboxEvent.create({
            data: createOutboxEventData({
              organizationId,

              eventType: OUTBOX_EVENT_TYPE.SALES_ORDER_FULFILLED,

              aggregateType: OUTBOX_AGGREGATE_TYPE.SALES_ORDER,

              aggregateId: salesOrder.id,

              payload: {
                number: salesOrder.number,

                status: nextStatus,

                fulfillmentId: fulfillment.id,
              },
            }),
          });

          return {
            fulfillmentId: fulfillment.id,

            salesOrderId: salesOrder.id,

            salesOrderNumber: salesOrder.number,

            status: nextStatus,

            createdAt: fulfillment.createdAt,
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

  async cancel(
    organizationId: string,

    salesOrderId: string,

    userId: string,
  ) {
    return this.runSerializableTransaction(() =>
      this.prisma.$transaction(
        async (tx) => {
          const salesOrder = await tx.salesOrder.findFirst({
            where: {
              id: salesOrderId,

              organizationId,
            },

            select: {
              id: true,
              number: true,
              warehouseId: true,
              status: true,

              items: {
                select: {
                  id: true,
                  productId: true,
                  reservedQuantity: true,
                },
              },
            },
          });

          if (!salesOrder) {
            throw new NotFoundException(
              'Sales order not found in this organization',
            );
          }

          const cancellableStatuses: SalesOrderStatus[] = [
            SalesOrderStatus.DRAFT,
            SalesOrderStatus.CONFIRMED,
            SalesOrderStatus.PARTIALLY_RESERVED,
            SalesOrderStatus.RESERVED,
          ];

          if (!cancellableStatuses.includes(salesOrder.status)) {
            throw new ConflictException(
              'Sales order can no longer be cancelled',
            );
          }

          const releasedLots: Array<{ salesOrderItemId: string; lotId: string; locationId: string; quantity: string }> = [];
          for (const item of salesOrder.items) {
            if (item.reservedQuantity.isZero()) {
              continue;
            }

            const inventory = await tx.inventory.findUnique({
              where: {
                warehouseId_productId: {
                  warehouseId: salesOrder.warehouseId,

                  productId: item.productId,
                },
              },
            });

            if (!inventory) {
              throw new ConflictException('Reserved inventory is missing');
            }

            if (inventory.reservedQuantity.lt(item.reservedQuantity)) {
              throw new ConflictException(
                'Inventory reservation state is inconsistent',
              );
            }

            await lockStock(tx, salesOrder.warehouseId, item.productId);
            await releaseSerials(tx, { organizationId, userId, orderId: salesOrder.id }, item);
            const released = await releasePhysical(tx, salesOrder.warehouseId, item);
            releasedLots.push(...released.map(lot => ({ ...lot, salesOrderItemId: item.id })));

            await tx.inventory.update({
              where: {
                warehouseId_productId: {
                  warehouseId: salesOrder.warehouseId,

                  productId: item.productId,
                },
              },

              data: {
                reservedQuantity: {
                  decrement: item.reservedQuantity,
                },
              },
            });

            await tx.salesOrderItem.update({
              where: {
                id: item.id,
              },

              data: {
                reservedQuantity: new Prisma.Decimal(0),
              },
            });
          }

          const updatedSalesOrder = await tx.salesOrder.update({
            where: {
              id: salesOrder.id,
            },

            data: {
              status: SalesOrderStatus.CANCELLED,

              cancelledAt: new Date(),
            },
          });

          await tx.auditLog.create({
            data: createAuditLogData({
              organizationId,

              actorUserId: userId,

              action: AUDIT_ACTION.SALES_ORDER_CANCELLED,

              entityType: AUDIT_ENTITY_TYPE.SALES_ORDER,

              entityId: salesOrder.id,
              ...(releasedLots.length ? { metadata: { releasedLots } } : {}),
            }),
          });

          await tx.outboxEvent.create({
            data: createOutboxEventData({
              organizationId,

              eventType: OUTBOX_EVENT_TYPE.SALES_ORDER_CANCELLED,

              aggregateType: OUTBOX_AGGREGATE_TYPE.SALES_ORDER,

              aggregateId: salesOrder.id,

              payload: {
                number: salesOrder.number,

                status: SalesOrderStatus.CANCELLED,
              },
            }),
          });

          return updatedSalesOrder;
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,

          maxWait: 5_000,

          timeout: 10_000,
        },
      ),
    );
  }

  async listAllocations(organizationId: string, salesOrderId: string) {
    const order = await this.prisma.salesOrder.findFirst({
      where: { id: salesOrderId, organizationId },
      select: { id: true },
    });
    if (!order) throw new NotFoundException('Sales order not found in this organization');
    const rows = await this.prisma.salesLocationAllocation.findMany({
      where: { salesOrderItem: { salesOrderId: order.id } },
      include: { inventory: { include: { location: true } }, lotAllocations: { orderBy: { lotId: 'asc' } } },
      orderBy: [{ salesOrderItemId: 'asc' }, { locationId: 'asc' }],
    });
    return rows.map(row => ({
      salesOrderItemId: row.salesOrderItemId,
      warehouseId: row.warehouseId,
      productId: row.productId,
      locationId: row.locationId,
      locationCode: row.inventory.location.code,
      locationKind: row.inventory.location.kind,
      quantity: row.quantity.toString(),
      ...(row.lotAllocations.length ? { lots: row.lotAllocations.map(lot => ({ lotId: lot.lotId, quantity: lot.quantity.toString() })) } : {}),
    }));
  }

  async moveReservedStock(
    organizationId: string, salesOrderId: string, userId: string,
    dto: MoveSalesAllocationDto, stage: 'pick' | 'pack' | 'stage',
  ) {

    return this.runSerializableTransaction(() => this.prisma.$transaction(async tx => {
      const order = await tx.salesOrder.findFirst({
        where: { id: salesOrderId, organizationId },
        select: { id: true, warehouseId: true, status: true,
          warehouse: { select: { isActive: true } },
          items: { select: { id: true, productId: true, reservedQuantity: true, packageSnapshot: true } } },
      });
      if (!order) throw new NotFoundException('Sales order not found in this organization');
      if (!order.warehouse.isActive || ![
        SalesOrderStatus.PARTIALLY_RESERVED, SalesOrderStatus.RESERVED, SalesOrderStatus.PARTIALLY_FULFILLED,
      ].some(status => status === order.status)) {
        throw new ConflictException('Sales order is not open for location operations');
      }
      const item = order.items.find(row => row.id === dto.salesOrderItemId);
      if (!item) throw new BadRequestException('Item does not belong to this sales order');
      const quantity = this.parsePositiveQuantity(dto.packageCode === undefined ? dto.quantity :
        convertQuantity(frozenPackage(item.packageSnapshot, dto.packageCode), dto.quantity, dto.serialNumbers !== undefined));
      await lockStock(tx, order.warehouseId, item.productId);
      const ctx = { organizationId, userId, orderId: order.id };
      if (dto.serialNumbers === undefined) await guardSerialAllocation(tx, item, dto.fromLocationId);
      const result = dto.serialNumbers !== undefined
        ? await moveSerials(tx, ctx, order.warehouseId, item, dto.fromLocationId, dto.toLocationId, quantity, stage, dto.lotId, dto.serialNumbers)
        : await moveAllocation(tx, order.warehouseId, item, dto.fromLocationId, dto.toLocationId, quantity, stage, dto.lotId);
      await tx.auditLog.create({ data: createAuditLogData({
        organizationId, actorUserId: userId,
        action: stage === 'pick' ? AUDIT_ACTION.SALES_ORDER_PICKED : stage === 'pack' ? AUDIT_ACTION.SALES_ORDER_PACKED : AUDIT_ACTION.SALES_ORDER_STAGED,
        entityType: AUDIT_ENTITY_TYPE.SALES_ORDER, entityId: order.id,
        metadata: { salesOrderItemId: item.id, fromLocationId: dto.fromLocationId,
          ...(dto.packageCode ? { packageCode: dto.packageCode, enteredQuantity: dto.quantity } : {}),
          toLocationId: dto.toLocationId, quantity: quantity.toString(), ...(result.lots ? { lots: result.lots } : {}) },
      }) });
      return result;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 10_000 }));
  }

  private determineReservationStatus(
    items: Array<{
      orderedQuantity: Prisma.Decimal;

      reservedQuantity: Prisma.Decimal;

      fulfilledQuantity: Prisma.Decimal;
    }>,
  ): SalesOrderStatus {
    const hasFulfilled = items.some((item) => item.fulfilledQuantity.gt(0));

    if (hasFulfilled) {
      return SalesOrderStatus.PARTIALLY_FULFILLED;
    }

    const allReserved = items.every((item) =>
      item.reservedQuantity.eq(item.orderedQuantity),
    );

    if (allReserved) {
      return SalesOrderStatus.RESERVED;
    }

    return SalesOrderStatus.PARTIALLY_RESERVED;
  }

  private parsePositiveQuantity(rawValue: string): Prisma.Decimal {
    const value = new Prisma.Decimal(rawValue);

    if (value.lte(0)) {
      throw new BadRequestException('quantity must be greater than zero');
    }

    return value;
  }

  private parseNonNegativeMoney(rawValue: string): Prisma.Decimal {
    const value = new Prisma.Decimal(rawValue);

    if (value.lt(0)) {
      throw new BadRequestException('unitPrice must not be negative');
    }

    return value;
  }

  private normalizeOptionalText(value: string | undefined): string | undefined {
    const normalized = value?.trim();

    return normalized ? normalized : undefined;
  }

  private generateSalesOrderNumber(): string {
    const year = new Date().getUTCFullYear();

    const suffix = randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();

    return `SO-${year}-${suffix}`;
  }

  private async runSerializableTransaction<T>(
    operation: () => Promise<T>,
  ): Promise<T> {
    for (let attempt = 1; attempt <= MAX_TRANSACTION_RETRIES; attempt += 1) {
      try {
        return await operation();
      } catch (error) {
        const retryable =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2034';

        if (!retryable) {
          throw error;
        }

        if (attempt === MAX_TRANSACTION_RETRIES) {
          throw new ConflictException(
            'Sales order was modified concurrently. Please retry.',
          );
        }

        await new Promise((resolve) => {
          setTimeout(resolve, attempt * 25);
        });
      }
    }

    throw new ConflictException('Sales order operation could not be completed');
  }
}
