import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { documents, receipt, owner, responseData, seedDocument, createFixtureUser, signIn, signInEmulatorAdmin } from './qa/emulator.mjs';

test('buyer deposit review, direct vendor payment, PakWay House handover and buyer tracking', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const [rider, buyer] = await Promise.all([createFixtureUser('rider'), createFixtureUser('buyer')]);
  const id = `E2E-${randomUUID()}`;
  const status = 'Quote Received - Action Required';
  await seedDocument(`orders/${id}`, {
    id,
    buyerUid: buyer.uid,
    buyerName: buyer.fullName,
    assignedRiderUid: rider.uid,
    assignedRiderId: rider.uid,
    assignedRiderName: rider.fullName,
    title: 'Test sourcing request',
    description: 'Synthetic product for the emulator browser regression test',
    targetMarket: 'Lahore',
    quantity: 1,
    status,
    marketplaceOpen: false,
    destinationAddress: 'Private',
    riderQuotedProductPriceUSD: 0,
    productAmountUSD: 0,
    productPriceFinalizedByCustomer: false,
    legacyImportVersion: 1,
    serverCreatedAt: new Date(),
    serverUpdatedAt: new Date(),
  });

  await signIn(page, 'rider-dashboard', 'Rider', rider.email);
  const openChat = page.getByRole('button', { name: /Open Buyer Chat/ });
  await openChat.click();
  await page.getByLabel(/Product Price Final/).fill('42.75');
  await page.getByRole('button', { name: /Lock Product Price Final/ }).click();
  await expect(page.getByText('Price Locked ($42.75 USD)', { exact: true })).toBeVisible();

  const { fields } = await responseData(await fetch(`${documents}/orders/${id}`, { headers: owner }));
  expect(fields.riderQuotedProductPriceUSD.doubleValue).toBe(42.75);
  expect(fields.productAmountUSD.doubleValue).toBe(42.75);
  expect(fields.productPriceFinalizedByCustomer.booleanValue).toBe(true);
  expect(fields.status.stringValue).toBe(status);

  await page.reload();
  await openChat.click();
  await expect(page.getByText('Price Locked ($42.75 USD)', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Lock Product Price Final/ })).toBeHidden();

  const buyerContext = await browser.newContext({ baseURL });
  try {
    const buyerPage = await buyerContext.newPage();
    await signIn(buyerPage, 'customer-dashboard', 'Buyer', buyer.email);
    await expect(buyerPage.getByText(/Rider Sent Fixed Price.*42\.75/)).toBeVisible();
    await buyerPage.getByRole('button', { name: 'Live Chat', exact: true }).click();
    await buyerPage.getByRole('button', { name: /Confirm Deal & Proceed to Pay/ }).click();
    await expect(buyerPage.getByRole('heading', { name: 'Complete payment' })).toBeVisible();
    await expect.poll(async () => {
      const order = await responseData(await fetch(`${documents}/orders/${id}`, { headers: owner }));
      return order.fields.status.stringValue;
    }).toBe('Deal Locked - Awaiting Bank Deposit');
    await expect(buyerPage.getByRole('button', { name: 'Back to Rider Chat' })).toBeHidden();

    const submitProof = buyerPage.getByRole('button', { name: 'Submit for verification' });
    await submitProof.click();
    await expect(buyerPage.getByText('Attach your bank deposit screenshot before submitting.')).toBeVisible();
    const chooser = buyerPage.waitForEvent('filechooser');
    await buyerPage.getByRole('button', { name: /Upload screenshot/ }).click();
    await (await chooser).setFiles(receipt);
    await expect(buyerPage.getByText(receipt.name, { exact: true })).toBeVisible();
    await submitProof.click();
    await expect(buyerPage.getByRole('heading', { name: /Payment Proof Submitted .* Order Tracking/ })).toBeVisible();
    await expect(buyerPage.getByRole('textbox', { name: /chat|message/i })).toBeHidden();
    await expect.poll(async () => {
      const order = await responseData(await fetch(`${documents}/orders/${id}`, { headers: owner }));
      return order.fields.status.stringValue;
    }).toBe('Payment SS Uploaded - Pending Admin Verification');
    const { fields: paid } = await responseData(await fetch(`${documents}/orders/${id}`, { headers: owner }));
    expect(paid.paymentSuccess.booleanValue).toBe(false);
    expect(paid.paymentScreenshot.mapValue.fields.name.stringValue).toBe(receipt.name);
    expect(paid.paymentScreenshot.mapValue.fields.dataUrl.stringValue).toMatch(/^data:image\/png;base64,/);
    const adminContext = await browser.newContext({ baseURL });
    try {
      const adminPage = await adminContext.newPage();
      await signInEmulatorAdmin(adminPage);
      await adminPage.getByRole('button', { name: /Payment Verification/ }).click();
      const paymentCard = adminPage.getByTestId('order-' + id);
      await expect(paymentCard).toContainText(buyer.fullName);
      await expect(paymentCard).not.toContainText(id);
      await paymentCard.getByRole('button', { name: 'View SS Receipt' }).click();
      await adminPage.getByRole('button', { name: 'Reject Request' }).click();
      await buyerPage.getByRole('button', { name: 'Re-upload deposit screenshot' }).click();
      await expect(buyerPage.getByRole('button', { name: 'Live Chat', exact: true })).toBeHidden();
      const replacement = buyerPage.waitForEvent('filechooser');
      await buyerPage.getByRole('button', { name: /Upload screenshot/ }).click();
      await (await replacement).setFiles({ ...receipt, name: 'replacement.png' });
      await submitProof.click();
      await expect(buyerPage.getByText('Verification Pending', { exact: true })).toBeVisible();
      await paymentCard.getByRole('button', { name: 'View SS Receipt' }).click();
      await expect(adminPage.getByText('replacement.png', { exact: true }).last()).toBeVisible();
      await adminPage.getByRole('button', { name: 'Verify Payment', exact: true }).click();
      await expect(buyerPage.getByRole('heading', { name: /Payment Verified.*Live Order Tracking/ })).toBeVisible();
      const saved = (await responseData(await fetch(`${documents}/orders/${id}`, { headers: owner }))).fields;
      expect(saved.paymentSuccess.booleanValue).toBe(true);
      expect(saved.status.stringValue).toBe('Payment Verified - Proceed with Purchase & Dispatch');
      expect(saved.lockedPriceUSD).toEqual(paid.lockedPriceUSD);
      expect(saved.lockedPricePKR).toEqual(paid.lockedPricePKR);
      expect(saved.legacyImportVersion.integerValue).toBe('1');
      await buyerPage.reload();
      await buyerPage.getByRole('button', { name: /Open Order Tracking/ }).click();
      await expect(buyerPage.getByRole('heading', { name: /Payment Verified.*Live Order Tracking/ })).toBeVisible();
      await expect(buyerPage.getByRole('button', { name: 'Live Chat', exact: true })).toBeHidden();
      const nextgen = buyerPage.getByRole('link', { name: /WhatsApp NexGen/ });
      await expect(nextgen).toBeHidden();
      await expect(page.getByRole('heading', { name: 'Ready to buy' })).toBeVisible();
      await expect(page.getByRole('link', { name: /Contact Admin/ })).toHaveAttribute('href', /wa.me\/923066003307/);
      await expect(page.getByText('PakWay House, Jallo', { exact: true })).toBeHidden();
      await page.getByRole('button', { name: 'Confirm vendor details and proof sent' }).click();
      await expect(page.getByRole('heading', { name: 'Waiting for Admin to pay the vendor' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Confirm product purchased' })).toBeHidden();
      await paymentCard.getByRole('button', { name: 'Review vendor transfer' }).click();
      await adminPage.getByRole('button', { name: /Confirm direct vendor transfer.*42.75/ }).click();
      await page.getByLabel('Shop receipt (optional)').setInputFiles(receipt);
      await page.getByRole('button', { name: 'Confirm product purchased' }).click();
      await expect(page.getByText('PakWay House, Jallo', { exact: true })).toBeVisible();
      await expect(nextgen).toBeHidden();
      await page.getByRole('button', { name: 'Submit to PakWay House', exact: true }).click();
      await expect(nextgen).toBeVisible();
      const contact = new URL(await nextgen.getAttribute('href'));
      expect(contact.pathname).toBe('/923001114369');
      expect(contact.searchParams.get('text')).toContain(buyer.fullName);
      expect(contact.searchParams.get('text')).not.toContain(id);
      expect(contact.searchParams.get('text')).toContain('Test sourcing request');
      expect(contact.searchParams.get('text')).toContain('$42.75');
      await buyerPage.reload();
      await buyerPage.getByRole('button', { name: /Open Order Tracking/ }).click();
      await expect(nextgen).toBeVisible();
      const parcel = (await responseData(await fetch(`${documents}/orders/${id}`, { headers: owner }))).fields;
      expect(parcel.status.stringValue).toBe('Submitted to PakWay House');
      expect(parcel.pakwaySubmittedAt.timestampValue).toBeTruthy();
      expect(parcel.vendorPaidAt.timestampValue).toBeTruthy();
      expect(parcel.vendorPaidBy.stringValue).toBeTruthy();
      await page.getByRole('button', { name: /05 Profile & KYC/ }).click();
      await page.getByLabel('Bank name').fill('Example Bank');
      await page.getByLabel('Account holder name').fill('Test Rider');
      await page.getByLabel('IBAN or account number').fill('PK00TEST1234567890');
      await page.getByRole('button', { name: 'Save payout account' }).click();
      await expect(page.getByText('Account saved', { exact: true })).toBeVisible();
      await page.getByLabel('Bank name').fill('Meezan Bank');
      await page.getByLabel('IBAN or account number').fill('PK00TEST9999999999');
      await page.getByRole('button', { name: 'Update payout account' }).click();
      await expect(page.getByText('Account saved', { exact: true })).toBeVisible();
      const privateRiderProfile = (await responseData(await fetch(`${documents}/users/${rider.uid}/private/info`, { headers: owner }))).fields;
      expect(privateRiderProfile.payoutAccount.mapValue.fields.bankName.stringValue).toBe('Meezan Bank');
      expect(privateRiderProfile.payoutAccount.mapValue.fields.accountNumber.stringValue).toBe('PK00TEST9999999999');
      await page.getByRole('button', { name: /04 Earnings & Withdraw/ }).click();
      await page.getByRole('button', { name: /Request payout · \$14\.25/ }).click();
      await expect(page.getByText('Payout Requested', { exact: true })).toBeVisible();
      const payoutOrder = (await responseData(await fetch(`${documents}/orders/${id}`, { headers: owner }))).fields;
      const payout = payoutOrder.withdrawal.mapValue.fields;
      expect(payout.grossCents.integerValue).toBe('1500');
      expect(payout.feeCents.integerValue).toBe('75');
      expect(payout.netCents.integerValue).toBe('1425');
      expect(payout.status.stringValue).toBe('Requested');
      expect((await responseData(await fetch(`${documents}/riderWithdrawals/${id}`, { headers: owner }))).fields.payoutAccount.mapValue.fields.bankName.stringValue).toBe('Meezan Bank');
      await adminPage.getByRole('button', { name: /Rider Withdrawals/ }).click();
      const payoutCard = adminPage.getByTestId('withdrawal-' + id);
      await expect(payoutCard).toContainText('Meezan Bank');
      await expect(payoutCard).toContainText('PK00TEST9999999999');
      adminPage.once('dialog', (dialog) => dialog.accept());
      await payoutCard.getByRole('button', { name: 'Mark as paid' }).click();
      await expect.poll(async () => (await responseData(await fetch(`${documents}/orders/${id}`, { headers: owner }))).fields.withdrawal.mapValue.fields.status.stringValue).toBe('Paid');
      await expect(payoutCard.getByText('Paid', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: /04 Earnings & Withdraw/ }).click();
      await expect(page.getByText('Payout Paid', { exact: true })).toBeVisible();
      const completedOrder = page.getByRole('article').filter({ hasText: buyer.fullName });
      await expect(completedOrder).toContainText('$15.00');

      expect(parcel.purchaseReceipt.mapValue.fields.name.stringValue).toBe(receipt.name);
      await buyerPage.getByRole('button', { name: /Parcel Received/ }).click();
      await expect(buyerPage.getByText('Your Order is Completed! ✓')).toBeVisible();
      await expect.poll(async () => (await responseData(await fetch(`${documents}/orders/${id}`, {headers:owner}))).fields.withdrawal?.mapValue.fields.netCents.integerValue).toBe('1425');
    } finally {
      await adminContext.close();
    }
  } finally {
    await buyerContext.close();
  }
});
