import React, { useState } from 'react';
import { Plus } from 'lucide-react';

interface FaqItem {
  q: string;
  a: string;
}

const FAQS: FaqItem[] = [
  {
    q: 'How does global delivery work with NexGen Worldwide Logistic Services?',
    a: 'Once your local Lahore shopper purchases and inspects your items from the Lahore bazaar (Liberty Market, Anarkali, Gulberg, or Azam Cloth Market), they seal the parcel and hand it over to the NexGen Worldwide Logistic Services hub in Lahore. NexGen Worldwide Logistic Services clears export customs and flies your package directly to your doorstep in the UK, USA, Canada, or UAE.',
  },
  {
    q: 'How is my payment protected through Allied Bank escrow?',
    a: 'After you confirm a shopper’s quote, you transfer the agreed amount to our official Allied Bank corporate account and upload the deposit receipt. PakWay Admin verifies the slip and holds the funds safely in escrow until your items are purchased and handed over to NexGen Worldwide Logistic Services.',
  },
  {
    q: 'Can shoppers arrange custom tailoring and measurements?',
    a: 'Yes. You can share your custom measurements for unstitched lawn or festive outfits. Your assigned shopper coordinates with a trusted local master tailor, verifies the stitching quality on video, and dispatches the finished outfit via NexGen Worldwide Logistic Services.',
  },
  {
    q: 'How long does international shipping take?',
    a: 'Express air delivery via NexGen Worldwide Logistic Services takes 2–3 business days to the UAE, 3–4 business days to the United Kingdom, and 4–5 business days to the USA and Canada with live Air Waybill (AWB) tracking.',
  },
  {
    q: 'How do I know I am getting original items at real store prices?',
    a: 'Your assigned NADRA-verified shopper shares a live video inspection from inside the Pakistani store and attaches the official printed store invoice to your order, ensuring 100% authenticity with zero hidden markups.',
  },
];

export const FAQSection: React.FC = () => {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section id="faq" className="py-24 lg:py-32 relative">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
        
        {/* Ultra-Minimal Centered Header */}
        <div className="text-center space-y-3">
          <span className="inline-block font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-emerald-700">
            FAQ
          </span>
          <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900">
            Frequently Asked Questions
          </h2>
          <p className="text-sm sm:text-base text-slate-500 max-w-lg mx-auto leading-relaxed">
            Clear answers on local bazaar sourcing, Allied Bank escrow, and NexGen Worldwide Logistic Services air delivery.
          </p>
        </div>

        {/* Single Sculptural Panel */}
        <div className="mt-12 rounded-[2rem] bg-white border border-slate-200/90 shadow-md px-6 sm:px-10 py-3 divide-y divide-slate-200/60">
          {FAQS.map((faq, idx) => {
            const isOpen = openIndex === idx;

            return (
              <div key={idx} className="py-5 sm:py-6">
                <button
                  type="button"
                  onClick={() => setOpenIndex(isOpen ? null : idx)}
                  className="w-full text-left flex items-center justify-between gap-6 focus:outline-none cursor-pointer group"
                >
                  <span
                    className={`font-display text-base sm:text-[17px] font-semibold tracking-tight transition-colors duration-200 ${
                      isOpen
                        ? 'text-emerald-800'
                        : 'text-slate-900 group-hover:text-emerald-700'
                    }`}
                  >
                    {faq.q}
                  </span>

                  <span
                    className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-all duration-200 ${
                      isOpen
                        ? 'bg-emerald-600 text-white rotate-45 shadow-xs'
                        : 'bg-slate-900/[0.04] text-slate-500 group-hover:bg-emerald-50 group-hover:text-emerald-700'
                    }`}
                  >
                    <Plus className="w-4 h-4" />
                  </span>
                </button>

                {isOpen && (
                  <p className="pt-3.5 pr-10 text-sm sm:text-[15px] text-slate-500 leading-relaxed">
                    {faq.a}
                  </p>
                )}
              </div>
            );
          })}
        </div>

      </div>
    </section>
  );
};
