import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import { ListQueryDto } from '../../../platform/http/list-query.dto';
import { CREDIT_SCOPES, ENQUIRY_NO, ID_TYPES, TAX_MODES, type IdType } from '../customers.rules';

const MONEY = /^\d{1,16}(\.\d{1,2})?$/;
const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
const upperOrNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() || null : value);

export class CustomerListQueryDto extends ListQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(10)
  branch?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  category?: string;

  /** Customers by area (Customer Settings, C18). */
  @IsOptional()
  @IsString()
  @MaxLength(50)
  area?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  agent?: string;

  /** Only customers salespeople added from an order that the office has not completed yet (C01 *Needs attention*). */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  toComplete?: boolean;
}

/** Everything the customer form (C05) saves. The code comes from numbering on create and never changes. */
class CustomerFieldsDto {
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty({ message: 'Give the customer a name.' })
  @MaxLength(150)
  name!: string;

  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(50)
  category?: string | null;

  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(50)
  area?: string | null;

  /** The address's postcode (7 Dec 2026): 5 digits. With Core's postcode list it fills in the state and the area. */
  @IsOptional()
  @Transform(blankToNull)
  @Matches(/^\d{5}$/, { message: 'A postcode is 5 digits.' })
  postcode?: string | null;

  /** The address's state, as the list of states names it (7 Dec 2026). */
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(40)
  state?: string | null;

  /** Left out where the branch follows the sales agent (Customer Settings, C18); the server then fills it in. */
  @IsOptional()
  @IsString()
  @MaxLength(10)
  branchCode!: string;

  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(20)
  defaultAgentCode?: string | null;

  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(300)
  billingAddress?: string | null;

  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(300)
  deliveryAddress?: string | null;

  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(100)
  contactName?: string | null;

  @IsOptional()
  @Transform(blankToNull)
  @IsEmail({}, { message: 'Type a valid email address.' })
  @MaxLength(150)
  email?: string | null;

  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(30)
  phone?: string | null;

  @IsOptional()
  @Transform(upperOrNull)
  @Matches(/^[A-Z0-9]{5,20}$/, { message: 'A TIN is 5 to 20 capitals and digits, like C20881234050.' })
  tin?: string | null;

  @IsOptional()
  @Transform(blankToNull)
  @IsIn(ID_TYPES, { message: 'Pick BRN, NRIC, passport or army number.' })
  idType?: IdType | null;

  @IsOptional()
  @Transform(upperOrNull)
  @Matches(/^[A-Z0-9-]{4,30}$/, { message: 'An ID number is 4 to 30 capitals, digits and hyphens.' })
  idNumber?: string | null;

  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(30)
  salesTaxNo?: string | null;

  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(30)
  serviceTaxNo?: string | null;

  @IsOptional()
  @Transform(blankToNull)
  @IsEmail({}, { message: 'Type a valid email address.' })
  @MaxLength(150)
  einvoiceEmail?: string | null;

  @IsIn(TAX_MODES, { message: 'Pick Exclusive or Inclusive.' })
  taxMode!: (typeof TAX_MODES)[number];

  @Type(() => Number)
  @IsInt({ message: 'Pick the credit term.' })
  @Min(0)
  creditTermDays!: number;

  @IsOptional()
  @Transform(blankToNull)
  @Matches(MONEY, { message: 'Credit limit must be an amount like 150000.00, or empty for no limit.' })
  creditLimit?: string | null;

  @IsOptional()
  @Transform(blankToNull)
  @Matches(MONEY, { message: 'Overdue limit must be an amount like 5000.00, or empty for no limit.' })
  overdueLimit?: string | null;

  /** Empty = as Credit Control says (S29). */
  @IsOptional()
  @Transform(blankToNull)
  @IsIn(CREDIT_SCOPES, { message: 'Pick group-wide or per branch.' })
  creditScope?: (typeof CREDIT_SCOPES)[number] | null;

  /** Left out with simple credit (Customer Settings, C18): the company's own price list is used. */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  priceListCode!: string;

  /** Seen from every branch, not only its own (A7, FR-SEC-033). */
  @IsOptional()
  @IsBoolean()
  visibleToAllBranches?: boolean;
}

export class CreateCustomerDto extends CustomerFieldsDto {
  /** A prospect (C04's Prospect tab) cannot be quoted until it is activated. */
  @IsOptional()
  @IsIn(['ACTIVE', 'PROSPECT'])
  status?: 'ACTIVE' | 'PROSPECT';

  /** The enquiry the new customer came from: Sales then links that enquiry to it (decision 7). */
  @IsOptional()
  @Transform(upperOrNull)
  @Matches(ENQUIRY_NO, { message: 'Type the enquiry number as Sales shows it, like EQ-2609-0010.' })
  cameFromEnquiry?: string | null;

  /** Phase 5: the customers that look like this one (POST /core/customers/check) were checked and it is someone else. */
  @IsOptional()
  @IsBoolean()
  notDuplicate?: boolean;
}

/** Phase 5: what to check before adding a customer: the phone, the name and the address. */
export class CheckCustomerDto {
  @IsOptional()
  @IsString()
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string | null;
}

export class UpdateCustomerDto extends CustomerFieldsDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version!: number;
}

export class CustomerVersionDto {
  @Type(() => Number)
  @IsInt({ message: 'Version must be a whole number.' })
  @Min(1)
  version!: number;
}
