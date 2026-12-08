import { Controller, Get, Injectable, UseGuards } from '@nestjs/common';
import { CurrentContext, RequirePermission } from '../../platform/context/context.decorators';
import { PermissionRegistry } from '../../platform/context/permission.registry';
import type { RequestContext } from '../../platform/context/request-context';
import { NotFoundError } from '../../platform/http/errors';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { ServiceOnGuard } from '../service-on.guard';
import { SERVICE_PERMISSIONS as P } from '../service.permissions';
import { personView } from './settings.service';

/**
 * The installer signed in with their own account (7 Dec 2026): the person whose installer code is the user's code.
 * Someone who books jobs (the office) is never limited, even with a code of their own. An installer sees and records
 * only their own jobs and claims; anyone else as before.
 */
@Injectable()
export class OwnPerson {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionRegistry,
  ) {}

  /** The installer's own person, or null for the office (and anyone without an installer code). */
  async of(ctx: RequestContext): Promise<{ id: string; name: string } | null> {
    if (this.permissions.has(ctx.user.roles, P.JOB_BOOK)) return null;
    return this.prisma.svcPerson.findFirst({ where: { tenantId: ctx.tenantId, installerCode: ctx.user.code }, select: { id: true, name: true } });
  }

  /** Refuses another person's record as not found (SDD 10.3.1: out of scope answers 404). */
  async check(ctx: RequestContext, personId: string | null, what: string): Promise<void> {
    const own = await this.of(ctx);
    if (own && personId !== own.id) throw new NotFoundError(what);
  }
}

/** GET /api/v1/service/me: the signed-in installer's own person, so the phone opens their jobs without picking a name. */
@Controller('service/me')
@UseGuards(ServiceOnGuard)
export class ServiceMeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly own: OwnPerson,
  ) {}

  @Get()
  @RequirePermission(P.VIEW)
  async me(@CurrentContext() ctx: RequestContext) {
    const p = await this.prisma.svcPerson.findFirst({ where: { tenantId: ctx.tenantId, installerCode: ctx.user.code } });
    return { person: p ? personView(p) : null, ownOnly: Boolean(await this.own.of(ctx)) };
  }
}
