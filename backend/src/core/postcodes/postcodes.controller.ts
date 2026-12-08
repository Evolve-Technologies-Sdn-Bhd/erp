import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentContext, RequirePermission } from '../../platform/context/context.decorators';
import type { RequestContext } from '../../platform/context/request-context';
import { CORE_PERMISSIONS as P } from '../core.permissions';
import type { ImportFile } from '../imports/imports.service';
import { PostcodeImportDto, PostcodeListQueryDto, PostcodeRowDto } from './dto/postcode.dto';
import { PostcodesService } from './postcodes.service';

const upload = FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024 } });

/** C26 · Postcodes — /api/v1/core/postcodes (7 Dec 2026). */
@Controller('core/postcodes')
export class CorePostcodesController {
  constructor(private readonly postcodes: PostcodesService) {}

  @Get()
  @RequirePermission(P.VIEW)
  list(@CurrentContext() ctx: RequestContext, @Query() q: PostcodeListQueryDto) {
    return this.postcodes.list(ctx, q);
  }

  /** A postcode's state, area and place names; { found: false } when the list does not have it. */
  @Get('lookup/:postcode')
  @RequirePermission(P.VIEW)
  async lookup(@CurrentContext() ctx: RequestContext, @Param('postcode') postcode: string) {
    const found = await this.postcodes.lookup(ctx.tenantId, postcode);
    return found ? { found: true, ...found } : { found: false };
  }

  /** The company's workbook: step=check reads it and saves nothing; step=load saves the rows that pass. */
  @Post('import')
  @HttpCode(200)
  @RequirePermission(P.REFERENCE_EDIT)
  @UseInterceptors(upload)
  import(@CurrentContext() ctx: RequestContext, @UploadedFile() file: ImportFile | undefined, @Body() dto: PostcodeImportDto) {
    return this.postcodes.importFile(ctx, file, dto.step === 'load');
  }

  @Post()
  @RequirePermission(P.REFERENCE_EDIT)
  create(@CurrentContext() ctx: RequestContext, @Body() dto: PostcodeRowDto) {
    return this.postcodes.create(ctx, dto);
  }

  @Patch(':id')
  @RequirePermission(P.REFERENCE_EDIT)
  update(@CurrentContext() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PostcodeRowDto) {
    return this.postcodes.update(ctx, id, dto);
  }

  @Delete(':id')
  @RequirePermission(P.REFERENCE_EDIT)
  remove(@CurrentContext() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.postcodes.remove(ctx, id);
  }
}
