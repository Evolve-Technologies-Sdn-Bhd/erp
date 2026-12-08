import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, Min, ValidateNested } from 'class-validator';
import { PackageLineDto } from '../../packages/dto/package.dto';
import { PACKAGE_CODE } from '../../packages/packages.rules';
import { AMOUNT_BASIS, APPLIES_TO, GIFT_BY } from '../gift-events.rules';

const MONEY = /^\d{1,14}(\.\d{1,2})?$/;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

/** What the gift event form saves. */
class GiftEventFieldsDto {
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty({ message: 'Give the event the name shown on the order, like ADDITIONAL 500L BOTTLE.' })
  @MaxLength(100)
  name!: string;

  @Matches(DATE_ONLY, { message: 'Runs from must look like 2026-12-01.' })
  runsFrom!: string;

  @IsOptional()
  @Transform(blankToNull)
  @Matches(DATE_ONLY, { message: 'Runs until must look like 2026-12-31, or be empty for no end.' })
  runsUntil?: string | null;

  /** The last day an order can still pick it as its fair (7 Dec 2026); empty: until Runs until. */
  @IsOptional()
  @Transform(blankToNull)
  @Matches(DATE_ONLY, { message: 'Valid until must look like 2026-12-31, or be empty.' })
  validUntil?: string | null;

  @IsBoolean()
  allPackages!: boolean;

  /** With each package set (the default), or once when the order reaches minAmount (8 Dec 2026). */
  @IsOptional()
  @Transform(upper)
  @IsIn(GIFT_BY, { message: 'Gives the gift must be With each package set or When the order reaches an amount.' })
  giftBy?: string;

  /** Fair orders (the default), the other orders, or all orders (8 Dec 2026). */
  @IsOptional()
  @Transform(upper)
  @IsIn(APPLIES_TO, { message: 'For must be Fair orders, Other orders or All orders.' })
  appliesTo?: string;

  @IsOptional()
  @Transform(blankToNull)
  @Matches(MONEY, { message: 'The order amount must be an amount with up to 2 decimals, like 10000.00.' })
  minAmount?: string | null;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() || null : value))
  @IsIn([...AMOUNT_BASIS, null], { message: 'The amount is before tax or with tax.' })
  amountBasis?: string | null;

  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  packageCodes!: string[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PackageLineDto)
  gifts!: PackageLineDto[];
}

export class CreateGiftEventDto extends GiftEventFieldsDto {
  @Transform(upper)
  @Matches(PACKAGE_CODE, { message: 'The code is 1 to 40 characters, with no space at the start or end.' })
  code!: string;
}

export class UpdateGiftEventDto extends GiftEventFieldsDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version!: number;
}

export class GiftEventVersionDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version!: number;
}
