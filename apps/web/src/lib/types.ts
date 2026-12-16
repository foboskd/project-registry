export type Role = 'PM' | 'OWNER' | 'ADMIN';
export type ProjectStatus = 'DRAFT' | 'PRICING' | 'PRICED' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';

export interface Me {
  id: string;
  email: string;
  fullName: string;
  role: Role;
}

export interface UserRef {
  id: string;
  fullName: string;
}

export interface Attachment {
  id: string;
  kind: 'FILE' | 'LINK';
  title: string;
  url: string | null;
  fileName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  createdAt: string;
  uploadedBy: UserRef;
}

/** Денежные поля приходят только владельцу: у РП этих ключей в ответе нет. */
export interface Totals {
  tasksCount: number;
  plannedHours: number;
  actualHours: number;
  actualCost?: string;
  finalCost?: string;
  pricedTasksCount?: number;
  changedAfterPricingCount?: number;
}

export interface ProjectListItem {
  id: string;
  code: string;
  name: string;
  summary: string | null;
  status: ProjectStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
  manager: UserRef;
  owner: UserRef;
  totals: Totals;
  cancelReason: string | null;
  cancelledAt: string | null;
  /** Отметки владельца: у РП этих ключей в ответе нет. */
  customerSigned?: boolean;
  paymentReceived?: boolean;
}

export interface Project extends ProjectListItem {
  attachments: Attachment[];
  /** Договор и счёт: приходят только владельцу. */
  documents?: { contract: Attachment[]; invoice: Attachment[] };
  allowedTransitions: ProjectStatus[];
  canDelete: boolean;
}

export interface WorkType {
  id: string;
  code: string;
  name: string;
}

export interface Task {
  id: string;
  code: string;
  name: string;
  description: string | null;
  workType: WorkType;
  plannedHours: number;
  actualHours: number | null;
  position: number;
  project: { code: string; name: string };
  version: number;
  createdAt: string;
  updatedAt: string;
  attachmentsCount?: number;
  actualCost?: string | null;
  finalCost?: string | null;
  changedAfterPricing?: boolean;
}

export interface TaskDetails extends Task {
  projectStatus: ProjectStatus;
  attachments: Attachment[];
}

export interface HistoryEntry {
  id: string;
  entityType: 'PROJECT' | 'TASK';
  entityCode: string;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  createdAt: string;
  user: UserRef;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  size: number;
}

export interface AdminUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  isActive: boolean;
  createdAt: string;
}

export interface AdminWorkType extends WorkType {
  sortOrder: number;
  isActive: boolean;
}

export interface InboxItem {
  code: string;
  name: string;
  status: ProjectStatus;
  action: string;
  details?: string;
  updatedAt: string;
}

export interface TrashItem {
  code: string;
  name: string;
  status: ProjectStatus;
  deletedAt: string;
  deletedBy: string | null;
}
