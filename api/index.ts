import express from 'express';
import { createAdminRouter } from '../server/adminApi.ts';
import { createStripeRouter } from '../server/stripeApi.ts';

const app = express();

app.use('/api/stripe', createStripeRouter());
app.use('/api/admin', express.json(), createAdminRouter());
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Unknown API route.' });
});

export default app;
