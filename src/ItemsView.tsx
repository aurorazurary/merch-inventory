import { useMemo, useRef, useState } from 'react';
import { containerPath, fmt, itemCost } from './money';
import { isUnsorted, needsSorting } from './sorting';
import { put, remove, useStore } from './store';
import type { Item } from './types';
import { ContainerSelect, Help, Mascot, Photo, Sheet, typeColor } from './ui';

/** Hold-to-select: fires after a short press, and swallows the click that follows it. */
function useLongPress(onLong?: () => void) {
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
      timer.current = window.setTimeout(() => {
        fired.current = true;
        navigator.vibrate?.(15);
        onLong();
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

export function ItemCard({ item, selected, onClick, onLongPress }: { item: Item; selected?: boolean; onClick: () => void; onLongPress?: () => void }) {
  const s = useStore();
  const press = useLongPress(onLongPress);
  const cost = itemCost(item, s);
  const type = s.types.find((t) => t.id === item.typeId);
  const unsorted = !item.name && !item.series && !item.typeId;
  const sug = item.suggestion;
  return (
    <button className={`card item ${selected ? 'selected' : ''}`} onClick={onClick} {...press}>
      <Photo id={item.photoId} tint={type ? typeColor(type.id) : undefined} />
      <div className="item-body">
        <div className="item-name">{item.name || item.character || (sug ? sug.character || sug.name || 'To review' : unsorted ? 'Unsorted' : (type?.name ?? 'Unnamed'))}</div>
        <div className="muted clip">{[item.series, item.name ? item.character : ''].filter(Boolean).join(' · ') || (sug ? 'Waiting for review' : unsorted ? 'Tap to fill in' : '')}</div>
        <div className="item-meta">
          {type && <span className="tag" style={{ background: typeColor(type.id) }}>{type.name}</span>}
          {cost && (
            <span className={cost.estimated || cost.shared ? 'tag flag' : 'tag plain'}>
              {cost.estimated || cost.shared ? '~' : ''}
              {fmt(cost.amount, cost.currency)}
            </span>
          )}
        </div>
        {item.containerId && <div className="muted clip where">{containerPath(item.containerId, s.containers)}</div>}
      </div>
    </button>
  );
}

/** Sorting runs from a laptop (the script, or Claude in a chat), so phones don't offer it. */
const onLaptop = typeof matchMedia !== 'undefined' && matchMedia('(hover: hover) and (pointer: fine)').matches;

export function ItemsView({ onEdit, onBundle, onAddBlank, onSort, onReview }: { onEdit: (i: Item) => void; onBundle: (ids: string[]) => void; onAddBlank: () => void; onSort: () => void; onReview: () => void }) {
  const s = useStore();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [series, setSeries] = useState('');
  const [sel, setSel] = useState<Set<string> | null>(null);
  const [moving, setMoving] = useState(false);
  const [dest, setDest] = useState<string | null>(null);

  const unsortedCount = s.items.filter(isUnsorted).length;
  const sortable = s.items.filter(needsSorting).length;
  const reviewCount = s.items.filter((i) => i.suggestion).length;
  const seriesList = useMemo(() => [...new Set(s.items.map((i) => i.series).filter(Boolean))].sort(), [s.items]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return s.items
      .filter((i) => (type === '__unsorted' ? isUnsorted(i) : !type || i.typeId === type))
      .filter((i) => !series || i.series === series)
      .filter((i) => {
        if (!needle) return true;
        const hay = [i.name, i.series, i.character, i.pokemon, i.notes, i.place, i.source, i.country, containerPath(i.containerId, s.containers)].join(' ').toLowerCase();
        return hay.includes(needle);
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [s.items, s.containers, q, type, series]);

  const toggle = (id: string) =>
    setSel((cur) => {
      const n = new Set(cur);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  return (
    <div className="view">
      <header className="view-head">
        <h1>My merch</h1>
        <span className="count">{s.items.length}</span>
        <span className="grow" />
        {reviewCount > 0 && (
          <button className="btn small primary" onClick={onReview}>
            Review {reviewCount}
          </button>
        )}
        {sortable > 0 && onLaptop && (
          <button className="btn small" onClick={onSort}>
            Sort with AI
          </button>
        )}
        <Mascot />
      </header>

      <Help id="items">
        Tap the camera button to photograph your goods one after another. Photos stay inside this app, not in your phone's album. Each shot becomes an
        unsorted item you can fill in later. Hold an item to select several.
      </Help>

      {s.items.length > 0 && (
        <div className="filters">
          <input type="search" placeholder="Search name, series, box…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type">
            <option value="">All types</option>
            {unsortedCount > 0 && <option value="__unsorted">Unsorted ({unsortedCount})</option>}
            {s.types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          {seriesList.length > 0 && (
            <select value={series} onChange={(e) => setSeries(e.target.value)} aria-label="Series">
              <option value="">All series</option>
              {seriesList.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          )}
        </div>
      )}

      {s.items.length === 0 ? (
        <div className="empty">
          <Mascot />
          <p>Nothing recorded yet.</p>
          <p className="muted">Start with the camera button below, or</p>
          <button className="btn" onClick={onAddBlank}>
            Add an item without a photo
          </button>
        </div>
      ) : shown.length === 0 ? (
        <p className="muted pad">No items match.</p>
      ) : (
        <div className="item-grid">
          {shown.map((i) => (
            <ItemCard key={i.id} item={i} selected={sel?.has(i.id)} onClick={() => (sel ? toggle(i.id) : onEdit(i))} onLongPress={() => (sel ? toggle(i.id) : setSel(new Set([i.id])))} />
          ))}
        </div>
      )}

      {sel && (
        <div className="actionbar">
          <div className="actionbar-side">
            <button className="btn small" onClick={() => setSel(null)}>
              Cancel
            </button>
            <span>{sel.size} selected</span>
          </div>
          <div className="actionbar-side">
          <button className="btn small" disabled={!sel.size} onClick={() => setMoving(true)}>
            Move
          </button>
          <button className="btn small" disabled={sel.size < 2} onClick={() => { onBundle([...sel]); setSel(null); }}>
            Bundle
          </button>
          <button
            className="btn small danger"
            disabled={!sel.size}
            onClick={async () => {
              if (!confirm(`Delete ${sel.size} item(s) and their photos?`)) return;
              for (const id of sel) await remove('items', id);
              setSel(null);
            }}
          >
            Delete
          </button>
          </div>
        </div>
      )}

      {moving && sel && (
        <Sheet
          title={`Move ${sel.size} item(s)`}
          onClose={() => setMoving(false)}
          footer={
            <button
              className="btn primary grow"
              onClick={async () => {
                for (const i of s.items.filter((x) => sel.has(x.id))) await put('items', { ...i, containerId: dest });
                setMoving(false);
                setSel(null);
              }}
            >
              Move here
            </button>
          }
        >
          <ContainerSelect value={dest} onChange={setDest} />
        </Sheet>
      )}
    </div>
  );
}
