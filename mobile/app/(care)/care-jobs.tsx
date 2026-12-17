import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import type { Task, TaskStatus } from '../../src/api/types';
import { Button, EarlierJobs, EmptyState, HeaderButton, PageHeader, Reveal, Screen, Segmented, TaskCard, Text } from '../../src/components';
import { useApi } from '../../src/hooks/useApi';
import { useTodayJobs } from '../../src/hooks/useTodayJobs';
import { colors, space } from '../../src/theme';
import { clearExpiredTasks } from '../../src/utils/expiredTasks';

type Show = 'assign' | 'open' | 'done';
const STATUSES: Record<Show, TaskStatus[]> = { assign: ['OPEN'], open: ['ASSIGNED', 'IN_PROGRESS'], done: ['COMPLETED', 'VERIFIED', 'REJECTED', 'CANCELLED'] };

/**
 * Customer care's jobs: the ones saved to assign later (give them out once the technicians are in),
 * the ones on the road (follow or transfer them), and finished ones with their reports.
 */
export default function CareJobs() {
  const toAssign = useApi<{ tasks: Task[]; expired?: number }>('/tasks?status=OPEN&unassigned=active', { poll: 30_000 });
  const waiting = toAssign.data?.tasks.length ?? 0;
  const expiredWaiting = toAssign.data?.expired ?? 0;
  const [show, setShow] = useState<Show>(waiting || expiredWaiting ? 'assign' : 'open');
  const [clearing, setClearing] = useState(false);
  // Open on "To assign" when jobs are waiting, unless a tab was already picked
  const picked = useRef(false);
  useEffect(() => {
    if (!picked.current && (waiting || expiredWaiting)) setShow('assign');
  }, [waiting, expiredWaiting]);
  const { data, refresh, refreshing, loading, earlier, showingEarlier, showEarlier, showToday } = useTodayJobs(STATUSES[show].join(','), { poll: 30_000, showExpiredAssigned: true });
  const tasks = data?.tasks ?? [];
  const pick = (v: Show) => {
    picked.current = true;
    showToday();
    setShow(v);
  };

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={() => {
        refresh();
        toAssign.refresh();
      }}
    >
      <PageHeader title="Tasks" right={<HeaderButton icon="add" label="New task" primary onPress={() => router.push('/admin/task-new')} />} />
      <Segmented
        options={[
          { value: 'assign', label: expiredWaiting ? `To assign · ${waiting} · ${expiredWaiting} expired` : waiting ? `To assign · ${waiting}` : 'To assign' },
          { value: 'open', label: 'Open' },
          { value: 'done', label: 'Finished' },
        ]}
        value={show}
        onChange={pick}
      />
      {show !== 'done' ? <Button label="Who is in today" icon="people-outline" variant="outline" onPress={() => router.push('/team-today')} /> : null}
      <EarlierJobs
        count={earlier}
        showingEarlier={showingEarlier}
        heading={show === 'assign' ? 'Expired to assign · over 24 hours' : show === 'open' ? 'Expired assignments · over 24 hours' : undefined}
        viewLabel={show === 'assign' ? `View expired tasks (${earlier})` : show === 'open' ? `View expired assignments (${earlier})` : undefined}
        backLabel={show === 'assign' || show === 'open' ? 'Back to current tasks' : undefined}
        onPress={showEarlier}
      />
      {(show === 'assign' || show === 'open') && showingEarlier && earlier ? (
        <Button
          label={`Delete all expired ${show === 'assign' ? 'tasks' : 'assignments'} (${earlier})`}
          icon="trash-outline"
          variant="danger"
          loading={clearing}
          onPress={async () => {
            setClearing(true);
            try {
              if (await clearExpiredTasks(earlier, show === 'assign' ? 'open' : 'assigned')) {
                refresh();
                toAssign.refresh();
              }
            } finally {
              setClearing(false);
            }
          }}
        />
      ) : null}
      {!loading && !tasks.length ? (
        <EmptyState
          icon="briefcase-outline"
          title={showingEarlier ? show === 'assign' ? 'No expired tasks' : show === 'open' ? 'No expired assignments' : 'No earlier tasks' : show === 'assign' ? 'Nothing to assign' : 'No tasks here'}
          message={showingEarlier && show === 'assign' ? 'Expired tasks remain assignable here. Scheduled tasks start their 24-hour window when released.' : showingEarlier && show === 'open' ? 'Expired assignments are kept here so dispatch can reassign or delete them.' : showingEarlier ? 'No earlier tasks match this filter.' : show === 'assign' ? 'Tasks stay here for 24 hours. Older tasks move to Expired to assign.' : "Tap New task to log a customer's issue and send it to a technician."}
        />
      ) : null}
      {tasks.map((t, i) => (
        <Reveal key={t.id} index={Math.min(i, 8)}>
          <View style={{ gap: space.sm }}>
            <TaskCard task={t} showAssignee />
            {t.status === 'OPEN' ? (
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <Button label="Nearest" icon="git-branch-outline" variant="secondary" onPress={() => router.push(`/admin/forward/${t.id}`)} style={{ flex: 1 }} />
                <Button label="Assign" icon="person-add-outline" onPress={() => router.push(`/admin/task-edit?id=${t.id}`)} style={{ flex: 1.3 }} />
              </View>
            ) : t.status === 'ASSIGNED' ? (
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <Button label="Track" icon="navigate-outline" variant="secondary" onPress={() => router.push(`/track/${t.id}`)} style={{ flex: 1 }} />
                <Button label="Transfer" icon="git-branch-outline" variant="secondary" onPress={() => router.push(`/admin/forward/${t.id}`)} style={{ flex: 1 }} />
              </View>
            ) : t.status === 'IN_PROGRESS' ? (
              <Button label="Track" icon="navigate-outline" variant="secondary" onPress={() => router.push(`/track/${t.id}`)} />
            ) : null}
          </View>
        </Reveal>
      ))}
      {show === 'done' && tasks.length ? (
        <Text variant="label" color={colors.textMuted} align="center">
          Open a task to read the technician’s report.
        </Text>
      ) : null}
    </Screen>
  );
}
