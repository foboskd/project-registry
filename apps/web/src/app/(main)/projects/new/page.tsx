'use client';

import { InboxOutlined, MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Form, Input, Result, Select, Space, Typography, Upload } from 'antd';
import type { UploadFile } from 'antd/es/upload/interface';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, errorText } from '@/lib/api';
import { useMe, useUserOptions } from '@/lib/hooks';
import type { Project } from '@/lib/types';

interface FormValues {
  name: string;
  summary?: string;
  managerId?: string;
  ownerId?: string;
  links?: { url: string; title?: string }[];
}

export default function NewProjectPage() {
  const { data: me } = useMe();
  const managers = useUserOptions('PM');
  const owners = useUserOptions('OWNER');
  const router = useRouter();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const [files, setFiles] = useState<UploadFile[]>([]);
  const [saving, setSaving] = useState(false);

  if (me && me.role !== 'PM' && me.role !== 'OWNER') {
    return <Result status="403" title="Создавать проекты могут РП и владельцы" />;
  }

  const onFinish = async ({ links, ...values }: FormValues) => {
    setSaving(true);
    try {
      const project = await api<Project>('/projects', { json: values });
      // Вложения постановки сохраняются сразу после создания проекта.
      const failed: string[] = [];
      for (const f of files) {
        const form = new FormData();
        form.append('file', f.originFileObj as File, f.name);
        await api(`/projects/${project.code}/attachments`, { form }).catch((e) =>
          failed.push(`${f.name}: ${errorText(e)}`),
        );
      }
      for (const l of links ?? []) {
        if (!l?.url) continue;
        await api(`/projects/${project.code}/attachments`, { json: l }).catch((e) =>
          failed.push(`${l.url}: ${errorText(e)}`),
        );
      }
      if (failed.length) message.warning(`Не все вложения сохранены: ${failed.join('; ')}`, 8);
      else message.success(`Проект ${project.code} создан`);
      qc.invalidateQueries({ queryKey: ['projects'] });
      router.push(`/projects/${project.code}`);
    } catch (e) {
      message.error(errorText(e));
      setSaving(false);
    }
  };

  return (
    <div className="page" style={{ maxWidth: 820 }}>
      <Typography.Title level={3}>Новый проект</Typography.Title>
      <Card>
        <Form layout="vertical" onFinish={onFinish}>
          <Form.Item name="name" label="Наименование" rules={[{ required: true, whitespace: true, message: 'Введите наименование' }, { max: 255 }]}>
            <Input autoFocus />
          </Form.Item>
          <Form.Item name="summary" label="Краткое описание" rules={[{ max: 2000 }]}>
            <Input.TextArea rows={4} showCount maxLength={2000} />
          </Form.Item>
          {me?.role === 'PM' && (
            <Form.Item name="ownerId" label="Владелец" rules={[{ required: true, message: 'Выберите владельца' }]}>
              <Select
                showSearch
                optionFilterProp="label"
                options={owners.data?.map((u) => ({ value: u.id, label: u.fullName }))}
              />
            </Form.Item>
          )}
          {me?.role === 'OWNER' && (
            <Form.Item name="managerId" label="РП" rules={[{ required: true, message: 'Выберите РП' }]}>
              <Select
                showSearch
                optionFilterProp="label"
                options={managers.data?.map((u) => ({ value: u.id, label: u.fullName }))}
              />
            </Form.Item>
          )}

          <Form.Item label="Постановка: файлы (ТЗ и другие артефакты)">
            <Upload.Dragger
              multiple
              fileList={files}
              beforeUpload={(file) => {
                setFiles((prev) => [...prev, { uid: file.uid, name: file.name, originFileObj: file }]);
                return false;
              }}
              onRemove={(file) => setFiles((prev) => prev.filter((f) => f.uid !== file.uid))}
            >
              <p className="ant-upload-drag-icon">
                <InboxOutlined />
              </p>
              <p className="ant-upload-text">Перетащите файлы или нажмите, чтобы выбрать</p>
            </Upload.Dragger>
          </Form.Item>

          <Form.Item label="Постановка: ссылки">
            <Form.List name="links">
              {(fields, { add, remove }) => (
                <>
                  {fields.map((field) => (
                    <Space key={field.key} align="baseline" style={{ display: 'flex' }}>
                      <Form.Item
                        name={[field.name, 'url']}
                        rules={[{ required: true, type: 'url', message: 'Адрес http(s)://…' }]}
                        style={{ width: 420 }}
                      >
                        <Input placeholder="https://wiki.example.com/spec" />
                      </Form.Item>
                      <Form.Item name={[field.name, 'title']} style={{ width: 240 }}>
                        <Input placeholder="Название (необязательно)" />
                      </Form.Item>
                      <MinusCircleOutlined onClick={() => remove(field.name)} />
                    </Space>
                  ))}
                  <Button type="dashed" icon={<PlusOutlined />} onClick={() => add()}>
                    Добавить ссылку
                  </Button>
                </>
              )}
            </Form.List>
          </Form.Item>

          <Space>
            <Button type="primary" htmlType="submit" loading={saving}>
              Создать проект
            </Button>
            <Button onClick={() => router.back()}>Отмена</Button>
          </Space>
        </Form>
      </Card>
    </div>
  );
}
