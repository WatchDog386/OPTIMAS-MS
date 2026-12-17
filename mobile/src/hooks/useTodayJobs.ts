import { useState } from 'react';
import type { Task } from '../api/types';
import { useApi } from './useApi';

/**
 * The jobs pages keep today's tasks and older tasks in separate views. The older-task count is
 * returned with today's list so older work can be opened without mixing it into today's results.
 */
export function useTodayJobs(status: string, options?: { poll?: number; due?: 'soon' | 'overdue'; showExpiredAssigned?: boolean }) {
  const [showingEarlier, setShowingEarlier] = useState(false);
  // Due soon / overdue (the overview's tiles) are about open tasks from any day
  const due = options?.due;
  // "SCHEDULED": the office's tasks for later days (they appear in the lists on their day)
  const scheduled = status === 'SCHEDULED';
  const unassigned = status === 'OPEN' && !due && !scheduled;
  const hasAssigned = status.split(',').includes('ASSIGNED') && !due && !scheduled;
  const assignmentWindow = hasAssigned ? (showingEarlier && options?.showExpiredAssigned ? 'expired' : 'active') : null;
  const created = due || scheduled || unassigned || hasAssigned ? null : showingEarlier ? 'earlier' : 'today';
  const q = scheduled ? 'scheduled=1' : [
    status ? `status=${status}` : null,
    due ? `due=${due}` : null,
    unassigned ? `unassigned=${showingEarlier ? 'expired' : 'active'}` : null,
    assignmentWindow ? `assignment=${assignmentWindow}` : null,
    created ? `created=${created}` : null,
  ].filter(Boolean).join('&');
  const api = useApi<{ tasks: Task[]; earlier?: number; expired?: number; expiredAssigned?: number }>(`/tasks${q ? `?${q}` : ''}`, options);
  return {
    ...api,
    earlier: unassigned ? (api.data?.expired ?? 0) : hasAssigned && options?.showExpiredAssigned ? (api.data?.expiredAssigned ?? 0) : showingEarlier || due || scheduled ? 0 : (api.data?.earlier ?? 0),
    earlierShown: showingEarlier || !!due || scheduled,
    showingEarlier: showingEarlier && !due && !scheduled,
    showEarlier: () => setShowingEarlier((value) => !value),
    showToday: () => setShowingEarlier(false),
  };
}
