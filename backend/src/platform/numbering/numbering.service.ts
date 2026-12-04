import { Injectable } from '@nestjs/common';
import { ClockService } from '../clock/clock.service';
import { BusinessRuleError, ConfigurationError } from '../http/errors';
import { assertInTransaction, PrismaService, type Tx } from '../prisma/prisma.service';
import { formatDocNo, formatPattern, nextInSequence, periodKeyFor } from './numbering.rules';

interface SequenceRow {
  id: string;
  prefix: string;
  digits: number;
  nextValue: number;
  format: string | null;
  resetEvery: string;
  periodKey: string | null;
}

/**
 * Where a number is being given: the branch's document prefix fills {BR}, and the area's short code fills {AREA}
 * (3 Dec 2026). The area is asked for only when the format uses it, so a caller passes how to find it rather than looking
 * it up for every number.
 */
export interface NumberingOptions {
  /**
   * The document's own date. Not used for the number (4 Dec 2026): the month in a number and the monthly restart follow
   * the day the number is given, as official receipts always did. A sequence keeps one counter per month it is on, so a
   * document dated in another month (back-dated, or typed a month ahead) must not move it: that gave a number already
   * used, and left every later save of the month refused.
   */
  date?: string;
  branchCode?: string | null;
  areaCode?: () => Promise<string | null>;
}

/** Said when a format needs {AREA} and the document has none (3 Dec 2026). */
export const AREA_NEEDED = 'The document number needs an area. Give the customer an area in Core, or pick the delivery area on the order, then save again.';

/**
 * Hands out document numbers (PO-0007, EQ-2609-0011) on a document's first save.
 * The sequence row is locked with SELECT … FOR UPDATE inside the caller's transaction, so two users saving
 * at the same moment wait for each other instead of getting the same number. If the save rolls back, the
 * number goes back too; a draft deleted later leaves a gap, and numbers are never reused.
 * A sequence with a format uses its pattern; one that restarts monthly begins again at 1 in a new month. The month is
 * always today's (Asia/Kuala_Lumpur), whatever the document's date, so numbers never repeat and always go up.
 * A format with {AREA} keeps one running number per area (`sys_number_counter`), still behind the sequence row's lock.
 */
@Injectable()
export class NumberingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  async next(tx: Tx, tenantId: string, docType: string, options: NumberingOptions = {}): Promise<string> {
    assertInTransaction(tx, 'NumberingService.next');

    const rows = await tx.$queryRaw<SequenceRow[]>`
      SELECT id, prefix, digits, nextValue, format, resetEvery, periodKey
      FROM sys_number_sequence
      WHERE tenantId = ${tenantId} AND docType = ${docType}
      FOR UPDATE`;
    const seq = rows[0];
    if (!seq) {
      throw new ConfigurationError(`Numbering for ${docType} is not set up. Add it in Document types.`);
    }

    const date = this.clock.today();
    const branch = await this.branchPrefix(tx, tenantId, seq.format, options.branchCode);
    if (seq.format?.includes('{AREA}')) {
      const area = (await options.areaCode?.())?.trim().toUpperCase() || null;
      if (!area) throw new BusinessRuleError('AREA_NEEDED', AREA_NEEDED);
      const value = await this.nextForArea(tx, tenantId, docType, area, seq.resetEvery, date);
      return formatPattern(seq.format, value, date, branch, area);
    }
    const step = nextInSequence({ nextValue: Number(seq.nextValue), resetEvery: seq.resetEvery, periodKey: seq.periodKey }, date);
    await tx.sysNumberSequence.update({ where: { id: seq.id }, data: { nextValue: step.storeNext, periodKey: step.storePeriod } });
    return this.format(seq, step.value, date, branch);
  }

  /** The running number of one area; the sequence row is already locked, so no two saves read the same counter. */
  private async nextForArea(tx: Tx, tenantId: string, docType: string, area: string, resetEvery: string, date: string): Promise<number> {
    const key = { tenantId_docType_scopeKey: { tenantId, docType, scopeKey: area } };
    const counter = await tx.sysNumberCounter.findUnique({ where: key });
    const step = nextInSequence({ nextValue: counter?.nextValue ?? 1, resetEvery, periodKey: counter?.periodKey ?? null }, date);
    await tx.sysNumberCounter.upsert({
      where: key,
      create: { tenantId, docType, scopeKey: area, nextValue: step.storeNext, periodKey: step.storePeriod },
      update: { nextValue: step.storeNext, periodKey: step.storePeriod },
    });
    return step.value;
  }

  /** The number the next save will get, for display only (Document types screen). Does not reserve it. */
  async peek(tenantId: string, docType: string, options: NumberingOptions = {}): Promise<string | null> {
    const seq = await this.prisma.sysNumberSequence.findUnique({ where: { tenantId_docType: { tenantId, docType } } });
    if (!seq) return null;
    const date = this.clock.today();
    const branch = options.branchCode ?? (await this.prisma.sysBranch.findFirst({ where: { tenantId, parentId: null }, orderBy: { code: 'asc' }, select: { code: true } }))?.code;
    const prefix = (await this.branchPrefix(this.prisma, tenantId, seq.format, branch)) ?? 'BR';
    if (seq.format?.includes('{AREA}')) {
      // The caller's sample area shows what a number looks like; each area counts on its own.
      const area = (await options.areaCode?.())?.trim().toUpperCase() || 'AREA';
      const counter = await this.prisma.sysNumberCounter.findUnique({ where: { tenantId_docType_scopeKey: { tenantId, docType, scopeKey: area } } });
      const value = periodKeyFor(seq.resetEvery, date) !== null && counter?.periodKey !== periodKeyFor(seq.resetEvery, date) ? 1 : (counter?.nextValue ?? 1);
      return formatPattern(seq.format, value, date, prefix, area);
    }
    const value = periodKeyFor(seq.resetEvery, date) !== null && seq.periodKey !== periodKeyFor(seq.resetEvery, date) ? 1 : seq.nextValue;
    return this.format(seq, value, date, prefix);
  }

  /**
   * What {BR} stands for (1 Dec 2026): the branch's document prefix (Configuration › Branches), else its code. Only
   * looked up when the format uses {BR}.
   */
  private async branchPrefix(db: Pick<Tx, 'sysBranch'>, tenantId: string, format: string | null, branchCode?: string | null): Promise<string | null | undefined> {
    if (!format?.includes('{BR}') || !branchCode) return branchCode;
    const branch = await db.sysBranch.findFirst({ where: { tenantId, code: branchCode }, select: { docPrefix: true } });
    return branch?.docPrefix || branchCode;
  }

  private format(seq: Pick<SequenceRow, 'prefix' | 'digits' | 'format'>, value: number, date: string, branchCode?: string | null): string {
    return seq.format ? formatPattern(seq.format, value, date, branchCode) : formatDocNo(seq.prefix, Number(seq.digits), value);
  }
}
