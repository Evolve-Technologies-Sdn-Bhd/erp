import { OwnPerson } from '../settings/own-person.service';
import { Inject, Injectable } from '@nestjs/common';
import { MASTER_DATA_PORT, type MasterDataPort } from '../../master-data/master-data.port';
import type { SvcJob } from '@prisma/client';
import { ClockService } from '../../platform/clock/clock.service';
import type { RequestContext } from '../../platform/context/request-context';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { bookingNeeds, JOB_STAGE_LABEL, JOB_TYPE_LABEL, shortDay, waitingText, type JobStage, type JobType } from '../jobs/jobs.rules';
import { businessNow, momentText, overdueOf, type BusinessNow } from '../jobs/timing.rules';
import { personView, ServiceSettingsService, slotGroupView } from '../settings/settings.service';
import { unfinished } from '../returns/returns.rules';
import { busyEnd, SITE_TYPE_LABEL, slotLabel, timeLabel, type SiteType } from './booking.rules';
import { goodsText, PERIOD_LABEL } from './board-cards.rules';

const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const day = (v: string) => new Date(`${v}T00:00:00.000Z`);

/** What the board and the lists show about a job's timing: overdue since when, and the site type. */
export function timingView(j: SvcJob, now: BusinessNow) {
  const o = overdueOf({ stage: j.stage, jobDate: iso(j.jobDate), slotEnd: j.slotEnd, expectedEnd: j.expectedEnd, overdueSince: j.overdueSince }, now);
  return {
    overdue: o.overdue,
    /** "Thu, 1 Oct, 2 PM" while overdue, or when a done job was late. */
    overdueSinceText: o.since ? momentText(o.since) : null,
    siteType: j.siteType,
    siteTypeLabel: j.siteType ? SITE_TYPE_LABEL[j.siteType as SiteType] ?? j.siteType : null,
    /** The job category the sales order picked (a slot group code, phase 5): the board books with it first. */
    categoryCode: j.categoryCode,
    /** Who installs (7 Dec 2026): only this technician group's people are booked. */
    technicianGroup: j.technicianGroup,
    /** Stock not ready 24 hours before the installation (phase 5): what is short. */
    atRisk: Boolean(j.atRiskSince),
    atRiskNote: j.atRiskNote,
  };
}

/**
 * V02 · Planning Board (SvcBoard.html, kept simple): one day, a row per person with their jobs, the jobs waiting to
 * be booked, and the slot groups. The screen works out the free slots from these; the server checks again on booking.
 */
@Injectable()
export class BoardQuery {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: ServiceSettingsService,
    private readonly clock: ClockService,
    @Inject(MASTER_DATA_PORT) private readonly masterData: MasterDataPort,
    private readonly own: OwnPerson,
  ) {}

  async board(ctx: RequestContext, date?: string) {
    await this.settings.ensureSlotGroups(ctx);
    const today = this.clock.today();
    const now = businessNow(this.clock.now(), today);
    const on = date ?? today;
    // An installer with their own account sees their own row only, and no jobs waiting to be booked (7 Dec 2026).
    const own = await this.own.of(ctx);
    const [people, groups, booked, waitingAll, left, salesGroups] = await Promise.all([
      this.prisma.svcPerson.findMany({ where: { tenantId: ctx.tenantId, isActive: true, ...(own && { id: own.id }) }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      this.prisma.svcSlotGroup.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      this.prisma.svcJob.findMany({ where: { tenantId: ctx.tenantId, jobDate: day(on), stage: { notIn: ['CANCELLED', 'NOT_BOOKED'] } }, orderBy: { slotStart: 'asc' } }),
      this.prisma.svcJob.findMany({ where: { tenantId: ctx.tenantId, stage: 'NOT_BOOKED' }, orderBy: [{ preferredDate: 'asc' }, { createdAt: 'asc' }], include: { items: { select: { itemCode: true, qty: true, packageCode: true } } } }),
      // Unfinished jobs of past days (phase 5): warned on the person, never blocking.
      this.prisma.svcJob.findMany({
        where: { tenantId: ctx.tenantId, jobDate: { lt: day(today) }, personId: { not: null }, OR: [{ stage: 'BOOKED' }, { stage: { in: ['DONE', 'CLOSED'] }, deliveryNo: { not: null }, deliveredAt: null }] },
        select: { id: true, docNo: true, personId: true, stage: true, jobDate: true, deliveryNo: true, deliveredAt: true, salesOrderNo: true }, orderBy: { jobDate: 'asc' },
      }),
      this.masterData.listSalesGroups(ctx.tenantId),
    ]);
    const waiting = own ? [] : waitingAll;
    return {
      date: on,
      dateText: shortDay(on),
      today,
      /** Where the business clock is today, so the board can draw the time line. */
      nowMinutes: on === today ? now.minutes : null,
      people: people.map((p) => ({
        ...personView(p),
        unfinished: left.filter((j) => j.personId === p.id).map((j) => ({ id: j.id, docNo: j.docNo, salesOrderNo: j.salesOrderNo, why: unfinished({ stage: j.stage, jobDate: iso(j.jobDate), deliveryNo: j.deliveryNo, delivered: Boolean(j.deliveredAt) }, today)! })),
        jobs: booked.filter((j) => j.personId === p.id).map((j) => {
          const end = busyEnd({ slotEnd: j.slotEnd!, expectedEnd: j.expectedEnd });
          return {
            id: j.id, docNo: j.docNo, jobType: j.jobType, typeLabel: JOB_TYPE_LABEL[j.jobType as JobType], customerName: j.customerName, area: j.area,
            start: j.slotStart!, end: j.slotEnd!, slotText: slotLabel(j.slotStart!, j.slotEnd!), stage: j.stage, stageLabel: JOB_STAGE_LABEL[j.stage as JobStage],
            /** Until when the person is busy: past the slot when the office extended the job. */
            busyEnd: end,
            extendedText: end > j.slotEnd! ? `Extended to ${timeLabel(end)}` : null,
            ...timingView(j, now),
            salesOrderNo: j.salesOrderNo,
            // What the block shows (3 Dec 2026): the site's address and the order's salesman group.
            siteAddress: j.siteAddress,
            agentName: j.agentName,
            salesGroup: j.salesGroup,
            /** For moving it to another person at the same time (the Kanban by person). */
            slotGroupCode: j.slotGroupCode,
            version: j.version,
            ...findable(j),
          };
        }),
      })),
      slotGroups: groups.map(slotGroupView),
      /** Core's salesman groups (3 Dec 2026), for the board's group filter. */
      salesGroups,
      notBooked: waiting.map((j) => ({
        id: j.id, docNo: j.docNo, jobType: j.jobType, typeLabel: JOB_TYPE_LABEL[j.jobType as JobType], customerName: j.customerName, area: j.area,
        salesOrderNo: j.salesOrderNo, preferredDate: iso(j.preferredDate), afterStock: j.afterStock, whenText: waitingText({ preferredDate: iso(j.preferredDate), afterStock: j.afterStock }),
        version: j.version,
        /** The customer asks for the day on the board. */
        // A second choice of day (1 Dec 2026) is starred too.
        asksForThisDay: iso(j.preferredDate) === on || iso(j.preferredDate2) === on,
        preferredDate2: iso(j.preferredDate2),
        // The card led by the sales order (3 Dec 2026, the client's feedback).
        salesOrderDate: iso(j.salesOrderDate),
        agentName: j.agentName,
        salesGroup: j.salesGroup,
        siteAddress: j.siteAddress,
        goods: goodsText(j.items),
        preferredPeriod: j.preferredPeriod,
        preferredPeriodLabel: j.preferredPeriod ? (PERIOD_LABEL[j.preferredPeriod] ?? null) : null,
        preferredPeriod2: j.preferredPeriod2,
        /** Postponed at a visit and waiting to be booked again: when, why and how often. */
        postponed: j.result === 'POSTPONED' ? { on: iso(j.postponedOn), reason: j.resultReason, count: j.postponedCount } : null,
        ...timingView(j, now),
        ...bookingNeeds(j),
        ...findable(j),
      })),
    };
  }

  /**
   * Week and month views (3 Dec 2026): every booked job from one day to another (6 weeks at most), with what its block
   * and the filters need. The office books on the day view; these show how full the days are.
   */
  async range(ctx: RequestContext, from: string, to: string) {
    const now = businessNow(this.clock.now(), this.clock.today());
    const own = await this.own.of(ctx);
    const [people, jobs] = await Promise.all([
      this.prisma.svcPerson.findMany({ where: { tenantId: ctx.tenantId, isActive: true, ...(own && { id: own.id }) }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, role: true } }),
      this.prisma.svcJob.findMany({
        where: { tenantId: ctx.tenantId, jobDate: { gte: day(from), lte: day(to) }, stage: { notIn: ['CANCELLED', 'NOT_BOOKED'] }, ...(own && { personId: own.id }) },
        orderBy: [{ jobDate: 'asc' }, { slotStart: 'asc' }],
      }),
    ]);
    return {
      from, to, today: this.clock.today(),
      people: people.map((p) => ({ id: p.id, name: p.name })),
      jobs: jobs.map((j) => ({
        id: j.id, docNo: j.docNo, date: iso(j.jobDate)!, personId: j.personId, jobType: j.jobType, typeLabel: JOB_TYPE_LABEL[j.jobType as JobType],
        customerName: j.customerName, salesOrderNo: j.salesOrderNo, siteAddress: j.siteAddress, start: j.slotStart!, end: j.slotEnd!, slotText: slotLabel(j.slotStart!, j.slotEnd!),
        stage: j.stage, stageLabel: JOB_STAGE_LABEL[j.stage as JobStage], salesGroup: j.salesGroup,
        ...timingView(j, now),
        ...findable(j),
      })),
    };
  }

  /** V01 · Today by person: how many jobs each person has today and how many are done. */
  async todayByPerson(ctx: RequestContext) {
    const today = this.clock.today();
    const [people, jobs] = await Promise.all([
      this.prisma.svcPerson.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      this.prisma.svcJob.findMany({ where: { tenantId: ctx.tenantId, jobDate: day(today), stage: { notIn: ['CANCELLED', 'NOT_BOOKED'] } }, select: { personId: true, stage: true } }),
    ]);
    return people.map((p) => {
      const mine = jobs.filter((j) => j.personId === p.id);
      return { ...personView(p), jobs: mine.length, done: mine.filter((j) => j.stage === 'DONE' || j.stage === 'CLOSED').length };
    });
  }
}

/**
 * What the board's filters look at (2 Dec 2026): the state and area, and one lowercase text of the job no,
 * customer, contact, phone, sales order, area and postcode for the search box. The board filters the day it shows.
 */
function findable(j: { docNo: string; customerName: string; contactName: string | null; phone: string | null; salesOrderNo: string | null; area: string | null; deliveryArea: string | null; state: string | null; postcode: string | null }) {
  return {
    state: j.state,
    deliveryArea: j.deliveryArea,
    findText: [j.docNo, j.customerName, j.contactName, j.phone, j.phone?.replace(/\D/g, ''), j.salesOrderNo, j.area, j.deliveryArea, j.state, j.postcode].filter(Boolean).join(' ').toLowerCase(),
  };
}
