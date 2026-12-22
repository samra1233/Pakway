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
      num: '01',
      title: 'Request & Admin Verification',
      sub: 'Order Form & Address',
      desc: 'Submit product specs, quantity, reference photo, and delivery address. Admin reviews and approves your request so verified Lahore riders can respond.',
      rules: [
        'Submit product details with no upfront final price',
        'Admin approves & publishes to verified riders',
      ],
      badge: 'Admin-verified order broadcast',
      icon: FileCheck2,
    },
    {
      num: '02',
      title: 'Rider Chat & Price Lock',
      sub: '1-on-1 Finalization',
      desc: 'Chat directly with your rider, confirm availability at the shop, and lock the final product price. Once locked, it cannot be changed.',
      rules: [
        'Rider locks final price (protected from edits)',
        'Fixed rider fee + 5% PakWay fee with dispute safety',
      ],
      badge: 'Price permanently locked',
      icon: Lock,
    },
    {
      num: '03',
      title: 'Escrow Deposit & Approval',
      sub: 'Payment Proof Review',
      desc: 'Transfer the locked total to the PakWay escrow account and upload your deposit screenshot. Admin verifies the receipt to authorize purchasing.',
      rules: [
        'Upload deposit screenshot & reference number',
        'Admin confirms funds before rider buys the item',
      ],
      badge: 'Escrow payment verified',
      icon: CreditCard,
    },
    {
      num: '04',
      title: 'Cargo Handover & Tracking',
      sub: 'NexGen Dispatch',
      desc: 'After approval, the rider buys your item and hands it over to NexGen Worldwide Logistic Services. Live tracking and updates unlock right away.',
      rules: [
        'Rider submits verified parcel handover proof',
        'Track your parcel live with direct rider updates',
      ],
      badge: 'Live tracking & rider chat',
      icon: PackageCheck,
    },
  ];

  return (
    <section id="trust" className="py-24 lg:py-28 relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Clean Minimalist Header */}
        <div className="max-w-3xl mx-auto text-center space-y-3">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Step-wise platform rules · Escrow &amp; NexGen Worldwide Logistic Services</span>
          </div>
          <h2
            className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900"
            style={{ textWrap: 'balance' }}
          >
            Zero-Risk Cross-Border Shopping
          </h2>
          <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-2xl mx-auto">
            Every order follows a strict 4-step protection flow—from{' '}
            <strong className="font-semibold text-slate-900">
              rider-locked pricing
            </strong>{' '}
            and{' '}
            <strong className="font-semibold text-slate-900">
              escrow receipt verification
            </strong>{' '}
            to{' '}
            <strong className="font-semibold text-slate-900">
              company handover
            </strong>{' '}
            with live parcel tracking.
          </p>
        </div>

        {/* 4 Ruler-Aligned Step Cards */}
        <div className="relative mt-14">
          <div
            aria-hidden="true"
            className="hidden lg:block absolute top-[49px] left-12 right-12 h-px bg-gradient-to-r from-emerald-500/10 via-emerald-500/35 to-emerald-500/10 pointer-events-none"
          />
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 lg:gap-6 items-stretch relative">
            {stepWiseRules.map((item) => {
              const Icon = item.icon;
              return (
                <article
                  key={item.num}
                  className="group relative h-full rounded-3xl liquid-glass-card hover:-translate-y-1 p-6 flex flex-col transition-all duration-300"
                >
                  {/* Band 1: Icon Orb + Clean Unboxed Step Number */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="w-11 h-11 rounded-2xl liquid-glass-orb text-emerald-700 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-105">
                      <Icon className="w-5 h-5" />
                    </div>
                    <span className="font-mono text-xs font-bold tracking-wider text-emerald-700/90 tabular-nums">
                      Step {item.num}
                    </span>
                  </div>

                  {/* Band 2: Single-Line Kicker + Balanced Title */}
                  <div className="mt-5 space-y-1.5 lg:min-h-[4.75rem]">
                    <p className="text-xs font-semibold text-emerald-700 truncate">
                      {item.sub}
                    </p>
                    <h3 className="font-display text-[1.15rem] font-extrabold text-slate-900 leading-snug tracking-tight">
                      {item.title}
                    </h3>
                  </div>

                  {/* Band 3: Concise Body Copy */}
                  <p className="mt-2.5 text-[13.5px] text-slate-600 leading-relaxed flex-1">
                    {item.desc}
                  </p>

                  {/* Band 4: Aligned Step Checkpoints */}
                  <div className="mt-6 pt-4 border-t border-emerald-900/10 space-y-2.5 lg:min-h-[6.25rem]">
                    {item.rules.map((ruleText, idx) => (
                      <div
                        key={idx}
                        className="flex items-start gap-2.5 text-xs font-medium text-slate-700 leading-relaxed"
                      >
                        <span className="w-5 h-5 rounded-lg bg-emerald-600/10 text-emerald-800 font-mono text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                          {idx + 1}
                        </span>
                        <span>{ruleText}</span>
                      </div>
                    ))}
                  </div>

                  {/* Band 5: Single-Line Outcome Footer */}
                  <div className="pt-4 mt-4 border-t border-emerald-900/10 flex items-center gap-2 text-xs font-semibold text-emerald-800">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="truncate">{item.badge}</span>
                  </div>
                </article>
              );
            })}
          </div>
        </div>

        {/* Aligned Liquid Glass CTA Banner */}
        <div className="mt-10 rounded-3xl liquid-glass-panel p-7 sm:p-9 lg:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <p className="text-xs font-semibold text-emerald-700">
              PakWay Payment Escrow · NexGen Worldwide Logistic Services
            </p>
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
            className="px-6 py-3.5 text-sm font-bold text-white rounded-2xl liquid-glass-btn-primary transition-all inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>Get Started Now</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </section>
  );
};
