import { expect } from '@playwright/test';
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
  const { localId: uid, idToken } = await responseData(await fetch(registration, {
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
  return { uid, email, fullName, idToken };
}

async function signIn(page, dashboard, role, email) {
  await page.goto('/');
  await page.evaluate(async ({email, password}) => {
    const fixtureModule = '/qa/browser-auth.ts';
    const {signInFixture} = await import(fixtureModule);
    await signInFixture(email, password);
  }, {email, password: fixturePassword});
  await page.goto(`/?page=${dashboard}`);
}

async function signInEmulatorAdmin(page) {
  const email = 'samra20020413@gmail.com';
  const accounts = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:';
  const post = (operation, data) => fetch(accounts + operation + '?key=demo-pakway', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const registration = await post('signUp', { email, password: fixturePassword, returnSecureToken: true });
  if (registration.ok) {
    const account = await registration.json();
    await responseData(await post('sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: account.idToken }));
    const { oobCodes } = await responseData(await fetch('http://127.0.0.1:9099/emulator/v1/projects/demo-pakway/oobCodes'));
    const code = oobCodes.filter(entry => entry.email === email && entry.requestType === 'VERIFY_EMAIL').at(-1);
    await responseData(await post('update', { oobCode: code.oobCode }));
  } else {
    expect((await registration.json()).error.message).toBe('EMAIL_EXISTS');
  }
  await signIn(page, 'admin-dashboard', 'Admin', email);
  await expect(page.getByRole('button', {name:/Users & Approvals/})).toBeVisible({timeout:20000});
}

export { documents, receipt, owner, responseData, seedDocument, createFixtureUser, signIn, signInEmulatorAdmin };
