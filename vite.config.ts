import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon-v3.png', 'apple-touch-icon-v3.png', 'pwa-maskable-512x512-v3.png', 'creativos-logo.webp', 'shirt_baked.glb'],
      manifest: {
        name: 'Creativos Gift POS & T-Shirt',
        short_name: 'CG-POS',
        description: 'Punto de Venta Unificado para Creativos Gift POS y Creativos T-Shirt 3D',
        lang: 'es-HN',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#ffffff',
        theme_color: '#0f172a',
        icons: [
          { src: 'pwa-192x192-v3.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'pwa-512x512-v3.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'pwa-maskable-512x512-v3.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,svg,png,webp,ico,webmanifest,glb,wasm}'],
        globIgnores: ['mockups/**'],
        runtimeCaching: [
          {
            urlPattern: /\/mockups\//i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'mockup-assets-v6',
              expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 30 }
            }
          }
        ],
        navigateFallback: '/index.html',
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024
      }
    })
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) {
            return 'vendor-react';
          }
          if (id.includes('@firebase/firestore') || id.includes('firebase/firestore')) {
            return 'vendor-firestore';
          }
          if (id.includes('firebase') || id.includes('@firebase')) {
            return 'vendor-firebase';
          }
          if (id.includes('@supabase')) {
            return 'vendor-supabase';
          }
          if (id.includes('dexie')) {
            return 'vendor-dexie';
          }
          if (id.includes('recharts') || id.includes('/d3-')) {
            return 'vendor-charts';
          }
          if (id.includes('/motion/') || id.includes('framer-motion')) {
            return 'vendor-motion';
          }
          if (id.includes('jsbarcode')) {
            return 'vendor-barcode';
          }
          if (id.includes('lucide-react')) {
            return 'vendor-icons';
          }
        }
      }
    }
  }
});
