import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import { CurrentContext, RequirePermission } from '../../platform/context/context.decorators';
import { PermissionRegistry } from '../../platform/context/permission.registry';
import type { RequestContext } from '../../platform/context/request-context';
import { BusinessRuleError, NotFoundError, StaleVersionError, ValidationFailedError } from '../../platform/http/errors';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { SALES_TYPE_COLORS, salesTypeCode } from '../orders/field-order.rules';
import { SALES_PERMISSIONS as P } from '../sales.permissions';

export class SalesTypeDto {
  @IsString()
  @IsNotEmpty({ message: 'Give the sales type a name.' })
  @MaxLength(60)
  name!: string;

  /** Left out on a new type: made from the name. Never changes once saved. */
  @IsOptional()
  @Matches(/^[A-Za-z0-9-]{1,20}$/, { message: 'Use letters, digits and dashes for the code, up to 20.' })
  code?: string;

  @IsIn(SALES_TYPE_COLORS, { message: 'Pick a colour from the list.' })
  color!: string;

  /** An order of this type picks the fair it was sold at (7 Dec 2026). Left out: as it was (off on a new type). */
  @IsOptional()
  @IsBoolean()
  asksFair?: boolean;
}

export class UpdateSalesTypeDto extends SalesTypeDto {
  @IsBoolean()
  isActive!: boolean;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  version!: number;
}

export class SalesTypeVersionDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version!: number;
}

/**
 * Sales Types (1 Dec 2026, a client): the company's own tags for its orders, each with a colour. Once any is active,
 * an order needs one to be released. A type in use is made inactive, never deleted; its code never changes. Every change
 * goes to the Operation Policies change history.
 */
@Injectable()
export class SalesTypesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionRegistry,
  ) {}

  async list(ctx: RequestContext) {
    const [rows, used, history] = await Promise.all([
      this.prisma.salSalesType.findMany({ where: { tenantId: ctx.tenantId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      this.prisma.salSalesOrder.groupBy({ by: ['salesTypeCode'], where: { tenantId: ctx.tenantId, revision: 0, salesTypeCode: { not: null } }, _count: { _all: true } }),
      this.prisma.salSettingChange.findMany({ where: { tenantId: ctx.tenantId, area: 'SALES_TYPES' }, orderBy: { createdAt: 'desc' }, take: 20 }),
    ]);
    const orders = (code: string) => used.find((u) => u.salesTypeCode === code)?._count._all ?? 0;
    return {
      items: rows.map((t) => ({ id: t.id, code: t.code, name: t.name, color: t.color, asksFair: t.asksFair, isActive: t.isActive, version: t.version, orders: orders(t.code) })),
      colors: SALES_TYPE_COLORS,
      canEdit: this.permissions.has(ctx.user.roles, P.SETTINGS_MANAGE),
      history: history.map((h) => ({ at: h.createdAt.toISOString(), by: h.userName, message: h.message })),
    };
  }

  async create(ctx: RequestContext, dto: SalesTypeDto) {
    const code = salesTypeCode(dto.name, dto.code);
    if (!code) throw ValidationFailedError.field('code', 'Give the sales type a code.');
    const taken = await this.prisma.salSalesType.findFirst({ where: { tenantId: ctx.tenantId, code } });
    if (taken) throw ValidationFailedError.field('code', `${code} is already a sales type. Pick another code.`);
    const count = await this.prisma.salSalesType.count({ where: { tenantId: ctx.tenantId } });
    await this.prisma.$transaction(async (tx) => {
      await tx.salSalesType.create({ data: { tenantId: ctx.tenantId, code, name: dto.name.trim(), color: dto.color, asksFair: dto.asksFair === true, sortOrder: count + 1, createdBy: ctx.user.code, updatedBy: ctx.user.code } });
      await this.log(tx, ctx, [`Sales type ${dto.name.trim()} (${code}) added${dto.asksFair ? ', asks for the fair' : ''}`]);
    });
    return this.list(ctx);
  }

  async update(ctx: RequestContext, id: string, dto: UpdateSalesTypeDto) {
    const t = await this.load(ctx, id);
    if (t.version !== dto.version) throw new StaleVersionError();
    const changes: string[] = [];
    if (t.name !== dto.name.trim()) changes.push(`Sales type ${t.code}: name ${t.name} → ${dto.name.trim()}`);
    if (t.color !== dto.color) changes.push(`Sales type ${t.code}: colour ${t.color} → ${dto.color}`);
    if (t.isActive !== dto.isActive) changes.push(`Sales type ${t.code}: ${dto.isActive ? 'made active' : 'made inactive'}`);
    const asksFair = dto.asksFair ?? t.asksFair;
    if (t.asksFair !== asksFair) changes.push(`Sales type ${t.code}: ${asksFair ? 'asks for the fair' : 'no longer asks for the fair'}`);
    if (!changes.length) return this.list(ctx);
    await this.prisma.$transaction(async (tx) => {
      const saved = await tx.salSalesType.updateMany({
        where: { id, tenantId: ctx.tenantId, version: dto.version },
        data: { name: dto.name.trim(), color: dto.color, isActive: dto.isActive, asksFair, version: { increment: 1 }, updatedBy: ctx.user.code },
      });
      if (saved.count === 0) throw new StaleVersionError();
      await this.log(tx, ctx, changes);
    });
    return this.list(ctx);
  }

  /** Only while no order uses it; otherwise it is made inactive. */
  async remove(ctx: RequestContext, id: string, version: number) {
    const t = await this.load(ctx, id);
    if (t.version !== version) throw new StaleVersionError();
    const used = await this.prisma.salSalesOrder.count({ where: { tenantId: ctx.tenantId, salesTypeCode: t.code } });
    if (used) throw new BusinessRuleError('IN_USE', `${t.name} is on ${used} order${used === 1 ? '' : 's'}, so it cannot be deleted. Make it inactive instead.`);
    await this.prisma.$transaction(async (tx) => {
      await tx.salSalesType.deleteMany({ where: { id, tenantId: ctx.tenantId, version } });
      await this.log(tx, ctx, [`Sales type ${t.name} (${t.code}) deleted (no order used it)`]);
    });
    return this.list(ctx);
  }

  private async load(ctx: RequestContext, id: string) {
    const t = await this.prisma.salSalesType.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!t) throw new NotFoundError('Sales type');
    return t;
  }

  private log(tx: Parameters<Parameters<PrismaService['$transaction']>[0]>[0], ctx: RequestContext, messages: string[]) {
    const now = Date.now();
    return tx.salSettingChange.createMany({
      data: messages.map((message, i) => ({ tenantId: ctx.tenantId, area: 'SALES_TYPES', message, userCode: ctx.user.code, userName: ctx.user.name, createdAt: new Date(now + i) })),
    });
  }
}

/** Sales Types — /api/v1/sales/settings/sales-types. Anyone in Sales reads; sales.settings.manage changes. */
@Controller('sales/settings/sales-types')
export class SalesTypesController {
  constructor(private readonly types: SalesTypesService) {}

  @Get()
  @RequirePermission(P.VIEW)
  list(@CurrentContext() ctx: RequestContext) {
    return this.types.list(ctx);
  }

  @Post()
  @RequirePermission(P.SETTINGS_MANAGE)
  create(@CurrentContext() ctx: RequestContext, @Body() dto: SalesTypeDto) {
    return this.types.create(ctx, dto);
  }

  @Patch(':id')
  @RequirePermission(P.SETTINGS_MANAGE)
  update(@CurrentContext() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSalesTypeDto) {
    return this.types.update(ctx, id, dto);
  }

  @Delete(':id')
  @RequirePermission(P.SETTINGS_MANAGE)
  remove(@CurrentContext() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: SalesTypeVersionDto) {
    return this.types.remove(ctx, id, q.version);
  }
}
