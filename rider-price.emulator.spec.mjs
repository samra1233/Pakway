import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const documents = 'http://127.0.0.1:8080/v1/projects/demo-pakway/databases/(default)/documents';
const registration = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-pakway';
const fixturePassword = 'Emulator-only-password-123';
const owner = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const receipt = {
  name: 'test-deposit.png',
  mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQKAgAAAFkANEyLV7LAAAAAElFTkSuQmCC', 'base64'),
};

async function responseData(response) {
  const body = await response.json();
  expect(response.ok, JSON.stringify(body.error)).toBe(true);
  return body;
}

function firestoreField(value) {
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (typeof value === 'number') return Number.isInteger(value)
    ? { integerValue: String(value) }
    : { doubleValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  return { stringValue: value };
}

async function seedDocument(path, data) {
  const fields = Object.fromEntries(Object.entries(data)
    .map(([key, value]) => [key, firestoreField(value)]));
  await responseData(await fetch(`${documents}/${path}`, {
    method: 'PATCH',
    headers: owner,
    body: JSON.stringify({ fields }),
  }));
}

async function createFixtureUser(role) {
  const email = `${role}-${randomUUID()}@example.test`;
  const { localId: uid } = await responseData(await fetch(registration, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: fixturePassword, returnSecureToken: true }),
  }));
  const fullName = role === 'rider' ? 'Test Rider' : 'Test Buyer';
  await seedDocument(`users/${uid}`, {
    uid,
    role,
    fullName,
    city: 'Lahore',
    profileCompleted: true,
    verificationStatus: role === 'rider' ? 'KYC Verified' : 'Verified Buyer',
    serverCreatedAt: new Date(),
    serverUpdatedAt: new Date(),
  });
  await seedDocument(`users/${uid}/private/info`, {
    uid,
    email,
    phone: '03001234567',
    serverUpdatedAt: new Date(),
    ...(role === 'rider' ? {
      cnicFrontName: 'fixture-front.jpg',
      cnicBackName: 'fixture-back.jpg',
      licenseName: 'fixture-license.jpg',
    } : {}),
  });
  return { uid, email, fullName };
}

async function signIn(page, dashboard, role, email) {
  await page.goto(`/?page=${dashboard}`);
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Enter your password').fill(fixturePassword);
  await page.getByRole('button', { name: `Sign In as ${role}`, exact: true }).click();
}

async function signInEmulatorAdmin(page) {
  const email = 'samra20020413@gmail.com';
  const accounts = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:';
  const post = (operation, data) => fetch(accounts + operation + '?key=demo-pakway', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const account = await responseData(await post('signUp', { email, password: fixturePassword, returnSecureToken: true }));
  await responseData(await post('sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: account.idToken }));
  const { oobCodes } = await responseData(await fetch('http://127.0.0.1:9099/emulator/v1/projects/demo-pakway/oobCodes'));
  const code = oobCodes.find((entry) => entry.email === email && entry.requestType === 'VERIFY_EMAIL');
  await responseData(await post('update', { oobCode: code.oobCode }));
  await page.goto('/?page=admin-dashboard');
  await page.getByPlaceholder(email).fill(email);
  await page.getByPlaceholder('Enter master password').fill(fixturePassword);
  await page.getByRole('button', { name: 'Sign In to Admin Portal', exact: true }).click();
}

test('buyer deposit review, direct vendor payment, PakWay House handover and buyer tracking', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const [rider, buyer] = await Promise.all([createFixtureUser('rider'), createFixtureUser('buyer')]);
  const id = `E2E-${randomUUID()}`;
  const status = 'Quote Received - Action Required';
  await seedDocument(`orders/${id}`, {
    id,
    buyerUid: buyer.uid,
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
    await expect(buyerPage.getByRole('heading', { name: /Send Payment & Attach Mandatory Screenshot/ })).toBeVisible();
    await expect.poll(async () => {
      const order = await responseData(await fetch(`${documents}/orders/${id}`, { headers: owner }));
      return order.fields.status.stringValue;
    }).toBe('Deal Locked - Awaiting Bank Deposit');
    await expect(buyerPage.getByRole('button', { name: 'Back to Rider Chat' })).toBeHidden();

    const submitProof = buyerPage.getByRole('button', { name: /Submit Payment Deposit & Screenshot/ });
    await submitProof.click();
    await expect(buyerPage.getByText('Attach your bank deposit screenshot before submitting.')).toBeVisible();
    const chooser = buyerPage.waitForEvent('filechooser');
    await buyerPage.getByRole('button', { name: /Click to Upload Payment Screenshot/ }).click();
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
      await adminPage.getByRole('button', { name: 'View SS Receipt' }).click();
      await adminPage.getByRole('button', { name: 'Reject Request' }).click();
      await buyerPage.getByRole('button', { name: 'Re-upload deposit screenshot' }).click();
      await expect(buyerPage.getByRole('button', { name: 'Live Chat', exact: true })).toBeHidden();
      const replacement = buyerPage.waitForEvent('filechooser');
      await buyerPage.getByRole('button', { name: /Click to Upload Payment Screenshot/ }).click();
      await (await replacement).setFiles({ ...receipt, name: 'replacement.png' });
      await submitProof.click();
      await expect(buyerPage.getByText('Verification Pending', { exact: true })).toBeVisible();
      await adminPage.getByRole('button', { name: 'View SS Receipt' }).click();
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
      await adminPage.getByRole('button', { name: 'Review vendor transfer' }).click();
      await adminPage.getByRole('button', { name: /Confirm direct vendor transfer.*42.75/ }).click();
      await page.getByLabel('Shop receipt (optional)').setInputFiles(receipt);
      await page.getByRole('button', { name: 'Confirm product purchased' }).click();
      await expect(page.getByText('PakWay House, Jallo', { exact: true })).toBeVisible();
      await expect(nextgen).toBeHidden();
      await page.getByRole('button', { name: 'Submit to PakWay House', exact: true }).click();
      await expect(nextgen).toBeVisible();
      const contact = new URL(await nextgen.getAttribute('href'));
      expect(contact.pathname).toBe('/923001114369');
      expect(contact.searchParams.get('text')).toContain(id);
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
      await page.getByRole('button', { name: /04 Earnings & KYC/ }).click();
      const row = page.getByRole('row').filter({ hasText: id });
      await expect(row.getByRole('cell').nth(3)).toHaveText('$15.00');

      expect(parcel.purchaseReceipt.mapValue.fields.name.stringValue).toBe(receipt.name);
      await buyerPage.getByRole('button', { name: /Parcel Received/ }).click();
      await expect(buyerPage.getByText('Your Order is Completed! ✓')).toBeVisible();
    } finally {
      await adminContext.close();
    }
  } finally {
    await buyerContext.close();
  }
});
