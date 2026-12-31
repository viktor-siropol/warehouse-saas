import { randomUUID } from 'node:crypto';
import { ContactStorage, type ContactContext } from '../security/contact-storage.js';
import {
  BadRequestException,
  ForbiddenException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { contactMode, supplierContact } from '../privacy/contact-policy.js';
import { Prisma } from '../generated/prisma/client.js';

import { PrismaService } from '../prisma/prisma.service.js';

import { CreateSupplierDto } from './dto/create-supplier.dto.js';

import { UpdateSupplierDto } from './dto/update-supplier.dto.js';

const recordFields = {
  id: true, organizationId: true, code: true, name: true, isActive: true,
  contactName: true, email: true, phone: true, address: true,
  createdAt: true, updatedAt: true,
} as const;

function rejectContactMasks(dto: CreateSupplierDto | UpdateSupplierDto) {
  for (const field of [dto.contactName, dto.email, dto.phone, dto.address]) {
    if (typeof field === 'string' && /^\*{3}(?:[0-9]{2})?$/.test(field.trim())) {
      throw new BadRequestException('Masked contact values cannot be saved');
    }
  }
}

@Injectable()
export class SuppliersService {
  constructor(private readonly prisma: PrismaService, private readonly storage: ContactStorage) {}

  async findAll(organizationId: string, context: Parameters<typeof contactMode>[0]) {
    if (contactMode(context, organizationId, 'suppliers:contact:read') === 'deny') {
      throw new ForbiddenException('Contact access denied');
    }
    const rows = await this.prisma.supplier.findMany({
      where: { organizationId },
      select: {
        ...recordFields,
        _count: { select: { purchaseOrders: true } },
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    const decoded: typeof rows = [];
    for (const item of rows) {
      decoded.push(await this.storage.read(context, { model: 'Supplier', organizationId, id: item.id }, item));
    }
    return decoded.map(row => {
      const contact = supplierContact(context, row);
      if (!contact) throw new ForbiddenException('Contact access denied');
      return {
        id: row.id, code: row.code, name: row.name, isActive: row.isActive,
        createdAt: row.createdAt, updatedAt: row.updatedAt,
        _count: { purchaseOrders: row._count.purchaseOrders },
        ...contact,
      };
    });
  }

  async create(organizationId: string, dto: CreateSupplierDto, storageContext: ContactContext) {
    rejectContactMasks(dto);
    try {
      const id = randomUUID();
      const created = await this.prisma.supplier.create({
        select: recordFields,
        data: await this.storage.write(storageContext, { model: 'Supplier', organizationId, id: id }, {
          id, organizationId,

          code: dto.code.trim().toUpperCase(),

          name: dto.name.trim(),

          contactName: this.normalizeOptionalText(dto.contactName),

          email: this.normalizeEmail(dto.email),

          phone: this.normalizeOptionalText(dto.phone),

          address: this.normalizeOptionalText(dto.address),
        }),
      });
      return await this.storage.read(storageContext, { model: 'Supplier', organizationId, id: id }, created);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Supplier with this code already exists');
      }

      throw error;
    }
  }

  async update(
    organizationId: string,
    supplierId: string,
    dto: UpdateSupplierDto,
    storageContext: ContactContext,
  ) {
    rejectContactMasks(dto);
    const supplier = await this.prisma.supplier.findFirst({
      where: {
        id: supplierId,

        organizationId,
      },

      select: {
        id: true,
      },
    });

    if (!supplier) {
      throw new NotFoundException('Supplier not found in this organization');
    }

    const updated = await this.prisma.supplier.update({
      select: recordFields,
      where: {
        organizationId,
        id: supplierId,
      },

      data: await this.storage.write(storageContext, { model: 'Supplier', organizationId, id: supplierId }, {
        ...(dto.name !== undefined
          ? {
              name: dto.name.trim(),
            }
          : {}),

        ...(dto.contactName !== undefined
          ? {
              contactName: this.normalizeOptionalText(dto.contactName),
            }
          : {}),

        ...(dto.email !== undefined
          ? {
              email: this.normalizeEmail(dto.email),
            }
          : {}),

        ...(dto.phone !== undefined
          ? {
              phone: this.normalizeOptionalText(dto.phone),
            }
          : {}),

        ...(dto.address !== undefined
          ? {
              address: this.normalizeOptionalText(dto.address),
            }
          : {}),

        ...(dto.isActive !== undefined
          ? {
              isActive: dto.isActive,
            }
          : {}),
      }),
    });
    return this.storage.read(storageContext, { model: 'Supplier', organizationId, id: supplierId }, updated);
  }

  private normalizeOptionalText(
    value: string | null | undefined,
  ): string | null | undefined {
    if (value === undefined) {
      return undefined;
    }

    if (value === null) {
      return null;
    }

    const normalized = value.trim();

    return normalized ? normalized : null;
  }

  private normalizeEmail(
    value: string | null | undefined,
  ): string | null | undefined {
    if (value === undefined) {
      return undefined;
    }

    if (value === null) {
      return null;
    }

    const normalized = value.trim().toLowerCase();

    return normalized ? normalized : null;
  }
}
