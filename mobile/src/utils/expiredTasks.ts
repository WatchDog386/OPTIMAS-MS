import { api, ApiError } from '../api/client';
import { confirmAction } from './confirm';
import { toast } from '../store/feedback';

type ExpiredTaskKind = 'open' | 'assigned';

/** Remove tasks that have waited over 24 hours in To assign or under an assignment. */
export async function clearExpiredTasks(count: number, kind: ExpiredTaskKind = 'open') {
  if (!count) return false;
  const assigned = kind === 'assigned';
  const confirmed = await confirmAction(
    `Delete ${count} expired ${assigned ? 'assignment' : 'task'}${count === 1 ? '' : 's'}?`,
    assigned
      ? 'This permanently removes assignments that waited over 24 hours. Any linked customer requests will be reopened.'
      : 'This permanently removes unassigned tasks that waited in To assign for more than 24 hours. Any linked customer requests will be reopened.',
    `Delete expired ${assigned ? 'assignments' : 'tasks'}`,
  );
  if (!confirmed) return false;
  try {
    const result = await api<{ deleted: number }>(`/tasks/expired-${assigned ? 'assigned' : 'open'}`, { method: 'DELETE' });
    toast.success(`Expired ${assigned ? 'assignments' : 'tasks'} cleared`, `${result.deleted} item${result.deleted === 1 ? '' : 's'} deleted.`);
    return true;
  } catch (error) {
    toast.error('Could not clear expired tasks', error instanceof ApiError ? error.message : 'Try again.');
    return false;
  }
}

/** Delete one expired task from its detail screen. */
export async function deleteExpiredTask(id: string, code: string, kind: ExpiredTaskKind = 'open') {
  const assigned = kind === 'assigned';
  const confirmed = await confirmAction(
    `Delete ${code}?`,
    assigned
      ? 'This assignment is more than 24 hours old and will be permanently removed. Any linked customer request will be reopened.'
      : 'This unassigned task waited in To assign for more than 24 hours and will be permanently removed. Any linked customer request will be reopened.',
    'Delete task',
  );
  if (!confirmed) return false;
  try {
    await api(`/tasks/${id}`, { method: 'DELETE' });
    toast.success(assigned ? 'Expired assignment deleted' : 'Expired task deleted', `${code} was removed from the expired queue.`);
    return true;
  } catch (error) {
    toast.error('Could not delete task', error instanceof ApiError ? error.message : 'Try again.');
    return false;
  }
}
