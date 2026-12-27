import { useState } from 'react';
import { BoxPick, BoxTile } from './Boxes';
import { ItemCard, useGridZoom } from './ItemsView';
import { containerPath, descendants } from './money';
import { deleteContainer, put, putMany, savePhoto, uid, useStore } from './store';
import type { Container, Item } from './types';
import { ask, Field, Photo, Sheet, toast } from './ui';
import { t } from './i18n';

export function ContainersView({ onEdit, onCapture }: { onEdit: (i: Item) => void; onCapture: (containerId: string | null) => void }) {
  const s = useStore();
  const [at, setAt] = useState<string | null>(null);
  const [edit, setEdit] = useState<Container | null>(null);
  const cur = s.containers.find((c) => c.id === at) ?? null;
  const here = cur ? cur.id : null;

  const trail: Container[] = [];
  for (let c = cur; c && trail.length < 50; c = s.containers.find((x) => x.id === c!.parentId) ?? null) trail.unshift(c);

  // A box whose parent was deleted on another device shows at the top level instead of vanishing.
  const known = new Set(s.containers.map((c) => c.id));
  const placeOf = (id: string | null | undefined) => (id && known.has(id) ? id : null);
  const children = s.containers.filter((c) => placeOf(c.parentId) === here).sort((a, b) => a.name.localeCompare(b.name));
  const items = s.items.filter((i) => placeOf(i.containerId) === here);
  const [adding, setAdding] = useState(false);
  const zoom = useGridZoom(items.length ? (here ?? 'top') : null); // re-attached when you open another box
  const countIn = (id: string) => {
    const d = descendants(id, s.containers);
    return s.items.filter((i) => i.containerId && d.has(i.containerId)).length;
  };

  return (
    <div className="view">
      <header className="view-head">
        <h1>{cur ? cur.name || t('Unnamed') : t('Boxes')}</h1>
        <span className="grow" />
        {cur && (
          <button className="btn small" onClick={() => setEdit(cur)}>
            {t('Edit / move')}
          </button>
        )}
      </header>

      <nav className="crumbs" aria-label={t('Location')}>
        <button onClick={() => setAt(null)} disabled={!cur}>
          {t('Everywhere')}
        </button>
        {trail.map((c, n) => (
          <span key={c.id}>
            <span className="muted"> › </span>
            <button onClick={() => setAt(c.id)} disabled={n === trail.length - 1}>
              {c.name || t('Unnamed')}
            </button>
          </span>
        ))}
      </nav>

      {cur && (cur.photoId || cur.notes) && (
        <div className="card box-hero">
          {cur.photoId && <Photo id={cur.photoId} />}
          {cur.notes && <p>{cur.notes}</p>}
        </div>
      )}

      <div className="box-grid">
        {children.map((c) => (
          <BoxTile key={c.id} c={c} count={countIn(c.id)} sub={cur ? containerPath(cur.id, s.containers) : ''} onClick={() => setAt(c.id)} />
        ))}
        <button type="button" className="box-tile add" onClick={() => setEdit({ id: uid(), name: '', parentId: here, photoId: null, notes: '', updatedAt: 0 })}>
          <span className="box-plus" aria-hidden>+</span>
          <span className="box-name">{t('New box')}</span>
        </button>
      </div>
      <div className="section-head">
        <h3>{cur ? t('In here') : t('Not in a box')} <span className="count">{items.length}</span></h3>
        <span className="grow" />
        {cur && (
          <>
            <button className="btn small" onClick={() => setAdding(true)}>
              {t('Add items')}
            </button>
            <button className="btn small primary" onClick={() => onCapture(cur.id)}>
              {t('Photograph')}
            </button>
          </>
        )}
      </div>
      {items.length === 0 ? null : (
        <div ref={zoom.grid} className={zoom.className} style={zoom.style}>
          {items.map((i) => (
            <ItemCard key={i.id} item={i} noWhere={!!cur} onClick={() => onEdit(i)} />
          ))}
        </div>
      )}

      {adding && cur && <AddItemsSheet box={cur} onClose={() => setAdding(false)} />}
      {edit && <ContainerSheet c={edit} onClose={() => setEdit(null)} onDeleted={(parent) => setAt(parent)} />}
    </div>
  );
}

function ContainerSheet({ c, onClose, onDeleted }: { c: Container; onClose: () => void; onDeleted: (parentId: string | null) => void }) {
  const s = useStore();
  const [d, setD] = useState(c);
  const exists = s.containers.some((x) => x.id === c.id);
  return (
    <Sheet
      title={exists ? t('Edit box') : t('New box')}
      onClose={onClose}
      footer={
        <>
          {exists && (
            <button
              className="btn danger"
              onClick={async () => {
                if (!(await ask(t('Delete box?')))) return;
                await deleteContainer(d.id);
                onDeleted(c.parentId);
                onClose();
              }}
            >
              {t('Delete')}
            </button>
          )}
          <button className="btn primary grow" disabled={!d.name.trim()} onClick={async () => { await put('containers', { ...d, name: d.name.trim() }); onClose(); }}>
            {t('Save')}
          </button>
        </>
      }
    >
      <Field label={t('Name')}>
        <input autoFocus value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
      </Field>
      <Field label={t('Inside')}>
        <BoxPick value={d.parentId} onChange={(v) => setD({ ...d, parentId: v })} exclude={descendants(d.id, s.containers)} noneLabel="Top level" />
      </Field>
      <div className="form-photo">
        <Photo id={d.photoId} />
        <label className="btn small">
          {d.photoId ? t('Change photo') : t('Add photo')}
          <input
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setD({ ...d, photoId: await savePhoto(f) });
            }}
          />
        </label>
      </div>
      <Field label={t('Notes')}>
        <textarea rows={2} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} />
      </Field>
    </Sheet>
  );
}

/** Pick items that are already recorded and put them in this box. */
function AddItemsSheet({ box, onClose }: { box: Container; onClose: () => void }) {
  const s = useStore();
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<Set<string>>(new Set());
  const needle = q.trim().toLowerCase();
  const list = s.items
    .filter((i) => i.containerId !== box.id)
    .filter((i) => !needle || [i.name, i.series, i.character, i.notes].join(' ').toLowerCase().includes(needle))
    .sort((a, b) => b.createdAt - a.createdAt);
  async function putIn() {
    const moving = s.items.filter((i) => pick.has(i.id));
    await putMany('items', moving.map((i) => ({ ...i, containerId: box.id })));
    toast(t('Moved {n}', { n: moving.length }), () => putMany('items', moving));
    onClose();
  }
  return (
    <Sheet
      title={t('Into {name}', { name: box.name || t('box') })}
      wide
      onClose={onClose}
      footer={
        <button className="btn primary grow" disabled={!pick.size} onClick={putIn}>
          {t('Put {n} in', { n: pick.size || '' })}
        </button>
      }
    >
      <input type="search" placeholder={t('Search')} aria-label={t('Search')} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="item-grid small top-gap">
        {list.map((i) => (
          <ItemCard
            key={i.id}
            item={i}
            selected={pick.has(i.id)}
            onClick={() =>
              setPick((p) => {
                const n = new Set(p);
                n.has(i.id) ? n.delete(i.id) : n.add(i.id);
                return n;
              })
            }
          />
        ))}
      </div>
    </Sheet>
  );
}
