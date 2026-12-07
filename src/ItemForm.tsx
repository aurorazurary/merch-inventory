import { useMemo, useState, type ReactNode } from 'react';
import { Camera } from './Camera';
import { fmt, fmtDate, itemCost } from './money';
import { isUnsorted } from './sorting';
import { getState, put, remove, uid, useStore } from './store';
import { SOURCES, type DateRange, type Item } from './types';
import { ContainerSelect, CurrencySelect, Photo, Sheet, typeColor } from './ui';

/** Most-used first, then most recent, without blanks or repeats. */
function ranked(values: string[], limit: number): string[] {
  const count = new Map<string, number>();
  values.forEach((v, n) => {
    const k = v.trim();
    if (k) count.set(k, (count.get(k) ?? 0) + 1 - n / 1e6); // ties: the earlier (more recent) one wins
  });
  return [...count].sort((a, b) => b[1] - a[1]).map(([k]) => k).slice(0, limit);
}

const shortType = (name: string) => name.split(' (')[0];
/** Today's date where I am (toISOString would give the UTC date, a day off in the early morning in Asia). */
const today = () => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
};

/** A chip row: tap to pick, tap again to clear. */
function Chips({ options, value, onPick, color }: { options: string[]; value: string; onPick: (v: string) => void; color?: (v: string) => string }) {
  return (
    <>
      {options.map((o) => (
        <button key={o} type="button" className={`chip ${o === value ? 'on' : ''}`} style={color ? { background: color(o) } : undefined} aria-pressed={o === value} onClick={() => onPick(o === value ? '' : o)}>
          {o}
        </button>
      ))}
    </>
  );
}

/** An optional section: a one-line row when closed, its fields when open. */
function Fold(p: { title: string; summary: string; filled: boolean; open: boolean; onToggle: () => void; children: ReactNode }) {
  if (!p.open)
    return (
      <button type="button" className="fold" onClick={p.onToggle} aria-expanded={false}>
        <span className="fold-title">{p.title}</span>
        <span className={`fold-sum ${p.filled ? 'filled' : ''}`}>{p.summary}</span>
        {p.filled ? <span aria-hidden>›</span> : <span className="fold-add">+ Add</span>}
      </button>
    );
  return (
    <section className="fold-open">
      <button type="button" className="fold-top" onClick={p.onToggle} aria-expanded>
        <span className="fold-title">{p.title}</span>
        <span className="fold-done">Done ✓</span>
      </button>
      {p.children}
    </section>
  );
}

export function ItemForm({ item, onClose, onEditBundle, onNext }: { item: Item; onClose: () => void; onEditBundle: (id: string) => void; onNext: (next: Item) => void }) {
  const s = useStore();
  const [d, setD] = useState<Item>(item);
  const [newType, setNewType] = useState<string | null>(null);
  const [allTypes, setAllTypes] = useState(false);
  const [open, setOpen] = useState<'price' | 'where' | 'more' | null>(null);
  const [dateMode, setDateMode] = useState<'exact' | 'range'>(item.date && item.date.from !== item.date.to ? 'range' : 'exact');
  const [otherSource, setOtherSource] = useState(false);
  const [retake, setRetake] = useState(false);
  const up = (patch: Partial<Item>) => setD((x) => ({ ...x, ...patch }));
  const exists = s.items.some((i) => i.id === item.id);
  const others = s.items.filter((i) => i.id !== item.id);

  // Remembered choices, from what I've recorded before.
  const byRecent = useMemo(() => [...others].sort((a, b) => b.updatedAt - a.updatedAt), [others]);
  const recentSeries = ranked(byRecent.map((i) => i.series), 4);
  const recentChars = ranked(byRecent.filter((i) => !d.series || i.series === d.series).map((i) => i.character), 4);
  const sources = ranked([...byRecent.map((i) => i.source), ...SOURCES], 10);
  const places = ranked(byRecent.map((i) => i.place), 4);
  const countries = ranked([...byRecent.map((i) => i.country), 'Japan', 'China', 'Singapore'], 4);
  const lastCurrency = byRecent.find((i) => i.price)?.price?.currency ?? 'JPY';
  const typeUse = (id: string) => others.filter((i) => i.typeId === id).length;
  const typesRanked = [...s.types].sort((a, b) => typeUse(b.id) - typeUse(a.id));
  const shownTypes = allTypes ? typesRanked : typesRanked.slice(0, 6);
  if (d.typeId && !shownTypes.some((t) => t.id === d.typeId)) shownTypes.push(s.types.find((t) => t.id === d.typeId)!);

  const typeName = newType ?? s.types.find((t) => t.id === d.typeId)?.name ?? '';
  const autoName = [d.character || d.series, shortType(typeName)].filter(Boolean).join(' · ');
  const cost = itemCost(d, { items: s.items.map((i) => (i.id === d.id ? d : i)), bundles: s.bundles });
  const queue = s.items.filter((i) => i.id !== item.id && isUnsorted(i)).sort((a, b) => a.createdAt - b.createdAt);

  // ---- AI guess (from mass sorting) ----
  const sug = d.suggestion;
  function useGuess() {
    if (!sug) return;
    const t = s.types.find((x) => x.name.toLowerCase() === sug.typeName.toLowerCase());
    setNewType(t || !sug.typeName ? null : sug.typeName);
    up({
      typeId: t ? t.id : d.typeId,
      series: sug.series || d.series,
      character: sug.character || d.character,
      pokemon: sug.pokemon || d.pokemon,
      suggestion: null,
    });
  }

  async function save(): Promise<boolean> {
    let typeId = d.typeId;
    if (newType?.trim()) {
      const existing = getState().types.find((t) => t.name.toLowerCase() === newType.trim().toLowerCase());
      typeId = existing ? existing.id : (await put('types', { id: uid(), name: newType.trim(), group: 'Other', custom: true, updatedAt: 0 })).id;
    }
    await put('items', { ...d, typeId, name: d.name.trim(), series: d.series.trim(), character: d.character.trim() });
    return true;
  }

  // ---- price ----
  function setAmount(v: string) {
    up({ price: v === '' ? null : { amount: Number(v), currency: d.price?.currency ?? lastCurrency, estimated: d.price?.estimated ?? false } });
  }
  function setDate(v: DateRange | null) {
    up({ date: v });
  }
  const priceSummary = d.bundleId && cost
    ? `~${fmt(cost.amount, cost.currency)} · bundle of ${cost.bundleSize}`
    : d.price
      ? [`${d.price.estimated ? '~' : ''}${fmt(d.price.amount, d.price.currency)}`, fmtDate(d.date)].filter(Boolean).join(' · ')
      : 'skip if you don’t know';

  if (retake)
    return (
      <Camera
        containerId={d.containerId}
        onDone={async (ids) => {
          // The camera made a fresh item per shot; keep the last shot's photo here and drop those extra items.
          const shots = ids.map((id) => getState().items.find((i) => i.id === id)).filter(Boolean) as Item[];
          const last = shots[shots.length - 1];
          if (last?.photoId) {
            up({ photoId: last.photoId });
            await put('items', { ...last, photoId: null });
            for (const sh of shots) await remove('items', sh.id);
          }
          setRetake(false);
        }}
      />
    );

  return (
    <Sheet
      title={exists && !isUnsorted(item) ? d.name || autoName || 'Item' : 'New item'}
      onClose={onClose}
      footer={
        <>
          {exists && (
            <button
              className="btn danger small"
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
          <button className={`btn grow ${queue.length ? '' : 'primary'}`} onClick={async () => (await save()) && onClose()}>
            Save
          </button>
          {queue.length > 0 && (
            <button className="btn primary grow" onClick={async () => (await save()) && onNext(queue[0])}>
              Save &amp; next <span className="count">{queue.length} left</span>
            </button>
          )}
        </>
      }
    >
      <div className="qa-photo">
        <Photo id={d.photoId} tint={typeName ? typeColor(d.typeId) : undefined} />
        <button className="btn small" onClick={() => setRetake(true)}>
          {d.photoId ? 'Retake' : 'Take photo'}
        </button>
      </div>

      {sug && (
        <div className="guess">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden fill="currentColor"><path d="M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2z" /></svg>
          <p className="grow">
            <b>Looks like {sug.typeName ? `a ${shortType(sug.typeName)}` : 'this'}</b>
            {[sug.series, sug.character].filter(Boolean).join(' · ') || 'series not recognised'} · {Math.round(sug.confidence * 100)}% sure
          </p>
          <button className="btn small" onClick={useGuess}>
            Use
          </button>
        </div>
      )}

      <div className="qa-label">What is it?</div>
      <div className="chips">
        {shownTypes.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`chip ${d.typeId === t.id && !newType ? 'on' : ''}`}
            style={{ background: typeColor(t.id) }}
            aria-pressed={d.typeId === t.id && !newType}
            onClick={() => {
              setNewType(null);
              up({ typeId: d.typeId === t.id && !newType ? null : t.id });
            }}
          >
            {t.name}
          </button>
        ))}
        {!allTypes && typesRanked.length > 6 && (
          <button type="button" className="chip ghost" onClick={() => setAllTypes(true)}>
            + {typesRanked.length - 6} more
          </button>
        )}
        {newType === null ? (
          <button type="button" className="chip ghost" onClick={() => setNewType('')}>
            + New type
          </button>
        ) : (
          <input className="chip-input" autoFocus placeholder="New type name" aria-label="New type name" value={newType} onChange={(e) => setNewType(e.target.value)} />
        )}
      </div>

      <div className="qa-label">Series</div>
      <input value={d.series} list="dl-series" placeholder="Type or pick…" onChange={(e) => up({ series: e.target.value })} />
      {recentSeries.length > 0 && (
        <div className="chips recent">
          <Chips options={recentSeries} value={d.series} onPick={(v) => up({ series: v })} />
        </div>
      )}

      <div className="qa-label">
        Character <span className="muted">optional</span>
      </div>
      <input value={d.character} list="dl-char" placeholder="Who is on it?" onChange={(e) => up({ character: e.target.value })} />
      {recentChars.length > 0 && (
        <div className="chips recent">
          <Chips options={recentChars} value={d.character} onPick={(v) => up({ character: v })} />
        </div>
      )}

      <div className="qa-label">Goes in</div>
      <ContainerSelect value={d.containerId} onChange={(v) => up({ containerId: v })} />

      <div className="qa-label optional">Optional</div>

      <Fold title="Price" summary={priceSummary} filled={!!(d.price || d.bundleId)} open={open === 'price'} onToggle={() => setOpen(open === 'price' ? null : 'price')}>
        {d.bundleId && cost ? (
          <div className="note">
            <strong>~{fmt(cost.amount, cost.currency)}</strong> suggested average (bundle of {cost.bundleSize}). Not a fixed price.
            <div className="row top-gap">
              <label className="row grow">
                <span className="muted">Weight</span>
                <input type="number" min="0.1" step="0.1" value={d.bundleWeight} onChange={(e) => up({ bundleWeight: Math.max(0.1, Number(e.target.value) || 1) })} />
              </label>
              <button className="btn small" onClick={async () => { await put('items', d); onEditBundle(d.bundleId!); }}>
                Edit bundle
              </button>
              <button className="btn small" onClick={() => up({ bundleId: null })}>
                Leave
              </button>
            </div>
          </div>
        ) : (
          <>
            <span className="qa-label">I paid</span>
            <div className="row">
              <input className="grow amount" type="number" inputMode="decimal" min="0" step="any" placeholder="0" aria-label="Amount paid" value={d.price?.amount ?? ''} onChange={(e) => setAmount(e.target.value)} />
              <CurrencySelect value={d.price?.currency ?? lastCurrency} onChange={(c) => up({ price: { amount: d.price?.amount ?? 0, estimated: d.price?.estimated ?? false, currency: c } })} />
            </div>
            <div className="chips top-gap">
              <button type="button" className={`chip ${d.price && !d.price.estimated ? 'on' : ''}`} disabled={!d.price} onClick={() => d.price && up({ price: { ...d.price, estimated: false } })}>
                Exact
              </button>
              <button type="button" className={`chip est ${d.price?.estimated ? 'on' : ''}`} disabled={!d.price} onClick={() => d.price && up({ price: { ...d.price, estimated: true } })}>
                ~ About (estimate)
              </button>
            </div>

            <span className="qa-label">When</span>
            <div className="chips">
              <button type="button" className={`chip ${d.date?.from === today() && d.date.to === today() ? 'on' : ''}`} onClick={() => { setDateMode('exact'); setDate({ from: today(), to: today() }); }}>
                Today
              </button>
              <button type="button" className={`chip ${dateMode === 'exact' && d.date && d.date.from !== today() ? 'on' : ''}`} onClick={() => { setDateMode('exact'); if (d.date) setDate({ from: d.date.from, to: d.date.from }); }}>
                Pick a date
              </button>
              <button type="button" className={`chip ${dateMode === 'range' ? 'on' : ''}`} onClick={() => setDateMode('range')}>
                Not sure…
              </button>
            </div>
            {dateMode === 'exact' ? (
              <input className="top-gap" type="date" aria-label="Date" value={d.date?.from ?? ''} onChange={(e) => setDate(e.target.value ? { from: e.target.value, to: e.target.value } : null)} />
            ) : (
              <>
                <div className="row top-gap">
                  <input type="date" aria-label="From" value={d.date?.from ?? ''} onChange={(e) => e.target.value && setDate({ from: e.target.value, to: d.date && d.date.to >= e.target.value ? d.date.to : e.target.value })} />
                  <span className="muted">to</span>
                  <input type="date" aria-label="To" value={d.date?.to ?? ''} min={d.date?.from} onChange={(e) => d.date && e.target.value && setDate({ from: d.date.from, to: e.target.value })} />
                </div>
                <span className="hint">Somewhere in this range. Totals use the average exchange rate over it.</span>
              </>
            )}

            {s.bundles.length > 0 ? (
              <>
                <span className="qa-label">Bought together with other things?</span>
                <select value="" onChange={(e) => e.target.value && up({ bundleId: e.target.value, price: null })}>
                  <option value="">No, on its own</option>
                  {s.bundles.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name || 'Bundle'} · {fmt(b.total, b.currency)}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <p className="hint top-gap">Bought with other things? Select them in Items, then Bundle.</p>
            )}
          </>
        )}
      </Fold>

      <Fold
        title="Where I got it"
        summary={[d.place, d.source, d.country].filter(Boolean).join(' · ') || 'shop, source, country'}
        filled={!!(d.place || d.source || d.country)}
        open={open === 'where'}
        onToggle={() => setOpen(open === 'where' ? null : 'where')}
      >
        <span className="qa-label">How</span>
        <div className="chips">
          <Chips options={sources} value={d.source} onPick={(v) => up({ source: v })} />
          {!otherSource && !(d.source && !sources.includes(d.source)) ? (
            <button type="button" className="chip ghost" onClick={() => setOtherSource(true)}>
              + other
            </button>
          ) : (
            <input className="chip-input" autoFocus placeholder="How you got it" aria-label="Source" value={d.source} onChange={(e) => up({ source: e.target.value })} />
          )}
        </div>
        <span className="qa-label">Shop / platform</span>
        <input value={d.place} list="dl-place" placeholder="e.g. Mercari, Animate Ikebukuro" onChange={(e) => up({ place: e.target.value })} />
        {places.length > 0 && (
          <div className="chips recent">
            <Chips options={places} value={d.place} onPick={(v) => up({ place: v })} />
          </div>
        )}
        <span className="qa-label">Country</span>
        <div className="chips">
          <Chips options={countries} value={d.country} onPick={(v) => up({ country: v })} />
          <input className="chip-input" placeholder="Other" aria-label="Country" value={countries.includes(d.country) ? '' : d.country} onChange={(e) => up({ country: e.target.value })} />
        </div>
      </Fold>

      <Fold
        title="More"
        summary={[d.name && `“${d.name}”`, d.pokemon, d.notes && 'notes'].filter(Boolean).join(' · ') || 'name, Pokémon, notes'}
        filled={!!(d.name || d.pokemon || d.notes)}
        open={open === 'more'}
        onToggle={() => setOpen(open === 'more' ? null : 'more')}
      >
        <span className="qa-label">Name</span>
        <input value={d.name} placeholder={autoName ? `Automatic: ${autoName}` : 'e.g. Birthday badge 2024'} onChange={(e) => up({ name: e.target.value })} />
        <span className="qa-label">Pokémon</span>
        <input value={d.pokemon} list="dl-poke" placeholder="Shows in Rotom Phone Dex too" onChange={(e) => up({ pokemon: e.target.value })} />
        <span className="qa-label">Notes</span>
        <textarea rows={3} value={d.notes} onChange={(e) => up({ notes: e.target.value })} />
      </Fold>

      <datalist id="dl-series">{ranked(s.items.map((i) => i.series), 500).map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="dl-char">{ranked(s.items.map((i) => i.character), 500).map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="dl-poke">{ranked(s.items.map((i) => i.pokemon), 500).map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="dl-place">{ranked(s.items.map((i) => i.place), 500).map((x) => <option key={x} value={x} />)}</datalist>
    </Sheet>
  );
}
