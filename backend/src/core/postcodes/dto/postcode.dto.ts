import { Transform, Type } from 'class-transformer';
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ListQueryDto } from '../../../platform/http/list-query.dto';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class PostcodeListQueryDto extends ListQueryDto {
  /** Only this area's postcodes. */
  @IsOptional()
  @IsString()
  @MaxLength(50)
  area?: string;
}

/** One row typed on the Postcodes page (C26). */
export class PostcodeRowDto {
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty({ message: 'Type the postcode.' })
  @MaxLength(5)
  postcode!: string;

  @Transform(trimmed)
  @IsString()
  @IsNotEmpty({ message: 'Type the place name.' })
  @MaxLength(100)
  location!: string;

  @Transform(trimmed)
  @IsString()
  @IsNotEmpty({ message: 'Pick the state.' })
  @MaxLength(40)
  state!: string;

  @Transform(trimmed)
  @IsString()
  @IsNotEmpty({ message: 'Pick the area.' })
  @MaxLength(50)
  areaName!: string;
}

/** Check (saves nothing) or Load (saves the rows that pass). */
export class PostcodeImportDto {
  @IsOptional()
  @Type(() => String)
  @IsIn(['check', 'load'])
  step?: 'check' | 'load';
}
