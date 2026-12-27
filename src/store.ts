import { openDB } from 'idb';
import { useSyncExternalStore } from 'react';
import { makeZip, readZip } from './zip';
import type { Bundle, Container, GoodsType, Item, Settings, State } from './types';

export type Table = 'items' | 'containers' | 'types' | 'bundles';
type Rec = { items: Item; containers: Container; types: GoodsType; bundles: Bundle };
export const TABLES: Table[] = ['items', 'containers', 'types', 'bundles'];

/** Called after every local edit, so cloud sync can push it soon. */
let onLocalChange: () => void = () => {};
export function setOnLocalChange(fn: () => void) {
  onLocalChange = fn;
}

/**
 * Records edited here and not yet sent to the cloud ("table|id"). Sync sends exactly these, so it never depends on
 * comparing this device's clock with another device's.
 */
let dirty: Set<string> | null = null;
async function dirtySet() {
  if (!dirty) dirty = new Set((await kvGet<string[]>('sync:dirty')) ?? []);
  return dirty;
}
async function markDirty(table: Table, ids: string[]) {
  const d = await dirtySet();
  for (const id of ids) d.add(`${table}|${id}`);
  await kvSet('sync:dirty', [...d]);
}
export async function takeDirty(): Promise<string[]> {
  return [...(await dirtySet())];
}
export async function clearDirty(keys: string[]) {
  const d = await dirtySet();
  for (const k of keys) d.delete(k);
  await kvSet('sync:dirty', [...d]);
}

const dbp = openDB('merch-inventory', 2, {
  upgrade(db, old) {
    if (old < 1) {
      for (const t of [...TABLES, 'photos']) db.createObjectStore(t, { keyPath: 'id' });
      db.createObjectStore('kv');
    }
    if (old < 2) db.createObjectStore('thumbs', { keyPath: 'id' }); // small copies for the grids, made on this device
  },
  // a newer version of the app opened in another tab: step aside so its upgrade isn't stuck
  blocking() {
    location.reload();
  },
});

const DEFAULT_SETTINGS: Settings = {
  totalCurrency: 'SGD',
  helpSeen: {},
  look: { pattern: 'dots', stickers: [], size: 56, strength: 0.45, mascotId: null },
  gridSize: 150,
};

const PRESET_TYPES: [string, string][] = [
  ['Figure', 'PVC figure'],
  ['Figure', 'Plush (fluffy)'],
  ['Figure', 'Plastic figure'],
  ['Figure', 'Blind box figure'],
  ['Small goods', 'Badge (吧唧)'],
  ['Small goods', 'Acrylic stand (立牌)'],
  ['Small goods', 'Keychain'],
  ['Small goods', 'Card'],
  ['Small goods', 'Shikishi (色纸)'],
  ['Small goods', 'Sticker'],
  ['Small goods', 'Clear file'],
  ['Other', 'Gachapon'],
  ['Other', 'Other'],
];

let state: State = { ready: false, items: [], containers: [], types: [], bundles: [], settings: DEFAULT_SETTINGS };
const listeners = new Set<() => void>();
function set(next: Partial<State>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

export function useStore(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
export const getState = () => state;
export const uid = () => crypto.randomUUID();

export async function load() {
  const db = await dbp;
  const next: Partial<State> = {};
  for (const t of TABLES) {
    const all = (await db.getAll(t)) as { deletedAt?: number }[];
    (next as Record<string, unknown>)[t] = all.filter((r) => !r.deletedAt);
  }
  const everTypes = await db.count('types');
  if (!everTypes) {
    const types: GoodsType[] = PRESET_TYPES.map(([group, name]) => ({
      id: 'preset-' + name.toLowerCase().replace(/[^a-z]+/g, '-').replace(/-$/, ''),
      name,
      group,
      custom: false,
      updatedAt: Date.now(),
    }));
    const tx = db.transaction('types', 'readwrite');
    await Promise.all(types.map((t) => tx.store.put(t)));
    await tx.done;
    next.types = types;
  }
  const settings = (await db.get('kv', 'settings')) as Settings | undefined;
  next.settings = { ...DEFAULT_SETTINGS, ...settings, look: { ...DEFAULT_SETTINGS.look, ...settings?.look } };
  set({ ...next, ready: true });
}

const SKIP_FT = new Set(['id', 'updatedAt', 'deletedAt', 'ft', 'createdAt']);
type Loose = Record<string, unknown> & { id: string; updatedAt: number; ft?: Record<string, number> };
/**
 * Two copies of the same record, edited on different devices: each field keeps whichever side changed it last.
 * Fields neither side has a time for come from the newer copy.
 */
export function mergeRecords(a: Loose, b: Loose): Loose {
  const newer = a.updatedAt >= b.updatedAt ? a : b;
  const out: Loose = { ...newer };
  const ft: Record<string, number> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (SKIP_FT.has(k)) continue;
    const ta = a.ft?.[k] ?? 0;
    const tb = b.ft?.[k] ?? 0;
    if (ta > tb) out[k] = a[k];
    else if (tb > ta) out[k] = b[k];
    if (ta || tb) ft[k] = Math.max(ta, tb);
  }
  out.ft = ft;
  return out;
}

export async function put<T extends Table>(table: T, rec: Rec[T]): Promise<Rec[T]> {
  return (await putMany(table, [rec]))[0];
}

/** Saves many records in one go: one database write and one screen update, so moving 100 items stays quick. */
export async function putMany<T extends Table>(table: T, recs: Rec[T][]): Promise<Rec[T][]> {
  if (!recs.length) return [];
  const now = Date.now();
  const before = new Map((state[table] as Rec[T][]).map((r) => [r.id, r as unknown as Record<string, unknown>]));
  const saved = recs.map((r) => {
    const x = { ...r, updatedAt: now } as Rec[T] & { deletedAt?: number; ft?: Record<string, number> };
    delete x.deletedAt;
    // remember when each field last changed, so edits made on two devices can be merged field by field
    const prev = before.get(r.id);
    if (prev) {
      const ft = { ...((prev.ft as Record<string, number>) ?? {}) };
      for (const [k, v] of Object.entries(x)) if (!SKIP_FT.has(k) && JSON.stringify(v) !== JSON.stringify(prev[k])) ft[k] = now;
      x.ft = ft;
    }
    return x as Rec[T];
  });
  const tx = (await dbp).transaction(table, 'readwrite');
  await Promise.all([...saved.map((r) => tx.store.put(r)), tx.done]);
  const byId = new Map(saved.map((r) => [r.id, r]));
  const list = state[table] as Rec[T][];
  const kept = list.map((r) => byId.get(r.id) ?? r);
  const added = saved.filter((r) => !list.some((x) => x.id === r.id));
  set({ [table]: [...kept, ...added] } as Partial<State>);
  await markDirty(table, saved.map((r) => r.id));
  onLocalChange();
  return saved;
}

/**
 * Soft delete: keeps a tombstone so a later cloud sync can pass the deletion on.
 * Photos stay for a week (see purgeDeletedPhotos), so Undo can bring an item back whole.
 */
export async function remove<T extends Table>(table: T, id: string) {
  await removeMany(table, [id]);
}
export async function removeMany<T extends Table>(table: T, ids: string[]) {
  const list = state[table] as Rec[T][];
  const gone = list.filter((r) => ids.includes(r.id));
  if (!gone.length) return;
  const now = Date.now();
  const tx = (await dbp).transaction(table, 'readwrite');
  await Promise.all([...gone.map((r) => tx.store.put({ ...r, updatedAt: now, deletedAt: now })), tx.done]);
  const goneIds = new Set(gone.map((r) => r.id));
  set({ [table]: list.filter((r) => !goneIds.has(r.id)) } as Partial<State>);
  await markDirty(table, [...goneIds]);
  onLocalChange();
}

const WEEK = 7 * 86_400_000;
/** Photos of things deleted over a week ago are removed for good. Returns their ids, so the cloud copies can go too. */
export async function purgeDeletedPhotos(): Promise<string[]> {
  const purged = new Set((await kvGet<string[]>('photos:purged')) ?? []);
  const live = new Set<string>();
  const old: string[] = [];
  for (const t of TABLES)
    for (const r of (await allRecords(t)) as { deletedAt?: number; photoId?: string | null; photos?: string[] }[]) {
      for (const pid of photoIdsOf(r)) {
        if (!r.deletedAt) live.add(pid);
        else if (Date.now() - r.deletedAt > WEEK && !purged.has(pid)) old.push(pid);
      }
    }
  const out = old.filter((id) => !live.has(id));
  for (const id of out) {
    await deletePhoto(id);
    purged.add(id);
  }
  if (out.length) await kvSet('photos:purged', [...purged]);
  return out;
}

/** Ask the browser not to clear this app's data when the phone runs low on space or the app isn't opened for a while. */
export function keepData() {
  navigator.storage?.persist?.().catch(() => {});
}

// ---------- raw access for cloud sync (no updatedAt bump) ----------
export async function allRecords(table: Table): Promise<(Rec[Table] & { deletedAt?: number })[]> {
  return (await dbp).getAll(table);
}
export async function getRecord(table: Table, id: string): Promise<{ updatedAt: number; photoId?: string | null } | undefined> {
  return (await dbp).get(table, id);
}
export async function putRaw(table: Table, rec: { id: string; updatedAt: number }) {
  await (await dbp).put(table, rec);
}
export async function hasPhoto(id: string) {
  return !!(await (await dbp).getKey('photos', id));
}
export async function getPhotoBlob(id: string): Promise<Blob | null> {
  return ((await (await dbp).get('photos', id)) as { blob: Blob } | undefined)?.blob ?? null;
}
export async function putPhotoBlob(id: string, blob: Blob) {
  await (await dbp).put('photos', { id, blob });
  await dropThumb(id);
  urls.delete(id);
}

export async function saveSettings(patch: Partial<Settings>) {
  const settings = { ...state.settings, ...patch };
  await (await dbp).put('kv', settings, 'settings');
  set({ settings });
}

export function newItem(patch: Partial<Item> = {}): Item {
  const now = Date.now();
  return {
    id: uid(), name: '', series: '', character: '', pokemon: '', typeId: null, photoId: null, containerId: null,
    notes: '', price: null, bundleId: null, bundleWeight: 1, date: null, source: '', place: '', country: '',
    createdAt: now, updatedAt: now, ...patch,
  };
}

/** Deleting a container never deletes what's inside: contents move up one level. */
export async function deleteContainer(id: string) {
  const c = state.containers.find((x) => x.id === id);
  if (!c) return;
  await putMany('containers', state.containers.filter((x) => x.parentId === id).map((child) => ({ ...child, parentId: c.parentId })));
  await putMany('items', state.items.filter((x) => x.containerId === id).map((it) => ({ ...it, containerId: c.parentId })));
  await remove('containers', id);
}

export async function deleteBundle(id: string) {
  for (const it of state.items.filter((x) => x.bundleId === id)) await put('items', { ...it, bundleId: null });
  await remove('bundles', id);
}

// ---------- key/value (rates cache) ----------
export async function kvGet<T>(key: string): Promise<T | undefined> {
  return (await dbp).get('kv', key) as Promise<T | undefined>;
}
export async function kvSet(key: string, value: unknown) {
  await (await dbp).put('kv', value, key);
}

// ---------- photos (kept inside the app's own database, never in the phone album) ----------
const urls = new Map<string, Promise<string | null>>();

async function shrink(blob: Blob, max = 1280): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * k);
    canvas.height = Math.round(bmp.height * k);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.82));
    return out ?? blob;
  } catch {
    return blob;
  }
}

export async function savePhoto(blob: Blob, id: string = uid()): Promise<string> {
  await (await dbp).put('photos', { id, blob: await shrink(blob) });
  return id;
}
/** Saves a picture exactly as given (used for cut-outs, which need their transparent background kept). */
export async function savePhotoRaw(blob: Blob): Promise<string> {
  const id = uid();
  await (await dbp).put('photos', { id, blob });
  return id;
}
export async function deletePhoto(id: string) {
  await (await dbp).delete('photos', id);
  await dropThumb(id);
  const u = await urls.get(id);
  if (u) URL.revokeObjectURL(u);
  urls.delete(id);
}

/** Every photo a record uses: the cover plus any extra photos. */
export function photoIdsOf(r: { photoId?: string | null; photos?: string[] }): string[] {
  return [r.photoId, ...(r.photos ?? [])].filter((x): x is string => !!x);
}

/** A copy of the photo turned 90° clockwise (see-through cut-outs stay see-through). Returns the new photo's id. */
export async function turnPhoto(id: string): Promise<string | null> {
  const full = (await (await dbp).get('photos', id)) as { blob: Blob } | undefined;
  if (!full) return null;
  const bmp = await createImageBitmap(full.blob);
  const c = Object.assign(document.createElement('canvas'), { width: bmp.height, height: bmp.width });
  const g = c.getContext('2d')!;
  g.translate(c.width / 2, c.height / 2);
  g.rotate(Math.PI / 2);
  g.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
  bmp.close();
  const type = full.blob.type === 'image/png' ? 'image/png' : 'image/jpeg';
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, type, 0.9));
  if (!blob) return null;
  const nid = uid();
  await (await dbp).put('photos', { id: nid, blob });
  return nid;
}

// ---------- thumbnails: grids show a ~400px copy, so 600 cards don't decode 600 full photos ----------
const thumbUrls = new Map<string, Promise<string | null>>();
async function dropThumb(id: string) {
  await (await dbp).delete('thumbs', id);
  const u = await thumbUrls.get(id);
  if (u) URL.revokeObjectURL(u);
  thumbUrls.delete(id);
}
async function makeThumb(blob: Blob, max = 400): Promise<Blob | null> {
  try {
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    // cut-outs are PNGs with a see-through background: keep that
    const type = blob.type === 'image/png' ? 'image/png' : 'image/jpeg';
    return await new Promise<Blob | null>((res) => c.toBlob(res, type, 0.8));
  } catch {
    return null;
  }
}
export function thumbUrl(id: string): Promise<string | null> {
  let p = thumbUrls.get(id);
  if (!p) {
    p = (async () => {
      const db = await dbp;
      const have = (await db.get('thumbs', id)) as { blob: Blob } | undefined;
      if (have) return URL.createObjectURL(have.blob);
      const full = (await db.get('photos', id)) as { blob: Blob } | undefined;
      if (!full) return null;
      const small = await makeThumb(full.blob);
      if (!small) return photoUrl(id);
      await db.put('thumbs', { id, blob: small });
      return URL.createObjectURL(small);
    })();
    thumbUrls.set(id, p);
    p.then((u) => u || thumbUrls.delete(id)); // not downloaded yet: try again next time
  }
  return p;
}
export function photoUrl(id: string): Promise<string | null> {
  let p = urls.get(id);
  if (!p) {
    p = dbp.then((db) => db.get('photos', id)).then((r) => (r ? URL.createObjectURL(r.blob as Blob) : null));
    urls.set(id, p);
  }
  return p;
}

// ---------- backup ----------

const extOf = (b: Blob) => (b.type === 'image/png' ? 'png' : b.type === 'image/webp' ? 'webp' : 'jpg');

/** A zip: data.json with every record, plus each photo as its own file (opens with any unzip tool too). */
export async function exportBackup(): Promise<Blob> {
  const db = await dbp;
  const data: Record<string, unknown> = { app: 'merch-inventory', version: 2, exportedAt: new Date().toISOString(), settings: state.settings };
  for (const t of TABLES) data[t] = await db.getAll(t);
  const files: { name: string; data: Blob }[] = [{ name: 'data.json', data: new Blob([JSON.stringify(data)], { type: 'application/json' }) }];
  for (const key of (await db.getAllKeys('photos')) as string[]) {
    const p = (await db.get('photos', key)) as { blob: Blob } | undefined;
    if (p) files.push({ name: `photos/${key}.${extOf(p.blob)}`, data: p.blob });
  }
  return makeZip(files);
}

/**
 * Brings a backup back. Anything missing here, deleted here, or newer in the backup is restored and synced again;
 * nothing here gets deleted by it. Reads the zip backup and the older single-file backup.
 */
export async function importBackup(file: File): Promise<number> {
  const db = await dbp;
  let data: Record<string, unknown>;
  const photos = new Map<string, Blob>();
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (head[0] === 0x50 && head[1] === 0x4b) {
    const z = await readZip(file);
    const json = z.get('data.json');
    if (!json) throw new Error('This is not a Merch Inventory backup file.');
    data = JSON.parse(await json.text());
    for (const [name, blob] of z) {
      const m = /^photos\/(.+)\.(png|jpg|webp)$/.exec(name);
      if (m) photos.set(m[1], new Blob([blob], { type: m[2] === 'png' ? 'image/png' : m[2] === 'webp' ? 'image/webp' : 'image/jpeg' }));
    }
  } else {
    data = JSON.parse(await file.text());
    for (const p of (data.photos ?? []) as { id: string; data: string }[]) photos.set(p.id, await (await fetch(p.data)).blob());
  }
  if (data.app !== 'merch-inventory') throw new Error('This is not a Merch Inventory backup file.');
  for (const [id, blob] of photos) if (!(await db.getKey('photos', id))) await db.put('photos', { id, blob });
  let n = 0;
  for (const t of TABLES) {
    const back: Rec[Table][] = [];
    for (const rec of (data[t] ?? []) as (Rec[Table] & { deletedAt?: number })[]) {
      if (rec.deletedAt) continue;
      const mine = (await db.get(t, rec.id)) as { updatedAt: number; deletedAt?: number } | undefined;
      if (!mine || mine.deletedAt || mine.updatedAt < rec.updatedAt) back.push(rec);
    }
    await putMany(t, back as Rec[typeof t][]);
    n += back.length;
  }
  await load();
  return n;
}
