import { useState } from 'react';
import { Camera } from './Camera';
import { fmt, itemCost } from './money';
import { put, remove, uid, useStore } from './store';
import { SOURCES, type Item } from './types';
import { ContainerSelect, CurrencySelect, DateField, Field, Photo, Sheet } from './ui';

const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort();

export function ItemForm({ item, onClose, onEditBundle }: { item: Item; onClose: () => void; onEditBundle: (id: string) => void }) {
  const s = useStore();
  const [d, setD] = useState<Item>(item);
  const [newType, setNewType] = useState<{ name: string; group: string } | null>(null);
  const [retake, setRetake] = useState(false);
  const up = (patch: Partial<Item>) => setD((x) => ({ ...x, ...patch }));
  const exists = s.items.some((i) => i.id === item.id);
  const groups = uniq(s.types.map((t) => t.group));
  const cost = itemCost(d, { items: s.items.map((i) => (i.id === d.id ? d : i)), bundles: s.bundles });

  async function save() {
    let typeId = d.typeId;
    if (newType?.name.trim()) {
      const t = await put('types', { id: uid(), name: newType.name.trim(), group: newType.group.trim() || 'Other', custom: true, updatedAt: 0 });
      typeId = t.id;
    }
    await put('items', { ...d, typeId, name: d.name.trim() });
    onClose();
  }

  if (retake)
    return (
      <Camera
        containerId={d.containerId}
        onDone={async (ids) => {
          // The camera made a fresh unsorted item for the shot; take its photo and drop the extra item.
          const shot = s.items.find((i) => i.id === ids[ids.length - 1]);
          if (shot?.photoId) {
            up({ photoId: shot.photoId });
            for (const id of ids) {
              const it = s.items.find((i) => i.id === id);
              if (it) await remove('items', id === shot.id ? (await put('items', { ...it, photoId: null })).id : id);
            }
          }
          setRetake(false);
        }}
      />
    );

  return (
    <Sheet
      title={exists ? 'Item' : 'New item'}
      onClose={onClose}
      footer={
        <>
          {exists && (
            <button
              className="btn danger"
              onClick={async () => {
                if (confirm('Delete this item and its photo?')) {
                  await remove('items', d.id);
                  onClose();
                }
              }}
            >
              Delete
            </button>
          )}
          <button className="btn primary grow" onClick={save}>
            Save
          </button>
        </>
      }
    >
      <div className="form-photo">
        <Photo id={d.photoId} />
        <button className="btn small" onClick={() => setRetake(true)}>
          {d.photoId ? 'Retake photo' : 'Take photo'}
        </button>
      </div>

      <Field label="Name">
        <input value={d.name} onChange={(e) => up({ name: e.target.value })} placeholder="e.g. Birthday badge 2024" />
      </Field>
      <div className="grid2">
        <Field label="Series">
          <input value={d.series} list="dl-series" onChange={(e) => up({ series: e.target.value })} />
        </Field>
        <Field label="Character">
          <input value={d.character} list="dl-char" onChange={(e) => up({ character: e.target.value })} />
        </Field>
      </div>
      <Field label="Pokémon (optional)" hint="Items with a Pokémon also show in Rotom Phone Dex, sorted by Pokémon.">
        <input value={d.pokemon} list="dl-poke" onChange={(e) => up({ pokemon: e.target.value })} />
      </Field>

      <Field label="Type of goods">
        <select
          value={newType ? '__new' : (d.typeId ?? '')}
          onChange={(e) => {
            if (e.target.value === '__new') setNewType({ name: '', group: groups[0] ?? 'Other' });
            else {
              setNewType(null);
              up({ typeId: e.target.value || null });
            }
          }}
        >
          <option value="">Not set</option>
          {groups.map((g) => (
            <optgroup key={g} label={g}>
              {s.types.filter((t) => t.group === g).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </optgroup>
          ))}
          <option value="__new">+ New type…</option>
        </select>
      </Field>
      {newType && (
        <div className="grid2">
          <Field label="New type name">
            <input autoFocus value={newType.name} onChange={(e) => setNewType({ ...newType, name: e.target.value })} />
          </Field>
          <Field label="Group">
            <input value={newType.group} list="dl-groups" onChange={(e) => setNewType({ ...newType, group: e.target.value })} />
          </Field>
        </div>
      )}

      <Field label="Where it is now">
        <ContainerSelect value={d.containerId} onChange={(v) => up({ containerId: v })} />
      </Field>

      <h3>Price</h3>
      {d.bundleId && cost ? (
        <div className="note">
          <strong>
            ~{fmt(cost.amount, cost.currency)}
          </strong>{' '}
          suggested average (bundle of {cost.bundleSize}). Not a fixed price.
          <div className="row top-gap">
            <Field label="Weight" hint="2 counts twice as much as 1.">
              <input type="number" min="0.1" step="0.1" value={d.bundleWeight} onChange={(e) => up({ bundleWeight: Math.max(0.1, Number(e.target.value) || 1) })} />
            </Field>
            <button className="btn small" onClick={async () => { await put('items', d); onEditBundle(d.bundleId!); }}>
              Edit bundle
            </button>
            <button className="btn small" onClick={() => up({ bundleId: null })}>
              Leave bundle
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="row">
            <input
              className="grow"
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              placeholder="Amount paid"
              aria-label="Amount paid"
              value={d.price?.amount ?? ''}
              onChange={(e) =>
                up({
                  price: e.target.value === '' ? null : { amount: Number(e.target.value), currency: d.price?.currency ?? lastCurrency(s.items), estimated: d.price?.estimated ?? false },
                })
              }
            />
            <CurrencySelect value={d.price?.currency ?? lastCurrency(s.items)} onChange={(c) => up({ price: { amount: d.price?.amount ?? 0, estimated: d.price?.estimated ?? false, currency: c } })} />
          </div>
          <label className="check">
            <input type="checkbox" checked={d.price?.estimated ?? false} disabled={!d.price} onChange={(e) => d.price && up({ price: { ...d.price, estimated: e.target.checked } })} />
            This is an estimate (I don't remember the exact price)
          </label>
          {s.bundles.length > 0 && (
            <Field label="Bought together with other things?">
              <select value="" onChange={(e) => e.target.value && up({ bundleId: e.target.value, price: null })}>
                <option value="">No, on its own</option>
                {s.bundles.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name || 'Bundle'} · {fmt(b.total, b.currency)}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <span className="hint">To make a new bundle: Items → Select → pick the items → Bundle.</span>
        </>
      )}
      {!d.bundleId && <DateField value={d.date} onChange={(v) => up({ date: v })} />}

      <h3>Where I got it</h3>
      <Field label="Source">
        <input value={d.source} list="dl-source" onChange={(e) => up({ source: e.target.value })} placeholder="Platform, friend, blind box, Kuji…" />
      </Field>
      <div className="grid2">
        <Field label="Shop / platform / place">
          <input value={d.place} list="dl-place" onChange={(e) => up({ place: e.target.value })} placeholder="e.g. Mercari" />
        </Field>
        <Field label="Country">
          <input value={d.country} list="dl-country" onChange={(e) => up({ country: e.target.value })} placeholder="e.g. Japan" />
        </Field>
      </div>
      <Field label="Notes">
        <textarea rows={3} value={d.notes} onChange={(e) => up({ notes: e.target.value })} />
      </Field>

      <datalist id="dl-series">{uniq(s.items.map((i) => i.series)).map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="dl-char">{uniq(s.items.map((i) => i.character)).map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="dl-poke">{uniq(s.items.map((i) => i.pokemon)).map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="dl-source">{uniq([...SOURCES, ...s.items.map((i) => i.source)]).map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="dl-place">{uniq(s.items.map((i) => i.place)).map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="dl-country">{uniq(s.items.map((i) => i.country)).map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="dl-groups">{groups.map((x) => <option key={x} value={x} />)}</datalist>
    </Sheet>
  );
}

/** Default to the currency I used most recently. */
function lastCurrency(items: Item[]): string {
  const priced = items.filter((i) => i.price).sort((a, b) => b.updatedAt - a.updatedAt);
  return priced[0]?.price?.currency ?? 'JPY';
}
