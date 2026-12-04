import { Type } from 'class-transformer';
import { IsArray, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import { ListQueryDto } from '../../platform/http/list-query.dto';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class VoucherListQueryDto extends ListQueryDto {
  /** Vouchers (S37) or cash rebates (3 Dec 2026). */
  @IsOptional()
  @IsIn(['VOUCHER', 'REBATE'])
  kind?: string;
}

/** A voucher as the list keeps it (phase 5). Checked in vouchers.rules.ts. */
export class SaveVoucherDto {
  @IsString()
  @MaxLength(30)
  voucherNo!: string;

  @IsString()
  @MaxLength(100)
  description!: string;

  @IsString()
  @MaxLength(20)
  amount!: string;

  @Matches(DATE_ONLY, { message: 'Pick the first day.' })
  validFrom!: string;

  @IsOptional()
  @Matches(/^(\d{4}-\d{2}-\d{2})?$/, { message: 'The last day must look like 2026-12-31.' })
  validUntil?: string | null;

  /** How many orders may use it; empty for no limit. */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'A whole number of 1 or more, or leave it empty for no limit.' })
  maxUses?: number | null;

  /** VOUCHER (default) or REBATE: a cash rebate (3 Dec 2026). Kept as it was on a change. */
  @IsOptional()
  @IsIn(['VOUCHER', 'REBATE'])
  kind?: string;

  /** Limited to these areas' short codes; null or left out: every area (3 Dec 2026). */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  areaCodes?: string[] | null;

  /** Limited to these branches; null or left out: every branch. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  branchCodes?: string[] | null;

  /** Only with these packages, off their price; null or left out: any order. A cash rebate needs some. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  packageCodes?: string[] | null;

  /** Needed when changing one. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version?: number;
}

export class VoucherVersionDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version!: number;
}
