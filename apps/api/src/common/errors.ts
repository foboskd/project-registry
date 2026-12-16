import { HttpException, HttpStatus } from '@nestjs/common';

/** Ошибка API в едином формате { code, message, details }. */
export class ApiError extends HttpException {
  constructor(
    status: HttpStatus,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super({ code, message, details }, status);
  }
}

export const notFound = (what = 'Запись не найдена') =>
  new ApiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', what);

export const forbidden = (message = 'Недостаточно прав') =>
  new ApiError(HttpStatus.FORBIDDEN, 'FORBIDDEN', message);

export const badRequest = (code: string, message: string, details?: unknown) =>
  new ApiError(HttpStatus.BAD_REQUEST, code, message, details);

export const conflict = (code: string, message: string, details?: unknown) =>
  new ApiError(HttpStatus.CONFLICT, code, message, details);

export const versionConflict = () =>
  conflict(
    'VERSION_CONFLICT',
    'Данные изменил другой пользователь. Обновите страницу и повторите изменение.',
  );

export const projectDone = () =>
  conflict('PROJECT_DONE', 'Проект завершён и доступен только для чтения.');

export const projectCancelled = () =>
  conflict('PROJECT_CANCELLED', 'Проект отменён и доступен только для чтения.');
