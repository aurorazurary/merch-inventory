import { useState } from 'react';
import { fmt } from './money';
import { deleteBundle, put, putMany, uid, useStore } from './store';
import type { Bundle } from './types';
import { ask, CurrencySelect, DateField, Field, Photo, Sheet } from './ui';
import { t } from './i18n';

/** Create a bundle from picked items (bundleId = null, itemIds given) or edit an existing one. */
export function BundleSheet({ bundleId, itemIds, onClose }: { bundleId: string | null; itemIds?: string[]; onClose: () => void }) {
  const s = useStore();
  const existing = s.bundles.find((b) => b.id === bundleId);
  const members = s.items.filter((i) => (existing ? i.bundleId === bundleId : itemIds?.includes(i.id)));
  // Prices already typed in aren't thrown away: a new bundle starts from their sum (when they share a currency).
  const priced = members.filter((i) => i.price);
  const cur0 = priced[0]?.price?.currency;
  const same = priced.every((i) => i.price!.currency === cur0);
  const start = same ? priced.reduce((a, i) => a + i.price!.amount, 0) : 0;
  const [b, setB] = useState<Bundle>(existing ?? { id: uid(), name: '', total: start, currency: cur0 ?? 'JPY', estimated: false, date: priced[0]?.date ?? null, updatedAt: 0 });
  const [weights, setWeights] = useState<Record<string, number>>(Object.fromEntries(members.map((i) => [i.id, i.bundleWeight || 1])));
  const sum = members.reduce((a, i) => a + (weights[i.id] || 1), 0) || 1;

  async function save() {
    await put('bundles', b);
    await putMany('items', members.map((i) => ({ ...i, bundleId: b.id, bundleWeight: weights[i.id] || 1, price: null })));
    onClose();
  }

  return (
    <Sheet
      title={existing ? t('Bundle') : t('New bundle')}
      onClose={onClose}
      footer={
        <>
          {existing && (
            <button className="btn danger" onClick={async () => { if (await ask(t('Remove bundle?'), t('Remove'))) { await deleteBundle(b.id); onClose(); } }}>
              {t('Remove')}
            </button>
          )}
          <button className="btn primary grow" onClick={save} disabled={!members.length || !(b.total > 0)}>
            {t('Save')}
          </button>
        </>
      }
    >
      <Field label={t('Bundle name')}>
        <input value={b.name} onChange={(e) => setB({ ...b, name: e.target.value })} />
      </Field>
      <span className="field-label">{t('Total paid for everything')}</span>
      <div className="row">
        <input className="grow" type="number" inputMode="decimal" min="0" step="any" aria-label={t('Total paid')} value={b.total || ''} onChange={(e) => setB({ ...b, total: Number(e.target.value) || 0 })} />
        <CurrencySelect value={b.currency} onChange={(c) => setB({ ...b, currency: c })} />
      </div>
      <label className="check">
        <input type="checkbox" checked={b.estimated} onChange={(e) => setB({ ...b, estimated: e.target.checked })} />
        {t('The total is an estimate')}
      </label>
      <DateField value={b.date} onChange={(v) => setB({ ...b, date: v })} />

      <h3>Items ({members.length})</h3>
      <ul className="list">
        {members.map((i) => (
          <li key={i.id} className="list-row">
            <Photo small id={i.photoId} className="thumb" />
            <div className="grow">
              <div>{i.name || t('Unsorted item')}</div>
              <div className="muted">~{fmt((b.total * (weights[i.id] || 1)) / sum, b.currency)}</div>
            </div>
            <input className="weight" type="number" min="0.1" step="0.1" aria-label={t('Weight')} value={weights[i.id] ?? 1} onChange={(e) => setWeights({ ...weights, [i.id]: Number(e.target.value) })} />
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
