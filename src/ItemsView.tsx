import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { syncNow, useCloud } from './cloud';
import { containerPath, fmt, itemCost } from './money';
import { isUnsorted, needsSorting } from './sorting';
import { put, putMany, removeMany, saveSettings, useStore } from './store';
import type { Item } from './types';
import { BoxTile, Held, MoveSheet, dropInto, useBoxes, useFrom, type Lid } from './Boxes';
import { ask, Mascot, Pick, toast, Photo, Tag, typeColor } from './ui';
import { t, typeLabel } from './i18n';

/** True while two fingers are on the grid, so a pinch never turns into a hold. */
let pinching = false;

/** Hold-to-select: fires after a short press, and swallows the click that follows it. */
function useLongPress(onLong?: (x: number, y: number) => void) {
  const timer = useRef<number | undefined>(undefined);
  const start = useRef<[number, number] | null>(null);
  const fired = useRef(false);
  const stop = () => {
    clearTimeout(timer.current);
    start.current = null;
  };
  if (!onLong) return {};
  return {
    onPointerDown: (e: React.PointerEvent) => {
      fired.current = false;
      start.current = [e.clientX, e.clientY];
      const [x, y] = [e.clientX, e.clientY];
      timer.current = window.setTimeout(() => {
        if (pinching) return;
        fired.current = true;
        navigator.vibrate?.(15);
        onLong(x, y);
      }, 450);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (start.current && Math.hypot(e.clientX - start.current[0], e.clientY - start.current[1]) > 10) stop();
    },
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClickCapture: (e: React.MouseEvent) => {
      if (fired.current) {
        fired.current = false;
        e.stopPropagation();
        e.preventDefault();
      }
    },
  };
}

export function ItemCard({ item, selected, onClick, onLongPress, noWhere }: { item: Item; selected?: boolean; onClick: () => void; onLongPress?: (x: number, y: number) => void; noWhere?: boolean }) {
  const s = useStore();
  const press = useLongPress(onLongPress);
  const cost = itemCost(item, s);
  const type = s.types.find((t) => t.id === item.typeId);
  const unsorted = !item.name && !item.series && !item.typeId;
  const sug = item.suggestion;
  return (
    <button className={`card item ${selected ? 'selected' : ''}`} data-item={item.id} onClick={onClick} {...press}>
      <Photo small id={item.photoId} tint={type ? typeColor(type.id) : undefined} />
      <div className="item-body">
        {/* the character comes first; the series and the box only on cards big enough to read them */}
        <div className="item-name">{item.name || item.character || (sug ? sug.character || sug.name || t('To review') : unsorted ? t('Unsorted') : (type ? typeLabel(type) : t('Unnamed')))}</div>
        {item.name && item.character && <div className="muted item-char">{item.character}</div>}
        {item.series && <div className="muted item-series">{item.series}</div>}
        <div className="item-meta">
          {type && <Tag small color={typeColor(type.id)}>{typeLabel(type)}</Tag>}
          {cost && (
            <span className={cost.estimated || cost.shared ? 'price flag' : 'price'}>
              {cost.estimated || cost.shared ? '~' : ''}
              {fmt(cost.amount, cost.currency)}
            </span>
          )}
        </div>
        {item.containerId && !noWhere && (
          <div className="muted where">
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M4 8.5 12 5l8 3.5v7L12 19l-8-3.5z" /><path d="M4 8.5 12 12l8-3.5M12 12v7" /></svg>
            {containerPath(item.containerId, s.containers)}
          </div>
        )}
      </div>
    </button>
  );
}

/** Pinch (or Ctrl + scroll) resizes a grid of item cards; the size is shared by every grid and remembered. */
export function useGridZoom(ready: unknown, onPinchStart?: () => void) {
  const grid = useRef<HTMLDivElement>(null);
  const saved = useStore().settings.gridSize ?? 150;
  const onPinch = useRef(onPinchStart);
  onPinch.current = onPinchStart;
  const [size, setSize] = useState(saved);
  useEffect(() => setSize(saved), [saved]);
  const clamp = (v: number) => Math.round(Math.min(280, Math.max(72, v)));
  // The card under the fingers stays where it is on screen while the grid resizes around it.
  const anchor = useRef<{ id: string; top: number } | null>(null);
  const pinAt = (x: number, y: number) => {
    const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-item]');
    anchor.current = el ? { id: el.dataset.item!, top: el.getBoundingClientRect().top } : null;
  };
  useLayoutEffect(() => {
    const a = anchor.current;
    const el = a && grid.current?.querySelector<HTMLElement>(`[data-item="${a.id}"]`);
    if (a && el) scrollBy(0, el.getBoundingClientRect().top - a.top);
  }, [size]);
  useEffect(() => {
    const g = grid.current;
    if (!g) return;
    let pinch: { d: number; size: number } | null = null;
    let latest = size;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      pinch = { d: dist(e.touches), size: latest };
      pinAt((e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2);
      pinching = true;
      onPinch.current?.();
    };
    const moveT = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      latest = clamp(pinch.size * (dist(e.touches) / pinch.d));
      setSize(latest);
    };
    const endT = (e: TouchEvent) => {
      if (e.touches.length === 0) pinching = false;
      if (pinch && e.touches.length < 2) {
        pinch = null;
        anchor.current = null;
        saveSettings({ gridSize: latest });
      }
    };
    const stopGesture = (e: Event) => e.preventDefault(); // iOS: keep the page itself from zooming
    let saveT: number | undefined;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      pinAt(e.clientX, e.clientY);
      latest = clamp(latest * Math.exp(-e.deltaY / 300));
      setSize(latest);
      clearTimeout(saveT);
      saveT = window.setTimeout(() => saveSettings({ gridSize: latest }), 400);
    };
    g.addEventListener('touchstart', start, { passive: true });
    g.addEventListener('touchmove', moveT, { passive: false });
    g.addEventListener('touchend', endT);
    g.addEventListener('gesturestart', stopGesture);
    g.addEventListener('gesturechange', stopGesture);
    g.addEventListener('wheel', wheel, { passive: false });
    return () => {
      g.removeEventListener('touchstart', start);
      g.removeEventListener('touchmove', moveT);
      g.removeEventListener('touchend', endT);
      g.removeEventListener('gesturestart', stopGesture);
      g.removeEventListener('gesturechange', stopGesture);
      g.removeEventListener('wheel', wheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  return {
    grid,
    className: `item-grid ${size < 96 ? 'tiny' : size < 124 ? 'small' : ''}`,
    style: { '--card': `${size}px` } as React.CSSProperties,
  };
}

/** Sorting runs from a laptop (the script, or Claude in a chat), so phones don't offer it. */

export function ItemsView({ onEdit, onBundle, onAddBlank, onSort, onReview, onAddMany }: { onEdit: (i: Item) => void; onBundle: (ids: string[]) => void; onAddBlank: () => void; onSort: () => void; onReview: () => void; onAddMany: () => void }) {
  const s = useStore();
  const cloud = useCloud();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [trayOpen, setTrayOpen] = useState(false);
  const [series, setSeries] = useState('');
  const [sel, setSel] = useState<Set<string> | null>(null);
  const [moving, setMoving] = useState(false);
  // hold still a little longer after selecting: the boxes come up and the items can be dragged into one
  const [dock, setDock] = useState<{ over: string | null | undefined; lid: Lid; dropping: boolean; top: boolean } | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const gpos = useRef('');
  const itemsRef = useRef(s.items);
  itemsRef.current = s.items;
  const { boxes, countIn, parent } = useBoxes();
  const { label: fromLabel } = useFrom(dock && sel ? s.items.filter((x) => sel.has(x.id)) : []);

  // Mass-added photos wait in the To sort tray until they have a name, series or type; the grid holds finished items only.
  const tray = useMemo(() => s.items.filter(isUnsorted).sort((a, b) => b.createdAt - a.createdAt), [s.items]);
  const sortable = s.items.filter(needsSorting).length;
  const reviewCount = s.items.filter((i) => i.suggestion).length;
  const usedTypes = useMemo(() => s.types.filter((t) => s.items.some((i) => i.typeId === t.id)), [s.types, s.items]);
  const seriesList = useMemo(() => [...new Set(s.items.map((i) => i.series).filter(Boolean))].sort(), [s.items]);

  const typeName = useMemo(() => new Map(s.types.map((t) => [t.id, `${t.name} ${typeLabel(t)}`])), [s.types]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return s.items
      .filter((i) => !isUnsorted(i) && (!type || i.typeId === type))
      .filter((i) => !series || i.series === series)
      .filter((i) => {
        if (!needle) return true;
        const hay = [i.name, i.series, i.character, i.pokemon, i.notes, i.place, i.source, i.country, typeName.get(i.typeId ?? '') ?? '', i.suggestion?.typeName, i.suggestion?.series, i.suggestion?.character, i.suggestion?.name, containerPath(i.containerId, s.containers)].join(' ').toLowerCase();
        return hay.includes(needle);
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [s.items, s.containers, typeName, q, type, series]);

  const toggle = (id: string) =>
    setSel((cur) => {
      const n = new Set(cur);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  // ---- hold, then slide: selects every card between where you started and where your finger is ----
  const ids = useRef<string[]>([]);
  ids.current = shown.map((i) => i.id);
  type Drag = { add: boolean; start: number; base: Set<string>; x: number; y: number; sx: number; sy: number; moved: boolean; box: string[] | null; over: string | null | undefined; hold: number; armed: boolean };
  const drag = useRef<Drag | null>(null);
  const beginDrag = (id: string, x: number, y: number, current: Set<string> | null) => {
    const base = new Set(current ?? []);
    const add = !base.has(id);
    const d: Drag = { add, start: ids.current.indexOf(id), base: new Set(base), x, y, sx: x, sy: y, moved: false, box: null, over: undefined, hold: 0, armed: false };
    drag.current = d;
    if (add) base.add(id);
    else base.delete(id);
    setSel(new Set(base));
    d.hold = window.setTimeout(() => {
      if (drag.current !== d || d.moved) return;
      const picked = new Set(d.base);
      picked.add(id);
      setSel(picked);
      d.box = [...picked];
      navigator.vibrate?.([10, 40, 10]);
      gpos.current = `translate(${d.x}px, ${d.y}px)`;
      // the boxes come up on the side away from the finger, and nothing counts until the finger actually moves
      d.sx = d.x;
      d.sy = d.y;
      setDock({ over: undefined, lid: 'closed', dropping: false, top: d.y > innerHeight / 2 });
    }, 550);
  };
  useEffect(() => {
    let raf = 0;
    const apply = () => {
      const d = drag.current;
      if (!d || d.box) return;
      const el = (document.elementFromPoint(d.x, d.y) as HTMLElement | null)?.closest<HTMLElement>('[data-item]');
      const at = el ? ids.current.indexOf(el.dataset.item!) : -1;
      if (at < 0 || d.start < 0) return;
      const n = new Set(d.base);
      for (let i = Math.min(at, d.start); i <= Math.max(at, d.start); i++) d.add ? n.add(ids.current[i]) : n.delete(ids.current[i]);
      setSel(n);
    };
    // Near the top or bottom edge the page scrolls by itself, so a long list can be swept in one go.
    const tick = () => {
      const d = drag.current;
      if (!d) return;
      if (d.box) {
        // near the dock's top or bottom edge the boxes scroll, so every box can be reached
        const dk = document.querySelector<HTMLElement>('.dock');
        if (dk) {
          const r = dk.getBoundingClientRect();
          const e = 56;
          const v = d.y >= r.top && d.y < r.top + e ? -(r.top + e - d.y) / 5 : d.y <= r.bottom && d.y > r.bottom - e ? (d.y - (r.bottom - e)) / 5 : 0;
          if (v) dk.scrollTop += v;
        }
        raf = requestAnimationFrame(tick);
        return;
      }
      const edge = 90;
      const v = d.y < edge ? -(edge - d.y) / 4 : d.y > innerHeight - edge - 90 ? (d.y - (innerHeight - edge - 90)) / 4 : 0;
      if (v) {
        scrollBy(0, v);
        apply();
      }
      raf = requestAnimationFrame(tick);
    };
    const move = (x: number, y: number) => {
      const d = drag.current;
      if (!d) return;
      d.x = x;
      d.y = y;
      if (!d.moved && Math.hypot(x - d.sx, y - d.sy) > 12) d.moved = true;
      if (d.box) {
        gpos.current = `translate(${x}px, ${y}px)`;
        if (ghost.current) ghost.current.style.transform = gpos.current;
        if (!raf) raf = requestAnimationFrame(tick);
        if (!d.armed && Math.hypot(x - d.sx, y - d.sy) < 24) return;
        d.armed = true;
        const tile = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-box]');
        const over = tile ? tile.dataset.box || null : undefined;
        if (over !== d.over) {
          d.over = over;
          if (over !== undefined) navigator.vibrate?.(8);
          setDock((k) => k && { ...k, over, lid: over ? 'peek' : 'closed' });
        }
        return;
      }
      apply();
      if (!raf) raf = requestAnimationFrame(tick);
    };
    const onTouch = (e: TouchEvent) => {
      if (!drag.current) return;
      e.preventDefault(); // no scrolling while sweeping
      move(e.touches[0].clientX, e.touches[0].clientY);
    };
    const onPointer = (e: PointerEvent) => e.pointerType === 'mouse' && move(e.clientX, e.clientY);
    const end = async () => {
      const d = drag.current;
      if (!d) return;
      drag.current = null;
      clearTimeout(d.hold);
      cancelAnimationFrame(raf);
      raf = 0;
      if (!d.box) return;
      if (d.over === undefined) return setDock(null);
      // glide over the box, then drop in
      const tile = document.querySelector<HTMLElement>(`.dock [data-box="${d.over ?? ''}"]`);
      if (tile && ghost.current) {
        const r = tile.getBoundingClientRect();
        ghost.current.classList.add('glide');
        gpos.current = `translate(${r.left + r.width / 2}px, ${r.top + 6}px)`;
        ghost.current.style.transform = gpos.current;
      }
      const moving = itemsRef.current.filter((i) => d.box!.includes(i.id));
      await dropInto(
        moving,
        d.over,
        (lid) => setDock((k) => k && { ...k, lid }),
        (dropping) => setDock((k) => k && { ...k, dropping }),
      );
      setDock(null);
      setSel(null);
    };
    addEventListener('touchmove', onTouch, { passive: false });
    addEventListener('pointermove', onPointer);
    addEventListener('touchend', end);
    addEventListener('touchcancel', end);
    addEventListener('pointerup', end);
    return () => {
      removeEventListener('touchmove', onTouch);
      removeEventListener('pointermove', onPointer);
      removeEventListener('touchend', end);
      removeEventListener('touchcancel', end);
      removeEventListener('pointerup', end);
      cancelAnimationFrame(raf);
    };
  }, []);

  // ---- pinch (or Ctrl + scroll on a laptop) makes the cards bigger or smaller ----
  const zoom = useGridZoom(shown.length > 0, () => {
    // a second finger landed: cancel any hold or sweep that had started
    const d = drag.current;
    if (d && !d.box) {
      drag.current = null;
      clearTimeout(d.hold);
      setSel(d.base.size ? new Set(d.base) : null);
    }
  });

  return (
    <div className="view">
      <header className="view-head">
        <h1>{t('My merch')}</h1>
        <span className="count">{s.items.length}</span>
        <span className="grow" />
        {cloud.session && cloud.error && !cloud.syncing && (
          <button className="btn small danger" onClick={() => syncNow().catch(() => {})}>
            {t('Sync failed · retry')}
          </button>
        )}
        <button className="btn small primary" onClick={onAddMany}>
          {t('+ Add many')}
        </button>
      </header>

      {tray.length > 0 && (
        <section className="tray">
          <div className="tray-head">
            <h2>
              {t('To sort')} <span className="count">{tray.length}</span>
            </h2>
            <span className="grow" />
            {reviewCount > 0 ? (
              <button className="btn small primary" onClick={onReview}>
                {t('Review {n}', { n: reviewCount })}
              </button>
            ) : sortable > 0 ? (
              <button className="btn small" onClick={onSort}>
                {t('Sort with AI')}
              </button>
            ) : null}
          </div>
          <div className="tray-strip">
            {(trayOpen ? tray : tray.slice(0, tray.length > 6 ? 5 : 6)).map((i) => (
              <button key={i.id} type="button" className="tray-pic" aria-label={t('To sort')} onClick={() => onEdit(i)}>
                <Photo small id={i.photoId} />
              </button>
            ))}
            {tray.length > 6 && (
              <button type="button" className="tray-pic more" onClick={() => setTrayOpen(!trayOpen)}>
                {trayOpen ? '–' : `+${tray.length - 5}`}
              </button>
            )}
          </div>
        </section>
      )}


      {s.items.length > 0 && (
        <div className="filters">
          <input type="search" placeholder={t('Search')} value={q} onChange={(e) => setQ(e.target.value)} />
          {seriesList.length > 0 && (
            <Pick label={t('Series')} empty={t('All series')} value={series} options={seriesList} onChange={setSeries} />
          )}
          <div className="chips labels">
            <button type="button" className={`chip ${!type ? 'on' : ''}`} onClick={() => setType('')}>
              {t('All')}
            </button>
            {usedTypes.map((t) => (
              <Tag key={t.id} color={typeColor(t.id)} on={type === t.id} onClick={() => setType(type === t.id ? '' : t.id)}>
                {typeLabel(t)}
              </Tag>
            ))}
          </div>
        </div>
      )}

      {s.items.length === 0 ? (
        <div className="empty">
          <Mascot />
          <p>{t('Nothing recorded yet.')}</p>
          <button className="btn" onClick={onAddBlank}>
            {t('Add without photo')}
          </button>
        </div>
      ) : shown.length === 0 ? (
        tray.length < s.items.length || q || series || type ? <p className="muted pad">{t('No items match.')}</p> : null
      ) : (
        <div ref={zoom.grid} className={zoom.className} style={zoom.style}>
          {shown.map((i) => (
            <ItemCard key={i.id} item={i} selected={sel?.has(i.id)} onClick={() => (sel ? toggle(i.id) : onEdit(i))} onLongPress={(x, y) => beginDrag(i.id, x, y, sel)} />
          ))}
        </div>
      )}

      {sel && (
        <div className="actionbar">
          <div className="actionbar-side">
            <button className="btn small" onClick={() => setSel(null)}>
              {t('Cancel')}
            </button>
            <span className="sel-n">{sel.size}</span>
            <button className="btn small" onClick={() => setSel(sel.size === shown.length ? new Set() : new Set(shown.map((i) => i.id)))}>
              {sel.size === shown.length ? t('None') : t('All')}
            </button>
          </div>
          <div className="actionbar-side">
          <button className="btn small" disabled={!sel.size} onClick={() => setMoving(true)}>
            {t('Move')}
          </button>
          <button className="btn small" disabled={sel.size < 2} onClick={() => { onBundle([...sel]); setSel(null); }}>
            {t('Bundle')}
          </button>
          <button
            className="btn small danger"
            disabled={!sel.size}
            onClick={async () => {
              if (!(await ask(t('Delete {n}?', { n: sel.size })))) return;
              const gone = s.items.filter((x) => sel.has(x.id));
              await removeMany('items', [...sel]);
              setSel(null);
              toast(t('Deleted {n}', { n: gone.length }), () => putMany('items', gone));
            }}
          >
            {t('Delete')}
          </button>
          </div>
        </div>
      )}

      {moving && sel && (
        <MoveSheet
          items={s.items.filter((x) => sel.has(x.id))}
          onClose={() => setMoving(false)}
          onMoved={() => {
            setMoving(false);
            setSel(null);
          }}
        />
      )}

      {dock && sel && (
        <>
          <div className={`dock ${dock.top ? 'top' : ''}`}>
            <div className="box-grid mini">
              <BoxTile c={null} on={dock.over === null} from={fromLabel(null)} />
              {boxes.map((c) => (
                <BoxTile key={c.id} c={c} count={countIn(c.id)} sub={parent(c)} from={fromLabel(c.id)} on={dock.over === c.id} tip={dock.over === c.id && !dock.dropping} lid={dock.over === c.id ? dock.lid : 'closed'} />
              ))}
            </div>
          </div>
          <div className="drag-ghost" ref={ghost} style={{ transform: gpos.current }}>
            <Held items={s.items.filter((x) => sel.has(x.id))} dropping={dock.dropping} />
          </div>
        </>
      )}
    </div>
  );
}
