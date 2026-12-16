'use client';

import { Collapse, Tabs, Typography } from 'antd';
import { FAQ } from '@/lib/faq';
import { useMe } from '@/lib/hooks';
import type { Role } from '@/lib/types';

const ORDER: Role[] = ['PM', 'OWNER', 'ADMIN'];

/** FAQ по ролям. Сразу открыта вкладка роли текущего пользователя. */
export default function HelpPage() {
  const { data: me } = useMe();
  return (
    <div className="page" style={{ maxWidth: 960 }}>
      <Typography.Title level={3}>Справка: что может каждая роль</Typography.Title>
      <Tabs
        key={me?.role ?? 'none'}
        defaultActiveKey={me?.role ?? 'PM'}
        items={ORDER.map((role) => ({
          key: role,
          label: role === me?.role ? `${FAQ[role].title} (вы)` : FAQ[role].title,
          children: (
            <>
              <Typography.Paragraph>{FAQ[role].summary}</Typography.Paragraph>
              <Collapse
                items={FAQ[role].items.map((it, i) => ({
                  key: String(i),
                  label: it.q,
                  children: <Typography.Paragraph style={{ margin: 0 }}>{it.a}</Typography.Paragraph>,
                }))}
              />
            </>
          ),
        }))}
      />
    </div>
  );
}
