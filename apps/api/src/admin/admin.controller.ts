import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import bcrypt from 'bcryptjs';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { and, asc, eq } from 'drizzle-orm';
import { CurrentUser, Roles, type AuthUser } from '../auth/auth.decorators';
import { SessionService } from '../auth/session.service';
import { badRequest, conflict, notFound } from '../common/errors';
import { DB, type Db } from '../db/db.module';
import { userRole, users, workTypes, type Role } from '../db/schema';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class CreateUserDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  @MaxLength(255)
  email: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fullName: string;

  @IsIn(userRole.enumValues)
  role: Role;

  @IsString()
  @MinLength(8)
  @MaxLength(200)
  password: string;
}

class UpdateUserDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fullName?: string;

  @IsOptional()
  @IsIn(userRole.enumValues)
  role?: Role;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(200)
  password?: string;
}

class CreateWorkTypeDto {
  @Transform(trim)
  @Matches(/^[a-z][a-z0-9_]{1,63}$/, { message: 'Код: латиница в нижнем регистре, цифры и _' })
  code: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name: string;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

class UpdateWorkTypeDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

class UserOptionsQuery {
  @IsIn(['PM', 'OWNER'])
  role: 'PM' | 'OWNER';
}

const publicUser = {
  id: users.id,
  email: users.email,
  fullName: users.fullName,
  role: users.role,
  isActive: users.isActive,
  createdAt: users.createdAt,
};

@ApiTags('admin')
@Controller('admin')
@Roles('ADMIN')
export class AdminController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly sessions: SessionService,
  ) {}

  @Get('users')
  async users() {
    return { items: await this.db.select(publicUser).from(users).orderBy(asc(users.fullName)) };
  }

  @Post('users')
  async createUser(@Body() dto: CreateUserDto) {
    const [exists] = await this.db.select({ id: users.id }).from(users).where(eq(users.email, dto.email));
    if (exists) throw conflict('EMAIL_TAKEN', 'Пользователь с таким email уже есть');
    const [created] = await this.db
      .insert(users)
      .values({
        email: dto.email,
        fullName: dto.fullName,
        role: dto.role,
        passwordHash: await bcrypt.hash(dto.password, 10),
      })
      .returning(publicUser);
    return created;
  }

  @Patch('users/:id')
  async updateUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() me: AuthUser,
  ) {
    if (id === me.id && (dto.role !== undefined || dto.isActive === false)) {
      throw badRequest('SELF_CHANGE', 'Нельзя менять свою роль или отключать себя');
    }
    const patch: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
    if (dto.fullName !== undefined) patch.fullName = dto.fullName;
    if (dto.role !== undefined) patch.role = dto.role;
    if (dto.isActive !== undefined) patch.isActive = dto.isActive;
    if (dto.password !== undefined) patch.passwordHash = await bcrypt.hash(dto.password, 10);
    const [updated] = await this.db.update(users).set(patch).where(eq(users.id, id)).returning(publicUser);
    if (!updated) throw notFound('Пользователь не найден');
    // Смена роли, отключение или новый пароль закрывают все сессии пользователя.
    if (dto.role !== undefined || dto.isActive === false || dto.password !== undefined) {
      await this.sessions.destroyAllForUser(id);
    }
    return updated;
  }

  @Get('work-types')
  async workTypesAll() {
    return {
      items: await this.db.select().from(workTypes).orderBy(asc(workTypes.sortOrder), asc(workTypes.name)),
    };
  }

  @Post('work-types')
  async createWorkType(@Body() dto: CreateWorkTypeDto) {
    const [exists] = await this.db.select().from(workTypes).where(eq(workTypes.code, dto.code));
    if (exists) throw conflict('CODE_TAKEN', 'Тип с таким кодом уже есть');
    const [created] = await this.db.insert(workTypes).values(dto).returning();
    return created;
  }

  @Patch('work-types/:id')
  async updateWorkType(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateWorkTypeDto) {
    const [updated] = await this.db.update(workTypes).set(dto).where(eq(workTypes.id, id)).returning();
    if (!updated) throw notFound('Тип работ не найден');
    return updated;
  }
}

/** Справочники для форм: доступны всем вошедшим. */
@ApiTags('reference')
@Controller()
export class ReferenceController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('work-types')
  async workTypes() {
    return {
      items: await this.db
        .select({ id: workTypes.id, code: workTypes.code, name: workTypes.name })
        .from(workTypes)
        .where(eq(workTypes.isActive, true))
        .orderBy(asc(workTypes.sortOrder), asc(workTypes.name)),
    };
  }

  @Get('users/options')
  async userOptions(@Query() q: UserOptionsQuery) {
    return {
      items: await this.db
        .select({ id: users.id, fullName: users.fullName })
        .from(users)
        .where(and(eq(users.role, q.role), eq(users.isActive, true)))
        .orderBy(asc(users.fullName)),
    };
  }
}
