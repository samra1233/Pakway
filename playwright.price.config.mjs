import { defineConfig } from '@playwright/test';

export default defineConfig({
  testMatch: 'rider-price.emulator.spec.mjs',
  timeout: 60000,
  use: { channel: 'chrome', baseURL: 'http://127.0.0.1:3001' },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 3001 --strictPort --bypass-lock',
    url: 'http://127.0.0.1:3001',
    env: { VITE_PAKWAY_E2E_EMULATORS: 'true' },
    timeout: 30000,
  },
});
