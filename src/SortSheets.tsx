import { useMemo, useState } from 'react';
import { confirmSuggestions, discardSuggestion, exportSortBatch, importSortResults, needsSorting, type ImportSummary } from './sorting';
import { useStore } from './store';
import { syncNow, useCloud } from './cloud';
import type { Item, Suggestion } from './types';
import { Help, Photo, Sheet, typeColor } from './ui';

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
      <Sheet title="Sort with AI" onClose={onClose}>
        <ol className="steps">
          <li>
            <b>Sort</b> on your laptop, in the app's folder:
            <pre className="cmd">python tools/sort_with_soclaas.py --cloud</pre>
          </li>
          <li>
            <div className="row wrap">
              <button className="btn" disabled={cloud.syncing} onClick={() => syncNow()}>
                {cloud.syncing ? 'Syncing…' : 'Sync now'}
              </button>
              {waiting > 0 && (
                <button className="btn primary" onClick={onReview}>
                  Review {waiting}
                </button>
              )}
            </div>
          </li>
        </ol>
        {cloud.error && <p className="note">Sync failed: {cloud.error}</p>}
      </Sheet>
    );

  return (
    <Sheet title="Sort with AI" onClose={onClose}>
      <Help id="sort">
        Lay a batch of goods out together and take one photo. The sorting model finds each item, cuts it out and suggests its type, series and character.
        You then check everything at once in the review grid.
      </Help>

      <ol className="steps">
        <li>
          <b>Export</b> the photos that still need sorting.
          <div className="row wrap top-gap">
            <button
              className="btn primary"
              disabled={!todo || busy}
              onClick={async () => {
                setBusy(true);
                const { blob, count } = await exportSortBatch();
                download(blob, `merch-sort-batch-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`);
                setMsg(`Exported ${count} photo(s).`);
                setBusy(false);
              }}
            >
              Export {todo} photo{todo === 1 ? '' : 's'}
            </button>
          </div>
        </li>
        <li>
          <b>Sort</b> on your laptop, in the app's folder:
          <pre className="cmd">python tools/sort_with_soclaas.py merch-sort-batch-….json</pre>
          <span className="hint">It needs SOCLAAS_API_KEY set (or --env path/to/.env). It writes a merch-sort-results-….json file.</span>
        </li>
        <li>
          <b>Import</b> the results file, then review.
          <div className="row wrap top-gap">
            <label className={`btn ${busy ? 'disabled' : ''}`}>
              Import results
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
                    setMsg(err instanceof Error ? err.message : 'Import failed.');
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
  const parts = [`Found ${r.found} item(s) in ${r.photos} photo(s).`];
  if (r.split) parts.push(`${r.split} group photo(s) were cut into separate items.`);
  if (r.nothing) parts.push(`${r.nothing} photo(s) had nothing recognisable and stay unsorted.`);
  if (r.failed) parts.push(`${r.failed} photo(s) failed in the script; export again to retry them.`);
  if (r.missing) parts.push(`${r.missing} result(s) were for items no longer in the app.`);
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
      title={`Review (${pending.length})`}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn small" onClick={() => setPicked(picked.size === pending.length ? new Set() : new Set(pending.map((i) => i.id)))}>
            {picked.size === pending.length ? 'Untick all' : 'Tick all'}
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
        <p className="muted pad">Nothing waiting for review.</p>
      ) : (
        <>
          <Help id="review">
            Ticked cards are the ones the model was sure about. Fix anything wrong right on the card, tick the rest you agree with, then confirm them all at
            once. Discard sends an item back to unsorted.
          </Help>
          <div className="row wrap bulk">
            <input placeholder="Series for all ticked" aria-label="Series for all ticked" list="rv-series" value={series} onChange={(e) => setSeries(e.target.value)} />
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
              Apply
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
                    <Photo id={i.photoId} tint={color} />
                    <span className="tickbox" aria-hidden>{picked.has(i.id) ? '✓' : ''}</span>
                    <span className={`tag conf ${unsure ? 'flag' : ''}`}>{unsure ? 'Check' : 'Sure'} {Math.round(g.confidence * 100)}%</span>
                  </button>
                  <div className="review-fields">
                    <select aria-label="Type" value={known ? typeNames.find((t) => t.toLowerCase() === g.typeName.toLowerCase()) : g.typeName ? '__new' : ''} onChange={(e) => e.target.value !== '__new' && set(i, { typeName: e.target.value, newType: false })} style={{ background: color }}>
                      <option value="">Type not set</option>
                      {typeNames.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                      {!known && g.typeName && <option value="__new">New type: {g.typeName}</option>}
                    </select>
                    <input aria-label="Series" placeholder="Series" list="rv-series" value={g.series} onChange={(e) => set(i, { series: e.target.value })} />
                    <input aria-label="Character" placeholder="Character" list="rv-char" value={g.character} onChange={(e) => set(i, { character: e.target.value })} />
                    <input aria-label="Name" placeholder="Name" value={g.name} onChange={(e) => set(i, { name: e.target.value })} />
                    <button className="btn small ghost" onClick={() => discardSuggestion(i.id)}>
                      Discard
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
