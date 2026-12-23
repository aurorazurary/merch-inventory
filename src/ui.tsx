import React, { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { containerPath } from './money';
import { photoUrl, saveSettings, useStore } from './store';
import { CURRENCIES, type DateRange } from './types';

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
  const mine = usePhotoUrl(useStore().settings.look.mascotId);
  if (mine) return <img className="mascot mine" src={mine} alt="" />;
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

export function Photo({ id, className = '', tint }: { id: string | null; className?: string; tint?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    setUrl(null);
    if (id) photoUrl(id).then((u) => on && setUrl(u));
    return () => {
      on = false;
    };
  }, [id]);
  if (url) return <img className={`photo ${className}`} src={url} alt="" />;
  return (
    <div className={`photo ph ${className}`} aria-hidden style={tint ? ({ '--ph': tint } as React.CSSProperties) : undefined}>
      <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <path d="M4 8.5 12 5l8 3.5v7L12 19l-8-3.5z" />
        <path d="M4 8.5 12 12l8-3.5M12 12v7" />
      </svg>
    </div>
  );
}

export function Sheet(p: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  return (
    <div className="sheet-back" onClick={p.onClose}>
      <div className={`sheet ${p.wide ? 'wide' : ''}`} role="dialog" aria-label={p.title} onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <h2>{p.title}</h2>
          <button className="btn ghost" onClick={p.onClose}>
            Close
          </button>
        </header>
        <div className="sheet-body">{p.children}</div>
        {p.footer && <footer className="sheet-foot">{p.footer}</footer>}
      </div>
    </div>
  );
}

/** Help text shows once with "Got it", then lives behind an (i). */
export function Help({ id, children }: { id: string; children: ReactNode }) {
  const { settings } = useStore();
  const [open, setOpen] = useState(false);
  const seen = settings.helpSeen[id];
  if (seen && !open)
    return (
      <button className="info" aria-label="Show help" onClick={() => setOpen(true)}>
        i
      </button>
    );
  return (
    <div className="help">
      <div>{children}</div>
      <button
        className="btn small"
        onClick={() => {
          setOpen(false);
          if (!seen) saveSettings({ helpSeen: { ...settings.helpSeen, [id]: true } });
        }}
      >
        Got it
      </button>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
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
      <option value="">{p.rootLabel ?? 'Not in a container yet'}</option>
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
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Currency">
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
      <span className="field-label">When I got it</span>
      <div className="seg">
        <button type="button" className={!range ? 'on' : ''} onClick={() => { setRange(false); if (from) onChange({ from, to: from }); }}>
          Exact date
        </button>
        <button type="button" className={range ? 'on' : ''} onClick={() => setRange(true)}>
          Not sure (range)
        </button>
      </div>
      {!range ? (
        <input type="date" value={from} onChange={(e) => onChange(e.target.value ? { from: e.target.value, to: e.target.value } : null)} />
      ) : (
        <div className="row">
          <input type="date" aria-label="From" value={from} onChange={(e) => onChange(e.target.value ? { from: e.target.value, to: to && to >= e.target.value ? to : e.target.value } : null)} />
          <span className="muted">to</span>
          <input type="date" aria-label="To" value={to} min={from} onChange={(e) => from && e.target.value && onChange({ from, to: e.target.value })} />
        </div>
      )}
      {range && <span className="hint">Totals use the average exchange rate over this range and are marked approximate.</span>}
    </div>
  );
}

/** A type of goods, drawn as a hang tag: pointed end, punched hole. Dashed until picked; picked ones are filled in. */
export function Tag({ children, color, on, small, onClick }: { children: ReactNode; color?: string; on?: boolean; small?: boolean; onClick?: () => void }) {
  const ref = useRef<HTMLElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.offsetWidth));
    ro.observe(el);
    setW(el.offsetWidth);
    return () => ro.disconnect();
  }, []);
  const h = small ? 22 : 30, p = small ? 8 : 11, r = small ? 5 : 8;
  const solid = on || small;
  const sw = solid ? 2 : 1.5, e = sw / 2;
  const d = `M0 ${e} H${w - r} Q${w - e} ${e} ${w - e} ${r} V${h - r} Q${w - e} ${h - e} ${w - r} ${h - e} H0 L${-p + e} ${h / 2} Z`;
  const shape = w > 0 && (
    <svg className="label-shape" width={w + p + 4} height={h + 4} viewBox={`${-p - 1} -1 ${w + p + 4} ${h + 4}`} style={{ left: -p - 1, top: -1 }} aria-hidden>
      {on && <path d={d} transform="translate(2 2)" fill="var(--ink)" />}
      <path d={d} fill={solid ? color ?? 'var(--surface)' : 'none'} stroke="var(--ink)" strokeWidth={sw} strokeDasharray={solid ? undefined : '4 3'} strokeLinejoin="round" />
      <circle cx={-p / 4 + 0.5} cy={h / 2} r={small ? 2 : 2.8} fill="var(--surface)" stroke="var(--ink)" strokeWidth="1.5" />
    </svg>
  );
  if (onClick)
    return (
      <button ref={ref as React.RefObject<HTMLButtonElement>} type="button" className={`chip label ${on ? 'on' : ''}`} aria-pressed={!!on} onClick={onClick}>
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

