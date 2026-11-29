import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Forward API calls to the Express server so no database access happens in the browser.
    proxy: { '/api': 'http://127.0.0.1:4000' },
  },
})
