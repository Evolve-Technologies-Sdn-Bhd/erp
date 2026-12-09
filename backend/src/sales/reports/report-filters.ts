import { Inject, Injectable } from '@nestjs/common';
import { MASTER_DATA_PORT, type MasterDataPort } from '../../master-data/master-data.port';

/** What the filter row of every Sales report offers (S05): branches, sales agents and customer groups. */
export interface ReportFilterOptions {
  branches: { code: string; name: string }[];
  agents: { code: string; name: string }[];
  groups: string[];
  /** Core's active salesman groups (3 Dec 2026). */
  salesGroups: string[];
}

/**
 * The filter row the Sales reports share. Customers are read inside the person's request, so a report never offers
 * or counts a customer outside their data scope (RPT-020).
 */
@Injectable()
export class ReportFilters {
  constructor(@Inject(MASTER_DATA_PORT) private readonly masterData: MasterDataPort) {}

  /**
   * The filter row's options, and the customers of the group picked (null: no group, everyone). Only the groups and that
   * group's codes are read, never every customer (8 Dec 2026: tens of thousands brought over from an old system).
   */
  async load(tenantId: string, group?: string): Promise<{ options: ReportFilterOptions; inGroup: Set<string> | null }> {
    const [groups, users, branches, salesGroups, inGroup] = await Promise.all([
      this.masterData.listCustomerGroupsInUse(tenantId),
      this.masterData.listUsers(tenantId),
      this.masterData.listBranches(tenantId),
      this.masterData.listSalesGroups(tenantId),
      group ? this.masterData.listCustomerCodesInGroup(tenantId, group) : Promise.resolve(null),
    ]);
    return {
      inGroup: inGroup ? new Set(inGroup) : null,
      options: {
        branches: branches.map((b) => ({ code: b.code, name: b.name })),
        agents: users.filter((u) => u.roles.includes('SALES_AGENT')).map((u) => ({ code: u.code, name: u.name })),
        groups,
        salesGroups,
      },
    };
  }
}

/** "2026-09" for each date, newest first, without repeats: the months a Period filter offers. */
export function periodsOf(dates: Date[], fallback: string): string[] {
  const months = [...new Set(dates.map((d) => d.toISOString().slice(0, 7)))].sort().reverse();
  return months.length ? months : [fallback];
}

export const day = (v: string) => new Date(`${v}T00:00:00.000Z`);
export const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
