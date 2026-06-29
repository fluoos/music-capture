import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { crx } from '@crxjs/vite-plugin'
import manifest from './manifest.config'

export default defineConfig({
  plugins: [
    vue(),
    crx({ manifest }),
  ],
  // Ensure .ts extensions resolve correctly in content scripts
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.vue'],
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      // Include the offscreen document HTML (not in manifest, created dynamically)
      input: {
        offscreen: 'src/offscreen/offscreen.html',
      },
      output: {
        // Keep content scripts self-contained
        manualChunks: undefined,
      },
    },
  },
})
