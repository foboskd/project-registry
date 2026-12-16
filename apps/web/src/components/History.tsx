'use client';

import { useQuery } from '@tanstack/react-query';
import { Table } from 'antd';
import { api } from '@/lib/api';
import { dateTime, HISTORY_FIELDS, historyValue } from '@/lib/format';
import type { HistoryEntry } from '@/lib/types';

function describe(e: HistoryEntry) {
  if (e.field === 'created') return `Создано: ${e.newValue}`;
  if (e.field === 'deleted') return `Удалено: ${e.oldValue}`;
  if (e.field === 'restored') return `Восстановлено из корзины: ${e.newValue}`;
  if (e.field === 'cancelReason') return `Причина отмены: ${e.newValue}`;
  if (e.field === 'attachment') {
    return e.newValue ? `Добавлено вложение: ${e.newValue}` : `Удалено вложение: ${e.oldValue}`;
  }
  if (e.field === 'contract' || e.field === 'invoice') {
    const what = e.field === 'contract' ? 'договора' : 'счёта';
    return e.newValue ? `Добавлен файл ${what}: ${e.newValue}` : `Удалён файл ${what}: ${e.oldValue}`;
  }
  const label = HISTORY_FIELDS[e.field] ?? e.field;
  return `${label}: ${historyValue(e.field, e.oldValue)} → ${historyValue(e.field, e.newValue)}`;
}

/** Журнал изменений проекта или работы. Записи о стоимости API выдаёт только владельцу. */
export function History({ path, showEntity }: { path: string; showEntity: boolean }) {
  const { data, isLoading } = useQuery({
    queryKey: ['history', path],
    queryFn: () => api<{ items: HistoryEntry[] }>(path),
  });
  return (
    <Table
      rowKey="id"
      size="small"
      loading={isLoading}
      dataSource={data?.items}
      pagination={{ pageSize: 20, hideOnSinglePage: true }}
      columns={[
        { title: 'Когда', dataIndex: 'createdAt', width: 140, render: dateTime },
        { title: 'Кто', key: 'user', width: 180, render: (_, e) => e.user.fullName },
        ...(showEntity ? [{ title: 'Объект', dataIndex: 'entityCode', width: 150 }] : []),
        { title: 'Изменение', key: 'change', render: (_, e) => describe(e) },
      ]}
    />
  );
}
