import { useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { SME } from '../../src/components/SmeKit';
import { fonts, isDark } from '../../src/theme';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, EarlierJobs, EmptyState, HeaderButton, PageHeader, Screen, Segmented, TaskList, Text } from '../../src/components';
import { useAuth } from '../../src/store/auth';
import { useTodayJobs } from '../../src/hooks/useTodayJobs';
import { clearExpiredTasks } from '../../src/utils/expiredTasks';

const FILTERS = [
  { value: 'OPEN', label: 'To assign' },
  { value: 'ASSIGNED,IN_PROGRESS', label: 'Open' },
  { value: 'COMPLETED', label: 'To verify' },
  { value: 'VERIFIED', label: 'Verified' },
  { value: 'REJECTED,CANCELLED', label: 'Rejected' },
  { value: 'SCHEDULED', label: 'Scheduled' },
  { value: '', label: 'All' },
];

export default function AdminJobs() {
  const params = useLocalSearchParams<{ status?: string; due?: string }>();
  const [due, setDue] = useState<'soon' | 'overdue' | undefined>(params.due === 'soon' || params.due === 'overdue' ? params.due : undefined);
  const [filter, setFilter] = useState(params.status ?? (due ? '' : 'ASSIGNED,IN_PROGRESS'));
  const role = useAuth((s) => s.user?.role);
  const [clearing, setClearing] = useState(false);
  const { data, refresh, refreshing, loading, earlier, earlierShown, showingEarlier, showEarlier, showToday } = useTodayJobs(filter, { due, poll: 20_000, showExpiredAssigned: true });
  const canCreate = role === 'ADMIN' || role === 'SUPERVISOR';

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <PageHeader title="Tasks" right={canCreate ? <HeaderButton icon="add" label="New task" primary onPress={() => router.push('/admin/task-new')} /> : undefined} />
      {due ? (
        <Pressable onPress={() => setDue(undefined)} accessibilityRole="button" style={styles.due}>
          <Ionicons name={due === 'soon' ? 'time-outline' : 'alert-circle-outline'} size={16} color={due === 'soon' ? '#B45309' : '#B91C1C'} />
          <Text variant="bodySm" color={due === 'soon' ? '#B45309' : '#B91C1C'} fixedColor style={{ flex: 1, fontFamily: fonts.medium }}>
            {due === 'soon' ? 'Open tasks due in the next 2 hours' : 'Open tasks past their due time'}
          </Text>
          <Ionicons name="close" size={16} color={SME.fg3} />
        </Pressable>
      ) : null}
      <Segmented
        options={FILTERS}
        value={filter}
        onChange={(v) => {
          showToday();
          setDue(undefined);
          setFilter(v);
        }}
      />
      <EarlierJobs
        count={earlier}
        showingEarlier={showingEarlier}
        heading={filter === 'OPEN' ? 'Expired to assign · over 24 hours' : filter.includes('ASSIGNED') ? 'Expired assignments · over 24 hours' : undefined}
        viewLabel={filter === 'OPEN' ? `View expired tasks (${earlier})` : filter.includes('ASSIGNED') ? `View expired assignments (${earlier})` : undefined}
        backLabel={filter === 'OPEN' ? 'Back to current tasks' : filter.includes('ASSIGNED') ? 'Back to current tasks' : undefined}
        onPress={showEarlier}
      />
      {(filter === 'OPEN' || filter.includes('ASSIGNED')) && showingEarlier && earlier && canCreate ? (
        <Button
          label={`Delete all expired ${filter === 'OPEN' ? 'tasks' : 'assignments'} (${earlier})`}
          icon="trash-outline"
          variant="danger"
          loading={clearing}
          onPress={async () => {
            setClearing(true);
            try {
              if (await clearExpiredTasks(earlier, filter === 'OPEN' ? 'open' : 'assigned')) refresh();
            } finally {
              setClearing(false);
            }
          }}
        />
      ) : null}
      {data?.tasks.length ? <TaskList tasks={data.tasks} showAssignee /> : null}
      {!loading && !data?.tasks.length ? <EmptyState icon="briefcase-outline" title={showingEarlier ? filter === 'OPEN' ? 'No expired tasks' : filter.includes('ASSIGNED') ? 'No expired assignments' : 'No earlier tasks' : earlierShown ? 'No tasks' : 'No tasks today'} message={showingEarlier && filter === 'OPEN' ? 'Expired tasks remain assignable here. Scheduled tasks start their 24-hour window when released.' : showingEarlier && filter.includes('ASSIGNED') ? 'Expired assignments are kept here so dispatch can reassign or delete them.' : showingEarlier ? 'No earlier tasks match this filter.' : earlierShown ? 'Nothing matches this filter.' : 'Only tasks created today are listed here.'} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  due: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, backgroundColor: isDark ? 'rgba(245,158,11,0.1)' : '#FFF7E6' },
});
