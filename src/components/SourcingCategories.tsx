import React from 'react';
import { ArrowRight, Layers, MapPin, Plane, Star, Tag } from 'lucide-react';
import { AuthMode, AdminShopArticleItem } from '../types/index.ts';

interface SourcingCategoriesProps {
  onNavigateToAuth: (mode: AuthMode, role?: 'buyer' | 'rider') => void;
  shopArticles?: AdminShopArticleItem[];
}

export const SourcingCategories: React.FC<SourcingCategoriesProps> = ({
  onNavigateToAuth,
  shopArticles,
}) => {
  const displayedArticles = shopArticles ?? [];

  return (
    <section id="categories" className="py-24 lg:py-28 relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section Header — Synced Live with Admin Article List */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-emerald-700">
              Admin Verified Article List · Direct From Pakistan
            </div>
            <h2
              className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900"
              style={{ textWrap: 'balance' }}
            >
              Popular Featured Articles
            </h2>
          </div>

          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-white border border-slate-200/90 shadow-xs text-xs font-bold text-emerald-800 self-start lg:self-auto">
            <Tag className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{displayedArticles.length} Verified Articles Listed by Admin</span>
          </div>
        </div>

        {/* Equal-Height Featured Article Cards Grid or Clean Empty State */}
        {displayedArticles.length === 0 ? (
          <div className="mt-12 rounded-3xl bg-white border border-slate-200/90 shadow-xs p-10 sm:p-12 text-center max-w-2xl mx-auto space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center mx-auto">
              <Tag className="w-5 h-5" />
            </div>
            <h3 className="font-display text-xl font-extrabold text-slate-900">
              No Featured Articles Listed Right Now
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              The Admin Article List is currently empty. You can still submit a custom sourcing request for any product from Pakistan below.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => onNavigateToAuth('signup', 'buyer')}
                className="px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold shadow-xs transition-all inline-flex items-center gap-2 cursor-pointer"
              >
                <span>Post a Custom Sourcing Request</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-12 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-7 items-stretch">
            {displayedArticles.map((article) => (
              <div
                key={article.id}
                className="group h-full rounded-[2rem] bg-white border border-slate-200/90 shadow-sm hover:shadow-lg hover:-translate-y-1 overflow-hidden flex flex-col justify-between transition-all duration-200"
              >
                {/* Top Article Image Container */}
                <div>
                  <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-100">
                    <img
                      src={article.imageUrl || '/placeholder-article.svg'}
                      alt={`${article.shopName} - ${article.articleName}`}
                      loading="lazy"
                      decoding="async"
                      onError={(e) => {
                        const target = e.currentTarget;
                        if (!target.src.endsWith('/placeholder-article.svg')) {
                          target.src = '/placeholder-article.svg';
                        }
                      }}
                      className="w-full h-full object-cover object-center group-hover:scale-105 transition-transform duration-300 ease-out"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950/35 via-transparent to-slate-950/10 pointer-events-none" />

                    {/* Top-Left City Pill */}
                    <div className="absolute top-3.5 left-3.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/95 text-[11px] font-semibold text-slate-800 shadow-xs">
                      <MapPin className="w-3 h-3 text-emerald-600 shrink-0" />
                      <span>{article.city || 'Lahore'}</span>
                    </div>

                    {/* Top-Right Rating / Badge Pill */}
                    <div className="absolute top-3.5 right-3.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/95 text-[11px] font-bold text-slate-900 shadow-xs">
                      <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                      <span>{article.rating || '5.0'}</span>
                    </div>
                  </div>

                  {/* Article Category, Article Title, Custom Tag/Code & Description */}
                  <div className="p-6 pb-4 space-y-2.5">
                    {article.category && (
                      <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.13em] text-emerald-700">
                        <Layers className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>{article.category}</span>
                      </div>
                    )}

                    <h3 className="font-display text-xl font-bold text-slate-900 leading-snug">
                      {article.shopName}
                    </h3>

                    {article.articleName && (
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs font-bold text-emerald-900">
                        <Tag className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        <span>{article.articleName}</span>
                      </div>
                    )}

                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed line-clamp-2">
                      {article.description}
                    </p>
                  </div>
                </div>

                {/* Card Footer: Price & Action */}
                <div className="px-6 pb-6 pt-4 border-t border-slate-200/60 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-mono text-sm font-bold text-slate-900">
                      {article.pricePKR}
                    </div>
                    <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                      <Plane className="w-3 h-3 text-emerald-600 shrink-0" />
                      <span>NexGen Worldwide Logistic Services ({article.priceUSD})</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onNavigateToAuth('signup', 'buyer')}
                    className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs shadow-emerald-700/15 transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <span>Order Article</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
