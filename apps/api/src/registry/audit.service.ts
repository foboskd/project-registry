import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, notInArray } from 'drizzle-orm';
import { DB, type Db, type DbOrTx } from '../db/db.module';
import { auditEntries, users, type Role } from '../db/schema';
import { canSeeCosts, OWNER_ONLY_AUDIT_FIELDS } from './visibility';

export interface AuditInput {
  projectId: string;
  entityType: 'PROJECT' | 'TASK';
  entityId: string;
  entityCode: string;
  field: string;
  oldValue?: unknown;
  newValue?: unknown;
}

const str = (v: unknown): string | null =>
  v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v);

/** Собирает записи журнала по изменившимся полям. */
export function diffEntries(
  base: Omit<AuditInput, 'field' | 'oldValue' | 'newValue'>,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): AuditInput[] {
  return Object.keys(after)
    .filter((k) => after[k] !== undefined && str(before[k]) !== str(after[k]))
    .map((field) => ({ ...base, field, oldValue: before[field], newValue: after[field] }));
}

@Injectable()
export class AuditService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Пишется в той же транзакции, что и само изменение. */
  async record(tx: DbOrTx, userId: string, entries: AuditInput[]) {
    if (!entries.length) return;
    await tx.insert(auditEntries).values(
      entries.map((e) => ({
        projectId: e.projectId,
        entityType: e.entityType,
        entityId: e.entityId,
        entityCode: e.entityCode,
        field: e.field,
        oldValue: str(e.oldValue),
        newValue: str(e.newValue),
        userId,
      })),
    );
  }

  /** История проекта и его работ; для не-владельца записи по денежным полям не выдаются. */
  async history(projectId: string, role: Role, entityId?: string) {
    const conditions = [eq(auditEntries.projectId, projectId)];
    if (entityId) conditions.push(eq(auditEntries.entityId, entityId));
    if (!canSeeCosts(role)) {
      conditions.push(notInArray(auditEntries.field, [...OWNER_ONLY_AUDIT_FIELDS]));
    }
    const rows = await this.db
      .select({
        id: auditEntries.id,
        entityType: auditEntries.entityType,
        entityCode: auditEntries.entityCode,
        field: auditEntries.field,
        oldValue: auditEntries.oldValue,
        newValue: auditEntries.newValue,
        createdAt: auditEntries.createdAt,
        userId: users.id,
        userName: users.fullName,
      })
      .from(auditEntries)
      .innerJoin(users, eq(users.id, auditEntries.userId))
      .where(and(...conditions))
      .orderBy(desc(auditEntries.createdAt))
      .limit(500);
    return {
      items: rows.map(({ userId, userName, ...r }) => ({
        ...r,
        user: { id: userId, fullName: userName },
      })),
    };
  }
}
