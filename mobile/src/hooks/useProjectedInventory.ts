import { useMemo } from 'react';
import type { Item, UnitStatus } from '../api/types';
import { apiCache } from '../api/cache';
import { useOutbox, type OutboxItem } from '../offline/outbox';

const isStockChange = (item: OutboxItem) => ['/inventory/receive', '/inventory/issue', '/inventory/return'].includes(item.path);
const pending = (item: OutboxItem, cacheAt: number) =>
  item.state === 'waiting' || item.state === 'sending' || (item.state === 'sent' && !!item.sentAt && Date.parse(item.sentAt) > cacheAt);

function receiveSerials(item: OutboxItem) {
  const serials = item.body?.serials;
  return Array.isArray(serials)
    ? serials.map((serial) => (typeof serial === 'string' ? serial : serial && typeof serial === 'object' && 'serialNumber' in serial ? String(serial.serialNumber) : '')).filter(Boolean)
    : [];
}

/** Server stock plus this user's pending receipts and allocations, until a fresh server copy arrives. */
export function projectInventory(items: Item[], outbox: OutboxItem[], cacheAt: number): Item[] {
  const changes = outbox.filter((entry) => isStockChange(entry) && pending(entry, cacheAt)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const itemBySerial = new Map<string, string>();
  for (const change of changes) {
    const body = change.body ?? {};
    if (change.path === '/inventory/receive' && typeof body.itemId === 'string') {
      receiveSerials(change).forEach((serial) => itemBySerial.set(serial.trim().toUpperCase(), body.itemId as string));
    }
  }

  return items.map((item) => {
    let inStore = item.stock?.inStore ?? 0;
    let withTechnicians = item.stock?.withTechnicians ?? 0;
    const byStatus: Partial<Record<UnitStatus, number>> = { ...(item.stock?.byStatus ?? {}) };
    for (const change of changes) {
      const body = change.body ?? {};
      const isItem = body.itemId === item.id;
      if (change.path === '/inventory/receive' && isItem) {
        const quantity = receiveSerials(change).length || Number(body.quantity) || 0;
        inStore += quantity;
        if (item.tracking === 'SERIALIZED') byStatus.IN_STORE = (byStatus.IN_STORE ?? 0) + quantity;
      } else if (change.path === '/inventory/issue') {
        const serialCount = receiveSerials(change).filter((serial) => itemBySerial.get(serial.trim().toUpperCase()) === item.id).length;
        const quantity = isItem ? Number(body.quantity) || 0 : serialCount;
        inStore -= quantity;
        withTechnicians += quantity;
        if (item.tracking === 'SERIALIZED') {
          byStatus.IN_STORE = Math.max(0, (byStatus.IN_STORE ?? 0) - quantity);
          byStatus.IN_TRANSIT = (byStatus.IN_TRANSIT ?? 0) + quantity;
        }
      } else if (change.path === '/inventory/return') {
        const serialCount = receiveSerials(change).filter((serial) => itemBySerial.get(serial.trim().toUpperCase()) === item.id).length;
        const quantity = isItem ? Number(body.quantity) || 0 : serialCount;
        inStore += quantity;
        withTechnicians -= quantity;
        if (item.tracking === 'SERIALIZED') {
          byStatus.IN_STORE = (byStatus.IN_STORE ?? 0) + quantity;
          byStatus.IN_TRANSIT = Math.max(0, (byStatus.IN_TRANSIT ?? 0) - quantity);
        }
      }
    }
    inStore = Math.max(0, inStore);
    withTechnicians = Math.max(0, withTechnicians);
    return {
      ...item,
      stock: item.stock ? { ...item.stock, inStore, withTechnicians, ...(item.stock.byStatus ? { byStatus } : {}) } : item.stock,
      lowStock: inStore <= item.reorderLevel,
    };
  });
}

export function useProjectedInventory(items?: Item[]) {
  const outbox = useOutbox();
  const cacheAt = apiCache.get('/inventory/items')?.at ?? 0;
  return useMemo(() => (items ? projectInventory(items, outbox, cacheAt) : []), [items, outbox, cacheAt]);
}
