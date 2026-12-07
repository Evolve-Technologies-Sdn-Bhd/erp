import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentContext, RequirePermission } from '../../platform/context/context.decorators';
import type { RequestContext } from '../../platform/context/request-context';
import { ListQueryDto } from '../../platform/http/list-query.dto';
import { CORE_PERMISSIONS as P } from '../core.permissions';
import { CreateGiftEventDto, GiftEventVersionDto, UpdateGiftEventDto } from './dto/gift-event.dto';
import { GiftEventsQuery } from './gift-events.query';
import { GiftEventsService } from './gift-events.service';

/** Gift events — /api/v1/core/gift-events (7 Dec 2026). Changed by core.price_list.edit, as packages are. */
@Controller('core/gift-events')
export class CoreGiftEventsController {
  constructor(
    private readonly query: GiftEventsQuery,
    private readonly events: GiftEventsService,
  ) {}

  @Get()
  @RequirePermission(P.VIEW)
  list(@CurrentContext() ctx: RequestContext, @Query() query: ListQueryDto) {
    return this.query.list(ctx, query);
  }

  @Post()
  @RequirePermission(P.PRICE_LIST_EDIT)
  create(@CurrentContext() ctx: RequestContext, @Body() dto: CreateGiftEventDto) {
    return this.events.create(ctx, dto);
  }

  @Get(':id')
  @RequirePermission(P.VIEW)
  detail(@CurrentContext() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.query.detail(ctx, id);
  }

  @Patch(':id')
  @RequirePermission(P.PRICE_LIST_EDIT)
  update(@CurrentContext() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateGiftEventDto) {
    return this.events.update(ctx, id, dto);
  }

  @Post(':id/end')
  @RequirePermission(P.PRICE_LIST_EDIT)
  end(@CurrentContext() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: GiftEventVersionDto) {
    return this.events.end(ctx, id, dto.version);
  }

  @Delete(':id')
  @RequirePermission(P.PRICE_LIST_EDIT)
  remove(@CurrentContext() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: GiftEventVersionDto) {
    return this.events.remove(ctx, id, q.version);
  }
}
