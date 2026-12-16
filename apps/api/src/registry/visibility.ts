import type { Role } from '../db/schema';

/**
 * Поля, которые видит только владелец. Это единственное место, где перечислены
 * «денежные» поля: от него зависят выборки из БД, журнал и экспорт.
 */
export const OWNER_ONLY_FIELDS = ['actualCost', 'finalCost', 'changedAfterPricing'] as const;

/**
 * Документы и отметки владельца по проекту (договор, счёт, подписание, оплата).
 * РП их не видит: ни в карточке, ни в реестре, ни в журнале, ни в выгрузке.
 */
export const OWNER_DOC_FIELDS = ['contract', 'invoice', 'customerSigned', 'paymentReceived'] as const;

/** Поля журнала, скрытые от всех, кроме владельца. */
export const OWNER_ONLY_AUDIT_FIELDS = [...OWNER_ONLY_FIELDS, ...OWNER_DOC_FIELDS];

export const canSeeCosts = (role: Role) => role === 'OWNER';
