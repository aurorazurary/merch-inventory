import { useEffect, useState } from 'react';
import { startCloud } from './cloud';
import { BundleSheet } from './BundleSheet';
import { Camera } from './Camera';
import { ContainersView } from './ContainersView';
import { ItemForm } from './ItemForm';
import { ItemsView } from './ItemsView';
import { useApplyLook } from './look';
import { MoneyView } from './MoneyView';
import { SettingsView } from './SettingsView';
import { ReviewSheet, SortSheet } from './SortSheets';
import { getState, keepData, load, newItem, useStore } from './store';
import type { Item } from './types';
import { Overlays } from './ui';
import { lang, t, t as tr } from './i18n';

type Tab = 'items' | 'boxes' | 'money' | 'settings';
const TABS: [Tab, string, string][] = [
  ['items', 'Items', 'M4 5h7v7H4zM13 5h7v7h-7zM4 14h7v5H4zM13 14h7v5h-7z'],
  ['boxes', 'Boxes', 'M4 8.5 12 5l8 3.5v7L12 19l-8-3.5zM4 8.5 12 12l8-3.5M12 12v7'],
  ['money', 'Spent', 'M12 4v16M16 7.5c-.7-1-2.2-1.5-4-1.5-2.2 0-4 1-4 2.8 0 4 8 2 8 6 0 1.800-1.800 2.700-4 2.700-1.800 0-3.300-.5-4-1.500'],
  ['settings', 'Settings', 'M5 7h14M5 12h14M5 17h14M9 5v4M15 10v4M8 15v4'],
];

/** The box I put something in most recently, so a new item starts there. */
function lastBox(): string | null {
  const recent = [...getState().items].sort((a, b) => b.updatedAt - a.updatedAt);
  return recent.find((i) => i.containerId)?.containerId ?? null;
}

export function App() {
  const s = useStore();
  const [tab, setTab] = useState<Tab>('items');
  const [camera, setCamera] = useState<{ containerId: string | null; many?: boolean } | null>(null);
  const [editing, setEditing] = useState<Item | null>(null);
  const [bundle, setBundle] = useState<{ id: string | null; itemIds?: string[] } | null>(null);
  const [sorting, setSorting] = useState<'sort' | 'review' | null>(null);

  useEffect(() => {
    keepData();
    load().then(startCloud);
  }, []);
  useApplyLook();
  const L = lang();
  useEffect(() => {
    document.documentElement.lang = L === 'zh' ? 'zh-CN' : 'en';
  }, [L]);

  if (!s.ready) return <div className="boot">{t('Opening…')}</div>;

  if (camera)
    return (
      <>
      <Camera
        containerId={camera.containerId}
        onDone={(ids) => {
          setCamera(null);
          // A mass add lands in the To sort tray; a single shot opens straight away ("Save & next" walks a batch).
          if (ids.length && !camera.many) setEditing(getState().items.find((i) => i.id === ids[0]) ?? null);
        }}
      />
      <Overlays />
      </>
    );

  return (
    <div className="app" key={L}>
      <main>
        {tab === 'items' && <ItemsView onEdit={setEditing} onBundle={(itemIds) => setBundle({ id: null, itemIds })} onAddBlank={() => setEditing(newItem({ containerId: lastBox() }))} onSort={() => setSorting('sort')} onReview={() => setSorting('review')} onAddMany={() => setCamera({ containerId: null, many: true })} />}
        {tab === 'boxes' && <ContainersView onEdit={setEditing} onCapture={(containerId) => setCamera({ containerId })} />}
        {tab === 'money' && <MoneyView />}
        {tab === 'settings' && <SettingsView />}
      </main>

      <nav className="tabbar" aria-label={t('Main')}>
        {TABS.slice(0, 2).map((t) => <TabButton key={t[0]} t={t} on={tab === t[0]} go={setTab} />)}
        <button className="fab" aria-label={t('Open camera')} onClick={() => setCamera({ containerId: null })}>
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
            <path d="M4 8h3l1.500-2h7L17 8h3v10H4z" />
            <circle cx="12" cy="13" r="3.200" />
          </svg>
        </button>
        {TABS.slice(2).map((t) => <TabButton key={t[0]} t={t} on={tab === t[0]} go={setTab} />)}
      </nav>

      {editing && <ItemForm key={editing.id} item={editing} onNext={setEditing} onClose={() => setEditing(null)} onEditBundle={(id) => { setEditing(null); setBundle({ id }); }} />}
      {sorting === 'sort' && <SortSheet onClose={() => setSorting(null)} onReview={() => setSorting('review')} />}
      {sorting === 'review' && <ReviewSheet onClose={() => setSorting(null)} />}
      {bundle && <BundleSheet bundleId={bundle.id} itemIds={bundle.itemIds} onClose={() => setBundle(null)} />}
      <Overlays />
    </div>
  );
}

function TabButton({ t, on, go }: { t: [Tab, string, string]; on: boolean; go: (t: Tab) => void }) {
  return (
    <button className={`tab ${on ? 'on' : ''}`} aria-current={on ? 'page' : undefined} onClick={() => go(t[0])}>
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.600" strokeLinejoin="round" strokeLinecap="round">
        <path d={t[2]} />
      </svg>
      <span>{tr(t[1])}</span>
    </button>
  );
}
