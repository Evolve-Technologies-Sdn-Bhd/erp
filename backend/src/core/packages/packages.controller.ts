import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentContext, RequirePermission } from '../../platform/context/context.decorators';
import type { RequestContext } from '../../platform/context/request-context';
import { CORE_PERMISSIONS as P } from '../core.permissions';
import { CarryOverDto, CarryOverQueryDto, CreatePackageDto, PackageListQueryDto, PackageVersionDto, UpdatePackageDto } from './dto/package.dto';
import { PackageCopyService } from './package-copy.service';
import { PackagesQuery } from './packages.query';
import { PackagesService } from './packages.service';

/**
 * C15 packages, C16 package — /api/v1/core/packages (phase 5). A package is priced like a price list, so the same
 * permission changes it: core.price_list.edit.
 */
@Controller('core/packages')
export class CorePackagesController {
  constructor(
    private readonly query: PackagesQuery,
    private readonly packages: PackagesService,
    private readonly copies: PackageCopyService,
  ) {}

  @Get()
  @RequirePermission(P.VIEW)
  list(@CurrentContext() ctx: RequestContext, @Query() query: PackageListQueryDto) {
    return this.query.list(ctx, query);
  }

  @Post()
  @RequirePermission(P.PRICE_LIST_EDIT)
  create(@CurrentContext() ctx: RequestContext, @Body() dto: CreatePackageDto) {
    return this.packages.create(ctx, dto);
  }

  @Get(':id')
  @RequirePermission(P.VIEW)
  detail(@CurrentContext() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.query.detail(ctx, id);
  }

  @Patch(':id')
  @RequirePermission(P.PRICE_LIST_EDIT)
  update(@CurrentContext() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePackageDto) {
    return this.packages.update(ctx, id, dto);
  }

  @Post(':id/end')
  @RequirePermission(P.PRICE_LIST_EDIT)
  end(@CurrentContext() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PackageVersionDto) {
    return this.packages.end(ctx, id, dto.version);
  }

  /** Duplicate (28 Dec 2026): the code the new form starts with. Nothing is saved; the picture is copied when the copy is. */
  @Post(':id/duplicate')
  @RequirePermission(P.PRICE_LIST_EDIT)
  duplicate(@CurrentContext() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.copies.start(ctx, id);
  }

  /** After saving a copy: the gift events, vouchers and cash rebates that list the package it came from. */
  @Get(':id/carry-over')
  @RequirePermission(P.PRICE_LIST_EDIT)
  carryOverChoices(@CurrentContext() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: CarryOverQueryDto) {
    return this.copies.choices(ctx, id, q.from);
  }

  @Post(':id/carry-over')
  @RequirePermission(P.PRICE_LIST_EDIT)
  carryOver(@CurrentContext() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CarryOverDto) {
    return this.copies.carryOver(ctx, id, dto);
  }

  @Delete(':id')
  @RequirePermission(P.PRICE_LIST_EDIT)
  remove(@CurrentContext() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: PackageVersionDto) {
    return this.packages.remove(ctx, id, q.version);
  }
}
