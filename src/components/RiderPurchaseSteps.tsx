import React, { useState } from 'react';
import { auth } from '../firebase.ts';
import type { SourcingOrder, UploadedDoc } from '../types/index.ts';
import { compressImageFileToDataUrl } from '../utils/imageCompression.ts';
import { updateRiderPurchase } from '../services/orderFulfillment.ts';

export function RiderPurchaseSteps({ order }: { order: SourcingOrder }) {

  const [receipt, setReceipt] = useState<UploadedDoc>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = order.status === 'Payment Verified - Proceed with Purchase & Dispatch' || order.status === 'Payment Verified - Ready to Purchase & Ship';
  const funded = order.status === 'Product Funds Confirmed';
  const bought = order.status === 'Purchased - Awaiting PakWay House Handover';
  async function advance() {
    const user = auth.currentUser;
    if (!user || busy || !(ready || bought || funded)) return;
    setBusy(true);
    setError('');
    try {
      await updateRiderPurchase(order, user, ready ? 'Vendor Details Sent to Admin' : bought ? 'Submitted to PakWay House' : 'Purchased - Awaiting PakWay House Handover', receipt);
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
  return <section className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-slate-900">
    <h3 className="font-display text-base font-bold">{ready ? 'Ready to buy' : bought ? 'Deliver to PakWay House' : funded ? 'Vendor paid · Buy the product' : order.status === 'Vendor Details Sent to Admin' ? 'Waiting for Admin to pay the vendor' : order.status}</h3>
    {ready && <>
      <p>Send the vendor’s payment details and proof to Admin on WhatsApp for the product amount of <strong>${(order.productAmountUSD ?? order.riderQuotedProductPriceUSD ?? 0).toFixed(2)} USD</strong>. Admin transfers the money directly to the vendor.</p>
      <a className="block font-semibold text-emerald-800 underline" href={'https://wa.me/923066003307?text=' + encodeURIComponent('PakWay order #' + order.id + ' · ' + order.title + '. I am sending the vendor payment details and proof for the product amount.')} target="_blank" rel="noreferrer">Contact Admin · 0306 6003307</a>
    </>}
    {funded && <label className="block text-sm">Shop receipt (optional)
      <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={busy} onChange={e => void attach(e.target.files?.[0])} className="mt-2 block w-full" />
    </label>}
    {bought && <p>PakWay House, Jallo</p>}
    {(ready || bought || funded) && <button type="button" disabled={busy} onClick={advance} className="rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
      {busy ? 'Saving…' : ready ? 'Confirm vendor details and proof sent' : bought ? 'Submit to PakWay House' : 'Confirm product purchased'}
    </button>}
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
  </section>;
}
