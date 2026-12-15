// Праздник за идеальный день: конфетти на canvas без внешних библиотек (~3 с).
// Если в системе включено «уменьшить движение» — конфетти не показываем.

const COLORS = ['#f6d27a', '#d9a640', '#d29a32', '#e8c063', '#6fcf97', '#d4e3da', '#ffffff'];

interface Piece {
  x: number; y: number; vx: number; vy: number;
  w: number; h: number; rot: number; vr: number;
  color: string; shape: 'rect' | 'circle'; wobble: number;
}

export function prefersReducedMotion(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function fireConfetti(duration = 3000) {
  if (prefersReducedMotion()) return;
  document.getElementById('confetti')?.remove();
  const canvas = document.createElement('canvas');
  canvas.id = 'confetti';
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: '70' });
  document.body.appendChild(canvas);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = window.innerWidth;
  const H = window.innerHeight;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);

  const pieces: Piece[] = [];
  const burst = (x: number, y: number, n: number, angle: number, spread: number, speed: number) => {
    for (let i = 0; i < n; i++) {
      const a = angle + (Math.random() - 0.5) * spread;
      const v = speed * (0.55 + Math.random() * 0.6);
      pieces.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        w: 6 + Math.random() * 6, h: 8 + Math.random() * 8,
        rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3,
        color: COLORS[(Math.random() * COLORS.length) | 0],
        shape: Math.random() < 0.25 ? 'circle' : 'rect',
        wobble: Math.random() * Math.PI * 2,
      });
    }
  };
  const k = Math.min(1.4, Math.max(0.8, W / 400));
  // два залпа из нижних углов и один сверху по центру
  burst(0, H * 0.85, 70, -Math.PI / 3, 0.7, 17 * k);
  burst(W, H * 0.85, 70, (-2 * Math.PI) / 3, 0.7, 17 * k);
  setTimeout(() => burst(W / 2, H * 0.3, 60, -Math.PI / 2, Math.PI * 1.6, 10 * k), 250);

  const start = performance.now();
  let last = start;
  const frame = (now: number) => {
    const dt = Math.min(2, (now - last) / 16.7);
    last = now;
    const t = now - start;
    ctx.clearRect(0, 0, W, H);
    const fade = t > duration - 600 ? Math.max(0, (duration - t) / 600) : 1;
    for (const p of pieces) {
      p.vy += 0.35 * dt;            // гравитация
      p.vx *= 0.985; p.vy *= 0.985; // сопротивление воздуха
      p.wobble += 0.12 * dt;
      p.x += (p.vx + Math.sin(p.wobble) * 0.6) * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.shape === 'circle') {
        ctx.beginPath(); ctx.arc(0, 0, p.w / 2, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.scale(1, Math.cos(p.wobble)); // эффект переворачивания бумажки
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
      ctx.restore();
    }
    if (t < duration) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
  if (navigator.vibrate) navigator.vibrate([30, 60, 30, 60, 80]);
}
