'use client';

import { useQueryClient } from '@tanstack/react-query';
import { App } from 'antd';
import { api, ApiError, errorText } from './api';
import type { Task, TaskDetails } from './types';

/**
 * Правки работы. После ответа API строка в кэше заменяется свежей (с новой version),
 * поэтому несколько правок подряд не упираются в конфликт версий.
 */
export function useTaskMutations(projectCode: string) {
  const qc = useQueryClient();
  const { message } = App.useApp();

  const applied = (task: TaskDetails) => {
    qc.setQueryData<{ items: Task[] }>(['tasks', projectCode], (old) =>
      old
        ? {
            items: old.items.map((t) =>
              t.id === task.id ? { ...t, ...task, attachmentsCount: t.attachmentsCount } : t,
            ),
          }
        : old,
    );
    qc.setQueryData(['task', task.code], task);
    void qc.invalidateQueries({ queryKey: ['project', projectCode] });
    void qc.invalidateQueries({ queryKey: ['history'] });
    void qc.invalidateQueries({ queryKey: ['inbox'] });
  };

  const fail = (e: unknown) => {
    message.error(errorText(e));
    if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
      void qc.invalidateQueries({ queryKey: ['tasks', projectCode] });
    }
    throw e;
  };

  return {
    patch: (task: Pick<Task, 'code' | 'version'>, patch: Record<string, unknown>) =>
      api<TaskDetails>(`/tasks/${task.code}`, {
        method: 'PATCH',
        json: { version: task.version, ...patch },
      }).then(applied, fail),

    setCosts: (task: Pick<Task, 'code' | 'version'>, costs: { actualCost?: string | null; finalCost?: string | null }) =>
      api<TaskDetails>(`/tasks/${task.code}/costs`, {
        method: 'PUT',
        json: { version: task.version, ...costs },
      }).then(applied, fail),

    confirmPricing: (task: Pick<Task, 'code'>) =>
      api<TaskDetails>(`/tasks/${task.code}/confirm-pricing`, { method: 'POST' }).then(applied, fail),
  };
}
