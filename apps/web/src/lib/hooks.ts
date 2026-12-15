'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { Me, UserRef, WorkType } from './types';

export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/auth/me'), staleTime: 60_000 });
}

export function useWorkTypes() {
  return useQuery({
    queryKey: ['work-types'],
    queryFn: () => api<{ items: WorkType[] }>('/work-types').then((r) => r.items),
    staleTime: 60_000,
  });
}

export function useUserOptions(role: 'PM' | 'OWNER') {
  return useQuery({
    queryKey: ['user-options', role],
    queryFn: () => api<{ items: UserRef[] }>(`/users/options?role=${role}`).then((r) => r.items),
    staleTime: 60_000,
  });
}
