import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  Allow,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { MONEY_PATTERN } from '../common/money';
import { projectStatus } from '../db/schema';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

// ---------- Проекты ----------

export const SORT_FIELDS = ['code', 'name', 'status', 'updatedAt', 'createdAt'] as const;

export class ListProjectsQuery {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  search?: string;

  @IsOptional()
  @IsIn(projectStatus.enumValues)
  status?: (typeof projectStatus.enumValues)[number];

  @IsOptional()
  @IsUUID()
  managerId?: string;

  @IsOptional()
  @IsUUID()
  ownerId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  size?: number;

  @ApiPropertyOptional({ example: 'updatedAt:desc', description: `Поле: ${SORT_FIELDS.join(', ')}` })
  @IsOptional()
  @IsString()
  sort?: string;
}

export class CreateProjectDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  summary?: string;

  @ApiPropertyOptional({ description: 'Обязателен, если проект создаёт владелец' })
  @IsOptional()
  @IsUUID()
  managerId?: string;

  @ApiPropertyOptional({ description: 'Обязателен, если проект создаёт РП' })
  @IsOptional()
  @IsUUID()
  ownerId?: string;
}

export class UpdateProjectDto {
  @IsInt()
  version: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(2000)
  summary?: string | null;

  @IsOptional()
  @IsUUID()
  managerId?: string;

  @IsOptional()
  @IsUUID()
  ownerId?: string;
}

export class SetDocStatusDto {
  @ApiPropertyOptional({ description: 'Документы подписаны заказчиком' })
  @IsOptional()
  @IsBoolean()
  customerSigned?: boolean;

  @ApiPropertyOptional({ description: 'Средства поступили, договор закрыт' })
  @IsOptional()
  @IsBoolean()
  paymentReceived?: boolean;
}

export class TransitionDto {
  @ApiProperty({ enum: projectStatus.enumValues })
  @IsIn(projectStatus.enumValues)
  to: (typeof projectStatus.enumValues)[number];

  @ApiPropertyOptional({ description: 'Причина отмены, обязательна при переходе в CANCELLED' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  reason?: string;
}

// ---------- Работы ----------

/**
 * Поля стоимости объявлены, чтобы ValidationPipe не отвечал на них 400:
 * сервис отклоняет их явно — 403 для РП, 400 для владельца (стоимости меняются через /costs).
 */
class CostFieldsGuard {
  @ApiPropertyOptional({ deprecated: true, description: 'Не принимается: см. PUT /tasks/:code/costs' })
  @Allow()
  actualCost?: unknown;

  @ApiPropertyOptional({ deprecated: true, description: 'Не принимается: см. PUT /tasks/:code/costs' })
  @Allow()
  finalCost?: unknown;

  @ApiPropertyOptional({ deprecated: true })
  @Allow()
  changedAfterPricing?: unknown;
}

export class CreateTaskDto extends CostFieldsGuard {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string;

  @IsUUID()
  workTypeId: string;

  @ApiProperty({ description: 'Плановый срок, часы' })
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999)
  plannedHours: number;

  @ApiPropertyOptional({ description: 'Фактический срок, часы' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999)
  actualHours?: number | null;
}

export class UpdateTaskDto extends CostFieldsGuard {
  @IsInt()
  version: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(20000)
  description?: string | null;

  @IsOptional()
  @IsUUID()
  workTypeId?: string;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999)
  plannedHours?: number;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999)
  actualHours?: number | null;
}

export class SetCostsDto {
  @IsInt()
  version: number;

  @ApiPropertyOptional({ example: '98000.00', nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Matches(MONEY_PATTERN, { message: 'Сумма: неотрицательное число, до 12 знаков до точки и 2 после' })
  actualCost?: string | null;

  @ApiPropertyOptional({ example: '125000.00', nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Matches(MONEY_PATTERN, { message: 'Сумма: неотрицательное число, до 12 знаков до точки и 2 после' })
  finalCost?: string | null;
}

export class ReorderTasksDto {
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  ids: string[];
}

// ---------- Вложения ----------

export class AddAttachmentDto {
  @ApiPropertyOptional({ description: 'Для ссылки: адрес http(s)' })
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true, require_tld: false })
  @MaxLength(2000)
  url?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(255)
  title?: string;
}
