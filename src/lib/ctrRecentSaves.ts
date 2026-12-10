import { getRedisClient } from '@/lib/redis';

// GHL's search API catches up a little after a write, so a report rebuilt straight after a save can still
// return the old value. Each saved value is laid over every CTRT report served for 2 minutes, for every tab
// (JT 10/12/2026; the per-tab version ran until 25 Nov).
export const RECENT_SAVE_MS = 2 * 60 * 1000;
const KEY = 'ctr:recent-saves';

type Saves = Record<string, { at: number; values: Record<string, string> }>;

async function current(redis: Awaited<ReturnType<typeof getRedisClient>>, now: number): Promise<Saves> {
  const raw = await redis.get(KEY);
  const saves = (raw ? JSON.parse(raw) : {}) as Saves;
  return Object.fromEntries(Object.entries(saves).filter(([, s]) => now - s.at < RECENT_SAVE_MS));
}

/** After GHL accepted a save: the values the report should show for this opportunity for the next 2 minutes. */
export async function rememberSave(opportunityId: string, values: Record<string, string>): Promise<void> {
  if (!opportunityId || Object.keys(values).length === 0) return;
  try {
    const redis = await getRedisClient();
    const now = Date.now();
    const saves = await current(redis, now);
    saves[opportunityId] = { at: now, values: { ...(saves[opportunityId]?.values || {}), ...values } };
    await redis.set(KEY, JSON.stringify(saves), { EX: Math.ceil(RECENT_SAVE_MS / 1000) });
  } catch (e) {
    console.warn('CTR recent saves: store failed:', e);
  }
}

export async function withRecentSaves<T extends { id: string }>(records: T[]): Promise<T[]> {
  try {
    const saves = await current(await getRedisClient(), Date.now());
    if (Object.keys(saves).length === 0) return records;
    return records.map((r) => (saves[r.id] ? { ...r, ...saves[r.id].values } : r));
  } catch (e) {
    console.warn('CTR recent saves: read failed:', e);
    return records;
  }
}
