import { resolve } from 'node:path'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { offlineShell } from './build/offlineShell.js'

export default defineConfig(({ mode }) => {
  const { PORT = '5000' } = loadEnv(mode, resolve(import.meta.dirname, '..'), 'PORT')

  return {
    plugins: [react(), tailwindcss(), offlineShell()],
    server: {
      host: '0.0.0.0',
      port: 3000,
      strictPort: true,
      proxy: {
        '/ws': { target: `ws://127.0.0.1:${PORT}`, ws: true },
        '/api': `http://127.0.0.1:${PORT}`,
      },
    },
  }
})
