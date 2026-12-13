import React from 'react';
import {
  ArrowRight,
  Plane,
  ShieldCheck,
  ShoppingBag,
  Globe,
  Sparkles,
  MapPin,
} from 'lucide-react';
import { AuthMode } from '../types/index.ts';
import pakistaniHeritageSkyline from '../assets/images/pakistani_heritage_skyline_1793832017311.jpg';

interface HeroProps {
  onNavigateToAuth: (mode: AuthMode, role?: 'buyer' | 'rider') => void;
}

export const Hero: React.FC<HeroProps> = ({ onNavigateToAuth }) => {
  return (
    <section className="relative overflow-hidden -mt-20 pt-28 pb-24 lg:pt-36 lg:pb-36">
      {/* REALISTIC PAKISTANI TRADITIONAL CITY WATERMARK (Lightweight static composite) */}
      <div className="absolute inset-0 pointer-events-none select-none z-0 overflow-hidden">
        <div className="absolute inset-x-0 top-0 h-[720px] flex items-center justify-center">
          <img
            src={pakistaniHeritageSkyline}
            alt="Historic Lahore Pakistan Skyline — Badshahi Mosque and Minar-e-Pakistan"
            decoding="async"
            fetchPriority="high"
            className="w-full h-full object-cover object-center opacity-[0.18]"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(to bottom, rgba(243,247,245,0.85) 0%, rgba(243,247,245,0.35) 40%, rgba(243,247,245,0.95) 100%)',
            }}
          />
        </div>
      </div>

      <div className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Centered Minimalist Editorial Hero */}
        <div className="text-center max-w-3xl mx-auto space-y-6">
          {/* Minimal Frosted Glass Kicker Pill */}
          <div className="inline-flex items-center gap-2.5 px-4 py-2 rounded-full bg-white/95 border border-slate-200/80 shadow-xs text-xs font-semibold text-slate-700">
            <span className="w-2 h-2 rounded-full bg-emerald-500 ring-4 ring-emerald-500/15" />
            <span>Personal Shopping in Pakistan</span>
            <span className="text-slate-300">·</span>
            <span className="text-emerald-700 font-bold">NexGen Worldwide Logistic Services</span>
          </div>

          {/* Commanding Centered Display Headline */}
          <div className="space-y-5">
            <h1
              className="font-display font-extrabold tracking-tight text-slate-900 leading-[1.06]"
              style={{ fontSize: 'clamp(2.5rem, 5vw, 4.35rem)', textWrap: 'balance' }}
            >
              Shop Anything From Pakistan.{' '}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-600 via-emerald-700 to-teal-700">
                Delivered Worldwide.
              </span>
            </h1>

            <p className="text-base sm:text-lg text-slate-700 leading-relaxed max-w-2xl mx-auto font-medium">
              Connect with verified local shoppers across Pakistan’s historic bazaars to buy authentic outfits, custom tailoring, or regional crafts—protected by bank escrow and flown to your doorstep via <strong className="font-bold text-slate-900">NexGen Worldwide Logistic Services</strong>.
            </p>
          </div>

          {/* Centered Dual CTA Buttons */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4 pt-3">
            <button
              type="button"
              onClick={() => onNavigateToAuth('signup', 'buyer')}
              className="w-full sm:w-auto px-8 py-4 text-sm sm:text-base font-bold text-white bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 rounded-2xl shadow-lg shadow-emerald-700/20 hover:-translate-y-0.5 transition-all duration-150 flex items-center justify-center gap-2.5 cursor-pointer"
            >
              <span>Post a Sourcing Request</span>
              <ArrowRight className="w-4 h-4 text-emerald-100" />
            </button>

            <button
              type="button"
              onClick={() => onNavigateToAuth('signup', 'rider')}
              className="w-full sm:w-auto px-7 py-4 text-sm sm:text-base font-semibold text-slate-800 hover:text-emerald-800 bg-white/95 hover:bg-white border border-slate-200/90 shadow-sm rounded-2xl hover:-translate-y-0.5 transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>Join as Lahore Rider</span>
            </button>
          </div>

          {/* Subtle Heritage Landmark Tag */}
          <div className="pt-2 flex items-center justify-center gap-2 text-xs font-medium text-slate-600">
            <MapPin className="w-3.5 h-3.5 text-emerald-700" />
            <span>Sourcing Exclusively Across Lahore · Liberty Market · Anarkali · Gulberg III · Azam Cloth · Akbari Mandi</span>
          </div>
        </div>

        {/* 3-Pillar Panorama Bar */}
        <div className="mt-20 sm:mt-24 lg:mt-28">
          <div className="glass-panel rounded-[2.25rem] p-5 sm:p-7 lg:p-8 max-w-5xl mx-auto">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 lg:gap-6">
              {/* Pillar 1 */}
              <div className="rounded-3xl bg-white border border-slate-200/80 p-7 sm:p-8 flex flex-col justify-between shadow-2xs hover:shadow-md hover:border-emerald-200 transition-all duration-200">
                <div className="flex items-center justify-between">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200/60 flex items-center justify-center text-emerald-700">
                    <ShoppingBag className="w-5 h-5" />
                  </div>
                  <span className="font-mono text-xs font-bold text-slate-400">01</span>
                </div>
                <div className="mt-6 space-y-2">
                  <h3 className="font-display text-lg font-bold text-slate-900">
                    Verified Lahore Shoppers
                  </h3>
                  <p className="text-sm text-slate-500 leading-relaxed">
                    NADRA-verified Lahore riders visit Liberty, Anarkali, Gulberg &amp; Azam Cloth markets on your behalf.
                  </p>
                </div>
              </div>

              {/* Pillar 2 */}
              <div className="rounded-3xl bg-white border border-slate-200/80 p-7 sm:p-8 flex flex-col justify-between shadow-2xs hover:shadow-md hover:border-emerald-200 transition-all duration-200">
                <div className="flex items-center justify-between">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200/60 flex items-center justify-center text-emerald-700">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <span className="font-mono text-xs font-bold text-slate-400">02</span>
                </div>
                <div className="mt-6 space-y-2">
                  <h3 className="font-display text-lg font-bold text-slate-900">
                    100% Bank Escrow Safety
                  </h3>
                  <p className="text-sm text-slate-500 leading-relaxed">
                    Your payment stays secured in Allied Bank corporate escrow until purchase &amp; dispatch.
                  </p>
                </div>
              </div>

              {/* Pillar 3 */}
              <div className="rounded-3xl bg-white border border-slate-200/80 p-7 sm:p-8 flex flex-col justify-between shadow-2xs hover:shadow-md hover:border-emerald-200 transition-all duration-200">
                <div className="flex items-center justify-between">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200/60 flex items-center justify-center text-emerald-700">
                    <Plane className="w-5 h-5" />
                  </div>
                  <span className="font-mono text-xs font-bold text-slate-400">03</span>
                </div>
                <div className="mt-6 space-y-2">
                  <h3 className="font-display text-lg font-bold text-slate-900">
                    NexGen Worldwide Logistic Services
                  </h3>
                  <p className="text-sm text-slate-500 leading-relaxed">
                    Direct 3–5 day air cargo delivery to the UK, USA, Canada, and UAE with live AWB tracking.
                  </p>
                </div>
              </div>
            </div>

            {/* Bottom Global Corridor Strip */}
            <div className="mt-6 pt-4 border-t border-slate-200/60 px-3 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
              <div className="flex items-center gap-2 font-medium text-slate-700">
                <Globe className="w-4 h-4 text-emerald-600" />
                <span>Active Air Corridors:</span>
                <span className="text-slate-500">United Kingdom · United States · Canada · UAE</span>
              </div>
              <div className="flex items-center gap-1.5 font-mono text-xs font-semibold text-emerald-700">
                <Sparkles className="w-4 h-4" />
                <span>14,200+ Parcels Delivered Worldwide</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
