'use client';

import { App, Card, Checkbox, Col, Row, Space, Typography } from 'antd';
import { useState } from 'react';
import { api, errorText } from '@/lib/api';
import type { Project } from '@/lib/types';
import { Attachments } from './Attachments';

interface Props {
  project: Project;
  onChange: (p?: Project) => void;
}

/**
 * Документы и оплата: договор, счёт и две отметки. Блок видит и меняет только владелец,
 * в любом статусе проекта (в том числе после завершения: оплата обычно приходит позже).
 */
export function OwnerDocuments({ project, onChange }: Props) {
  const { message } = App.useApp();
  const [saving, setSaving] = useState<string | null>(null);
  if (!project.documents) return null;
  const code = project.code;

  const setFlag = async (field: 'customerSigned' | 'paymentReceived', value: boolean) => {
    setSaving(field);
    try {
      onChange(await api<Project>(`/projects/${code}/doc-status`, { method: 'PATCH', json: { [field]: value } }));
    } catch (e) {
      message.error(errorText(e));
    } finally {
      setSaving(null);
    }
  };

  return (
    <Card
      title="Документы и оплата"
      extra={<Typography.Text type="secondary">видит только владелец</Typography.Text>}
      style={{ marginBottom: 16 }}
    >
      <Row gutter={[24, 16]}>
        <Col xs={24} lg={12}>
          <Typography.Title level={5}>Договор</Typography.Title>
          <Attachments
            items={project.documents.contract}
            uploadPath={`/projects/${code}/documents/contract`}
            allowLinks={false}
            readOnly={false}
            emptyText="Файлов договора нет"
            uploadLabel="Приложить договор"
            onChange={() => onChange()}
          />
        </Col>
        <Col xs={24} lg={12}>
          <Typography.Title level={5}>Счёт</Typography.Title>
          <Attachments
            items={project.documents.invoice}
            uploadPath={`/projects/${code}/documents/invoice`}
            allowLinks={false}
            readOnly={false}
            emptyText="Файлов счёта нет"
            uploadLabel="Приложить счёт"
            onChange={() => onChange()}
          />
        </Col>
      </Row>
      <Space direction="vertical" style={{ marginTop: 16 }}>
        <Checkbox
          checked={!!project.customerSigned}
          disabled={saving === 'customerSigned'}
          onChange={(e) => setFlag('customerSigned', e.target.checked)}
        >
          Документы подписаны заказчиком
        </Checkbox>
        <Checkbox
          checked={!!project.paymentReceived}
          disabled={saving === 'paymentReceived'}
          onChange={(e) => setFlag('paymentReceived', e.target.checked)}
        >
          Средства поступили, договор закрыт
        </Checkbox>
      </Space>
    </Card>
  );
}
