import { useState } from 'react';
import { fmt } from './money';
import { deleteBundle, put, uid, useStore } from './store';
import type { Bundle } from './types';
import { CurrencySelect, DateField, Field, Photo, Sheet } from './ui';

/** Create a bundle from picked items (bundleId = null, itemIds given) or edit an existing one. */
export function BundleSheet({ bundleId, itemIds, onClose }: { bundleId: string | null; itemIds?: string[]; onClose: () => void }) {
  const s = useStore();
  const existing = s.bundles.find((b) => b.id === bundleId);
  const [b, setB] = useState<Bundle>(existing ?? { id: uid(), name: '', total: 0, currency: 'JPY', estimated: false, date: null, updatedAt: 0 });
  const members = s.items.filter((i) => (existing ? i.bundleId === b.id : itemIds?.includes(i.id)));
  const [weights, setWeights] = useState<Record<string, number>>(Object.fromEntries(members.map((i) => [i.id, i.bundleWeight || 1])));
  const sum = members.reduce((a, i) => a + (weights[i.id] || 1), 0) || 1;

  async function save() {
    await put('bundles', b);
    for (const i of members) await put('items', { ...i, bundleId: b.id, bundleWeight: weights[i.id] || 1, price: null });
    onClose();
  }

  return (
    <Sheet
      title={existing ? 'Bundle' : 'New bundle'}
      onClose={onClose}
      footer={
        <>
          {existing && (
            <button className="btn danger" onClick={async () => { if (confirm('Remove this bundle? The items stay, without a price.')) { await deleteBundle(b.id); onClose(); } }}>
              Remove
            </button>
          )}
          <button className="btn primary grow" onClick={save} disabled={!members.length}>
            Save
          </button>
        </>
      }
    >
      <Field label="Bundle name">
        <input value={b.name} onChange={(e) => setB({ ...b, name: e.target.value })} placeholder="e.g. Mercari lot, March" />
      </Field>
      <span className="field-label">Total paid for everything</span>
      <div className="row">
        <input className="grow" type="number" inputMode="decimal" min="0" step="any" aria-label="Total paid" value={b.total || ''} onChange={(e) => setB({ ...b, total: Number(e.target.value) || 0 })} />
        <CurrencySelect value={b.currency} onChange={(c) => setB({ ...b, currency: c })} />
      </div>
      <label className="check">
        <input type="checkbox" checked={b.estimated} onChange={(e) => setB({ ...b, estimated: e.target.checked })} />
        The total is an estimate
      </label>
      <DateField value={b.date} onChange={(v) => setB({ ...b, date: v })} />

      <h3>Items ({members.length})</h3>
      <span className="hint">Each item shows a suggested average. Raise an item's weight if it was worth more (e.g. the figure vs. the badges).</span>
      <ul className="list">
        {members.map((i) => (
          <li key={i.id} className="list-row">
            <Photo id={i.photoId} className="thumb" />
            <div className="grow">
              <div>{i.name || 'Unsorted item'}</div>
              <div className="muted">~{fmt((b.total * (weights[i.id] || 1)) / sum, b.currency)}</div>
            </div>
            <input className="weight" type="number" min="0.1" step="0.1" aria-label="Weight" value={weights[i.id] ?? 1} onChange={(e) => setWeights({ ...weights, [i.id]: Number(e.target.value) })} />
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
