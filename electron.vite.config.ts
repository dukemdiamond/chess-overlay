import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

const alias = { '@shared': resolve(__dirname, 'src/shared') }

export default defineConfig({
  main: {
    resolve: { alias },
    // Only packages under `dependencies` stay external and get copied into app.asar. The runtime
    // packages (Anthropic SDK, chess.js, zod) are devDependencies so they are bundled into
    // out/main instead, which keeps ~25 MB of node_modules out of the app.
    build: { externalizeDeps: true }
  },
  preload: {
    resolve: { alias },
    build: {
      externalizeDeps: true,
      rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } }
    }
  },
  renderer: {
    resolve: { alias },
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          analyzer: resolve(__dirname, 'src/renderer/analyzer.html'),
          overlay: resolve(__dirname, 'src/renderer/overlay.html'),
          panel: resolve(__dirname, 'src/renderer/panel.html'),
          bar: resolve(__dirname, 'src/renderer/bar.html'),
          capture: resolve(__dirname, 'src/renderer/capture.html')
        }
      }
    }
  }
})
