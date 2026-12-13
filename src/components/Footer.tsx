import React from 'react';
import { ShieldCheck, Plane } from 'lucide-react';
import { AuthMode } from '../types/index.ts';
import { PakWayLogo } from './PakWayLogo.tsx';

interface FooterProps {
  onNavigateToAuth: (mode: AuthMode, role?: 'buyer' | 'rider' | 'admin') => void;
  onNavigateHome: () => void;
}

export const Footer: React.FC<FooterProps> = ({ onNavigateToAuth, onNavigateHome }) => {
  return (
    <footer className="glass-navbar border-t border-white/80 py-14 mt-10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        
        <div className="grid grid-cols-1 md:grid-cols-4 gap-10 pb-10 border-b border-slate-200/60">
          
          {/* Brand Col with Official Logo */}
          <div className="space-y-3 md:col-span-1">
            <button
              onClick={onNavigateHome}
              className="flex items-center text-left focus:outline-none cursor-pointer"
            >
              <PakWayLogo size="md" />
            </button>
            <p className="text-xs text-slate-600 leading-relaxed">
              Connecting overseas buyers in the UK, USA, Canada, and UAE with verified personal shoppers across Pakistan.
            </p>
            <div className="text-xs text-emerald-700 font-semibold flex items-center gap-1.5 pt-1">
              <Plane className="w-3.5 h-3.5" />
              <span>International Delivery by NexGen Worldwide Logistic Services</span>
            </div>
          </div>

          {/* Overseas Buyers */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold text-slate-900">
              For Overseas Buyers
            </h4>
            <ul className="space-y-2 text-xs text-slate-600">
              <li>
                <button
                  onClick={() => onNavigateToAuth('signup', 'buyer')}
                  className="hover:text-emerald-700 transition-colors cursor-pointer"
                >
                  Create Overseas Buyer Account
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
                  Allied Bank Escrow Guarantee
                </a>
              </li>
            </ul>
          </div>

          {/* Pakistan Shoppers */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold text-slate-900">
              For Pakistan Shoppers
            </h4>
            <ul className="space-y-2 text-xs text-slate-600">
              <li>
                <button
                  onClick={() => onNavigateToAuth('signup', 'rider')}
                  className="hover:text-emerald-700 transition-colors cursor-pointer"
                >
                  Join as Local Shopper / Rider
                </button>
              </li>
              <li>
                <button
                  onClick={() => onNavigateToAuth('login', 'rider')}
                  className="hover:text-emerald-700 transition-colors cursor-pointer"
                >
                  Rider Portal Login
                </button>
              </li>
              <li>
                <a href="#trust" className="hover:text-emerald-700 transition-colors">
                  NexGen Worldwide Logistic Services Handover Guidelines
                </a>
              </li>
            </ul>
          </div>

          {/* Administration */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold text-slate-900">
              Platform & Governance
            </h4>
            <ul className="space-y-2 text-xs text-slate-600">
              <li>
                <a href="#faq" className="hover:text-emerald-700 transition-colors">
                  Support & FAQ
                </a>
              </li>
              <li>
                <button
                  onClick={() => onNavigateToAuth('login', 'admin')}
                  className="text-slate-600 hover:text-emerald-700 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Admin Clearance Portal</span>
                </button>
              </li>
              <li className="pt-1 text-[11px] text-slate-500">
                Audited corporate escrow accounts in Pakistan.
              </li>
            </ul>
          </div>

        </div>

        {/* Bottom Strip */}
        <div className="pt-6 flex flex-col sm:flex-row items-center justify-between text-xs text-slate-500 gap-4">
          <div>
            &copy; {new Date().getFullYear()} PakWay. All rights reserved.
          </div>
          <div className="flex items-center gap-3">
            <span>Allied Bank Escrow</span>
            <span>·</span>
            <span>NexGen Worldwide Logistic Services</span>
          </div>
        </div>

      </div>
    </footer>
  );
};
