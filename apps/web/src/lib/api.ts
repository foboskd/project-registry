export const API = '/api/v1';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

type Options = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  json?: unknown;
  form?: FormData;
};

/** Обёртка над fetch: единый формат ошибок, переход на вход при 401. */
export async function api<T = unknown>(path: string, opts: Options = {}): Promise<T> {
  const headers: Record<string, string> = {};
  let body: BodyInit | undefined;
  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.json);
  } else if (opts.form) {
    body = opts.form;
  }

  const res = await fetch(`${API}${path}`, {
    method: opts.method ?? (body ? 'POST' : 'GET'),
    headers,
    body,
    credentials: 'same-origin',
  });

  if (res.status === 401 && !path.startsWith('/auth/login') && typeof window !== 'undefined') {
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.href = `/login?next=${next}`;
    throw new ApiError(401, 'UNAUTHORIZED', 'Требуется вход');
  }
  if (res.status === 204) return undefined as T;

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      res.status,
      data.code ?? 'ERROR',
      data.message ?? `Ошибка ${res.status}`,
      data.details,
    );
  }
  return data as T;
}

export const errorText = (e: unknown) =>
  e instanceof ApiError
    ? Array.isArray(e.details) && e.code === 'VALIDATION_ERROR'
      ? `${e.message}: ${(e.details as string[]).join('; ')}`
      : e.message
    : 'Не удалось выполнить запрос';
