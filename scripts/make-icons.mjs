// Генерирует иконки приложения из логотипа FD (фигуры — как в src/lib/Logo.tsx).
//   node scripts/make-icons.mjs   (нужен Playwright с Chromium)
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');

const F = 'M105 150h70v180h-70zM175 150h80v56h-80zM175 220h60v50h-60z';
const D = 'M285 150H340A90 90 0 0 1 340 330H285zM355 212H360A28 28 0 0 1 360 268H355z';
const svg = ({ rx, scale }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f3cf6e"/><stop offset="1" stop-color="#c48a26"/></linearGradient></defs>
  <rect width="512" height="512" rx="${rx}" fill="url(#g)"/>
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256) translate(256 256) scale(1.12) translate(-268 -269)" fill="#141008">
    <path d="${F}"/><path d="${D}" fill-rule="evenodd"/>
    <rect x="208" y="372" width="120" height="16" rx="8"/>
  </g>
</svg>
`;

const dir = new URL('../public/icons/', import.meta.url);
fs.writeFileSync(new URL('icon.svg', dir), svg({ rx: 112, scale: 1 }));
const b = await chromium.launch();
const p = await b.newPage();
for (const [name, size, opts] of [
  ['icon-192.png', 192, { rx: 112, scale: 1 }],
  ['icon-512.png', 512, { rx: 112, scale: 1 }],
  ['icon-maskable-512.png', 512, { rx: 0, scale: 0.78 }],
]) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<html><body style="margin:0">${svg(opts).replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await p.screenshot({ path: new URL(name, dir).pathname, omitBackground: true });
}
await b.close();
console.log('icons ok');
