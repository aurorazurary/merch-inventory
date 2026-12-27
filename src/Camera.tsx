import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { newItem, put, remove, savePhoto } from './store';
import { ContainerSelect, useBack } from './ui';

/**
 * In-app camera. Frames are read straight from the camera stream into the app's own
 * database, so nothing lands in the phone's photo album. Stays open for many shots in a row;
 * each shot becomes an unsorted item to fill in (or have sorted) later.
 */
export function Camera({ containerId, onDone }: { containerId: string | null; onDone: (ids: string[]) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState('');
  const [shots, setShots] = useState<{ id: string; url: string }[]>([]);
  const ids = shots.map((x) => x.id);
  const [target, setTarget] = useState(containerId);
  const [flash, setFlash] = useState(false);
  useBack(() => onDone(ids));

  useEffect(() => {
    let stream: MediaStream | undefined;
    let off = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      setErr('This browser has no camera access here (it needs https or localhost).');
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then((s) => {
        if (off) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          video.current.play().catch(() => {});
        }
      })
      .catch(() => setErr('Could not open the camera. Check the camera permission, or pick image files instead.'));
    return () => {
      off = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function add(blob: Blob) {
    const photoId = await savePhoto(blob);
    const item = await put('items', newItem({ photoId, containerId: target }));
    setShots((x) => [...x, { id: item.id, url: URL.createObjectURL(blob) }]);
  }

  async function drop(id: string) {
    await remove('items', id);
    setShots((x) => x.filter((sh) => sh.id !== id));
  }

  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    for (const f of Array.from(input.files ?? [])) await add(f);
    input.value = '';
  }

  function shoot() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    setFlash(true);
    setTimeout(() => setFlash(false), 120);
    c.toBlob((b) => b && add(b), 'image/jpeg', 0.9);
  }

  return (
    <div className="camera">
      <div className="camera-top">
        <span className="camera-label">Box</span>
        <ContainerSelect value={target} onChange={setTarget} rootLabel="No box" />
      </div>
      <div className="camera-view">
        {err ? <p className="camera-err">{err}</p> : <video ref={video} playsInline muted />}
        {flash && <div className="flash" />}
      </div>
      {shots.length > 0 && (
        <div className="camera-shots">
          {[...shots].reverse().map((sh) => (
            <div key={sh.id} className="camera-shot">
              <img src={sh.url} alt="" />
              <button aria-label="Remove" onClick={() => drop(sh.id)}>×</button>
            </div>
          ))}
        </div>
      )}
      <div className="camera-bar">
        <div className="camera-pick">
          {/* `capture` opens the phone's own camera app; the shot comes straight back here. */}
          <label className="btn ghost on-dark">
            Phone camera
            <input type="file" accept="image/*" capture="environment" hidden onChange={pick} />
          </label>
          <label className="btn ghost on-dark">
            Files
            <input type="file" accept="image/*" multiple hidden onChange={pick} />
          </label>
        </div>
        <button className="shutter" aria-label="Take photo" onClick={shoot} disabled={!!err} />
        <button className="btn on-dark-solid" onClick={() => onDone(ids)}>
          {ids.length ? `Done (${ids.length})` : 'Close'}
        </button>
      </div>
    </div>
  );
}
