import { IsArray, IsBoolean, IsOptional, IsString } from 'class-validator';

export class CreateOrganizationDto {
  @IsString()
  name!: string;

  @IsString()
  slug!: string;
}

export class CreateCampusDto {
  @IsString()
  organizationId!: string;

  @IsString()
  name!: string;

  @IsString()
  slug!: string;

  /** Any mix of JHS / SHS / COLLEGE (level-type-driven engine). */
  @IsArray()
  @IsOptional()
  levelTypes?: string[];

  /** M11 toggle: Faith Formation module (Catholic campus). */
  @IsBoolean()
  @IsOptional()
  faithFormationEnabled?: boolean;
}
