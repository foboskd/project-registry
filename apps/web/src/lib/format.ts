import dayjs from 'dayjs';
import 'dayjs/locale/ru';
import type { ProjectStatus, Role } from './types';

dayjs.locale('ru');

export const STATUS: Record<ProjectStatus, { label: string; color: string }> = {
  DRAFT: { label: 'Черновик', color: 'default' },
  PRICING: { label: 'На оценке', color: 'blue' },
  PRICED: { label: 'Оценён', color: 'cyan' },
  IN_PROGRESS: { label: 'В работе', color: 'gold' },
  DONE: { label: 'Завершён', color: 'green' },
  CANCELLED: { label: 'Отменён', color: 'red' },
};

/** Подписи кнопок переходов статуса. */
export const TRANSITION_LABELS: Record<string, string> = {
  'DRAFT>PRICING': 'Передать на оценку',
  'PRICING>PRICED': 'Отметить «Оценён»',
  'PRICING>DRAFT': 'Вернуть на доработку',
  'PRICED>IN_PROGRESS': 'Взять в работу',
  'IN_PROGRESS>DONE': 'Завершить проект',
  'CANCELLED>DRAFT': 'Вернуть в черновик',
};

export const ROLE_LABELS: Record<Role, string> = {
  PM: 'РП',
  OWNER: 'Владелец',
  ADMIN: 'Администратор',
};

const moneyFmt = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const money = (v: string | number | null | undefined) =>
  v === null || v === undefined || v === '' ? '—' : `${moneyFmt.format(Number(v))} ₽`;

const hoursFmt = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

/** Часы: дробные значения с запятой, «—» для пустого. */
export const hours = (v: number | string | null | undefined) =>
  v === null || v === undefined || v === '' ? '—' : hoursFmt.format(Number(v));

export const dateTime = (v: string) => dayjs(v).format('DD.MM.YYYY HH:mm');

export const fileSize = (bytes: number | null) => {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
};

export const HISTORY_FIELDS: Record<string, string> = {
  created: 'Создание',
  deleted: 'Удаление',
  name: 'Наименование',
  summary: 'Краткое описание',
  description: 'Описание',
  plannedHours: 'Срок план, ч',
  actualHours: 'Срок факт, ч',
  workType: 'Тип работ',
  manager: 'РП',
  owner: 'Владелец',
  status: 'Статус',
  attachment: 'Вложение',
  actualCost: 'Фактическая стоимость',
  finalCost: 'Итоговая стоимость',
  changedAfterPricing: 'Изменена после оценки',
  cancelReason: 'Причина отмены',
  // Записи журнала до перехода на часы.
  plannedDays: 'Срок план',
  actualDays: 'Срок факт',
  contract: 'Договор',
  invoice: 'Счёт',
  customerSigned: 'Документы подписаны заказчиком',
  paymentReceived: 'Средства поступили, договор закрыт',
};

export function historyValue(field: string, value: string | null): string {
  if (value === null) return '—';
  if (field === 'status') return STATUS[value as ProjectStatus]?.label ?? value;
  if (field === 'actualCost' || field === 'finalCost') return money(value);
  if (field === 'changedAfterPricing' || field === 'customerSigned' || field === 'paymentReceived') {
    return value === 'true' ? 'да' : 'нет';
  }
  return value;
}
