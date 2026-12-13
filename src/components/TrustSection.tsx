import React from 'react';
import {
  Lock,
  FileCheck2,
  CreditCard,
  PackageCheck,
  ArrowRight,
  CheckCircle2,
  ShieldCheck,
} from 'lucide-react';
import { AuthMode } from '../types/index.ts';

interface TrustSectionProps {
  onNavigateToAuth: (mode: AuthMode, role?: 'buyer' | 'rider') => void;
}

export const TrustSection: React.FC<TrustSectionProps> = ({ onNavigateToAuth }) => {
  const stepWiseRules = [
    {
      num: 'STEP 01',
      title: 'Customer Request & Admin Verification',
      sub: 'Order Form & Address Sheet',
      desc: 'The customer submits a sourcing request with product specifications, quantity, reference photo, and delivery address. Admin verifies and approves the request so it goes live for verified Lahore riders.',
      rules: [
        'Customer submits product details without setting final price',
        'Admin reviews & approves request into the Rider Marketplace',
      ],
      badge: 'Admin-Verified Order Broadcast',
      icon: FileCheck2,
    },
    {
      num: 'STEP 02',
      title: 'Rider Chat & Final Price Lock Rule',
      sub: 'Rider Side Finalization · Locked Price',
      desc: 'The rider connects with the customer on 1-on-1 chat, confirms the item at the shop, and finalizes the Product Price from the Rider side. Once finalized, the price is permanently locked and cannot be edited.',
      rules: [
        'Rider locks final product price (auto-locked against edits)',
        'Adds fixed Admin Rider Fee + 5% PakWay Fee (with Scam Price report safety)',
      ],
      badge: 'Price Locked on Rider Side',
      icon: Lock,
    },
    {
      num: 'STEP 03',
      title: 'Escrow Payment Proof & Admin Approval',
      sub: 'Allied Bank Escrow & SS Upload',
      desc: 'Once the rider locks the deal price, the customer transfers the payment to PakWay Allied Bank Escrow and uploads the Payment Screenshot (SS). Admin verifies the payment proof to unlock rider purchasing.',
      rules: [
        'Customer uploads bank transfer screenshot (SS) & reference ID',
        'Admin verifies payment proof & authorizes rider to buy product',
      ],
      badge: '100% Allied Bank Escrow Verified',
      icon: CreditCard,
    },
    {
      num: 'STEP 04',
      title: 'Company Handover Submit & Live Tracking Chat',
      sub: 'NexGen Handover & Buyer–Rider Update Chat',
      desc: 'After payment verification, the rider buys the product, hands it over to NexGen Worldwide Logistic Services, and clicks Submit Handover. The customer immediately gets live tracking and direct rider chat updates.',
      rules: [
        'Rider buys item & clicks Submit after handing over to company',
        'Customer unlocks live parcel tracking & 1-on-1 rider update chat',
      ],
      badge: 'Handover Submitted · Live Tracking & Chat',
      icon: PackageCheck,
    },
  ];

  return (
    <section id="trust" className="py-24 lg:py-28 relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Clean Minimalist Header */}
        <div className="max-w-3xl mx-auto text-center space-y-3">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.2em] text-emerald-700">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>Step-Wise Platform Rules · Escrow &amp; NexGen Worldwide Logistic Services</span>
          </div>
          <h2
            className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900"
            style={{ textWrap: 'balance' }}
          >
            Zero-Risk Cross-Border Shopping
          </h2>
          <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
            Every order follows a strict 4-step protection rule—from{' '}
            <strong className="font-semibold text-slate-900">
              Rider-locked product pricing
            </strong>{' '}
            and{' '}
            <strong className="font-semibold text-slate-900">
              Admin payment proof verification
            </strong>{' '}
            to{' '}
            <strong className="font-semibold text-slate-900">
              company handover submission
            </strong>{' '}
            with live parcel tracking and direct rider updates.
          </p>
        </div>

        {/* 4 Equal-Height Step-Wise Rule Cards */}
        <div className="mt-12 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 items-stretch">
          {stepWiseRules.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.num}
                className="h-full rounded-[1.75rem] bg-white border border-slate-200/90 shadow-sm hover:shadow-md hover:-translate-y-0.5 p-6 sm:p-7 flex flex-col justify-between transition-all duration-200"
              >
                <div className="space-y-4">
                  {/* Top Icon + Step Number Pill */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="w-11 h-11 rounded-2xl bg-emerald-500/10 border border-emerald-500/15 text-emerald-700 flex items-center justify-center shrink-0">
                      <Icon className="w-5 h-5" />
                    </div>
                    <span className="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200/80 font-mono text-xs font-extrabold text-emerald-800">
                      {item.num}
                    </span>
                  </div>

                  {/* Step Sub-Kicker & Title */}
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-emerald-700">
                      {item.sub}
                    </div>
                    <h3 className="font-display text-lg font-extrabold text-slate-900 leading-snug">
                      {item.title}
                    </h3>
                  </div>

                  {/* Main Step Description */}
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    {item.desc}
                  </p>

                  {/* Step-Wise Rule Checkpoints */}
                  <div className="pt-2 space-y-2 border-t border-slate-100">
                    {item.rules.map((ruleText, idx) => (
                      <div
                        key={idx}
                        className="flex items-start gap-2 text-xs font-medium text-slate-700 leading-snug"
                      >
                        <span className="w-4 h-4 rounded-full bg-emerald-500/15 text-emerald-700 font-mono text-[10px] font-extrabold flex items-center justify-center shrink-0 mt-0.5">
                          {idx + 1}
                        </span>
                        <span>{ruleText}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Card Bottom Rule Badge */}
                <div className="pt-4 mt-6 border-t border-slate-200/60 flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>{item.badge}</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* CTA Banner */}
        <div className="mt-10 rounded-[2rem] bg-white border border-slate-200/90 shadow-md p-8 sm:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6 relative overflow-hidden">
          <div className="space-y-2 max-w-xl relative">
            <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-700">
              Allied Bank Corporate Escrow · NexGen Worldwide Logistic Services
            </div>
            <h3 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              Ready to Source From Pakistan?
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Submit your product request in 60 seconds, lock your price with a verified Lahore rider, and track your company-dispatched parcel live to your door.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigateToAuth('signup', 'buyer')}
            className="relative px-6 py-3.5 text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-2xl shadow-md shadow-emerald-700/20 transition-all flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>Get Started Now</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </section>
  );
};
