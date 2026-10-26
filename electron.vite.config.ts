import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// Rollup knows nothing about .sql files, so the migrations are emitted next to the main bundle,
// which is where src/db/index.ts looks for them at runtime.
function copyMigrations(): Plugin {
  return {
    name: 'spidey:copy-migrations',
    generateBundle() {
      const dir = resolve(__dirname, 'src/db/migrations')
      for (const file of readdirSync(dir)) {
        if (!file.endsWith('.sql')) continue
        this.emitFile({
          type: 'asset',
          fileName: `migrations/${file}`,
          source: readFileSync(resolve(dir, file), 'utf8')
        })
      }
    }
  }
}

// The Kokoro voice worker runs as a plain Node script, so it is copied as is, not bundled.
function copyKokoroWorker(): Plugin {
  return {
    name: 'spidey:copy-kokoro-worker',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'kokoro-worker.mjs',
        source: readFileSync(resolve(__dirname, 'electron/kokoro-worker.mjs'), 'utf8')
      })
    }
  }
}

// The same for the prompt markdown (PRD 8.4 and 8.5), read at runtime by src/agent/prompts.ts.
function copyPrompts(): Plugin {
  return {
    name: 'spidey:copy-prompts',
    generateBundle() {
      const dir = resolve(__dirname, 'src/agent/prompts')
      for (const file of readdirSync(dir)) {
        if (!file.endsWith('.md')) continue
        this.emitFile({
          type: 'asset',
          fileName: `prompts/${file}`,
          source: readFileSync(resolve(dir, file), 'utf8')
        })
      }
    }
  }
}

// electron-vite maps the three targets to the PRD folder layout:
//   electron/     -> main process bundle (out/main)
//   electron/     -> preload bundle     (out/preload)
//   src/ui/       -> React renderer     (out/renderer)
//
// The main target also carries the dev scripts: seed-dev fills the database, spidey-dev calls one
// tool from the terminal. Both run under Electron so better-sqlite3 is loaded by the same runtime
// that will use it in production.
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin(), copyMigrations(), copyPrompts(), copyKokoroWorker()],
    resolve: {
      alias: {
        '@core': resolve('src/core'),
        '@db': resolve('src/db'),
        '@agent': resolve('src/agent')
      }
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'electron/main.ts'),
          'seed-dev': resolve(__dirname, 'scripts/seed-dev.ts'),
          'spidey-dev': resolve(__dirname, 'scripts/spidey-dev.ts'),
          'import-track': resolve(__dirname, 'scripts/import-track.ts'),
          'make-pet': resolve(__dirname, 'scripts/make-pet.ts'),
          // Personal, never committed or bundled: built only where the file exists.
          ...(existsSync(resolve(__dirname, 'scripts/personal/spiderman.ts'))
            ? { 'skin-spiderman': resolve(__dirname, 'scripts/personal/spiderman.ts') }
            : {})
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'electron/preload.ts') }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/ui'),
    resolve: {
      alias: {
        '@ui': resolve('src/ui'),
        '@core': resolve('src/core')
      }
    },
    plugins: [react()],
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/ui/index.html') }
      }
    }
  }
})
