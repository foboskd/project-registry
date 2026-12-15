import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Role } from '../db/schema';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
}

export const IS_PUBLIC = 'isPublic';
/** Эндпоинт доступен без входа (только /auth/login и /health). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ROLES = 'roles';
/** Ограничивает эндпоинт перечисленными ролями. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user,
);
