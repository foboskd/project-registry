import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, max } from 'drizzle-orm';
import type { AuthUser } from '../auth/auth.decorators';
import { projectCode, taskCode } from '../common/codes';
import { badRequest, forbidden, versionConflict } from '../common/errors';
import { moneyOut, normalizeMoney } from '../common/money';
import { DB, type Db, type DbOrTx } from '../db/db.module';
import { projects, tasks, workTypes, type Project, type Role, type Task } from '../db/schema';
import { AttachmentsService } from './attachments.service';
import { AuditService, diffEntries, type AuditInput } from './audit.service';
import type { CreateTaskDto, ReorderTasksDto, SetCostsDto, UpdateTaskDto } from './dto';
import { assertEditable, findProject, findTask } from './lookup';
import { canSeeCosts, OWNER_ONLY_FIELDS } from './visibility';

/** Изменение этих полей у оценённой работы ставит отметку «изменена после оценки». */
const SCOPE_FIELDS = ['name', 'description', 'workTypeId', 'plannedHours'] as const;

const baseColumns = {
  id: tasks.id,
  projectId: tasks.projectId,
  number: tasks.number,
  name: tasks.name,
  description: tasks.description,
  plannedHours: tasks.plannedHours,
  actualHours: tasks.actualHours,
  position: tasks.position,
  version: tasks.version,
  createdAt: tasks.createdAt,
  updatedAt: tasks.updatedAt,
  workTypeId: workTypes.id,
  workTypeCode: workTypes.code,
  workTypeName: workTypes.name,
};
const ownerColumns = {
  actualCost: tasks.actualCost,
  finalCost: tasks.finalCost,
  changedAfterPricing: tasks.changedAfterPricing,
};

/** Для РП денежные колонки не запрашиваются из БД вообще. */
export const taskColumns = (role: Role) =>
  canSeeCosts(role) ? { ...baseColumns, ...ownerColumns } : baseColumns;

type TaskRow = { [K in keyof typeof baseColumns]: unknown } & Partial<
  Record<keyof typeof ownerColumns, unknown>
>;

@Injectable()
export class TasksService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly attachments: AttachmentsService,
  ) {}

  toDto(row: TaskRow, project: Pick<Project, 'number' | 'name'>, attachmentsCount?: number) {
    const dto: Record<string, unknown> = {
      id: row.id,
      code: taskCode(project.number, row.number as number),
      name: row.name,
      description: row.description,
      workType: { id: row.workTypeId, code: row.workTypeCode, name: row.workTypeName },
      plannedHours: row.plannedHours,
      actualHours: row.actualHours,
      position: row.position,
      project: { code: projectCode(project.number), name: project.name },
      version: row.version,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    if (attachmentsCount !== undefined) dto.attachmentsCount = attachmentsCount;
    if ('finalCost' in row) {
      dto.actualCost = moneyOut(row.actualCost as string | null);
      dto.finalCost = moneyOut(row.finalCost as string | null);
      dto.changedAfterPricing = row.changedAfterPricing;
    }
    return dto;
  }

  private async select(db: DbOrTx, role: Role, where: ReturnType<typeof and>) {
    return db
      .select(taskColumns(role))
      .from(tasks)
      .innerJoin(workTypes, eq(workTypes.id, tasks.workTypeId))
      .where(where)
      .orderBy(asc(tasks.position), asc(tasks.number));
  }

  async listByProject(code: string, user: AuthUser) {
    const project = await findProject(this.db, code);
    const rows = await this.select(
      this.db,
      user.role,
      and(eq(tasks.projectId, project.id), isNull(tasks.deletedAt)),
    );
    const counts = await this.attachments.countByTasks(rows.map((r) => r.id));
    return { items: rows.map((r) => this.toDto(r, project, counts.get(r.id) ?? 0)) };
  }

  async get(code: string, user: AuthUser) {
    const { task, project } = await findTask(this.db, code);
    const [row] = await this.select(this.db, user.role, eq(tasks.id, task.id));
    return {
      ...this.toDto(row, project),
      projectStatus: project.status,
      attachments: await this.attachments.listFor({ taskId: task.id }),
    };
  }

  /** РП не может передавать стоимость (403); владелец — только через /costs (400). */
  private rejectCostFields(dto: object, user: AuthUser) {
    const sent = OWNER_ONLY_FIELDS.filter((f) => (dto as Record<string, unknown>)[f] !== undefined);
    if (!sent.length) return;
    if (!canSeeCosts(user.role)) throw forbidden('Поля стоимости недоступны вашей роли');
    throw badRequest(
      'USE_COSTS_ENDPOINT',
      'Стоимость задаётся через PUT /api/v1/tasks/:code/costs',
      { fields: sent },
    );
  }

  private async assertWorkType(db: DbOrTx, id: string) {
    const [wt] = await db.select().from(workTypes).where(eq(workTypes.id, id));
    if (!wt || !wt.isActive) throw badRequest('INVALID_WORK_TYPE', 'Тип работ не найден или выключен');
    return wt;
  }

  async create(projectCodeStr: string, dto: CreateTaskDto, user: AuthUser) {
    this.rejectCostFields(dto, user);
    const code = await this.db.transaction(async (tx) => {
      const project = await findProject(tx, projectCodeStr);
      assertEditable(project);
      await this.assertWorkType(tx, dto.workTypeId);

      // Номер работы — счётчик внутри проекта; блокировка строки проекта исключает гонку.
      const [{ taskSeq }] = await tx
        .update(projects)
        .set({ taskSeq: project.taskSeq + 1 })
        .where(eq(projects.id, project.id))
        .returning({ taskSeq: projects.taskSeq });
      const [{ maxPos }] = await tx
        .select({ maxPos: max(tasks.position) })
        .from(tasks)
        .where(and(eq(tasks.projectId, project.id), isNull(tasks.deletedAt)));

      const [task] = await tx
        .insert(tasks)
        .values({
          projectId: project.id,
          number: taskSeq,
          name: dto.name,
          description: dto.description?.trim() || null,
          workTypeId: dto.workTypeId,
          plannedHours: dto.plannedHours,
          actualHours: dto.actualHours ?? null,
          position: (maxPos ?? 0) + 1,
        })
        .returning();
      await tx.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, project.id));
      const tCode = taskCode(project.number, task.number);
      await this.audit.record(tx, user.id, [
        {
          projectId: project.id,
          entityType: 'TASK',
          entityId: task.id,
          entityCode: tCode,
          field: 'created',
          newValue: task.name,
        },
      ]);
      return tCode;
    });
    return this.get(code, user);
  }

  private auditBase(project: Project, task: Task) {
    return {
      projectId: project.id,
      entityType: 'TASK' as const,
      entityId: task.id,
      entityCode: taskCode(project.number, task.number),
    };
  }

  async update(code: string, dto: UpdateTaskDto, user: AuthUser) {
    this.rejectCostFields(dto, user);
    await this.db.transaction(async (tx) => {
      const { task, project } = await findTask(tx, code);
      assertEditable(project);
      if (task.version !== dto.version) throw versionConflict();

      const patch: Partial<Task> = {};
      if (dto.name !== undefined) patch.name = dto.name;
      if (dto.description !== undefined) patch.description = dto.description?.trim() || null;
      if (dto.plannedHours !== undefined) patch.plannedHours = dto.plannedHours;
      if (dto.actualHours !== undefined) patch.actualHours = dto.actualHours;
      const entries: AuditInput[] = diffEntries(this.auditBase(project, task), task, {
        name: patch.name,
        description: patch.description,
        plannedHours: patch.plannedHours,
        actualHours: patch.actualHours,
      });
      if (dto.workTypeId !== undefined && dto.workTypeId !== task.workTypeId) {
        const [oldWt] = await tx.select().from(workTypes).where(eq(workTypes.id, task.workTypeId));
        const newWt = await this.assertWorkType(tx, dto.workTypeId);
        patch.workTypeId = dto.workTypeId;
        entries.push({
          ...this.auditBase(project, task),
          field: 'workType',
          oldValue: oldWt?.name,
          newValue: newWt.name,
        });
      }

      const scopeChanged = SCOPE_FIELDS.some(
        (f) => patch[f] !== undefined && String(patch[f] ?? '') !== String(task[f] ?? ''),
      );
      if (scopeChanged && task.finalCost !== null && !task.changedAfterPricing) {
        patch.changedAfterPricing = true;
        entries.push({
          ...this.auditBase(project, task),
          field: 'changedAfterPricing',
          oldValue: false,
          newValue: true,
        });
      }

      const updated = await tx
        .update(tasks)
        .set({ ...patch, version: task.version + 1, updatedAt: new Date() })
        .where(and(eq(tasks.id, task.id), eq(tasks.version, dto.version)))
        .returning({ id: tasks.id });
      if (!updated.length) throw versionConflict();
      await tx.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, project.id));
      await this.audit.record(tx, user.id, entries);
    });
    return this.get(code, user);
  }

  /** Только владелец. Сохранение снимает отметку «изменена после оценки». */
  async setCosts(code: string, dto: SetCostsDto, user: AuthUser) {
    await this.db.transaction(async (tx) => {
      const { task, project } = await findTask(tx, code);
      assertEditable(project);
      if (task.version !== dto.version) throw versionConflict();

      const patch: Partial<Task> = { changedAfterPricing: false };
      if (dto.actualCost !== undefined) patch.actualCost = normalizeMoney(dto.actualCost);
      if (dto.finalCost !== undefined) patch.finalCost = normalizeMoney(dto.finalCost);

      const before = {
        ...task,
        actualCost: moneyOut(task.actualCost),
        finalCost: moneyOut(task.finalCost),
      };
      const entries = diffEntries(this.auditBase(project, task), before, {
        actualCost: patch.actualCost,
        finalCost: patch.finalCost,
        changedAfterPricing: patch.changedAfterPricing,
      });

      const updated = await tx
        .update(tasks)
        .set({ ...patch, version: task.version + 1, updatedAt: new Date() })
        .where(and(eq(tasks.id, task.id), eq(tasks.version, dto.version)))
        .returning({ id: tasks.id });
      if (!updated.length) throw versionConflict();
      await tx.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, project.id));
      await this.audit.record(tx, user.id, entries);
    });
    return this.get(code, user);
  }

  /** Только владелец: «Оценка актуальна» без изменения сумм. */
  async confirmPricing(code: string, user: AuthUser) {
    await this.db.transaction(async (tx) => {
      const { task, project } = await findTask(tx, code);
      assertEditable(project);
      if (!task.changedAfterPricing) return;
      await tx
        .update(tasks)
        .set({ changedAfterPricing: false, version: task.version + 1, updatedAt: new Date() })
        .where(eq(tasks.id, task.id));
      await this.audit.record(tx, user.id, [
        { ...this.auditBase(project, task), field: 'changedAfterPricing', oldValue: true, newValue: false },
      ]);
    });
    return this.get(code, user);
  }

  async reorder(projectCodeStr: string, dto: ReorderTasksDto, user: AuthUser) {
    await this.db.transaction(async (tx) => {
      const project = await findProject(tx, projectCodeStr);
      assertEditable(project);
      const live = await tx
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.projectId, project.id), isNull(tasks.deletedAt)));
      const liveIds = new Set(live.map((t) => t.id));
      if (dto.ids.length !== liveIds.size || !dto.ids.every((id) => liveIds.has(id))) {
        throw badRequest('INVALID_ORDER', 'Список должен содержать все работы проекта ровно по одному разу');
      }
      for (const [i, id] of dto.ids.entries()) {
        await tx.update(tasks).set({ position: i + 1 }).where(eq(tasks.id, id));
      }
      await tx.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, project.id));
    });
    return this.listByProject(projectCodeStr, user);
  }

  async remove(code: string, user: AuthUser) {
    await this.db.transaction(async (tx) => {
      const { task, project } = await findTask(tx, code);
      assertEditable(project);
      await tx.update(tasks).set({ deletedAt: new Date() }).where(eq(tasks.id, task.id));
      await tx.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, project.id));
      await this.audit.record(tx, user.id, [
        { ...this.auditBase(project, task), field: 'deleted', oldValue: task.name },
      ]);
    });
  }

  async history(code: string, user: AuthUser) {
    const { task, project } = await findTask(this.db, code);
    return this.audit.history(project.id, user.role, task.id);
  }

  /** Для экспорта: работы нескольких проектов одним запросом. */
  async rowsForProjects(projectIds: string[], role: Role) {
    if (!projectIds.length) return [];
    return this.select(
      this.db,
      role,
      and(inArray(tasks.projectId, projectIds), isNull(tasks.deletedAt)),
    );
  }
}
