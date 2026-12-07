import { useCallback, useEffect, useRef, useState } from 'react';
import { subjectMask, trimToContent } from './cutout';
import { Help, Sheet } from './ui';

type Tool = 'erase' | 'restore';

/**
 * Lets me keep only part of a picture: "Keep main object" selects it automatically,
 * and the brush fixes whatever the automatic selection got wrong.
 */
export function CutoutEditor({ file, onSave, onClose }: { file: Blob; onSave: (png: Blob) => void; onClose: () => void }) {
  const view = useRef<HTMLCanvasElement>(null);
  const src = useRef<HTMLCanvasElement | null>(null);
  const mask = useRef<HTMLCanvasElement | null>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [tool, setTool] = useState<Tool>('erase');
  const [brush, setBrush] = useState(26);

  const redraw = useCallback(() => {
    const v = view.current, s = src.current, m = mask.current;
    if (!v || !s || !m) return;
    const c = v.getContext('2d')!;
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, v.width, v.height);
    c.drawImage(s, 0, 0);
    c.globalCompositeOperation = 'destination-in';
    c.drawImage(m, 0, 0);
    c.globalCompositeOperation = 'source-over';
  }, []);

  const wholePicture = useCallback(() => {
    const m = mask.current;
    if (!m) return;
    const c = m.getContext('2d')!;
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#fff';
    c.fillRect(0, 0, m.width, m.height);
    redraw();
  }, [redraw]);

  useEffect(() => {
    let on = true;
    createImageBitmap(file)
      .then((bmp) => {
        if (!on || !view.current) return;
        const k = Math.min(1, 768 / Math.max(bmp.width, bmp.height));
        const w = Math.max(1, Math.round(bmp.width * k));
        const h = Math.max(1, Math.round(bmp.height * k));
        const make = () => Object.assign(document.createElement('canvas'), { width: w, height: h });
        src.current = make();
        src.current.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
        mask.current = make();
        view.current.width = w;
        view.current.height = h;
        wholePicture();
        setReady(true);
      })
      .catch(() => setStatus("This file couldn't be opened as a picture."));
    return () => {
      on = false;
    };
  }, [file, wholePicture]);

  async function smart() {
    if (!src.current) return;
    setBusy(true);
    setStatus('Finding the main object…');
    try {
      mask.current = await subjectMask(src.current, setStatus);
      redraw();
      setStatus('Kept the main object. Use the brush to fix any edges.');
    } catch {
      setStatus("Smart select couldn't start. It needs internet the first time. You can still use the brush.");
    }
    setBusy(false);
  }

  function paint(e: React.PointerEvent<HTMLCanvasElement>) {
    const v = view.current, m = mask.current;
    if (!v || !m || busy) return;
    const r = v.getBoundingClientRect();
    const k = v.width / r.width;
    const p = { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k };
    const c = m.getContext('2d')!;
    c.globalCompositeOperation = tool === 'erase' ? 'destination-out' : 'source-over';
    c.strokeStyle = '#fff';
    c.lineWidth = brush * k;
    c.lineCap = c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(last.current?.x ?? p.x, last.current?.y ?? p.y);
    c.lineTo(p.x + 0.01, p.y + 0.01);
    c.stroke();
    last.current = p;
    redraw();
  }

  function save() {
    const out = view.current && trimToContent(view.current);
    if (!out) return setStatus('Nothing is left of the picture. Restore some of it first.');
    // Stickers are small on screen, so 512 px on the long side is plenty.
    const k = Math.min(1, 512 / Math.max(out.width, out.height));
    const small = Object.assign(document.createElement('canvas'), { width: Math.round(out.width * k), height: Math.round(out.height * k) });
    small.getContext('2d')!.drawImage(out, 0, 0, small.width, small.height);
    small.toBlob((b) => b && onSave(b), 'image/png');
  }

  return (
    <Sheet
      title="Choose what to keep"
      onClose={onClose}
      footer={
        <button className="btn primary grow" onClick={save} disabled={!ready || busy}>
          Use this
        </button>
      }
    >
      <Help id="cutout">
        "Keep main object" finds the main thing in your picture and removes the rest. If it misses a bit, paint with Erase or Restore to fix it. Your picture
        stays on this device.
      </Help>
      <div className="row wrap">
        <button className="btn primary" onClick={smart} disabled={!ready || busy}>
          {busy ? 'Working…' : 'Keep main object'}
        </button>
        <button className="btn" onClick={() => { wholePicture(); setStatus(''); }} disabled={!ready || busy}>
          Whole picture
        </button>
      </div>
      <p className="muted status" role="status">{status}</p>
      <div className="cutout-stage">
        <canvas
          ref={view}
          className="cutout-canvas"
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); last.current = null; paint(e); }}
          onPointerMove={(e) => e.buttons > 0 && paint(e)}
          onPointerUp={() => (last.current = null)}
          onPointerCancel={() => (last.current = null)}
        />
      </div>
      <div className="row wrap top-gap">
        <div className="seg">
          <button type="button" className={tool === 'erase' ? 'on' : ''} onClick={() => setTool('erase')}>
            Erase
          </button>
          <button type="button" className={tool === 'restore' ? 'on' : ''} onClick={() => setTool('restore')}>
            Restore
          </button>
        </div>
        <label className="row grow slider">
          <span className="muted">Brush</span>
          <input type="range" min="8" max="70" value={brush} onChange={(e) => setBrush(Number(e.target.value))} />
        </label>
      </div>
    </Sheet>
  );
}
