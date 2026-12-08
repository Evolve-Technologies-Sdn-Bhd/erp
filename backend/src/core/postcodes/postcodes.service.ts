import { Injectable } from '@nestjs/common';
import { ActivityService } from '../../platform/activity/activity.service';
import { PermissionRegistry } from '../../platform/context/permission.registry';
import type { RequestContext } from '../../platform/context/request-context';
import { NotFoundError, ValidationFailedError } from '../../platform/http/errors';
import { normalPostcode, stateName, MY_STATES } from '../../platform/address/address';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { CORE_ENTITY, CORE_EVENT } from '../core.constants';
import { CoreRecordsService } from '../shared/core-records.service';
import { CORE_PERMISSIONS as P } from '../core.permissions';
import { readXlsxSheets } from '../imports/import-templates.service';
import type { ImportFile } from '../imports/imports.service';
import type { PostcodeListQueryDto, PostcodeRowDto } from './dto/postcode.dto';
import { locationText, planPostcodes, postcodeAnswer, readSheets, rowErrors } from './postcodes.rules';

const MAX_FILE = 8 * 1024 * 1024;
const MAX_ROWS = 20_000;

/**
 * C26 · Postcodes (7 Dec 2026): the company's postcode list, a postcode's state and area. Loaded from the company's
 * workbook (every sheet), and kept row by row on the page. A load adds and updates; it never removes a postcode the
 * file leaves out (remove it on the page). Every change is one activity line on the company.
 */
@Injectable()
export class PostcodesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly permissions: PermissionRegistry,
    private readonly records: CoreRecordsService,
  ) {}

  private areas(tenantId: string) {
    return this.prisma.mdmArea.findMany({ where: { tenantId }, orderBy: { name: 'asc' }, select: { name: true, isActive: true, code: true } });
  }

  async list(ctx: RequestContext, q: PostcodeListQueryDto) {
    const tenantId = ctx.tenantId;
    const words = (q.q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 5);
    const where = {
      tenantId,
      ...(q.area && { areaName: q.area }),
      AND: words.map((w) => ({ OR: [{ postcode: { startsWith: normalPostcode(w) ?? w } }, { location: { contains: w } }, { state: { contains: w } }, { areaName: { contains: w } }] })),
    };
    const [items, total, byArea, areas] = await Promise.all([
      this.prisma.mdmPostcode.findMany({ where, orderBy: [{ postcode: 'asc' }, { location: 'asc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.mdmPostcode.count({ where }),
      this.prisma.mdmPostcode.groupBy({ by: ['areaName'], where: { tenantId }, _count: { _all: true } }),
      this.areas(tenantId),
    ]);
    return {
      items: items.map((p) => ({ id: p.id, postcode: p.postcode, location: p.location, state: p.state, areaName: p.areaName })),
      total,
      page: q.page,
      pageSize: q.pageSize,
      areas: areas.map((a) => ({ name: a.name, isActive: a.isActive, postcodes: byArea.find((b) => b.areaName === a.name)?._count._all ?? 0 })),
      states: MY_STATES,
      allowedActions: this.permissions.has(ctx.user.roles, P.REFERENCE_EDIT) ? ['edit', 'import'] : [],
    };
  }

  /** A postcode's state, area and place names, or null when the list does not have it. */
  async lookup(tenantId: string, typed: string) {
    const postcode = normalPostcode(typed);
    if (!postcode || typed.trim().length !== 5) return null;
    const rows = await this.prisma.mdmPostcode.findMany({ where: { tenantId, postcode }, select: { location: true, state: true, areaName: true } });
    return postcodeAnswer(postcode, rows);
  }

  /**
   * Check reads the workbook and saves nothing; Load saves the rows that pass, in one go. Areas the file names that
   * are not on the Areas list yet are added first (7 Dec 2026), with their short code where the name can be one.
   */
  async importFile(ctx: RequestContext, file: ImportFile | undefined, load: boolean) {
    const tenantId = ctx.tenantId;
    if (!file) throw ValidationFailedError.field('file', 'Upload the postcode workbook (.xlsx).');
    if (!/\.xlsx$/i.test(file.originalname)) throw ValidationFailedError.field('file', 'Upload the postcode workbook as .xlsx.');
    if (file.size > MAX_FILE) throw ValidationFailedError.field('file', 'The file is larger than 8 MB.');
    let sheets: { name: string; rows: string[][] }[];
    try {
      sheets = await readXlsxSheets(file.buffer);
    } catch {
      throw ValidationFailedError.field('file', 'The file could not be read as an Excel workbook. Save it again in Excel as .xlsx.');
    }
    const { rows, skipped } = readSheets(sheets);
    if (!rows.length) throw ValidationFailedError.field('file', 'No sheet has the columns Postal Code, Location, State and Warehouse Code (or Area).');
    if (rows.length > MAX_ROWS) throw ValidationFailedError.field('file', `The file has ${rows.length.toLocaleString('en-MY')} rows. Load at most ${MAX_ROWS.toLocaleString('en-MY')}.`);
    const { ok, problems, newAreas } = planPostcodes(rows, await this.areas(tenantId));

    const existing = await this.prisma.mdmPostcode.findMany({ where: { tenantId }, select: { id: true, postcode: true, location: true, state: true, areaName: true } });
    const byKey = new Map(existing.map((e) => [`${e.postcode}|${e.location}`, e]));
    // A postcode already kept in another area: the file moves it, every place name of it.
    const added = ok.filter((r) => !byKey.has(`${r.postcode}|${r.location}`));
    const changed = ok.filter((r) => {
      const e = byKey.get(`${r.postcode}|${r.location}`);
      return e && (e.state !== r.state || e.areaName !== r.areaName);
    });
    const counts = { rows: rows.length, ready: ok.length, added: added.length, updated: changed.length, unchanged: ok.length - added.length - changed.length, problems: problems.length };
    const answer = { counts, problems: problems.slice(0, 200), skippedSheets: skipped, sheets: sheets.map((s) => s.name), newAreas, loaded: false };
    if (!load || (!added.length && !changed.length && !newAreas.length)) return answer;

    await this.prisma.$transaction(
      async (tx) => {
        // The areas first: the postcodes name them. Each is logged and published like one added on the Areas list.
        for (const a of newAreas) {
          const row = await tx.mdmArea.create({ data: { tenantId, name: a.name, code: a.code, createdBy: ctx.user.code, updatedBy: ctx.user.code } });
          await this.records.record(tx, ctx, {
            entityType: CORE_ENTITY.REFERENCE, entityId: row.id, code: row.name, action: 'created',
            message: `Area “${row.name}” added with the postcodes from ${file.originalname}${a.code ? `, short code ${a.code}` : '; give it a short code'}`,
            changes: [{ field: 'name', label: 'Name', from: null, to: row.name }, ...(a.code ? [{ field: 'code', label: 'Short code', from: null, to: a.code }] : [])],
            event: CORE_EVENT.REFERENCE_UPDATED,
            snapshot: { list: 'areas', name: row.name, code: a.code, isActive: true },
            extra: { list: 'areas', created: true },
          });
        }
        for (let i = 0; i < added.length; i += 500) {
          await tx.mdmPostcode.createMany({ data: added.slice(i, i + 500).map((r) => ({ tenantId, ...r, createdBy: ctx.user.code, updatedBy: ctx.user.code })), skipDuplicates: true });
        }
        for (const r of changed) {
          await tx.mdmPostcode.update({ where: { tenantId_postcode_location: { tenantId, postcode: r.postcode, location: r.location } }, data: { state: r.state, areaName: r.areaName, updatedBy: ctx.user.code } });
        }
        // A postcode moved to another area moves with all its place names, so it stays in one area.
        const moved = [...new Set(changed.map((r) => r.postcode))];
        for (const postcode of moved) {
          const area = changed.find((r) => r.postcode === postcode)!.areaName;
          await tx.mdmPostcode.updateMany({ where: { tenantId, postcode, NOT: { areaName: area } }, data: { areaName: area, updatedBy: ctx.user.code } });
        }
        await this.activity.log(tx, ctx, {
          entityType: CORE_ENTITY.POSTCODES, entityId: tenantId, docNo: 'postcodes', action: 'imported',
          message: `Postcodes loaded from ${file.originalname}: ${added.length} added, ${changed.length} updated${newAreas.length ? `, ${newAreas.length} area${newAreas.length === 1 ? '' : 's'} added` : ''}${problems.length ? `, ${problems.length} rows with a problem left out` : ''}`,
        });
      },
      { timeout: 60_000 },
    );
    return { ...answer, loaded: true };
  }

  async create(ctx: RequestContext, dto: PostcodeRowDto) {
    const row = await this.checked(ctx, dto, null);
    const exists = await this.prisma.mdmPostcode.findUnique({ where: { tenantId_postcode_location: { tenantId: ctx.tenantId, postcode: row.postcode, location: row.location } } });
    if (exists) throw ValidationFailedError.field('location', `${row.postcode} ${row.location} is already on the list.`);
    await this.prisma.$transaction(async (tx) => {
      await tx.mdmPostcode.create({ data: { tenantId: ctx.tenantId, ...row, createdBy: ctx.user.code, updatedBy: ctx.user.code } });
      await this.log(tx, ctx, 'added', `Postcode ${row.postcode} ${row.location} added (${row.state}, area ${row.areaName})`);
    });
    return { saved: true };
  }

  async update(ctx: RequestContext, id: string, dto: PostcodeRowDto) {
    const before = await this.load(ctx, id);
    const row = await this.checked(ctx, dto, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.mdmPostcode.update({ where: { id }, data: { ...row, updatedBy: ctx.user.code } });
      await this.log(tx, ctx, 'updated', `Postcode ${before.postcode} ${before.location} changed to ${row.postcode} ${row.location} (${row.state}, area ${row.areaName})`);
    });
    return { saved: true };
  }

  async remove(ctx: RequestContext, id: string) {
    const before = await this.load(ctx, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.mdmPostcode.delete({ where: { id } });
      await this.log(tx, ctx, 'deleted', `Postcode ${before.postcode} ${before.location} removed`);
    });
    return { deleted: true };
  }

  private async load(ctx: RequestContext, id: string) {
    const row = await this.prisma.mdmPostcode.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!row) throw new NotFoundError('Postcode');
    return row;
  }

  /** The row as kept, after the page's rules: one area per postcode, a state of Malaysia, an area on the list. */
  private async checked(ctx: RequestContext, dto: PostcodeRowDto, id: string | null) {
    const postcode = normalPostcode(dto.postcode) ?? dto.postcode;
    const other = await this.prisma.mdmPostcode.findFirst({ where: { tenantId: ctx.tenantId, postcode, ...(id && { NOT: { id } }) }, select: { areaName: true } });
    const errors = rowErrors(dto, await this.areas(ctx.tenantId), other?.areaName ?? null);
    if (errors.length) throw new ValidationFailedError(errors);
    return { postcode, location: locationText(dto.location), state: stateName(dto.state)!, areaName: dto.areaName };
  }

  private log(tx: Parameters<ActivityService['log']>[0], ctx: RequestContext, action: string, message: string) {
    return this.activity.log(tx, ctx, { entityType: CORE_ENTITY.POSTCODES, entityId: ctx.tenantId, docNo: 'postcodes', action, message });
  }
}
