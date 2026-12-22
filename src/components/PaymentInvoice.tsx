import { Lock, ReceiptText, ShieldCheck } from 'lucide-react';
import type { SourcingOrder } from '../types/index.ts';
import { orderCustomerName } from '../utils/sourceRequestDetails.ts';

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function PaymentInvoice({ order }: { order: SourcingOrder }) {
  // Use the deal snapshot, including its original exchange rate and fees.
  const amounts = [
    ['Product price', order.productAmountUSD],
    ['Rider service', order.riderServiceFeeUSD],
    ['PakWay fee (5%)', order.pakwayServiceFeeUSD],
  ] as const;

  return (
    <section
      aria-label="Invoice summary"
      className="relative isolate flex min-w-0 flex-col overflow-hidden rounded-3xl bg-[linear-gradient(145deg,#064d45_0%,#073c38_45%,#052b2c_100%)] px-5 py-6 text-white shadow-xl ring-1 ring-emerald-300/20 sm:p-7"
    >
      <svg aria-hidden="true" className="pointer-events-none absolute -right-16 -top-28 -z-10 size-80 text-emerald-200/15" viewBox="0 0 320 320" fill="none">
        {Array.from({length: 13}, (_, index) => (
          <ellipse key={index} cx="220" cy="92" rx={72 + index * 7} ry={105 + index * 8}
            transform="rotate(38 220 92)" stroke="currentColor" strokeWidth="0.8" />
        ))}
      </svg>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-emerald-50">
          <ReceiptText className="size-[18px] text-emerald-200" /> Invoice amount
        </h2>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-100 ring-1 ring-inset ring-emerald-100/15">
          <Lock className="size-3" /> Locked
        </span>
      </div>
      <div className="mt-5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className="font-display text-4xl font-bold tracking-tight tabular-nums wrap-anywhere sm:text-5xl">
          {dollars.format(order.lockedPriceUSD ?? 0)}
        </span>
        <span className="text-sm font-semibold text-emerald-100">USD</span>
      </div>
      {order.lockedPricePKR != null && (
        <p className="mt-1.5 text-base font-medium tabular-nums text-emerald-200">
          PKR {order.lockedPricePKR.toLocaleString('en-US')}
        </p>
      )}

      <div aria-hidden="true" className="relative my-6 border-t border-dashed border-white/30">
        <span className="absolute -left-8 -top-3 size-6 rounded-full bg-white sm:-left-10" />
        <span className="absolute -right-8 -top-3 size-6 rounded-full bg-white sm:-right-10" />
      </div>
      <dl className="space-y-3 text-sm">
        {amounts.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-2">
            <dt className="text-emerald-50/80">{label}</dt>
            <dd className="text-right font-semibold tabular-nums">{value == null ? '—' : dollars.format(value)}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-5 border-t border-white/15 pt-5 text-sm">
        <p className="text-xs text-emerald-50/75">Billed to</p>
        <p className="mt-1 font-semibold wrap-anywhere">{orderCustomerName(order)}</p>
        <p className="mt-0.5 text-emerald-50/80 wrap-anywhere">{order.title}</p>
      </div>
      <div className="mt-auto flex items-center gap-2 pt-6 text-xs font-medium text-emerald-100">
        <ShieldCheck className="size-4 shrink-0" /> PakWay Escrow
      </div>
    </section>
  );
}
