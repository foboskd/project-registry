import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, lt } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module';
import { sessions, users } from '../db/schema';
import type { AuthUser } from './auth.decorators';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/** Сессии хранятся в БД: деактивация пользователя действует со следующего запроса. */
@Injectable()
export class SessionService {
  constructor(@Inject(DB) private readonly db: Db) {}

  get ttlMs(): number {
    return Number(process.env.SESSION_TTL_HOURS ?? 8) * 3600_000;
  }

  async create(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.db.insert(sessions).values({
      tokenHash: hash(token),
      userId,
      expiresAt: new Date(Date.now() + this.ttlMs),
    });
    // Заодно чистим просроченные сессии.
    await this.db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
    return token;
  }

  async resolve(token: string): Promise<AuthUser | null> {
    const now = new Date();
    const [row] = await this.db
      .select({
        sessionId: sessions.id,
        expiresAt: sessions.expiresAt,
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        role: users.role,
        isActive: users.isActive,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, hash(token)), gt(sessions.expiresAt, now)));
    if (!row || !row.isActive) return null;

    // Скользящее продление, не чаще раза в 5 минут, чтобы не писать в БД на каждый запрос.
    const newExpiry = new Date(now.getTime() + this.ttlMs);
    if (newExpiry.getTime() - row.expiresAt.getTime() > 5 * 60_000) {
      await this.db
        .update(sessions)
        .set({ expiresAt: newExpiry })
        .where(eq(sessions.id, row.sessionId));
    }
    return { id: row.id, email: row.email, fullName: row.fullName, role: row.role };
  }

  async destroy(token: string) {
    await this.db.delete(sessions).where(eq(sessions.tokenHash, hash(token)));
  }

  async destroyAllForUser(userId: string) {
    await this.db.delete(sessions).where(eq(sessions.userId, userId));
  }
}
