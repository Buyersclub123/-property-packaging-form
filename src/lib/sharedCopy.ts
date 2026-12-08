import { gzipSync, gunzipSync } from 'zlib';
import { getRedisClient } from '@/lib/redis';

// One GHL build shared by every caller for a short, fixed window (JT 8/12/2026: a controlled
// shared copy, never an old "last good" copy). Expired or missing copy = build live; a failed
// build is an error, never an older copy. Off switch: Redis key `shared-copy:off` = "1".
const OFF_KEY = 'shared-copy:off';
const WAIT_POLL_MS = 400;

type Redis = Awaited<ReturnType<typeof getRedisClient>>;
export type Served = 'shared' | 'live';
export interface SharedResult<T> { data: T; fetchedAt: number; served: Served }

interface Options<T> {
  key: string;
  ttlSec: number;
  build: () => Promise<T>;
  /** Manual refresh / after a save: build live now and replace the copy for everyone. */
  fresh?: boolean;
  /** How long other callers wait for the one in-progress build before building themselves. */
  waitMs?: number;
  lockSec?: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const pack = (fetchedAt: number, data: unknown) => gzipSync(JSON.stringify({ fetchedAt, data })).toString('base64');
const unpack = <T>(raw: string) => JSON.parse(gunzipSync(Buffer.from(raw, 'base64')).toString('utf8')) as { fetchedAt: number; data: T };

async function quiet<R>(what: string, fn: () => Promise<R>, fallback: R): Promise<R> {
  try {
    return await fn();
  } catch (e) {
    console.warn(`Shared copy: ${what} failed:`, e);
    return fallback;
  }
}

async function activeRedis(): Promise<Redis | null> {
  return quiet('Redis connect', async () => {
    const redis = await getRedisClient();
    return (await redis.get(OFF_KEY)) === '1' ? null : redis;
  }, null);
}

export async function sharedCopy<T>({ key, ttlSec, build, fresh = false, waitMs = 30000, lockSec = 60 }: Options<T>): Promise<SharedResult<T>> {
  const redis = await activeRedis();
  const lockKey = `${key}:lock`;
  const startedKey = `${key}:started`;

  const buildAndStore = async (): Promise<SharedResult<T>> => {
    const startedAt = Date.now();
    const data = await build();
    const fetchedAt = Date.now();
    if (redis) {
      await quiet(`store ${key}`, async () => {
        // A build that started before the stored one (e.g. before a save's fresh rebuild) must not replace it.
        const storedStart = Number(await redis.get(startedKey)) || 0;
        if (startedAt < storedStart) return;
        await redis.set(key, pack(fetchedAt, data), { EX: ttlSec });
        await redis.set(startedKey, String(startedAt), { EX: ttlSec });
      }, undefined);
    }
    return { data, fetchedAt, served: 'live' };
  };

  if (!redis || fresh) return buildAndStore();

  const read = () => quiet(`read ${key}`, async () => {
    const raw = await redis.get(key);
    return raw ? unpack<T>(raw) : null;
  }, null);

  const hit = await read();
  if (hit) return { ...hit, served: 'shared' };

  const gotLock = await quiet(`lock ${key}`, async () => !!(await redis.set(lockKey, '1', { NX: true, EX: lockSec })), true);
  if (gotLock) {
    try {
      return await buildAndStore();
    } finally {
      await quiet(`unlock ${key}`, async () => { await redis.del(lockKey); }, undefined);
    }
  }

  // Someone else is building: wait for their copy rather than hitting GHL too.
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await sleep(WAIT_POLL_MS);
    const ready = await read();
    if (ready) return { ...ready, served: 'shared' };
  }
  return buildAndStore();
}
