import { useState } from 'react';
import { EarlierJobs, EmptyState, PageHeader, Screen, Segmented, TaskList, Text } from '../../src/components';
import { useTodayJobs } from '../../src/hooks/useTodayJobs';
import { colors } from '../../src/theme';

const FILTERS = [
  { value: 'IN_PROGRESS,ASSIGNED', label: 'Active' },
  { value: 'COMPLETED,VERIFIED', label: 'Completed' },
  { value: 'REJECTED', label: 'Returned' },
  { value: '', label: 'All' },
];

export default function Jobs() {
  const [filter, setFilter] = useState(FILTERS[0].value);
  const { data, refreshing, refresh, loading, earlier, earlierShown, showingEarlier, showEarlier, showToday } = useTodayJobs(filter, { poll: 20_000 });
  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <PageHeader title="My tasks" />
      <Text variant="bodySm" color={colors.textMuted}>
        Take a photo when you start and when you finish every task.
      </Text>
      <Segmented options={FILTERS} value={filter} onChange={(value) => { showToday(); setFilter(value); }} />
      <EarlierJobs count={earlier} showingEarlier={showingEarlier} onPress={showEarlier} />
      {data?.tasks.length ? <TaskList tasks={data.tasks} /> : null}
      {!loading && !data?.tasks.length ? <EmptyState icon="briefcase-outline" title={showingEarlier ? 'No earlier tasks' : earlierShown ? 'Nothing here' : 'No tasks today'} message={showingEarlier ? 'No earlier tasks match this filter.' : earlierShown ? 'No tasks match this filter.' : 'Only tasks created today are listed here.'} /> : null}
    </Screen>
  );
}
