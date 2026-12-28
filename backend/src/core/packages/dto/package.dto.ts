import { Transform, Type } from 'class-transformer';
import { ListQueryDto } from '../../../platform/http/list-query.dto';
import { IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { GIFT_RULES, MAX_GIFT_CHOOSE, PACKAGE_CODE, type GiftRule } from '../packages.rules';

const MONEY = /^\d{1,14}(\.\d{1,2})?$/;
const QTY = /^\d{1,14}(\.\d{1,4})?$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

/** One item of the package, or one gift: the item, how many, in which unit. */
export class PackageLineDto {
  @IsString()
  @IsNotEmpty({ message: 'Pick the item.' })
  @MaxLength(30)
  itemCode!: string;

  @Transform(trimmed)
  @Matches(QTY, { message: 'The quantity must be a number with up to 4 decimals.' })
  qty!: string;

  @IsString()
  @IsNotEmpty({ message: 'Pick the unit.' })
  @MaxLength(10)
  uomCode!: string;

  /** Package items only (30 Nov 2026): the warranty in months when sold in this package. Empty: the item's own warranty. */
  @IsOptional()
  @Transform(({ value }) => (value === '' || value === null || value === undefined ? null : Number(value)))
  @IsInt({ message: 'Warranty is a whole number of months.' })
  @Min(1, { message: 'Warranty is 1 to 240 months.' })
  @Max(240, { message: 'Warranty is 1 to 240 months.' })
  warrantyMonths?: number | null;
}

/** What the package form (C16) saves. */
class PackageFieldsDto {
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty({ message: 'Give the package the name customers see.' })
  @MaxLength(100)
  name!: string;

  @IsString()
  @IsNotEmpty({ message: 'Pick the unit the package is sold in.' })
  @MaxLength(10)
  uomCode!: string;

  @IsString()
  @IsNotEmpty({ message: 'Pick the sales tax.' })
  @MaxLength(10)
  salesTaxCode!: string;

  @IsString()
  @IsNotEmpty({ message: 'Pick the price list the items are priced from.' })
  @MaxLength(20)
  priceListCode!: string;

  @Transform(trimmed)
  @Matches(MONEY, { message: 'The package price must be an amount with up to 2 decimals.' })
  packagePrice!: string;

  @IsIn(GIFT_RULES, { message: 'Choose how the gift is given.' })
  giftRule!: GiftRule;

  /** Customer chooses: how many different gifts (7 Dec 2026). Not sent: kept as it is (1 for a new package). */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'The customer chooses a whole number of gifts.' })
  @Min(1, { message: 'The customer chooses at least 1 gift.' })
  @Max(MAX_GIFT_CHOOSE, { message: `The customer chooses at most ${MAX_GIFT_CHOOSE} gifts.` })
  giftChoose?: number;

  @Matches(DATE_ONLY, { message: 'Runs from must look like 2026-09-01.' })
  runsFrom!: string;

  @IsOptional()
  @Transform(blankToNull)
  @Matches(DATE_ONLY, { message: 'Runs until must look like 2026-12-31, or be empty for no end.' })
  runsUntil?: string | null;

  /** The tab it shows under when picking (Core › Reference lists › Package categories). Not sent: kept as it is. */
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(50)
  category?: string | null;

  /** What the package includes and its warranty terms, as customers read them. Not sent: kept as it is. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() || null : value))
  @IsString()
  @MaxLength(4000, { message: 'The terms can be up to 4,000 characters.' })
  terms?: string | null;

  /** A picture uploaded first (POST /attachments), or null to take it off. Not sent: kept as it is. */
  @IsOptional()
  @IsUUID('all', { message: 'Upload the picture again.' })
  pictureId?: string | null;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PackageLineDto)
  items!: PackageLineDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PackageLineDto)
  gifts!: PackageLineDto[];
}

export class CreatePackageDto extends PackageFieldsDto {
  @Transform(upper)
  @Matches(PACKAGE_CODE, { message: 'The code is 1 to 40 characters, with no space at the start or end.' })
  code!: string;

  /** Duplicate (28 Dec 2026): the package this one was copied from, named in its activity. */
  @IsOptional()
  @Transform(upper)
  @Matches(PACKAGE_CODE, { message: 'Pick the package it was copied from.' })
  copiedFrom?: string;
}

export class UpdatePackageDto extends PackageFieldsDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version!: number;
}

export class PackageVersionDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version!: number;
}

/** C15's list: the usual filters, and the package category (28 Dec 2026); "-" is the packages with no category. */
export class PackageListQueryDto extends ListQueryDto {
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(50)
  category?: string;
}

/** After a duplicate (28 Dec 2026): the package it was copied from, and the gift events and vouchers to add the copy to. */
export class CarryOverDto {
  @Transform(upper)
  @Matches(PACKAGE_CODE, { message: 'Pick the package it was copied from.' })
  from!: string;

  @IsArray()
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  giftEvents!: string[];

  @IsArray()
  @IsString({ each: true })
  @MaxLength(30, { each: true })
  vouchers!: string[];
}

export class CarryOverQueryDto {
  @Transform(upper)
  @Matches(PACKAGE_CODE, { message: 'Pick the package it was copied from.' })
  from!: string;
}
