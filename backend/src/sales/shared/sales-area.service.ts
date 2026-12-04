import { Inject, Injectable } from '@nestjs/common';
import { MASTER_DATA_PORT, type MasterDataPort } from '../../master-data/master-data.port';
import { BusinessRuleError } from '../../platform/http/errors';
import { areaCodeFor, areaMissingText } from './sales-area.rules';

/** Finds the area a sales document's number carries ({AREA}, 3 Dec 2026); looked up only when the format uses it. */
@Injectable()
export class SalesAreaService {
  constructor(@Inject(MASTER_DATA_PORT) private readonly masterData: MasterDataPort) {}

  private async facts(tenantId: string, customerCode: string | null) {
    return Promise.all([this.masterData.listAreaCodes(tenantId), customerCode ? this.masterData.findCustomer(tenantId, customerCode) : Promise.resolve(null)]);
  }

  /**
   * For NumberingService: the delivery area picked on the order, else the customer's area in Core. With none, it says
   * which is missing: the customer's area, or the area's short code (4 Dec 2026).
   */
  of(tenantId: string, customerCode: string | null, deliveryArea?: string | null): () => Promise<string | null> {
    return async () => {
      const [areas, customer] = await this.facts(tenantId, customerCode);
      const code = areaCodeFor(areas, deliveryArea, customer?.area);
      if (code) return code;
      const who = customer ? `${customer.code} ${customer.name}` : 'the customer';
      throw new BusinessRuleError('AREA_NEEDED', areaMissingText(areas, deliveryArea, customer?.area, who)!);
    };
  }

  /** The order's area code for voucher limits, or null: a voucher limited by area then says so. */
  async codeOf(tenantId: string, customerCode: string | null, deliveryArea?: string | null): Promise<string | null> {
    const [areas, customer] = await this.facts(tenantId, customerCode);
    return areaCodeFor(areas, deliveryArea, customer?.area);
  }
}
