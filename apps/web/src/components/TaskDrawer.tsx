'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Descriptions, Drawer, Form, Input, InputNumber, Select, Space, Spin, Tabs } from 'antd';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useWorkTypes } from '@/lib/hooks';
import { useTaskMutations } from '@/lib/taskMutations';
import type { Me, TaskDetails } from '@/lib/types';
import { Attachments } from './Attachments';
import { History } from './History';

interface Props {
  projectCode: string;
  taskCode: string;
  me: Me;
  onClose: () => void;
}

interface Values {
  name: string;
  description: string | null;
  workTypeId: string;
  plannedHours: number;
  actualHours: number | null;
  actualCost?: string | null;
  finalCost?: string | null;
}

/** Карточка работы: открывается поверх карточки проекта, адрес страницы при этом меняется. */
export function TaskDrawer({ projectCode, taskCode, me, onClose }: Props) {
  const qc = useQueryClient();
  const isOwner = me.role === 'OWNER';
  const workTypes = useWorkTypes();
  const m = useTaskMutations(projectCode);
  const [form] = Form.useForm<Values>();
  const [saving, setSaving] = useState(false);

  const { data: task, isLoading, error, refetch } = useQuery({
    queryKey: ['task', taskCode],
    queryFn: () => api<TaskDetails>(`/tasks/${taskCode}`),
  });

  useEffect(() => {
    if (task) {
      form.setFieldsValue({
        name: task.name,
        description: task.description,
        workTypeId: task.workType.id,
        plannedHours: task.plannedHours,
        actualHours: task.actualHours,
        actualCost: task.actualCost,
        finalCost: task.finalCost,
      });
    }
  }, [task, form]);

  const readOnly = !task || task.projectStatus === 'DONE' || me.role === 'ADMIN';

  const save = async (v: Values) => {
    if (!task) return;
    setSaving(true);
    try {
      const patch: Record<string, unknown> = {};
      if (v.name !== task.name) patch.name = v.name;
      if ((v.description ?? null) !== (task.description ?? null)) patch.description = v.description || null;
      if (v.workTypeId !== task.workType.id) patch.workTypeId = v.workTypeId;
      if (v.plannedHours !== task.plannedHours) patch.plannedHours = v.plannedHours;
      if ((v.actualHours ?? null) !== (task.actualHours ?? null)) patch.actualHours = v.actualHours ?? null;

      let version = task.version;
      if (Object.keys(patch).length) {
        await m.patch(task, patch);
        // useTaskMutations кладёт свежую работу в кэш: берём из неё новую версию.
        version = qc.getQueryData<TaskDetails>(['task', taskCode])?.version ?? version;
      }
      if (isOwner) {
        const costs: Record<string, string | null> = {};
        if ((v.actualCost ?? null) !== (task.actualCost ?? null)) costs.actualCost = v.actualCost ?? null;
        if ((v.finalCost ?? null) !== (task.finalCost ?? null)) costs.finalCost = v.finalCost ?? null;
        if (Object.keys(costs).length) await m.setCosts({ code: task.code, version }, costs);
      }
      await refetch();
    } catch {
      // сообщение уже показано
    } finally {
      setSaving(false);
    }
  };

  const typeOptions = workTypes.data?.map((t) => ({ value: t.id, label: t.name })) ?? [];
  if (task && !typeOptions.some((o) => o.value === task.workType.id)) {
    typeOptions.push({ value: task.workType.id, label: task.workType.name });
  }

  return (
    <Drawer open width={720} onClose={onClose} title={task ? `${task.code} · ${task.name}` : taskCode} destroyOnHidden>
      {isLoading && <Spin />}
      {error && <Alert type="error" showIcon message="Работа не найдена" />}
      {task && (
        <Tabs
          items={[
            {
              key: 'main',
              label: 'Работа',
              children: (
                <>
                  <Descriptions size="small" column={1} style={{ marginBottom: 16 }}>
                    <Descriptions.Item label="Проект">
                      {task.project.code} · {task.project.name}
                    </Descriptions.Item>
                    <Descriptions.Item label="Изменена">{dateTime(task.updatedAt)}</Descriptions.Item>
                  </Descriptions>

                  {isOwner && task.changedAfterPricing && (
                    <Alert
                      type="warning"
                      showIcon
                      style={{ marginBottom: 16 }}
                      message="Работа изменена после оценки"
                      description="Проверьте стоимость: сохраните новую или подтвердите прежнюю."
                      action={
                        !readOnly && (
                          <Button size="small" onClick={() => m.confirmPricing(task).then(() => refetch()).catch(() => undefined)}>
                            Оценка актуальна
                          </Button>
                        )
                      }
                    />
                  )}

                  <Form form={form} layout="vertical" onFinish={save} disabled={readOnly}>
                    <Form.Item name="name" label="Наименование" rules={[{ required: true, whitespace: true }, { max: 255 }]}>
                      <Input />
                    </Form.Item>
                    <Form.Item name="description" label="Описание">
                      <Input.TextArea rows={5} />
                    </Form.Item>
                    <Space size="large" wrap>
                      <Form.Item name="workTypeId" label="Тип работ" rules={[{ required: true }]}>
                        <Select options={typeOptions} style={{ width: 220 }} />
                      </Form.Item>
                      <Form.Item name="plannedHours" label="Срок план, ч" rules={[{ required: true }]}>
                        <InputNumber min={0.01} max={99999} step={0.5} precision={2} decimalSeparator="," />
                      </Form.Item>
                      <Form.Item name="actualHours" label="Срок факт, ч">
                        <InputNumber min={0} max={99999} step={0.5} precision={2} decimalSeparator="," />
                      </Form.Item>
                    </Space>
                    {isOwner && (
                      <Space size="large" wrap>
                        <Form.Item name="actualCost" label="Фактическая стоимость, ₽" tooltip="Затраты команды, без НДС">
                          <InputNumber<string> stringMode min="0" max="999999999999.99" precision={2} decimalSeparator="," style={{ width: 200 }} />
                        </Form.Item>
                        <Form.Item name="finalCost" label="Итоговая стоимость, ₽" tooltip="Цена для заказчика, без НДС">
                          <InputNumber<string> stringMode min="0" max="999999999999.99" precision={2} decimalSeparator="," style={{ width: 200 }} />
                        </Form.Item>
                      </Space>
                    )}
                    {!readOnly && (
                      <Button type="primary" htmlType="submit" loading={saving}>
                        Сохранить
                      </Button>
                    )}
                  </Form>
                </>
              ),
            },
            {
              key: 'files',
              label: `Файлы (${task.attachments.length})`,
              children: (
                <Attachments
                  items={task.attachments}
                  uploadPath={`/tasks/${task.code}/attachments`}
                  allowLinks={false}
                  readOnly={readOnly}
                  onChange={() => {
                    void refetch();
                    void qc.invalidateQueries({ queryKey: ['tasks', projectCode] });
                    void qc.invalidateQueries({ queryKey: ['history'] });
                  }}
                />
              ),
            },
            {
              key: 'history',
              label: 'История',
              children: <History path={`/tasks/${task.code}/history`} showEntity={false} />,
            },
          ]}
        />
      )}
    </Drawer>
  );
}
