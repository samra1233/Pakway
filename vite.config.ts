import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import express from 'express';
import path from 'path';
import {defineConfig, Plugin} from 'vite';
import {createAdminRouter} from './server/adminApi.ts';
import {createStripeRouter} from './server/stripeApi.ts';

function pakwayStripeDevPlugin(): Plugin {
  const stripeApp = express();
  stripeApp.use(createStripeRouter());
  const adminApp = express();
  adminApp.use(express.json());
  adminApp.use(createAdminRouter());

  return {
    name: 'pakway-stripe-dev-middleware',
    configureServer(server) {
      server.middlewares.use('/api/stripe', (req, res, next) => {
        stripeApp(
          req as unknown as express.Request,
          res as unknown as express.Response,
          next
        );
      });
      server.middlewares.use('/api/admin', (req, res, next) => {
        adminApp(
          req as unknown as express.Request,
          res as unknown as express.Response,
          next
        );
      });
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), pakwayStripeDevPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
