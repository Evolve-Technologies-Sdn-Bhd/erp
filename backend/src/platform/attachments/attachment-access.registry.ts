import { Injectable } from '@nestjs/common';
import type { RequestContext } from '../context/request-context';

/** Whether the person asking may see one record of a module's own (its data scope decides). */
export type AttachmentEntityCheck = (ctx: RequestContext, entityId: string) => Promise<boolean>;

/**
 * Who may see a file attached to a document (4 Dec 2026). Each module registers the entity types whose files it guards,
 * with a check that reads the record the way the person would (their branch and agent scope), the way modules register
 * listeners and record-usage providers. A file on a record the person cannot see is "not found"; a file of a type no
 * module guards (pictures of items and packages, the phone app's DuitNow QR) stays open to anyone signed in. No business
 * rule lives here.
 */
@Injectable()
export class AttachmentAccess {
  private readonly checks = new Map<string, AttachmentEntityCheck>();

  register(entityType: string, check: AttachmentEntityCheck): void {
    if (this.checks.has(entityType)) throw new Error(`Attachments of ${entityType} are already guarded`);
    this.checks.set(entityType, check);
  }

  /** True when the type is not guarded, or the person can see the record. */
  async canSee(ctx: RequestContext, entityType: string | null, entityId: string | null): Promise<boolean> {
    if (!entityType || !entityId) return true;
    const check = this.checks.get(entityType);
    return check ? check(ctx, entityId) : true;
  }
}
