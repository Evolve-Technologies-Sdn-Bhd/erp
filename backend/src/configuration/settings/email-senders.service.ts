import { Body, Controller, Get, Inject, Injectable, Post, Put } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsEmail, IsInt, IsObject, IsOptional, IsString, MaxLength, Min, ValidateNested } from 'class-validator';
import { MASTER_DATA_PORT, type MasterDataPort } from '../../master-data/master-data.port';
import { ActivityService } from '../../platform/activity/activity.service';
import { ClockService } from '../../platform/clock/clock.service';
import { CurrentContext, RequirePermission } from '../../platform/context/context.decorators';
import { PermissionRegistry } from '../../platform/context/permission.registry';
import type { RequestContext } from '../../platform/context/request-context';
import { StaleVersionError, ValidationFailedError } from '../../platform/http/errors';
import { MailKindsRegistry } from '../../platform/mail/mail-kinds.registry';
import { EMAIL_SENDERS_KEY, readSenders, resolveSender, senderChanges, senderErrors, type EmailSenders } from '../../platform/mail/mail-sender.rules';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { CONFIG_ENTITY } from '../configuration.constants';
import { CONFIG_PERMISSIONS as P } from '../configuration.permissions';

class SenderPairDto {
  @IsOptional() @IsString() @MaxLength(150) from?: string | null;
  @IsOptional() @IsString() @MaxLength(150) replyTo?: string | null;
}

export class SaveEmailSendersDto {
  @ValidateNested()
  @Type(() => SenderPairDto)
  company!: SenderPairDto;

  /** By branch code; both empty: the branch follows the company. */
  @IsObject()
  branches!: Record<string, SenderPairDto>;

  /** By kind of email (SALES_INVOICE, PURCHASE_PO_TO_SUPPLIER …); both empty: it follows the branch and company. */
  @IsObject()
  kinds!: Record<string, SenderPairDto>;

  /** 0 before anything was saved. */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  version!: number;
}

export class TestEmailDto {
  @IsEmail({}, { message: 'Type the address to send the test to.' })
  @MaxLength(150)
  to!: string;

  /** Which kind and branch to test, to see the address that kind would use; left out: the company's. */
  @IsOptional() @IsString() @MaxLength(60) kind?: string;
  @IsOptional() @IsString() @MaxLength(10) branchCode?: string;
}

/**
 * A16 · Email Sending (3 Dec 2026, the client's decision): every email to customers and suppliers comes from the company's
 * addresses, never a user's. A default for the company, optionally one per branch and one per kind of email (the kind
 * wins, then the branch). Sending for real waits for the mail service the client picks; until then emails go to the
 * email log with these addresses, and "Send test email" logs one too.
 */
@Injectable()
export class EmailSendersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly permissions: PermissionRegistry,
    private readonly kinds: MailKindsRegistry,
    private readonly clock: ClockService,
    @Inject(MASTER_DATA_PORT) private readonly masterData: MasterDataPort,
  ) {}

  private row(tenantId: string) {
    return this.prisma.sysSetting.findUnique({ where: { tenantId_key: { tenantId, key: EMAIL_SENDERS_KEY } } });
  }

  async view(ctx: RequestContext) {
    const [row, branches, kinds] = await Promise.all([this.row(ctx.tenantId), this.masterData.listBranches(ctx.tenantId), this.kinds.list(ctx.tenantId)]);
    const s = readSenders(row?.value);
    const none = { from: null, replyTo: null };
    return {
      company: s.company,
      branches: branches.filter((b) => b.isActive || s.branches[b.code]).map((b) => ({ code: b.code, name: b.name, ...(s.branches[b.code] ?? none) })),
      kinds: kinds.map((k) => ({ ...k, ...(s.kinds[k.key] ?? none) })),
      version: row?.version ?? 0,
      allowedActions: this.permissions.has(ctx.user.roles, P.SETTINGS_MANAGE) ? ['edit'] : [],
    };
  }

  async save(ctx: RequestContext, dto: SaveEmailSendersDto) {
    const tenantId = ctx.tenantId;
    const row = await this.row(tenantId);
    if ((row?.version ?? 0) !== dto.version) throw new StaleVersionError();
    const before = readSenders(row?.value);
    const after: EmailSenders = readSenders({ company: dto.company, branches: dto.branches, kinds: dto.kinds });
    const errors = senderErrors(after);
    if (errors.length) throw new ValidationFailedError(errors);
    const changes = senderChanges(before, after);
    if (!changes.length) return this.view(ctx);
    await this.prisma.$transaction(async (tx) => {
      const saved = row
        ? await tx.sysSetting.updateMany({ where: { id: row.id, version: dto.version }, data: { value: after as never, version: { increment: 1 }, updatedBy: ctx.user.code } })
        : await tx.sysSetting.create({ data: { tenantId, key: EMAIL_SENDERS_KEY, value: after as never, updatedBy: ctx.user.code } }).then(() => ({ count: 1 }));
      if (saved.count !== 1) throw new StaleVersionError();
      await this.activity.log(tx, ctx, { entityType: CONFIG_ENTITY.SETTING, entityId: tenantId, docNo: 'email_senders', action: 'updated', message: `Email sending: ${changes.join('; ')}`.slice(0, 500) });
    });
    return this.view(ctx);
  }

  /** Logs a test email with the address the kind and branch would use; nothing is sent yet. */
  async test(ctx: RequestContext, dto: TestEmailDto) {
    const sender = resolveSender(readSenders((await this.row(ctx.tenantId))?.value), dto.kind ?? 'TEST', dto.branchCode ?? null);
    if (!sender.from) throw ValidationFailedError.field('company.from', 'Give the company address first, then send a test.');
    await this.prisma.sysEmailLog.create({
      data: {
        tenantId: ctx.tenantId, entityType: CONFIG_ENTITY.SETTING, entityId: ctx.tenantId, docNo: 'email_senders', templateKey: 'TEST',
        toAddress: dto.to.trim().toLowerCase(), fromAddress: sender.from, replyTo: sender.replyTo,
        subject: 'Test email from the ERP', body: `This is a test from ${sender.from}${dto.kind ? ` for ${dto.kind}` : ''}. Replies go to ${sender.replyTo}.`,
        sentByCode: ctx.user.code, createdAt: this.clock.now(),
      },
    });
    return { to: dto.to.trim().toLowerCase(), ...sender, sent: false, note: 'Logged in the email log. Emails are sent for real once the mail service is connected.' };
  }
}

/** A16 · Email Sending — /api/v1/config/settings/email-senders. Anyone in Configuration reads; settings managers change it. */
@Controller('config/settings/email-senders')
export class ConfigEmailSendersController {
  constructor(private readonly senders: EmailSendersService) {}

  @Get()
  @RequirePermission(P.VIEW)
  view(@CurrentContext() ctx: RequestContext) {
    return this.senders.view(ctx);
  }

  @Put()
  @RequirePermission(P.SETTINGS_MANAGE)
  save(@CurrentContext() ctx: RequestContext, @Body() dto: SaveEmailSendersDto) {
    return this.senders.save(ctx, dto);
  }

  @Post('test')
  @RequirePermission(P.SETTINGS_MANAGE)
  test(@CurrentContext() ctx: RequestContext, @Body() dto: TestEmailDto) {
    return this.senders.test(ctx, dto);
  }
}
