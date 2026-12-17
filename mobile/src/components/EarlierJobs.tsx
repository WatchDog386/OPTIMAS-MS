import { Pressable, StyleSheet } from 'react-native';
import { fonts } from '../theme';
import { SME } from './SmeKit';
import { Text } from './Text';

/** Switches between today's tasks and a separate view containing only older tasks. */
export function EarlierJobs({
  count,
  onPress,
  showingEarlier = false,
  heading = 'Earlier tasks',
  viewLabel,
  backLabel = 'Back to today’s tasks',
}: {
  count: number;
  onPress: () => void;
  showingEarlier?: boolean;
  heading?: string;
  viewLabel?: string;
  backLabel?: string;
}) {
  if (!count && !showingEarlier) return null;
  return (
    <>
      {showingEarlier ? <Text variant="label" color={SME.fg3} fixedColor style={styles.heading}>{heading}</Text> : null}
      <Pressable onPress={onPress} accessibilityRole="button" style={styles.link}>
        <Text variant="label" color={SME.fg3} fixedColor style={{ fontFamily: fonts.medium, fontSize: 13 }}>
          {showingEarlier ? backLabel : viewLabel ?? `View earlier tasks (${count})`}
        </Text>
      </Pressable>
    </>
  );
}

const styles = StyleSheet.create({ heading: { marginTop: 4, marginBottom: -4, fontFamily: fonts.semibold, textAlign: 'center' }, link: { alignSelf: 'center', paddingVertical: 10, paddingHorizontal: 16, borderRadius: 18, backgroundColor: SME.surface } });
