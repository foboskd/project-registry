/** Деньги: numeric(14,2) в БД, строка "125000.00" в API. */
export const MONEY_PATTERN = /^\d{1,12}(\.\d{1,2})?$/;

export function normalizeMoney(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  const [int, frac = ''] = value.split('.');
  return `${BigInt(int).toString()}.${frac.padEnd(2, '0')}`;
}

/** Postgres отдаёт numeric строкой; приводим к виду с двумя знаками. */
export function moneyOut(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return Number(value).toFixed(2);
}
