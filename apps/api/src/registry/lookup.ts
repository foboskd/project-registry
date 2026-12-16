import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { parseProjectCode, parseTaskCode } from '../common/codes';
import { notFound, projectCancelled, projectDone } from '../common/errors';
import type { DbOrTx } from '../db/db.module';
import { projects, tasks, type Project, type Task } from '../db/schema';

export async function findProject(db: DbOrTx, code: string): Promise<Project> {
  const number = parseProjectCode(code);
  if (number === null) throw notFound('Проект не найден');
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.number, number), isNull(projects.deletedAt)));
  if (!project) throw notFound('Проект не найден');
  return project;
}

export async function findTask(db: DbOrTx, code: string): Promise<{ task: Task; project: Project }> {
  const parsed = parseTaskCode(code);
  if (!parsed) throw notFound('Работа не найдена');
  const [row] = await db
    .select({ task: tasks, project: projects })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(
      and(
        eq(projects.number, parsed.project),
        eq(tasks.number, parsed.task),
        isNull(tasks.deletedAt),
        isNull(projects.deletedAt),
      ),
    );
  if (!row) throw notFound('Работа не найдена');
  return row;
}

export function assertEditable(project: Project) {
  if (project.status === 'DONE') throw projectDone();
  if (project.status === 'CANCELLED') throw projectCancelled();
}

/** Проект из корзины (мягко удалённый). */
export async function findDeletedProject(db: DbOrTx, code: string): Promise<Project> {
  const number = parseProjectCode(code);
  if (number === null) throw notFound('Проект не найден');
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.number, number), isNotNull(projects.deletedAt)));
  if (!project) throw notFound('Проекта нет в корзине');
  return project;
}
