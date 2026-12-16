'use client';

import { useQuery } from '@tanstack/react-query';
import { Alert, Empty, Table, Typography } from 'antd';
import Link from 'next/link';
import { StatusTag } from '@/components/StatusTag';
import { api, errorText } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useMe } from '@/lib/hooks';
import type { InboxItem } from '@/lib/types';

/** «Ждут моего действия»: проекты, где следующий шаг за текущим пользователем. */
export default function InboxPage() {
  const { data: me } = useMe();
  const { data, isLoading, error } = useQuery({
    queryKey: ['inbox'],
    queryFn: () => api<{ items: InboxItem[]; total: number }>('/inbox'),
    enabled: !!me && me.role !== 'ADMIN',
  });

  return (
    <div className="page">
      <div className="toolbar">
        <Typography.Title level={3} style={{ margin: 0 }}>
          Ждут моего действия
        </Typography.Title>
      </div>
      {me?.role === 'ADMIN' ? (
        <Alert type="info" showIcon message="У администратора нет действий по проектам." />
      ) : error ? (
        <Alert type="error" showIcon message={errorText(error)} />
      ) : (
        <Table<InboxItem>
          rowKey={(i) => `${i.code}:${i.action}`}
          loading={isLoading}
          dataSource={data?.items}
          pagination={{ pageSize: 50, hideOnSinglePage: true }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Всё сделано, ничего не ждёт" /> }}
          columns={[
            {
              title: 'Что сделать',
              key: 'action',
              render: (_, i) => (
                <div>
                  <Typography.Text strong>{i.action}</Typography.Text>
                  {i.details && (
                    <div>
                      <Typography.Text type="secondary">{i.details}</Typography.Text>
                    </div>
                  )}
                </div>
              ),
            },
            {
              title: 'Проект',
              key: 'project',
              render: (_, i) => (
                <Link href={`/projects/${i.code}`}>
                  {i.code} · {i.name}
                </Link>
              ),
            },
            { title: 'Статус', dataIndex: 'status', width: 130, render: (s: InboxItem['status']) => <StatusTag status={s} /> },
            { title: 'Обновлён', dataIndex: 'updatedAt', width: 150, render: dateTime },
          ]}
        />
      )}
    </div>
  );
}
