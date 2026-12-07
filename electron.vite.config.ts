import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

const speechExternals = ['onnxruntime-node', 'onnxruntime-common']

export default defineConfig({
  main: {
    // These parsers are ESM-only; bundle them so main-process CJS receives usable plugins.
    plugins: [externalizeDepsPlugin({ exclude: ['unified', 'remark-parse', 'remark-gfm'] }), {
      name: 'mac-native-window-state',
      // Run after Vite clears/writes out/main, including development rebuilds.
      writeBundle() {
        if (process.platform === 'darwin') execFileSync(process.execPath, [resolve('scripts/build-mac-window-state.mjs')], { stdio: 'inherit' })
      }
    }],
    build: {
      rollupOptions: {
        external: speechExternals,
        input: {
          index: resolve('src/main/index.ts'),
          'kokoro-runtime': resolve('src/main/kokoro-runtime.ts'),
          'speech-worker': resolve('src/main/speech-worker.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    server: {
      port: 5273,
      strictPort: true
    },
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    },
    plugins: [react()]
  }
})
