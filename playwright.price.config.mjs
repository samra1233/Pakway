import { defineConfig } from '@playwright/test';

export default defineConfig({
  testMatch: ['rider-price.emulator.spec.mjs','functional.emulator.spec.mjs'],
  workers: 1,
  outputDir: 'test-results/emulator',
  timeout: 60000,
  use: { channel: 'chrome', baseURL: 'http://127.0.0.1:3001' },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 3001 --strictPort --bypass-lock',
    url: 'http://127.0.0.1:3001',
    reuseExistingServer: process.env.PAKWAY_REUSE_EMULATOR_APP === '1',
    env: { VITE_PAKWAY_E2E_EMULATORS: 'true', FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099', GCLOUD_PROJECT: 'demo-pakway' },
    timeout: 30000,
  },
});
