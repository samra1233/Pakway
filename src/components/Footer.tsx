import React, { useRef } from 'react';
import { Plane } from 'lucide-react';
import { AuthMode } from '../types/index.ts';
import { PakWayLogo } from './PakWayLogo.tsx';

interface FooterProps {
  onNavigateToAuth: (mode: AuthMode, role?: 'buyer' | 'rider' | 'admin') => void;
  onNavigateHome: () => void;
}

export const Footer: React.FC<FooterProps> = ({ onNavigateToAuth, onNavigateHome }) => {
  const logoTapRef = useRef({ count: 0, timer: 0 });
  const handleLogoClick = () => {
    logoTapRef.current.count += 1;
    window.clearTimeout(logoTapRef.current.timer);
    if (logoTapRef.current.count >= 7) {
      logoTapRef.current.count = 0;
      onNavigateToAuth('login', 'admin');
      return;
    }
    logoTapRef.current.timer = window.setTimeout(() => {
      logoTapRef.current.count = 0;
      onNavigateHome();
    }, 1800);
  };
  return (
    <footer className="relative pt-6 pb-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto liquid-glass-panel rounded-[2rem] px-6 sm:px-10 lg:px-12 pt-10 sm:pt-12 pb-7 sm:pb-8">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-9 lg:gap-8 pb-9 border-b border-emerald-900/10">
          {/* Brand Column (4 cols) — preserves 7-tap Admin shortcut */}
          <div className="sm:col-span-2 lg:col-span-4 space-y-4">
            <button
              type="button"
              onClick={handleLogoClick}
              className="inline-flex items-center text-left focus:outline-none cursor-pointer"
              aria-label="PakWay Home"
            >
              <PakWayLogo size="md" />
            </button>
            <p className="text-[13px] text-slate-600 leading-relaxed max-w-xs">
              Connecting overseas buyers in the UK, USA, Canada, and UAE with verified personal shoppers across Pakistan.
            </p>
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700 pt-0.5">
              <Plane className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Delivered by NexGen Worldwide Logistic Services</span>
            </div>
          </div>

          {/* For Overseas Buyers (3 cols) */}
          <div className="lg:col-span-3 space-y-3.5">
            <h4 className="font-display text-sm font-bold text-slate-900 tracking-tight">
              For Overseas Buyers
            </h4>
            <ul className="space-y-2.5 text-[13px] font-medium text-slate-600">
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateToAuth('signup', 'buyer')}
                  className="hover:text-emerald-700 transition-colors cursor-pointer text-left"
                >
                  Create Buyer Account
                </button>
              </li>
              <li>
                <a href="#how-it-works" className="hover:text-emerald-700 transition-colors">
                  How Sourcing Works
                </a>
              </li>
              <li>
                <a href="#categories" className="hover:text-emerald-700 transition-colors">
                  Popular Pakistani Markets
                </a>
              </li>
              <li>
                <a href="#trust" className="hover:text-emerald-700 transition-colors">
                  Payment Protection
                </a>
              </li>
            </ul>
          </div>

          {/* For Pakistan Shoppers (3 cols) */}
          <div className="lg:col-span-3 space-y-3.5">
            <h4 className="font-display text-sm font-bold text-slate-900 tracking-tight">
              For Pakistan Shoppers
            </h4>
            <ul className="space-y-2.5 text-[13px] font-medium text-slate-600">
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateToAuth('signup', 'rider')}
                  className="hover:text-emerald-700 transition-colors cursor-pointer text-left"
                >
                  Join as Local Shopper / Rider
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateToAuth('login', 'rider')}
                  className="hover:text-emerald-700 transition-colors cursor-pointer text-left"
                >
                  Rider Portal Login
                </button>
              </li>
              <li>
                <a href="#trust" className="hover:text-emerald-700 transition-colors">
                  NexGen Handover Guidelines
                </a>
              </li>
            </ul>
          </div>

          {/* Platform & Support (2 cols) */}
          <div className="lg:col-span-2 space-y-3.5">
            <h4 className="font-display text-sm font-bold text-slate-900 tracking-tight">
              Platform &amp; Help
            </h4>
            <ul className="space-y-2.5 text-[13px] font-medium text-slate-600">
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateToAuth('login', 'buyer')}
                  className="hover:text-emerald-700 transition-colors cursor-pointer text-left"
                >
                  Customer Login
                </button>
              </li>
              <li>
                <a href="#faq" className="hover:text-emerald-700 transition-colors">
                  Support &amp; FAQ
                </a>
              </li>
              <li>
                <a href="#trust" className="hover:text-emerald-700 transition-colors">
                  Escrow Rules
                </a>
              </li>
            </ul>
          </div>
        </div>

        {/* Clean Bottom Legal & Partner Strip */}
        <div className="pt-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <p>&copy; {new Date().getFullYear()} PakWay. All rights reserved.</p>
          <p className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-slate-600 font-medium">
            <span>Audited Pakistan Escrow</span>
            <span aria-hidden="true" className="text-emerald-600/60">·</span>
            <span>NexGen Worldwide Logistic Services</span>
          </p>
        </div>
      </div>
    </footer>
  );
};
