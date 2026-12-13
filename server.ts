import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import { createStripeRouter } from './server/stripeApi.ts';

const app = express();
const port = Number(process.env.PORT || 3000);
const distDir = path.resolve(process.cwd(), 'dist');

app.use('/api/stripe', createStripeRouter());
app.use(express.static(distDir));

app.get('*', (_req, res) => {
  res.sendFile(path.join(distDir, 'index.html'));
});

app.listen(port, '0.0.0.0', () => {
  console.log(`PakWay production server listening on http://localhost:${port}`);
});
