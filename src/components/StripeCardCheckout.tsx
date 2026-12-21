import React, { useEffect, useMemo, useState } from 'react';
import { loadStripe, Stripe } from '@stripe/stripe-js';
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from '@stripe/react-stripe-js';
import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  Lock,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { auth } from '../firebase.ts';

export interface StripeConfirmedMeta {
  paymentIntentId: string;
  paymentStatus: string;
  amountReceivedUSD: number;
  cardBrand: string;
  cardLast4: string;
  receiptUrl?: string;
  paidAt: string;
}

interface StripeCardCheckoutProps {
  orderId: string;
  orderTitle: string;
  amountUSD: number;
  onPaymentVerified: (
    meta: StripeConfirmedMeta
  ) => Promise<void>;
}

let cachedPublishableKey: string | null = null;
let cachedStripePromise: Promise<Stripe | null> | null = null;

function getStripeLoader(publishableKey: string): Promise<Stripe | null> {
  if (!cachedStripePromise || cachedPublishableKey !== publishableKey) {
    cachedPublishableKey = publishableKey;
    cachedStripePromise = loadStripe(publishableKey);
  }
  return cachedStripePromise;
}

interface InnerPaymentFormProps {
  orderId: string;
  orderTitle: string;
  amountUSD: number;
  paymentIntentId: string;
  onPaymentVerified: (
    meta: StripeConfirmedMeta
  ) => Promise<void>;
}

const InnerStripePaymentForm: React.FC<InnerPaymentFormProps> = ({
  orderId,
  orderTitle,
  amountUSD,
  paymentIntentId,
  onPaymentVerified,
}) => {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handlePaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements || submitting) return;

    const currentUser = auth.currentUser;
    if (!currentUser) {
      setErrorMsg('Please sign in again before completing card checkout.');
      return;
    }

    setSubmitting(true);
    setErrorMsg('');

    try {
      const result = await stripe.confirmPayment({
        elements,
        redirect: 'if_required',
        confirmParams: {
          return_url: window.location.href,
        },
      });

      if (result.error) {
        setErrorMsg(
          result.error.message || 'Card payment failed. Please check card details.'
        );
        return;
      }

      const pi = result.paymentIntent;
      const confirmedId = pi?.id || paymentIntentId;
      if (!pi || pi.status !== 'succeeded') {
        setErrorMsg(
          `Payment is in status "${pi?.status || 'pending'}". Complete authentication to continue.`
        );
        return;
      }

      const idToken = await currentUser.getIdToken();
      const verifyRes = await fetch('/api/stripe/confirm-payment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          orderId,
          paymentIntentId: confirmedId,
        }),
      });

      const verifyData = (await verifyRes.json()) as
        | (StripeConfirmedMeta & { verified?: boolean; error?: string })
        | undefined;

      if (!verifyRes.ok || !verifyData?.verified) {
        throw new Error(
          verifyData?.error || 'Could not verify Stripe payment with server.'
        );
      }

      await onPaymentVerified(verifyData);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not finalize Stripe card payment.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handlePaySubmit} className="space-y-5">
      {errorMsg && (
        <div
          role="alert"
          className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="rounded-2xl bg-slate-50/70 border border-slate-200/80 p-4">
        <PaymentElement options={{ layout: 'tabs' }} />
      </div>

      <div className="flex items-center justify-between text-xs text-slate-500 px-1">
        <span className="inline-flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5 text-emerald-600" />
          <span>256-bit TLS Encrypted · Powered by Stripe</span>
        </span>
        <span className="font-mono font-bold text-slate-800">
          ${amountUSD.toFixed(2)} USD
        </span>
      </div>

      <button
        type="submit"
        disabled={!stripe || !elements || submitting}
        className="w-full py-4 px-5 rounded-xl bg-gradient-to-r from-emerald-600 via-emerald-700 to-teal-700 hover:from-emerald-500 hover:to-teal-600 disabled:opacity-60 text-white font-display text-sm font-bold shadow-lg shadow-emerald-900/15 transition-all flex items-center justify-center gap-2 cursor-pointer"
      >
        {submitting ? (
          <>
            <RefreshCw className="w-4 h-4 animate-spin" />
            <span>Processing &amp; Verifying Card Payment...</span>
          </>
        ) : (
          <>
            <CreditCard className="w-4 h-4" />
            <span>Pay ${amountUSD.toFixed(2)} USD with Card →</span>
          </>
        )}
      </button>
    </form>
  );
};

export const StripeCardCheckout: React.FC<StripeCardCheckoutProps> = ({
  orderId,
  orderTitle,
  amountUSD,
  onPaymentVerified,
}) => {
  const [publishableKey, setPublishableKey] = useState<string>(
    () => (import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY || '').trim()
  );
  const [clientSecret, setClientSecret] = useState<string>('');
  const [paymentIntentId, setPaymentIntentId] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [initError, setInitError] = useState<string>('');
  const [attemptNonce, setAttemptNonce] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;

    const initializeCheckout = async () => {
      setLoading(true);
      setInitError('');
      try {
        let resolvedKey = publishableKey;
        if (!resolvedKey) {
          const cfgRes = await fetch('/api/stripe/config');
          if (!cfgRes.ok) {
            throw new Error('Stripe checkout backend is unavailable.');
          }
          const cfgJson = (await cfgRes.json()) as {
            enabled?: boolean;
            publishableKey?: string | null;
          };
          if (!cfgJson.enabled || !cfgJson.publishableKey) {
            throw new Error('Stripe API keys are not configured on the server.');
          }
          resolvedKey = cfgJson.publishableKey;
          if (!cancelled) setPublishableKey(resolvedKey);
        }

        const currentUser = auth.currentUser;
        if (!currentUser) {
          throw new Error('Sign in required to start Stripe card payment.');
        }

        const idToken = await currentUser.getIdToken();
        const intentRes = await fetch('/api/stripe/create-payment-intent', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ orderId }),
        });

        const intentData = (await intentRes.json()) as {
          settled?: boolean;
          clientSecret?: string;
          paymentIntentId?: string;
          error?: string;
        };

        if (intentRes.ok && intentData.settled) return;
        if (!intentRes.ok || !intentData.clientSecret || !intentData.paymentIntentId) {
          throw new Error(
            intentData.error || 'Could not initialize Stripe checkout session.'
          );
        }

        if (!cancelled) {
          setClientSecret(intentData.clientSecret);
          setPaymentIntentId(intentData.paymentIntentId);
        }
      } catch (err) {
        if (!cancelled) {
          setInitError(
            err instanceof Error
              ? err.message
              : 'Could not connect to Stripe payment service.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void initializeCheckout();
    return () => {
      cancelled = true;
    };
  }, [orderId, amountUSD, attemptNonce, publishableKey]);

  const stripePromise = useMemo(() => {
    return publishableKey ? getStripeLoader(publishableKey) : null;
  }, [publishableKey]);

  if (loading) {
    return (
      <div className="rounded-3xl bg-white border border-slate-200/85 p-8 text-center space-y-3 shadow-xs">
        <RefreshCw className="w-6 h-6 text-emerald-600 animate-spin mx-auto" />
        <div className="font-display text-sm font-bold text-slate-900">
          Connecting Secure Stripe Card Checkout...
        </div>
        <p className="text-xs text-slate-500">
          Verifying locked order total (${amountUSD.toFixed(2)} USD) with PakWay server.
        </p>
      </div>
    );
  }

  if (initError || !clientSecret || !stripePromise) {
    return (
      <div className="rounded-3xl bg-white border border-rose-200 p-6 space-y-4 shadow-xs">
        <div className="flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h3 className="font-display text-sm font-bold text-slate-900">
              Stripe Card Checkout Unavailable
            </h3>
            <p className="text-xs text-rose-700 leading-relaxed">
              {initError || 'Unable to load Stripe payment form.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setAttemptNonce((n) => n + 1)}
          className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry Stripe Checkout</span>
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-3xl bg-white border border-slate-200/85 p-6 space-y-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-[11px] font-semibold text-emerald-800">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>Stripe Escrow Card Checkout</span>
          </div>
          <h3 className="font-display text-lg font-bold text-slate-900 mt-1.5">
            Pay Instantly with Credit or Debit Card
          </h3>
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          <span>Auto-attaches official receipt</span>
        </span>
      </div>

      <Elements
        stripe={stripePromise}
        options={{
          clientSecret,
          appearance: {
            theme: 'stripe',
            variables: {
              colorPrimary: '#059669',
              colorBackground: '#ffffff',
              colorText: '#0f172a',
              borderRadius: '12px',
            },
          },
        }}
      >
        <InnerStripePaymentForm
          orderId={orderId}
          orderTitle={orderTitle}
          amountUSD={amountUSD}
          paymentIntentId={paymentIntentId}
          onPaymentVerified={onPaymentVerified}
        />
      </Elements>
    </div>
  );
};
