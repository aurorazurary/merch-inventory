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
  allRecords, clearDirty, getPhotoBlob, getRecord, hasPhoto, kvGet, kvSet, load, mergeRecords, photoIdsOf, purgeDeletedPhotos, putPhotoBlob, putRaw, setOnLocalChange, TABLES, takeDirty, type Table,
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
  await kvSet('sync:inited', false);
  await kvSet('sync:uploaded', []);
  await kvSet('sync:missing', []);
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
  const local = new Set(await takeDirty()); // records with edits not sent yet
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
      const mine = (await getRecord(tbl, row.id)) as (Parameters<typeof mergeRecords>[0] & { deletedAt?: number; photoId?: string | null }) | undefined;
      // Edited here too and not sent yet: merge field by field instead of one whole copy winning.
      if (mine && local.has(`${tbl}|${row.id}`) && !mine.deletedAt && !row.deleted && mine.updatedAt !== row.updated_at) {
        const theirs = { ...(row.data as object), id: row.id, updatedAt: row.updated_at } as Parameters<typeof mergeRecords>[0];
        const merged = mergeRecords(mine, theirs);
        const same = (x: object) => JSON.stringify({ ...x, updatedAt: 0, ft: 0 });
        if (same(merged) === same(mine)) {
          if (!newest || row.synced_at > newest) newest = row.synced_at;
          continue; // nothing new from the other side
        }
        merged.updatedAt = Math.max(Date.now(), mine.updatedAt, row.updated_at) + 1; // newest, so the merge is what gets kept
        delete merged.deletedAt;
        await putRaw(tbl, merged);
        changed = true;
        for (const pid of photoIdsOf(merged as { photoId?: string | null; photos?: string[] })) if (!(await hasPhoto(pid))) needPhotos.add(pid);
      } else if (!mine || mine.updatedAt < row.updated_at) {
        const rec = { ...(row.data as object), id: row.id, updatedAt: row.updated_at } as { id: string; updatedAt: number; deletedAt?: number; photoId?: string | null };
        if (row.deleted) rec.deletedAt = rec.deletedAt ?? row.updated_at;
        else delete rec.deletedAt;
        await putRaw(tbl, rec);
        changed = true;
        // deleted elsewhere: the photo stays a week (purgeDeletedPhotos), in case it's undone or edited back to life
        if (!row.deleted) for (const pid of photoIdsOf(rec as { photoId?: string | null; photos?: string[] })) if (!(await hasPhoto(pid))) needPhotos.add(pid);
      }
      if (!newest || row.synced_at > newest) newest = row.synced_at;
    }
    if (data.length < PAGE) break;
  }
  // Photos that failed to download before are tried again every sync, a few at a time.
  const missing = new Set([...((await kvGet<string[]>('sync:missing')) ?? []), ...needPhotos]);
  const ids = [...missing];
  for (let i = 0; i < ids.length; i += 4)
    await Promise.all(
      ids.slice(i, i + 4).map(async (id) => {
        if (await hasPhoto(id)) return missing.delete(id);
        const { data, error } = await sb!.storage.from('photos').download(photoPath(id));
        if (!error && data) {
          await putPhotoBlob(id, data);
          missing.delete(id);
          changed = true;
        }
      }),
    );
  await kvSet('sync:missing', [...missing]);
  if (newest) await kvSet('sync:pulledAt', newest);
  if (changed) await load();
}

/**
 * Sends what was edited on this device: the "dirty" list kept by the store, not a time comparison, so a phone and a
 * laptop with clocks that disagree can't make edits get skipped. The very first sync after signing in sends everything.
 */
async function push() {
  const first = !(await kvGet<boolean>('sync:inited'));
  const uploaded = new Set((await kvGet<string[]>('sync:uploaded')) ?? []);
  const keys = first ? null : new Set(await takeDirty());
  const rows: { tbl: Table; id: string; data: object; updated_at: number; deleted: boolean }[] = [];
  const sent: string[] = [];
  for (const tbl of TABLES) {
    for (const rec of await allRecords(tbl)) {
      const key = `${tbl}|${rec.id}`;
      if (keys && !keys.has(key)) continue;
      for (const photoId of rec.deletedAt ? [] : photoIdsOf(rec as { photoId?: string | null; photos?: string[] })) {
        if (uploaded.has(photoId)) continue;
        const blob = await getPhotoBlob(photoId);
        if (blob) {
          const { error } = await sb!.storage.from('photos').upload(photoPath(photoId), blob, { upsert: true, contentType: blob.type || 'image/jpeg' });
          if (error) throw new Error(error.message);
          uploaded.add(photoId);
        }
      }
      rows.push({ tbl, id: rec.id, data: rec, updated_at: rec.updatedAt, deleted: !!rec.deletedAt });
      sent.push(key);
    }
  }
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await sb!.rpc('push_records', { rows: rows.slice(i, i + 200) });
    if (error) throw new Error(error.message);
  }
  await kvSet('sync:uploaded', [...uploaded]);
  // only clear what was sent unchanged; anything edited again meanwhile stays on the list
  const now = new Map<string, number>((await Promise.all(TABLES.map(async (t) => (await allRecords(t)).map((r) => [`${t}|${r.id}`, r.updatedAt] as const)))).flat());
  await clearDirty(sent.filter((k, n) => now.get(k) === rows[n].updated_at));
  if (first) await kvSet('sync:inited', true);
  // photos of things deleted over a week ago go from the cloud too
  const gone = await purgeDeletedPhotos();
  if (gone.length) await sb!.storage.from('photos').remove(gone.map(photoPath));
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
