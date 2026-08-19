import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: '/gymtracker/', // For subdirectory deployment
  server: {
    // Same-origin /api avoids CORS entirely (the axum backend sets no CORS
    // headers - it doesn't need to if nothing ever crosses origins). A
    // production reverse proxy should map /api the same way.
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
})
