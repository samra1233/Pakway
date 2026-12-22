import fs from 'node:fs';
import path from 'node:path';
import express, { Request, Response, Router } from 'express';
import { getAuth } from 'firebase-admin/auth';
import { getApps, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId: string };
const projectId = process.env.GCLOUD_PROJECT || config.projectId;
const appName = 'pakway-admin-api-' + projectId;
const adminApp = getApps().find((app) => app.name === appName) ?? initializeApp({ projectId }, appName);
const adminAuth = getAuth(adminApp);
const databaseId = '(default)';
const store = getFirestore(adminApp, databaseId);
const authorizedAdminEmails = new Set(['samra20020413@gmail.com', 'samrarazzaq13@gmail.com']);

class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function requireAdmin(req: Request) {
  const token = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!token) throw new ApiError(401, 'Sign in with the authorized PakWay Admin account.');
  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(token);
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
    const message = error instanceof Error ? error.message : String(error);
    if (
      code === 'auth/id-token-expired' ||
      code === 'auth/id-token-revoked' ||
      code === 'auth/argument-error' ||
      code === 'auth/invalid-id-token' ||
      /id token.*expired|malformed|invalid.*signature|decoding firebase id token failed/i.test(message)
    ) {
      throw new ApiError(401, 'Your Admin session expired. Sign in again.');
    }
    throw new ApiError(
      503,
      'Admin server verification is unavailable on this runtime; falling back to Firestore Rules verification.'
    );
  }
  if (
    decoded.email_verified !== true ||
    !decoded.email ||
    !authorizedAdminEmails.has(decoded.email.toLowerCase())
  ) {
    throw new ApiError(403, 'This action requires an authorized PakWay Admin account.');
  }
  return decoded;
}

function targetUidFrom(req: Request) {
  const uid = String(req.params.uid || '').trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) throw new ApiError(400, 'Invalid user ID.');
  return uid;
}

function targetOrderIdFrom(req: Request) {
  const orderId = String(req.params.orderId || '').trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(orderId)) throw new ApiError(400, 'Invalid order ID.');
  return orderId;
}

function sendError(res: Response, error: unknown) {
  if (error instanceof ApiError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  console.error('Admin operation failed:', error instanceof Error ? error.message : String(error));
  res.status(500).json({ error: 'Could not complete this Admin operation.' });
}

export function createAdminRouter(): Router {
  const router = express.Router();

  router.post('/orders/:orderId/approve', async (req, res) => {
    try {
      await requireAdmin(req);
      const orderId = targetOrderIdFrom(req);
      const orderRef = store.doc(`orders/${orderId}`);
      const deliveryRef = store.doc(`orderDeliveries/${orderId}`);

      const result = await store.runTransaction(async (transaction) => {
        const [orderSnapshot, deliverySnapshot] = await Promise.all([
          transaction.get(orderRef),
          transaction.get(deliveryRef),
        ]);
        if (!orderSnapshot.exists) throw new ApiError(404, 'This sourcing request was not found.');

        const order = orderSnapshot.data()!;
        const alreadyApproved =
          order.status === 'Approved - Live in Rider Marketplace' &&
          order.marketplaceOpen === true &&
          order.destinationAddress === 'Private';
        if (!alreadyApproved && !['Pending Admin Review', 'Rejected by Admin'].includes(String(order.status))) {
          throw new ApiError(409, `This request cannot be approved from its current status (${String(order.status || 'unknown')}).`);
        }
        const assignedRider = order.assignedRiderUid ?? order.assignedRiderId;
        if (!alreadyApproved && assignedRider !== undefined && assignedRider !== null && assignedRider !== '') {
          throw new ApiError(409, 'This request already belongs to a Rider and cannot be reopened here.');
        }
        if (typeof order.buyerUid !== 'string' || !order.buyerUid) {
          throw new ApiError(409, 'This request has no linked Buyer account. Refresh the request and try again.');
        }

        const destinationAddress = typeof order.destinationAddress === 'string'
          ? order.destinationAddress.trim()
          : '';
        const deliveryDetails = order.deliveryDetails;
        const existingDelivery = deliverySnapshot.data();
        if (existingDelivery?.buyerUid && existingDelivery.buyerUid !== order.buyerUid) {
          throw new ApiError(409, 'The saved delivery sheet does not match this Buyer. Approval was stopped to protect the address.');
        }
        if (!deliverySnapshot.exists) {
          if (destinationAddress === 'Private' && !deliveryDetails) {
            throw new ApiError(409, 'The private delivery sheet is missing. The request cannot be opened to Riders until the Buyer address is restored.');
          }
          transaction.set(deliveryRef, {
            buyerUid: order.buyerUid,
            destinationAddress: destinationAddress && destinationAddress !== 'Private'
              ? destinationAddress.slice(0, 400)
              : 'International',
            ...(deliveryDetails && typeof deliveryDetails === 'object' ? { deliveryDetails } : {}),
          });
        }

        if (alreadyApproved) {
          if (order.deliveryDetails) {
            transaction.update(orderRef, {
              deliveryDetails: FieldValue.delete(),
              serverUpdatedAt: FieldValue.serverTimestamp(),
            });
          }
          return { approved: true, alreadyApproved: true };
        }

        transaction.update(orderRef, {
          destinationAddress: 'Private',
          deliveryDetails: FieldValue.delete(),
          status: 'Approved - Live in Rider Marketplace',
          marketplaceOpen: true,
          serverUpdatedAt: FieldValue.serverTimestamp(),
        });
        return { approved: true, alreadyApproved: false };
      });

      res.json(result);
    } catch (error) {
      if (error instanceof ApiError) {
        sendError(res, error);
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      console.error('Admin sourcing request approval failed:', message);
      if (/default credentials|could not load.*credential|app\/invalid-credential/i.test(message)) {
        res.status(503).json({ error: 'Firebase Admin credentials are missing on the server. Configure the server identity, then retry approval.' });
      } else if (/permission denied|PERMISSION_DENIED|Missing or insufficient permissions/i.test(message)) {
        res.status(503).json({ error: 'The server Admin identity cannot write to the default Firestore database. Grant it Firestore access, then retry approval.' });
      } else {
        res.status(500).json({ error: 'Could not approve this request. The Admin server could not save it to Firestore.' });
      }
    }
  });

  router.delete('/users/:uid', async (req, res) => {
    try {
      const admin = await requireAdmin(req);
      const uid = targetUidFrom(req);
      if (uid === admin.uid) throw new ApiError(400, 'You cannot delete the signed-in Admin account.');
      const ref = store.doc(`users/${uid}`);
      const target = await ref.get();
      if (!target.exists || !['buyer', 'rider'].includes(String(target.data()?.role))) {
        throw new ApiError(404, 'Buyer or Rider account was not found.');
      }

      // Remove authentication first. If profile cleanup fails, a retry can finish it safely.
      try {
        await adminAuth.deleteUser(uid);
      } catch (error) {
        if ((error as { code?: string })?.code !== 'auth/user-not-found') throw error;
      }
      await store.recursiveDelete(ref);
      res.json({ deleted: true });
    } catch (error) {
      sendError(res, error);
    }
  });

  return router;
}
