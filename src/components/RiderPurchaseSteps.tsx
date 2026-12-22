import React, { useState } from 'react';
import { MapPin, Phone } from 'lucide-react';
import { auth } from '../firebase.ts';
import type { PakwayHouseConfig, SourcingOrder, UploadedDoc } from '../types/index.ts';
import { compressImageFileToDataUrl } from '../utils/imageCompression.ts';
import { updateRiderPurchase } from '../services/orderFulfillment.ts';
import { orderCustomerName } from '../utils/sourceRequestDetails.ts';

export function RiderPurchaseSteps({
  order,
  pakwayHouseConfig,
}: {
  order: SourcingOrder;
  pakwayHouseConfig?: PakwayHouseConfig;
}) {
  const [receipt, setReceipt] = useState<UploadedDoc>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = order.status === 'Payment Verified - Proceed with Purchase & Dispatch' || order.status === 'Payment Verified - Ready to Purchase & Ship';
  const receiptUploaded = order.status === 'Vendor Receipt Uploaded' || order.status === 'Vendor Details Sent to Admin';
  const funded = order.status === 'Product Funds Confirmed';
  const bought = order.status === 'Purchased - Awaiting PakWay House Handover';
  const hubName = pakwayHouseConfig?.hubName?.trim() || 'PakWay House, Jallo';
  const streetAddress = pakwayHouseConfig?.streetAddress?.trim() || '';
  const city = pakwayHouseConfig?.city?.trim() || '';
  const contactPhone = pakwayHouseConfig?.contactPhone?.trim() || '';
  const instructions = pakwayHouseConfig?.instructions?.trim() || '';

  async function advance() {
    const user = auth.currentUser;
    if (!user || busy || !(ready || bought || funded || receiptUploaded)) return;
    setBusy(true);
    setError('');
    try {
      await updateRiderPurchase(order, user, ready ? 'Vendor Receipt Uploaded' : bought ? 'Submitted to PakWay House' : 'Purchased - Awaiting PakWay House Handover', ready ? receipt : undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this step. Please retry.');
    } finally { setBusy(false); }
  }
  async function attach(file?: File) {
    setReceipt(undefined);
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      if (!/^data:(image\/(jpeg|png|webp)|application\/pdf);base64,/.test(dataUrl) || dataUrl.length > 300000) {
        throw new Error('Choose a smaller JPG, PNG, WebP or PDF receipt.');
      }
      setReceipt({ name: file.name.slice(0,200), type: dataUrl.slice(5,dataUrl.indexOf(';')), size: file.size, dataUrl, uploadedAt: new Date().toISOString() });
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not attach the receipt.'); }
    finally { setBusy(false); }
  }
  return <section className="space-y-4 rounded-3xl liquid-glass-card p-5 sm:p-6 text-slate-900">
    <h3 className="font-display text-base font-bold text-slate-900">{ready ? 'Share vendor receipt' : receiptUploaded ? 'Product collected?' : bought ? 'Deliver to PakWay House' : funded ? 'Buy the product' : order.status}</h3>
    {ready && <>
      <p className="text-sm text-slate-600 leading-relaxed">Contact Admin on WhatsApp about the vendor payment for <strong className="text-slate-900">${(order.productAmountUSD ?? order.riderQuotedProductPriceUSD ?? 0).toFixed(2)} USD</strong>. Attach the vendor’s price receipt here so it appears in the customer’s tracking, then tap below. No receipt approval is needed.</p>
      <a className="inline-flex items-center gap-2 font-semibold text-sm text-emerald-700 hover:text-emerald-800 underline" href={'https://wa.me/923066003307?text=' + encodeURIComponent('PakWay order for ' + orderCustomerName(order) + ' · ' + order.title + '. I am sending the vendor payment details and proof for the product amount.')} target="_blank" rel="noreferrer">Contact Admin · 0306 6003307</a>
      <label className="block text-sm font-semibold text-slate-800">Vendor price receipt <span className="text-rose-600">Required</span>
        <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={busy} onChange={e => void attach(e.target.files?.[0])} className="mt-2 block w-full rounded-2xl border border-emerald-200/80 bg-white/80 p-3 text-sm" />
        {receipt && <span className="mt-1.5 block text-xs font-medium text-emerald-700">{receipt.name}</span>}
      </label>
    </>}
    {receiptUploaded && <>
      <p className="text-sm text-slate-600 leading-relaxed">Vendor receipt is visible in the customer’s tracking. Once you collect the product, confirm below. No Admin review is needed.</p>
      {order.vendorReceipt?.name && <p className="text-xs font-medium text-emerald-700">Receipt attached · {order.vendorReceipt.name}</p>}
    </>}
    {funded && <label className="block text-sm font-semibold text-slate-800">Shop receipt (optional)
      <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={busy} onChange={e => void attach(e.target.files?.[0])} className="mt-2 block w-full rounded-2xl border border-emerald-200/80 bg-white/80 p-3 text-sm" />
    </label>}
    {bought && (
      <div className="rounded-2xl liquid-glass-well p-4 space-y-2 border border-emerald-200/70">
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 mt-0.5 shadow-sm">
            <MapPin className="w-4 h-4" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">Admin Verified Drop-Off Hub</div>
            <p className="font-display text-sm font-extrabold text-slate-900">{hubName}</p>
            {(streetAddress || city) && (
              <p className="text-xs text-slate-600 leading-relaxed">
                {[streetAddress, city].filter(Boolean).join(', ')}
              </p>
            )}
            {contactPhone && (
              <p className="text-xs font-semibold text-emerald-700 inline-flex items-center gap-1 pt-0.5">
                <Phone className="w-3.5 h-3.5" />
                <span>{contactPhone}</span>
              </p>
            )}
            {instructions && (
              <p className="text-xs text-slate-500 leading-relaxed pt-1">{instructions}</p>
            )}
          </div>
        </div>
      </div>
    )}
    {(ready || bought || funded || receiptUploaded) && <button type="button" disabled={busy || (ready && !receipt?.dataUrl)} onClick={advance} className="rounded-2xl liquid-glass-btn-primary px-5 py-3 text-sm font-bold text-white disabled:opacity-50 cursor-pointer">
      {busy ? 'Saving…' : ready ? 'Share receipt & continue' : receiptUploaded ? 'Product collected' : bought ? 'Submit to PakWay House' : 'Confirm product purchased'}
    </button>}
    {error && <p role="alert" className="text-sm font-medium text-rose-700">{error}</p>}
  </section>;
}
