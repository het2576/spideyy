import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

// Fixtures are written in Asia/Kolkata and new databases take the machine's timezone, so the
// suite pins it to give the same results on every machine.
process.env.TZ = 'Asia/Kolkata'

export default defineConfig({
  resolve: {
    alias: {
      '@core': resolve('src/core'),
      '@db': resolve('src/db'),
      '@agent': resolve('src/agent')
    }
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globals: false
  }
})
