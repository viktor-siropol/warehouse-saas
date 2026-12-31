import { randomUUID } from 'node:crypto';
import { ContactStorage, type ContactContext } from '../security/contact-storage.js';
import {
  BadRequestException,
  ForbiddenException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { contactMode, customerContact } from '../privacy/contact-policy.js';
import { Prisma } from '../generated/prisma/client.js';

import { PrismaService } from '../prisma/prisma.service.js';

import { CreateCustomerDto } from './dto/create-customer.dto.js';

import { UpdateCustomerDto } from './dto/update-customer.dto.js';

const recordFields = {
  id: true, organizationId: true, code: true, name: true, isActive: true,
  contactName: true, email: true, phone: true, shippingAddress: true,
  createdAt: true, updatedAt: true,
} as const;

function rejectContactMasks(dto: CreateCustomerDto | UpdateCustomerDto) {
  for (const field of [dto.contactName, dto.email, dto.phone, dto.shippingAddress]) {
    if (typeof field === 'string' && /^\*{3}(?:[0-9]{2})?$/.test(field.trim())) {
      throw new BadRequestException('Masked contact values cannot be saved');
    }
  }
}

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService, private readonly storage: ContactStorage) {}

  async findAll(organizationId: string, context: Parameters<typeof contactMode>[0]) {
    if (contactMode(context, organizationId, 'customers:contact:read') === 'deny') {
      throw new ForbiddenException('Contact access denied');
    }
    const rows = await this.prisma.customer.findMany({
      where: { organizationId },
      select: {
        ...recordFields,
        _count: { select: { salesOrders: true } },
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    const decoded: typeof rows = [];
    for (const item of rows) {
      decoded.push(await this.storage.read(context, { model: 'Customer', organizationId, id: item.id }, item));
    }
    return decoded.map(row => {
      const contact = customerContact(context, row);
      if (!contact) throw new ForbiddenException('Contact access denied');
      return {
        id: row.id, code: row.code, name: row.name, isActive: row.isActive,
        createdAt: row.createdAt, updatedAt: row.updatedAt,
        _count: { salesOrders: row._count.salesOrders },
        ...contact,
      };
    });
  }

  async create(organizationId: string, dto: CreateCustomerDto, storageContext: ContactContext) {
    rejectContactMasks(dto);
    try {
      const id = randomUUID();
      const created = await this.prisma.customer.create({
        select: recordFields,
        data: await this.storage.write(storageContext, { model: 'Customer', organizationId, id: id }, {
          id, organizationId,

          code: dto.code.trim().toUpperCase(),

          name: dto.name.trim(),

          contactName: this.normalizeOptionalText(dto.contactName),

          email: this.normalizeEmail(dto.email),

          phone: this.normalizeOptionalText(dto.phone),

          shippingAddress: this.normalizeOptionalText(dto.shippingAddress),
        }),
      });
      return await this.storage.read(storageContext, { model: 'Customer', organizationId, id: id }, created);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Customer with this code already exists');
      }

      throw error;
    }
  }

  async update(
    organizationId: string,
    customerId: string,
    dto: UpdateCustomerDto,
    storageContext: ContactContext,
  ) {
    rejectContactMasks(dto);
    const customer = await this.prisma.customer.findFirst({
      where: {
        id: customerId,

        organizationId,
      },

      select: {
        id: true,
      },
    });

    if (!customer) {
      throw new NotFoundException('Customer not found in this organization');
    }

    const updated = await this.prisma.customer.update({
      select: recordFields,
      where: {
        organizationId,
        id: customerId,
      },

      data: await this.storage.write(storageContext, { model: 'Customer', organizationId, id: customerId }, {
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

        ...(dto.shippingAddress !== undefined
          ? {
              shippingAddress: this.normalizeOptionalText(dto.shippingAddress),
            }
          : {}),

        ...(dto.isActive !== undefined
          ? {
              isActive: dto.isActive,
            }
          : {}),
      }),
    });
    return this.storage.read(storageContext, { model: 'Customer', organizationId, id: customerId }, updated);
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
