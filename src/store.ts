import { openDB } from 'idb';
import { useSyncExternalStore } from 'react';
import type { Bundle, Container, GoodsType, Item, Settings, State } from './types';

export type Table = 'items' | 'containers' | 'types' | 'bundles';
type Rec = { items: Item; containers: Container; types: GoodsType; bundles: Bundle };
export const TABLES: Table[] = ['items', 'containers', 'types', 'bundles'];

/** Called after every local edit, so cloud sync can push it soon. */
let onLocalChange: () => void = () => {};
export function setOnLocalChange(fn: () => void) {
  onLocalChange = fn;
}

const dbp = openDB('merch-inventory', 1, {
  upgrade(db) {
    for (const t of [...TABLES, 'photos']) db.createObjectStore(t, { keyPath: 'id' });
    db.createObjectStore('kv');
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

export async function put<T extends Table>(table: T, rec: Rec[T]): Promise<Rec[T]> {
  const saved = { ...rec, updatedAt: Date.now() };
  await (await dbp).put(table, saved);
  const list = state[table] as Rec[T][];
  const exists = list.some((r) => r.id === saved.id);
  set({ [table]: exists ? list.map((r) => (r.id === saved.id ? saved : r)) : [...list, saved] } as Partial<State>);
  onLocalChange();
  return saved;
}

/** Soft delete: keeps a tombstone so a later cloud sync can pass the deletion on. */
export async function remove<T extends Table>(table: T, id: string) {
  const list = state[table] as Rec[T][];
  const rec = list.find((r) => r.id === id);
  if (!rec) return;
  const db = await dbp;
  await db.put(table, { ...rec, updatedAt: Date.now(), deletedAt: Date.now() });
  const photoId = (rec as { photoId?: string | null }).photoId;
  if (photoId) await deletePhoto(photoId);
  set({ [table]: list.filter((r) => r.id !== id) } as Partial<State>);
  onLocalChange();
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
  for (const child of state.containers.filter((x) => x.parentId === id)) await put('containers', { ...child, parentId: c.parentId });
  for (const it of state.items.filter((x) => x.containerId === id)) await put('items', { ...it, containerId: c.parentId });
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

export async function savePhoto(blob: Blob): Promise<string> {
  const id = uid();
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
  const u = await urls.get(id);
  if (u) URL.revokeObjectURL(u);
  urls.delete(id);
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
const toDataUrl = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });

export async function exportBackup(): Promise<Blob> {
  const db = await dbp;
  const out: Record<string, unknown> = { app: 'merch-inventory', version: 1, exportedAt: new Date().toISOString(), settings: state.settings };
  for (const t of TABLES) out[t] = await db.getAll(t);
  const photos = (await db.getAll('photos')) as { id: string; blob: Blob }[];
  out.photos = await Promise.all(photos.map(async (p) => ({ id: p.id, data: await toDataUrl(p.blob) })));
  return new Blob([JSON.stringify(out)], { type: 'application/json' });
}

/** Merges a backup in: for each record the newer copy (by updatedAt) wins. */
export async function importBackup(file: File): Promise<number> {
  const data = JSON.parse(await file.text());
  if (data.app !== 'merch-inventory') throw new Error('This is not a Merch Inventory backup file.');
  const db = await dbp;
  let n = 0;
  for (const t of TABLES) {
    for (const rec of (data[t] ?? []) as { id: string; updatedAt: number }[]) {
      const mine = (await db.get(t, rec.id)) as { updatedAt: number } | undefined;
      if (!mine || mine.updatedAt < rec.updatedAt) {
        await db.put(t, rec);
        n++;
      }
    }
  }
  for (const p of (data.photos ?? []) as { id: string; data: string }[]) {
    if (!(await db.get('photos', p.id))) await db.put('photos', { id: p.id, blob: await (await fetch(p.data)).blob() });
  }
  await load();
  return n;
}
