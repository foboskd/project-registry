'use client';

import { DeleteOutlined, FileOutlined, LinkOutlined, UploadOutlined } from '@ant-design/icons';
import { App, Button, Empty, Input, List, Popconfirm, Space, Typography, Upload } from 'antd';
import { useState } from 'react';
import { API, api, errorText } from '@/lib/api';
import { dateTime, fileSize } from '@/lib/format';
import type { Attachment } from '@/lib/types';

interface Props {
  items: Attachment[];
  /** /projects/PRJ-…/attachments или /tasks/PRJ-…-01/attachments */
  uploadPath: string;
  allowLinks: boolean;
  readOnly: boolean;
  onChange: () => void;
  /** Подписи для блоков договора и счёта. */
  emptyText?: string;
  uploadLabel?: string;
}

export function Attachments({
  items,
  uploadPath,
  allowLinks,
  readOnly,
  onChange,
  emptyText = 'Вложений нет',
  uploadLabel = 'Прикрепить файл',
}: Props) {
  const { message } = App.useApp();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file, file.name);
      await api(uploadPath, { form });
      onChange();
    } catch (e) {
      message.error(`${file.name}: ${errorText(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const addLink = async () => {
    if (!url.trim()) return;
    setBusy(true);
    try {
      await api(uploadPath, { json: { url: url.trim() } });
      setUrl('');
      onChange();
    } catch (e) {
      message.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await api(`/attachments/${id}`, { method: 'DELETE' });
      onChange();
    } catch (e) {
      message.error(errorText(e));
    }
  };

  return (
    <div>
      {items.length ? (
        <List
          size="small"
          dataSource={items}
          renderItem={(a) => (
            <List.Item
              actions={
                readOnly
                  ? []
                  : [
                      <Popconfirm key="del" title="Удалить вложение?" onConfirm={() => remove(a.id)}>
                        <Button type="text" size="small" danger icon={<DeleteOutlined />} />
                      </Popconfirm>,
                    ]
              }
            >
              <List.Item.Meta
                avatar={a.kind === 'LINK' ? <LinkOutlined /> : <FileOutlined />}
                title={
                  a.kind === 'LINK' ? (
                    <a href={a.url ?? '#'} target="_blank" rel="noopener noreferrer">
                      {a.title}
                    </a>
                  ) : (
                    <a href={`${API}/attachments/${a.id}/download`}>{a.title}</a>
                  )
                }
                description={
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {[fileSize(a.sizeBytes), a.uploadedBy.fullName, dateTime(a.createdAt)].filter(Boolean).join(' · ')}
                  </Typography.Text>
                }
              />
            </List.Item>
          )}
        />
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />
      )}

      {!readOnly && (
        <Space wrap style={{ marginTop: 12 }}>
          <Upload
            multiple
            showUploadList={false}
            beforeUpload={(file) => {
              void upload(file);
              return false;
            }}
          >
            <Button icon={<UploadOutlined />} loading={busy}>
              {uploadLabel}
            </Button>
          </Upload>
          {allowLinks && (
            <Space.Compact>
              <Input
                placeholder="https://…"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onPressEnter={addLink}
                style={{ width: 320 }}
              />
              <Button onClick={addLink} disabled={!url.trim()} loading={busy}>
                Добавить ссылку
              </Button>
            </Space.Compact>
          )}
        </Space>
      )}
    </div>
  );
}
