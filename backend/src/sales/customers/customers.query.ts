import { Inject, Injectable } from '@nestjs/common';
import { MASTER_DATA_PORT, type MasterDataPort } from '../../master-data/master-data.port';
import type { RequestContext } from '../../platform/context/request-context';
import { pageArgs, statusFromKey, toListResponse } from '../../platform/http/list';
import type { ListQueryDto } from '../../platform/http/list-query.dto';

const STATUSES = ['ACTIVE', 'PROSPECT', 'BLOCKED'] as const;
const STATUS_LABEL = { ACTIVE: 'Active', PROSPECT: 'Prospect', BLOCKED: 'Blocked' } as const;

/**
 * 28 Dec 2026 · "My customers" for salespeople, under `sales.view`, so a company can keep Core hidden from its agents.
 * The phone's customer list used Core's list, which needs `core.view`. Read through the port, in the person's own request:
 * a sales agent sees only their own customers (the data scope), everyone else the customers of their branches.
 */
@Injectable()
export class SalesCustomersQuery {
  constructor(@Inject(MASTER_DATA_PORT) private readonly masterData: MasterDataPort) {}

  async list(ctx: RequestContext, query: ListQueryDto) {
    const status = statusFromKey(query.status, STATUSES);
    const { skip, take } = pageArgs(query);
    const page = await this.masterData.pageCustomers(ctx.tenantId, { q: query.q, status, skip, take });
    const agents = page.items.some((c) => c.defaultAgentCode) ? new Map((await this.masterData.listUsers(ctx.tenantId)).map((u) => [u.code, u.name])) : new Map<string, string>();
    const items = page.items.map((c) => ({
      code: c.code,
      name: c.name,
      status: c.status,
      statusLabel: STATUS_LABEL[c.status],
      toComplete: c.toComplete,
      phone: c.phone,
      email: c.email,
      contactName: c.contactName,
      billingAddress: c.billingAddress,
      deliveryAddress: c.deliveryAddress,
      postcode: c.postcode,
      state: c.state,
      area: c.area,
      branchCode: c.branchCode,
      defaultAgentCode: c.defaultAgentCode,
      agentName: c.defaultAgentCode ? (agents.get(c.defaultAgentCode) ?? c.defaultAgentCode) : null,
      mine: c.defaultAgentCode !== null && c.defaultAgentCode === ctx.user.code,
      priceListCode: c.priceListCode,
      creditTermDays: c.creditTermDays,
      creditLimit: c.creditLimit,
    }));
    const { ACTIVE, PROSPECT, BLOCKED } = page.counts;
    return toListResponse(items, page.total, query, { all: ACTIVE + PROSPECT + BLOCKED, active: ACTIVE, prospect: PROSPECT, blocked: BLOCKED });
  }
}
