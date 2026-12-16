import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { AuthUser } from '../auth/auth.decorators';
import { projectCode } from '../common/codes';
import { DB, type Db } from '../db/db.module';
import { attachments, auditEntries, projects, tasks, users } from '../db/schema';
import { STORAGE, type FileStorage } from '../storage/storage';
import { AuditService } from './audit.service';
import { findDeletedProject } from './lookup';

export interface InboxItem {
  code: string;
  name: string;
  status: string;
  action: string;
  details?: string;
  updatedAt: Date;
}

/** «Ждут моего действия»: проекты, где следующий шаг за текущим пользователем. */
@Injectable()
export class InboxService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async list(user: AuthUser): Promise<{ items: InboxItem[]; total: number }> {
    const items =
      user.role === 'OWNER' ? await this.forOwner(user.id) : user.role === 'PM' ? await this.forManager(user.id) : [];
    items.sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime());
    return { items, total: items.length };
  }

  private async forOwner(userId: string): Promise<InboxItem[]> {
    const rows = await this.db
      .select()
      .from(projects)
      .where(
        and(
          eq(projects.ownerId, userId),
          isNull(projects.deletedAt),
          inArray(projects.status, ['PRICING', 'PRICED', 'IN_PROGRESS', 'DONE']),
        ),
      );
    if (!rows.length) return [];
    const ids = rows.map((p) => p.id);
    const stats = await this.db
      .select({
        projectId: tasks.projectId,
        total: count(),
        priced: count(tasks.finalCost),
        changed: sql<number>`count(*) filter (where ${tasks.changedAfterPricing})`,
      })
      .from(tasks)
      .where(and(inArray(tasks.projectId, ids), isNull(tasks.deletedAt)))
      .groupBy(tasks.projectId);
    const byId = new Map(stats.map((s) => [s.projectId, s]));

    const items: InboxItem[] = [];
    for (const p of rows) {
      const s = byId.get(p.id);
      const base = { code: projectCode(p.number), name: p.name, status: p.status, updatedAt: p.updatedAt };
      if (p.status === 'PRICING') {
        items.push({ ...base, action: 'Проставить стоимости', details: `Оценено ${Number(s?.priced ?? 0)} из ${Number(s?.total ?? 0)}` });
      }
      if (p.status === 'PRICED') items.push({ ...base, action: 'Взять в работу' });
      const changed = Number(s?.changed ?? 0);
      if (changed && p.status !== 'DONE') {
        items.push({ ...base, action: 'Проверить работы, изменённые после оценки', details: `Работ: ${changed}` });
      }
      if (p.status === 'DONE' && (!p.customerSigned || !p.paymentReceived)) {
        const missing = [
          !p.customerSigned && '«Документы подписаны заказчиком»',
          !p.paymentReceived && '«Средства поступили, договор закрыт»',
        ].filter(Boolean);
        items.push({ ...base, action: 'Закрыть документы и оплату', details: `Нет отметки ${missing.join(' и ')}` });
      }
    }
    return items;
  }

  private async forManager(userId: string): Promise<InboxItem[]> {
    const rows = await this.db
      .select()
      .from(projects)
      .where(
        and(eq(projects.managerId, userId), isNull(projects.deletedAt), inArray(projects.status, ['DRAFT', 'IN_PROGRESS'])),
      );
    if (!rows.length) return [];
    const items: InboxItem[] = [];

    // Черновики, которые владелец вернул из оценки: последний переход статуса — PRICING → DRAFT.
    const drafts = rows.filter((p) => p.status === 'DRAFT');
    if (drafts.length) {
      const moves = await this.db
        .select({ projectId: auditEntries.projectId, oldValue: auditEntries.oldValue, newValue: auditEntries.newValue })
        .from(auditEntries)
        .where(and(eq(auditEntries.field, 'status'), inArray(auditEntries.projectId, drafts.map((p) => p.id))))
        .orderBy(desc(auditEntries.createdAt));
      const last = new Map<string, { oldValue: string | null; newValue: string | null }>();
      for (const m of moves) if (!last.has(m.projectId)) last.set(m.projectId, m);
      for (const p of drafts) {
        const m = last.get(p.id);
        if (m?.newValue === 'DRAFT' && m.oldValue === 'PRICING') {
          items.push({
            code: projectCode(p.number),
            name: p.name,
            status: p.status,
            updatedAt: p.updatedAt,
            action: 'Доработать проект',
            details: 'Владелец вернул проект из оценки',
          });
        }
      }
    }

    const active = rows.filter((p) => p.status === 'IN_PROGRESS');
    if (active.length) {
      const missing = await this.db
        .select({ projectId: tasks.projectId, n: count() })
        .from(tasks)
        .where(and(inArray(tasks.projectId, active.map((p) => p.id)), isNull(tasks.deletedAt), isNull(tasks.actualHours)))
        .groupBy(tasks.projectId);
      const byId = new Map(missing.map((m) => [m.projectId, Number(m.n)]));
      for (const p of active) {
        const n = byId.get(p.id) ?? 0;
        const base = { code: projectCode(p.number), name: p.name, status: p.status, updatedAt: p.updatedAt };
        items.push(
          n
            ? { ...base, action: 'Заполнить фактические часы', details: `Без факта работ: ${n}` }
            : { ...base, action: 'Завершить проект', details: 'Фактические часы заполнены по всем работам' },
        );
      }
    }
    return items;
  }
}

const deleter = alias(users, 'deleter');

/** Корзина: мягко удалённые проекты. Доступна только администратору. */
@Injectable()
export class TrashService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(STORAGE) private readonly storage: FileStorage,
    private readonly audit: AuditService,
  ) {}

  async list() {
    const rows = await this.db
      .select({
        number: projects.number,
        name: projects.name,
        status: projects.status,
        deletedAt: projects.deletedAt,
        deletedByName: deleter.fullName,
      })
      .from(projects)
      .leftJoin(deleter, eq(deleter.id, projects.deletedBy))
      .where(isNotNull(projects.deletedAt))
      .orderBy(desc(projects.deletedAt), asc(projects.number));
    return {
      items: rows.map((r) => ({
        code: projectCode(r.number),
        name: r.name,
        status: r.status,
        deletedAt: r.deletedAt,
        deletedBy: r.deletedByName,
      })),
    };
  }

  async restore(code: string, user: AuthUser) {
    await this.db.transaction(async (tx) => {
      const project = await findDeletedProject(tx, code);
      await tx
        .update(projects)
        .set({ deletedAt: null, deletedBy: null, updatedAt: new Date() })
        .where(eq(projects.id, project.id));
      await this.audit.record(tx, user.id, [
        {
          projectId: project.id,
          entityType: 'PROJECT',
          entityId: project.id,
          entityCode: projectCode(project.number),
          field: 'restored',
          newValue: project.name,
        },
      ]);
    });
  }

  /** Окончательное удаление: проект, работы, вложения с файлами и журнал. Отменить нельзя. */
  async purge(code: string) {
    const keys = await this.db.transaction(async (tx) => {
      const project = await findDeletedProject(tx, code);
      const taskIds = (await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.projectId, project.id))).map(
        (t) => t.id,
      );
      const parent = taskIds.length
        ? or(eq(attachments.projectId, project.id), inArray(attachments.taskId, taskIds))!
        : eq(attachments.projectId, project.id);
      const files = await tx.delete(attachments).where(parent).returning({ key: attachments.storageKey });
      await tx.delete(auditEntries).where(eq(auditEntries.projectId, project.id));
      await tx.delete(tasks).where(eq(tasks.projectId, project.id));
      await tx.delete(projects).where(eq(projects.id, project.id));
      return files.map((f) => f.key).filter((k): k is string => !!k);
    });
    await Promise.all(keys.map((k) => this.storage.remove(k).catch(() => undefined)));
  }
}
