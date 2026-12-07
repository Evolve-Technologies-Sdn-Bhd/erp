import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, Min, ValidateNested } from 'class-validator';
import { PackageLineDto } from '../../packages/dto/package.dto';
import { PACKAGE_CODE } from '../../packages/packages.rules';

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

  @IsBoolean()
  allPackages!: boolean;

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
