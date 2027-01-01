import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'node:path'
import { APP_NAME } from './src/config/app.js'
import { assertNoPrivilegedKey } from './src/cloud/readCloudConfig.js'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  assertNoPrivilegedKey(loadEnv(mode, import.meta.dirname, 'VITE_'))

  return {
    // Evaluated once per server start; seed mode uses it to wipe and reseed once
    // per `npm run dev:seed:fresh` (src/db/seed/index.ts).
    define: { __SEED_RUN_ID__: JSON.stringify(String(Date.now())) },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        // Let open workout windows keep their worker until the last client closes.
        registerType: 'prompt',
        // Precache the built app shell plus every vendored exercise image
        // (LG-004); the exercise JSON itself rides inside the JS bundle,
        // which globPatterns already covers via the js extension.
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}', 'exercises/**/*.jpg'],
          importScripts: ['rest-notification-sw.js'],
        },
        manifest: {
          name: APP_NAME,
          short_name: APP_NAME,
          display: 'standalone',
          orientation: 'portrait',
          theme_color: '#0075b3',
          background_color: '#ffffff',
          icons: [
            { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
            { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
            {
              src: 'pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
  }
})
