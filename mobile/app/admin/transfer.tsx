import { useState } from 'react';
import { isPending, toastPending } from '../../src/utils/stockApproval';
import { Pressable, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { goBack } from '../../src/utils/nav';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { Item } from '../../src/api/types';
import { Button, Input, Screen, ScreenHeader, SectionHeader, Segmented, TechPicker, Text } from '../../src/components';
import { useApi } from '../../src/hooks/useApi';
import { requestScan } from '../../src/store/bridge';
import { colors, radius, space } from '../../src/theme';
import { toast } from '../../src/store/feedback';
import { submit as outboxSend, useOutbox } from '../../src/offline/outbox';
import { useProjectedInventory } from '../../src/hooks/useProjectedInventory';

/** Issue stock to a technician, or receive a return from one. */
export default function Transfer() {
  const { direction } = useLocalSearchParams<{ direction: 'issue' | 'return' }>();
  const issuing = direction !== 'return';
  const items = useApi<{ items: Item[] }>('/inventory/items', { poll: 20_000 });
  const outbox = useOutbox();
  const projectedItems = useProjectedInventory(items.data?.items);
  const [userId, setUserId] = useState<string | null>(null);
  const [mode, setMode] = useState<'devices' | 'materials'>('devices');
  const [serials, setSerials] = useState<string[]>([]);
  const [itemId, setItemId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState('');
  const [condition, setCondition] = useState<'GOOD' | 'FAULTY'>('GOOD');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [manualSerial, setManualSerial] = useState('');
  const bulkItems = projectedItems.filter((i) => i.tracking === 'BULK');
  const selectedItem = bulkItems.find((i) => i.id === itemId);
  const pendingStock = outbox.filter((entry) => ['/inventory/receive', '/inventory/issue'].includes(entry.path) && (entry.state === 'waiting' || entry.state === 'sending'));
  const pendingReceiptSerials = new Set(
    pendingStock
      .filter((entry) => entry.path === '/inventory/receive')
      .flatMap((entry) => (Array.isArray(entry.body?.serials) ? entry.body.serials : []))
      .map((serial) => (serial && typeof serial === 'object' && 'serialNumber' in serial ? String(serial.serialNumber).trim().toUpperCase() : '')),
  );
  const selectedPendingSerials = serials.filter((serial) => pendingReceiptSerials.has(serial.trim().toUpperCase()));

  const toggleSerial = (s: string) =>
    setSerials((l) => (l.includes(s) ? l.filter((x) => x !== s) : [...l, s]));

  const addManualSerial = () => {
    const v = manualSerial.trim().toUpperCase();
    if (!v) return;
    setSerials((l) => (l.includes(v) ? l : [...l, v]));
    setManualSerial('');
  };

  const scan = async () => {
    const r = await requestScan({ multiple: true, title: issuing ? 'Scan devices to issue' : 'Scan returned devices' });
    if (r) setSerials((s) => [...new Set([...s, ...r])]);
  };

  const submit = async () => {
    if (!userId) return toast.warning('Choose a technician');
    const body =
      mode === 'devices'
        ? { userId, serials, note: note || undefined, condition }
        : { userId, itemId, quantity: Number(quantity), note: note || undefined };
    if (mode === 'devices' && !serials.length) return toast.warning('Scan or select at least one device');
    if (mode === 'materials' && (!itemId || !Number(quantity))) return toast.warning('Choose an item and quantity');
    if (issuing && mode === 'materials' && selectedItem && Number(quantity) > (selectedItem.stock?.inStore ?? 0)) {
      return toast.warning('Not enough stock', `There are only ${selectedItem.stock?.inStore ?? 0} ${selectedItem.unit} available, including pending receipts.`);
    }
    setBusy(true);
    try {
      const label = mode === 'devices' ? `${issuing ? 'Issued' : 'Returned'} ${serials.length} device(s) ${issuing ? 'to' : 'from'} ${userId}` : `${issuing ? 'Issued' : 'Returned'} ${quantity} ${selectedItem?.unit ?? ''} of ${selectedItem?.name ?? 'stock'}`;
      const sent = await outboxSend(issuing ? '/inventory/issue' : '/inventory/return', body, { label });
      if (sent.queued) {
        toast.success(issuing ? 'Allocation saved offline' : 'Return saved offline', 'It will sync in order with any pending receipt before it.');
        return goBack();
      }
      const r = sent.data;
      if (isPending(r)) {
        toastPending(r);
        return goBack();
      }
      toast.success(
        issuing ? 'Stock issued' : 'Return recorded',
        issuing ? 'The technician must confirm receipt in their app before devices can be installed.' : 'Stock is back in the store ledger.',
      );
      await items.refresh();
      goBack();
    } catch (e) {
      toast.error('Failed', e instanceof Error ? e.message : 'Try again');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen footer={<Button label={issuing ? 'Issue to technician' : 'Record return'} icon={issuing ? 'arrow-up-circle' : 'arrow-down-circle'} size="lg" loading={busy} onPress={submit} />}>
      <ScreenHeader title={issuing ? 'Issue stock' : 'Receive return'} subtitle={issuing ? 'Every device is tracked by serial number' : 'Devices go back to store or to faulty'} />
      <SectionHeader title="Technician" />
      <TechPicker value={userId} onChange={setUserId} />
      <Segmented
        options={[
          { value: 'devices', label: 'Devices' },
          { value: 'materials', label: 'Materials' },
        ]}
        value={mode}
        onChange={setMode}
      />

      {mode === 'devices' ? (
        <>
          <SectionHeader title="Serial numbers" />
          <Text variant="bodySm" color={colors.textMuted}>
            {issuing ? 'Scan the serial number on each device you are issuing.' : 'Scan each device being returned.'}
          </Text>
          <View style={styles.scanRow}>
            <Button label={serials.length ? `Scan more · ${serials.length}` : 'Scan serial'} icon="barcode-outline" variant="secondary" onPress={scan} />
            <View style={{ flex: 1 }}>
              <Input label="Or type a serial" icon="keypad-outline" autoCapitalize="characters" autoCorrect={false} value={manualSerial} onChangeText={setManualSerial} onSubmitEditing={addManualSerial} />
            </View>
            <Button label="Add" icon="add" disabled={!manualSerial.trim()} onPress={addManualSerial} />
          </View>
          {serials.length ? (
            <View style={styles.chipList}>
              <Text variant="label" color={colors.textMuted} style={{ marginRight: space.sm }}>
                {issuing ? 'To issue:' : 'To return:'}
              </Text>
              {serials.map((s) => (
                <Pressable key={s} style={styles.chip} onPress={() => setSerials((l) => l.filter((x) => x !== s))} accessibilityLabel={`Remove ${s}`}>
                  <Text variant="label">{s}</Text>
                  <Ionicons name="close-circle" size={14} color={colors.textMuted} />
                </Pressable>
              ))}
            </View>
          ) : null}
          {issuing && selectedPendingSerials.length ? <Text variant="label" color={colors.info}>{`${selectedPendingSerials.length} device(s) are in a receipt waiting to sync. This allocation will be sent after the receipt.`}</Text> : null}
          {!issuing ? (
            <Segmented
              options={[
                { value: 'GOOD', label: 'Good condition' },
                { value: 'FAULTY', label: 'Faulty' },
              ]}
              value={condition}
              onChange={setCondition}
            />
          ) : null}
        </>
      ) : (
        <>
          <SectionHeader title="Item" />
          <View style={styles.grid}>
            {bulkItems.map((i) => (
              <Pressable key={i.id} onPress={() => setItemId(i.id)} style={[styles.item, itemId === i.id && styles.itemOn]}>
                <Text variant="title" numberOfLines={2}>{i.name}</Text>
                <Text variant="label" color={colors.textMuted}>{i.stock?.inStore ?? 0} {i.unit} available in store</Text>
              </Pressable>
            ))}
          </View>
          <Input label="Quantity" keyboardType="decimal-pad" value={quantity} onChangeText={(v) => setQuantity(v.replace(/[^0-9.]/g, ''))} placeholder="0" />
        </>
      )}
      <Input label="Note (optional)" value={note} onChangeText={setNote} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  item: { flexBasis: '48%', flexGrow: 1, gap: 4, padding: space.md, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1.5, borderColor: 'transparent' },
  itemOn: { borderColor: colors.primary },
  scanRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space.md, flexWrap: 'wrap' },
  chipList: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.surfaceAlt, borderRadius: radius.pill, paddingHorizontal: space.md, paddingVertical: 6 },
});
