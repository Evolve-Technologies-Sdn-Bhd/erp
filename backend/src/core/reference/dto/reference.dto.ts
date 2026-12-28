import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { ITEM_TYPES } from '../../items/items.rules';

import { AREA_CODE, TECHNICIAN_GROUP_KINDS, type TechnicianGroupKind } from '../reference.rules';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value);

/** One reference entry: its name, and for a credit term the days it gives. */
export class ReferenceEntryDto {
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty({ message: 'Give it a name.' })
  @MaxLength(50)
  name!: string;

  /** Credit terms only: days to pay, 0 for cash. */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Days must be a whole number.' })
  @Min(0, { message: 'Days cannot be below 0.' })
  @Max(365, { message: 'Days can be at most 365.' })
  days?: number;

  /** Areas only (3 Dec 2026): the short code document numbers carry ({AREA}: QUO-KL2026110001). Not sent: kept. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() || null : value))
  @Matches(AREA_CODE, { message: 'Use 1 to 6 capitals and digits, like KL.' })
  code?: string | null;

  /** Technician groups only (7 Dec 2026): the description printed on the sales order. Not sent: kept. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
  @IsString()
  @MaxLength(200)
  description?: string | null;

  /** Package categories only (28 Dec 2026): the order of the tabs when picking a package, lowest first. Not sent: kept. */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'The order must be a whole number.' })
  @Min(0, { message: 'The order cannot be below 0.' })
  @Max(999, { message: 'The order can be at most 999.' })
  sortOrder?: number;

  /** Technician groups only (28 Dec 2026): the order's option it is for. Not sent: kept (a new group: Installation). */
  @IsOptional()
  @IsIn([...TECHNICIAN_GROUP_KINDS], { message: 'Pick Installation, Delivery or Cash and Carry.' })
  kind?: TechnicianGroupKind;

  /** Item groups only (7 Dec 2026): what a new item of the group starts with. Not sent: kept; null: no default. */
  @IsOptional()
  @IsIn([...ITEM_TYPES, null], { message: 'Pick Stock, Non-stock, Service or Asset.' })
  defaultType?: string | null;

  @IsOptional()
  @IsBoolean()
  defaultCanBuy?: boolean | null;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() || null : value))
  @IsString()
  @MaxLength(20)
  defaultPurchaseTax?: string | null;

  @IsOptional()
  @IsBoolean()
  defaultCanSell?: boolean | null;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() || null : value))
  @IsString()
  @MaxLength(20)
  defaultSalesTax?: string | null;

  @IsOptional()
  @IsBoolean()
  defaultHasTag?: boolean | null;
}

export class UpdateReferenceEntryDto extends ReferenceEntryDto {
  @IsBoolean()
  isActive!: boolean;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  version!: number;
}

export class ReferenceVersionDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version!: number;
}
