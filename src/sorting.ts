/**
 * Mass sorting, file-based for now: the app exports unsorted photos as a batch file,
 * tools/sort_with_soclaas.py (or Claude in a chat) turns it into a results file,
 * and importing that file puts suggestions on the items for the review grid.
 * Photos showing several items are cut into one new item per thing found.
 */
import { getState, newItem, photoUrl, put, remove, savePhoto } from './store';
import type { Item, Suggestion } from './types';

export const isUnsorted = (i: Item) => !i.name && !i.series && !i.typeId;
export const needsSorting = (i: Item) => isUnsorted(i) && !!i.photoId && !i.suggestion && !i.sortResult;
export const hasSuggestion = (i: Item) => !!i.suggestion;

const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))].sort();

const toDataUrl = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });

export async function exportSortBatch(): Promise<{ blob: Blob; count: number }> {
  const s = getState();
  const todo = s.items.filter(needsSorting);
  const items = [];
  for (const i of todo) {
    const url = await photoUrl(i.photoId!);
    if (!url) continue;
    items.push({ id: i.id, photo: await toDataUrl(await (await fetch(url)).blob()) });
  }
  const sorted = s.items.filter((i) => !isUnsorted(i));
  const batch = {
    app: 'merch-inventory-sort-batch',
    version: 1,
    exportedAt: new Date().toISOString(),
    // Names I already use, so the model reuses them instead of inventing spellings.
    types: s.types.map((t) => ({ name: t.name, group: t.group })),
    series: uniq(sorted.map((i) => i.series)),
    characters: uniq(sorted.map((i) => i.character)),
    items,
  };
  return { blob: new Blob([JSON.stringify(batch)], { type: 'application/json' }), count: items.length };
}

interface ResultObject {
  box: [number, number, number, number];
  name: string;
  series: string;
  character: string;
  pokemon: string;
  type: string;
  newType: boolean;
  confidence: number;
  /** Degrees to turn the item clockwise so it stands upright (0, 90, 180, 270). */
  turn?: number;
}
interface ResultsFile {
  app: string;
  model?: string;
  results: { id: string; turn?: number; objects: ResultObject[]; error?: string }[];
}

async function crop(photoId: string, box: ResultObject['box'], turn = 0, pad = 0.03): Promise<Blob | null> {
  const url = await photoUrl(photoId);
  if (!url) return null;
  const bmp = await createImageBitmap(await (await fetch(url)).blob());
  // A little padding (pad), because the model's boxes tend to hug the item too tightly.
  const x0 = Math.max(0, box[0] - pad) * bmp.width;
  const y0 = Math.max(0, box[1] - pad) * bmp.height;
  const x1 = Math.min(1, box[2] + pad) * bmp.width;
  const y1 = Math.min(1, box[3] + pad) * bmp.height;
  const w = Math.round(x1 - x0);
  const h = Math.round(y1 - y0);
  if (w < 8 || h < 8) return null;
  // Upside-down or sideways shots get turned upright.
  const q = ((Math.round((turn || 0) / 90) % 4) + 4) % 4;
  const side = q % 2 === 1;
  const c = Object.assign(document.createElement('canvas'), { width: side ? h : w, height: side ? w : h });
  const g = c.getContext('2d')!;
  g.translate(c.width / 2, c.height / 2);
  g.rotate((q * Math.PI) / 2);
  g.drawImage(bmp, x0, y0, w, h, -w / 2, -h / 2, w, h);
  bmp.close();
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
}

function suggestion(o: ResultObject, model: string): Suggestion {
  const conf = typeof o.confidence === 'number' ? o.confidence : 0.5;
  // Knowing only the type isn't "sure": without a series or character the item still needs a look.
  const known = !!(o.series?.trim() || o.character?.trim());
  return {
    name: o.name ?? '', series: o.series ?? '', character: o.character ?? '', pokemon: o.pokemon ?? '',
    typeName: o.type ?? '', newType: !!o.newType, confidence: known ? conf : Math.min(conf, 0.4),
    model, at: Date.now(),
  };
}

export interface ImportSummary {
  photos: number;
  found: number;
  split: number;
  nothing: number;
  failed: number;
  missing: number;
}

/** Turns one photo's sorter output into a suggestion, or into one cut-out item per thing found. */
async function applyResult(item: Item, objects: ResultObject[] | undefined, model: string, sum: ImportSummary, whole = 0) {
  const objs = (objects ?? []).filter((o) => o && Array.isArray(o.box));
  // First the whole photo the right way up; the boxes and each item's own turn are for the turned photo.
  if (item.photoId && objs.length && whole % 360) {
    const blob = await crop(item.photoId, [0, 0, 1, 1], whole, 0);
    if (blob) item = { ...item, photoId: await savePhoto(blob, `${item.photoId}-t${whole % 360}`) };
  }
  if (!objs.length) {
    sum.nothing++;
    if (item.sortResult) await put('items', { ...item, sortResult: null });
    return;
  }
  sum.found += objs.length;
  if (objs.length === 1 || !item.photoId) {
    let photoId = item.photoId;
    if (photoId && objs[0].turn && objs[0].turn % 360) {
      const blob = await crop(photoId, [0, 0, 1, 1], objs[0].turn, 0);
      if (blob) photoId = await savePhoto(blob, `${photoId}-t${objs[0].turn % 360}`);
    }
    await put('items', { ...item, photoId, sortResult: null, suggestion: suggestion(objs[0], model) });
    return;
  }
  // Several items in one photo: one new item per thing found, each with its own cut-out photo.
  // Ids come from the group photo, so if the phone and the laptop both apply the same result they make the same
  // items instead of two copies of each.
  let made = 0;
  for (const [n, o] of objs.entries()) {
    const blob = await crop(item.photoId, o.box, o.turn);
    if (!blob) continue;
    const photoId = await savePhoto(blob, `${item.photoId}-c${n}`);
    await put('items', newItem({ id: `${item.id}-c${n}`, photoId, containerId: item.containerId, notes: item.notes, suggestion: suggestion(o, model) }));
    made++;
  }
  if (made) {
    sum.split++;
    await remove('items', item.id); // the group photo is replaced by the cut-outs
  }
}

/** Results the laptop sorter wrote into the cloud arrive as item.sortResult; apply them like an imported file. */
export async function applyCloudResults(): Promise<ImportSummary> {
  const sum: ImportSummary = { photos: 0, found: 0, split: 0, nothing: 0, failed: 0, missing: 0 };
  for (const item of getState().items.filter((i) => i.sortResult)) {
    const r = item.sortResult!;
    sum.photos++;
    if (r.error) {
      sum.failed++;
      await put('items', { ...item, sortResult: null });
      continue;
    }
    await applyResult(item, r.objects, r.model, sum, r.turn ?? 0);
  }
  return sum;
}

export async function importSortResults(file: File): Promise<ImportSummary> {
  const data = JSON.parse(await file.text()) as ResultsFile;
  if (data.app !== 'merch-inventory-sort-results') throw new Error('This is not a Merch Inventory sort results file.');
  const model = data.model ?? 'unknown model';
  const sum: ImportSummary = { photos: 0, found: 0, split: 0, nothing: 0, failed: 0, missing: 0 };
  for (const r of data.results ?? []) {
    const item = getState().items.find((i) => i.id === r.id);
    if (!item) {
      sum.missing++;
      continue;
    }
    sum.photos++;
    if (r.error) {
      sum.failed++;
      continue;
    }
    await applyResult(item, r.objects, model, sum, r.turn ?? 0);
  }
  return sum;
}

/** Applies confirmed suggestions. New types the model proposed are created once and reused. */
export async function confirmSuggestions(edited: { id: string; s: Suggestion }[]) {
  for (const { id, s } of edited) {
    const item = getState().items.find((i) => i.id === id);
    if (!item) continue;
    let typeId: string | null = null;
    const name = s.typeName.trim();
    if (name) {
      const existing = getState().types.find((t) => t.name.toLowerCase() === name.toLowerCase());
      typeId = existing
        ? existing.id
        : (await put('types', { id: crypto.randomUUID(), name, group: 'Other', custom: true, updatedAt: 0 })).id;
    }
    await put('items', {
      ...item,
      name: s.name.trim(),
      series: s.series.trim(),
      character: s.character.trim(),
      pokemon: s.pokemon.trim() || item.pokemon,
      typeId: typeId ?? item.typeId,
      suggestion: null,
    });
  }
}

export async function discardSuggestion(id: string) {
  const item = getState().items.find((i) => i.id === id);
  if (item) await put('items', { ...item, suggestion: null });
}
