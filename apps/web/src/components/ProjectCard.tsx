'use client';

import { DeleteOutlined, DownloadOutlined, EditOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Breadcrumb,
  Button,
  Card,
  Descriptions,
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
import { dateTime, money, TRANSITION_LABELS } from '@/lib/format';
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

  const readOnly = project.status === 'DONE' || me.role === 'ADMIN';
  const isOwner = me.role === 'OWNER';

  const refresh = (p?: Project) => {
    if (p) qc.setQueryData(['project', code], p);
    else void qc.invalidateQueries({ queryKey: ['project', code] });
    void qc.invalidateQueries({ queryKey: ['history'] });
    void qc.invalidateQueries({ queryKey: ['projects'] });
  };

  const transition = async (to: ProjectStatus) => {
    setBusy(true);
    try {
      refresh(await api<Project>(`/projects/${code}/transitions`, { json: { to } }));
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
          {!readOnly &&
            project.allowedTransitions.map((to) => (
              <Button
                key={to}
                type={to === 'DRAFT' ? 'default' : 'primary'}
                loading={busy}
                onClick={() => transition(to)}
              >
                {TRANSITION_LABELS[`${project.status}>${to}`] ?? to}
              </Button>
            ))}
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
              description="Проект пропадёт из реестра."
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

      <Card style={{ marginBottom: 16 }}>
        <Descriptions size="small" column={{ xs: 1, md: 2, xl: 3 }}>
          <Descriptions.Item label="Номер">{project.code}</Descriptions.Item>
          <Descriptions.Item label="РП">{project.manager.fullName}</Descriptions.Item>
          <Descriptions.Item label="Владелец">{project.owner.fullName}</Descriptions.Item>
          <Descriptions.Item label="Работ">{t.tasksCount}</Descriptions.Item>
          <Descriptions.Item label="Срок план / факт, раб. дни">
            {t.plannedDays} / {t.actualDays}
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
