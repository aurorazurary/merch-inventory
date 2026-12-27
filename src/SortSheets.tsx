import { useMemo, useState } from 'react';
import { confirmSuggestions, discardSuggestion, exportSortBatch, importSortResults, needsSorting, type ImportSummary } from './sorting';
import { useStore } from './store';
import { syncNow, useCloud } from './cloud';
import type { Item, Suggestion } from './types';
import { Photo, Pick, Sheet, typeColor } from './ui';
import { t, typeLabel } from './i18n';

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Export unsorted photos for the sorting script, and import what it sends back. */
export function SortSheet({ onClose, onReview }: { onClose: () => void; onReview: () => void }) {
  const s = useStore();
  const todo = s.items.filter(needsSorting).length;
  const waiting = s.items.filter((i) => i.suggestion).length;
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const cloud = useCloud();

  if (cloud.session)
    return (
      <Sheet title={t('Sort with AI')} onClose={onClose}>
        <ol className="steps">
          <li>
            <b>{t('Sort on laptop')}</b>
            <pre className="cmd">python tools/sort_with_soclaas.py --cloud</pre>
          </li>
          <li>
            <div className="row wrap">
              <button className="btn" disabled={cloud.syncing} onClick={() => syncNow()}>
                {cloud.syncing ? t('Syncing…') : t('Sync now')}
              </button>
              {waiting > 0 && (
                <button className="btn primary" onClick={onReview}>
                  {t('Review {n}', { n: waiting })}
                </button>
              )}
            </div>
          </li>
        </ol>
        {cloud.error && <p className="note">{t('Sync failed')}: {cloud.error}</p>}
      </Sheet>
    );

  return (
    <Sheet title={t('Sort with AI')} onClose={onClose}>

      <ol className="steps">
        <li>
          <b>{t('Export photos')}</b>
          <div className="row wrap top-gap">
            <button
              className="btn primary"
              disabled={!todo || busy}
              onClick={async () => {
                setBusy(true);
                const { blob, count } = await exportSortBatch();
                download(blob, `merch-sort-batch-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`);
                setMsg(t('Exported {n}', { n: count }));
                setBusy(false);
              }}
            >
              Export {todo} photo{todo === 1 ? '' : 's'}
            </button>
          </div>
        </li>
        <li>
          <b>{t('Sort on laptop')}</b>
          <pre className="cmd">python tools/sort_with_soclaas.py merch-sort-batch-….json</pre>
        </li>
        <li>
          <b>{t('Import results')}</b>
          <div className="row wrap top-gap">
            <label className={`btn ${busy ? 'disabled' : ''}`}>
              {t('Import results')}
              <input
                type="file"
                accept="application/json,.json"
                hidden
                disabled={busy}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  setBusy(true);
                  try {
                    setMsg(describe(await importSortResults(f)));
                  } catch (err) {
                    setMsg(err instanceof Error ? err.message : t('Import failed'));
                  }
                  setBusy(false);
                }}
              />
            </label>
            {waiting > 0 && (
              <button className="btn primary" onClick={onReview}>
                Review {waiting}
              </button>
            )}
          </div>
        </li>
      </ol>
      {msg && (
        <p className="note" role="status">
          {msg}
        </p>
      )}
    </Sheet>
  );
}

function describe(r: ImportSummary): string {
  const parts = [t('Found {n} in {p} photos', { n: r.found, p: r.photos })];
  if (r.split) parts.push(t('{n} group photos cut up', { n: r.split }));
  if (r.nothing) parts.push(t('{n} with nothing found', { n: r.nothing }));
  if (r.failed) parts.push(t('{n} failed', { n: r.failed }));
  if (r.missing) parts.push(t('{n} for deleted items', { n: r.missing }));
  return parts.join(' ');
}

const SURE = 0.7;

/** Review grid: every suggestion as an editable card; confirm the whole batch at once. */
export function ReviewSheet({ onClose }: { onClose: () => void }) {
  const s = useStore();
  const pending = useMemo(() => s.items.filter((i) => i.suggestion).sort((a, b) => a.createdAt - b.createdAt), [s.items]);
  const [edits, setEdits] = useState<Record<string, Suggestion>>({});
  // Sure suggestions start ticked; unsure ones wait for a look.
  const [picked, setPicked] = useState<Set<string>>(() => new Set(pending.filter((i) => i.suggestion!.confidence >= SURE).map((i) => i.id)));
  const [series, setSeries] = useState('');
  const [busy, setBusy] = useState(false);

  const get = (i: Item) => edits[i.id] ?? i.suggestion!;
  const set = (i: Item, patch: Partial<Suggestion>) => setEdits((e) => ({ ...e, [i.id]: { ...get(i), ...patch } }));
  const toggle = (id: string) => setPicked((p) => {
    const n = new Set(p);
    n.has(id) ? n.delete(id) : n.add(id);
    return n;
  });
  const chosen = pending.filter((i) => picked.has(i.id));
  const typeNames = s.types.map((t) => t.name);

  return (
    <Sheet
      title={t('Review ({n})', { n: pending.length })}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn small" onClick={() => setPicked(picked.size === pending.length ? new Set() : new Set(pending.map((i) => i.id)))}>
            {picked.size === pending.length ? t('Untick all') : t('Tick all')}
          </button>
          <button
            className="btn primary grow"
            disabled={!chosen.length || busy}
            onClick={async () => {
              setBusy(true);
              await confirmSuggestions(chosen.map((i) => ({ id: i.id, s: get(i) })));
              setPicked(new Set());
              setBusy(false);
              if (chosen.length === pending.length) onClose();
            }}
          >
            Confirm {chosen.length}
          </button>
        </>
      }
    >
      {pending.length === 0 ? (
        <p className="muted pad">{t('Nothing waiting for review.')}</p>
      ) : (
        <>
          <div className="row wrap bulk">
            <input placeholder={t('Series for all ticked')} aria-label={t('Series for all ticked')} list="rv-series" value={series} onChange={(e) => setSeries(e.target.value)} />
            <button
              className="btn small"
              disabled={!series.trim() || !chosen.length}
              onClick={() => {
                setEdits((e) => {
                  const n = { ...e };
                  for (const i of chosen) n[i.id] = { ...get(i), series: series.trim() };
                  return n;
                });
                setSeries('');
              }}
            >
              {t('Apply')}
            </button>
          </div>
          <div className="review-grid">
            {pending.map((i) => {
              const g = get(i);
              const known = typeNames.some((t) => t.toLowerCase() === g.typeName.toLowerCase());
              const color = typeColor(s.types.find((t) => t.name.toLowerCase() === g.typeName.toLowerCase())?.id);
              const unsure = g.confidence < SURE;
              return (
                <div key={i.id} className={`card review ${picked.has(i.id) ? 'picked' : ''}`}>
                  <button className="review-photo" onClick={() => toggle(i.id)} aria-pressed={picked.has(i.id)} aria-label={picked.has(i.id) ? 'Untick' : 'Tick'}>
                    <Photo small id={i.photoId} tint={color} />
                    <span className="tickbox" aria-hidden>{picked.has(i.id) ? '✓' : ''}</span>
                    <span className={`tag conf ${unsure ? 'flag' : ''}`}>{unsure ? t('Check') : t('Sure')} {Math.round(g.confidence * 100)}%</span>
                  </button>
                  <div className="review-fields">
                    <span className="review-type" style={{ background: color }}>
                      <Pick
                        label={t('Type')}
                        empty={t('Type not set')}
                        value={known ? typeNames.find((x) => x.toLowerCase() === g.typeName.toLowerCase()) ?? '' : g.typeName ? '__new' : ''}
                        options={[...typeNames, ...(!known && g.typeName ? ['__new'] : [])]}
                        show={(x) => (x === '__new' ? `${t('New type')}: ${g.typeName}` : typeLabel(x))}
                        onChange={(v) => v !== '__new' && set(i, { typeName: v, newType: false })}
                      />
                    </span>
                    <input aria-label={t('Series')} placeholder={t('Series')} list="rv-series" value={g.series} onChange={(e) => set(i, { series: e.target.value })} />
                    <input aria-label={t('Character')} placeholder={t('Character')} list="rv-char" value={g.character} onChange={(e) => set(i, { character: e.target.value })} />
                    <input aria-label={t('Name')} placeholder={t('Name')} value={g.name} onChange={(e) => set(i, { name: e.target.value })} />
                    <button className="btn small ghost" onClick={() => discardSuggestion(i.id)}>
                      {t('Discard')}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <datalist id="rv-series">{[...new Set([...s.items.map((i) => i.series), ...pending.map((i) => get(i).series)].filter(Boolean))].map((x) => <option key={x} value={x} />)}</datalist>
          <datalist id="rv-char">{[...new Set([...s.items.map((i) => i.character), ...pending.map((i) => get(i).character)].filter(Boolean))].map((x) => <option key={x} value={x} />)}</datalist>
        </>
      )}
    </Sheet>
  );
}
