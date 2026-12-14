// Генерирует иконки приложения из логотипа FD (геометрия — как в src/lib/Logo.tsx, кадр 1080×1080).
//   node scripts/make-icons.mjs   (нужен Playwright с Chromium)
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');

const F = 'M278 395H497V464H360V515H489V581H360V686H278Z';
const D = 'M535 395H650C737 395 796 452 796 540C796 629 737 686 650 686H535ZM616 462V619H645C692 619 714 591 714 540C714 490 692 462 645 462Z';
// rx: скругление плашки; view: кадр (для обычной иконки буквы чуть крупнее, maskable — как в оригинале)
const svg = ({ rx, view }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7d67f"/><stop offset="0.5" stop-color="#d49c37"/><stop offset="1" stop-color="#b8842b"/></linearGradient></defs>
  <rect x="-200" y="-200" width="1480" height="1480" fill="url(#g)"/>
  <g fill="#0b0b0d"><path d="${F}"/><path d="${D}" fill-rule="evenodd"/><rect x="425" y="751" width="230" height="13" rx="6.5"/></g>
</svg>
`.replace('<rect x="-200"', rx ? `<clipPath id="c"><rect x="120" y="120" width="840" height="840" rx="${rx}"/></clipPath><rect clip-path="url(#c)" x="-200"` : '<rect x="-200"');

const dir = new URL('../public/icons/', import.meta.url);
const ICON = { rx: 190, view: '120 120 840 840' };
fs.writeFileSync(new URL('icon.svg', dir), svg(ICON));
const b = await chromium.launch();
const p = await b.newPage();
for (const [name, size, opts] of [
  ['icon-192.png', 192, ICON],
  ['icon-512.png', 512, ICON],
  ['icon-maskable-512.png', 512, { rx: 0, view: '0 0 1080 1080' }],
]) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<html><body style="margin:0">${svg(opts).replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await p.screenshot({ path: new URL(name, dir).pathname, omitBackground: true });
}
await b.close();
console.log('icons ok');
