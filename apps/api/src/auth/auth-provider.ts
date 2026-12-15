import { Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module';
import { users, type User } from '../db/schema';

/**
 * Способ проверки логина и пароля. В MVP — свои учётные записи в БД.
 * Для SSO (LDAP, OIDC) добавляется ещё одна реализация этого интерфейса
 * и подменяется провайдер AUTH_PROVIDER в AuthModule.
 */
export interface AuthProvider {
  authenticate(email: string, password: string): Promise<User | null>;
}

export const AUTH_PROVIDER = Symbol('AUTH_PROVIDER');

@Injectable()
export class LocalAuthProvider implements AuthProvider {
  constructor(@Inject(DB) private readonly db: Db) {}

  async authenticate(email: string, password: string): Promise<User | null> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email.trim().toLowerCase()));
    if (!user || !user.isActive) return null;
    return (await bcrypt.compare(password, user.passwordHash)) ? user : null;
  }
}
