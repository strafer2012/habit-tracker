import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// База = имя репозитория на GitHub Pages
const base = process.env.VITE_BASE ?? '/habit-tracker/';

export default defineConfig({
  base,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/*.png', 'icons/*.svg'],
      manifest: {
        name: 'Привычки',
        short_name: 'Привычки',
        description: 'Трекер привычек: отметил, закрыл.',
        lang: 'ru',
        start_url: base,
        scope: base,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0b0b0d',
        theme_color: '#0b0b0d',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        globIgnores: ['**/*greek*', '**/*vietnamese*'],
        navigateFallback: `${base}index.html`,
        // запросы к Supabase не кешируем: данные хранятся в локальном кеше приложения
        runtimeCaching: [],
      },
    }),
  ],
  test: { include: ['tests/unit/**/*.test.ts'] },
});
