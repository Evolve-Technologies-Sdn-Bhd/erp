import { Injectable } from '@nestjs/common';
import { SYSTEM_KIND } from './mail-sender.rules';

/** A module's kinds of email, for the senders page: SALES_INVOICE "Invoice" … */
export interface MailKindsProvider {
  module: string;
  kinds(tenantId: string): Promise<{ key: string; label: string }[]>;
}

/**
 * Which kinds of email the modules send (3 Dec 2026), so Configuration can set a sender per kind without reading their
 * tables. Modules register at start-up, the way they register record-usage providers.
 */
@Injectable()
export class MailKindsRegistry {
  private readonly providers = new Map<string, MailKindsProvider>();

  register(provider: MailKindsProvider): void {
    if (this.providers.has(provider.module)) throw new Error(`A mail kinds provider for "${provider.module}" is already registered`);
    this.providers.set(provider.module, provider);
  }

  async list(tenantId: string): Promise<{ key: string; label: string; module: string }[]> {
    const lists = await Promise.all([...this.providers.values()].map(async (p) => (await p.kinds(tenantId)).map((k) => ({ ...k, module: p.module }))));
    return [{ key: SYSTEM_KIND, label: 'Sign-in and password links', module: 'configuration' }, ...lists.flat()];
  }
}
