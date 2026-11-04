import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  base: './', // Use relative paths for assets
  build: {
    outDir: '../html', // Direct output to html folder
    emptyOutDir: true, // Clear output directory before building
  }
})
