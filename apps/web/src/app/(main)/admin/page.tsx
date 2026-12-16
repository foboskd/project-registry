'use client';

import { PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  App,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Result,
  Select,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { api, errorText } from '@/lib/api';
import { dateTime, ROLE_LABELS } from '@/lib/format';
import { TrashTab } from '@/components/TrashTab';
import { useMe } from '@/lib/hooks';
import type { AdminUser, AdminWorkType, Role } from '@/lib/types';

const roleOptions = (Object.keys(ROLE_LABELS) as Role[]).map((r) => ({ value: r, label: ROLE_LABELS[r] }));

function UsersTab() {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [editing, setEditing] = useState<AdminUser | 'new' | null>(null);
  const [form] = Form.useForm();
  const { data, isLoading } = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => api<{ items: AdminUser[] }>('/admin/users'),
  });

  const open = (u: AdminUser | 'new') => {
    setEditing(u);
    form.resetFields();
    if (u !== 'new') form.setFieldsValue({ fullName: u.fullName, role: u.role, isActive: u.isActive });
    else form.setFieldsValue({ role: 'PM', isActive: true });
  };

  const save = async () => {
    const v = await form.validateFields();
    try {
      if (editing === 'new') {
        await api('/admin/users', { json: v });
      } else if (editing) {
        const patch = { ...v };
        if (!patch.password) delete patch.password;
        await api(`/admin/users/${editing.id}`, { method: 'PATCH', json: patch });
      }
      setEditing(null);
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
      void qc.invalidateQueries({ queryKey: ['user-options'] });
    } catch (e) {
      message.error(errorText(e));
    }
  };

  const isSelf = editing !== 'new' && editing?.id === me?.id;
  return (
    <>
      <Button type="primary" icon={<PlusOutlined />} onClick={() => open('new')} style={{ marginBottom: 16 }}>
        Добавить пользователя
      </Button>
      <Table
        rowKey="id"
        size="small"
        loading={isLoading}
        dataSource={data?.items}
        pagination={false}
        onRow={(u) => ({ onClick: () => open(u), style: { cursor: 'pointer' } })}
        columns={[
          { title: 'Имя', dataIndex: 'fullName' },
          { title: 'Email', dataIndex: 'email' },
          { title: 'Роль', dataIndex: 'role', render: (r: Role) => ROLE_LABELS[r] },
          {
            title: 'Статус',
            dataIndex: 'isActive',
            render: (a: boolean) => (a ? <Tag color="green">активен</Tag> : <Tag>отключён</Tag>),
          },
          { title: 'Создан', dataIndex: 'createdAt', render: dateTime },
        ]}
      />
      <Modal
        open={editing !== null}
        title={editing === 'new' ? 'Новый пользователь' : 'Пользователь'}
        onCancel={() => setEditing(null)}
        onOk={save}
        okText="Сохранить"
        destroyOnHidden
      >
        <Form form={form} layout="vertical">
          {editing === 'new' && (
            <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email' }]}>
              <Input />
            </Form.Item>
          )}
          <Form.Item name="fullName" label="Имя" rules={[{ required: true, whitespace: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="role" label="Роль" rules={[{ required: true }]}>
            <Select options={roleOptions} disabled={isSelf} />
          </Form.Item>
          {editing !== 'new' && (
            <Form.Item name="isActive" label="Активен" valuePropName="checked">
              <Switch disabled={isSelf} />
            </Form.Item>
          )}
          <Form.Item
            name="password"
            label={editing === 'new' ? 'Пароль' : 'Новый пароль (если нужно сменить)'}
            rules={[{ required: editing === 'new', min: 8, message: 'Не короче 8 символов' }]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          {editing !== 'new' && (
            <Typography.Text type="secondary">
              Смена роли, пароля или отключение завершают все сессии пользователя.
            </Typography.Text>
          )}
        </Form>
      </Modal>
    </>
  );
}

function WorkTypesTab() {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [form] = Form.useForm();
  const { data, isLoading } = useQuery({
    queryKey: ['admin-work-types'],
    queryFn: () => api<{ items: AdminWorkType[] }>('/admin/work-types'),
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['admin-work-types'] });
    void qc.invalidateQueries({ queryKey: ['work-types'] });
  };

  const patch = async (id: string, body: Partial<AdminWorkType>) => {
    try {
      await api(`/admin/work-types/${id}`, { method: 'PATCH', json: body });
      refresh();
    } catch (e) {
      message.error(errorText(e));
    }
  };

  const create = async () => {
    const v = await form.validateFields();
    try {
      await api('/admin/work-types', { json: v });
      setCreating(false);
      form.resetFields();
      refresh();
    } catch (e) {
      message.error(errorText(e));
    }
  };

  return (
    <>
      <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)} style={{ marginBottom: 16 }}>
        Добавить тип
      </Button>
      <Table
        rowKey="id"
        size="small"
        loading={isLoading}
        dataSource={data?.items}
        pagination={false}
        columns={[
          {
            title: 'Название',
            dataIndex: 'name',
            render: (name: string, w) => (
              <Typography.Text editable={{ onChange: (v) => v.trim() && v !== name && patch(w.id, { name: v.trim() }) }}>
                {name}
              </Typography.Text>
            ),
          },
          { title: 'Код', dataIndex: 'code', width: 160 },
          {
            title: 'Порядок',
            dataIndex: 'sortOrder',
            width: 120,
            render: (o: number, w) => (
              <InputNumber size="small" defaultValue={o} precision={0} onBlur={(e) => {
                const v = Number(e.target.value);
                if (Number.isInteger(v) && v !== o) void patch(w.id, { sortOrder: v });
              }} />
            ),
          },
          {
            title: 'Активен',
            dataIndex: 'isActive',
            width: 100,
            render: (a: boolean, w) => <Switch size="small" checked={a} onChange={(v) => patch(w.id, { isActive: v })} />,
          },
        ]}
      />
      <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>
        Тип нельзя удалить, если на него ссылаются работы: его можно выключить, и он пропадёт из списка для новых работ.
      </Typography.Paragraph>
      <Modal open={creating} title="Новый тип работ" onCancel={() => setCreating(false)} onOk={create} okText="Добавить">
        <Form form={form} layout="vertical" initialValues={{ sortOrder: 100 }}>
          <Form.Item name="name" label="Название" rules={[{ required: true, whitespace: true }]}>
            <Input />
          </Form.Item>
          <Form.Item
            name="code"
            label="Код"
            rules={[{ required: true, pattern: /^[a-z][a-z0-9_]{1,63}$/, message: 'Латиница в нижнем регистре, цифры и _' }]}
          >
            <Input placeholder="qa" />
          </Form.Item>
          <Form.Item name="sortOrder" label="Порядок">
            <InputNumber precision={0} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

export default function AdminPage() {
  const { data: me } = useMe();
  if (me && me.role !== 'ADMIN') return <Result status="403" title="Раздел для администратора" />;
  return (
    <div className="page">
      <Typography.Title level={3}>Администрирование</Typography.Title>
      <Tabs
        items={[
          { key: 'users', label: 'Пользователи', children: <UsersTab /> },
          { key: 'types', label: 'Типы работ', children: <WorkTypesTab /> },
          { key: 'trash', label: 'Корзина', children: <TrashTab /> },
        ]}
      />
    </div>
  );
}
