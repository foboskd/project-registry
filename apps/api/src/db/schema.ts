import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

export const userRole = pgEnum('user_role', ['PM', 'OWNER', 'ADMIN']);
export const projectStatus = pgEnum('project_status', [
  'DRAFT',
  'PRICING',
  'PRICED',
  'IN_PROGRESS',
  'DONE',
  'CANCELLED',
]);
export const attachmentKind = pgEnum('attachment_kind', ['FILE', 'LINK']);
/** GENERAL — постановка/материалы; CONTRACT и INVOICE — документы владельца (договор, счёт). */
export const attachmentCategory = pgEnum('attachment_category', ['GENERAL', 'CONTRACT', 'INVOICE']);
export const auditEntity = pgEnum('audit_entity', ['PROJECT', 'TASK']);

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  fullName: varchar('full_name', { length: 255 }).notNull(),
  role: userRole('role').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  passwordHash: text('password_hash').notNull(),
  ...timestamps,
});

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const workTypes = pgTable('work_types', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 64 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
});

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Порядковый номер; человекочитаемый код PRJ-000123 строится из него.
    number: serial('number').notNull().unique(),
    name: varchar('name', { length: 255 }).notNull(),
    summary: text('summary'),
    status: projectStatus('status').notNull().default('DRAFT'),
    managerId: uuid('manager_id')
      .notNull()
      .references(() => users.id),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    // Счётчик номеров работ внутри проекта; номера удалённых работ не переиспользуются.
    taskSeq: integer('task_seq').notNull().default(0),
    // Отметки владельца: документы подписаны заказчиком; средства поступили, договор закрыт.
    customerSigned: boolean('customer_signed').notNull().default(false),
    paymentReceived: boolean('payment_received').notNull().default(false),
    // Отмена: причина свободным текстом, кто и когда отменил.
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    version: integer('version').notNull().default(1),
    // Мягкое удаление: проект в корзине, администратор может восстановить или удалить окончательно.
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references(() => users.id),
    ...timestamps,
  },
  (t) => [index('projects_status_idx').on(t.status)],
);

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    number: integer('number').notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    workTypeId: uuid('work_type_id')
      .notNull()
      .references(() => workTypes.id),
    // Сроки в часах, допускаются дробные значения (до сотых).
    plannedHours: numeric('planned_hours', { precision: 10, scale: 2, mode: 'number' }).notNull(),
    actualHours: numeric('actual_hours', { precision: 10, scale: 2, mode: 'number' }),
    // Денежные поля: видит и меняет только владелец.
    actualCost: numeric('actual_cost', { precision: 14, scale: 2 }),
    finalCost: numeric('final_cost', { precision: 14, scale: 2 }),
    changedAfterPricing: boolean('changed_after_pricing').notNull().default(false),
    position: integer('position').notNull().default(0),
    version: integer('version').notNull().default(1),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('tasks_project_number_uq').on(t.projectId, t.number),
    index('tasks_project_idx').on(t.projectId),
    check('tasks_planned_hours_positive', sql`${t.plannedHours} > 0`),
  ],
);

export const attachments = pgTable(
  'attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').references(() => projects.id),
    taskId: uuid('task_id').references(() => tasks.id),
    kind: attachmentKind('kind').notNull(),
    category: attachmentCategory('category').notNull().default('GENERAL'),
    title: varchar('title', { length: 255 }).notNull(),
    url: text('url'),
    storageKey: text('storage_key'),
    fileName: text('file_name'),
    mimeType: text('mime_type'),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    uploadedBy: uuid('uploaded_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('attachments_project_idx').on(t.projectId),
    index('attachments_task_idx').on(t.taskId),
    check(
      'attachments_one_parent',
      sql`(${t.projectId} IS NULL) <> (${t.taskId} IS NULL)`,
    ),
  ],
);

export const auditEntries = pgTable(
  'audit_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Проект, к которому относится запись (для работ — родительский), чтобы выдавать историю одним запросом.
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    entityType: auditEntity('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    entityCode: varchar('entity_code', { length: 64 }).notNull(),
    field: varchar('field', { length: 64 }).notNull(),
    oldValue: text('old_value'),
    newValue: text('new_value'),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_project_idx').on(t.projectId, t.createdAt),
    index('audit_entity_idx').on(t.entityId),
  ],
);

export type User = typeof users.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type Attachment = typeof attachments.$inferSelect;
export type AttachmentCategory = (typeof attachmentCategory.enumValues)[number];
export type Role = (typeof userRole.enumValues)[number];
export type ProjectStatus = (typeof projectStatus.enumValues)[number];
