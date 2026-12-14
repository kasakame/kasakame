import react from '@vitejs/plugin-react'
import { createRequire } from 'node:module'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { defineConfig } from 'vitest/config'

const require = createRequire(import.meta.url)

// https://vitest.dev/config/
export default defineConfig({
  // Mirror vite.config.ts: keep one copy of the SDK's shared runtime deps.
  resolve: {
    dedupe: ['algosdk', '@algorandfoundation/algokit-utils', '@noble/hashes'],
    // Mirror vite.config.ts: pin the polyfill shim the plugin injects into the SDK's dist/ modules, which cannot resolve it.
    alias: {
      'vite-plugin-node-polyfills/shims/buffer': require.resolve('vite-plugin-node-polyfills/shims/buffer'),
    },
  },
  plugins: [
    react(),
    nodePolyfills({
      globals: {
        Buffer: true,
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.ts',
    env: {
      VITE_ALGOD_SERVER: 'http://localhost',
      VITE_ALGOD_PORT: '4001',
      VITE_ALGOD_TOKEN: 'a'.repeat(64),
      VITE_ALGOD_NETWORK: 'localnet',
      VITE_INDEXER_SERVER: 'http://localhost',
      VITE_INDEXER_PORT: '8980',
      VITE_INDEXER_TOKEN: 'a'.repeat(64),
      VITE_REGISTRY_APP_ID: '1001',
      VITE_VAULT_APP_ID: '2002',
      VITE_KMD_SERVER: 'http://localhost',
      VITE_KMD_PORT: '4002',
      VITE_KMD_TOKEN: 'a'.repeat(64),
      VITE_KMD_WALLET: 'unencrypted-default-wallet',
      VITE_KMD_PASSWORD: '',
    },
    coverage: {
      provider: 'v8',
      // 100% gate over app source; excluded files are shell, entry, types, fixtures, or manual tools, reason beside each.
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/App.tsx', // Shell that mounts Home and the providers.
        'src/features/account/index.ts', // Feature barrel that wires the lazy Account views.
        'src/features/campaigns/index.ts', // Feature barrel that wires the lazy campaign views.
        'src/main.tsx', // Vite entry that mounts the React root.
        'src/vite-env.d.ts', // Vite ambient type declarations.
        'src/interfaces/network.ts', // Type-only network config shapes.
        'src/test/**', // Shared test fixtures and setup.
        // Test files assert behavior and are not shipped source.
        'src/**/*.spec.ts',
        'src/**/*.spec.tsx',
        'src/**/*.test.ts',
        'src/**/*.test.tsx',
      ],
      reporter: ['text', 'json-summary'],
      thresholds: {
        lines: 100,
        branches: 100,
        functions: 100,
        statements: 100,
      },
    },
  },
})
