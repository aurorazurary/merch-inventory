import { useMemo, useState, type ReactNode } from 'react';
import { Camera } from './Camera';
import { fmt, fmtDate, itemCost } from './money';
import { isUnsorted } from './sorting';
import { getState, photoIdsOf, put, putMany, remove, removeMany, turnPhoto, uid, useStore } from './store';
import { SOURCES, type DateRange, type Item } from './types';
import { BoxPick } from './Boxes';
import { ask, CurrencySelect, Pick, toast, Photo, Sheet, Tag, typeColor, useBack } from './ui';
import { t, typeLabel } from './i18n';

/** Most-used first, then most recent, without blanks or repeats. */
function ranked(values: string[], limit: number): string[] {
  const count = new Map<string, number>();
  values.forEach((v, n) => {
    const k = (v ?? '').trim();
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
          {t(o)}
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
        {p.filled ? <span aria-hidden>›</span> : <span className="fold-add">{t('+ Add')}</span>}
      </button>
    );
  return (
    <section className="fold-open">
      <button type="button" className="fold-top" onClick={p.onToggle} aria-expanded>
        <span className="fold-title">{p.title}</span>
        <span className="fold-done">{t('Done ✓')}</span>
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
  const [viewing, setViewing] = useState<string | null>(null);
  const [pickedCur, setPickedCur] = useState<string | null>(null); // a currency picked before any amount is typed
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

  const typeObj = s.types.find((t) => t.id === d.typeId);
  const typeName = newType ?? typeObj?.name ?? '';
  const autoName = [d.character || d.series, newType ?? (typeObj ? typeLabel(typeObj) : '')].filter(Boolean).join(' · ');
  const cost = itemCost(d, { items: s.items.map((i) => (i.id === d.id ? d : i)), bundles: s.bundles });
  // the rest of this batch first, in shooting order, then anything older
  const queue = s.items.filter((i) => i.id !== item.id && isUnsorted(i)).sort((a, b) => +(a.createdAt < item.createdAt) - +(b.createdAt < item.createdAt) || a.createdAt - b.createdAt);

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

  const changed = !!newType?.trim() || JSON.stringify(d) !== JSON.stringify(item);
  async function close() {
    if (changed && !(await ask(t('Discard changes?'), t('Discard')))) return;
    onClose();
  }
  async function remove1() {
    if (!(await ask(t('Delete item?')))) return;
    const before = getState().items.find((i) => i.id === d.id);
    await remove('items', d.id);
    onClose();
    if (before) toast(t('Deleted'), () => putMany('items', [before]));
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
    up({ price: v === '' ? null : { amount: Number(v), currency: d.price?.currency ?? pickedCur ?? lastCurrency, estimated: d.price?.estimated ?? false } });
  }
  function setDate(v: DateRange | null) {
    up({ date: v });
  }
  const priceSummary = d.bundleId && cost
    ? `~${fmt(cost.amount, cost.currency)} · ${t('bundle of {n}', { n: cost.bundleSize })}`
    : d.price
      ? [`${d.price.estimated ? '~' : ''}${fmt(d.price.amount, d.price.currency)}`, fmtDate(d.date)].filter(Boolean).join(' · ')
      : '';

  const allPhotos = photoIdsOf(d);
  if (retake)
    return (
      <Camera
        containerId={d.containerId}
        onDone={async (ids) => {
          // The camera made a fresh item per shot; take their photos into this item and drop those extra items.
          const shots = ids.map((id) => getState().items.find((i) => i.id === id)).filter(Boolean) as Item[];
          const got = shots.map((sh) => sh.photoId).filter((x): x is string => !!x);
          if (got.length) {
            const [cover, ...rest] = [...allPhotos, ...got];
            up({ photoId: cover, photos: rest });
            await putMany('items', shots.map((sh) => ({ ...sh, photoId: null })));
            await removeMany('items', shots.map((sh) => sh.id));
          }
          setRetake(false);
        }}
      />
    );

  return (
    <Sheet
      title={exists ? t('Item') : t('New item')}
      onClose={close}
      footer={
        <>
          {exists && (
            <button
              className="btn danger small"
              onClick={remove1}
            >
              {t('Delete')}
            </button>
          )}
          <button className={`btn grow ${queue.length ? '' : 'primary'}`} onClick={async () => (await save()) && onClose()}>
            {t('Save')}
          </button>
          {queue.length > 0 && (
            <button className="btn primary grow" onClick={async () => (await save()) && onNext(queue[0])}>
              {t('Save & next')} <span className="count">{t('{n} left', { n: queue.length })}</span>
            </button>
          )}
        </>
      }
    >
      <div className="photo-row">
        {allPhotos.map((id, n) => (
          <button key={id} type="button" className="photo-sq" aria-label={n ? `Photo ${n + 1}` : 'Cover photo'} onClick={() => setViewing(id)}>
            <Photo small id={id} tint={typeName ? typeColor(d.typeId) : undefined} />
          </button>
        ))}
        <button type="button" className="photo-sq add" aria-label={t('Add photo')} onClick={() => setRetake(true)}>
          <span aria-hidden>+</span>
        </button>
      </div>
      {(d.name || autoName) && <div className="item-title">{d.name || autoName}</div>}
      {viewing && allPhotos.includes(viewing) && (
        <PhotoViewer
          ids={allPhotos}
          at={viewing}
          onAt={setViewing}
          onClose={() => setViewing(null)}
          onTurn={async (id) => {
            const nid = await turnPhoto(id);
            if (!nid) return;
            const list = allPhotos.map((x) => (x === id ? nid : x));
            up({ photoId: list[0], photos: list.slice(1) });
            setViewing(nid);
          }}
          onCover={(id) => {
            const list = [id, ...allPhotos.filter((x) => x !== id)];
            up({ photoId: list[0], photos: list.slice(1) });
          }}
          onDelete={async (id) => {
            if (!(await ask(t('Delete photo?')))) return;
            const list = allPhotos.filter((x) => x !== id);
            up({ photoId: list[0] ?? null, photos: list.slice(1) });
            setViewing(list[0] ?? null);
          }}
        />
      )}

      {sug && (
        <div className="guess">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden fill="currentColor"><path d="M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2z" /></svg>
          <p className="grow">
            <b>{sug.typeName ? t('Looks like: {x}', { x: typeLabel(sug.typeName) }) : t('Guess')}</b>
            {[sug.series, sug.character].filter(Boolean).join(' · ') || t('Series unknown')} · {Math.round(sug.confidence * 100)}%
          </p>
          <button className="btn small" onClick={useGuess}>
            {t('Use')}
          </button>
        </div>
      )}

      <div className="qa-label">{t('What is it?')}</div>
      <div className="chips">
        {shownTypes.map((t) => (
          <Tag
            key={t.id}
            color={typeColor(t.id)}
            on={d.typeId === t.id && !newType}
            onClick={() => {
              setNewType(null);
              up({ typeId: d.typeId === t.id && !newType ? null : t.id });
            }}
          >
            {typeLabel(t)}
          </Tag>
        ))}
        {!allTypes && typesRanked.length > 6 && (
          <button type="button" className="chip ghost" onClick={() => setAllTypes(true)}>
            {t('+ {n} more', { n: typesRanked.length - 6 })}
          </button>
        )}
        {newType === null ? (
          <button type="button" className="chip ghost" onClick={() => setNewType('')}>
            {t('+ New type')}
          </button>
        ) : (
          <input className="chip-input" autoFocus placeholder={t('New type name')} aria-label={t('New type name')} value={newType} onChange={(e) => setNewType(e.target.value)} />
        )}
      </div>

      <div className="qa-label">{t('Series')}</div>
      <input value={d.series} list="dl-series" onChange={(e) => up({ series: e.target.value })} />
      {recentSeries.length > 0 && (
        <div className="chips recent">
          <Chips options={recentSeries} value={d.series} onPick={(v) => up({ series: v })} />
        </div>
      )}

      <div className="qa-label">
        {t('Character')} <span className="muted">{t('optional')}</span>
      </div>
      <input value={d.character} list="dl-char" onChange={(e) => up({ character: e.target.value })} />
      {recentChars.length > 0 && (
        <div className="chips recent">
          <Chips options={recentChars} value={d.character} onPick={(v) => up({ character: v })} />
        </div>
      )}

      <div className="qa-label">{t('Goes in')}</div>
      <BoxPick value={d.containerId} onChange={(v) => up({ containerId: v })} />

      <div className="qa-label optional">{t('Optional')}</div>

      <Fold title={t('Price')} summary={priceSummary} filled={!!(d.price || d.bundleId)} open={open === 'price'} onToggle={() => setOpen(open === 'price' ? null : 'price')}>
        {d.bundleId && cost ? (
          <div className="note">
            <strong>~{fmt(cost.amount, cost.currency)}</strong> · {t('bundle of {n}', { n: cost.bundleSize })}
            <div className="row top-gap">
              <label className="row grow">
                <span className="muted">{t('Weight')}</span>
                <input type="number" min="0.1" step="0.1" value={d.bundleWeight} onChange={(e) => up({ bundleWeight: Math.max(0.1, Number(e.target.value) || 1) })} />
              </label>
              <button className="btn small" onClick={async () => { await put('items', d); onEditBundle(d.bundleId!); }}>
                {t('Edit bundle')}
              </button>
              <button className="btn small" onClick={() => up({ bundleId: null })}>
                {t('Leave')}
              </button>
            </div>
          </div>
        ) : (
          <>
            <span className="qa-label">{t('I paid')}</span>
            <div className="row">
              <input className="grow amount" type="number" inputMode="decimal" min="0" step="any" placeholder="0" aria-label={t('Amount paid')} value={d.price?.amount ?? ''} onChange={(e) => setAmount(e.target.value)} />
              <CurrencySelect value={d.price?.currency ?? pickedCur ?? lastCurrency} onChange={(c) => (d.price ? up({ price: { ...d.price, currency: c } }) : setPickedCur(c))} />
            </div>
            <div className="chips top-gap">
              <button type="button" className={`chip ${d.price && !d.price.estimated ? 'on' : ''}`} disabled={!d.price} onClick={() => d.price && up({ price: { ...d.price, estimated: false } })}>
                {t('Exact')}
              </button>
              <button type="button" className={`chip est ${d.price?.estimated ? 'on' : ''}`} disabled={!d.price} onClick={() => d.price && up({ price: { ...d.price, estimated: true } })}>
                {t('~ About')}
              </button>
            </div>

            <span className="qa-label">{t('When')}</span>
            <div className="chips">
              <button type="button" className={`chip ${d.date?.from === today() && d.date.to === today() ? 'on' : ''}`} onClick={() => { setDateMode('exact'); setDate({ from: today(), to: today() }); }}>
                {t('Today')}
              </button>
              <button type="button" className={`chip ${dateMode === 'exact' && d.date && d.date.from !== today() ? 'on' : ''}`} onClick={() => { setDateMode('exact'); if (d.date) setDate({ from: d.date.from, to: d.date.from }); }}>
                {t('Pick a date')}
              </button>
              <button type="button" className={`chip ${dateMode === 'range' ? 'on' : ''}`} onClick={() => setDateMode('range')}>
                {t('Not sure…')}
              </button>
            </div>
            {dateMode === 'exact' ? (
              <input className="top-gap" type="date" aria-label={t('Date')} value={d.date?.from ?? ''} onChange={(e) => setDate(e.target.value ? { from: e.target.value, to: e.target.value } : null)} />
            ) : (
              <>
                <div className="row top-gap">
                  <input type="date" aria-label={t('From')} value={d.date?.from ?? ''} onChange={(e) => e.target.value && setDate({ from: e.target.value, to: d.date && d.date.to >= e.target.value ? d.date.to : e.target.value })} />
                  <span className="muted">{t('to')}</span>
                  <input type="date" aria-label={t('To')} value={d.date?.to ?? ''} min={d.date?.from} onChange={(e) => d.date && e.target.value && setDate({ from: d.date.from, to: e.target.value })} />
                </div>
              </>
            )}

            {s.bundles.length > 0 ? (
              <>
                <span className="qa-label">{t('Bought together with other things?')}</span>
                <Pick
                  label={t('Bundle')}
                  empty={t('No, on its own')}
                  value=""
                  options={s.bundles.map((b) => b.id)}
                  show={(id) => { const b = s.bundles.find((x) => x.id === id); return b ? `${b.name || t('Bundle')} · ${fmt(b.total, b.currency)}` : id; }}
                  onChange={(v) => v && up({ bundleId: v, price: null })}
                />
              </>
            ) : null}
          </>
        )}
      </Fold>

      <Fold
        title={t('Where I got it')}
        summary={[d.place, d.source && t(d.source), d.country && t(d.country)].filter(Boolean).join(' · ') }
        filled={!!(d.place || d.source || d.country)}
        open={open === 'where'}
        onToggle={() => setOpen(open === 'where' ? null : 'where')}
      >
        <span className="qa-label">{t('How')}</span>
        <div className="chips">
          <Chips options={sources} value={d.source} onPick={(v) => up({ source: v })} />
          {!otherSource && !(d.source && !sources.includes(d.source)) ? (
            <button type="button" className="chip ghost" onClick={() => setOtherSource(true)}>
              {t('+ other')}
            </button>
          ) : (
            <input className="chip-input" autoFocus aria-label={t('Source')} value={d.source} onChange={(e) => up({ source: e.target.value })} />
          )}
        </div>
        <span className="qa-label">{t('Shop / platform')}</span>
        <input value={d.place} list="dl-place" onChange={(e) => up({ place: e.target.value })} />
        {places.length > 0 && (
          <div className="chips recent">
            <Chips options={places} value={d.place} onPick={(v) => up({ place: v })} />
          </div>
        )}
        <span className="qa-label">{t('Country')}</span>
        <div className="chips">
          <Chips options={countries} value={d.country} onPick={(v) => up({ country: v })} />
          <input className="chip-input" placeholder={t('Other')} aria-label={t('Country')} value={countries.includes(d.country) ? '' : d.country} onChange={(e) => up({ country: e.target.value })} />
        </div>
      </Fold>

      <Fold
        title={t('More')}
        summary={[d.name && `“${d.name}”`, d.pokemon, d.notes && t('notes')].filter(Boolean).join(' · ') }
        filled={!!(d.name || d.pokemon || d.notes)}
        open={open === 'more'}
        onToggle={() => setOpen(open === 'more' ? null : 'more')}
      >
        <span className="qa-label">{t('Name')}</span>
        <input value={d.name} placeholder={autoName} onChange={(e) => up({ name: e.target.value })} />
        <span className="qa-label">{t('Pokémon')}</span>
        <input value={d.pokemon} list="dl-poke" onChange={(e) => up({ pokemon: e.target.value })} />
        <span className="qa-label">{t('Notes')}</span>
        <textarea rows={3} value={d.notes} onChange={(e) => up({ notes: e.target.value })} />
      </Fold>

      <datalist id="dl-series">{ranked(s.items.map((i) => i.series), 500).map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="dl-char">{ranked(s.items.map((i) => i.character), 500).map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="dl-poke">{ranked(s.items.map((i) => i.pokemon), 500).map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="dl-place">{ranked(s.items.map((i) => i.place), 500).map((x) => <option key={x} value={x} />)}</datalist>
    </Sheet>
  );
}

/** One photo big, over everything. Turn it, make it the cover, or delete it; arrows go through the item's photos. */
function PhotoViewer(p: { ids: string[]; at: string; onAt: (id: string) => void; onClose: () => void; onTurn: (id: string) => void; onCover: (id: string) => void; onDelete: (id: string) => void }) {
  useBack(p.onClose);
  const n = p.ids.indexOf(p.at);
  const go = (k: number) => p.onAt(p.ids[(n + k + p.ids.length) % p.ids.length]);
  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={t('Photo')}>
      <button className="btn viewer-close" onClick={p.onClose}>
        {t('Close')}
      </button>
      <div className="viewer-pic">
        <Photo id={p.at} />
        {p.ids.length > 1 && (
          <>
            <button className="viewer-nav prev" aria-label={t('Previous photo')} onClick={() => go(-1)}>‹</button>
            <button className="viewer-nav next" aria-label={t('Next photo')} onClick={() => go(1)}>›</button>
          </>
        )}
      </div>
      {p.ids.length > 1 && <div className="viewer-n">{n + 1} / {p.ids.length}</div>}
      <div className="viewer-bar">
        <button className="btn" onClick={() => p.onTurn(p.at)}>
          ↻ Turn
        </button>
        {p.ids.length > 1 && (
          <button className="btn" disabled={n === 0} onClick={() => p.onCover(p.at)}>
            {n === 0 ? t('Cover ✓') : t('Make cover')}
          </button>
        )}
        <button className="btn danger" onClick={() => p.onDelete(p.at)}>
          {t('Delete')}
        </button>
      </div>
    </div>
  );
}
