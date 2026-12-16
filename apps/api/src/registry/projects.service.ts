import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  sql,
  sum,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { parseProjectCode, projectCode, taskCode } from '../common/codes';
import { badRequest, conflict, forbidden, versionConflict } from '../common/errors';
import { moneyOut } from '../common/money';
import type { AuthUser } from '../auth/auth.decorators';
import { DB, type Db, type DbOrTx } from '../db/db.module';
import {
  projects,
  tasks,
  users,
  type Project,
  type ProjectStatus,
  type Role,
} from '../db/schema';
import { AttachmentsService } from './attachments.service';
import { AuditService, diffEntries, type AuditInput } from './audit.service';
import {
  SORT_FIELDS,
  type CreateProjectDto,
  type ListProjectsQuery,
  type UpdateProjectDto,
} from './dto';
import { assertEditable, findProject } from './lookup';
import { canSeeCosts } from './visibility';

interface RegistryRow {
  id: string;
  number: number;
  name: string;
  summary: string | null;
  status: ProjectStatus;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  managerId: string;
  managerName: string;
  ownerId: string;
  ownerName: string;
  customerSigned: boolean;
  paymentReceived: boolean;
  cancelReason: string | null;
  cancelledAt: Date | null;
}

const manager = alias(users, 'manager');
const owner = alias(users, 'owner');

/** Переходы статусов и роли, которым они доступны (раздел 4 спецификации). */
const CANCEL = { to: 'CANCELLED' as const, roles: ['PM', 'OWNER'] as Role[] };
export const TRANSITIONS: Record<ProjectStatus, { to: ProjectStatus; roles: Role[] }[]> = {
  DRAFT: [{ to: 'PRICING', roles: ['PM', 'OWNER'] }, CANCEL],
  PRICING: [
    { to: 'PRICED', roles: ['OWNER'] },
    { to: 'DRAFT', roles: ['OWNER'] },
    CANCEL,
  ],
  PRICED: [{ to: 'IN_PROGRESS', roles: ['OWNER'] }, CANCEL],
  IN_PROGRESS: [{ to: 'DONE', roles: ['PM'] }, CANCEL],
  DONE: [],
  // Если заказчик передумал, владелец возвращает отменённый проект в черновик.
  CANCELLED: [{ to: 'DRAFT', roles: ['OWNER'] }],
};

/** Кто может удалить проект: РП и владелец — только черновик, администратор — в любом статусе. */
export const canDeleteProject = (role: Role, status: ProjectStatus) =>
  role === 'ADMIN' || ((role === 'PM' || role === 'OWNER') && status === 'DRAFT');

export interface ProjectTotals {
  tasksCount: number;
  plannedHours: number;
  actualHours: number;
  actualCost?: string;
  finalCost?: string;
  pricedTasksCount?: number;
  changedAfterPricingCount?: number;
}

const EMPTY_TOTALS = (owner: boolean): ProjectTotals =>
  owner
    ? {
        tasksCount: 0,
        plannedHours: 0,
        actualHours: 0,
        actualCost: '0.00',
        finalCost: '0.00',
        pricedTasksCount: 0,
        changedAfterPricingCount: 0,
      }
    : { tasksCount: 0, plannedHours: 0, actualHours: 0 };

@Injectable()
export class ProjectsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly attachments: AttachmentsService,
  ) {}

  /** Итоги по работам. Денежные агрегаты считаются только для владельца. */
  async totals(db: DbOrTx, projectIds: string[], role: Role): Promise<Map<string, ProjectTotals>> {
    const result = new Map<string, ProjectTotals>();
    if (!projectIds.length) return result;
    const isOwner = canSeeCosts(role);
    const base = {
      projectId: tasks.projectId,
      tasksCount: count(),
      plannedHours: sum(tasks.plannedHours),
      actualHours: sum(tasks.actualHours),
    };
    const money = {
      actualCost: sum(tasks.actualCost),
      finalCost: sum(tasks.finalCost),
      pricedTasksCount: count(tasks.finalCost),
      changedAfterPricingCount: sql<number>`count(*) filter (where ${tasks.changedAfterPricing})`,
    };
    const rows = await db
      .select(isOwner ? { ...base, ...money } : base)
      .from(tasks)
      .where(and(inArray(tasks.projectId, projectIds), isNull(tasks.deletedAt)))
      .groupBy(tasks.projectId);

    for (const r of rows as Array<Record<string, unknown>>) {
      const t: ProjectTotals = {
        tasksCount: Number(r.tasksCount),
        plannedHours: Number(r.plannedHours ?? 0),
        actualHours: Number(r.actualHours ?? 0),
      };
      if (isOwner) {
        t.actualCost = moneyOut((r.actualCost as string) ?? '0') ?? '0.00';
        t.finalCost = moneyOut((r.finalCost as string) ?? '0') ?? '0.00';
        t.pricedTasksCount = Number(r.pricedTasksCount);
        t.changedAfterPricingCount = Number(r.changedAfterPricingCount);
      }
      result.set(r.projectId as string, t);
    }
    return result;
  }

  private filters(q: Pick<ListProjectsQuery, 'search' | 'status' | 'managerId' | 'ownerId'>) {
    const where: SQL[] = [isNull(projects.deletedAt)];
    if (q.status) where.push(eq(projects.status, q.status));
    if (q.managerId) where.push(eq(projects.managerId, q.managerId));
    if (q.ownerId) where.push(eq(projects.ownerId, q.ownerId));
    const search = q.search?.trim();
    if (search) {
      const byName = ilike(projects.name, `%${search.replace(/[%_\\]/g, '\\$&')}%`);
      const number = parseProjectCode(search) ?? (/^\d{1,9}$/.test(search) ? Number(search) : null);
      where.push(number !== null ? or(byName, eq(projects.number, number))! : byName);
    }
    return and(...where)!;
  }

  private orderBy(sort?: string): SQL[] {
    const [field = 'updatedAt', dir = 'desc'] = (sort ?? 'updatedAt:desc').split(':');
    if (!(SORT_FIELDS as readonly string[]).includes(field) || !['asc', 'desc'].includes(dir)) {
      throw badRequest(
        'UNSUPPORTED_SORT',
        `Сортировка возможна только по полям: ${SORT_FIELDS.join(', ')}`,
      );
    }
    const column = {
      code: projects.number,
      name: projects.name,
      status: projects.status,
      updatedAt: projects.updatedAt,
      createdAt: projects.createdAt,
    }[field as (typeof SORT_FIELDS)[number]];
    return [dir === 'asc' ? asc(column) : desc(column), desc(projects.number)];
  }

  private registrySelect() {
    return {
      id: projects.id,
      number: projects.number,
      name: projects.name,
      summary: projects.summary,
      status: projects.status,
      version: projects.version,
      createdAt: projects.createdAt,
      updatedAt: projects.updatedAt,
      managerId: manager.id,
      managerName: manager.fullName,
      ownerId: owner.id,
      ownerName: owner.fullName,
      customerSigned: projects.customerSigned,
      paymentReceived: projects.paymentReceived,
      cancelReason: projects.cancelReason,
      cancelledAt: projects.cancelledAt,
    };
  }

  private toItem(r: RegistryRow, totals: ProjectTotals, role: Role) {
    return {
      id: r.id,
      code: projectCode(r.number),
      name: r.name,
      summary: r.summary,
      status: r.status,
      version: r.version,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      manager: { id: r.managerId, fullName: r.managerName },
      owner: { id: r.ownerId, fullName: r.ownerName },
      totals,
      cancelReason: r.cancelReason,
      cancelledAt: r.cancelledAt,
      // Отметки владельца: у остальных ролей ключей нет совсем.
      ...(canSeeCosts(role) ? { customerSigned: r.customerSigned, paymentReceived: r.paymentReceived } : {}),
    };
  }

  async list(q: ListProjectsQuery, user: AuthUser, opts: { all?: boolean } = {}) {
    const where = this.filters(q);
    const order = this.orderBy(q.sort);
    const page = q.page ?? 1;
    const size = opts.all ? 5000 : (q.size ?? 20);

    const [{ total }] = await this.db.select({ total: count() }).from(projects).where(where);
    const rows = await this.db
      .select(this.registrySelect())
      .from(projects)
      .innerJoin(manager, eq(manager.id, projects.managerId))
      .innerJoin(owner, eq(owner.id, projects.ownerId))
      .where(where)
      .orderBy(...order)
      .limit(size)
      .offset(opts.all ? 0 : (page - 1) * size);

    const totals = await this.totals(this.db, rows.map((r) => r.id), user.role);
    const empty = EMPTY_TOTALS(canSeeCosts(user.role));
    return {
      items: rows.map((r) => this.toItem(r, totals.get(r.id) ?? empty, user.role)),
      total,
      page,
      size,
    };
  }

  async get(code: string, user: AuthUser) {
    const project = await findProject(this.db, code);
    const [row] = await this.db
      .select(this.registrySelect())
      .from(projects)
      .innerJoin(manager, eq(manager.id, projects.managerId))
      .innerJoin(owner, eq(owner.id, projects.ownerId))
      .where(eq(projects.id, project.id));
    const totals = await this.totals(this.db, [project.id], user.role);
    return {
      ...this.toItem(row, totals.get(project.id) ?? EMPTY_TOTALS(canSeeCosts(user.role)), user.role),
      attachments: await this.attachments.listFor({ projectId: project.id }),
      ...(canSeeCosts(user.role)
        ? {
            documents: {
              contract: await this.attachments.listFor({ projectId: project.id }, 'CONTRACT'),
              invoice: await this.attachments.listFor({ projectId: project.id }, 'INVOICE'),
            },
          }
        : {}),
      allowedTransitions: TRANSITIONS[project.status]
        .filter((t) => t.roles.includes(user.role))
        .map((t) => t.to),
      canDelete: canDeleteProject(user.role, project.status),
    };
  }

  /** Проверяет, что пользователь активен и у него нужная роль. Возвращает его имя для журнала. */
  private async assertUserRole(db: DbOrTx, id: string, role: Role, label: string) {
    const [u] = await db
      .select({ fullName: users.fullName, role: users.role, isActive: users.isActive })
      .from(users)
      .where(eq(users.id, id));
    if (!u || !u.isActive || u.role !== role) {
      throw badRequest('INVALID_USER', `${label}: нужен активный пользователь с ролью ${role}`);
    }
    return u.fullName;
  }

  async create(dto: CreateProjectDto, user: AuthUser) {
    let managerId: string;
    let ownerId: string;
    if (user.role === 'PM') {
      managerId = dto.managerId ?? user.id;
      if (!dto.ownerId) throw badRequest('OWNER_REQUIRED', 'Укажите владельца проекта');
      ownerId = dto.ownerId;
    } else if (user.role === 'OWNER') {
      ownerId = dto.ownerId ?? user.id;
      if (!dto.managerId) throw badRequest('MANAGER_REQUIRED', 'Укажите РП проекта');
      managerId = dto.managerId;
    } else {
      throw forbidden();
    }

    const created = await this.db.transaction(async (tx) => {
      await this.assertUserRole(tx, managerId, 'PM', 'РП');
      await this.assertUserRole(tx, ownerId, 'OWNER', 'Владелец');
      const [p] = await tx
        .insert(projects)
        .values({
          name: dto.name,
          summary: dto.summary?.trim() || null,
          managerId,
          ownerId,
          createdBy: user.id,
        })
        .returning();
      await this.audit.record(tx, user.id, [
        {
          projectId: p.id,
          entityType: 'PROJECT',
          entityId: p.id,
          entityCode: projectCode(p.number),
          field: 'created',
          newValue: p.name,
        },
      ]);
      return p;
    });
    return this.get(projectCode(created.number), user);
  }

  async update(code: string, dto: UpdateProjectDto, user: AuthUser) {
    await this.db.transaction(async (tx) => {
      const project = await findProject(tx, code);
      assertEditable(project);
      if (project.version !== dto.version) throw versionConflict();

      const patch: Partial<Project> = {};
      if (dto.name !== undefined) patch.name = dto.name;
      if (dto.summary !== undefined) patch.summary = dto.summary?.trim() || null;
      const names: Record<string, string> = {};
      if (dto.managerId !== undefined && dto.managerId !== project.managerId) {
        patch.managerId = dto.managerId;
        names.manager = await this.assertUserRole(tx, dto.managerId, 'PM', 'РП');
      }
      if (dto.ownerId !== undefined && dto.ownerId !== project.ownerId) {
        patch.ownerId = dto.ownerId;
        names.owner = await this.assertUserRole(tx, dto.ownerId, 'OWNER', 'Владелец');
      }

      const updated = await tx
        .update(projects)
        .set({ ...patch, version: project.version + 1, updatedAt: new Date() })
        .where(and(eq(projects.id, project.id), eq(projects.version, dto.version)))
        .returning({ id: projects.id });
      if (!updated.length) throw versionConflict();

      const base = {
        projectId: project.id,
        entityType: 'PROJECT' as const,
        entityId: project.id,
        entityCode: projectCode(project.number),
      };
      const entries = diffEntries(base, project, { name: patch.name, summary: patch.summary });
      if (names.manager || names.owner) {
        const old = await tx
          .select({ id: users.id, fullName: users.fullName })
          .from(users)
          .where(inArray(users.id, [project.managerId, project.ownerId]));
        const nameOf = (id: string) => old.find((u) => u.id === id)?.fullName;
        if (names.manager)
          entries.push({ ...base, field: 'manager', oldValue: nameOf(project.managerId), newValue: names.manager });
        if (names.owner)
          entries.push({ ...base, field: 'owner', oldValue: nameOf(project.ownerId), newValue: names.owner });
      }
      await this.audit.record(tx, user.id, entries);
    });
    return this.get(code, user);
  }

  /**
   * Отметки владельца «документы подписаны заказчиком» и «средства поступили, договор закрыт».
   * Доступны в любом статусе, в том числе после завершения проекта. Версию проекта не меняют,
   * чтобы не сбивать одновременное редактирование карточки РП.
   */
  async setDocStatus(code: string, dto: { customerSigned?: boolean; paymentReceived?: boolean }, user: AuthUser) {
    await this.db.transaction(async (tx) => {
      const project = await findProject(tx, code);
      const patch: Partial<Project> = {};
      if (dto.customerSigned !== undefined) patch.customerSigned = dto.customerSigned;
      if (dto.paymentReceived !== undefined) patch.paymentReceived = dto.paymentReceived;
      const entries = diffEntries(
        {
          projectId: project.id,
          entityType: 'PROJECT',
          entityId: project.id,
          entityCode: projectCode(project.number),
        },
        project,
        patch,
      );
      if (!entries.length) return;
      await tx
        .update(projects)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(projects.id, project.id));
      await this.audit.record(tx, user.id, entries);
    });
    return this.get(code, user);
  }

  async transition(code: string, to: ProjectStatus, user: AuthUser, reason?: string) {
    await this.db.transaction(async (tx) => {
      const project = await findProject(tx, code);
      const rule = TRANSITIONS[project.status].find((t) => t.to === to);
      if (!rule) {
        throw conflict('INVALID_TRANSITION', `Переход ${project.status} → ${to} недопустим`);
      }
      if (!rule.roles.includes(user.role)) throw forbidden('Этот переход вам недоступен');

      const live = and(eq(tasks.projectId, project.id), isNull(tasks.deletedAt));
      if (to === 'PRICING') {
        const [{ n }] = await tx.select({ n: count() }).from(tasks).where(live);
        if (!n) throw conflict('NO_TASKS', 'Добавьте в проект хотя бы одну работу');
      }
      if (to === 'PRICED') {
        const unpriced = await tx
          .select({ number: tasks.number, name: tasks.name })
          .from(tasks)
          .where(and(live, isNull(tasks.finalCost)))
          .orderBy(asc(tasks.position));
        if (unpriced.length) {
          throw conflict('UNPRICED_TASKS', 'Не у всех работ заполнена итоговая стоимость', {
            tasks: unpriced.map((t) => ({ code: taskCode(project.number, t.number), name: t.name })),
          });
        }
      }

      const patch: Partial<Project> = { status: to, version: project.version + 1, updatedAt: new Date() };
      const base = {
        projectId: project.id,
        entityType: 'PROJECT' as const,
        entityId: project.id,
        entityCode: projectCode(project.number),
      };
      const entries: AuditInput[] = [{ ...base, field: 'status', oldValue: project.status, newValue: to }];
      if (to === 'CANCELLED') {
        const text = reason?.trim();
        if (!text) throw badRequest('CANCEL_REASON_REQUIRED', 'Укажите причину отмены');
        Object.assign(patch, { cancelReason: text, cancelledAt: new Date(), cancelledBy: user.id });
        entries.push({ ...base, field: 'cancelReason', oldValue: project.cancelReason, newValue: text });
      } else if (project.status === 'CANCELLED') {
        Object.assign(patch, { cancelReason: null, cancelledAt: null, cancelledBy: null });
      }
      await tx.update(projects).set(patch).where(eq(projects.id, project.id));
      await this.audit.record(tx, user.id, entries);
    });
    return this.get(code, user);
  }

  async remove(code: string, user: AuthUser) {
    await this.db.transaction(async (tx) => {
      const project = await findProject(tx, code);
      if (!canDeleteProject(user.role, project.status)) {
        throw conflict('NOT_DRAFT', 'Удалить можно только проект в статусе «Черновик»');
      }
      await tx
        .update(projects)
        .set({ deletedAt: new Date(), deletedBy: user.id, updatedAt: new Date() })
        .where(eq(projects.id, project.id));
      await this.audit.record(tx, user.id, [
        {
          projectId: project.id,
          entityType: 'PROJECT',
          entityId: project.id,
          entityCode: projectCode(project.number),
          field: 'deleted',
          oldValue: project.name,
        },
      ]);
    });
  }

  async history(code: string, user: AuthUser) {
    const project = await findProject(this.db, code);
    return this.audit.history(project.id, user.role);
  }
}
