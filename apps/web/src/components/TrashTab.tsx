'use client';

import { DeleteOutlined, RollbackOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Popconfirm, Space, Table, Typography } from 'antd';
import { api, errorText } from '@/lib/api';
import { dateTime } from '@/lib/format';
import type { TrashItem } from '@/lib/types';
import { StatusTag } from './StatusTag';

/** Корзина удалённых проектов: восстановление и окончательное удаление. */
export function TrashTab() {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['admin-trash'],
    queryFn: () => api<{ items: TrashItem[] }>('/admin/trash'),
  });

  const run = async (p: TrashItem, action: 'restore' | 'purge') => {
    try {
      if (action === 'restore') await api(`/admin/trash/${p.code}/restore`, { method: 'POST' });
      else await api(`/admin/trash/${p.code}`, { method: 'DELETE' });
      message.success(action === 'restore' ? `Проект ${p.code} восстановлен` : `Проект ${p.code} удалён окончательно`);
      void qc.invalidateQueries({ queryKey: ['admin-trash'] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
    } catch (e) {
      message.error(errorText(e));
    }
  };

  return (
    <>
      <Typography.Paragraph type="secondary">
        Сюда попадают удалённые проекты. Восстановленный проект возвращается в реестр в том же статусе. Окончательное
        удаление стирает проект, работы, файлы и историю без возможности вернуть.
      </Typography.Paragraph>
      <Table<TrashItem>
        rowKey="code"
        size="small"
        loading={isLoading}
        dataSource={data?.items}
        pagination={{ pageSize: 20, hideOnSinglePage: true }}
        locale={{ emptyText: 'Корзина пуста' }}
        columns={[
          { title: 'Номер', dataIndex: 'code', width: 130 },
          { title: 'Наименование', dataIndex: 'name' },
          { title: 'Статус', dataIndex: 'status', width: 130, render: (s: TrashItem['status']) => <StatusTag status={s} /> },
          { title: 'Удалил', dataIndex: 'deletedBy', width: 180, render: (v: string | null) => v ?? '—' },
          { title: 'Когда', dataIndex: 'deletedAt', width: 150, render: dateTime },
          {
            title: '',
            key: 'actions',
            width: 260,
            render: (_, p) => (
              <Space>
                <Button size="small" icon={<RollbackOutlined />} onClick={() => run(p, 'restore')}>
                  Восстановить
                </Button>
                <Popconfirm
                  title={`Удалить ${p.code} окончательно?`}
                  description="Проект, работы, файлы и история будут стёрты без возможности восстановления."
                  okText="Удалить навсегда"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => run(p, 'purge')}
                >
                  <Button size="small" danger icon={<DeleteOutlined />}>
                    Удалить навсегда
                  </Button>
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />
    </>
  );
}
