import { Inject, Injectable } from '@nestjs/common';
import { SalesMailService } from '../shared/sales-mail.service';
import { SalesAreaService } from '../shared/sales-area.service';
import type { Prisma } from '@prisma/client';
import { STOCK_PORT, type StockPort } from '../../integration/integration.ports';
import { isCountedStock, MASTER_DATA_PORT, type MasterDataPort } from '../../master-data/master-data.port';
import { ActivityService } from '../../platform/activity/activity.service';
import { ApprovalsService, type DecisionResult } from '../../platform/approvals/approvals.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { RequestContext } from '../../platform/context/request-context';
import { dec, toMoney, toQty } from '../../platform/http/decimal';
import { BusinessRuleError, StaleVersionError, ValidationFailedError, type FieldError } from '../../platform/http/errors';
import { NumberingService } from '../../platform/numbering/numbering.service';
import { OutboxWriter } from '../../platform/outbox/outbox.writer';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { breachText, creditActivityText } from '../shared/credit.rules';
import { CreditService } from '../shared/credit.service';
import { SalesDocumentLines } from '../shared/document-lines.service';
import { PackageLines, type EnteredLine } from '../shared/package-lines.service';
import { ITEM_META, toEnteredLine } from '../shared/package-lines.rules';
import { amountBase, amountEventsFor, amountGifts, declinedAmountGifts, type AmountLine, type AmountVoucher, type DeclinedGift, type OrderKind } from '../shared/gift-event.rules';
import { isAmountGift, parseDeclinedGifts } from './amount-gifts';
import { VouchersService } from '../vouchers/vouchers.service';
import { fixedPriceErrors } from '../shared/fixed-prices.rules';
import { PriceRules } from '../shared/price-rules.service';
import { priceVouchers, totalsWithVouchers, type TaxedLine, type VoucherInput } from '../shared/voucher.rules';
import type { MdCustomer } from '../../master-data/master-data.port';
import { CREDIT_DOC, SAL_DOC_TYPE, SAL_ENTITY, SAL_EVENT, SAL_ROLE } from '../shared/sales.constants';
import type { CreateOrderDto, RequestApprovalDto, ReviseOrderDto, UpdateOrderDto } from './dto/order.dto';
import { HeldStock } from '../shared/held-stock.service';
import { ORDER_LOCKED_MESSAGE, stockShortfall, type OrderAction } from './order.rules';
import { fairRefusal, pickFair } from '../shared/fair.rules';
import { asksTechnicianGroup, hasPackageLine, pickTechnicianGroup, technicianGroupRefusal } from './technician-group.rules';
import { deliveryAreaFields, installationErrors, installationFields, jobCategoryField, paymentMethodRefusal, releaseInstallation, siteTypeField } from './installation.rules';
import { OrdersQuery, type OrderWithLines } from './orders.query';
import { headerData, snapshotOf, type RevisionSnapshot } from './revision.snapshot';
import { preOrderActivity, preOrderAtRelease } from './pre-order.rules';
import { fieldOrderDate, salesTypeRefusal, secondDateErrors, periodErrors } from './field-order.rules';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** A line's price, as fixed prices compare it. */
type PricedLine = { itemCode: string; unitPrice: Prisma.Decimal | string; discountPct: Prisma.Decimal | string };

/**
 * Sales order commands (FlowS2). Every change runs in one transaction: the order, its activity, approval
 * requests and outbox events. The credit check runs on every save and again on release.
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly areas: SalesAreaService,
    private readonly query: OrdersQuery,
    private readonly numbering: NumberingService,
    private readonly activity: ActivityService,
    private readonly approvals: ApprovalsService,
    private readonly outbox: OutboxWriter,
    private readonly credit: CreditService,
    private readonly docs: SalesDocumentLines,
    private readonly packages: PackageLines,
    private readonly clock: ClockService,
    private readonly heldStock: HeldStock,
    private readonly vouchers: VouchersService,
    private readonly priceRules: PriceRules,
    private readonly mail: SalesMailService,
    @Inject(MASTER_DATA_PORT) private readonly masterData: MasterDataPort,
    @Inject(STOCK_PORT) private readonly stock: StockPort,
  ) {}

  // ── Create and save ───────────────────────────────────────────────────────

  async create(ctx: RequestContext, dto: CreateOrderDto) {
    const prepared = await this.prepareDraft(ctx, dto);
    const { id } = await this.prisma.$transaction((tx) => this.insertDraft(tx, ctx, prepared, {}));
    return this.query.detail(ctx, id);
  }

  /**
   * Validates a new order against Master Data (active customer, sellable items not excluded in the branch),
   * builds the lines and runs the credit check. Done before the transaction so it stays short.
   */
  async prepareDraft(ctx: RequestContext, dto: CreateOrderDto, quoted: PricedLine[] = []) {
    // Field sales order form (1 Dec 2026): the order date is the day the order is keyed, whatever is sent.
    const fieldForm = await this.fieldOrderForm(ctx.tenantId);
    const docDate = fieldOrderDate(fieldForm, this.clock.today(), dto.docDate, null);
    const customer = await this.docs.activeCustomer(ctx, dto.customerCode);
    await this.postcodeFills(ctx.tenantId, dto);
    const branchCode = this.docs.branchFor(ctx, customer);
    const typeCode = dto.salesTypeCode?.trim().toUpperCase() || null;
    const fair = await this.fairFor(ctx.tenantId, docDate, typeCode, dto.fairEventCode, null);
    const kind = await this.orderKind(ctx.tenantId, typeCode, fair?.code ?? null);
    const lines = await this.buildLines(ctx, customer, branchCode, docDate, dto.lines, quoted, kind);
    const facts = await this.vouchers.orderFacts(ctx.tenantId, { branchCode, customerCode: customer.code, deliveryArea: dto.deliveryArea, packageCodes: lines.lines.map((l) => l.packageCode) });
    const priced = await this.withVouchers(ctx.tenantId, lines.lines, await this.vouchers.forOrder(ctx, dto.vouchers ?? [], docDate, null, facts));
    // Gifts on the order amount (8 Dec 2026), after the vouchers: they add free lines and change no total.
    const gifts = await this.amountGiftLines(ctx, customer, branchCode, docDate, kind, lines.lines, { total: priced.totals.total, vouchers: priced.vouchers }, dto.declinedEvents ?? []);
    const built = { ...lines, lines: [...lines.lines, ...gifts.lines], anyBuyToOrder: lines.anyBuyToOrder || gifts.anyBuyToOrder, totals: priced.totals, vouchers: priced.vouchers };
    const credit = await this.credit.check(ctx.tenantId, { customer, docType: CREDIT_DOC.SALES_ORDER, thisDocument: toMoney(built.totals.total), branchCode });
    const install = await this.installation(ctx.tenantId, docDate, { option: dto.installOption, date: dto.installDate, postcode: dto.deliveryPostcode, state: dto.deliveryState, siteType: dto.siteType, jobCategory: dto.jobCategory });
    const extra = await this.orderExtras(ctx.tenantId, docDate, install, { installDate2: dto.installDate2, installPeriod: dto.installPeriod, installPeriod2: dto.installPeriod2, deliveryArea: dto.deliveryArea, salesTypeCode: dto.salesTypeCode }, null);
    const warehouseCode = await this.docs.warehouseFor(ctx, branchCode);
    const agent = await this.docs.agentFor(ctx, customer);
    const technician = await this.technicianGroupFor(ctx.tenantId, install.installOption, hasPackageLine(lines.lines), dto.technicianGroup, { group: null, text: null }, false);
    return { dto, docDate, customer, branchCode, built, credit, warehouseCode, agent, install, extra, fair, technician, declinedEvents: gifts.declined };
  }

  /** Writes a prepared draft order in the caller's transaction: number, lines, activity. */
  async insertDraft(
    tx: Tx,
    ctx: RequestContext,
    prepared: Awaited<ReturnType<OrdersService['prepareDraft']>>,
    source: { quotationId?: string; quotationNo?: string; enquiryNo?: string | null; agent?: { code: string; name: string }; message?: string },
  ): Promise<{ id: string; docNo: string }> {
    const { dto, docDate, customer, branchCode, built, credit, warehouseCode, install, extra, fair, technician, declinedEvents } = prepared;
    const agent = source.agent ?? prepared.agent;
    // The agent's salesman group as it is now (3 Dec 2026): the order keeps it if the agent later moves to another group.
    const salesGroup = (await this.masterData.findUserByCode(ctx.tenantId, agent.code))?.salesGroup ?? null;
    const docNo = await this.numbering.next(tx, ctx.tenantId, SAL_DOC_TYPE.ORDER, { date: docDate, branchCode, areaCode: this.areas.of(ctx.tenantId, customer.code, extra.deliveryArea) });
    const order = await tx.salSalesOrder.create({
      data: {
        tenantId: ctx.tenantId, docNo, docDate: day(docDate), status: 'DRAFT', branchCode, orderTypeCode: dto.orderTypeCode ?? (built.anyBuyToOrder ? 'BTO' : 'STD'),
        customerId: customer.id, customerCode: customer.code, customerName: customer.name, contactName: dto.contactName?.trim() || customer.contactName,
        agentCode: agent.code, agentName: agent.name, salesGroup, warehouseCode, deliveryWantedBy: dto.deliveryWantedBy ? day(dto.deliveryWantedBy) : null,
        currency: 'MYR', taxMode: 'EXCLUSIVE', creditTermDays: customer.creditTermDays, priceListCode: customer.priceListCode,
        customerPoRef: dto.customerPoRef?.trim() || null, project: dto.project?.trim() || null,
        deliveryAddress: dto.deliveryAddress?.trim() || customer.deliveryAddress, remarks: dto.remarks?.trim() || null,
        installOption: install.installOption, installDate: install.installDate ? day(install.installDate) : null, siteType: install.siteType, jobCategory: install.jobCategory,
        deliveryPostcode: install.deliveryPostcode, deliveryState: install.deliveryState,
        installDate2: extra.installDate2 ? day(extra.installDate2) : null, installPeriod: extra.installPeriod, installPeriod2: extra.installPeriod2, deliveryArea: extra.deliveryArea, salesTypeCode: extra.salesTypeCode,
        fairEventCode: fair?.code ?? null, fairEventName: fair?.name ?? null,
        declinedEvents: declinedEvents.length ? JSON.stringify(declinedEvents) : null,
        technicianGroup: technician.group, technicianGroupText: technician.text,
        contactPhone: dto.contactPhone?.trim() || null, billingName: dto.billingName?.trim() || null, billingAddress: dto.billingAddress?.trim() || null,
        paymentMode: dto.paymentMode || null, paymentMethod: dto.paymentMethod || null,
        quotationId: source.quotationId ?? null, quotationNo: source.quotationNo ?? null, enquiryNo: source.enquiryNo ?? null,
        ...built.totals, creditResult: credit.check.result, creditSnapshot: credit.snapshot,
        createdBy: ctx.user.code, updatedBy: ctx.user.code,
        lines: { create: built.lines.map(({ qty, unitCost: _cost, ...l }, i) => ({ ...l, orderedQty: qty, tenantId: ctx.tenantId, lineNo: i + 1 })) },
        vouchers: { create: built.vouchers.map((v, i) => ({ ...v, tenantId: ctx.tenantId, sortOrder: i + 1 })) },
      },
    });
    await this.log(tx, ctx, order.id, docNo, 'created', source.message ?? `Created by ${ctx.user.name}`);
    await this.log(tx, ctx, order.id, docNo, 'credit_check', creditActivityText(credit.input, credit.check), null, 1);
    return { id: order.id, docNo };
  }

  async update(ctx: RequestContext, id: string, dto: UpdateOrderDto) {
    const order = await this.query.load(ctx.tenantId, id);
    this.require(await this.actionsFor(ctx, order), 'edit', order.isMigrated ? 'Migrated orders cannot be changed.' : order.status === 'PENDING_APPROVAL' ? `${order.docNo} is waiting for approval and is locked.` : ORDER_LOCKED_MESSAGE);

    // A revision (phase 5) keeps the order's customer and date: receipts, jobs and the number stay with them.
    if (order.revisingSince && dto.customerCode && dto.customerCode !== order.customerCode) {
      throw ValidationFailedError.field('customerCode', `A revised order keeps its customer: ${order.docNo} stays with ${order.customerName}.`);
    }
    if (order.revisingSince && dto.docDate && dto.docDate !== iso(order.docDate)) {
      throw ValidationFailedError.field('docDate', `A revised order keeps its order date (${iso(order.docDate)}).`);
    }
    // Field sales order form (1 Dec 2026): the order keeps the day it was keyed.
    const fieldForm = await this.fieldOrderForm(ctx.tenantId);
    const docDate = fieldForm ? iso(order.docDate) : (dto.docDate ?? iso(order.docDate));
    const customer = await this.docs.activeCustomer(ctx, dto.customerCode ?? order.customerCode);
    await this.postcodeFills(ctx.tenantId, dto);
    const customerChanged = customer.code !== order.customerCode;
    const branchCode = customerChanged ? this.docs.branchFor(ctx, customer) : order.branchCode;
    // The fair (7 Dec 2026). Which gift events give with each package set follows the sales type and the fair (8 Dec
    // 2026), so changing them where that changes the events needs the lines sent again.
    const typeCode = dto.salesTypeCode === undefined ? order.salesTypeCode : dto.salesTypeCode?.trim().toUpperCase() || null;
    const kept = order.fairEventCode ? { code: order.fairEventCode, name: order.fairEventName ?? order.fairEventCode } : null;
    const fair = await this.fairFor(ctx.tenantId, docDate, typeCode, dto.fairEventCode, kept);
    const kind = await this.orderKind(ctx.tenantId, typeCode, fair?.code ?? null);
    if (!dto.lines && order.lines.some((l) => l.packageGroup) && (typeCode !== order.salesTypeCode || (fair?.code ?? null) !== order.fairEventCode)) {
      const codes = async (k: OrderKind) => (await this.packages.packageEvents(ctx.tenantId, docDate, k)).map((e) => e.code).sort().join();
      if ((await codes(kind)) !== (await codes(await this.orderKind(ctx.tenantId, order.salesTypeCode, order.fairEventCode)))) {
        throw ValidationFailedError.field('salesTypeCode', 'Save the order with its lines to change the sales type or the fair: the event gifts on them change with it.');
      }
    }
    const built = dto.lines ? await this.buildLines(ctx, customer, branchCode, docDate, dto.lines, order.lines, kind) : null;
    // New lines or vouchers price the vouchers again: they lower the tax of the lines they are on (phase 5).
    const facts = dto.vouchers
      ? await this.vouchers.orderFacts(ctx.tenantId, { branchCode, customerCode: customer.code, deliveryArea: dto.deliveryArea !== undefined ? dto.deliveryArea : order.deliveryArea, packageCodes: (built?.lines ?? order.lines).map((l) => l.packageCode) })
      : null;
    const priced = built || dto.vouchers
      ? await this.withVouchers(ctx.tenantId, built?.lines ?? order.lines, dto.vouchers && facts ? await this.vouchers.forOrder(ctx, dto.vouchers, docDate, order, facts) : order.vouchers.map((v) => ({ voucherNo: v.voucherNo, amount: v.amount, description: v.description, taxCode: v.taxCode, kind: v.kind, packageCode: v.packageCode })))
      : null;
    // Gifts on the order amount (8 Dec 2026): worked out again on every save, from the lines and vouchers the order has
    // after it. The ones declined stay declined unless the list is sent again.
    const gifts = await this.amountGiftLines(
      ctx, customer, branchCode, docDate, kind, built?.lines ?? order.lines.filter((l) => !isAmountGift(l)),
      priced ? { total: priced.totals.total, vouchers: priced.vouchers } : { total: order.total, vouchers: order.vouchers },
      dto.declinedEvents ?? parseDeclinedGifts(order.declinedEvents),
    );
    // A new customer brings their own address: the postcode and state go with it unless typed again.
    const install = await this.installation(
      ctx.tenantId, docDate, { option: dto.installOption, date: dto.installDate, postcode: dto.deliveryPostcode, state: dto.deliveryState, siteType: dto.siteType, jobCategory: dto.jobCategory },
      { option: order.installOption, date: order.installDate ? iso(order.installDate) : null, siteType: order.siteType, jobCategory: order.jobCategory, ...(customerChanged && dto.deliveryAddress === undefined ? { postcode: null, state: null } : { postcode: order.deliveryPostcode, state: order.deliveryState }) },
    );
    const extra = await this.orderExtras(ctx.tenantId, docDate, install, { installDate2: dto.installDate2, installPeriod: dto.installPeriod, installPeriod2: dto.installPeriod2, deliveryArea: dto.deliveryArea, salesTypeCode: dto.salesTypeCode }, {
      installDate2: order.installDate2 ? iso(order.installDate2) : null, installPeriod: order.installPeriod, installPeriod2: order.installPeriod2, deliveryArea: order.deliveryArea, salesTypeCode: order.salesTypeCode,
    });
    // Who installs, delivers or hands over (7 Dec 2026; by option, package orders only, 28 Dec 2026): kept until the installer is booked.
    const technician = await this.technicianGroupFor(ctx.tenantId, install.installOption, hasPackageLine(built?.lines ?? order.lines), dto.technicianGroup, { group: order.technicianGroup, text: order.technicianGroupText }, Boolean(order.installBooking));
    const total = priced ? priced.totals.total : order.total;
    const credit = await this.credit.check(ctx.tenantId, { customer, docType: CREDIT_DOC.SALES_ORDER, thisDocument: toMoney(total), branchCode, excludeOrderId: order.id });

    // Changing what was approved removes the approval: the order must be approved again.
    const clearApproval = Boolean(order.approvedAt) && (customerChanged || !total.eq(order.total));
    const creditChanged = credit.check.result !== order.creditResult || !total.eq(order.total);

    await this.prisma.$transaction(async (tx) => {
      const data: Prisma.SalSalesOrderUpdateManyMutationInput = {
        ...(dto.docDate && !fieldForm && { docDate: day(dto.docDate) }),
        ...(dto.deliveryWantedBy !== undefined && { deliveryWantedBy: dto.deliveryWantedBy ? day(dto.deliveryWantedBy) : null }),
        ...(dto.contactName !== undefined && { contactName: dto.contactName.trim() || null }),
        ...(dto.customerPoRef !== undefined && { customerPoRef: dto.customerPoRef.trim() || null }),
        ...(dto.project !== undefined && { project: dto.project.trim() || null }),
        ...(dto.deliveryAddress !== undefined && { deliveryAddress: dto.deliveryAddress.trim() || null }),
        ...(dto.orderTypeCode && { orderTypeCode: dto.orderTypeCode }),
        ...(dto.remarks !== undefined && { remarks: dto.remarks.trim() || null }),
        installOption: install.installOption, installDate: install.installDate ? day(install.installDate) : null, siteType: install.siteType, jobCategory: install.jobCategory,
        deliveryPostcode: install.deliveryPostcode, deliveryState: install.deliveryState,
        installDate2: extra.installDate2 ? day(extra.installDate2) : null, installPeriod: extra.installPeriod, installPeriod2: extra.installPeriod2, deliveryArea: extra.deliveryArea, salesTypeCode: extra.salesTypeCode,
        fairEventCode: fair?.code ?? null, fairEventName: fair?.name ?? null,
        declinedEvents: gifts.declined.length ? JSON.stringify(gifts.declined) : null,
        technicianGroup: technician.group, technicianGroupText: technician.text,
        // Phase 5: left out on a save, each stays; empty clears it.
        ...(dto.contactPhone !== undefined && { contactPhone: dto.contactPhone?.trim() || null }),
        ...(dto.billingName !== undefined && { billingName: dto.billingName?.trim() || null }),
        ...(dto.billingAddress !== undefined && { billingAddress: dto.billingAddress?.trim() || null }),
        ...(dto.paymentMode !== undefined && { paymentMode: dto.paymentMode || null }),
        ...(dto.paymentMethod !== undefined && { paymentMethod: dto.paymentMethod || null }),
        ...(customerChanged && {
          customerId: customer.id, customerCode: customer.code, customerName: customer.name, branchCode, creditTermDays: customer.creditTermDays,
          priceListCode: customer.priceListCode, warehouseCode: await this.docs.warehouseFor(ctx, branchCode),
          ...(dto.contactName === undefined && { contactName: customer.contactName }),
          ...(dto.deliveryAddress === undefined && { deliveryAddress: customer.deliveryAddress }),
        }),
        ...(priced && priced.totals),
        creditResult: clearApproval || !order.approvedAt ? credit.check.result : order.creditResult,
        creditSnapshot: credit.snapshot,
        ...(clearApproval && { approvedAt: null, approvalRequired: false }),
      };
      await this.bump(tx, ctx, order.id, dto.version, data, 'DRAFT');
      if (priced) {
        await tx.salOrderVoucher.deleteMany({ where: { salesOrderId: order.id } });
        await tx.salOrderVoucher.createMany({ data: priced.vouchers.map((v, i) => ({ ...v, tenantId: ctx.tenantId, salesOrderId: order.id, sortOrder: i + 1 })) });
      }
      if (built) {
        await tx.salSalesOrderLine.deleteMany({ where: { salesOrderId: order.id } });
        await tx.salSalesOrderLine.createMany({ data: [...built.lines, ...gifts.lines].map(({ qty, unitCost: _cost, ...l }, i) => ({ ...l, orderedQty: qty, tenantId: ctx.tenantId, salesOrderId: order.id, lineNo: i + 1 })) });
      } else {
        // Lines kept: only the amount gifts change, when the vouchers, the type or the fair moved the order across an amount.
        const had = order.lines.filter(isAmountGift);
        const key = (rows: { giftEventCode: string | null; itemCode: string; qty: Prisma.Decimal }[]) => rows.map((r) => `${r.giftEventCode}|${r.itemCode}|${r.qty.toFixed(4)}`).sort().join();
        if (key(had.map((l) => ({ ...l, qty: l.orderedQty }))) !== key(gifts.lines)) {
          await tx.salSalesOrderLine.deleteMany({ where: { salesOrderId: order.id, id: { in: had.map((l) => l.id) } } });
          const after = Math.max(0, ...order.lines.filter((l) => !isAmountGift(l)).map((l) => l.lineNo));
          if (gifts.lines.length) {
            await tx.salSalesOrderLine.createMany({ data: gifts.lines.map(({ qty, unitCost: _cost, ...l }, i) => ({ ...l, orderedQty: qty, tenantId: ctx.tenantId, salesOrderId: order.id, lineNo: after + i + 1 })) });
          }
        }
      }
      await this.log(tx, ctx, order.id, order.docNo, 'saved', `Saved by ${ctx.user.name}`);
      if (creditChanged) await this.log(tx, ctx, order.id, order.docNo, 'credit_check', creditActivityText(credit.input, credit.check), null, 1);
      if (clearApproval) await this.log(tx, ctx, order.id, order.docNo, 'approval_cleared', 'Approval cleared: the order changed after it was approved');
    });
    return this.query.detail(ctx, id);
  }

  /** Deletes a draft. Its number is not reused: the gap shows in the sequence. */
  async remove(ctx: RequestContext, id: string, version: number) {
    const order = await this.query.load(ctx.tenantId, id);
    this.require(await this.actionsFor(ctx, order), 'delete', 'Only draft orders can be deleted.');
    await this.prisma.$transaction(async (tx) => {
      const deleted = await tx.salSalesOrder.deleteMany({ where: { id, tenantId: ctx.tenantId, version, status: 'DRAFT' } });
      if (deleted.count === 0) throw new StaleVersionError();
      await this.approvals.cancelPending(tx, ctx, SAL_ENTITY.ORDER, id);
      await this.log(tx, ctx, id, order.docNo, 'deleted', `Draft deleted by ${ctx.user.name}. ${order.docNo} will not be used again.`);
    });
    return { deleted: true, docNo: order.docNo };
  }

  // ── Credit approval (S12) ─────────────────────────────────────────────────

  /**
   * Sends a draft for approval: over its credit limit (credit control, S12) and/or, with the price range on (phase 5),
   * priced outside the range. One request, with a step for the Sales Manager for the price and one for the credit
   * rule's approver (one step when they are the same role).
   */
  async requestApproval(ctx: RequestContext, id: string, dto: RequestApprovalDto) {
    const order = await this.query.load(ctx.tenantId, id);
    const credit = await this.query.liveCredit(ctx, order);
    const price = await this.query.priceCheck(ctx.tenantId, order);
    const revision = await this.query.revisionState(ctx.tenantId, order);
    const revisionNeeds = Boolean(revision?.approval.needs);
    const creditNeeds = Boolean(credit && credit.check.action === 'APPROVAL');
    if (credit && credit.check.action === 'BLOCK') {
      throw new BusinessRuleError('APPROVAL_NOT_NEEDED', `The credit check blocks this order: ${breachText(credit.check)}. It cannot be approved; reduce the order or ask Finance.`);
    }
    if (credit && !creditNeeds && !price.needs && !revisionNeeds) {
      throw new BusinessRuleError('APPROVAL_NOT_NEEDED', price.rangeOn ? 'The credit check passed and every price is within the allowed range. Release the order directly.' : 'The credit check passed. Release the order directly.');
    }
    this.require(this.query.actions(ctx, order, credit, price.needs, { needs: revisionNeeds }), 'requestApproval', order.status === 'PENDING_APPROVAL' ? `${order.docNo} is already waiting for approval.` : ORDER_LOCKED_MESSAGE);
    const steps: Awaited<ReturnType<SalesDocumentLines['approver']>>[] = [];
    const reasons: string[] = [];
    if (revisionNeeds) {
      steps.push(await this.docs.approver(ctx, SAL_ROLE.MANAGER, order.branchCode));
      reasons.push(revision!.approval.reason!);
    }
    if (price.needs) {
      if (!steps.some((s) => s.approverRole === SAL_ROLE.MANAGER)) steps.push(await this.docs.approver(ctx, SAL_ROLE.MANAGER, order.branchCode));
      reasons.push(price.reason!);
    }
    if (creditNeeds) {
      const role = credit!.approverRole ?? SAL_ROLE.MANAGER;
      if (!steps.some((s) => s.approverRole === role)) steps.push(await this.docs.approver(ctx, role, order.branchCode));
      reasons.push(breachText(credit!.check));
    }
    const from = order.quotationNo ? ` · from quotation ${order.quotationNo}` : order.enquiryNo ? ` · from enquiry ${order.enquiryNo}` : '';
    const to = steps.map((s) => s.approverName ?? s.approverRole).join(', then ');

    await this.prisma.$transaction(async (tx) => {
      await this.bump(tx, ctx, order.id, dto.version, {
        status: 'PENDING_APPROVAL', approvalRequired: true, ...(creditNeeds && { creditResult: 'OVER_LIMIT', creditSnapshot: credit!.snapshot }),
      }, 'DRAFT');
      await this.approvals.create(tx, ctx, {
        entityType: SAL_ENTITY.ORDER, entityId: order.id, docNo: order.docNo, amount: order.total,
        title: `${order.docNo} · ${order.customerName}`,
        reason: `${reasons.join(' · ')}${from}`,
        requesterNote: dto.reason, steps,
      });
      const why = [revisionNeeds ? revision!.approval.reason : null, price.needs ? price.reason : null].filter(Boolean).join(' · ');
      await this.log(tx, ctx, order.id, order.docNo, 'approval_requested', why ? `${why} · sent for approval to ${to}` : `Sent for approval to ${to}`, dto.reason.trim());
    });
    return this.query.detail(ctx, id);
  }

  /** Called by the approvals inbox after a decision on a sales order, inside its transaction. */
  async onApprovalDecision(tx: Tx, ctx: RequestContext, result: DecisionResult, comment: string | null) {
    const order = await tx.salSalesOrder.findFirstOrThrow({ where: { id: result.entityId, tenantId: ctx.tenantId } });
    if (result.outcome === 'NEXT_STEP') {
      await this.log(tx, ctx, order.id, order.docNo, 'approved_step', `Approved by ${ctx.user.name} · waiting for the next approver`, comment);
      return;
    }
    const approved = result.outcome === 'APPROVED';
    // The credit result moves only when the credit was part of the request; a price-only request leaves it.
    const creditAsked = order.creditResult === 'OVER_LIMIT';
    await tx.salSalesOrder.update({
      where: { id: order.id },
      data: {
        status: 'DRAFT', approvedAt: approved ? this.clock.now() : null, creditResult: creditAsked ? (approved ? 'APPROVED' : 'OVER_LIMIT') : order.creditResult,
        version: { increment: 1 }, updatedBy: ctx.user.code,
      },
    });
    await this.log(tx, ctx, order.id, order.docNo, approved ? 'approved' : 'rejected',
      approved ? `Approved by ${ctx.user.name} · ready to release` : `Rejected by ${ctx.user.name} · back to draft`, comment);
  }

  // ── Release (FlowS2 step 5) ───────────────────────────────────────────────

  async release(ctx: RequestContext, id: string, version: number) {
    const order = await this.query.load(ctx.tenantId, id);
    const customer = await this.docs.activeCustomer(ctx, order.customerCode);
    const credit = await this.query.liveCredit(ctx, order);
    if (order.status === 'DRAFT' && credit && !order.approvedAt) {
      if (credit.check.action === 'BLOCK') throw new BusinessRuleError('CREDIT_BLOCKED', `${creditActivityText(credit.input, credit.check)}. The order cannot be released.`);
      if (credit.check.action === 'APPROVAL') throw new BusinessRuleError('CREDIT_APPROVAL_REQUIRED', `${creditActivityText(credit.input, credit.check)}. Type a reason and request approval.`);
    }
    const price = await this.query.priceCheck(ctx.tenantId, order);
    if (price.needs) throw new BusinessRuleError('PRICE_APPROVAL_REQUIRED', `${price.reason}. Type a reason and request approval.`);
    const revision = await this.query.revisionState(ctx.tenantId, order);
    if (revision?.approval.needs && !order.approvedAt) throw new BusinessRuleError('REVISION_APPROVAL_REQUIRED', `${revision.approval.reason}. Type a reason and request approval.`);
    this.require(this.query.actions(ctx, order, credit, price.needs, { needs: Boolean(revision?.approval.needs) }), 'release', order.status === 'PENDING_APPROVAL' ? `${order.docNo} is waiting for approval.` : `${order.docNo} is already released.`);
    // Sales Type (1 Dec 2026): once the company keeps a list, a release needs one of its active types.
    const typeRefusal = salesTypeRefusal(await this.activeSalesTypes(ctx.tenantId), order.salesTypeCode);
    if (typeRefusal) throw new BusinessRuleError('SALES_TYPE_REQUIRED', typeRefusal);
    // Fairs (7 Dec 2026): a sales type that asks for a fair needs it.
    const fairMissing = fairRefusal(await this.asksFair(ctx.tenantId, order.salesTypeCode), order.fairEventCode);
    if (fairMissing) throw new BusinessRuleError('FAIR_REQUIRED', fairMissing);
    // Technician group (7 Dec 2026): an order with a package needs one of its option's kind once the company keeps any (28 Dec 2026).
    const groupMissing = technicianGroupRefusal(order.installOption, hasPackageLine(order.lines), order.technicianGroup, await this.masterData.listTechnicianGroups(ctx.tenantId));
    if (groupMissing) throw new BusinessRuleError('TECHNICIAN_GROUP_REQUIRED', groupMissing);
    // How the customer pays (28 Dec 2026): needed once something is paid or collected.
    const methodMissing = paymentMethodRefusal(order.paymentMode, order.paymentMethod);
    if (methodMissing) throw new BusinessRuleError('PAYMENT_METHOD_REQUIRED', methodMissing);
    const giftOnly = order.lines.filter((l) => l.lineKind === 'GIFT' && !order.lines.some((o) => o.itemCode === l.itemCode && o.lineKind !== 'GIFT')).map((l) => l.itemCode);
    await this.docs.checkStillSellable(ctx, order.branchCode, order.lines.map((l) => l.itemCode), giftOnly);

    // Stock only warns (policy "Stock check while entering: warn, never block").
    const items = await this.masterData.findItems(ctx.tenantId, order.lines.map((l) => l.itemCode));
    const stock = await this.stock.listStock(ctx.tenantId, order.lines.map((l) => l.itemCode));
    const held = await this.heldStock.held(ctx.tenantId, order.lines.map((l) => l.itemCode), order.id);
    const shortfall = stockShortfall(order.lines.map((l) => ({
      held: held(l.itemCode, order.warehouseCode),
      itemCode: l.itemCode, qty: l.orderedQty, isStock: isCountedStock(items.find((i) => i.code === l.itemCode)) && !l.isBuyToOrder,
      onHand: stock.filter((s) => s.itemCode === l.itemCode && s.warehouseCode === order.warehouseCode).reduce((sum, s) => sum.add(dec(s.onHand)), dec(0)),
    })));
    // Installation (phase 5): the date is needed when every item is in stock; short or bought-to-order items wait for stock.
    const allInStock = !shortfall && !order.lines.some((l) => l.isBuyToOrder);
    const dateLater = Boolean((await this.prisma.salSetting.findUnique({ where: { tenantId: ctx.tenantId }, select: { installDateLater: true } }))?.installDateLater);
    const install = releaseInstallation({ installOption: order.installOption, installDate: order.installDate ? iso(order.installDate) : null }, allInStock, dateLater);
    if (install.refusal) throw new BusinessRuleError('INSTALL_DATE_REQUIRED', install.refusal);
    // Pre-order (phase 5): with the switch on, short stock makes the whole order a pre-order.
    const preOrdersOn = Boolean((await this.prisma.salSetting.findUnique({ where: { tenantId: ctx.tenantId }, select: { preOrders: true } }))?.preOrders);
    const pre = preOrderAtRelease(preOrdersOn, shortfall);
    const now = this.clock.now();

    await this.prisma.$transaction(async (tx) => {
      // A revision goes out again under the same number; the order keeps its first release (phase 5).
      const first = !order.releasedAt;
      // Vouchers from the list (4 Dec 2026): a draft does not hold one, so its uses are counted again now, under a lock.
      await this.vouchers.checkAtRelease(tx, ctx.tenantId, order.id, order.vouchers);
      await this.bump(tx, ctx, order.id, version, {
        installAfterStock: install.afterStock, revisingSince: null, isPreOrder: pre.isPreOrder, preOrderShort: pre.note,
        status: 'RELEASED', ...(first && { releasedAt: now, releasedByCode: ctx.user.code, releasedByName: ctx.user.name }),
        ...(credit && !order.approvedAt && { creditResult: credit.check.result, creditSnapshot: credit.snapshot }),
      }, 'DRAFT');
      if (shortfall) await this.log(tx, ctx, order.id, order.docNo, 'stock_warning', `At release: ${shortfall}. Warned, not blocked (policy: stock check warns).`);
      if (pre.isPreOrder) await this.log(tx, ctx, order.id, order.docNo, 'pre_order', preOrderActivity(shortfall!));
      const bto = order.lines.filter((l) => l.isBuyToOrder);
      if (revision) {
        const changes = revision.changes.changes.length ? revision.changes.changes.join('; ') : 'No changes';
        await tx.salOrderRevision.update({ where: { id: revision.before.id }, data: { replacedAt: now, changes } });
        await this.log(tx, ctx, order.id, order.docNo, 'released', `Revision ${order.revisionNo} released by ${ctx.user.name}: ${changes} · event sales.order.released saved`);
      } else {
        await this.log(tx, ctx, order.id, order.docNo, 'released', `Released by ${ctx.user.name} · event sales.order.released saved${bto.length ? ' · Purchase drafts a PO for the buy-to-order lines' : ''}`);
      }
      await this.outbox.publish(tx, ctx, [{
        name: SAL_EVENT.ORDER_RELEASED, aggregateType: SAL_ENTITY.ORDER, aggregateId: order.id,
        payload: {
          soNo: order.docNo, revision: order.revisionNo, docDate: iso(order.docDate), branchCode: order.branchCode, customerCode: customer.code, customerName: customer.name,
          agentCode: order.agentCode, agentName: order.agentName, salesGroup: order.salesGroup,
          contactName: order.contactName, contactPhone: order.contactPhone, deliveryAddress: order.deliveryAddress, deliveryPostcode: order.deliveryPostcode, deliveryState: order.deliveryState,
          total: toMoney(order.total), deliveryWantedBy: order.deliveryWantedBy ? iso(order.deliveryWantedBy) : null, warehouseCode: order.warehouseCode,
          salesType: order.salesTypeCode, deliveryArea: order.deliveryArea,
          lines: order.lines.map((l) => ({ lineNo: l.lineNo, itemCode: l.itemCode, uomCode: l.uomCode, qty: toQty(l.orderedQty), isBuyToOrder: l.isBuyToOrder, lineKind: l.lineKind, packageCode: l.packageCode })),
          preOrder: pre.isPreOrder,
          installation: order.installOption
            ? { option: order.installOption, preferredDate: order.installDate ? iso(order.installDate) : null, preferredDate2: order.installDate2 ? iso(order.installDate2) : null, period: order.installPeriod, period2: order.installPeriod2, afterStock: install.afterStock, siteType: order.siteType, category: order.jobCategory, technicianGroup: order.technicianGroup }
            : null,
          vouchers: order.vouchers.map((v) => ({ voucherNo: v.voucherNo, amount: toMoney(v.amount), taxCode: v.taxCode, taxAmount: toMoney(v.taxAmount), kind: v.kind, packageCode: v.packageCode })),
        },
      }]);
    });
    return this.query.detail(ctx, id);
  }

  // ── Revisions (phase 5) ───────────────────────────────────────────────────

  /**
   * Starts the next revision of a released order: the order as it is is kept read-only, and the order goes back to
   * draft under the same number, with the reason. It is changed with the usual form and released again.
   */
  async revise(ctx: RequestContext, id: string, dto: ReviseOrderDto) {
    const order = await this.query.load(ctx.tenantId, id);
    const check = order.status === 'RELEASED' ? await this.query.reviseCheck(ctx.tenantId, order) : null;
    if (check) throw new BusinessRuleError(check.code, check.message);
    this.require(await this.actionsFor(ctx, order), 'revise', order.status === 'RELEASED' ? 'You cannot revise sales orders.' : `Only a released order with nothing delivered can be revised.`);
    const reason = dto.reason.trim();
    const next = order.revisionNo + 1;
    await this.prisma.$transaction(async (tx) => {
      await tx.salOrderRevision.create({
        data: {
          tenantId: ctx.tenantId, salesOrderId: order.id, revisionNo: order.revisionNo, snapshot: snapshotOf(order) as unknown as Prisma.InputJsonValue,
          reason, revisedBy: ctx.user.name, revisedAt: this.clock.now(),
        },
      });
      const r = await tx.salSalesOrder.updateMany({
        where: { id: order.id, tenantId: ctx.tenantId, version: dto.version, status: 'RELEASED' },
        data: {
          status: 'DRAFT', revisionNo: next, revisingSince: this.clock.now(), reviseReason: reason, approvedAt: null, approvalRequired: false,
          version: { increment: 1 }, updatedBy: ctx.user.code,
        },
      });
      if (r.count === 0) throw new StaleVersionError();
      await this.log(tx, ctx, order.id, order.docNo, 'revised', `Revision ${next} started by ${ctx.user.name}; revision ${order.revisionNo} is kept. The order is back in draft until it is released again.`, reason);
    });
    return this.query.detail(ctx, id);
  }

  /** Drops the revision in draft: the order goes back to the revision before, as it was released. */
  async discardRevision(ctx: RequestContext, id: string, version: number) {
    const order = await this.query.load(ctx.tenantId, id);
    this.require(await this.actionsFor(ctx, order), 'discardRevision', order.status === 'PENDING_APPROVAL' ? `${order.docNo} is waiting for approval and is locked.` : `${order.docNo} is not being revised.`);
    const before = await this.prisma.salOrderRevision.findFirstOrThrow({ where: { tenantId: ctx.tenantId, salesOrderId: order.id, revisionNo: order.revisionNo - 1 } });
    const snap = before.snapshot as unknown as RevisionSnapshot;
    await this.prisma.$transaction(async (tx) => {
      await this.bump(tx, ctx, order.id, version, {
        ...headerData(snap), status: 'RELEASED', revisionNo: before.revisionNo, revisingSince: null, reviseReason: null,
      }, 'DRAFT');
      await tx.salSalesOrderLine.deleteMany({ where: { salesOrderId: order.id } });
      await tx.salOrderVoucher.deleteMany({ where: { salesOrderId: order.id } });
      await tx.salSalesOrderLine.createMany({ data: snap.lines.map((l) => ({ ...l, salesOrderId: order.id })) as Prisma.SalSalesOrderLineCreateManyInput[] });
      if (snap.vouchers.length) await tx.salOrderVoucher.createMany({ data: snap.vouchers.map((v) => ({ ...v, salesOrderId: order.id })) as Prisma.SalOrderVoucherCreateManyInput[] });
      await tx.salOrderRevision.delete({ where: { id: before.id } });
      await this.approvals.cancelPending(tx, ctx, SAL_ENTITY.ORDER, order.id);
      await this.log(tx, ctx, order.id, order.docNo, 'revision_discarded', `Revision ${order.revisionNo} discarded by ${ctx.user.name}; back to revision ${before.revisionNo} as it was released`);
    });
    return this.query.detail(ctx, id);
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  /**
   * The installation option, preferred date, and the delivery address's postcode and state the order keeps (phase 5):
   * only when the company asks for them.
   */
  private async installation(
    tenantId: string,
    docDate: string,
    input: { option?: string | null; date?: string | null; postcode?: string | null; state?: string | null; siteType?: string | null; jobCategory?: string | null },
    current: { option: string | null; date: string | null; postcode: string | null; state: string | null; siteType: string | null; jobCategory: string | null } | null = null,
  ) {
    const setting = await this.prisma.salSetting.findUnique({ where: { tenantId }, select: { askInstallation: true } });
    const asked = Boolean(setting?.askInstallation);
    const fields = installationFields(asked, input, current);
    const errors = installationErrors(fields, docDate);
    if (errors.length) throw new ValidationFailedError(errors);
    return { ...fields, ...deliveryAreaFields(asked, input, current), ...siteTypeField(asked, fields.installOption, input, current), ...jobCategoryField(asked, fields.installOption, input, current) };
  }

  /** The Sales Flow switch *Field sales order form* (1 Dec 2026). */
  private async fieldOrderForm(tenantId: string): Promise<boolean> {
    return Boolean((await this.prisma.salSetting.findUnique({ where: { tenantId }, select: { fieldOrderForm: true } }))?.fieldOrderForm);
  }

  /** Who installs, delivers or hands over (7 Dec 2026): one of Core's technician groups of the order's option, on an order with a package (28 Dec 2026); unchanged once the installer is booked. */
  private async technicianGroupFor(tenantId: string, installOption: string | null, hasPackage: boolean, sent: string | null | undefined, current: { group: string | null; text: string | null }, booked: boolean) {
    const groups = asksTechnicianGroup(installOption, hasPackage) && (sent || current.group) ? await this.masterData.listTechnicianGroups(tenantId) : [];
    const picked = pickTechnicianGroup(installOption, hasPackage, sent, current, groups, booked);
    if (picked.error) throw ValidationFailedError.field('technicianGroup', picked.error);
    return { group: picked.group, text: picked.text };
  }

  /** Whether orders of this sales type pick the fair they were sold at (7 Dec 2026). */
  private async asksFair(tenantId: string, typeCode: string | null): Promise<boolean> {
    if (!typeCode) return false;
    return Boolean((await this.prisma.salSalesType.findFirst({ where: { tenantId, code: typeCode }, select: { asksFair: true } }))?.asksFair);
  }

  /**
   * The order as gift events see it (8 Dec 2026): whether the company has a sales type that asks for a fair, whether
   * this order's type is one, and the fair picked. Each event says whether it is for Fair orders, the others, or all.
   */
  private async orderKind(tenantId: string, typeCode: string | null, fairCode: string | null): Promise<OrderKind> {
    const fairTypes = await this.prisma.salSalesType.findMany({ where: { tenantId, asksFair: true }, select: { code: true } });
    return { fairTypes: fairTypes.length > 0, isFair: typeCode !== null && fairTypes.some((t) => t.code === typeCode), fairCode };
  }

  /**
   * Gifts given once on the order amount (8 Dec 2026): of the events for this order running on its date, those with
   * the highest amount the order reaches give their gifts as free lines, unless the customer does not take them (with
   * why). They change no total. A gift in another unit than Sales sells it is a Core problem, said so.
   */
  private async amountGiftLines(
    ctx: RequestContext, customer: MdCustomer, branchCode: string, docDate: string, kind: OrderKind,
    lines: (AmountLine & { taxCode?: string })[], money: { total: Prisma.Decimal.Value; vouchers: AmountVoucher[] }, declinedSent: { code: string; reason?: string | null }[],
  ) {
    const none = { lines: [] as Awaited<ReturnType<OrdersService['buildLines']>>['lines'], declined: [] as DeclinedGift[], anyBuyToOrder: false };
    const events = amountEventsFor(kind, await this.masterData.listRunningGiftEvents(ctx.tenantId, docDate));
    if (!events.length) return none;
    const { reached } = amountGifts(events, (e) => amountBase(e, lines, money.vouchers, money.total));
    const { declined, errors } = declinedAmountGifts(declinedSent, reached);
    if (errors.length) throw new ValidationFailedError(errors);
    const wanted = reached.filter((e) => !declined.some((d) => d.code === e.code)).flatMap((e) => e.gifts.map((g) => ({ e, g })));
    if (!wanted.length) return { ...none, declined };
    const items = await this.masterData.findItems(ctx.tenantId, [...new Set(wanted.map((w) => w.g.itemCode))]);
    const problems: FieldError[] = [];
    for (const w of wanted) {
      const unit = items.find((i) => i.code === w.g.itemCode)?.salesUomCode;
      if (unit && unit !== w.g.uomCode) problems.push({ field: 'lines', message: `${w.e.code} gives ${w.g.itemCode} in ${w.g.uomCode}, but Sales sells ${w.g.itemCode} in ${unit}. Change the gift event in Core.` });
    }
    if (problems.length) throw new ValidationFailedError(problems);
    const fallbackTax = lines.find((l) => l.taxCode)?.taxCode;
    let built: Awaited<ReturnType<SalesDocumentLines['buildLines']>>;
    try {
      built = await this.docs.buildLines(ctx, customer, branchCode, docDate, wanted.map((w) => ({ itemCode: w.g.itemCode, qty: w.g.qty, unitPrice: '0' })), 'EXCLUSIVE', wanted.map((w) => {
        const item = items.find((i) => i.code === w.g.itemCode);
        return { gift: true, listPrice: null, taxCode: item?.salesTaxCode ?? item?.purchaseTaxCode ?? fallbackTax };
      }));
    } catch (error) {
      if (!(error instanceof ValidationFailedError)) throw error;
      const body = error.getResponse() as { errors: FieldError[] };
      throw new ValidationFailedError(body.errors.map((x) => {
        const w = wanted[Number(/^lines\[(\d+)\]/.exec(x.field)?.[1] ?? 0)]!;
        return { field: 'lines', message: `${w.e.name} (${w.e.code}) gives ${w.g.itemCode}: ${x.message}` };
      }));
    }
    return {
      lines: built.lines.map((l, i) => ({ ...l, ...ITEM_META, lineKind: 'GIFT' as const, giftEventCode: wanted[i]!.e.code, giftEventName: wanted[i]!.e.name })),
      declined,
      anyBuyToOrder: built.anyBuyToOrder,
    };
  }

  /** The fair the order keeps after a save (7 Dec 2026): one open on its date, or the one it already has. */
  private async fairFor(tenantId: string, docDate: string, typeCode: string | null, sent: string | null | undefined, current: { code: string; name: string } | null) {
    const asks = await this.asksFair(tenantId, typeCode);
    const open = asks && sent ? await this.masterData.listOpenFairs(tenantId, docDate) : [];
    const { fair, error } = pickFair(asks, sent, current, open, docDate);
    if (error) throw ValidationFailedError.field('fairEventCode', error);
    return fair;
  }

  /** The codes of the company's active Sales Types (1 Dec 2026); none kept: no type is asked. */
  private async activeSalesTypes(tenantId: string): Promise<string[]> {
    return (await this.prisma.salSalesType.findMany({ where: { tenantId, isActive: true }, select: { code: true } })).map((t) => t.code);
  }

  /**
   * The second preferred date, the delivery area and the sales type (1 Dec 2026). Left out on a save, each stays; empty
   * clears it. The area is one of Core's areas; the type one the company keeps (one the order already has may stay).
   */
  /**
   * Core's postcode list (7 Dec 2026): a delivery postcode it has fills in the delivery state and area, whatever was
   * typed for them, so the area the installers are planned by follows the address. A postcode it does not have keeps
   * what was typed.
   */
  private async postcodeFills(tenantId: string, dto: { deliveryPostcode?: string | null; deliveryState?: string | null; deliveryArea?: string | null }): Promise<void> {
    const typed = dto.deliveryPostcode?.trim();
    if (!typed) return;
    const found = await this.masterData.findPostcode(tenantId, typed);
    if (!found) return;
    dto.deliveryState = found.state;
    dto.deliveryArea = found.area;
  }

  private async orderExtras(
    tenantId: string,
    docDate: string,
    install: { installOption: string | null; installDate: string | null },
    input: { installDate2?: string | null; installPeriod?: string | null; installPeriod2?: string | null; deliveryArea?: string | null; salesTypeCode?: string | null },
    current: { installDate2: string | null; installPeriod: string | null; installPeriod2: string | null; deliveryArea: string | null; salesTypeCode: string | null } | null,
  ) {
    const pick = (sent: string | null | undefined, kept: string | null | undefined) => (sent === undefined ? (kept ?? null) : sent || null);
    const installDate2 = install.installOption === 'INSTALLATION' ? pick(input.installDate2, current?.installDate2) : null;
    const deliveryArea = pick(input.deliveryArea === undefined ? undefined : (input.deliveryArea?.trim() ?? null), current?.deliveryArea);
    const salesTypeCode = pick(input.salesTypeCode === undefined ? undefined : (input.salesTypeCode?.trim().toUpperCase() ?? null), current?.salesTypeCode);
    const installing = install.installOption === 'INSTALLATION';
    const installPeriod = installing && install.installDate ? pick(input.installPeriod, current?.installPeriod) : null;
    const installPeriod2 = installing && installDate2 ? pick(input.installPeriod2, current?.installPeriod2) : null;
    const errors = [
      ...secondDateErrors({ installOption: install.installOption, date1: install.installDate, date2: installDate2, docDate }),
      ...periodErrors({ installOption: install.installOption, date1: install.installDate, period1: input.installPeriod || null, date2: installDate2, period2: input.installPeriod2 || null }),
    ];
    if (deliveryArea && deliveryArea !== current?.deliveryArea && !(await this.masterData.listAreas(tenantId)).includes(deliveryArea)) {
      errors.push({ field: 'deliveryArea', message: 'Pick the delivery area from the list.' });
    }
    if (salesTypeCode && salesTypeCode !== current?.salesTypeCode && !(await this.activeSalesTypes(tenantId)).includes(salesTypeCode)) {
      errors.push({ field: 'salesTypeCode', message: 'Pick the sales type from the list.' });
    }
    if (errors.length) throw new ValidationFailedError(errors);
    return { installDate2, installPeriod, installPeriod2, deliveryArea, salesTypeCode };
  }

  /** Prices the order's vouchers against its lines and works out the totals with them (phase 5, F1 part 4). */
  private async withVouchers(tenantId: string, lines: TaxedLine[], input: VoucherInput[]) {
    const [taxes, setting] = await Promise.all([
      this.masterData.listTaxCodes(tenantId),
      this.prisma.salSetting.findUnique({ where: { tenantId }, select: { roundTo5Sen: true } }),
    ]);
    const { vouchers, errors } = priceVouchers(input, lines, new Map(taxes.map((t) => [t.code, t.name])));
    if (errors.length) throw new ValidationFailedError(errors);
    return { vouchers, totals: totalsWithVouchers(lines, vouchers, setting?.roundTo5Sen ?? true) };
  }


  /**
   * The order's lines from what the form sent: item lines as they are, packages as their items and free gifts
   * (phase 5). Errors point at the line the user typed.
   */
  private async buildLines(ctx: RequestContext, customer: MdCustomer, branchCode: string, docDate: string, entered: EnteredLine[], kept: PricedLine[] = [], kind?: OrderKind) {
    const expanded = await this.packages.expand(ctx.tenantId, docDate, entered, kind);
    try {
      const built = await this.docs.buildLines(ctx, customer, branchCode, docDate, expanded.input, 'EXCLUSIVE', expanded.options);
      const lines = built.lines.map((l, i) => ({ ...l, ...expanded.meta[i]! }));
      // Fixed prices (phase 5): the price list's, or what the line had already.
      const errors = (await this.priceRules.load(ctx.tenantId)).fixed ? fixedPriceErrors(lines, kept) : [];
      if (errors.length) throw new ValidationFailedError(errors);
      return { ...built, lines };
    } catch (error) {
      if (!(error instanceof ValidationFailedError)) throw error;
      const body = error.getResponse() as { message: string; errors: { field: string; message: string }[] };
      throw new ValidationFailedError(toEnteredLine(body.errors, expanded.origin), body.message);
    }
  }


  /**
   * Emails a released order to the customer (3 Dec 2026, the client's feedback): the Order confirmation template, from
   * the company's address for orders (Configuration › Email Sending). Logged until the mail service is connected.
   */
  async email(ctx: RequestContext, id: string) {
    const order = await this.query.load(ctx.tenantId, id);
    this.require(await this.actionsFor(ctx, order), 'email', 'Release the order before emailing it.');
    const customer = await this.masterData.findCustomer(ctx.tenantId, order.customerCode);
    if (!customer?.email) throw new BusinessRuleError('NO_EMAIL', `${order.customerName} has no email address in Master Data.`);
    const agent = await this.masterData.findUserByCode(ctx.tenantId, order.agentCode);
    const sent = await this.prisma.$transaction(async (tx) => {
      const r = await this.mail.send(tx, ctx, {
        templateKey: 'ORDER_CONFIRMATION', entityType: SAL_ENTITY.ORDER, entityId: order.id, docNo: order.docNo, to: customer.email!, agentEmail: agent?.email, branchCode: order.branchCode,
        vars: { 'contact.name': order.contactName ?? customer.name, 'document.number': order.docNo, 'document.total': toMoney(order.total), 'document.customer_ref': order.customerPoRef ?? '—', 'agent.name': order.agentName, 'agent.phone': '' },
      });
      if (!r) throw new BusinessRuleError('TEMPLATE_OFF', 'The Order confirmation email is switched off in Email Templates.');
      await this.log(tx, ctx, order.id, order.docNo, 'emailed', `Emailed to ${customer.email}${r.from ? ` from ${r.from}` : ''}`);
      return r;
    });
    return { sentTo: customer.email, from: sent.from };
  }

  private async actionsFor(ctx: RequestContext, order: OrderWithLines) {
    return this.query.actionsWithRevision(ctx, order, await this.query.liveCredit(ctx, order), (await this.query.priceCheck(ctx.tenantId, order)).needs);
  }

  private require(actions: OrderAction[], action: OrderAction, message: string) {
    if (!actions.includes(action)) throw new BusinessRuleError('ACTION_NOT_ALLOWED', message);
  }

  /** Optimistic lock + status guard: refuses if someone else changed the order meanwhile. */
  private async bump(tx: Tx, ctx: RequestContext, id: string, version: number, data: Prisma.SalSalesOrderUpdateManyMutationInput, status?: 'DRAFT') {
    const result = await tx.salSalesOrder.updateMany({
      where: { id, tenantId: ctx.tenantId, version, ...(status && { status }) },
      data: { ...data, version: { increment: 1 }, updatedBy: ctx.user.code },
    });
    if (result.count === 0) throw new StaleVersionError();
  }

  private log(tx: Tx, ctx: RequestContext, id: string, docNo: string, action: string, message: string, comment?: string | null, afterMs = 0) {
    return this.activity.log(tx, ctx, { entityType: SAL_ENTITY.ORDER, entityId: id, docNo, action, message, comment: comment ?? null, afterMs });
  }
}
