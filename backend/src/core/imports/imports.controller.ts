import { Body, Controller, Get, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsIn, IsOptional } from 'class-validator';
import { CurrentContext, RequirePermission } from '../../platform/context/context.decorators';
import type { RequestContext } from '../../platform/context/request-context';
import { CORE_PERMISSIONS as P } from '../core.permissions';
import { IMPORT_KINDS, type ImportKind } from './imports.rules';
import { ImportTemplatesService } from './import-templates.service';
import { ImportsService, type ImportFile } from './imports.service';

export class ImportKindDto {
  @IsIn(IMPORT_KINDS, { message: 'Pick what to import: customers, suppliers, items or price-list prices.' })
  kind!: ImportKind;

  /** "true": customers and suppliers keep the codes in the file (a form field, so a string). */
  @IsOptional()
  @IsIn(['true', 'false'])
  keepCodes?: string;
}

/** Larger than the 2 MB a file may be, so the service can say so in words. */
const upload = FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } });

/** C14 import — /api/v1/core/imports. Multipart with "file" and "kind". Check saves nothing; Load saves the rows that pass. */
@Controller('core/imports')
export class CoreImportsController {
  constructor(
    private readonly imports: ImportsService,
    private readonly templates: ImportTemplatesService,
  ) {}

  /** The kind's template as Excel, with dropdowns filled from Core as it is now (7 Dec 2026). */
  @Get('template')
  @RequirePermission(P.VIEW)
  async template(@CurrentContext() ctx: RequestContext, @Query() dto: ImportKindDto, @Res() res: Response) {
    const file = await this.templates.template(ctx, dto.kind);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${dto.kind}-template.xlsx"`);
    res.send(file);
  }

  @Get('kinds')
  @RequirePermission(P.VIEW)
  kinds() {
    return { kinds: this.imports.kinds() };
  }

  @Post('check')
  @RequirePermission(P.IMPORT)
  @UseInterceptors(upload)
  check(@CurrentContext() ctx: RequestContext, @UploadedFile() file: ImportFile | undefined, @Body() dto: ImportKindDto) {
    return this.imports.check(ctx, dto.kind, file, { keepCodes: dto.keepCodes === 'true' });
  }

  @Post('load')
  @RequirePermission(P.IMPORT)
  @UseInterceptors(upload)
  load(@CurrentContext() ctx: RequestContext, @UploadedFile() file: ImportFile | undefined, @Body() dto: ImportKindDto) {
    return this.imports.load(ctx, dto.kind, file, { keepCodes: dto.keepCodes === 'true' });
  }
}
