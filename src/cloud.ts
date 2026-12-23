/**
 * Cloud sync with Supabase. Local IndexedDB stays the source the app reads from; sync copies
 * changes both ways. Each record goes up whole; the newer edit (updatedAt) wins on both sides.
 * Photos go to a private bucket, photos/<user id>/<photo id>.
 */
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { useSyncExternalStore } from 'react';
import { SUPABASE_KEY, SUPABASE_URL } from './cloud-config';
import { applyCloudResults } from './sorting';
import {
  allRecords, deletePhoto, getPhotoBlob, getRecord, hasPhoto, kvGet, kvSet, load, putPhotoBlob, putRaw, setOnLocalChange, TABLES, type Table,
} from './store';

export const cloudEnabled = !!(SUPABASE_URL && SUPABASE_KEY);
const sb: SupabaseClient | null = cloudEnabled ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;

// ---------- status other parts of the app can watch ----------
export interface CloudStatus {
  session: Session | null;
  syncing: boolean;
  lastSync: number | null;
  error: string;
}
let status: CloudStatus = { session: null, syncing: false, lastSync: null, error: '' };
const listeners = new Set<() => void>();
function setStatus(p: Partial<CloudStatus>) {
  status = { ...status, ...p };
  listeners.forEach((l) => l());
}
export function useCloud(): CloudStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => status,
  );
}

// ---------- sign in ----------
export async function signIn(email: string, password: string) {
  const { error } = await sb!.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message);
}
export async function signUp(email: string, password: string): Promise<'signed-in' | 'confirm-email'> {
  const { data, error } = await sb!.auth.signUp({ email, password });
  if (error) throw new Error(error.message);
  return data.session ? 'signed-in' : 'confirm-email';
}
export async function signOut() {
  await sb!.auth.signOut();
  // Another account may sign in on this device next: start its sync from scratch.
  await kvSet('sync:pulledAt', null);
  await kvSet('sync:pushedAt', 0);
  await kvSet('sync:uploaded', []);
}

// ---------- sync ----------
const PULL_OVERLAP_MS = 2 * 60_000; // re-read a little: rows committed late can carry a slightly older server time
const PAGE = 500;
let running: Promise<void> | null = null;
let again = false;

export function syncNow(): Promise<void> {
  if (!sb || !status.session) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    setStatus({ syncing: true });
    try {
      do {
        again = false;
        await pull();
        await push();
      } while (again);
      await applyCloudResults();
      setStatus({ lastSync: Date.now(), error: '' });
    } catch (e) {
      setStatus({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      setStatus({ syncing: false });
      running = null;
    }
  })();
  return running;
}

const userId = () => status.session!.user.id;
const photoPath = (photoId: string) => `${userId()}/${photoId}`;

async function pull() {
  const since = (await kvGet<string | null>('sync:pulledAt')) ?? null;
  const from = since ? new Date(new Date(since).getTime() - PULL_OVERLAP_MS).toISOString() : '1970-01-01T00:00:00Z';
  let newest = since;
  let changed = false;
  const needPhotos = new Set<string>();
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await sb!
      .from('records')
      .select('tbl,id,data,updated_at,deleted,synced_at')
      .gt('synced_at', from)
      .order('synced_at')
      .range(offset, offset + PAGE - 1);
    if (error) throw new Error(error.message);
    for (const row of data) {
      const tbl = row.tbl as Table;
      const mine = await getRecord(tbl, row.id);
      if (!mine || mine.updatedAt < row.updated_at) {
        const rec = { ...(row.data as object), id: row.id, updatedAt: row.updated_at } as { id: string; updatedAt: number; deletedAt?: number; photoId?: string | null };
        if (row.deleted) rec.deletedAt = rec.deletedAt ?? row.updated_at;
        else delete rec.deletedAt;
        await putRaw(tbl, rec);
        changed = true;
        if (row.deleted && rec.photoId) await deletePhoto(rec.photoId);
        else if (rec.photoId && !(await hasPhoto(rec.photoId))) needPhotos.add(rec.photoId);
      }
      if (!newest || row.synced_at > newest) newest = row.synced_at;
    }
    if (data.length < PAGE) break;
  }
  for (const id of needPhotos) {
    const { data, error } = await sb!.storage.from('photos').download(photoPath(id));
    if (!error && data) await putPhotoBlob(id, data);
  }
  if (newest) await kvSet('sync:pulledAt', newest);
  if (changed) await load();
}

async function push() {
  const pushedAt = (await kvGet<number>('sync:pushedAt')) ?? 0;
  const uploaded = new Set((await kvGet<string[]>('sync:uploaded')) ?? []);
  const rows: { tbl: Table; id: string; data: object; updated_at: number; deleted: boolean }[] = [];
  let newest = pushedAt;
  for (const tbl of TABLES) {
    for (const rec of await allRecords(tbl)) {
      if (rec.updatedAt <= pushedAt) continue;
      const photoId = (rec as { photoId?: string | null }).photoId;
      if (photoId) {
        if (rec.deletedAt) {
          await sb!.storage.from('photos').remove([photoPath(photoId)]);
          uploaded.delete(photoId);
        } else if (!uploaded.has(photoId)) {
          const blob = await getPhotoBlob(photoId);
          if (blob) {
            const { error } = await sb!.storage.from('photos').upload(photoPath(photoId), blob, { upsert: true, contentType: blob.type || 'image/jpeg' });
            if (error) throw new Error(error.message);
          }
          uploaded.add(photoId);
        }
      }
      rows.push({ tbl, id: rec.id, data: rec, updated_at: rec.updatedAt, deleted: !!rec.deletedAt });
      newest = Math.max(newest, rec.updatedAt);
    }
  }
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await sb!.rpc('push_records', { rows: rows.slice(i, i + 200) });
    if (error) throw new Error(error.message);
  }
  await kvSet('sync:uploaded', [...uploaded]);
  await kvSet('sync:pushedAt', newest);
}

// ---------- when to sync ----------
let soon: number | undefined;
let started = false;
export function startCloud() {
  if (!sb || started) return;
  started = true;
  sb.auth.getSession().then(({ data }) => {
    setStatus({ session: data.session });
    if (data.session) syncNow();
  });
  sb.auth.onAuthStateChange((event, session) => {
    setStatus({ session });
    if (event === 'SIGNED_IN') syncNow();
  });
  // A local edit syncs a few seconds later, so a burst of edits goes up together.
  setOnLocalChange(() => {
    clearTimeout(soon);
    soon = window.setTimeout(syncNow, 4000);
  });
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && syncNow());
  window.setInterval(() => document.visibilityState === 'visible' && syncNow(), 2 * 60_000);
}
