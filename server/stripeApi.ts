import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express, { Request, Response, Router } from 'express';
import Stripe from 'stripe';
import {
  computeExpectedStripeCents,
  FirestoreOrderSnapshot,
  parseFirestoreOrderDocument,
  validateStripePaymentIntentConfirmation,
} from './stripeHelpers.ts';

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseAppletConfig(): FirebaseAppletConfig {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(cfgPath, 'utf8');
  return JSON.parse(raw) as FirebaseAppletConfig;
}

function getStripeKeys() {
  const publishableKey = (process.env.VITE_STRIPE_PUBLISHABLE_KEY || '').trim();
  const secretKey = (process.env.STRIPE_SECRET_KEY || '').trim();
  const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
  return { publishableKey, secretKey, webhookSecret };
}

function createStripeClient(): Stripe | null {
  const { secretKey } = getStripeKeys();
  if (!secretKey) return null;
  return new Stripe(secretKey);
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function verifyFirebaseBearerToken(
  authHeader: string | undefined,
  cfg: FirebaseAppletConfig
): Promise<{ uid: string; email: string; idToken: string }> {
  const match = authHeader?.match(/^Bearer\s+(.+)$/i);
  const idToken = match?.[1]?.trim();
  if (!idToken) {
    throw new HttpError(401, 'Sign in required before starting a Stripe payment.');
  }

  const emulatorHost = process.env.FIREBASE_AUTH_EMULATOR_HOST?.trim();
  const baseUrl = emulatorHost
    ? `http://${emulatorHost}/identitytoolkit.googleapis.com/v1`
    : 'https://identitytoolkit.googleapis.com/v1';
  const res = await fetch(
    `${baseUrl}/accounts:lookup?key=${encodeURIComponent(cfg.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    }
  );

  if (!res.ok) {
    throw new HttpError(401, 'Invalid or expired Firebase session. Please sign in again.');
  }

  const data = (await res.json()) as {
    users?: Array<{ localId?: string; email?: string }>;
  };
  const verified = data.users?.[0];
  if (!verified?.localId) {
    throw new HttpError(401, 'Unable to verify your Firebase account.');
  }

  return {
    uid: verified.localId,
    email: verified.email || '',
    idToken,
  };
}

async function fetchAuthorizedOrder(
  orderId: string,
  idToken: string,
  buyerUid: string,
  cfg: FirebaseAppletConfig
): Promise<{ order: FirestoreOrderSnapshot; expectedCents: number }> {
  const cleanOrderId = orderId.trim();
  if (!cleanOrderId || !/^[A-Za-z0-9_-]{2,128}$/.test(cleanOrderId)) {
    throw new HttpError(400, 'Invalid order ID.');
  }

  const databaseId = cfg.firestoreDatabaseId || '(default)';
  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST?.trim();
  const firestoreBase = emulatorHost
    ? `http://${emulatorHost}/v1`
    : 'https://firestore.googleapis.com/v1';
  const docUrl = `${firestoreBase}/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(databaseId)}/documents/orders/${encodeURIComponent(cleanOrderId)}`;

  const docRes = await fetch(docUrl, {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (docRes.status === 404) {
    throw new HttpError(404, `Order #${cleanOrderId} was not found.`);
  }
  if (docRes.status === 403 || docRes.status === 401) {
    throw new HttpError(403, 'You do not have permission to pay for this order.');
  }
  if (!docRes.ok) {
    throw new HttpError(502, 'Could not load order amount from Firestore.');
  }

  const docJson = (await docRes.json()) as { fields?: Record<string, unknown> };
  const order = parseFirestoreOrderDocument(cleanOrderId, docJson);
  if (!order) {
    throw new HttpError(404, `Order #${cleanOrderId} is empty or invalid.`);
  }

  try {
    const expectedCents = computeExpectedStripeCents(order, buyerUid);
    return { order, expectedCents };
  } catch (err) {
    throw new HttpError(400, err instanceof Error ? err.message : 'Invalid order state for payment.');
  }
}

export function createStripeRouter(): Router {
  const router = express.Router();
  const cfg = loadFirebaseAppletConfig();

  // Stripe Webhook MUST receive raw request body before JSON parsing
  router.post(
    '/webhook',
    express.raw({ type: 'application/json' }),
    (req: Request, res: Response) => {
      const stripe = createStripeClient();
      const { webhookSecret } = getStripeKeys();
      if (!stripe) {
        res.status(503).json({ error: 'Stripe server key is not configured.' });
        return;
      }

      const signature = req.headers['stripe-signature'];
      if (webhookSecret) {
        if (!signature || typeof signature !== 'string') {
          res.status(400).json({ error: 'Missing Stripe-Signature header.' });
          return;
        }
        try {
          const event = stripe.webhooks.constructEvent(req.body as Buffer, signature, webhookSecret);
          res.json({ received: true, eventType: event.type });
          return;
        } catch (err) {
          res.status(400).json({
            error: err instanceof Error ? err.message : 'Invalid Stripe webhook signature.',
          });
          return;
        }
      }

      res.json({ received: true, note: 'Webhook received without STRIPE_WEBHOOK_SECRET validation.' });
    }
  );

  router.use(express.json({ limit: '1mb' }));

  router.get('/config', (_req: Request, res: Response) => {
    const { publishableKey, secretKey } = getStripeKeys();
    res.json({
      enabled: Boolean(publishableKey && secretKey),
      publishableKey: publishableKey || null,
    });
  });

  router.post('/create-payment-intent', async (req: Request, res: Response) => {
    try {
      const stripe = createStripeClient();
      if (!stripe) {
        throw new HttpError(503, 'Stripe Secret Key is missing on the server.');
      }

      const { uid, email, idToken } = await verifyFirebaseBearerToken(
        req.headers.authorization,
        cfg
      );
      const orderId = String((req.body as { orderId?: string })?.orderId || '').trim();
      const { order, expectedCents } = await fetchAuthorizedOrder(orderId, idToken, uid, cfg);

      const paymentIntent = await stripe.paymentIntents.create({
        amount: expectedCents,
        currency: 'usd',
        automatic_payment_methods: { enabled: true },
        description: `PakWay Sourcing Escrow · Order #${order.id} (${order.title})`,
        receipt_email: email || undefined,
        metadata: {
          orderId: order.id,
          buyerUid: uid,
          assignedRiderUid: order.assignedRiderUid,
          platform: 'PakWay',
        },
      });

      res.json({
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
        amountCents: expectedCents,
        currency: 'usd',
        orderId: order.id,
      });
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      const message =
        err instanceof Error ? err.message : 'Failed to initialize Stripe PaymentIntent.';
      res.status(status).json({ error: message });
    }
  });

  router.post('/confirm-payment', async (req: Request, res: Response) => {
    try {
      const stripe = createStripeClient();
      if (!stripe) {
        throw new HttpError(503, 'Stripe Secret Key is missing on the server.');
      }

      const { uid, idToken } = await verifyFirebaseBearerToken(
        req.headers.authorization,
        cfg
      );
      const body = req.body as { orderId?: string; paymentIntentId?: string };
      const orderId = String(body?.orderId || '').trim();
      const paymentIntentId = String(body?.paymentIntentId || '').trim();

      if (!paymentIntentId || !paymentIntentId.startsWith('pi_')) {
        throw new HttpError(400, 'Invalid Stripe PaymentIntent ID.');
      }

      const { expectedCents } = await fetchAuthorizedOrder(orderId, idToken, uid, cfg);
      const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
        expand: ['latest_charge'],
      });

      validateStripePaymentIntentConfirmation({
        paymentIntent: {
          id: paymentIntent.id,
          status: paymentIntent.status,
          amount_received: paymentIntent.amount_received,
          amount: paymentIntent.amount,
          currency: paymentIntent.currency,
          metadata: paymentIntent.metadata as Record<string, string>,
        },
        orderId,
        buyerUid: uid,
        expectedCents,
      });

      const latestCharge =
        paymentIntent.latest_charge && typeof paymentIntent.latest_charge !== 'string'
          ? paymentIntent.latest_charge
          : null;
      const cardDetails = latestCharge?.payment_method_details?.card;

      res.json({
        verified: true,
        paymentIntentId: paymentIntent.id,
        status: paymentIntent.status,
        amountReceivedUSD: Number(((paymentIntent.amount_received || expectedCents) / 100).toFixed(2)),
        cardBrand: cardDetails?.brand ? cardDetails.brand.toUpperCase() : 'CARD',
        cardLast4: cardDetails?.last4 || '****',
        receiptUrl: latestCharge?.receipt_url || undefined,
        paidAt: new Date().toISOString(),
      });
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 400;
      const message =
        err instanceof Error ? err.message : 'Failed to verify Stripe payment.';
      res.status(status).json({ error: message });
    }
  });

  return router;
}
