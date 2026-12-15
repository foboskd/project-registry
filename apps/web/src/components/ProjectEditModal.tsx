'use client';

import { App, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { api, errorText } from '@/lib/api';
import { useUserOptions } from '@/lib/hooks';
import type { Project } from '@/lib/types';

interface Props {
  project: Project;
  open: boolean;
  onClose: () => void;
  onSaved: (p: Project) => void;
}

export function ProjectEditModal({ project, open, onClose, onSaved }: Props) {
  const [form] = Form.useForm();
  const { message } = App.useApp();
  const managers = useUserOptions('PM');
  const owners = useUserOptions('OWNER');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      const updated = await api<Project>(`/projects/${project.code}`, {
        method: 'PATCH',
        json: { version: project.version, ...v, summary: v.summary || null },
      });
      onSaved(updated);
      onClose();
    } catch (e) {
      message.error(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Проект ${project.code}`}
      open={open}
      onCancel={onClose}
      onOk={save}
      okText="Сохранить"
      confirmLoading={saving}
      destroyOnHidden
      width={640}
    >
      <Form
        form={form}
        layout="vertical"
        preserve={false}
        initialValues={{
          name: project.name,
          summary: project.summary,
          managerId: project.manager.id,
          ownerId: project.owner.id,
        }}
      >
        <Form.Item name="name" label="Наименование" rules={[{ required: true, whitespace: true }, { max: 255 }]}>
          <Input />
        </Form.Item>
        <Form.Item name="summary" label="Краткое описание" rules={[{ max: 2000 }]}>
          <Input.TextArea rows={4} showCount maxLength={2000} />
        </Form.Item>
        <Form.Item name="managerId" label="РП" rules={[{ required: true }]}>
          <Select showSearch optionFilterProp="label" options={managers.data?.map((u) => ({ value: u.id, label: u.fullName }))} />
        </Form.Item>
        <Form.Item name="ownerId" label="Владелец" rules={[{ required: true }]}>
          <Select showSearch optionFilterProp="label" options={owners.data?.map((u) => ({ value: u.id, label: u.fullName }))} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
