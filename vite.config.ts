import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json' with { type: 'json' };

// База = имя репозитория на GitHub Pages
const base = process.env.VITE_BASE ?? '/habit-tracker/';

export default defineConfig({
  base,
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Формула Дисциплины — трекер привычек',
        short_name: 'Формула',
        description: 'Трекер привычек «Формулы Дисциплины»: отметил, закрыл.',
        lang: 'ru',
        start_url: base,
        scope: base,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0b2a1f',
        theme_color: '#0b2a1f',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      // иконки уже попадают в кеш по globPatterns — без дублей (includeAssets не нужен)
      includeManifestIcons: false,
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // в офлайн-кеш — только латиница и кириллица; редкие наборы (ext, греческий, вьетнамский)
        // браузер скачает сам, если встретит такие символы (−110 КБ при установке и обновлениях шрифта)
        globIgnores: ['**/*greek*', '**/*vietnamese*', '**/*-ext-*'],
        navigateFallback: `${base}index.html`,
        // пуш-напоминания: показ уведомлений и кнопки «Сделал» / «Через час» (public/push-sw.js)
        importScripts: ['push-sw.js'],
        // запросы к Supabase не кешируем: данные хранятся в локальном кеше приложения
        runtimeCaching: [
          { urlPattern: /\.woff2$/, handler: 'CacheFirst', options: { cacheName: 'fonts', expiration: { maxEntries: 10 } } },
        ],
      },
    }),
  ],
  test: { include: ['tests/unit/**/*.test.ts'] },
});
