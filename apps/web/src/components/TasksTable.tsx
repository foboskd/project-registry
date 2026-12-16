'use client';

import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  PaperClipOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  App,
  Button,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { api, errorText } from '@/lib/api';
import { hours, money } from '@/lib/format';
import { useWorkTypes } from '@/lib/hooks';
import { useTaskMutations } from '@/lib/taskMutations';
import type { Me, Project, Task } from '@/lib/types';
import { EditableCell } from './EditableCell';

interface Props {
  project: Project;
  me: Me;
  readOnly: boolean;
}

export function TasksTable({ project, me, readOnly }: Props) {
  const qc = useQueryClient();
  const { message } = App.useApp();
  const isOwner = me.role === 'OWNER';
  const canEdit = !readOnly && (me.role === 'PM' || isOwner);
  const workTypes = useWorkTypes();
  const m = useTaskMutations(project.code);
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [form] = Form.useForm();
  const [adding, setAdding] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['tasks', project.code],
    queryFn: () => api<{ items: Task[] }>(`/projects/${project.code}/tasks`),
  });
  const tasks = data?.items ?? [];
  const visible = onlyChanged ? tasks.filter((t) => t.changedAfterPricing) : tasks;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['tasks', project.code] });
    void qc.invalidateQueries({ queryKey: ['project', project.code] });
    void qc.invalidateQueries({ queryKey: ['history'] });
  };

  const move = async (index: number, dir: -1 | 1) => {
    const ids = tasks.map((t) => t.id);
    [ids[index], ids[index + dir]] = [ids[index + dir], ids[index]];
    try {
      const res = await api<{ items: Task[] }>(`/projects/${project.code}/tasks/reorder`, {
        method: 'PATCH',
        json: { ids },
      });
      qc.setQueryData(['tasks', project.code], res);
    } catch (e) {
      message.error(errorText(e));
    }
  };

  const remove = async (task: Task) => {
    try {
      await api(`/tasks/${task.code}`, { method: 'DELETE' });
      refresh();
    } catch (e) {
      message.error(errorText(e));
    }
  };

  const add = async (values: { name: string; workTypeId: string; plannedHours: number }) => {
    setAdding(true);
    try {
      await api(`/projects/${project.code}/tasks`, { json: values });
      form.resetFields(['name', 'plannedHours']);
      refresh();
    } catch (e) {
      message.error(errorText(e));
    } finally {
      setAdding(false);
    }
  };

  const typeOptions = workTypes.data?.map((t) => ({ value: t.id, label: t.name })) ?? [];

  const columns = useMemo<ColumnsType<Task>>(() => {
    const cols: ColumnsType<Task> = [
      {
        title: '№',
        key: 'code',
        width: 64,
        render: (_, t) => (
          <Link href={`/projects/${project.code}/tasks/${t.code}`} title="Открыть карточку работы">
            {t.code.split('-').pop()}
          </Link>
        ),
      },
      {
        title: 'Наименование',
        key: 'name',
        render: (_, t) => (
          <Space size={6} style={{ width: '100%' }}>
            {isOwner && t.changedAfterPricing && (
              <Tooltip title="Изменена после оценки: проверьте стоимость">
                <ExclamationCircleOutlined style={{ color: '#fa8c16' }} />
              </Tooltip>
            )}
            <div style={{ flex: 1 }}>
              <EditableCell
                kind="text"
                required
                value={t.name}
                display={t.name}
                editable={canEdit}
                onSave={(v) => m.patch(t, { name: v })}
              />
            </div>
          </Space>
        ),
      },
      {
        title: 'Тип работ',
        key: 'workType',
        width: 200,
        render: (_, t) => (
          <EditableCell
            kind="select"
            required
            value={t.workType.id}
            display={t.workType.name}
            options={
              typeOptions.some((o) => o.value === t.workType.id)
                ? typeOptions
                : [...typeOptions, { value: t.workType.id, label: t.workType.name }]
            }
            editable={canEdit}
            onSave={(v) => m.patch(t, { workTypeId: v })}
          />
        ),
      },
      {
        title: 'Срок план, ч',
        key: 'plannedHours',
        width: 110,
        align: 'right',
        render: (_, t) => (
          <EditableCell
            kind="hours"
            required
            min={0.01}
            className="num"
            value={t.plannedHours}
            display={hours(t.plannedHours)}
            editable={canEdit}
            onSave={(v) => m.patch(t, { plannedHours: v })}
          />
        ),
      },
      {
        title: 'Срок факт, ч',
        key: 'actualHours',
        width: 110,
        align: 'right',
        render: (_, t) => (
          <EditableCell
            kind="hours"
            className="num"
            value={t.actualHours}
            display={hours(t.actualHours)}
            editable={canEdit}
            onSave={(v) => m.patch(t, { actualHours: v })}
          />
        ),
      },
      {
        title: <PaperClipOutlined />,
        key: 'attachments',
        width: 48,
        align: 'center',
        render: (_, t) =>
          t.attachmentsCount ? (
            <Link href={`/projects/${project.code}/tasks/${t.code}`}>{t.attachmentsCount}</Link>
          ) : null,
      },
    ];

    if (isOwner) {
      cols.push(
        {
          title: 'Фактическая стоимость',
          key: 'actualCost',
          width: 160,
          align: 'right',
          render: (_, t) => (
            <EditableCell
              kind="money"
              className="num"
              value={t.actualCost}
              display={money(t.actualCost)}
              editable={!readOnly}
              onSave={(v) => m.setCosts(t, { actualCost: v === null ? null : String(v) })}
            />
          ),
        },
        {
          title: 'Итоговая стоимость',
          key: 'finalCost',
          width: 160,
          align: 'right',
          onCell: (t) => ({ className: t.finalCost === null ? 'cell-missing' : undefined }),
          render: (_, t) => (
            <EditableCell
              kind="money"
              className="num"
              value={t.finalCost}
              display={money(t.finalCost)}
              editable={!readOnly}
              onSave={(v) => m.setCosts(t, { finalCost: v === null ? null : String(v) })}
            />
          ),
        },
      );
    }

    if (canEdit) {
      cols.push({
        key: 'actions',
        width: 110,
        render: (_, t) => {
          const index = tasks.findIndex((x) => x.id === t.id);
          return (
            <Space size={0}>
              <Button type="text" size="small" icon={<ArrowUpOutlined />} disabled={onlyChanged || index === 0} onClick={() => move(index, -1)} />
              <Button type="text" size="small" icon={<ArrowDownOutlined />} disabled={onlyChanged || index === tasks.length - 1} onClick={() => move(index, 1)} />
              <Popconfirm title={`Удалить работу ${t.code}?`} okText="Удалить" okButtonProps={{ danger: true }} onConfirm={() => remove(t)}>
                <Button type="text" size="small" danger icon={<DeleteOutlined />} />
              </Popconfirm>
            </Space>
          );
        },
      });
    }
    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, isOwner, canEdit, readOnly, typeOptions, onlyChanged, project.code]);

  const t = project.totals;
  return (
    <div>
      {isOwner && !!t.changedAfterPricingCount && (
        <Space style={{ marginBottom: 12 }}>
          <Switch size="small" checked={onlyChanged} onChange={setOnlyChanged} />
          <span>Только изменённые после оценки ({t.changedAfterPricingCount})</span>
        </Space>
      )}
      <Table
        rowKey="id"
        size="small"
        loading={isLoading}
        columns={columns}
        dataSource={visible}
        pagination={false}
        locale={{ emptyText: 'Работ пока нет' }}
        summary={() =>
          tasks.length ? (
            <Table.Summary.Row style={{ fontWeight: 600 }}>
              <Table.Summary.Cell index={0} colSpan={3}>
                Итого: {t.tasksCount} {isOwner && `· оценено ${t.pricedTasksCount} из ${t.tasksCount}`}
              </Table.Summary.Cell>
              <Table.Summary.Cell index={3} align="right">{hours(t.plannedHours)}</Table.Summary.Cell>
              <Table.Summary.Cell index={4} align="right">{hours(t.actualHours)}</Table.Summary.Cell>
              <Table.Summary.Cell index={5} />
              {isOwner && (
                <>
                  <Table.Summary.Cell index={6} align="right">{money(t.actualCost)}</Table.Summary.Cell>
                  <Table.Summary.Cell index={7} align="right">{money(t.finalCost)}</Table.Summary.Cell>
                </>
              )}
              {canEdit && <Table.Summary.Cell index={8} />}
            </Table.Summary.Row>
          ) : null
        }
      />

      {canEdit && (
        <Form form={form} layout="inline" onFinish={add} style={{ marginTop: 16, rowGap: 8 }}>
          <Form.Item name="name" rules={[{ required: true, whitespace: true, message: 'Наименование' }]} style={{ flex: 1, minWidth: 260 }}>
            <Input placeholder="Новая работа: наименование" maxLength={255} />
          </Form.Item>
          <Form.Item name="workTypeId" rules={[{ required: true, message: 'Тип' }]}>
            <Select placeholder="Тип работ" style={{ width: 200 }} options={typeOptions} />
          </Form.Item>
          <Form.Item name="plannedHours" rules={[{ required: true, message: 'Срок' }]}>
            <InputNumber placeholder="Срок, ч" min={0.01} max={99999} step={0.5} precision={2} decimalSeparator="," style={{ width: 140 }} />
          </Form.Item>
          <Button type="primary" htmlType="submit" icon={<PlusOutlined />} loading={adding}>
            Добавить
          </Button>
        </Form>
      )}
      {readOnly && (
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 12 }}>
          {project.status === 'CANCELLED'
            ? 'Проект отменён, работы доступны только для чтения.'
            : project.status === 'DONE'
              ? 'Проект завершён, работы доступны только для чтения.'
              : 'Работы доступны только для чтения.'}
        </Typography.Text>
      )}
    </div>
  );
}
