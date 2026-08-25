import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Deploy path - keep in sync with the nginx location block and
// src/api/restClient.ts's BASE (which reads this back via
// import.meta.env.BASE_URL so it doesn't need its own copy).
const base = '/gymtracker_v2/'

export default defineConfig({
  plugins: [react()],
  base,
  server: {
    // Same-origin <base>api avoids CORS entirely (the axum backend sets no
    // CORS headers - it doesn't need to if nothing ever crosses origins). A
    // production reverse proxy should map <base>api the same way.
    proxy: {
      [`${base}api`]: {
        target: 'http://localhost:3000',
        changeOrigin: true,
        rewrite: (path) => path.replace(new RegExp(`^${base}api`), ''),
      },
    },
  },
})
