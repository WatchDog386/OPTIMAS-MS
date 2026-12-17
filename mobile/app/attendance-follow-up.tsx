import { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import type { Attendance, Role } from '../src/api/types';
import { Avatar, Badge, Button, Card, EmptyState, Screen, ScreenHeader, SectionHeader, Segmented, Text } from '../src/components';
import { useApi } from '../src/hooks/useApi';
import { colors, space } from '../src/theme';
import { call, whatsapp, whatsappNumber } from '../src/utils/contact';
import { humanize, time } from '../src/utils/format';
import { toast } from '../src/store/feedback';
import { useAuth } from '../src/store/auth';

type Staff = { id: string; name: string; staffNo: string; role: Role; phone: string | null };
type Register = { workDate: string; records: (Attendance & { user: Staff })[]; absent: Staff[] };
type Scope = 'TECHNICIAN' | 'ALL';

/** Today's staff who have not checked in, or are still signed in without a check-out. */
export default function AttendanceFollowUp() {
  const { data, refresh, refreshing, loading } = useApi<Register>('/attendance', { poll: 60_000 });
  const role = useAuth((s) => s.user?.role);
  const [scope, setScope] = useState<Scope>('TECHNICIAN');
  const keep = (person: Staff) => scope === 'ALL' || person.role === 'TECHNICIAN';
  const absent = (data?.absent ?? []).filter(keep);
  const stillSignedIn = (data?.records ?? []).filter((record) => record.user && keep(record.user) && !record.checkOutAt);

  if (role !== 'ADMIN' && role !== 'SUPERVISOR' && role !== 'CUSTOMER_CARE') {
    return <Screen><EmptyState icon="lock-closed-outline" title="Attendance follow-up unavailable" message="Only supervisors, admins and customer care can view this page." /></Screen>;
  }

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <ScreenHeader title="Attendance follow-up" subtitle={`${absent.length} not checked in · ${stillSignedIn.length} still signed in`} />
      <Text variant="bodySm" color={colors.textMuted}>
        Call staff who have not checked in, or follow up with anyone still signed in. WhatsApp opens a drafted message for you to review and send.
      </Text>
      <Segmented
        options={[
          { value: 'TECHNICIAN', label: 'Technicians' },
          { value: 'ALL', label: 'Everyone' },
        ]}
        value={scope}
        onChange={setScope}
      />

      <SectionHeader title={`Not checked in · ${absent.length}`} />
      {absent.map((person) => (
        <FollowUpCard key={person.id} person={person} status="No check-in recorded today" kind="in" />
      ))}
      {!loading && !absent.length ? <EmptyState icon="checkmark-circle-outline" title="Everyone has checked in" message="There are no missing check-ins in this group today." /> : null}

      <SectionHeader title={`Still signed in · ${stillSignedIn.length}`} />
      {stillSignedIn.map((record) => (
        <FollowUpCard
          key={record.id}
          person={record.user}
          status={`Checked in at ${time(record.checkInAt)} · no check-out recorded`}
          kind="out"
        />
      ))}
      {!loading && !stillSignedIn.length ? <EmptyState icon="log-out-outline" title="No missing check-outs" message="Everyone who checked in has also checked out." /> : null}
    </Screen>
  );
}

function FollowUpCard({ person, status, kind }: { person: Staff; status: string; kind: 'in' | 'out' }) {
  const message = `Hi ${person.name}, we have not recorded your ${kind === 'in' ? 'check-in' : 'check-out'} for today. Please let us know when you can.`;
  const phone = person.phone?.trim();
  return (
    <Card style={{ gap: space.md }}>
      <View style={styles.person}>
        <Avatar name={person.name} tint={kind === 'in' ? colors.danger : colors.warning} />
        <View style={{ flex: 1 }}>
          <Text variant="title">{person.name}</Text>
          <Text variant="bodySm" color={colors.textMuted}>{`${humanize(person.role)} · ${person.staffNo}`}</Text>
          <Text variant="label" color={colors.textDim}>{status}</Text>
        </View>
        <Badge label={kind === 'in' ? 'Not in' : 'No check-out'} tone={kind === 'in' ? 'danger' : 'warning'} />
      </View>
      {phone ? (
        <View style={styles.actions}>
          <Button
            label="Call"
            icon="call-outline"
            variant="secondary"
            style={{ flex: 1 }}
            onPress={async () => {
              try {
                await call(phone);
              } catch {
                toast.error('Could not start the call', 'Check the saved phone number and try again.');
              }
            }}
          />
          <Button
            label="WhatsApp"
            icon="logo-whatsapp"
            style={[styles.whatsapp, { flex: 1 }]}
            textColor="#FFFFFF"
            disabled={!whatsappNumber(phone)}
            onPress={async () => {
              try {
                await whatsapp(phone, message);
              } catch {
                toast.error('Could not open WhatsApp', 'Check the saved phone number and try again.');
              }
            }}
          />
        </View>
      ) : (
        <Text variant="label" color={colors.textMuted}>No phone number saved for this staff member.</Text>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  person: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  actions: { flexDirection: 'row', gap: space.sm },
  whatsapp: { backgroundColor: '#25D366', borderColor: '#25D366' },
});
