import type { Role } from '../db/schema';

/**
 * Поля, которые видит только владелец. Это единственное место, где перечислены
 * «денежные» поля: от него зависят выборки из БД, журнал и экспорт.
 */
export const OWNER_ONLY_FIELDS = ['actualCost', 'finalCost', 'changedAfterPricing'] as const;

export const canSeeCosts = (role: Role) => role === 'OWNER';
