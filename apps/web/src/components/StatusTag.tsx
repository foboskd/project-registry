import { Tag } from 'antd';
import { STATUS } from '@/lib/format';
import type { ProjectStatus } from '@/lib/types';

export function StatusTag({ status }: { status: ProjectStatus }) {
  return <Tag color={STATUS[status].color}>{STATUS[status].label}</Tag>;
}
