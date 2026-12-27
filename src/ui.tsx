import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { containerPath } from './money';
import { photoUrl, saveSettings, thumbUrl, useStore } from './store';
import { CURRENCIES, type DateRange } from './types';
import { t } from './i18n';

const PASTEL = { pink: '#ffcfdc', sky: '#c4defc', butter: '#ffeeb0', lilac: '#ddd0fb', mint: '#c6fbdc', aqua: '#8be5d1' };
const PRESET_COLOR: Record<string, string> = {
  'preset-badge': PASTEL.pink, 'preset-acrylic-stand': PASTEL.sky, 'preset-plush-fluffy': PASTEL.butter,
  'preset-pvc-figure': PASTEL.lilac, 'preset-plastic-figure': PASTEL.lilac, 'preset-blind-box-figure': PASTEL.lilac,
  'preset-card': PASTEL.mint, 'preset-keychain': PASTEL.aqua, 'preset-shikishi': PASTEL.butter,
  'preset-sticker': PASTEL.pink, 'preset-clear-file': PASTEL.sky, 'preset-gachapon': PASTEL.aqua,
};
/** One pastel per type of goods. Custom types get a steady colour from their id. */
export function typeColor(id: string | null | undefined): string {
  if (!id) return '#fffdf7';
  if (PRESET_COLOR[id]) return PRESET_COLOR[id];
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return Object.values(PASTEL)[h % 6];
}

/** The app's mascot: a little storage box with eyes. */
export function usePhotoUrl(id: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    setUrl(null);
    if (id) photoUrl(id).then((u) => on && setUrl(u));
    return () => {
      on = false;
    };
  }, [id]);
  return url;
}

export function Mascot() {
  return (
    <svg className="mascot" viewBox="0 0 100 100" aria-hidden stroke="currentColor" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round">
      <rect x="12" y="24" width="76" height="62" rx="18" fill="#73dfd7" />
      <path d="M12 44h76" fill="none" />
      <circle cx="38" cy="63" r="10" fill="#fff" />
      <circle cx="62" cy="63" r="10" fill="#fff" />
      <circle cx="40" cy="64" r="4" fill="currentColor" stroke="none" />
      <circle cx="64" cy="64" r="4" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Photos load only when they come near the screen, so a long list doesn't read every picture at once. */
const nearCbs = new WeakMap<Element, () => void>();
const nearIO =
  typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver(
        (es) =>
          es.forEach((e) => {
            if (!e.isIntersecting) return;
            nearCbs.get(e.target)?.();
            nearCbs.delete(e.target);
            nearIO!.unobserve(e.target);
          }),
        { rootMargin: '800px 0px' },
      )
    : null;

export function Photo({ id, className = '', tint, small }: { id: string | null; className?: string; tint?: string; small?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [near, setNear] = useState(!nearIO);
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const e = el.current;
    if (near || !e || !nearIO) return;
    nearCbs.set(e, () => setNear(true));
    nearIO.observe(e);
    return () => {
      nearIO.unobserve(e);
      nearCbs.delete(e);
    };
  }, [near]);
  useEffect(() => {
    let on = true;
    setUrl(null);
    if (id && near) (small ? thumbUrl(id) : photoUrl(id)).then((u) => on && setUrl(u));
    return () => {
      on = false;
    };
  }, [id, near, small]);
  if (url) return <img className={`photo ${className}`} src={url} alt="" decoding="async" />;
  return (
    <div ref={el} className={`photo ph ${className}`} aria-hidden style={tint ? ({ '--ph': tint } as React.CSSProperties) : undefined}>
      <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <path d="M4 8.5 12 5l8 3.5v7L12 19l-8-3.5z" />
        <path d="M4 8.5 12 12l8-3.5M12 12v7" />
      </svg>
    </div>
  );
}

/**
 * Android Back and Escape close the top sheet. While any sheet is open there is one extra history entry, so Back
 * closes the sheet instead of leaving the app.
 */
const backStack: { current: () => void }[] = [];
let backEntry = false;
function syncBackEntry() {
  setTimeout(() => {
    if (backStack.length && !backEntry) {
      history.pushState({ sheet: 1 }, '');
      backEntry = true;
    } else if (!backStack.length && backEntry) {
      backEntry = false;
      history.back();
    }
  }, 0);
}
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (!backEntry) return;
    backEntry = false;
    if (askState) askState.done(false);
    else backStack[backStack.length - 1]?.current();
    syncBackEntry(); // still open (e.g. "Discard changes?" said no): keep Back working
  });
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (askState) askState.done(false);
    else backStack[backStack.length - 1]?.current();
  });
}
// Picks pop only when tapped: the class goes on right after the tap, never on a page that just opened.
if (typeof document !== 'undefined')
  document.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('.box-tile, .chip:not(.label)');
    if (!el) return;
    requestAnimationFrame(() => {
      el.classList.remove('pop');
      void el.offsetWidth;
      el.classList.add('pop');
      setTimeout(() => el.classList.remove('pop'), 450);
    });
  });

export function useBack(onBack: () => void) {
  const ref = useRef(onBack);
  ref.current = onBack;
  useEffect(() => {
    backStack.push(ref);
    syncBackEntry();
    return () => {
      backStack.splice(backStack.indexOf(ref), 1);
      syncBackEntry();
    };
  }, []);
}

export function Sheet(p: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useBack(p.onClose);
  return (
    <div className="sheet-back" onClick={p.onClose}>
      <div className={`sheet ${p.wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={p.title} onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <h2>{p.title}</h2>
          <button className="btn" onClick={p.onClose}>
            {t('Close')}
          </button>
        </header>
        <div className="sheet-body">{p.children}</div>
        {p.footer && <footer className="sheet-foot">{p.footer}</footer>}
      </div>
    </div>
  );
}

/** A choice drawn in the app's own look: a field-like button that opens a list. With `add`, a new value can be typed in. */
export function Pick(p: { value: string; options: string[]; onChange: (v: string) => void; label: string; empty?: string; add?: string; show?: (v: string) => string }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const pick = (v: string) => {
    p.onChange(v);
    setOpen(false);
    setTyped('');
  };
  const all: [string, string][] = [...(p.empty !== undefined ? ([['', p.empty]] as [string, string][]) : []), ...p.options.map((o): [string, string] => [o, p.show ? p.show(o) : o])];
  return (
    <>
      <button type="button" className="pick" aria-label={p.label} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className={p.value ? '' : 'muted'}>{(p.value && (p.show ? p.show(p.value) : p.value)) || p.empty || p.label}</span>
      </button>
      {open && (
        <Sheet title={p.label} onClose={() => setOpen(false)}>
          <div className="pick-list">
            {all.map(([v, l]) => (
              <button key={v || '__empty'} type="button" className={v === p.value ? 'on' : ''} aria-pressed={v === p.value} onClick={() => pick(v)}>
                {l}
              </button>
            ))}
          </div>
          {p.add !== undefined && (
            <div className="row top-gap">
              <input className="grow" placeholder={p.add} aria-label={p.add} value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && typed.trim() && pick(typed.trim())} />
              <button className="btn" disabled={!typed.trim()} onClick={() => pick(typed.trim())}>
                {t('Use')}
              </button>
            </div>
          )}
        </Sheet>
      )}
    </>
  );
}

// ---------- "Delete?" and Undo: only for things that could lose data ----------
type AskState = { text: string; yes: string; done: (ok: boolean) => void };
type ToastState = { text: string; undo?: () => void };
let askState: AskState | null = null;
let toastState: ToastState | null = null;
let overlayV = 0;
const overlaySubs = new Set<() => void>();
const emitOverlay = () => {
  overlayV++;
  overlaySubs.forEach((f) => f());
};
/** A small in-app "Delete?" with the button named after what it does. */
export function ask(text: string, yes = t('Delete')): Promise<boolean> {
  askState?.done(false);
  return new Promise((res) => {
    askState = { text, yes, done: (ok) => { askState = null; emitOverlay(); res(ok); } };
    emitOverlay();
  });
}
let toastTimer: number | undefined;
/** A short note at the bottom, with Undo, after something big happened in one tap. */
export function toast(text: string, undo?: () => void) {
  clearTimeout(toastTimer);
  toastState = { text, undo };
  emitOverlay();
  toastTimer = window.setTimeout(() => {
    toastState = null;
    emitOverlay();
  }, 6000);
}
export function Overlays() {
  useSyncExternalStore((f) => (overlaySubs.add(f), () => overlaySubs.delete(f)), () => overlayV);
  const a = askState;
  const tst = toastState;
  return (
    <>
      {tst && (
        <div className="toast" role="status">
          <span>{tst.text}</span>
          {tst.undo && (
            <button
              className="btn"
              onClick={() => {
                tst.undo!();
                toastState = null;
                emitOverlay();
              }}
            >
              {t('Undo')}
            </button>
          )}
        </div>
      )}
      {a && (
        <div className="sheet-back ask-back" onClick={() => a.done(false)}>
          <div className="ask" role="alertdialog" aria-modal="true" aria-label={a.text} onClick={(e) => e.stopPropagation()}>
            <p>{a.text}</p>
            <div className="row">
              <button className="btn" onClick={() => a.done(false)}>{t('Cancel')}</button>
              <button className="btn primary danger" autoFocus onClick={() => a.done(true)}>{a.yes}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}

export function ContainerSelect(p: { value: string | null; onChange: (v: string | null) => void; exclude?: Set<string>; rootLabel?: string }) {
  const { containers } = useStore();
  const opts = containers
    .filter((c) => !p.exclude?.has(c.id))
    .map((c) => ({ id: c.id, path: containerPath(c.id, containers) }))
    .sort((a, b) => a.path.localeCompare(b.path));
  return (
    <select value={p.value ?? ''} onChange={(e) => p.onChange(e.target.value || null)}>
      <option value="">{p.rootLabel ?? t('No box')}</option>
      {opts.map((o) => (
        <option key={o.id} value={o.id}>
          {o.path}
        </option>
      ))}
    </select>
  );
}

export function CurrencySelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={t('Currency')}>
      {CURRENCIES.map((c) => (
        <option key={c}>{c}</option>
      ))}
    </select>
  );
}

/** Exact date, or a range when I'm not sure (e.g. "summer 2024"). */
export function DateField({ value, onChange }: { value: DateRange | null; onChange: (v: DateRange | null) => void }) {
  const [range, setRange] = useState(!!value && value.from !== value.to);
  const from = value?.from ?? '';
  const to = value?.to ?? '';
  return (
    <div className="field">
      <span className="field-label">{t('When I got it')}</span>
      <div className="seg">
        <button type="button" className={!range ? 'on' : ''} onClick={() => { setRange(false); if (from) onChange({ from, to: from }); }}>
          {t('Exact date')}
        </button>
        <button type="button" className={range ? 'on' : ''} onClick={() => setRange(true)}>
          Not sure (range)
        </button>
      </div>
      {!range ? (
        <input type="date" value={from} onChange={(e) => onChange(e.target.value ? { from: e.target.value, to: e.target.value } : null)} />
      ) : (
        <div className="row">
          <input type="date" aria-label={t('From')} value={from} onChange={(e) => onChange(e.target.value ? { from: e.target.value, to: to && to >= e.target.value ? to : e.target.value } : null)} />
          <span className="muted">{t('to')}</span>
          <input type="date" aria-label={t('To')} value={to} min={from} onChange={(e) => from && e.target.value && onChange({ from, to: e.target.value })} />
        </div>
      )}
    </div>
  );
}

/** A type of goods, drawn as a hang tag: pointed end, punched hole. Dashed until picked; picked ones are filled in. */
export function Tag({ children, color, on, small, onClick }: { children: ReactNode; color?: string; on?: boolean; small?: boolean; onClick?: () => void }) {
  const ref = useRef<HTMLElement>(null);
  const [w, setW] = useState(0);
  const [H, setH] = useState(0);
  const [pop, setPop] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      setW(el.offsetWidth);
      setH(el.offsetHeight);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  const h = small ? 22 : 30, p = small ? 8 : 11, r = small ? 5 : 8;
  const solid = on || small;
  const sw = solid ? 2 : 1.5, e = sw / 2;
  const d = `M0 ${e} H${w - r} Q${w - e} ${e} ${w - e} ${r} V${h - r} Q${w - e} ${h - e} ${w - r} ${h - e} H0 L${-p + e} ${h / 2} Z`;
  const shape = w > 0 && (
    <svg className="label-shape" width={w + p + 4} height={h + 4} viewBox={`${-p - 1} -1 ${w + p + 4} ${h + 4}`} style={{ left: -p - 1, top: Math.max(0, (H - h) / 2) - 1 }} aria-hidden>
      {on && <path d={d} transform="translate(2 2)" fill="var(--ink)" />}
      <path d={d} fill={solid ? color ?? 'var(--surface)' : 'none'} stroke="var(--ink)" strokeWidth={sw} strokeDasharray={solid ? undefined : '4 3'} strokeLinejoin="round" />
      <circle cx={-p / 4 + 0.5} cy={h / 2} r={small ? 2 : 2.8} fill="var(--surface)" stroke="var(--ink)" strokeWidth="1.5" />
    </svg>
  );
  if (onClick)
    return (
      <button ref={ref as React.RefObject<HTMLButtonElement>} type="button" className={`chip label ${on ? 'on' : ''} ${pop ? 'pop' : ''}`} aria-pressed={!!on} onClick={() => { setPop(true); setTimeout(() => setPop(false), 400); onClick(); }}>
        {shape}
        {children}
      </button>
    );
  return (
    <span ref={ref} className={`label ${small ? 'small' : ''}`}>
      {shape}
      {children}
    </span>
  );
}

