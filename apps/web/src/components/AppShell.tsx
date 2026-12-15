'use client';

import { LogoutOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Layout, Menu, Space, Spin, Tag, Typography } from 'antd';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { api } from '@/lib/api';
import { ROLE_LABELS } from '@/lib/format';
import { useMe } from '@/lib/hooks';

export function AppShell({ children }: { children: ReactNode }) {
  const { data: me, isLoading } = useMe();
  const pathname = usePathname();
  const router = useRouter();
  const qc = useQueryClient();

  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    qc.clear();
    router.replace('/login');
  };

  const items = [
    { key: '/projects', label: <Link href="/projects">Реестр проектов</Link> },
    ...(me?.role === 'ADMIN' ? [{ key: '/admin', label: <Link href="/admin">Администрирование</Link> }] : []),
  ];
  const selected = items.find((i) => pathname.startsWith(i.key))?.key ?? '/projects';

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Header style={{ display: 'flex', alignItems: 'center', gap: 24, background: '#fff', borderBottom: '1px solid #f0f0f0' }}>
        <Link href="/projects">
          <Typography.Text strong style={{ fontSize: 16 }}>
            Реестр проектов
          </Typography.Text>
        </Link>
        <Menu mode="horizontal" selectedKeys={[selected]} items={items} style={{ flex: 1, borderBottom: 'none' }} />
        {me && (
          <Space>
            <span>{me.fullName}</span>
            <Tag>{ROLE_LABELS[me.role]}</Tag>
            <Button icon={<LogoutOutlined />} type="text" onClick={logout}>
              Выйти
            </Button>
          </Space>
        )}
      </Layout.Header>
      <Layout.Content>{isLoading ? <Spin style={{ margin: 48, display: 'block' }} /> : children}</Layout.Content>
    </Layout>
  );
}
