import { useEffect, useRef, useState } from 'react';
import { newItem, put, savePhoto } from './store';
import { ContainerSelect } from './ui';

/**
 * In-app camera. Frames are read straight from the camera stream into the app's own
 * database, so nothing lands in the phone's photo album. Stays open for many shots in a row;
 * each shot becomes an unsorted item to fill in (or have sorted) later.
 */
export function Camera({ containerId, onDone }: { containerId: string | null; onDone: (ids: string[]) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [target, setTarget] = useState(containerId);
  const [flash, setFlash] = useState(false);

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
    setIds((x) => [...x, item.id]);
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
        <span className="camera-label">Goes into</span>
        <ContainerSelect value={target} onChange={setTarget} rootLabel="No container yet" />
      </div>
      <div className="camera-view">
        {err ? <p className="camera-err">{err}</p> : <video ref={video} playsInline muted />}
        {flash && <div className="flash" />}
      </div>
      <div className="camera-bar">
        <label className="btn ghost on-dark">
          Files
          <input
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={async (e) => {
              for (const f of Array.from(e.target.files ?? [])) await add(f);
              e.target.value = '';
            }}
          />
        </label>
        <button className="shutter" aria-label="Take photo" onClick={shoot} disabled={!!err} />
        <button className="btn on-dark-solid" onClick={() => onDone(ids)}>
          {ids.length ? `Done (${ids.length})` : 'Close'}
        </button>
      </div>
    </div>
  );
}
