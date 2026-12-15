/** Человекочитаемые номера: PRJ-000123 для проекта, PRJ-000123-07 для работы. */

export function projectCode(n: number): string {
  return `PRJ-${String(n).padStart(6, '0')}`;
}

export function taskCode(projectNumber: number, taskNumber: number): string {
  return `${projectCode(projectNumber)}-${String(taskNumber).padStart(2, '0')}`;
}

export function parseProjectCode(code: string): number | null {
  const m = /^PRJ-(\d{1,9})$/i.exec(code.trim());
  return m ? Number(m[1]) : null;
}

export function parseTaskCode(code: string): { project: number; task: number } | null {
  const m = /^PRJ-(\d{1,9})-(\d{1,6})$/i.exec(code.trim());
  return m ? { project: Number(m[1]), task: Number(m[2]) } : null;
}
