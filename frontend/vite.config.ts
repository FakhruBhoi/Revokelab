import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export default defineConfig(({ mode }) => {
  // The credentials live in RevokeLab/.env. Only the URL and anon key are
  // exposed to the browser; the service-role key never leaves the controller.
  const env = loadEnv(mode, projectRoot, '')

  return {
    plugins: [react(), tailwindcss()],
    envDir: projectRoot,
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(
        env.VITE_SUPABASE_URL || env.SUPABASE_URL || '',
      ),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(
        env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY || '',
      ),
      'import.meta.env.VITE_API_BASE': JSON.stringify(
        env.VITE_API_BASE || 'http://127.0.0.1:8000',
      ),
      'import.meta.env.VITE_WS_URL': JSON.stringify(
        env.VITE_WS_URL || 'ws://127.0.0.1:8000/ws/admin/telemetry',
      ),
    },
    server: {
      host: '127.0.0.1',
      port: 5173,
    },
    preview: {
      host: '127.0.0.1',
      port: 4173,
    },
  }
})
