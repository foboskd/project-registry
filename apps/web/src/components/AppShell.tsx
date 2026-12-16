'use client';

import { LogoutOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Layout, Menu, Space, Spin, Tag, Typography } from 'antd';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { api } from '@/lib/api';
import { ROLE_LABELS } from '@/lib/format';
import { useMe } from '@/lib/hooks';
import type { InboxItem } from '@/lib/types';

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

  const hasInbox = me?.role === 'PM' || me?.role === 'OWNER';
  const { data: inbox } = useQuery({
    queryKey: ['inbox'],
    queryFn: () => api<{ items: InboxItem[]; total: number }>('/inbox'),
    enabled: hasInbox,
    refetchInterval: 60_000,
  });

  const items = [
    { key: '/projects', label: <Link href="/projects">Реестр проектов</Link> },
    ...(hasInbox
      ? [
          {
            key: '/inbox',
            label: (
              <Link href="/inbox">
                <Badge count={inbox?.total ?? 0} size="small" offset={[10, -2]}>
                  Ждут моего действия
                </Badge>
              </Link>
            ),
          },
        ]
      : []),
    ...(me?.role === 'ADMIN' ? [{ key: '/admin', label: <Link href="/admin">Администрирование</Link> }] : []),
    { key: '/help', label: <Link href="/help">Справка</Link> },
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
