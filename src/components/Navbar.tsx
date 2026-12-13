import React, { useEffect, useState } from 'react';
import { ArrowRight, Menu, X } from 'lucide-react';
import { AuthMode } from '../types/index.ts';
import { PakWayLogo } from './PakWayLogo.tsx';

interface NavbarProps {
  onNavigateToAuth: (mode: AuthMode) => void;
  onNavigateHome: () => void;
}

const NAV_LINKS = [
  { href: '#how-it-works', label: 'How It Works' },
  { href: '#categories', label: 'Featured Articles' },
  { href: '#trust', label: 'Delivery' },
  { href: '#faq', label: 'FAQ' },
];

export const Navbar: React.FC<NavbarProps> = ({ onNavigateToAuth, onNavigateHome }) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setIsScrolled(window.scrollY > 18);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header className="sticky top-0 z-50 px-3 sm:px-6 pt-3 pb-1 pointer-events-none">
      <div className="max-w-7xl mx-auto pointer-events-auto">
        <div
          className={`rounded-2xl px-4 sm:px-6 transition-all duration-200 ${
            isScrolled ? 'liquid-glass-header-scrolled' : 'liquid-glass-header'
          }`}
        >
          <div className="flex items-center justify-between gap-8 h-16">
            {/* Zone 1: Official PakWay Logo */}
            <button
              type="button"
              onClick={onNavigateHome}
              className="flex items-center text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 rounded-xl cursor-pointer whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
              aria-label="PakWay Home"
            >
              <PakWayLogo size="md" />
            </button>

            {/* Zone 2: Minimalist Single-Line Navigation */}
            <nav
              aria-label="Primary navigation"
              className="hidden md:flex items-center gap-7 text-sm font-semibold text-slate-700"
            >
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  className="relative py-1.5 hover:text-emerald-800 transition-colors whitespace-nowrap shrink-0 after:content-[''] after:absolute after:left-0 after:bottom-0 after:h-[2px] after:w-0 after:bg-emerald-600 after:rounded-full after:transition-all after:duration-200 hover:after:w-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-600 rounded-sm"
                >
                  {link.label}
                </a>
              ))}
            </nav>

            {/* Zone 3: Account Actions */}
            <div className="hidden md:flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => onNavigateToAuth('login')}
                className="px-4 py-2 text-sm font-semibold text-slate-800 hover:text-emerald-800 hover:bg-white/60 rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
              >
                Log In
              </button>
              <button
                type="button"
                onClick={() => onNavigateToAuth('signup')}
                className="px-4 py-2 text-sm font-semibold text-white bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 rounded-xl shadow-sm shadow-emerald-800/20 transition-all duration-150 flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
              >
                <span>Get Started</span>
                <ArrowRight className="w-3.5 h-3.5 text-emerald-100" />
              </button>
            </div>

            {/* Mobile menu trigger */}
            <div className="md:hidden flex items-center shrink-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                className="p-2.5 text-slate-800 hover:text-emerald-900 hover:bg-white/60 rounded-xl transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                aria-label="Toggle menu"
                aria-expanded={mobileMenuOpen}
              >
                {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Mobile Frosted Glass Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden mt-2 rounded-2xl liquid-glass-drawer px-5 py-5 space-y-4">
            <nav aria-label="Mobile navigation" className="flex flex-col gap-1 text-sm font-semibold text-slate-800">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="py-2.5 px-2 rounded-xl hover:bg-white/60 hover:text-emerald-800 transition-colors"
                >
                  {link.label}
                </a>
              ))}
            </nav>
            <div className="pt-3 border-t border-slate-200/70 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onNavigateToAuth('login');
                }}
                className="py-2.5 px-4 text-center text-sm font-bold text-slate-800 bg-white/75 hover:bg-white border border-white/90 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
              >
                Log In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onNavigateToAuth('signup');
                }}
                className="py-2.5 px-4 text-center text-sm font-bold text-white bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 rounded-xl flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap"
              >
                <span>Get Started</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </header>
  );
};
