'use client';

import { DeleteOutlined, DownloadOutlined, EditOutlined, StopOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Breadcrumb,
  Button,
  Card,
  Descriptions,
  Input,
  Modal,
  Popconfirm,
  Result,
  Space,
  Spin,
  Tabs,
  Typography,
} from 'antd';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { API, api, ApiError, errorText } from '@/lib/api';
import { dateTime, hours, money, TRANSITION_LABELS } from '@/lib/format';
import { useMe } from '@/lib/hooks';
import type { Project, ProjectStatus } from '@/lib/types';
import { Attachments } from './Attachments';
import { History } from './History';
import { OwnerDocuments } from './OwnerDocuments';
import { ProjectEditModal } from './ProjectEditModal';
import { StatusTag } from './StatusTag';
import { TaskDrawer } from './TaskDrawer';
import { TasksTable } from './TasksTable';

export function ProjectCard({ code, openTask }: { code: string; openTask?: string }) {
  const { data: me } = useMe();
  const router = useRouter();
  const qc = useQueryClient();
  const { message, modal } = App.useApp();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const { data: project, isLoading, error } = useQuery({
    queryKey: ['project', code],
    queryFn: () => api<Project>(`/projects/${code}`),
  });

  if (isLoading || !me) return <Spin style={{ margin: 48, display: 'block' }} />;
  if (error instanceof ApiError && error.status === 404) {
    return (
      <Result
        status="404"
        title="Проект не найден"
        subTitle={`Проекта ${code} нет или он удалён.`}
        extra={<Link href="/projects">К реестру</Link>}
      />
    );
  }
  if (error || !project) return <Alert type="error" showIcon message={errorText(error)} style={{ margin: 24 }} />;

  const readOnly = project.status === 'DONE' || project.status === 'CANCELLED' || me.role === 'ADMIN';
  const isOwner = me.role === 'OWNER';

  const refresh = (p?: Project) => {
    if (p) qc.setQueryData(['project', code], p);
    else void qc.invalidateQueries({ queryKey: ['project', code] });
    void qc.invalidateQueries({ queryKey: ['history'] });
    void qc.invalidateQueries({ queryKey: ['projects'] });
    void qc.invalidateQueries({ queryKey: ['inbox'] });
  };

  const transition = async (to: ProjectStatus, reason?: string) => {
    setBusy(true);
    try {
      refresh(await api<Project>(`/projects/${code}/transitions`, { json: { to, reason } }));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'UNPRICED_TASKS') {
        const list = (e.details as { tasks: { code: string; name: string }[] }).tasks;
        modal.warning({
          title: 'Не у всех работ есть итоговая стоимость',
          content: (
            <ul style={{ paddingLeft: 20 }}>
              {list.map((t) => (
                <li key={t.code}>
                  {t.code} · {t.name}
                </li>
              ))}
            </ul>
          ),
        });
      } else {
        message.error(errorText(e));
      }
    } finally {
      setBusy(false);
    }
  };

  const confirmCancel = async () => {
    const reason = cancelReason.trim();
    if (!reason) return;
    await transition('CANCELLED', reason);
    setCancelling(false);
    setCancelReason('');
  };

  const remove = async () => {
    try {
      await api(`/projects/${code}`, { method: 'DELETE' });
      message.success(`Проект ${code} удалён`);
      void qc.invalidateQueries({ queryKey: ['projects'] });
      router.push('/projects');
    } catch (e) {
      message.error(errorText(e));
    }
  };

  const t = project.totals;
  return (
    <div className="page">
      <Breadcrumb
        style={{ marginBottom: 12 }}
        items={[{ title: <Link href="/projects">Реестр проектов</Link> }, { title: project.code }]}
      />
      <div className="toolbar">
        <Typography.Title level={3} style={{ margin: 0 }}>
          {project.name}
        </Typography.Title>
        <StatusTag status={project.status} />
        <div className="spacer" />
        <Space wrap>
          {me.role !== 'ADMIN' &&
            project.allowedTransitions
              .filter((to) => to !== 'CANCELLED')
              .map((to) => (
              <Button
                key={to}
                type={to === 'DRAFT' ? 'default' : 'primary'}
                loading={busy}
                onClick={() => transition(to)}
              >
                {TRANSITION_LABELS[`${project.status}>${to}`] ?? to}
              </Button>
            ))}
          {project.allowedTransitions.includes('CANCELLED') && me.role !== 'ADMIN' && (
            <Button danger icon={<StopOutlined />} onClick={() => setCancelling(true)}>
              Отменить проект
            </Button>
          )}
          {!readOnly && (
            <Button icon={<EditOutlined />} onClick={() => setEditing(true)}>
              Редактировать
            </Button>
          )}
          <Button icon={<DownloadOutlined />} href={`${API}/projects/${code}/export`}>
            Excel
          </Button>
          {project.canDelete && (
            <Popconfirm
              title="Удалить проект?"
              description="Проект попадёт в корзину. Восстановить его может администратор."
              okText="Удалить"
              okButtonProps={{ danger: true }}
              onConfirm={remove}
            >
              <Button danger icon={<DeleteOutlined />}>
                Удалить
              </Button>
            </Popconfirm>
          )}
        </Space>
      </div>

      {project.status === 'CANCELLED' && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message="Проект отменён"
          description={
            <span style={{ whiteSpace: 'pre-wrap' }}>
              {project.cancelReason}
              {project.cancelledAt ? ` (${dateTime(project.cancelledAt)})` : ''}
            </span>
          }
        />
      )}

      <Card style={{ marginBottom: 16 }}>
        <Descriptions size="small" column={{ xs: 1, md: 2, xl: 3 }}>
          <Descriptions.Item label="Номер">{project.code}</Descriptions.Item>
          <Descriptions.Item label="РП">{project.manager.fullName}</Descriptions.Item>
          <Descriptions.Item label="Владелец">{project.owner.fullName}</Descriptions.Item>
          <Descriptions.Item label="Работ">{t.tasksCount}</Descriptions.Item>
          <Descriptions.Item label="Срок план / факт, ч">
            {hours(t.plannedHours)} / {hours(t.actualHours)}
          </Descriptions.Item>
          {isOwner && (
            <Descriptions.Item label="Итоговая стоимость">
              {money(t.finalCost)} (оценено {t.pricedTasksCount} из {t.tasksCount})
            </Descriptions.Item>
          )}
          {isOwner && <Descriptions.Item label="Фактическая стоимость">{money(t.actualCost)}</Descriptions.Item>}
          <Descriptions.Item label="Создан">{dateTime(project.createdAt)}</Descriptions.Item>
          <Descriptions.Item label="Изменён">{dateTime(project.updatedAt)}</Descriptions.Item>
        </Descriptions>
        {project.summary && (
          <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', marginTop: 12, marginBottom: 0 }}>
            {project.summary}
          </Typography.Paragraph>
        )}
      </Card>

      {isOwner && <OwnerDocuments project={project} onChange={refresh} />}

      <Card>
        <Tabs
          items={[
            { key: 'tasks', label: `Работы (${t.tasksCount})`, children: <TasksTable project={project} me={me} readOnly={readOnly} /> },
            {
              key: 'docs',
              label: `Постановка (${project.attachments.length})`,
              children: (
                <Attachments
                  items={project.attachments}
                  uploadPath={`/projects/${code}/attachments`}
                  allowLinks
                  readOnly={readOnly}
                  onChange={() => refresh()}
                />
              ),
            },
            { key: 'history', label: 'История', children: <History path={`/projects/${code}/history`} showEntity /> },
          ]}
        />
      </Card>

      <Modal
        title={`Отменить проект ${project.code}?`}
        open={cancelling}
        okText="Отменить проект"
        cancelText="Не отменять"
        okButtonProps={{ danger: true, disabled: !cancelReason.trim(), loading: busy }}
        onOk={confirmCancel}
        onCancel={() => setCancelling(false)}
      >
        <Typography.Paragraph type="secondary">
          Проект станет доступен только для чтения. Владелец сможет вернуть его в черновик.
        </Typography.Paragraph>
        <Input.TextArea
          autoFocus
          rows={4}
          maxLength={2000}
          showCount
          placeholder="Причина отмены, например: заказчик выбрал другого подрядчика"
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
        />
      </Modal>

      {editing && (
        <ProjectEditModal project={project} open onClose={() => setEditing(false)} onSaved={(p) => refresh(p)} />
      )}
      {openTask && (
        <TaskDrawer
          projectCode={code}
          taskCode={openTask}
          me={me}
          onClose={() => router.push(`/projects/${code}`, { scroll: false })}
        />
      )}
    </div>
  );
}
