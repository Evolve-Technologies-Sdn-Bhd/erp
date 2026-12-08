import { Injectable } from '@nestjs/common';
import type { RequestContext } from '../context/request-context';
import { ConfigurationError } from '../http/errors';

/** An installer's sign-in account (7 Dec 2026): Service keeps the person, Configuration keeps the account. */
export interface InstallerAccountInput {
  /** The installer code: the account's user code, typed on Service's People form. */
  code: string;
  name: string;
  email: string;
  active: boolean;
}

export interface StaffAccountsHandler {
  /** Makes the account, or brings its name, email and active state in line; refuses a code another user has. */
  saveInstaller(ctx: RequestContext, input: InstallerAccountInput): Promise<{ code: string }>;
}

/**
 * How Service asks for an installer's sign-in account. Configuration, the only writer of users and roles, registers
 * the handler at start-up (as Core registers the customer onboarding); neither imports the other, and no business rule
 * lives here.
 */
@Injectable()
export class StaffAccounts {
  private handler: StaffAccountsHandler | null = null;

  register(handler: StaffAccountsHandler): void {
    if (this.handler) throw new Error('A staff accounts handler is already registered');
    this.handler = handler;
  }

  saveInstaller(ctx: RequestContext, input: InstallerAccountInput): Promise<{ code: string }> {
    if (!this.handler) throw new ConfigurationError('Installer accounts cannot be made: the Configuration module is not running.');
    return this.handler.saveInstaller(ctx, input);
  }
}
