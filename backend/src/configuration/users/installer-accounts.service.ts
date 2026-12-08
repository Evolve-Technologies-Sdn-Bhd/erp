import { HttpException, Injectable } from '@nestjs/common';
import type { RequestContext } from '../../platform/context/request-context';
import { BusinessRuleError, ValidationFailedError, type FieldError } from '../../platform/http/errors';
import type { InstallerAccountInput, StaffAccountsHandler } from '../../platform/onboarding/staff-accounts.registry';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { CreateRoleDto } from '../roles/dto/role.dto';
import { RolesService } from '../roles/roles.service';
import type { CreateUserDto, UpdateUserDto } from './dto/user.dto';
import { branchesOf, roleRows, UsersQuery } from './users.query';
import { USER_CODE } from './users.rules';
import { UsersService } from './users.service';

/** The role installer accounts hold (4 Dec 2026, the user's choice A): the phone app's installer side, no two-factor. */
export const INSTALLER_ROLE = 'INSTALLER_APP';
export const INSTALLER_PERMISSIONS = ['service.view', 'service.job.record', 'sales.view', 'sales.delivery.sign', 'service.claim.edit'];

/**
 * Installer accounts (7 Dec 2026): an installer with an installer code on Service's People form gets an ERP account
 * with that code, the Installer App role and the person's branch set to the office's, through the same Users service
 * as A07 (so the default password, the activity and the security log apply as for any new user). The account's name,
 * email and active state follow the person; its code never changes.
 */
@Injectable()
export class InstallerAccountsService implements StaffAccountsHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly usersQuery: UsersQuery,
    private readonly roles: RolesService,
  ) {}

  async saveInstaller(ctx: RequestContext, input: InstallerAccountInput): Promise<{ code: string }> {
    const code = input.code.trim().toUpperCase();
    if (!USER_CODE.test(code)) throw ValidationFailedError.field('installerCode', 'Use capitals, digits, dashes or underscores, like INS001 (up to 20).');
    await this.ensureRole(ctx);
    const existing = await this.prisma.sysUser.findFirst({ where: { tenantId: ctx.tenantId, code }, select: { id: true, name: true } });
    return this.asForm(async () => {
      if (!existing) {
        const branch = ctx.branchCode ?? ctx.user.branchCodes[0] ?? '';
        const dto = { code, name: input.name, email: input.email, roles: [{ roleCode: INSTALLER_ROLE }], branches: [branch], defaultBranch: branch } as CreateUserDto;
        await this.users.create(ctx, dto);
        if (!input.active) await this.setActive(ctx, code, false);
        return { code };
      }
      const user = await this.usersQuery.findUser(ctx, existing.id);
      const rows = roleRows(user);
      if (!rows.some((r) => r.roleCode === INSTALLER_ROLE)) {
        throw new BusinessRuleError('CODE_TAKEN', `${code} is already the user code of ${existing.name}, who is not an installer. Pick another installer code.`);
      }
      if (user.name !== input.name || user.email !== input.email.trim().toLowerCase()) {
        const { codes, defaultBranch } = branchesOf(user);
        const dto = { name: input.name, email: input.email, jobTitle: user.jobTitle, department: user.department, salesGroup: user.salesGroup, roles: rows, branches: codes, defaultBranch, version: user.version } as UpdateUserDto;
        await this.users.update(ctx, user.id, dto);
      }
      if (user.isActive !== input.active) await this.setActive(ctx, code, input.active);
      return { code };
    });
  }

  private async setActive(ctx: RequestContext, code: string, active: boolean) {
    const u = await this.prisma.sysUser.findFirst({ where: { tenantId: ctx.tenantId, code }, select: { id: true, version: true } });
    if (u) await this.users.setActive(ctx, u.id, active, u.version);
  }

  /** The Installer App role, made once with its permissions (no two-factor: it is not on the sign-in settings' list). */
  private async ensureRole(ctx: RequestContext): Promise<void> {
    const role = await this.prisma.sysRole.findFirst({ where: { tenantId: ctx.tenantId, code: INSTALLER_ROLE }, select: { id: true } });
    if (role) return;
    const dto = {
      code: INSTALLER_ROLE, name: 'Installer App', description: 'Installers on the phone app: their own jobs, the visit, the signed delivery order and their claims.',
      agentScopeCustomers: false, agentScopeDocuments: false, permissions: INSTALLER_PERMISSIONS,
    } as CreateRoleDto;
    await this.roles.create(ctx, dto);
  }

  /** A user problem named on the People form's fields: the code and the email. */
  private async asForm<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof ValidationFailedError)) throw error;
      const body = (error as HttpException).getResponse() as { message: string; errors?: FieldError[] };
      const fields: Record<string, string> = { code: 'installerCode', email: 'email', name: 'name' };
      const errors = (body.errors ?? []).map((e) => ({ field: fields[e.field] ?? 'installerCode', message: e.message }));
      throw new ValidationFailedError(errors, body.message);
    }
  }
}
