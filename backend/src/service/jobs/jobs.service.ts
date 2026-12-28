import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { MASTER_DATA_PORT, type MasterDataPort } from '../../master-data/master-data.port';
import { ActivityService } from '../../platform/activity/activity.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { RequestContext } from '../../platform/context/request-context';
import { dec } from '../../platform/http/decimal';
import { BusinessRuleError, StaleVersionError, ValidationFailedError } from '../../platform/http/errors';
import { NumberingService } from '../../platform/numbering/numbering.service';
import { OutboxWriter } from '../../platform/outbox/outbox.writer';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { SVC_DOC_TYPE, SVC_ENTITY, SVC_EVENT, SVC_SEQUENCES } from '../service.constants';
import { AttachmentsService } from '../../platform/attachments/attachments.service';
import { NotificationsService } from '../../platform/notifications/notifications.service';
import { SERVICE_PERMISSIONS as P } from '../service.permissions';
import type { BookJobDto, CancelJobDto, ChangeGroupDto, CreateJobDto, ExtendJobDto, RecordVisitDto, UpdateJobDto, VersionDto } from './dto/job.dto';
import { extendErrors, momentText, parseTime, runsInto, stickyOverdue, type JobTiming } from './timing.rules';
import { visitErrors, visitText } from './visit.rules';
import { ReturnsService } from '../returns/returns.service';
import { exchangeRefusal } from '../returns/returns.rules';
import { JobStockService } from '../stock/job-stock.service';
import { WarrantyService } from '../warranty/warranty.service';
import { ASSESSMENT_LABEL, assessErrors, claimRefusal, partErrors, WARRANTY_STATE_LABEL, warrantyMonthsFor, type Assessment } from '../warranty/warranty.rules';
import type { AssessJobDto, WarrantyJobDto } from '../warranty/warranty.dto';
import { installedItems, returnErrors } from '../returns/returns.rules';
import { reminderJobNote, remindersFrom } from '../reminders/reminder.rules';
import type { SvcReminder } from '@prisma/client';
import type { JobWithItems } from './jobs.query';
import { bookingRefusal, busyEnd, goesTo, listOf, SITE_TYPE_LABEL, slotLabel, timeLabel, type SiteType } from '../board/booking.rules';
import { ServiceSettingsService } from '../settings/settings.service';
import { allowedJobActions, JOB_STAGE_LABEL, JOB_TYPE_LABEL, manualJobErrors, shortDay, type JobAction, type JobStage, type JobType, type ReleasedOrder } from './jobs.rules';
import { JobsQuery } from './jobs.query';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
/** What taking a job off the board clears, the expected completion and its extension with it. */
const FREE_SLOT = {
  personId: null, personName: null, jobDate: null, slotStart: null, slotEnd: null, slotGroupCode: null, bookedAt: null, expectedEnd: null, extendReason: null,
  atRiskSince: null, atRiskNote: null, stockConfirmedAt: null, stockConfirmedBy: null, pickSignedBy: null,
} as const;
/** A job's timing, for the rules in timing.rules.ts. */
const timing = (j: { stage: string; jobDate: Date | null; slotEnd: number | null; expectedEnd: number | null; overdueSince: Date | null }): JobTiming => ({
  stage: j.stage, jobDate: j.jobDate ? isoDay(j.jobDate) : null, slotEnd: j.slotEnd, expectedEnd: j.expectedEnd, overdueSince: j.overdueSince,
});
const trimOrNull = (v: string | undefined) => (v === undefined ? undefined : v.trim() || null);

/**
 * Job commands (CLAUDE.md → Phase 5 · Installation module). Every change runs in one transaction: the job, its
 * activity and its event. A job from a sales order is made by the listener; the office adds the rest by hand.
 */
@Injectable()
export class JobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly query: JobsQuery,
    private readonly numbering: NumberingService,
    private readonly activity: ActivityService,
    private readonly outbox: OutboxWriter,
    private readonly clock: ClockService,
    private readonly settings: ServiceSettingsService,
    private readonly attachments: AttachmentsService,
    private readonly notifications: NotificationsService,
    private readonly returns: ReturnsService,
    private readonly warranties: WarrantyService,
    private readonly jobStock: JobStockService,
    @Inject(MASTER_DATA_PORT) private readonly masterData: MasterDataPort,
  ) {}

  /** A job the office adds by hand (service, warranty, repair, or an installation not from an order). */
  async create(ctx: RequestContext, dto: CreateJobDto) {
    const customer = await this.masterData.findCustomer(ctx.tenantId, dto.customerCode);
    if (!customer || customer.isCash) throw ValidationFailedError.field('customerCode', 'Pick the customer from Master Data.');
    if (customer.status === 'BLOCKED') throw ValidationFailedError.field('customerCode', `${customer.name} is blocked in Master Data and cannot be used.`);
    const siteAddress = dto.siteAddress?.trim() || customer.deliveryAddress;
    const preferredDate = dto.preferredDate || null;
    const errors = manualJobErrors({ jobType: dto.jobType, siteAddress, preferredDate }, this.clock.today());
    if (errors.length) throw new ValidationFailedError(errors);
    const branchCode = ctx.user.branchCodes.includes(customer.branchCode) ? customer.branchCode : ctx.branchCode;

    const { id } = await this.prisma.$transaction(async (tx) => {
      const job = await this.insert(tx, ctx, {
        jobType: dto.jobType as JobType, branchCode, customerCode: customer.code, customerName: customer.name,
        contactName: dto.contactName?.trim() || customer.contactName, phone: dto.phone?.trim() || customer.phone,
        siteAddress, postcode: dto.postcode || null, state: dto.state || null,
        area: dto.area?.trim() || customer.area, source: 'MANUAL', preferredDate, note: dto.note?.trim() || null, siteType: dto.siteType || null,
      }, [], `Added by ${ctx.user.name}`);
      return job;
    });
    return this.query.detail(ctx, id);
  }

  /**
   * The job a released sales order with installation makes (listener `service.job-from-order`), in the listener's
   * transaction. Once per order: an order already handled is left alone.
   */
  async createFromOrder(tx: Tx, ctx: RequestContext, salesOrderId: string, order: ReleasedOrder): Promise<{ id: string; docNo: string } | null> {
    const existing = await tx.svcJob.findFirst({ where: { tenantId: ctx.tenantId, salesOrderId }, select: { id: true } });
    if (existing) return null;
    const [customer, items] = await Promise.all([
      this.masterData.findCustomer(ctx.tenantId, order.customerCode),
      order.lines.length ? this.masterData.findItems(ctx.tenantId, [...new Set(order.lines.map((l) => l.itemCode))]) : Promise.resolve([]),
    ]);
    const lines = order.lines.map((l) => ({ itemCode: l.itemCode, itemName: items.find((i) => i.code === l.itemCode)?.name ?? l.itemCode, qty: l.qty, uomCode: l.uomCode, packageCode: l.packageCode }));
    // The category the salesperson picked (phase 5): an active slot group. Its job types decide the job: an installation
    // when it takes installations, else its first (a filter change makes a service job). Unknown: an installation, as before.
    const group = order.category ? await tx.svcSlotGroup.findFirst({ where: { tenantId: ctx.tenantId, code: order.category, isActive: true } }) : null;
    const takes = listOf(group?.jobTypes ?? '') as JobType[];
    const jobType: JobType = !takes.length || takes.includes('INSTALLATION') ? 'INSTALLATION' : takes[0]!;
    return this.insert(tx, ctx, {
      jobType, categoryCode: group?.code ?? null, branchCode: order.branchCode, customerCode: order.customerCode, customerName: order.customerName,
      contactName: order.contactName ?? customer?.contactName ?? null, phone: order.contactPhone ?? customer?.phone ?? null,
      siteAddress: order.deliveryAddress ?? customer?.deliveryAddress ?? null, postcode: order.postcode, state: order.state, area: customer?.area ?? null,
      source: 'SALES_ORDER', salesOrderId, salesOrderNo: order.soNo, preferredDate: order.preferredDate, afterStock: order.afterStock, note: null, siteType: order.siteType, technicianGroup: order.technicianGroup,
      preferredDate2: order.preferredDate2, deliveryArea: order.deliveryArea, preferredPeriod: order.preferredPeriod, preferredPeriod2: order.preferredPeriod2, salesOrderDate: order.salesOrderDate,
      agentCode: order.agentCode, agentName: order.agentName, salesGroup: order.salesGroup, warehouseCode: order.warehouseCode,
    }, lines, `Created from ${order.soNo}`);
  }

  async update(ctx: RequestContext, id: string, dto: UpdateJobDto) {
    const job = await this.query.load(ctx.tenantId, id);
    this.require(job.stage as JobStage, 'edit', `${job.docNo} is ${JOB_STAGE_LABEL[job.stage as JobStage].toLowerCase()} and can no longer be changed.`);
    const preferredDate = dto.preferredDate === undefined ? undefined : dto.preferredDate || null;
    if (preferredDate && preferredDate < this.clock.today()) throw ValidationFailedError.field('preferredDate', 'The preferred date cannot be in the past.');
    if (dto.siteAddress !== undefined && !dto.siteAddress.trim()) throw ValidationFailedError.field('siteAddress', 'Type the address the installer goes to.');
    const siteType = dto.siteType === undefined ? undefined : dto.siteType || null;
    if (siteType && siteType !== job.siteType && job.stage === 'BOOKED' && job.personId) {
      // The person booked must go to that kind of site: the office moves the job first.
      const person = await this.prisma.svcPerson.findFirst({ where: { tenantId: ctx.tenantId, id: job.personId } });
      if (person && !goesTo(person.siteTypes, siteType)) {
        throw new BusinessRuleError('SITE_NOT_SUITED', `${person.name}, who is booked, does not go to ${SITE_TYPE_LABEL[siteType as SiteType].toLowerCase()} sites. Move the job to someone who does first.`);
      }
      // Nor to one its slot group is not for: hacking or ceiling work may suit only some sites.
      const group = job.slotGroupCode ? await this.prisma.svcSlotGroup.findFirst({ where: { tenantId: ctx.tenantId, code: job.slotGroupCode } }) : null;
      if (group && !listOf(group.siteTypes).includes(siteType)) {
        throw new BusinessRuleError('SITE_NOT_SUITED', `${job.docNo} is booked in the ${group.name} slot group, which is not for ${SITE_TYPE_LABEL[siteType as SiteType].toLowerCase()} sites. Move the job to another slot group first.`);
      }
    }
    const data: Prisma.SvcJobUpdateManyMutationInput = {
      ...(dto.contactName !== undefined && { contactName: trimOrNull(dto.contactName) }),
      ...(dto.phone !== undefined && { phone: trimOrNull(dto.phone) }),
      ...(dto.siteAddress !== undefined && { siteAddress: dto.siteAddress.trim() }),
      ...(dto.postcode !== undefined && { postcode: dto.postcode || null }),
      ...(dto.state !== undefined && { state: dto.state || null }),
      ...(dto.area !== undefined && { area: trimOrNull(dto.area) }),
      ...(preferredDate !== undefined && { preferredDate: preferredDate ? day(preferredDate) : null, ...(preferredDate && { afterStock: false }) }),
      ...(dto.note !== undefined && { note: trimOrNull(dto.note) }),
      ...(siteType !== undefined && { siteType }),
    };
    await this.prisma.$transaction(async (tx) => {
      await this.bump(tx, ctx, job.id, dto.version, data, ['NOT_BOOKED', 'BOOKED']);
      await this.log(tx, ctx, job.id, job.docNo, 'saved', `Saved by ${ctx.user.name}`);
    });
    return this.query.detail(ctx, id);
  }

  async cancel(ctx: RequestContext, id: string, dto: CancelJobDto) {
    const job = await this.query.load(ctx.tenantId, id);
    this.require(job.stage as JobStage, 'cancel', `${job.docNo} is ${JOB_STAGE_LABEL[job.stage as JobStage].toLowerCase()} and can no longer be cancelled.`);
    const reason = dto.reason.trim();
    await this.prisma.$transaction(async (tx) => {
      await this.bump(tx, ctx, job.id, dto.version, { stage: 'CANCELLED', cancelReason: reason, cancelledAt: this.clock.now(), ...FREE_SLOT }, ['NOT_BOOKED', 'BOOKED']);
      await this.log(tx, ctx, job.id, job.docNo, 'cancelled', `Cancelled by ${ctx.user.name}${job.personName ? `; ${job.personName}'s slot is free again` : ''}`, reason);
      if (job.reminderId) {
        await tx.svcReminder.updateMany({ where: { id: job.reminderId, tenantId: ctx.tenantId }, data: { status: 'DISMISSED', dismissReason: `${job.docNo} cancelled: ${reason}`, version: { increment: 1 }, updatedBy: ctx.user.code } });
      }
      await this.outbox.publish(tx, ctx, [{
        name: SVC_EVENT.JOB_CANCELLED, aggregateType: SVC_ENTITY.JOB, aggregateId: job.id,
        payload: { jobNo: job.docNo, jobType: job.jobType, customerCode: job.customerCode, salesOrderId: job.salesOrderId, salesOrderNo: job.salesOrderNo, reason },
      }]);
    });
    return this.query.detail(ctx, id);
  }

  /**
   * Another technician group for a job not booked yet (7 Dec 2026): the office gives it to another group's people. The
   * job keeps the new group and Sales puts it on the order (service.job.group_changed); the salesperson is told.
   */
  async changeGroup(ctx: RequestContext, id: string, dto: ChangeGroupDto) {
    const job = await this.query.load(ctx.tenantId, id);
    if (job.stage !== 'NOT_BOOKED') throw new BusinessRuleError('JOB_BOOKED', `${job.docNo} is ${JOB_STAGE_LABEL[job.stage as JobStage].toLowerCase()}: take it off the board first, then change its technician group.`);
    const wanted = dto.technicianGroup.trim().toUpperCase();
    // A job is an installation: only an Installation group's people install (28 Dec 2026, groups by the order's option).
    const group = (await this.masterData.listTechnicianGroups(ctx.tenantId)).find((g) => g.name.toUpperCase() === wanted && g.isActive && (g.kind || 'INSTALLATION') === 'INSTALLATION');
    if (!group) throw ValidationFailedError.field('technicianGroup', 'Pick the technician group from the list (Core › Reference Lists).');
    if (group.name === job.technicianGroup) return this.query.detail(ctx, id);
    const reason = dto.reason?.trim() || null;
    await this.prisma.$transaction(async (tx) => {
      await this.bump(tx, ctx, job.id, dto.version, { technicianGroup: group.name }, ['NOT_BOOKED']);
      await this.log(tx, ctx, job.id, job.docNo, 'group_changed', `Technician group ${job.technicianGroup ?? '(none)'} → ${group.name}, by ${ctx.user.name}`, reason);
      await this.outbox.publish(tx, ctx, [{
        name: SVC_EVENT.JOB_GROUP_CHANGED, aggregateType: SVC_ENTITY.JOB, aggregateId: job.id,
        payload: { jobNo: job.docNo, salesOrderId: job.salesOrderId, salesOrderNo: job.salesOrderNo, from: job.technicianGroup, technicianGroup: group.name, description: group.description, byName: ctx.user.name, reason },
      }]);
    });
    return this.query.detail(ctx, id);
  }

  // ── Planning Board (F3 part 2) ────────────────────────────────────────────

  /**
   * Books a job, or moves a booked one: one person, one day, one slot of a slot group. The person's row is locked
   * while the booking is checked, so two bookings at the same moment can never overlap.
   */
  async book(ctx: RequestContext, id: string, dto: BookJobDto) {
    const job = await this.query.load(ctx.tenantId, id);
    this.require(job.stage as JobStage, 'book', `${job.docNo} is ${JOB_STAGE_LABEL[job.stage as JobStage].toLowerCase()} and cannot be booked.`);
    await this.settings.ensureSlotGroups(ctx);
    const [person, group] = await Promise.all([
      this.prisma.svcPerson.findFirst({ where: { tenantId: ctx.tenantId, id: dto.personId } }),
      this.prisma.svcSlotGroup.findFirst({ where: { tenantId: ctx.tenantId, code: dto.slotGroupCode } }),
    ]);
    if (!person) throw ValidationFailedError.field('personId', 'Pick a person from the list.');
    if (!group) throw ValidationFailedError.field('slotGroupCode', 'Pick a slot group from the list.');
    const moving = job.stage === 'BOOKED';
    // Moving an overdue job keeps the flag: it stays overdue until the visit is recorded.
    const overdueSince = stickyOverdue(timing(job), this.query.now());

    await this.prisma.$transaction(async (tx) => {
      // Lock the person's row: bookings for the same person wait for each other.
      await tx.$queryRaw`SELECT id FROM svc_person WHERE id = ${person.id} FOR UPDATE`;
      const taken = await tx.svcJob.findMany({
        where: { tenantId: ctx.tenantId, personId: person.id, jobDate: day(dto.date), stage: { notIn: ['CANCELLED', 'NOT_BOOKED'] }, id: { not: job.id } },
        select: { docNo: true, slotStart: true, slotEnd: true, expectedEnd: true },
      });
      const refusal = bookingRefusal({
        jobNo: job.docNo, jobType: job.jobType as JobType, siteType: job.siteType, technicianGroup: job.technicianGroup, date: dto.date, today: this.clock.today(), start: dto.start,
        person: { name: person.name, role: person.role, isActive: person.isActive, jobTypes: person.jobTypes, siteTypes: person.siteTypes, technicianGroup: person.technicianGroup },
        group,
        taken: taken
          .filter((t) => t.slotStart !== null && t.slotEnd !== null)
          .map((t) => ({ docNo: t.docNo, start: t.slotStart!, end: busyEnd({ slotEnd: t.slotEnd!, expectedEnd: t.expectedEnd }) })),
      });
      if (refusal) throw new BusinessRuleError('SLOT_NOT_FREE', refusal);
      const end = dto.start + group.slotMinutes;
      await this.bump(tx, ctx, job.id, dto.version, {
        stage: 'BOOKED', personId: person.id, personName: person.name, jobDate: day(dto.date), slotStart: dto.start, slotEnd: end,
        slotGroupCode: group.code, bookedAt: this.clock.now(), expectedEnd: end, extendReason: null, overdueSince,
        // Another day: the warehouse confirms the stock again, unless the delivery order is already made.
        ...(moving && isoDay(job.jobDate!) !== dto.date && !job.deliveryNo && { stockConfirmedAt: null, stockConfirmedBy: null, pickSignedBy: null }),
      }, ['NOT_BOOKED', 'BOOKED']);
      await this.log(tx, ctx, job.id, job.docNo, moving ? 'moved' : 'booked', `${moving ? 'Moved to' : 'Booked for'} ${person.name}, ${shortDay(dto.date)}, ${slotLabel(dto.start, end)}`);
      // A rescheduled installation (phase 5): the salesperson hears of it, to tell the customer.
      const rescheduled = moving && (isoDay(job.jobDate!) !== dto.date || job.slotStart !== dto.start || job.personId !== person.id);
      if (rescheduled && job.agentCode && job.salesOrderId) {
        await this.notifications.send(tx, ctx, {
          to: [job.agentCode], kind: 'service.job.moved', link: `/sales/orders/${job.salesOrderId}`, entityType: SVC_ENTITY.JOB, entityId: job.id,
          title: `${job.docNo} rescheduled`,
          body: `${job.customerName} (${job.salesOrderNo}): now ${shortDay(dto.date)} · ${slotLabel(dto.start, end)} · ${person.name}. Please let the customer know.`,
        });
      }
      await this.outbox.publish(tx, ctx, [{
        name: SVC_EVENT.JOB_BOOKED, aggregateType: SVC_ENTITY.JOB, aggregateId: job.id,
        payload: {
          jobNo: job.docNo, jobType: job.jobType, personId: person.id, personName: person.name, date: dto.date, start: dto.start, end, moved: moving,
          salesOrderId: job.salesOrderId, salesOrderNo: job.salesOrderNo, bookingText: `${shortDay(dto.date)} · ${slotLabel(dto.start, end)} · ${person.name}`,
        },
      }]);
    });
    return this.query.detail(ctx, id);
  }

  /** Takes a booked job off the board: it waits as Not booked again and the slot is free. */
  async unbook(ctx: RequestContext, id: string, dto: VersionDto) {
    const job = await this.query.load(ctx.tenantId, id);
    this.require(job.stage as JobStage, 'unbook', `${job.docNo} is not booked.`);
    const overdueSince = stickyOverdue(timing(job), this.query.now());
    await this.prisma.$transaction(async (tx) => {
      await this.bump(tx, ctx, job.id, dto.version, { stage: 'NOT_BOOKED', ...FREE_SLOT, overdueSince }, 'BOOKED');
      await this.log(tx, ctx, job.id, job.docNo, 'unbooked', `Taken off the board by ${ctx.user.name}; the slot of ${job.personName} is free again`);
      await this.publishUnbooked(tx, ctx, job, 'Taken off the board');
    });
    return this.query.detail(ctx, id);
  }

  /**
   * Gives a booked job longer (F3 part 4): a later expected completion that day, with the reason. The person stays
   * busy until then, so nothing new is booked over it; jobs already booked after it are named, as they will start
   * late. An overdue job stays overdue.
   */
  async extend(ctx: RequestContext, id: string, dto: ExtendJobDto) {
    const job = await this.query.load(ctx.tenantId, id);
    this.require(job.stage as JobStage, 'extend', `${job.docNo} must be booked before it is given longer.`);
    const current = busyEnd({ slotEnd: job.slotEnd!, expectedEnd: job.expectedEnd });
    const errors = extendErrors({ until: dto.until, reason: dto.reason }, current);
    if (errors.length) throw new ValidationFailedError(errors);
    const until = parseTime(dto.until)!;
    const reason = dto.reason.trim();
    const overdueSince = stickyOverdue(timing(job), this.query.now());

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM svc_person WHERE id = ${job.personId} FOR UPDATE`;
      const others = await tx.svcJob.findMany({
        where: { tenantId: ctx.tenantId, personId: job.personId, jobDate: job.jobDate, stage: { notIn: ['CANCELLED', 'NOT_BOOKED'] }, id: { not: job.id } },
        select: { docNo: true, slotStart: true, slotEnd: true },
      });
      const late = runsInto({ start: job.slotStart!, end: until }, others.filter((o) => o.slotStart !== null && o.slotEnd !== null).map((o) => ({ docNo: o.docNo, start: o.slotStart!, end: o.slotEnd! })));
      await this.bump(tx, ctx, job.id, dto.version, { expectedEnd: until, extendReason: reason, overdueSince }, 'BOOKED');
      await this.log(tx, ctx, job.id, job.docNo, 'extended', [
        `Expected completion extended from ${timeLabel(current)} to ${timeLabel(until)} by ${ctx.user.name}`,
        ...(late.length ? [`it runs into ${late.map((o) => `${o.docNo} at ${slotLabel(o.start, o.end)}`).join(', ')}`] : []),
        ...(overdueSince ? [`it stays overdue (since ${momentText(overdueSince)})`] : []),
      ].join('; '), reason);
      await this.outbox.publish(tx, ctx, [{
        name: SVC_EVENT.JOB_EXTENDED, aggregateType: SVC_ENTITY.JOB, aggregateId: job.id,
        payload: { jobNo: job.docNo, personId: job.personId, personName: job.personName, date: job.jobDate ? isoDay(job.jobDate) : null, from: current, to: until, reason, runsInto: late.map((o) => o.docNo) },
      }]);
    });
    return this.query.detail(ctx, id);
  }

  /**
   * What happened at the visit (F3 part 3). Complete or partly done: the job is Done, with at least one photo and
   * whether the customer paid. Postponed: the job waits as Not booked again, the slot is free, and the reason is kept.
   * The office records it for the installer until the phone app comes.
   */
  async record(ctx: RequestContext, id: string, dto: RecordVisitDto) {
    const job = await this.query.load(ctx.tenantId, id);
    await this.query.own.check(ctx, job.personId, 'Job');
    this.require(job.stage as JobStage, 'record', `${job.docNo} must be booked before its visit is recorded.`);
    // Photos of this visit only (4 Dec 2026): a job postponed before keeps the earlier visit's photos, which do not count.
    // Activity lines are on the business clock, so the files' own time is put on it too before comparing.
    const [files, lastPostponed] = await Promise.all([
      this.attachments.listFor(ctx.tenantId, SVC_ENTITY.JOB, job.id),
      this.prisma.sysActivity.findFirst({ where: { tenantId: ctx.tenantId, entityType: SVC_ENTITY.JOB, entityId: job.id, action: 'postponed' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
    ]);
    const photos = files.filter((a) => a.mimeType.startsWith('image/') && (!lastPostponed || this.clock.asBusiness(new Date(a.createdAt)) > lastPostponed.createdAt)).length;
    const errors = visitErrors(dto, photos);
    if (dto.nextDate && dto.nextDate < this.clock.today()) errors.push({ field: 'nextDate', message: 'The new date cannot be in the past.' });
    // Parts coming back (phase 5): of a visit that happened; a postponed job's goods are checked in on their delivery order.
    const back = dto.result === 'POSTPONED' ? [] : (dto.returns ?? []);
    errors.push(...returnErrors(back, job.items.map((i) => ({ itemCode: i.itemCode, qty: i.qty.toString() }))));
    // Parts used (phase 5): on service, warranty and repair jobs; recorded, not taken from stock.
    const used = dto.result === 'POSTPONED' || job.jobType === 'INSTALLATION' ? [] : (dto.parts ?? []);
    const usedItems = used.length ? await this.masterData.findItems(ctx.tenantId, [...new Set(used.map((u) => u.itemCode))]) : [];
    errors.push(...partErrors(used, new Set(usedItems.map((i) => i.code))));
    if (errors.length) throw new ValidationFailedError(errors);
    const by = job.personName && job.personName !== ctx.user.name ? `${ctx.user.name} for ${job.personName}` : ctx.user.name;
    // Recording the visit ends the overdue flag; a done job keeps when it became overdue, so its page says it was late.
    const overdueSince = stickyOverdue(timing(job), this.query.now());
    const reason = dto.reason?.trim() || null;
    const text = visitText(dto);
    // Service reminders (F6): a complete visit starts one for each item with a service interval in Core.
    const items = dto.result === 'COMPLETE' && job.items.length ? await this.masterData.findItems(ctx.tenantId, [...new Set(job.items.map((i) => i.itemCode))]) : [];
    const intervals = new Map(items.map((i) => [i.code, i.serviceIntervalMonths]));
    // A package may give its items their own warranty (30 Nov 2026): read the packages the job's items were sold in.
    const packageCodes = dto.result === 'COMPLETE' ? [...new Set(job.items.map((i) => i.packageCode).filter((c): c is string => !!c))] : [];
    const packages = await Promise.all(packageCodes.map((c) => this.masterData.findPackage(ctx.tenantId, c)));
    const packageMonths = new Map(packages.flatMap((p) => (p ? p.items.map((i) => [`${p.code}|${i.itemCode}`, i.warrantyMonths ?? null] as const) : [])));
    // Parts the warehouse added are not what the customer bought: no warranty, no reminder.
    const bought = { ...job, items: job.items.filter((i) => !i.extra) };
    // What stayed at the customer (4 Dec 2026): goods brought back get no warranty and no reminder.
    const installed = { ...bought, items: installedItems(bought.items, back) };
    const { pickAndSign } = await this.jobStock.setting(ctx.tenantId);
    // Where the warehouse picks and signs, the goods of a postponed job come back to be received.
    const picked = dto.result === 'POSTPONED' && pickAndSign && job.stockConfirmedAt ? await this.masterData.findItems(ctx.tenantId, [...new Set(job.items.map((i) => i.itemCode))]) : null;

    await this.prisma.$transaction(async (tx) => {
      if (dto.result === 'POSTPONED') {
        await this.bump(tx, ctx, job.id, dto.version, {
          stage: 'NOT_BOOKED', ...FREE_SLOT, result: 'POSTPONED', resultReason: reason, postponedCount: { increment: 1 }, overdueSince: null, postponedOn: job.jobDate,
          ...(dto.nextDate && { preferredDate: day(dto.nextDate), afterStock: false }),
        }, 'BOOKED');
        await this.log(tx, ctx, job.id, job.docNo, 'postponed', `Postponed, recorded by ${by}; waiting to be booked again${dto.nextDate ? `, the customer asks for ${shortDay(dto.nextDate)}` : ''}${overdueSince ? ` (it was overdue since ${momentText(overdueSince)})` : ''}`, reason);
        await this.publishUnbooked(tx, ctx, job, `Postponed${reason ? `: ${reason}` : ''}`);
        await this.alert(tx, ctx, job, 'service.job.postponed', `${job.docNo} postponed`,
          `${job.customerName}${job.salesOrderNo ? ` (${job.salesOrderNo})` : ''}: ${reason ?? 'postponed at the visit'}. It waits to be booked again${dto.nextDate ? `; the customer asks for ${shortDay(dto.nextDate)}` : ''}.`);
        if (picked) {
          const back = await this.returns.addPostponed(tx, ctx, job, picked, job.postponedCount + 1);
          if (back) {
            await this.log(tx, ctx, job.id, job.docNo, 'returns_listed', `Goods coming back to the store: ${back}`);
            await this.warehouseAlert(tx, ctx, job, `${job.docNo} postponed: goods coming back`, `${job.personName} brings back ${back}. Receive it in Returned Parts.`);
          }
        }
        return;
      }
      await this.bump(tx, ctx, job.id, dto.version, {
        stage: 'DONE', doneAt: this.clock.now(), doneNote: dto.note?.trim() || null,
        result: dto.result, resultReason: reason, arrivedAt: dto.arrivedAt || null, finishedAt: dto.finishedAt || null,
        paidStatus: dto.paidStatus ?? null, paidMethod: dto.paidStatus === 'PAID' ? (dto.paidMethod ?? null) : null,
        notPaidReason: dto.paidStatus === 'NOT_PAID' ? (dto.notPaidReason?.trim() ?? null) : null,
        recordedBy: by, recordedAt: this.clock.now(), overdueSince, atRiskSince: null, atRiskNote: null,
      }, 'BOOKED');
      await this.log(tx, ctx, job.id, job.docNo, 'done', `${text} · ${photos} photo${photos === 1 ? '' : 's'}, recorded by ${by}${overdueSince ? ` · late: overdue since ${momentText(overdueSince)}` : ''}`, dto.note?.trim() || reason);
      const returned = await this.returns.add(tx, ctx, job, back);
      if (returned) {
        await this.log(tx, ctx, job.id, job.docNo, 'returns_listed', `Parts coming back to the store: ${returned}`);
        if (pickAndSign) await this.warehouseAlert(tx, ctx, job, `${job.docNo}: parts coming back`, `${job.personName} brings back ${returned} (${text}). Receive it in Returned Parts.`);
      }
      // A one-to-one exchange: the faulty unit comes back, and its warranty goes on with the new one.
      if (dto.result === 'COMPLETE' && job.exchange) {
        const faulty = await this.returns.addExchange(tx, ctx, bought);
        await this.warranties.exchanged(tx, ctx, job);
        await this.log(tx, ctx, job.id, job.docNo, 'exchanged', `Exchanged one-to-one; the faulty unit comes back: ${faulty}`);
        await this.warehouseAlert(tx, ctx, job, `${job.docNo}: exchanged unit coming back`, `${job.personName} brings back ${faulty} for the warranty technician. Receive it in Returned Parts.`);
      }
      if (used.length) {
        await tx.svcJobPart.createMany({
          data: used.map((u, i) => {
            const item = usedItems.find((x) => x.code === u.itemCode)!;
            return { tenantId: ctx.tenantId, jobId: job.id, lineNo: i + 1, itemCode: u.itemCode, itemName: item.name, uomCode: item.uomCode, qty: dec(u.qty) };
          }),
        });
        await this.log(tx, ctx, job.id, job.docNo, 'parts_used', `Parts used: ${used.map((u) => `${dec(u.qty).toString()} ${u.itemCode}`).join(', ')}`);
      }
      // The warranty register (phase 5): a complete installation registers its units from the visit day.
      if (dto.result === 'COMPLETE' && job.jobType === 'INSTALLATION') {
        const itemMonths = new Map(items.map((i) => [i.code, i.warrantyMonths]));
        const registered = await this.warranties.register(tx, ctx, installed, job.jobDate ? isoDay(job.jobDate) : this.clock.today(), (l) => warrantyMonthsFor(l, itemMonths, packageMonths));
        if (registered) await this.log(tx, ctx, job.id, job.docNo, 'warranty_registered', `Warranty registered: ${registered}`);
      }
      if (dto.result === 'COMPLETE') await this.startReminders(tx, ctx, installed, intervals);
      await this.outbox.publish(tx, ctx, [{
        name: SVC_EVENT.JOB_DONE, aggregateType: SVC_ENTITY.JOB, aggregateId: job.id,
        payload: {
          jobNo: job.docNo, jobType: job.jobType, personId: job.personId, personName: job.personName, date: job.jobDate?.toISOString().slice(0, 10) ?? null,
          result: dto.result, paidStatus: dto.paidStatus, salesOrderId: job.salesOrderId, salesOrderNo: job.salesOrderNo, customerCode: job.customerCode,
        },
      }]);
    });
    return this.query.detail(ctx, id);
  }

  /** A partly done job gets one follow-up job: same customer, site and items, Not booked, saying what is left. */
  async followUp(ctx: RequestContext, id: string) {
    const job = await this.query.load(ctx.tenantId, id);
    const exists = await this.prisma.svcJob.findFirst({ where: { tenantId: ctx.tenantId, followUpOfId: job.id }, select: { docNo: true } });
    if (exists) throw new BusinessRuleError('FOLLOW_UP_EXISTS', `${job.docNo} already has its follow-up job, ${exists.docNo}.`);
    if (job.stage !== 'DONE' || job.result !== 'PARTIAL') throw new BusinessRuleError('ACTION_NOT_ALLOWED', `Only a partly done job gets a follow-up job.`);
    const made = await this.prisma.$transaction(async (tx) => {
      const next = await this.insert(tx, ctx, {
        jobType: job.jobType as JobType, branchCode: job.branchCode, customerCode: job.customerCode, customerName: job.customerName,
        contactName: job.contactName, phone: job.phone, siteAddress: job.siteAddress, postcode: job.postcode, state: job.state, area: job.area, source: 'MANUAL',
        salesOrderId: undefined, salesOrderNo: job.salesOrderNo ?? undefined, preferredDate: null,
        note: `Follow-up of ${job.docNo}: ${job.resultReason ?? 'finish the work'}`, followUpOfId: job.id, followUpOfNo: job.docNo, siteType: job.siteType, technicianGroup: job.technicianGroup,
      }, job.items.filter((i) => !i.extra).map((i) => ({ itemCode: i.itemCode, itemName: i.itemName, qty: i.qty.toString(), uomCode: i.uomCode, packageCode: i.packageCode })), `Follow-up of ${job.docNo}, added by ${ctx.user.name}`);
      await this.log(tx, ctx, job.id, job.docNo, 'follow_up', `Follow-up job ${next.docNo} added by ${ctx.user.name}`);
      return next;
    });
    return this.query.detail(ctx, made.id);
  }

  async close(ctx: RequestContext, id: string, dto: VersionDto) {
    const job = await this.query.load(ctx.tenantId, id);
    this.require(job.stage as JobStage, 'close', `${job.docNo} must be done before it is closed.`);
    await this.prisma.$transaction(async (tx) => {
      await this.bump(tx, ctx, job.id, dto.version, { stage: 'CLOSED', closedAt: this.clock.now() }, 'DONE');
      await this.log(tx, ctx, job.id, job.docNo, 'closed', `Closed by ${ctx.user.name}`);
    });
    return this.query.detail(ctx, id);
  }

  // ── Warranty claims (phase 5) ─────────────────────────────────────────────

  /** A claim on a registered unit: a warranty job at its site, not booked, with the problem as the note. */
  async createFromWarranty(ctx: RequestContext, warrantyId: string, dto: WarrantyJobDto) {
    const w = await this.warranties.find(ctx.tenantId, warrantyId);
    const refusal = claimRefusal(w);
    if (refusal) throw new BusinessRuleError('WARRANTY_VOID', refusal);
    const problem = dto.problem.trim();
    if (!problem) throw ValidationFailedError.field('problem', 'Type what is wrong.');
    const preferredDate = dto.preferredDate || null;
    if (preferredDate && preferredDate < this.clock.today()) throw ValidationFailedError.field('preferredDate', 'The preferred date cannot be in the past.');
    const from = await this.prisma.svcJob.findFirst({ where: { tenantId: ctx.tenantId, id: w.jobId }, select: { siteType: true, postcode: true, state: true } });
    const made = await this.prisma.$transaction(async (tx) => {
      const j = await this.insert(tx, ctx, {
        jobType: 'WARRANTY', branchCode: w.branchCode, customerCode: w.customerCode, customerName: w.customerName, contactName: w.contactName, phone: w.phone,
        siteAddress: w.siteAddress, postcode: from?.postcode ?? null, state: from?.state ?? null, siteType: from?.siteType ?? null, area: w.area, source: 'MANUAL',
        preferredDate, note: problem, warrantyId: w.id,
      }, [{ itemCode: w.itemCode, itemName: w.itemName, qty: w.qty.toString(), uomCode: w.uomCode }], `Warranty claim on ${w.itemCode} (${WARRANTY_STATE_LABEL[this.warranties.stateOf(w)].toLowerCase()}), added by ${ctx.user.name}`);
      if (w.serialNo) await tx.svcJobItem.updateMany({ where: { jobId: j.id }, data: { serialNo: w.serialNo } });
      return j;
    });
    return this.query.detail(ctx, made.id);
  }

  /** The office's decision: covered, chargeable (a sales order follows), or rejected, which cancels the job. */
  async assess(ctx: RequestContext, id: string, dto: AssessJobDto) {
    const job = await this.query.load(ctx.tenantId, id);
    if (job.jobType !== 'WARRANTY' || !['NOT_BOOKED', 'BOOKED'].includes(job.stage)) throw new BusinessRuleError('ACTION_NOT_ALLOWED', `${job.docNo} is not a warranty job waiting to be done.`);
    const errors = assessErrors(dto);
    if (errors.length) throw new ValidationFailedError(errors);
    const result = dto.result as Assessment;
    const note = dto.note?.trim() || null;
    const rejected = result === 'REJECTED';
    await this.prisma.$transaction(async (tx) => {
      await this.bump(tx, ctx, job.id, dto.version, {
        ...(result !== 'COVERED' && { exchange: false }),
        assessment: result, assessNote: note, assessedBy: ctx.user.name, assessedAt: this.clock.now(),
        ...(rejected && { stage: 'CANCELLED', cancelReason: `Warranty claim rejected: ${note}`.slice(0, 300), cancelledAt: this.clock.now(), ...FREE_SLOT }),
      }, ['NOT_BOOKED', 'BOOKED']);
      await this.log(tx, ctx, job.id, job.docNo, 'assessed', `${ASSESSMENT_LABEL[result]}, decided by ${ctx.user.name}${rejected ? '; the job is cancelled' : result === 'CHARGEABLE' ? '; a sales order is needed' : ''}`, note);
    });
    return this.query.detail(ctx, id);
  }

  /** A covered claim becomes a one-to-one exchange: the unit is taken from the stock, and the faulty one comes back. */
  async exchange(ctx: RequestContext, id: string, dto: VersionDto) {
    const job = await this.query.load(ctx.tenantId, id);
    const refusal = exchangeRefusal(job);
    if (refusal) throw new BusinessRuleError('ACTION_NOT_ALLOWED', refusal);
    await this.prisma.$transaction(async (tx) => {
      await this.bump(tx, ctx, job.id, dto.version, { exchange: true }, ['NOT_BOOKED', 'BOOKED']);
      await this.log(tx, ctx, job.id, job.docNo, 'exchange', `One-to-one exchange, decided by ${ctx.user.name}: a new unit goes out and the faulty one comes back`);
    });
    return this.query.detail(ctx, id);
  }

  // ── A revised order (phase 5) ─────────────────────────────────────────────

  /**
   * A revised order released again (listener `service.job-from-order`): its job, not done yet, takes the order's
   * items, contact and address; while not booked, also the preferred date. Booked, it keeps its slot.
   */
  async updateFromOrder(tx: Tx, ctx: RequestContext, salesOrderId: string, order: ReleasedOrder): Promise<{ docNo: string } | null> {
    const job = await tx.svcJob.findFirst({ where: { tenantId: ctx.tenantId, salesOrderId } });
    if (!job || (job.stage !== 'NOT_BOOKED' && job.stage !== 'BOOKED')) return null;
    const items = order.lines.length ? await this.masterData.findItems(ctx.tenantId, [...new Set(order.lines.map((l) => l.itemCode))]) : [];
    const waiting = job.stage === 'NOT_BOOKED';
    await tx.svcJob.update({
      where: { id: job.id },
      data: {
        contactName: order.contactName ?? job.contactName, siteAddress: order.deliveryAddress ?? job.siteAddress, postcode: order.postcode, state: order.state,
        agentCode: order.agentCode ?? job.agentCode, agentName: order.agentName ?? job.agentName, salesGroup: order.salesGroup ?? job.salesGroup, warehouseCode: order.warehouseCode ?? job.warehouseCode,
        // While not booked the revised order's preferred date and site stand; once booked the office keeps what it booked.
        ...(order.contactPhone && { phone: order.contactPhone }),
        deliveryArea: order.deliveryArea,
        ...(waiting && { preferredDate: order.preferredDate ? day(order.preferredDate) : null, preferredDate2: order.preferredDate2 ? day(order.preferredDate2) : null, preferredPeriod: order.preferredPeriod, preferredPeriod2: order.preferredPeriod2, afterStock: order.afterStock, ...(order.siteType && { siteType: order.siteType }), ...(order.category && { categoryCode: order.category }), technicianGroup: order.technicianGroup }),
        items: {
          deleteMany: { extra: false }, // parts the warehouse added stay
          create: order.lines.map((l, i) => ({
            tenantId: ctx.tenantId, lineNo: i + 1, itemCode: l.itemCode, itemName: items.find((x) => x.code === l.itemCode)?.name ?? l.itemCode, qty: dec(l.qty), uomCode: l.uomCode, packageCode: l.packageCode,
          })),
        },
        version: { increment: 1 }, updatedBy: ctx.user.code,
      },
    });
    await this.log(tx, ctx, job.id, job.docNo, 'updated', `Updated from ${order.soNo} revision ${order.revision}: items, contact and address as revised${waiting ? '' : '; the booking stays'}`);
    return { docNo: job.docNo };
  }

  /** A revised order that no longer has installation cancels its job, if not done yet. */
  async cancelForOrder(tx: Tx, ctx: RequestContext, salesOrderId: string, reason: string): Promise<{ docNo: string } | null> {
    const job = await tx.svcJob.findFirst({ where: { tenantId: ctx.tenantId, salesOrderId } });
    if (!job || (job.stage !== 'NOT_BOOKED' && job.stage !== 'BOOKED')) return null;
    await tx.svcJob.update({ where: { id: job.id }, data: { stage: 'CANCELLED', cancelReason: reason, cancelledAt: this.clock.now(), ...FREE_SLOT, version: { increment: 1 }, updatedBy: ctx.user.code } });
    await this.log(tx, ctx, job.id, job.docNo, 'cancelled', `Cancelled: ${reason}${job.personName ? `; ${job.personName}'s slot is free again` : ''}`);
    await this.outbox.publish(tx, ctx, [{
      name: SVC_EVENT.JOB_CANCELLED, aggregateType: SVC_ENTITY.JOB, aggregateId: job.id,
      payload: { jobNo: job.docNo, jobType: job.jobType, customerCode: job.customerCode, salesOrderId: job.salesOrderId, salesOrderNo: job.salesOrderNo, reason },
    }]);
    return { docNo: job.docNo };
  }

  /** Tells Sales a booked job is off the board again, so the order stops showing the booking. */
  private async publishUnbooked(tx: Tx, ctx: RequestContext, job: { id: string; docNo: string; salesOrderId: string | null; salesOrderNo: string | null }, reason: string) {
    await this.outbox.publish(tx, ctx, [{
      name: SVC_EVENT.JOB_UNBOOKED, aggregateType: SVC_ENTITY.JOB, aggregateId: job.id,
      payload: { jobNo: job.docNo, salesOrderId: job.salesOrderId, salesOrderNo: job.salesOrderNo, reason },
    }]);
  }

  /**
   * An alert about a job (phase 5): to the people who book jobs at its branch (the Sales Admin), opening the job, and
   * to the salesperson of its order, opening the order. The person who acted is left out.
   */
  private async warehouseAlert(tx: Tx, ctx: RequestContext, job: { id: string; branchCode: string }, title: string, body: string) {
    await this.notifications.send(tx, ctx, {
      to: await this.notifications.whoCan(ctx.tenantId, P.STOCK_CONFIRM, job.branchCode), kind: 'service.returns.expected', link: '/service/returns?status=expected', title, body, entityType: SVC_ENTITY.JOB, entityId: job.id,
    });
  }

  async alert(tx: Tx, ctx: RequestContext, job: { id: string; branchCode: string; agentCode: string | null; salesOrderId: string | null }, kind: string, title: string, body: string) {
    const office = await this.notifications.whoCan(ctx.tenantId, P.JOB_BOOK, job.branchCode);
    await this.notifications.send(tx, ctx, { to: office, kind, title, body, link: `/service/jobs/${job.id}`, entityType: SVC_ENTITY.JOB, entityId: job.id });
    if (job.agentCode && job.salesOrderId && !office.includes(job.agentCode)) {
      await this.notifications.send(tx, ctx, { to: [job.agentCode], kind, title, body, link: `/sales/orders/${job.salesOrderId}`, entityType: SVC_ENTITY.JOB, entityId: job.id });
    }
  }

  // ── Service reminders (F6) ────────────────────────────────────────────────

  /** The service job a due reminder makes (RemindersService), in its transaction: Not booked, asking for the due day. */
  async createFromReminder(tx: Tx, ctx: RequestContext, r: SvcReminder, today: string): Promise<{ id: string; docNo: string }> {
    // The service visit goes to the site the item was installed at, so it keeps that job's site type.
    const from = await tx.svcJob.findFirst({ where: { tenantId: ctx.tenantId, id: r.fromJobId }, select: { siteType: true, postcode: true, state: true } });
    return this.insert(tx, ctx, {
      siteType: from?.siteType ?? null, postcode: from?.postcode ?? null, state: from?.state ?? null,
      jobType: 'SERVICE', branchCode: r.branchCode, customerCode: r.customerCode, customerName: r.customerName,
      contactName: r.contactName, phone: r.phone, siteAddress: r.siteAddress, area: r.area, source: 'MANUAL',
      preferredDate: isoDay(r.dueOn) < today ? today : isoDay(r.dueOn),
      note: reminderJobNote({ itemCode: r.itemCode, itemName: r.itemName, intervalMonths: r.intervalMonths, lastDoneOn: isoDay(r.lastDoneOn), fromJobNo: r.fromJobNo }),
      reminderId: r.id,
    }, [{ itemCode: r.itemCode, itemName: r.itemName, qty: r.qty.toString(), uomCode: r.uomCode }], `Made from the service reminder of ${r.itemCode}, due ${shortDay(isoDay(r.dueOn))}`);
  }

  /** A complete visit starts a reminder for each of its items with a service interval, counted from the visit day. */
  private async startReminders(tx: Tx, ctx: RequestContext, job: JobWithItems, intervals: Map<string, number | null>) {
    const doneOn = job.jobDate ? isoDay(job.jobDate) : this.clock.today();
    const due = remindersFrom({ doneOn }, job.items.map((i) => ({ itemCode: i.itemCode, itemName: i.itemName, qty: i.qty.toString(), uomCode: i.uomCode, intervalMonths: intervals.get(i.itemCode) ?? null })));
    if (!due.length) return;
    await tx.svcReminder.createMany({
      data: due.map((r) => ({
        tenantId: ctx.tenantId, branchCode: job.branchCode, customerCode: job.customerCode, customerName: job.customerName, contactName: job.contactName,
        phone: job.phone, siteAddress: job.siteAddress, area: job.area, itemCode: r.itemCode, itemName: r.itemName, qty: dec(r.qty), uomCode: r.uomCode,
        intervalMonths: r.intervalMonths, lastDoneOn: day(r.lastDoneOn), dueOn: day(r.dueOn), fromJobId: job.id, fromJobNo: job.docNo, updatedBy: ctx.user.code,
      })),
      skipDuplicates: true,
    });
    await this.log(tx, ctx, job.id, job.docNo, 'reminders', `Service reminder${due.length === 1 ? '' : 's'} started: ${due.map((r) => `${r.itemCode} due ${shortDay(r.dueOn)} ${r.dueOn.slice(0, 4)}`).join(', ')}`);
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private async insert(
    tx: Tx,
    ctx: RequestContext,
    j: {
      jobType: JobType; branchCode: string; customerCode: string; customerName: string; contactName: string | null; phone: string | null;
      siteAddress: string | null; postcode?: string | null; state?: string | null; area: string | null; source: 'SALES_ORDER' | 'MANUAL'; salesOrderId?: string; salesOrderNo?: string;
      preferredDate: string | null; afterStock?: boolean; note: string | null; followUpOfId?: string; followUpOfNo?: string; reminderId?: string;
      siteType?: string | null; warrantyId?: string | null; categoryCode?: string | null; technicianGroup?: string | null;
      preferredDate2?: string | null; deliveryArea?: string | null; preferredPeriod?: string | null; preferredPeriod2?: string | null; salesOrderDate?: string | null;
      agentCode?: string | null; agentName?: string | null; salesGroup?: string | null; warehouseCode?: string | null;
    },
    lines: { itemCode: string; itemName: string; qty: string; uomCode: string; packageCode?: string | null }[],
    message: string,
  ): Promise<{ id: string; docNo: string }> {
    await this.ensureSequences(tx, ctx.tenantId);
    const docNo = await this.numbering.next(tx, ctx.tenantId, SVC_DOC_TYPE.JOB, { date: this.clock.today(), branchCode: j.branchCode });
    const job = await tx.svcJob.create({
      data: {
        tenantId: ctx.tenantId, docNo, jobType: j.jobType, stage: 'NOT_BOOKED', branchCode: j.branchCode,
        customerCode: j.customerCode, customerName: j.customerName, contactName: j.contactName, phone: j.phone, siteAddress: j.siteAddress,
        postcode: j.postcode ?? null, state: j.state ?? null, area: j.area, source: j.source,
        agentCode: j.agentCode ?? null, agentName: j.agentName ?? null, salesGroup: j.salesGroup ?? null, warehouseCode: j.warehouseCode ?? null, salesOrderId: j.salesOrderId ?? null, salesOrderNo: j.salesOrderNo ?? null,
        preferredDate: j.preferredDate ? day(j.preferredDate) : null, afterStock: j.afterStock ?? false, note: j.note,
        preferredDate2: j.preferredDate2 ? day(j.preferredDate2) : null, deliveryArea: j.deliveryArea ?? null,
        preferredPeriod: j.preferredPeriod ?? null, preferredPeriod2: j.preferredPeriod2 ?? null, salesOrderDate: j.salesOrderDate ? day(j.salesOrderDate) : null,
        followUpOfId: j.followUpOfId ?? null, followUpOfNo: j.followUpOfNo ?? null, reminderId: j.reminderId ?? null, siteType: j.siteType ?? null, warrantyId: j.warrantyId ?? null, categoryCode: j.categoryCode ?? null, technicianGroup: j.technicianGroup ?? null,
        createdBy: ctx.user.code, updatedBy: ctx.user.code,
        items: { create: lines.map((l, i) => ({ tenantId: ctx.tenantId, lineNo: i + 1, itemCode: l.itemCode, itemName: l.itemName, qty: dec(l.qty), uomCode: l.uomCode, packageCode: l.packageCode ?? null })) },
      },
    });
    await this.log(tx, ctx, job.id, docNo, 'created', message);
    await this.outbox.publish(tx, ctx, [{
      name: SVC_EVENT.JOB_CREATED, aggregateType: SVC_ENTITY.JOB, aggregateId: job.id,
      payload: {
        jobNo: docNo, jobType: j.jobType, typeLabel: JOB_TYPE_LABEL[j.jobType], branchCode: j.branchCode, customerCode: j.customerCode,
        salesOrderNo: j.salesOrderNo ?? null, preferredDate: j.preferredDate, afterStock: j.afterStock ?? false,
      },
    }]);
    return { id: job.id, docNo };
  }

  /** The module's document numbers are made the first time they are needed, so turning the module on needs no set-up. */
  private async ensureSequences(tx: Tx, tenantId: string) {
    for (const s of SVC_SEQUENCES) {
      await tx.sysNumberSequence.upsert({
        where: { tenantId_docType: { tenantId, docType: s.docType } },
        update: {},
        create: { tenantId, module: 'service', docType: s.docType, name: s.name, prefix: s.prefix, digits: s.digits },
      });
    }
  }

  /** The controller already checked the permission; what is left is whether the job's stage allows the action. */
  private require(stage: JobStage, action: JobAction, message: string) {
    if (!allowedJobActions(stage, { edit: true, book: true, record: true }).includes(action)) throw new BusinessRuleError('ACTION_NOT_ALLOWED', message);
  }

  /** Optimistic lock and stage guard: refuses if someone else changed the job meanwhile. */
  private async bump(tx: Tx, ctx: RequestContext, id: string, version: number, data: Prisma.SvcJobUpdateManyMutationInput, stage: JobStage | JobStage[]) {
    const result = await tx.svcJob.updateMany({ where: { id, tenantId: ctx.tenantId, version, stage: Array.isArray(stage) ? { in: stage } : stage }, data: { ...data, version: { increment: 1 }, updatedBy: ctx.user.code } });
    if (result.count === 0) throw new StaleVersionError();
  }

  private log(tx: Tx, ctx: RequestContext, id: string, docNo: string, action: string, message: string, comment?: string | null) {
    return this.activity.log(tx, ctx, { entityType: SVC_ENTITY.JOB, entityId: id, docNo, action, message, comment: comment ?? null });
  }
}
