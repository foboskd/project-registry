'use client';

import {
  CheckCircleOutlined,
  DownloadOutlined,
  ExclamationCircleOutlined,
  FileDoneOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Alert, Button, Input, Select, Table, Tooltip, Typography } from 'antd';
import type { ColumnsType, TablePaginationConfig } from 'antd/es/table';
import type { SorterResult } from 'antd/es/table/interface';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { StatusTag } from '@/components/StatusTag';
import { API, api, errorText } from '@/lib/api';
import { dateTime, hours, money, STATUS } from '@/lib/format';
import { useMe, useUserOptions } from '@/lib/hooks';
import type { Paged, ProjectListItem, ProjectStatus } from '@/lib/types';

interface Filters {
  search?: string;
  status?: ProjectStatus;
  managerId?: string;
  ownerId?: string;
  page: number;
  size: number;
  sort: string;
}

const toQuery = (f: Partial<Filters>) =>
  new URLSearchParams(
    Object.entries(f)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => [k, String(v)]),
  ).toString();

export default function RegistryPage() {
  const { data: me } = useMe();
  const isOwner = me?.role === 'OWNER';
  const canCreate = me?.role === 'PM' || isOwner;
  const managers = useUserOptions('PM');
  const owners = useUserOptions('OWNER');
  const [f, setF] = useState<Filters>({ page: 1, size: 20, sort: 'updatedAt:desc' });

  const { data, isFetching, error } = useQuery({
    queryKey: ['projects', f],
    queryFn: () => api<Paged<ProjectListItem>>(`/projects?${toQuery(f)}`),
    placeholderData: keepPreviousData,
  });

  const columns = useMemo<ColumnsType<ProjectListItem>>(() => {
    const cols: ColumnsType<ProjectListItem> = [
      {
        title: 'Номер',
        dataIndex: 'code',
        key: 'code',
        sorter: true,
        width: 130,
        render: (code: string) => <Link href={`/projects/${code}`}>{code}</Link>,
      },
      {
        title: 'Наименование',
        dataIndex: 'name',
        key: 'name',
        sorter: true,
        render: (name: string, p) => <Link href={`/projects/${p.code}`}>{name}</Link>,
      },
      {
        title: 'Статус',
        dataIndex: 'status',
        key: 'status',
        sorter: true,
        width: 120,
        render: (s: ProjectStatus, p) =>
          s === 'CANCELLED' && p.cancelReason ? (
            <Tooltip title={`Причина: ${p.cancelReason}`}>
              <span>
                <StatusTag status={s} />
              </span>
            </Tooltip>
          ) : (
            <StatusTag status={s} />
          ),
      },
      { title: 'РП', key: 'manager', render: (_, p) => p.manager.fullName },
      { title: 'Владелец', key: 'owner', render: (_, p) => p.owner.fullName },
      { title: 'Работ', key: 'tasks', width: 70, align: 'right', render: (_, p) => p.totals.tasksCount },
      {
        title: 'Срок план, ч',
        key: 'planned',
        width: 110,
        align: 'right',
        render: (_, p) => hours(p.totals.plannedHours),
      },
    ];
    if (isOwner) {
      cols.push(
        {
          title: 'Итоговая стоимость',
          key: 'finalCost',
          align: 'right',
          width: 160,
          render: (_, p) => money(p.totals.finalCost),
        },
        {
          title: 'Оценено',
          key: 'priced',
          width: 110,
          render: (_, p) => (
            <span>
              {p.totals.pricedTasksCount} из {p.totals.tasksCount}{' '}
              {!!p.totals.changedAfterPricingCount && (
                <Tooltip title={`Изменены после оценки: ${p.totals.changedAfterPricingCount}`}>
                  <ExclamationCircleOutlined style={{ color: '#fa8c16' }} />
                </Tooltip>
              )}
            </span>
          ),
        },
        {
          title: 'Документы',
          key: 'docs',
          width: 110,
          render: (_, p) => (
            <span style={{ fontSize: 16, whiteSpace: 'nowrap' }}>
              <Tooltip title={p.customerSigned ? 'Документы подписаны заказчиком' : 'Документы не подписаны'}>
                <FileDoneOutlined style={{ color: p.customerSigned ? '#52c41a' : '#d9d9d9', marginRight: 8 }} />
              </Tooltip>
              <Tooltip title={p.paymentReceived ? 'Средства поступили, договор закрыт' : 'Оплаты нет'}>
                <CheckCircleOutlined style={{ color: p.paymentReceived ? '#52c41a' : '#d9d9d9' }} />
              </Tooltip>
            </span>
          ),
        },
      );
    }
    cols.push({
      title: 'Обновлён',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      sorter: true,
      defaultSortOrder: 'descend',
      width: 140,
      render: dateTime,
    });
    return cols;
  }, [isOwner]);

  const onTableChange = (
    pagination: TablePaginationConfig,
    _: unknown,
    sorter: SorterResult<ProjectListItem> | SorterResult<ProjectListItem>[],
  ) => {
    const s = Array.isArray(sorter) ? sorter[0] : sorter;
    const sort = s?.order ? `${String(s.columnKey)}:${s.order === 'ascend' ? 'asc' : 'desc'}` : 'updatedAt:desc';
    setF((prev) => ({ ...prev, page: pagination.current ?? 1, size: pagination.pageSize ?? 20, sort }));
  };

  const set = (patch: Partial<Filters>) => setF((prev) => ({ ...prev, ...patch, page: 1 }));
  const exportUrl = `${API}/projects/export?${toQuery({
    search: f.search,
    status: f.status,
    managerId: f.managerId,
    ownerId: f.ownerId,
    sort: f.sort,
  })}`;

  return (
    <div className="page">
      <div className="toolbar">
        <Typography.Title level={3} style={{ margin: 0 }}>
          Реестр проектов
        </Typography.Title>
        <div className="spacer" />
        <Button icon={<DownloadOutlined />} href={exportUrl}>
          Экспорт в Excel
        </Button>
        {canCreate && (
          <Link href="/projects/new">
            <Button type="primary" icon={<PlusOutlined />}>
              Новый проект
            </Button>
          </Link>
        )}
      </div>

      <div className="toolbar">
        <Input.Search
          allowClear
          placeholder="Номер или наименование"
          style={{ width: 280 }}
          onSearch={(v) => set({ search: v.trim() || undefined })}
        />
        <Select
          allowClear
          placeholder="Статус"
          style={{ width: 160 }}
          value={f.status}
          onChange={(v) => set({ status: v })}
          options={Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }))}
        />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="РП"
          style={{ width: 200 }}
          value={f.managerId}
          onChange={(v) => set({ managerId: v })}
          options={managers.data?.map((u) => ({ value: u.id, label: u.fullName }))}
        />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="Владелец"
          style={{ width: 200 }}
          value={f.ownerId}
          onChange={(v) => set({ ownerId: v })}
          options={owners.data?.map((u) => ({ value: u.id, label: u.fullName }))}
        />
      </div>

      {error && <Alert type="error" showIcon message={errorText(error)} style={{ marginBottom: 16 }} />}
      <Table
        rowKey="id"
        size="middle"
        loading={isFetching}
        columns={columns}
        dataSource={data?.items}
        onChange={onTableChange}
        pagination={{
          current: f.page,
          pageSize: f.size,
          total: data?.total,
          showSizeChanger: true,
          pageSizeOptions: [20, 50, 100],
          showTotal: (t) => `Всего: ${t}`,
        }}
      />
    </div>
  );
}
