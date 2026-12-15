import { useEffect, useRef, useState, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from 'react';
import { Sheet } from '../../lib/ui';

const V = 280;        // размер окна кадрирования, px
const OUT = 96;       // размер итоговой аватарки
const MAX_ZOOM = 4;   // во сколько раз можно приблизить относительно «вписать»

interface View { s: number; x: number; y: number }

/** Выбор области фото для аватарки: перетаскивание, щипок двумя пальцами, ползунок, колесо мыши */
export function AvatarCropper({ file, onCancel, onSave }: {
  file: File; onCancel: () => void; onSave: (dataUrl: string) => Promise<void> | void;
}) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [view, setView] = useState<View>({ s: 1, x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      setImg(im);
      const s = Math.max(V / im.naturalWidth, V / im.naturalHeight);
      setView({ s, x: (V - im.naturalWidth * s) / 2, y: (V - im.naturalHeight * s) / 2 });
    };
    im.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const minS = img ? Math.max(V / img.naturalWidth, V / img.naturalHeight) : 1;

  function clamp(v: View): View {
    if (!img) return v;
    const s = Math.min(Math.max(v.s, minS), minS * MAX_ZOOM);
    const w = img.naturalWidth * s, h = img.naturalHeight * s;
    return { s, x: Math.min(0, Math.max(V - w, v.x)), y: Math.min(0, Math.max(V - h, v.y)) };
  }
  /** Масштаб вокруг точки (px, py) внутри окна */
  function zoomAt(v: View, ns: number, px = V / 2, py = V / 2): View {
    const k = Math.min(Math.max(ns, minS), minS * MAX_ZOOM) / v.s;
    return clamp({ s: v.s * k, x: px - (px - v.x) * k, y: py - (py - v.y) * k });
  }
  function local(e: { clientX: number; clientY: number }) {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function onDown(e: RPointerEvent) {
    (e.target as Element).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, local(e));
  }
  function onMove(e: RPointerEvent) {
    const ps = pointers.current;
    const prev = ps.get(e.pointerId);
    if (!prev) return;
    const cur = local(e);
    if (ps.size === 1) {
      setView((v) => clamp({ ...v, x: v.x + cur.x - prev.x, y: v.y + cur.y - prev.y }));
    } else if (ps.size === 2) {
      const other = [...ps.entries()].find(([id]) => id !== e.pointerId)![1];
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
      const d1 = Math.hypot(cur.x - other.x, cur.y - other.y);
      const mx = (cur.x + other.x) / 2, my = (cur.y + other.y) / 2;
      if (d0 > 0) setView((v) => zoomAt(v, v.s * (d1 / d0), mx, my));
    }
    ps.set(e.pointerId, cur);
  }
  function onUp(e: RPointerEvent) { pointers.current.delete(e.pointerId); }
  function onWheel(e: RWheelEvent) {
    const p = local(e);
    setView((v) => zoomAt(v, v.s * (e.deltaY < 0 ? 1.1 : 1 / 1.1), p.x, p.y));
  }

  async function save() {
    if (!img) return;
    setBusy(true);
    const c = document.createElement('canvas');
    c.width = OUT; c.height = OUT;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    const side = V / view.s;
    ctx.drawImage(img, -view.x / view.s, -view.y / view.s, side, side, 0, 0, OUT, OUT);
    let url = c.toDataURL('image/webp', 0.75);
    if (!url.startsWith('data:image/webp')) url = c.toDataURL('image/jpeg', 0.75);
    try { await onSave(url); } finally { setBusy(false); }
  }

  const zoom = img ? view.s / minS : 1;

  return (
    <Sheet open onClose={onCancel} title="Область для аватарки">
      <p className="text-sm text-muted mb-4">Двигай фото пальцем, увеличивай двумя пальцами или ползунком. В аватарку попадёт то, что внутри круга.</p>
      <div
        ref={box}
        className="relative mx-auto overflow-hidden rounded-2xl bg-surface2 select-none touch-none cursor-grab active:cursor-grabbing"
        style={{ width: V, height: V }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel}
        role="img" aria-label="Предпросмотр области аватарки"
      >
        {img && (
          <img src={img.src} alt="" draggable={false} className="absolute top-0 left-0 max-w-none pointer-events-none"
            style={{ width: img.naturalWidth * view.s, height: img.naturalHeight * view.s, transform: `translate(${view.x}px, ${view.y}px)` }} />
        )}
        {/* затемнение вокруг круга */}
        <div className="absolute inset-0 pointer-events-none rounded-full" style={{ boxShadow: '0 0 0 400px rgba(7,21,16,0.6)' }} />
        <div className="absolute inset-0 pointer-events-none rounded-full border-2 border-white/80" />
      </div>
      <label className="flex items-center gap-3 mt-5 mb-5">
        <span className="text-sm text-muted shrink-0">Масштаб</span>
        <input type="range" className="w-full accent-[rgb(var(--gold))] h-11" min={1} max={MAX_ZOOM} step={0.01} value={zoom}
          disabled={!img} onChange={(e) => setView((v) => zoomAt(v, minS * +e.target.value))} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <button className="btn-ghost" onClick={onCancel}>Отмена</button>
        <button className="btn-gold" disabled={!img || busy} onClick={save}>{busy ? 'Сохраняю…' : 'Сохранить'}</button>
      </div>
    </Sheet>
  );
}
