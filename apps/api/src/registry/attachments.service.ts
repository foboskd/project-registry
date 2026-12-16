import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { and, asc, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { AuthUser } from '../auth/auth.decorators';
import { projectCode, taskCode } from '../common/codes';
import { badRequest, notFound } from '../common/errors';
import { DB, type Db } from '../db/db.module';
import {
  attachments,
  projects,
  tasks,
  users,
  type AttachmentCategory,
  type Project,
  type Task,
} from '../db/schema';
import { STORAGE, type FileStorage } from '../storage/storage';
import { AuditService } from './audit.service';
import type { AddAttachmentDto } from './dto';
import { assertEditable, findProject, findTask } from './lookup';
import { canSeeCosts } from './visibility';

/** Документы владельца: категория вложения → поле журнала. */
export const DOC_CATEGORIES = { contract: 'CONTRACT', invoice: 'INVOICE' } as const;
export type DocKind = keyof typeof DOC_CATEGORIES;
const auditField = (c: AttachmentCategory) =>
  c === 'CONTRACT' ? 'contract' : c === 'INVOICE' ? 'invoice' : 'attachment';

/** Исполняемые файлы не принимаем. */
const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.com', '.msi', '.scr', '.ps1', '.vbs', '.sh', '.jar', '.dll', '.apk',
]);

export const maxUploadBytes = () => Number(process.env.MAX_UPLOAD_MB ?? 50) * 1024 * 1024;

export interface UploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/** Multer отдаёт имя файла в latin1; восстанавливаем UTF-8 (кириллица в именах). */
const decodeName = (name: string) => {
  const utf8 = Buffer.from(name, 'latin1').toString('utf8');
  return utf8.includes('�') ? name : utf8;
};

@Injectable()
export class AttachmentsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(STORAGE) private readonly storage: FileStorage,
    private readonly audit: AuditService,
  ) {}

  async listFor(parent: { projectId?: string; taskId?: string }, category: AttachmentCategory = 'GENERAL') {
    const rows = await this.db
      .select({
        id: attachments.id,
        kind: attachments.kind,
        title: attachments.title,
        url: attachments.url,
        fileName: attachments.fileName,
        mimeType: attachments.mimeType,
        sizeBytes: attachments.sizeBytes,
        createdAt: attachments.createdAt,
        uploadedById: users.id,
        uploadedByName: users.fullName,
      })
      .from(attachments)
      .innerJoin(users, eq(users.id, attachments.uploadedBy))
      .where(
        and(
          parent.projectId
            ? eq(attachments.projectId, parent.projectId)
            : eq(attachments.taskId, parent.taskId!),
          eq(attachments.category, category),
        ),
      )
      .orderBy(asc(attachments.createdAt));
    return rows.map(({ uploadedById, uploadedByName, ...a }) => ({
      ...a,
      uploadedBy: { id: uploadedById, fullName: uploadedByName },
    }));
  }

  async countByTasks(taskIds: string[]) {
    const map = new Map<string, number>();
    if (!taskIds.length) return map;
    const rows = await this.db
      .select({ taskId: attachments.taskId, n: count() })
      .from(attachments)
      .where(inArray(attachments.taskId, taskIds))
      .groupBy(attachments.taskId);
    for (const r of rows) map.set(r.taskId!, Number(r.n));
    return map;
  }

  private checkFile(file: UploadedFile) {
    const ext = path.extname(decodeName(file.originalname)).toLowerCase();
    if (BLOCKED_EXTENSIONS.has(ext)) {
      throw badRequest('FILE_TYPE_NOT_ALLOWED', `Файлы ${ext} загружать нельзя`);
    }
  }

  async addToProject(code: string, file: UploadedFile | undefined, dto: AddAttachmentDto, user: AuthUser) {
    const project = await findProject(this.db, code);
    assertEditable(project);
    return this.add({ project }, file, dto, user, true);
  }

  /** Договор или счёт проекта. Только владелец; можно и в закрытом проекте. */
  async addDocument(code: string, kind: DocKind, file: UploadedFile | undefined, user: AuthUser) {
    const category = DOC_CATEGORIES[kind];
    if (!category) throw notFound('Неизвестный тип документа');
    if (!file) throw badRequest('NOTHING_TO_ATTACH', 'Передайте файл (поле file)');
    const project = await findProject(this.db, code);
    return this.add({ project }, file, {}, user, false, category);
  }

  async addToTask(code: string, file: UploadedFile | undefined, dto: AddAttachmentDto, user: AuthUser) {
    const { project, task } = await findTask(this.db, code);
    assertEditable(project);
    return this.add({ project, task }, file, dto, user, false);
  }

  private async add(
    target: { project: Project; task?: Task },
    file: UploadedFile | undefined,
    dto: AddAttachmentDto,
    user: AuthUser,
    linksAllowed: boolean,
    category: AttachmentCategory = 'GENERAL',
  ) {
    const { project, task } = target;
    let values: typeof attachments.$inferInsert;

    if (file) {
      this.checkFile(file);
      const fileName = decodeName(file.originalname);
      const key = `${projectCode(project.number)}/${randomUUID()}`;
      await this.storage.put(key, file.buffer, file.mimetype || 'application/octet-stream');
      values = {
        kind: 'FILE',
        title: (dto.title || fileName).slice(0, 255),
        storageKey: key,
        fileName,
        mimeType: file.mimetype || 'application/octet-stream',
        sizeBytes: file.size,
        uploadedBy: user.id,
      };
    } else if (dto.url) {
      if (!linksAllowed) throw badRequest('LINKS_NOT_ALLOWED', 'К работе прикладываются только файлы');
      values = { kind: 'LINK', title: (dto.title || dto.url).slice(0, 255), url: dto.url, uploadedBy: user.id };
    } else {
      throw badRequest('NOTHING_TO_ATTACH', 'Передайте файл (поле file) или ссылку (поле url)');
    }

    values.category = category;
    if (task) values.taskId = task.id;
    else values.projectId = project.id;

    const [created] = await this.db.transaction(async (tx) => {
      const row = await tx.insert(attachments).values(values).returning();
      await tx.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, project.id));
      await this.audit.record(tx, user.id, [
        {
          projectId: project.id,
          entityType: task ? 'TASK' : 'PROJECT',
          entityId: task?.id ?? project.id,
          entityCode: task ? taskCode(project.number, task.number) : projectCode(project.number),
          field: auditField(category),
          newValue: values.title,
        },
      ]);
      return row;
    });
    return created;
  }

  /** Вложение вместе с проектом и работой, к которым оно относится (удалённые не выдаются). */
  private async load(id: string) {
    const [row] = await this.db
      .select({ attachment: attachments, project: projects, task: tasks })
      .from(attachments)
      .leftJoin(tasks, eq(tasks.id, attachments.taskId))
      .innerJoin(
        projects,
        and(
          eq(projects.id, sql`coalesce(${tasks.projectId}, ${attachments.projectId})`),
          isNull(projects.deletedAt),
        ),
      )
      .where(eq(attachments.id, id));
    if (!row || (row.task && row.task.deletedAt)) throw notFound('Вложение не найдено');
    return row;
  }

  async download(
    id: string,
    user: AuthUser,
  ): Promise<{ stream: Readable; fileName: string; mimeType: string; size: number }> {
    const { attachment } = await this.load(id);
    // Для РП документов владельца не существует.
    if (attachment.category !== 'GENERAL' && !canSeeCosts(user.role)) throw notFound('Вложение не найдено');
    if (attachment.kind !== 'FILE' || !attachment.storageKey) {
      throw badRequest('NOT_A_FILE', 'Это ссылка, а не файл');
    }
    return {
      stream: await this.storage.get(attachment.storageKey),
      fileName: attachment.fileName ?? 'file',
      mimeType: attachment.mimeType ?? 'application/octet-stream',
      size: attachment.sizeBytes ?? 0,
    };
  }

  async remove(id: string, user: AuthUser) {
    const { attachment, project, task } = await this.load(id);
    if (attachment.category !== 'GENERAL') {
      if (!canSeeCosts(user.role)) throw notFound('Вложение не найдено');
    } else {
      assertEditable(project);
    }
    await this.db.transaction(async (tx) => {
      await tx.delete(attachments).where(eq(attachments.id, id));
      await tx.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, project.id));
      await this.audit.record(tx, user.id, [
        {
          projectId: project.id,
          entityType: task ? 'TASK' : 'PROJECT',
          entityId: task?.id ?? project.id,
          entityCode: task ? taskCode(project.number, task.number) : projectCode(project.number),
          field: auditField(attachment.category),
          oldValue: attachment.title,
        },
      ]);
    });
    if (attachment.storageKey) await this.storage.remove(attachment.storageKey).catch(() => undefined);
  }
}
