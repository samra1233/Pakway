import React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Lock,
  Plane,
  ShieldCheck,
  ShoppingBag,
  Video,
} from 'lucide-react';
import { AuthMode } from '../types/index.ts';

interface HowItWorksProps {
  onNavigateToAuth: (mode: AuthMode, role?: 'buyer' | 'rider') => void;
}

const STEPS = [
  {
    code: '01',
    title: 'Post Request',
    summary:
      'Share product details, reference photos, and your overseas delivery address for quick verification.',
    outcome: 'Admin-verified request',
    icon: ShoppingBag,
  },
  {
    code: '02',
    title: 'Rider Price Lock',
    summary:
      'Your verified Lahore rider confirms item stock and locks one fixed Allied Bank escrow total.',
    outcome: 'Locked price guarantee',
    icon: Lock,
  },
  {
    code: '03',
    title: 'Live Video Check',
    summary:
      'Inspect live video, close-up photos, and the original store bill before parcel sealing.',
    outcome: 'Approved before packing',
    icon: Video,
  },
  {
    code: '04',
    title: 'NexGen Dispatch',
    summary:
      'Handed over to NexGen Worldwide Logistic Services with Air Waybill tracking to your door.',
    outcome: '3–5 day air delivery',
    icon: Plane,
  },
];

export const HowItWorks: React.FC<HowItWorksProps> = ({ onNavigateToAuth }) => {
  return (
    <section id="how-it-works" className="py-20 lg:py-24 relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Asymmetric Editorial Header */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-12">
          <div className="max-w-2xl space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700">
              End-to-End Concierge Flow
            </p>
            <h2
              className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900"
              style={{ textWrap: 'balance' }}
            >
              How PakWay Works
            </h2>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
              Four clear steps from Lahore’s markets to tracked international delivery with{' '}
              <strong className="font-semibold text-slate-900">
                NexGen Worldwide Logistic Services
              </strong>
              .
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigateToAuth('signup', 'buyer')}
            className="self-start lg:self-auto px-6 py-3 text-sm font-bold text-white bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 rounded-xl shadow-md shadow-emerald-700/15 transition-all duration-150 inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
          >
            <span>Post a Sourcing Request</span>
            <ArrowRight className="w-4 h-4 text-emerald-100" />
          </button>
        </div>

        {/* Connected 4-Step Liquid Glass Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 lg:gap-6 items-stretch">
          {STEPS.map((step, index) => {
            const Icon = step.icon;
            const hasNext = index < STEPS.length - 1;
            return (
              <article
                key={step.code}
                className="relative liquid-glass-card rounded-[1.75rem] p-6 sm:p-7 flex flex-col justify-between"
              >
                {/* Desktop Inter-Card Step Connector (strictly in gap) */}
                {hasNext && (
                  <div
                    aria-hidden="true"
                    className="hidden lg:flex items-center justify-center absolute top-11 -right-6 w-6 pointer-events-none"
                  >
                    <span className="w-full h-px bg-gradient-to-r from-emerald-400/70 to-emerald-600/70" />
                  </div>
                )}

                <div>
                  {/* Top Node: Icon + Editorial Step Index */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="liquid-glass-orb w-11 h-11 rounded-2xl flex items-center justify-center text-emerald-700 shrink-0">
                      <Icon className="w-5 h-5" />
                    </div>
                    <span className="font-mono text-xs font-bold tracking-wider text-emerald-700 tabular-nums">
                      {step.code}
                    </span>
                  </div>

                  {/* Concise Title & 1-Sentence Summary */}
                  <div className="mt-6 space-y-2">
                    <h3 className="font-display text-lg font-extrabold text-slate-900 tracking-tight">
                      {step.title}
                    </h3>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      {step.summary}
                    </p>
                  </div>
                </div>

                {/* Single-Line Hairline Proof */}
                <div className="pt-4 mt-6 border-t border-emerald-950/10 flex items-center gap-2 text-xs font-semibold text-slate-700">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>{step.outcome}</span>
                </div>
              </article>
            );
          })}
        </div>

        {/* Clean Hairline Guarantee Bar */}
        <div className="mt-8 pt-5 border-t border-emerald-950/10 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-medium">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <span className="font-semibold text-slate-800">Allied Bank Corporate Escrow</span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span>Original Store Receipt Included</span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className="font-semibold text-slate-800">
              NexGen Worldwide Logistic Services
            </span>
          </div>

          <button
            type="button"
            onClick={() => onNavigateToAuth('signup', 'rider')}
            className="text-xs font-bold text-emerald-700 hover:text-emerald-900 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 rounded-sm"
          >
            <span>Join as a Lahore Rider</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </section>
  );
};
