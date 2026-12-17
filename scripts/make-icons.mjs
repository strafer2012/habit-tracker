// Генерирует иконки приложения из знака «Опоры» — колонны (геометрия — как в src/lib/Logo.tsx, кадр 100×100).
//   node scripts/make-icons.mjs && python3 scripts/compress-icons.py   (нужен Playwright с Chromium)
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');

const COLUMN = (fill) => `<g fill="${fill}">
    <rect x="22" y="16.5" width="56" height="8" rx="2"/>
    <path d="M27 24.5H73Q67.75 33.25 62 34H38Q32.25 33.25 27 24.5Z"/>
    <path d="M38 35H62L64.75 77.5H35.25Z"/>
    <rect x="27" y="78.5" width="46" height="5" rx="1.75"/>
    <rect x="20.5" y="84.5" width="59" height="5.5" rx="1.75"/>
  </g>`;
const GOLD = '<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7d67f"/><stop offset="0.5" stop-color="#d49c37"/><stop offset="1" stop-color="#b8842b"/></linearGradient>';

// Обычная иконка: скруглённая золотая плашка
const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <defs>${GOLD}</defs>
  <rect width="100" height="100" rx="23" fill="url(#g)"/>
  ${COLUMN('#0b0b0d')}
</svg>
`;
// Maskable: фон на весь кадр, колонна в безопасной зоне (Android сам обрежет в круг/сквиркл)
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <defs>${GOLD}</defs>
  <rect width="100" height="100" fill="url(#g)"/>
  <g transform="translate(50 52) scale(0.72) translate(-50 -53)">${COLUMN('#0b0b0d')}</g>
</svg>
`;
// Тёмный вариант (золотая колонна на изумруде) — для экрана загрузки
const dark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <defs>
    <clipPath id="c"><rect width="100" height="100" rx="23"/></clipPath>
    <radialGradient id="bge" cx="0.5" cy="0.3" r="0.8"><stop offset="0" stop-color="#14503a"/><stop offset="0.58" stop-color="#0b2a1f"/><stop offset="1" stop-color="#071510"/></radialGradient>
    <radialGradient id="glow" cx="0.72" cy="0.2" r="0.55"><stop offset="0" stop-color="#4a3a1a" stop-opacity="0.6"/><stop offset="1" stop-color="#0b2a1f" stop-opacity="0"/></radialGradient>
    <linearGradient id="lt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f2d07c"/><stop offset="1" stop-color="#d4a03c"/></linearGradient>
  </defs>
  <g clip-path="url(#c)">
    <rect width="100" height="100" fill="url(#bge)"/>
    <rect width="100" height="100" fill="url(#glow)"/>
  </g>
  <rect x="0.1" y="0.1" width="99.8" height="99.8" rx="22.9" fill="none" stroke="#d9a640" stroke-opacity="0.25" stroke-width="0.25"/>
  ${COLUMN('url(#lt)')}
</svg>
`;
// Значок в строке состояния Android: только силуэт (белый на прозрачном)
const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="10 8 80 86">${COLUMN('#ffffff')}</svg>`;

const dir = new URL('../public/icons/', import.meta.url);
fs.writeFileSync(new URL('icon.svg', dir), icon);
fs.writeFileSync(new URL('logo-dark.svg', dir), dark);

const b = await chromium.launch();
const p = await b.newPage();
for (const [name, size, svg] of [
  ['icon-192.png', 192, icon],
  ['icon-512.png', 512, icon],
  ['icon-maskable-512.png', 512, maskable],
  ['badge-96.png', 96, badge],
]) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await p.screenshot({ path: new URL(name, dir).pathname, omitBackground: true });
}
await b.close();
console.log('icons ok');
