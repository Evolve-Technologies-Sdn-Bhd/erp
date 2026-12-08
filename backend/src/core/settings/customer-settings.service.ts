import { Body, Controller, Get, Injectable, Put } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Matches, Min } from 'class-validator';
import { ActivityService } from '../../platform/activity/activity.service';
import { CurrentContext, RequirePermission } from '../../platform/context/context.decorators';
import { PermissionRegistry } from '../../platform/context/permission.registry';
import type { RequestContext } from '../../platform/context/request-context';
import { StaleVersionError, ValidationFailedError } from '../../platform/http/errors';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { asSystem } from '../../platform/scope/data-scope';
import { CORE_PERMISSIONS as P } from '../core.permissions';
import { CUSTOMER_SETTINGS_KEY, customerSettingsChanges, customerSettingsErrors, readCustomerSettings, type CustomerSettings } from './customer-settings.rules';

const blankToNull = ({ value }: { value: unknown }) => (value === '' || value === undefined ? null : value);

export class SaveCustomerSettingsDto {
  @IsBoolean()
  namesInCapitals!: boolean;

  @IsBoolean()
  malaysianPhones!: boolean;

  @IsBoolean()
  simpleCredit!: boolean;

  @IsBoolean()
  areaNotBranch!: boolean;

  /** 7 Dec 2026: sent by the page since then; left out, it stays off. */
  @IsOptional()
  @IsBoolean()
  postcodeRequired?: boolean;

  @IsOptional()
  @Transform(blankToNull)
  @Type(() => Number)
  @IsInt({ message: 'Pick the credit term.' })
  @Min(0)
  newCreditTermDays?: number | null;

  @IsOptional()
  @Transform(({ value }) => (value === '' || value === undefined || value === null ? null : String(value).trim()))
  @Matches(/^\d{1,16}(\.\d{1,2})?$/, { message: 'Type the credit limit as an amount like 10000, or leave it empty for no limit.' })
  newCreditLimit?: string | null;

  /** 0 before anything was saved. */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  version!: number;
}

/** C18 · Customer Settings: one row per company. Core's customers read it on every save. */
@Injectable()
export class CustomerSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly permissions: PermissionRegistry,
  ) {}

  private row(tenantId: string) {
    return asSystem(() => this.prisma.sysSetting.findUnique({ where: { tenantId_key: { tenantId, key: CUSTOMER_SETTINGS_KEY } } }));
  }

  async get(tenantId: string): Promise<CustomerSettings> {
    return readCustomerSettings((await this.row(tenantId))?.value);
  }

  /** The settings, the credit terms to pick from, and whether this person may change them. */
  async view(ctx: RequestContext) {
    const [row, terms] = await Promise.all([
      this.row(ctx.tenantId),
      this.prisma.mdmCreditTerm.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: { days: 'asc' }, select: { name: true, days: true } }),
    ]);
    return {
      ...readCustomerSettings(row?.value),
      version: row?.version ?? 0,
      creditTerms: terms,
      allowedActions: this.permissions.has(ctx.user.roles, P.REFERENCE_EDIT) ? ['edit'] : [],
    };
  }

  async save(ctx: RequestContext, dto: SaveCustomerSettingsDto) {
    const tenantId = ctx.tenantId;
    const row = await this.row(tenantId);
    if ((row?.version ?? 0) !== dto.version) throw new StaleVersionError();
    const before = readCustomerSettings(row?.value);
    const after = readCustomerSettings({ ...dto, newCreditTermDays: dto.newCreditTermDays ?? null, newCreditLimit: dto.newCreditLimit ?? null });
    const terms = await this.prisma.mdmCreditTerm.findMany({ where: { tenantId, isActive: true }, select: { days: true } });
    const errors = customerSettingsErrors(after, terms.map((t) => t.days));
    if (errors.length) throw new ValidationFailedError(errors);
    const changes = customerSettingsChanges(before, after);
    if (!changes.length) return this.view(ctx);
    await this.prisma.$transaction(async (tx) => {
      const saved = row
        ? await tx.sysSetting.updateMany({ where: { id: row.id, version: dto.version }, data: { value: after as never, version: { increment: 1 }, updatedBy: ctx.user.code } })
        : await tx.sysSetting.create({ data: { tenantId, key: CUSTOMER_SETTINGS_KEY, value: after as never, updatedBy: ctx.user.code } }).then(() => ({ count: 1 }));
      if (saved.count !== 1) throw new StaleVersionError();
      await this.activity.log(tx, ctx, { entityType: 'CORE_SETTING', entityId: tenantId, docNo: 'customer_settings', action: 'updated', message: `Customer settings: ${changes.join('; ')}`.slice(0, 500) });
    });
    return this.view(ctx);
  }
}

/** C18 · /api/v1/core/settings/customers. Anyone in Core reads it (the customer form follows it); Core setup changes it. */
@Controller('core/settings/customers')
export class CoreCustomerSettingsController {
  constructor(private readonly settings: CustomerSettingsService) {}

  @Get()
  @RequirePermission(P.VIEW)
  view(@CurrentContext() ctx: RequestContext) {
    return this.settings.view(ctx);
  }

  @Put()
  @RequirePermission(P.REFERENCE_EDIT)
  save(@CurrentContext() ctx: RequestContext, @Body() dto: SaveCustomerSettingsDto) {
    return this.settings.save(ctx, dto);
  }
}
