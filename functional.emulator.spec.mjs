import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { documents, receipt, owner, responseData, seedDocument, createFixtureUser, signIn, signInEmulatorAdmin } from './qa/emulator.mjs';

const read = async path => (await responseData(await fetch(documents + '/' + path, { headers: owner }))).fields;

async function seedReviewOrder(buyerUid, status = 'Pending Admin Review') {
  const id = 'review-' + randomUUID();
  await seedDocument('orders/' + id, {
    id, buyerUid, title: 'Test cotton request', description: 'Blue cotton fabric',
    targetMarket: 'Lahore', quantity: 1, destinationAddress: 'Private', status,
    marketplaceOpen: status === 'Approved - Live in Rider Marketplace',
    serverCreatedAt: new Date(), serverUpdatedAt: new Date(),
  });
  await seedDocument('orderDeliveries/' + id, { buyerUid, destinationAddress: 'Test delivery address' });
  return id;
}

test('Customer names identify orders across portals without mixing same-name requests', async ({browser, baseURL}, testInfo) => {
  test.setTimeout(90000);
  const [buyer, rider] = await Promise.all([createFixtureUser('buyer'), createFixtureUser('rider')]);
  const ids = ['PW-' + randomUUID(), 'PW-' + randomUUID()];
  const name = 'Samra Khan';
  for (const [index, id] of ids.entries()) {
    await seedDocument('orders/' + id, {
      id, buyerUid: buyer.uid, buyerName: name, buyerCountry: 'Pakistan',
      title: index ? 'Green shirt' : 'Navy suit', description: 'Cotton fabric',
      targetMarket: 'Lahore', quantity: 1, destinationAddress: 'Private',
      status: 'Approved - Live in Rider Marketplace', marketplaceOpen: true,
      createdAt: 'Today', serverCreatedAt: new Date(), serverUpdatedAt: new Date(),
    });
    await seedDocument('orderDeliveries/' + id, {buyerUid: buyer.uid, destinationAddress: 'Test Recipient, 12 Demo Street, Lahore, Pakistan'});
  }
  const contexts = await Promise.all(['buyer','admin','rider'].map(() => browser.newContext({baseURL})));
  try {
    const [customer, admin, shopper] = await Promise.all(contexts.map(ctx => ctx.newPage()));
    await signIn(customer, 'customer-dashboard', 'Buyer', buyer.email);
    await signInEmulatorAdmin(admin);
    await admin.getByRole('button', {name:/Customer Requests/}).click();
    await signIn(shopper, 'rider-dashboard', 'Rider', rider.email);
    for (const [role, page] of [['customer',customer],['admin',admin],['rider',shopper]]) {
      const card = page.getByTestId('order-' + ids[0]);
      await expect(card).toBeVisible();
      await card.screenshot({path:testInfo.outputPath(role + '.png'), animations:'disabled'});
      await expect.soft(card.getByText(name, {exact:true}).first()).toBeVisible({timeout:1000});
      await expect.soft(card).not.toContainText(ids[0], {timeout:1000});
    }
    await admin.getByTestId('order-' + ids[0]).getByRole('button', {name:'Details', exact:true}).click();
    await expect(admin.getByLabel('Close modal')).toBeVisible();
    await expect.soft(admin.locator('body')).not.toContainText(ids[0], {timeout:1000});
    await shopper.getByTestId('order-' + ids[1]).getByRole('button', {name:'Order Detail'}).click();
    await expect(shopper.getByLabel('Close Order Detail Modal')).toBeVisible();
    await expect.soft(shopper.locator('body')).not.toContainText(ids[1], {timeout:1000});
    await shopper.getByRole('button', {name:/Claim & open chat/i}).last().click();
    await expect(shopper.getByLabel('Chat message to buyer')).toBeVisible();
    await expect.poll(async () => (await read('orders/' + ids[1])).assignedRiderUid?.stringValue).toBe(rider.uid);
    expect((await read('orders/' + ids[0])).marketplaceOpen.booleanValue).toBe(true);
    await expect(shopper.locator('body')).not.toContainText(ids[1]);
  } finally {
    await Promise.all(contexts.map(ctx => ctx.close()));
  }
});

test('Rider navigation keeps all five titles readable and separates KYC from earnings', async ({page}, testInfo) => {
  const [buyer, rider] = await Promise.all([createFixtureUser('buyer'), createFixtureUser('rider')]);
  const id = randomUUID();
  const buyerName = 'Samra Khan with a long customer name';
  await seedDocument('orders/' + id, {
    id, buyerUid: buyer.uid, buyerName, assignedRiderUid: rider.uid, assignedRiderId: rider.uid,
    assignedRiderName: rider.fullName, title: 'Test sourcing request', targetMarket: 'Lahore',
    quantity: 1, status: 'Quote Received - Action Required', marketplaceOpen: false,
    destinationAddress: 'Private', serverCreatedAt: new Date(), serverUpdatedAt: new Date(),
  });
  await signIn(page, 'rider-dashboard', 'Rider', rider.email);
  const nav = page.getByRole('navigation', {name:'Rider Portal Pages'});
  await expect(nav.getByTitle(buyerName)).toBeVisible();
  const destinations = [
    ['Lahore Orders', 'Available Lahore Orders Page'],
    ['Buyer Chat & Price', 'Live Buyer Chat and Fixed Product Price Page'],
    ['Purchase & Handover', 'Purchase and PakWay House Handover'],
    ['Earnings & Withdraw', 'Rider Earnings and Withdrawals Page'],
    ['Profile & KYC', 'Rider Profile and KYC Page'],
  ];
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1280, 1024, 768, 390, 320]) {
    await page.setViewportSize({width, height:900});
    await nav.screenshot({path:testInfo.outputPath('rider-nav-' + width + '.png'), animations:'disabled'});
    const rows = await nav.getByRole('button').evaluateAll(buttons => buttons.map(b => b.offsetTop));
    expect(new Set(rows).size).toBe(width >= 1024 ? 1 : 3);
    for (const [title] of destinations) {
      const label = nav.getByText(title, {exact:true});
      await expect(label).toBeVisible();
      expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
    }
  }
  for (const width of [390, 1280]) {
    await page.setViewportSize({width, height:900});
    for (const [title, region] of [...destinations.slice(1), destinations[0]]) {
      const button = nav.getByRole('button').filter({hasText:title});
      await button.click();
      await expect(button).toHaveAttribute('aria-current', 'page');
      await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
      await expect(page.getByRole('region', {name:region})).toBeVisible();
    }
  }
});

test('Rider claims a request and opens chat while other Riders lose access', async ({browser, baseURL}) => {
  test.setTimeout(90000);
  const [buyer, rider, otherRider] = await Promise.all([
    createFixtureUser('buyer'), createFixtureUser('rider'), createFixtureUser('rider'),
  ]);
  const id = await seedReviewOrder(buyer.uid, 'Approved - Live in Rider Marketplace');
  const secondId = await seedReviewOrder(buyer.uid, 'Approved - Live in Rider Marketplace');
  const context = await browser.newContext({baseURL});
  try {
    const page = await context.newPage();
    await signIn(page, 'rider-dashboard', 'Rider', rider.email);
    await page.getByTestId('order-' + id).getByRole('button', {name: 'Claim & Open Chat'}).click();
    await expect(page.getByLabel('Chat message to buyer')).toBeVisible();
    await expect.poll(async () => (await read('orders/' + id)).assignedRiderUid?.stringValue).toBe(rider.uid);
    const claimedId = id;
    expect((await read('orders/' + claimedId)).marketplaceOpen.booleanValue).toBe(false);
    expect((await read('riderAssignments/' + rider.uid)).orderId.stringValue).toBe(claimedId);
    const secondClaim = await page.evaluate(async (secondOrderId) => {
      const serviceModule = '/src/services/firestoreSync.ts';
      const firebaseModule = '/src/firebase.ts';
      const {claimMarketplaceOrder} = await import(serviceModule);
      const {auth} = await import(firebaseModule);
      try {
        await claimMarketplaceOrder(secondOrderId, auth.currentUser, {fullName: 'Test Rider', city: 'Lahore', rating: 4.9});
        return 'claimed';
      } catch (error) {
        return error.code || error.message;
      }
    }, secondId);
    expect(secondClaim).toBe('permission-denied');
    expect((await read('orders/' + secondId)).marketplaceOpen.booleanValue).toBe(true);
    const denied = await fetch(documents + '/orders/' + claimedId, {
      headers: {Authorization: 'Bearer ' + otherRider.idToken},
    });
    expect(denied.status).toBe(403);
    await page.getByLabel('Chat message to buyer').fill('Test message from rider');
    await page.getByRole('button', {name: 'Send', exact: true}).click();
    await expect.poll(async () => (await read('orders/' + claimedId)).chatMessages?.arrayValue?.values?.length || 0).toBe(1);
  } finally {
    await context.close();
  }
});

test('PakWay House handover releases Rider slot while Buyer tracking stays open', async ({browser, baseURL}) => {
  test.setTimeout(90000);
  const [buyer, rider] = await Promise.all([
    createFixtureUser('buyer'), createFixtureUser('rider'),
  ]);
  const handedOverId = 'handed-over-' + randomUUID();
  const nextOrderId = await seedReviewOrder(buyer.uid, 'Approved - Live in Rider Marketplace');
  await seedDocument('orders/' + handedOverId, {
    id: handedOverId, buyerUid: buyer.uid, buyerName: buyer.fullName,
    title: 'Parcel already at PakWay House', description: 'Tracking continues for buyer',
    targetMarket: 'Lahore', quantity: 1, destinationAddress: 'Private',
    status: 'Submitted to PakWay House', marketplaceOpen: false,
    assignedRiderUid: rider.uid, assignedRiderId: rider.uid,
    serverCreatedAt: new Date(), serverUpdatedAt: new Date(),
  });
  await seedDocument('riderAssignments/' + rider.uid, {orderId: handedOverId});
  const context = await browser.newContext({baseURL});
  try {
    const page = await context.newPage();
    await signIn(page, 'rider-dashboard', 'Rider', rider.email);
    await expect(page.getByTestId('order-' + nextOrderId)).toBeVisible();
    await expect(page.getByTestId('order-' + handedOverId)).toBeHidden();
    await page.getByRole('button', {name: /03 .*Purchase & Handover/}).click();
    await expect(page.getByText('PakWay House handover complete')).toBeVisible();
    await page.getByRole('button', {name: /01 .*Orders/}).click();
    await page.getByTestId('order-' + nextOrderId).getByRole('button', {name: 'Claim & Open Chat'}).click();
    await expect.poll(async () => (await read('riderAssignments/' + rider.uid)).orderId?.stringValue).toBe(nextOrderId);
    const previousOrder = await read('orders/' + handedOverId);
    expect(previousOrder.status.stringValue).toBe('Submitted to PakWay House');
    expect(previousOrder.assignedRiderUid.stringValue).toBe(rider.uid);
  } finally {
    await context.close();
  }
});

test('Admin rejects pending and unclaimed marketplace requests', async ({browser, baseURL}) => {
  test.setTimeout(90000);
  const buyer = await createFixtureUser('buyer');
  const ids = [await seedReviewOrder(buyer.uid),
    await seedReviewOrder(buyer.uid, 'Approved - Live in Rider Marketplace')];
  const context = await browser.newContext({baseURL});
  try {
    const page = await context.newPage();
    await signInEmulatorAdmin(page);
    await page.getByRole('button', {name: /Customer Requests/}).click();
    for (const id of ids) {
      await page.getByTestId('order-' + id).getByRole('button', {name: 'Reject', exact: true}).click();
      await expect.poll(async () => (await read('orders/' + id)).status?.stringValue).toBe('Rejected by Admin');
      expect((await read('orders/' + id)).marketplaceOpen.booleanValue).toBe(false);
      expect((await read('orderDeliveries/' + id)).destinationAddress.stringValue).toBe('Test delivery address');
    }
  } finally {
    await context.close();
  }
});

test('Admin-blocked Buyer cannot read or act on sourcing orders', async () => {
  const blocked = await createFixtureUser('buyer');
  const active = await createFixtureUser('buyer');
  const blockedOrderId = 'blocked-' + randomUUID();
  const activeOrderId = 'active-' + randomUUID();
  await seedDocument('users/' + blocked.uid, {
    uid: blocked.uid,
    role: 'buyer',
    fullName: blocked.fullName,
    city: 'Lahore',
    profileCompleted: true,
    verificationStatus: 'Verified Buyer',
    isBlocked: true,
    serverCreatedAt: new Date(),
    serverUpdatedAt: new Date(),
  });
  await seedDocument('orders/' + blockedOrderId, {id: blockedOrderId, buyerUid: blocked.uid});
  await seedDocument('orders/' + activeOrderId, {id: activeOrderId, buyerUid: active.uid});

  const blockedRead = await fetch(documents + '/orders/' + blockedOrderId, {
    headers: {Authorization: 'Bearer ' + blocked.idToken},
  });
  const activeRead = await fetch(documents + '/orders/' + activeOrderId, {
    headers: {Authorization: 'Bearer ' + active.idToken},
  });
  expect(blockedRead.status).toBe(403);
  expect(activeRead.status).toBe(200);
});

test('Admin Verify waits for legacy delivery address migration before opening Rider marketplace', async ({browser, baseURL}) => {
  test.setTimeout(60000);
  const buyer = await createFixtureUser('buyer');
  const orderId = 'legacy-approve-' + randomUUID();
  const legacyAddress = 'Legacy Test Buyer, 81 Garden Road, Leeds, Yorkshire LS1 1AB, United Kingdom (+447700900000)';
  await seedDocument('orders/' + orderId, {
    id: orderId,
    buyerUid: buyer.uid,
    title: 'Legacy blue fabric',
    description: 'Navy cotton, 3 metres',
    targetMarket: 'Lahore',
    quantity: 1,
    destinationAddress: legacyAddress,
    buyerName: 'Legacy Test Buyer',
    buyerCountry: 'United Kingdom',
    status: 'Pending Admin Review',
    marketplaceOpen: false,
    createdAt: 'Today',
    serverCreatedAt: new Date(),
    serverUpdatedAt: new Date(),
  });

  const context = await browser.newContext({baseURL});
  try {
    const admin = await context.newPage();
    await signInEmulatorAdmin(admin);
    await admin.getByRole('button', {name:/Customer Requests/}).click();
    const row = admin.getByTestId('order-' + orderId);
    const approvalResponsePromise = admin.waitForResponse((response) =>
      response.url().includes(`/api/admin/orders/${orderId}/approve`) &&
      response.request().method() === 'POST'
    );
    await row.getByRole('button', {name:'Verify', exact:true}).click();
    const approvalResponse = await approvalResponsePromise;
    expect(approvalResponse.status()).toBe(200);
    await expect.poll(async() => (await read('orders/' + orderId)).status?.stringValue)
      .toBe('Approved - Live in Rider Marketplace');
    const approvedOrder = await read('orders/' + orderId);
    expect(approvedOrder.destinationAddress.stringValue).toBe('Private');
    expect(approvedOrder.marketplaceOpen.booleanValue).toBe(true);
    const delivery = await read('orderDeliveries/' + orderId);
    expect(delivery.destinationAddress.stringValue).toBe(legacyAddress);
  } finally {
    await context.close();
  }
});

test('Admin approval falls back to Firestore Rules when the Admin API is unavailable', async ({browser, baseURL}) => {
  const buyer = await createFixtureUser('buyer');
  const orderId = 'rules-approve-' + randomUUID();
  await seedDocument('orders/' + orderId, {
    id: orderId,
    buyerUid: buyer.uid,
    title: 'Private address test order',
    description: 'Blue cotton fabric',
    targetMarket: 'Lahore',
    quantity: 1,
    destinationAddress: 'Private',
    status: 'Pending Admin Review',
    marketplaceOpen: false,
    createdAt: 'Today',
    serverCreatedAt: new Date(),
    serverUpdatedAt: new Date(),
  });
  await seedDocument('orderDeliveries/' + orderId, {
    buyerUid: buyer.uid,
    destinationAddress: 'Private delivery fixture',
  });

  const context = await browser.newContext({baseURL});
  try {
    const admin = await context.newPage();
    const approvalCommits = [];
    admin.on('request', (request) => {
      if (request.method() !== 'POST' || !request.url().includes('documents:commit')) return;
      try {
        approvalCommits.push(JSON.parse(request.postData() || '{}'));
      } catch {
        // Ignore non JSON requests from Firestore's other transports.
      }
    });
    await signInEmulatorAdmin(admin);
    await admin.route(`**/api/admin/orders/${orderId}/approve`, (route) => route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({error: 'Admin API unavailable in this test.'}),
    }));
    await admin.getByRole('button', {name:/Customer Requests/}).click();
    const row = admin.getByTestId('order-' + orderId);
    const fallbackResponsePromise = admin.waitForResponse((response) =>
      response.url().includes(`/api/admin/orders/${orderId}/approve`)
    );
    await row.getByRole('button', {name:'Verify', exact:true}).click();
    expect((await fallbackResponsePromise).status()).toBe(503);
    await expect.poll(async() => (await read('orders/' + orderId)).status?.stringValue)
      .toBe('Approved - Live in Rider Marketplace');
    const approvedOrder = await read('orders/' + orderId);
    expect(approvedOrder.marketplaceOpen.booleanValue).toBe(true);
    expect(approvedOrder.destinationAddress.stringValue).toBe('Private');
    const approvalCommit = approvalCommits.find(({writes = []}) => writes.some((write) =>
      write.update?.name?.endsWith(`/orders/${orderId}`)
    ));
    expect(approvalCommit).toBeTruthy();
    expect(approvalCommit.writes.some((write) =>
      write.verify?.endsWith(`/orderDeliveries/${orderId}`)
    )).toBe(false);
  } finally {
    await context.close();
  }
});

test('Admin block, unblock, profile removal and Auth deletion persist in Firebase emulators', async ({browser, baseURL}) => {
  test.setTimeout(90000);
  const context = await browser.newContext({baseURL});
  try {
    const admin = await context.newPage();
    const fallbackBuyer = await createFixtureUser('buyer');
    const fallbackOrderId = 'admin-block-' + randomUUID();
    await seedDocument('orders/' + fallbackOrderId, {id: fallbackOrderId, buyerUid: fallbackBuyer.uid});
    await signInEmulatorAdmin(admin);
    await admin.getByRole('button', {name:/Users & Approvals/}).click();

    const fallbackRow = admin.getByTestId('account-' + fallbackBuyer.uid);
    await fallbackRow.getByRole('button', {name:'Block Buyer'}).click();
    await expect.poll(async() => (await read('users/' + fallbackBuyer.uid)).verificationStatus?.stringValue)
      .toBe('Blocked by Admin');
    const blockedOrderRead = await fetch(documents + '/orders/' + fallbackOrderId, {
      headers: {Authorization: 'Bearer ' + fallbackBuyer.idToken},
    });
    expect(blockedOrderRead.status).toBe(403);

    await fallbackRow.getByRole('button', {name:'Unblock Buyer'}).click();
    await expect.poll(async() => (await read('users/' + fallbackBuyer.uid)).verificationStatus?.stringValue)
      .toBe('Verified Buyer');
    const restoredOrderRead = await fetch(documents + '/orders/' + fallbackOrderId, {
      headers: {Authorization: 'Bearer ' + fallbackBuyer.idToken},
    });
    expect(restoredOrderRead.status).toBe(200);

    // Exercise the Firestore tombstone path when the server cannot remove Firebase Auth.
    await admin.route('**/api/admin/users/' + fallbackBuyer.uid, route => route.abort());
    admin.once('dialog', dialog => dialog.accept());
    await fallbackRow.getByRole('button', {name:'Delete User'}).click();
    await expect.poll(async() => (await read('users/' + fallbackBuyer.uid)).verificationStatus?.stringValue)
      .toBe('Deleted by Admin');
    await expect(admin.getByTestId('account-' + fallbackBuyer.uid)).toHaveCount(0);
    await expect(admin.getByText(/Firebase sign-in could not be deleted from this server/i)).toBeVisible();
    expect((await fetch(documents + '/users/' + fallbackBuyer.uid + '/private/info', {headers:owner})).status).toBe(404);
    expect((await fetch(documents + '/orders/' + fallbackOrderId, {headers:owner})).status).toBe(200);
    const deletedBuyerOrderRead = await fetch(documents + '/orders/' + fallbackOrderId, {
      headers: {Authorization: 'Bearer ' + fallbackBuyer.idToken},
    });
    expect(deletedBuyerOrderRead.status).toBe(403);

    // Exercise the server path that removes both the Firebase Auth identity and profile.
    const authBuyer = await createFixtureUser('buyer');
    await admin.reload();
    await admin.getByRole('button', {name:/Users & Approvals/}).click();
    const authRow = admin.getByTestId('account-' + authBuyer.uid);
    admin.once('dialog', dialog => dialog.accept());
    await authRow.getByRole('button', {name:'Delete User'}).click();
    await expect(admin.getByTestId('account-' + authBuyer.uid)).toHaveCount(0);
    await expect(admin.getByText('User account for ' + authBuyer.fullName + ' was deleted.')).toBeVisible();
    expect((await fetch(documents + '/users/' + authBuyer.uid, {headers:owner})).status).toBe(404);
    const authUsers = await responseData(await fetch(
      'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-pakway/accounts:batchGet?maxResults=1000',
    ));
    expect(authUsers.users?.some(user => user.localId === authBuyer.uid)).toBe(false);
  } finally {
    await context.close();
  }
});

async function signup(page, role, email) {
  await page.goto('/?page=auth&mode=signup&role=' + role);
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button',{name:new RegExp('Continue with Google as '+role,'i')}).click()]);
  await expect(popup).toHaveURL(/^http:\/\/127\.0\.0\.1:9099\//);
  const addAccount = popup.getByRole('button', {name: /Add new account/i});
  const identity = popup.locator('input[type=text]:visible');
  await addAccount.or(identity.first()).first().waitFor();
  if (await addAccount.isVisible()) await addAccount.click();
  await identity.nth(0).fill(email);
  await identity.nth(1).fill('Audit ' + role);
  await popup.getByRole('button',{name:'Sign in with Google.com'}).click();
  if (role === 'rider') {
    await page.getByPlaceholder('0300 1234567').fill('03001234567');
    const address = page.getByLabel('Home Address (Lahore)');
    await expect(address).toHaveAttribute('required', '');
    await expect(page.locator('select').filter({hasText:'Lahore Hub'})).toHaveCount(0);
    await address.fill('  42 Demo Road, Gulberg  ');
  } else {
    await page.getByPlaceholder('Street address, apartment or house number').fill('34 Demo Lane');
    await page.getByPlaceholder('City',{exact:true}).fill('Leeds');
    await page.getByPlaceholder('State / County').fill('Yorkshire');
    await page.getByPlaceholder('Postal Code').fill('LS1 1AB');
  }
  for (const input of await page.locator('form input[type=file]').all()) await input.setInputFiles(receipt);
  await page.getByRole('button',{name:new RegExp('Submit '+role+' Application','i')}).click();
  await expect(page).toHaveURL(new RegExp('page='+(role==='buyer'?'customer':'rider')+'-dashboard'));
  const {users} = await responseData(await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-pakway/accounts:batchGet?maxResults=1000',{ headers:owner }));
  return users.find(u=>u.email===email).localId;
}

test('Rider signup assigns Lahore and keeps the home address private', async ({page, browser, baseURL}) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(15000);
  const uid = await signup(page, 'rider', `address-${randomUUID()}@example.test`);
  const profile = await read('users/' + uid);
  expect(profile.city.stringValue).toBe('Lahore Hub');
  expect(profile.homeAddress).toBeUndefined();
  expect((await read('users/' + uid + '/private/info')).homeAddress.stringValue).toBe('42 Demo Road, Gulberg');
  await page.reload();
  await page.getByRole('button', {name:'Edit / Update KYC Details'}).click();
  const city = page.getByLabel('Assigned City');
  await expect(city).toHaveValue('Lahore Hub');
  await expect(city).not.toBeEditable();
  const address = page.getByPlaceholder('House no., street, area');
  await expect(address).toHaveValue('42 Demo Road, Gulberg');
  await address.fill('17 Demo Lane, Jallo');
  await page.getByPlaceholder('35202-1234567-1').fill('35202-1234567-1');
  await page.getByRole('button', {name:'Submit KYC Application for Admin Approval'}).click();
  await expect.poll(async () => (await read('users/' + uid + '/private/info')).homeAddress.stringValue)
    .toBe('17 Demo Lane, Jallo');
  expect((await read('users/' + uid)).city.stringValue).toBe('Lahore Hub');
  const admin = await browser.newPage({ baseURL });
  try {
    await signInEmulatorAdmin(admin);
    await admin.getByRole('button', {name:/Users & Approvals/}).click();
    await admin.getByTestId('account-' + uid).getByRole('button', {name:'Details', exact:true}).click();
    await expect(admin.getByText('17 Demo Lane, Jallo', {exact:true}).first()).toBeVisible();
  } finally {
    await admin.close();
  }
});

test('Google applications, Admin review, private delivery, exclusive rider claims, chat and release', async ({browser, baseURL}) => {
  test.setTimeout(150000);
  const contexts=await Promise.all(Array.from({length:4},()=>browser.newContext({baseURL})));
  for (const context of contexts) context.setDefaultTimeout(15000);
  try {
    const [buyer,rider,admin,other]=await Promise.all(contexts.map(ctx=>ctx.newPage()));
    const suffix=randomUUID();
    const buyerUid=await signup(buyer,'buyer',`buyer-${suffix}@example.test`);
    await expect.poll(async()=>(await read('users/'+buyerUid)).verificationStatus?.stringValue).toBe('Verified Buyer');
    const riderUid=await signup(rider,'rider',`rider-${suffix}@example.test`);
    await expect.poll(async()=>(await read('users/'+riderUid+'/private/info')).licenseDataUrl?.stringValue).toMatch(/^data:image\//);
    await signInEmulatorAdmin(admin);
    await admin.getByRole('button',{name:/Users & Approvals/}).click();
    const riderRow=admin.getByTestId('account-'+riderUid);
    await riderRow.getByRole('button',{name:'Details',exact:true}).click();
    await admin.getByRole('button',{name:receipt.name,exact:true}).first().click();
    await expect(admin.locator('img').filter({visible:true}).last()).toBeVisible();
    await admin.reload();
    await admin.getByRole('button',{name:/Users & Approvals/}).click();
    await riderRow.getByRole('button',{name:'Approve KYC',exact:true}).click();
    await buyer.getByRole('button',{name:'Request New Source',exact:true}).click();
    await buyer.getByPlaceholder('e.g. Clothes, Shoes, Mithai, Fabric').fill('Fabric');
    await buyer.getByPlaceholder('e.g. Unstitched 3-Piece Lawn Suit').fill('Audit fabric '+suffix);
    await buyer.getByPlaceholder(/Describe exact color/).fill('Blue cotton');
    await buyer.getByRole('button', {name:'Yes, I Know the Price'}).click();
    await buyer.getByLabel(/Estimated Product Price/).fill('42.5');
    await buyer.getByPlaceholder(/e.g. \+1 \/ \+44/).fill('+447700900000');
    await buyer.getByRole('button',{name:'Submit Request Source',exact:true}).click();
    await expect(buyer.getByText('Status: Request Source Pending')).toBeVisible();
    const orderId=(await buyer.locator('[data-testid^="order-"]').first().getAttribute('data-testid')).slice(6);
    const requestDoc = await read('orders/'+orderId);
    expect(requestDoc.destinationAddress.stringValue).toBe('Private');
    const requestItem = requestDoc.items.arrayValue.values[0].mapValue.fields;
    expect(requestItem.priceKnown.booleanValue).toBe(true);
    expect(Number(requestItem.estimatedPriceUSD.doubleValue ?? requestItem.estimatedPriceUSD.integerValue)).toBe(42.5);
    expect((await read('orderDeliveries/'+orderId)).destinationAddress.stringValue).toContain('34 Demo Lane');
    await admin.getByRole('button',{name:/Customer Requests/}).click();
    const adminOrder = admin.getByTestId('order-'+orderId);
    await adminOrder.getByRole('button',{name:'Details',exact:true}).click();
    await expect(admin.getByText(/Buyer's estimated product price: \$42\.50 USD/)).toBeVisible();
    await admin.getByLabel('Close modal').click();
    await adminOrder.getByRole('button',{name:'Verify',exact:true}).click();
    await expect.poll(async()=>(await read('orders/'+orderId)).marketplaceOpen.booleanValue).toBe(true);
    const otherUser=await createFixtureUser('rider');
    await signIn(other,'rider-dashboard','Rider',otherUser.email);
    await expect(other.getByTestId('order-'+orderId)).toBeVisible();
    const riderOrder = rider.getByTestId('order-'+orderId);
    await expect(riderOrder.getByText('Buyer estimate: $42.50')).toBeVisible();
    await riderOrder.getByRole('button',{name:'Order Detail'}).click();
    await expect(rider.getByText('Customer Price Idea: $42.50 USD')).toBeVisible();
    await rider.getByLabel('Close Order Detail Modal').click();
    await rider.getByTestId('order-'+orderId).getByRole('button',{name:'Claim & Open Chat',exact:true}).click();
    await expect(other.getByTestId('order-'+orderId)).toBeHidden();
    const secondId = 'busy-' + suffix;
    await seedDocument('orders/'+secondId, {id:secondId,buyerUid,title:'Second open test request',targetMarket:'Lahore',quantity:1,status:'Approved - Live in Rider Marketplace',marketplaceOpen:true,destinationAddress:'Private'});
    await expect(other.getByTestId('order-'+secondId)).toBeVisible();
    await rider.getByRole('button',{name:/01 Lahore Orders/}).click();
    await expect(rider.getByTestId('order-'+secondId)).toBeHidden();
    await rider.getByTestId('order-'+orderId).getByRole('button',{name:/Open Buyer Chat/}).click();
    await buyer.getByRole('button',{name:'Live Chat',exact:true}).click();
    await rider.getByPlaceholder('Message your buyer…').fill('I found blue cotton.');
    await rider.getByPlaceholder('Message your buyer…').press('Enter');
    await expect(buyer.getByText('I found blue cotton.',{exact:true})).toBeVisible();
    await buyer.getByPlaceholder('Message your rider…').fill('Please check the shade.');
    await buyer.getByPlaceholder('Message your rider…').press('Enter');
    await expect(rider.getByText('Please check the shade.',{exact:true})).toBeVisible();
    await buyer.getByRole('button',{name:/Deal Not Made/}).click();
    await expect(other.getByTestId('order-'+orderId)).toBeVisible();
    const released=await read('orders/'+orderId);
    expect(released.assignedRiderUid).toBeUndefined();
    expect(released.declinedRiderIds.arrayValue.values).toContainEqual({stringValue:riderUid});
    expect((await read('riderAssignments/'+riderUid)).orderId.stringValue).toBe(orderId);
    const availableAfterRelease='available-'+suffix;
    await seedDocument('orders/'+availableAfterRelease,{
      id:availableAfterRelease,buyerUid,title:'Request after rider switch',targetMarket:'Lahore',
      quantity:1,status:'Approved - Live in Rider Marketplace',marketplaceOpen:true,destinationAddress:'Private',
    });
    await rider.getByRole('button',{name:/01 Lahore Orders/}).click();
    await expect(rider.getByTestId('order-'+availableAfterRelease)).toBeVisible();
    await rider.getByTestId('order-'+availableAfterRelease).getByRole('button',{name:'Claim & Open Chat',exact:true}).click();
    await expect.poll(async()=>(await read('riderAssignments/'+riderUid)).orderId?.stringValue).toBe(availableAfterRelease);
    await other.getByTestId('order-'+orderId).getByRole('button',{name:'Claim & Open Chat',exact:true}).click();
    await expect.poll(async()=>(await read('orders/'+orderId)).assignedRiderUid?.stringValue).toBe(otherUser.uid);
    await other.getByLabel(/Product Price Final/).fill('39');
    await other.getByRole('button',{name:/Lock Product Price Final/}).click();
    await buyer.getByRole('button',{name:'Live Chat',exact:true}).click();
    await buyer.getByLabel('Scam price complaint reason').fill('Quoted price differs from the shop.');
    await buyer.getByRole('button',{name:/Report Wrong \/ Scam Price/}).click();
    await admin.getByRole('button',{name:/Scam Price Issues/}).click();
    const issue = admin.getByTestId('order-'+orderId);
    await issue.getByRole('button',{name:/Clear Scam Price/}).click();
    await expect.poll(async()=>(await read('orders/'+orderId)).marketplaceOpen.booleanValue).toBe(true);
    await expect.poll(async()=>(await read('orders/'+orderId)).declinedRiderIds.arrayValue.values).toContainEqual({stringValue:otherUser.uid});
  } finally { await Promise.all(contexts.map(ctx=>ctx.close())); }
});

test('Rider vendor receipt updates customer tracking without an Admin review', async ({browser,baseURL}) => {
  test.setTimeout(90000);
  const [buyer,rider]=await Promise.all([createFixtureUser('buyer'),createFixtureUser('rider')]);
  const id='vendor-proof-'+randomUUID();
  await seedDocument('orders/'+id,{
    id,buyerUid:buyer.uid,buyerName:buyer.fullName,assignedRiderUid:rider.uid,
    assignedRiderId:rider.uid,assignedRiderName:rider.fullName,title:'Vendor receipt tracking item',
    targetMarket:'Lahore',quantity:1,destinationAddress:'Private',
    status:'Payment Verified - Proceed with Purchase & Dispatch',marketplaceOpen:false,
    productAmountUSD:25,riderServiceFeeUSD:5,pakwayServiceFeeUSD:1.5,
    lockedPriceUSD:31.5,lockedPricePKR:8757,paymentSuccess:true,
  });
  const contexts=await Promise.all(Array.from({length:3},()=>browser.newContext({baseURL})));
  try {
    const [buyerPage,riderPage,adminPage]=await Promise.all(contexts.map(context=>context.newPage()));
    await signIn(buyerPage,'customer-dashboard','Buyer',buyer.email);
    await signIn(riderPage,'rider-dashboard','Rider',rider.email);
    const purchaseNav=riderPage.getByRole('button',{name:/03 Purchase & Handover/});
    await purchaseNav.click();
    const riderOrder=riderPage.getByTestId('order-'+id);
    await riderOrder.getByLabel('Vendor price receipt Required').setInputFiles(receipt);
    await riderOrder.getByRole('button',{name:'Share receipt & continue'}).click();
    await expect.poll(async()=>(await read('orders/'+id)).status.stringValue).toBe('Vendor Receipt Uploaded');
    await expect.poll(async()=>(await read('orders/'+id)).vendorReceipt?.dataUrl?.stringValue).toMatch(/^data:image\//);
    await buyerPage.getByTestId('order-'+id).getByRole('button',{name:'Open Order Tracking →'}).click();
    await expect(buyerPage.getByAltText('Rider’s vendor price receipt')).toBeVisible();
    await expect(buyerPage.getByText(/needs no Admin approval/i)).toBeVisible();
    await signInEmulatorAdmin(adminPage);
    await adminPage.getByRole('button',{name:/Payment Verification/}).click();
    const adminOrder=adminPage.getByTestId('order-'+id);
    await expect(adminOrder.getByText('Receipt shared · no review required')).toBeVisible();
    await expect(adminOrder.getByRole('button',{name:'Verify',exact:true})).toHaveCount(0);
    await expect(adminOrder.getByRole('button',{name:'Reject',exact:true})).toHaveCount(0);
    await riderOrder.getByRole('button',{name:'Product collected'}).click();
    await expect.poll(async()=>(await read('orders/'+id)).status.stringValue).toBe('Purchased - Awaiting PakWay House Handover');
  } finally {
    await Promise.all(contexts.map(context=>context.close()));
  }
});

test('password recovery issues an emulator reset link and sign-out protects the rider dashboard', async ({page}) => {
  const rider = await createFixtureUser('rider');
  await page.goto('/?page=rider-dashboard');
  await page.getByPlaceholder('you@example.com').fill(rider.email);
  await page.getByRole('button', {name:'Forgot password?'}).click();
  await expect(page.getByText('Password reset email sent to '+rider.email, {exact:false})).toBeVisible();
  const endpoint = 'http://127.0.0.1:9099/emulator/v1/projects/demo-pakway/oobCodes';
  const {oobCodes} = await responseData(await fetch(endpoint));
  expect(oobCodes.some(entry => entry.email === rider.email && entry.requestType === 'PASSWORD_RESET')).toBe(true);
  await signIn(page,'rider-dashboard','Rider',rider.email);
  await page.getByRole('button', {name:'Log Out'}).click();
  await page.goto('/?page=rider-dashboard');
  await expect(page.getByRole('heading', {name:'Rider Sign In'})).toBeVisible();
});

test('Admin catalog CRUD, fee updates and ledger navigation', async ({page})=>{
  await signInEmulatorAdmin(page);
  for(const name of ['Users & Approvals','Rider KYC Docs','Master Order History','Scam Price Issues','Payment Verification','PakWay 5% Ledger','Rider Amount Ledger','Article List']){
    await page.getByRole('button',{name:new RegExp('^'+name)}).first().click();
  }
  const title='Audit textile '+randomUUID();
  const field=page.getByPlaceholder(/Type any article title/);
  await field.fill(title);
  await page.getByRole('button',{name:'Add Article to Landing Page'}).click();
  const card=page.locator('[data-testid^=article-]').filter({hasText:title});
  await expect(card).toBeVisible();
  const id=(await card.getAttribute('data-testid')).slice(8);
  expect((await read('articles/'+id)).shopName.stringValue).toBe(title);
  await card.getByRole('button',{name:'Edit Article'}).click();
  await field.fill(title+' (updated)');
  await page.getByRole('button',{name:/Save Article Changes/}).click();
  await expect.poll(async()=>(await read('articles/'+id)).shopName.stringValue).toBe(title+' (updated)');
  await card.getByRole('button',{name:'Remove',exact:true}).click();
  await expect.poll(async()=>(await fetch(documents+'/articles/'+id,{headers:owner})).status).toBe(404);
  const orderId='locked-'+randomUUID();
  await seedDocument('settings/riderFeeConfig',{regularPerOrderFeeUSD:15,extraFullDayFeeUSD:35});
  await seedDocument('orders/'+orderId,{id:orderId,title:'Locked order',buyerUid:'demo-owner',status:'Deal Locked - Awaiting Bank Deposit',destinationAddress:'Private',productAmountUSD:90,lockedPriceUSD:110.25,marketplaceOpen:false,productPriceFinalizedByCustomer:true});
  await page.getByRole('button',{name:/Rider Service Fee/}).click();
  const regular=page.locator('#admin-regular-rider-fee-input');
  const original=await regular.inputValue();
  try{
    await regular.fill('21');
    await page.getByRole('button',{name:'Save Fixed Rider Service Fees'}).click();
    await expect.poll(async()=>(await read('settings/riderFeeConfig')).regularPerOrderFeeUSD.integerValue).toBe('21');
    expect((await read('orders/'+orderId)).lockedPriceUSD.doubleValue).toBe(110.25);
  }finally{
    await regular.fill(original);
    await page.getByRole('button',{name:'Save Fixed Rider Service Fees'}).click();
    await expect.poll(async()=>Number((await read('settings/riderFeeConfig')).regularPerOrderFeeUSD.integerValue)).toBe(Number(original));
  }
});
test('Payment invoice shows locked totals and supports mobile receipt replacement', async ({page, context, request, baseURL}, testInfo) => {
  test.setTimeout(90000);
  const buyer = await createFixtureUser('buyer');
  const id = randomUUID();
  await seedDocument('orders/' + id, {
    id, buyerUid: buyer.uid, buyerName: 'Samra Khan', assignedRiderUid: 'demo-rider',
    title: 'Brulee Coffee Lounge Shirt', targetMarket: 'Lahore', quantity: 1,
    status: 'Deal Locked - Awaiting Bank Deposit', marketplaceOpen: false,
    productAmountUSD: 30, riderServiceFeeUSD: 5, pakwayServiceFeeUSD: 1.75,
    lockedPriceUSD: 36.75, lockedPricePKR: 10217, destinationAddress: 'Private',
    serverCreatedAt: new Date(), serverUpdatedAt: new Date(),
  });
  await signIn(page, 'customer-dashboard', 'Buyer', buyer.email);
  await page.getByRole('button', {name:/Open Bank Deposit/}).click();
  const panel = page.getByTestId('payment-panel');
  const invoice = panel.getByRole('region', {name:'Invoice summary'});
  for (const text of ['$36.75', 'PKR 10,217', '$30.00', '$5.00', 'PakWay fee (5%)', '$1.75', 'Samra Khan']) {
    await expect(invoice.getByText(text, {exact:true})).toBeVisible();
  }
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {origin:baseURL});
  await panel.getByRole('button', {name:'Copy', exact:true}).click();
  await expect(panel.getByText('Copied', {exact:true})).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('PK36ABPA0001480010048291');
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1280, 768, 390, 320]) {
    await page.setViewportSize({width, height:1550});
    await panel.screenshot({path:testInfo.outputPath('payment-' + width + '.png'), animations:'disabled'});
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
  }
  const file = panel.locator('input[type=file]');
  await file.setInputFiles(receipt);
  await expect(panel.getByText(receipt.name, {exact:true})).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await panel.getByRole('button', {name:/Replace/}).click();
  await (await chooser).setFiles({...receipt, name:'updated-receipt.png'});
  await expect(panel.getByText('updated-receipt.png', {exact:true})).toBeVisible();
  const config = await (await request.get('/api/stripe/config')).json();
  if (!config.enabled || config.publishableKey?.startsWith('pk_test_')) {
    await panel.getByRole('button', {name:'Card payment (Stripe)'}).click();
    await expect(panel.getByText(/credit or debit card via Stripe/)).toBeVisible();
    await expect(invoice.getByText('$36.75')).toBeVisible();
    await panel.getByRole('button', {name:'Bank deposit'}).click();
    await expect(panel.getByText('updated-receipt.png', {exact:true})).toBeVisible();
  }
  await panel.getByRole('button', {name:'Submit for verification'}).click();
  await expect.poll(async () => (await read('orders/' + id)).paymentScreenshot?.mapValue.fields.name.stringValue).toBe('updated-receipt.png');
});

test('Stripe test checkout persists one confirmed card payment and tolerates a retry', async ({page,request,browser,baseURL})=>{
  test.setTimeout(110000);
  const config=await (await request.get('/api/stripe/config')).json();
  test.skip(!config.enabled || !config.publishableKey?.startsWith('pk_test_'), 'A matched Stripe test-mode account is required.');
  const user=await createFixtureUser('buyer');
  const id='card-'+randomUUID();
  await seedDocument('orders/'+id,{id,buyerUid:user.uid,assignedRiderUid:'demo-rider',title:'Stripe QA order',productAmountUSD:30,lockedPriceUSD:47.25,lockedPricePKR:13136,quantity:1,targetMarket:'Lahore',status:'Deal Locked - Awaiting Bank Deposit',marketplaceOpen:false,destinationAddress:'Private',serverCreatedAt:new Date(),serverUpdatedAt:new Date()});
  await signIn(page,'customer-dashboard','Buyer',user.email);
  await page.getByRole('button',{name:/Open Bank Deposit/}).click();
  const created=page.waitForResponse(r=>r.url().endsWith('/api/stripe/create-payment-intent'));
  await page.getByRole('button',{name:'Card payment (Stripe)',exact:true}).click();
  const answer=await created;
  const intent=await answer.json();
  expect(answer.ok(),intent.error).toBe(true);
  expect(intent.amountCents).toBe(4725);
  const repeat=await answer.request().response();
  const authorization=(await repeat.request().allHeaders()).authorization;
  const again=await request.post('/api/stripe/create-payment-intent',{headers:{authorization},data:{orderId:id}});
  expect((await again.json()).paymentIntentId).toBe(intent.paymentIntentId);
  const card=page.frameLocator('iframe[title="Secure payment input frame"]').first();
  await card.locator('input[autocomplete="cc-number"]').fill('4242424242424242',{timeout:25000});
  await card.locator('input[autocomplete="cc-exp"]').fill('1235');
  await card.locator('input[autocomplete="cc-csc"]').fill('123');
  const postal=card.locator('input[autocomplete="postal-code"]');
  if(await postal.isVisible()) await postal.fill('10001');
  await page.locator('form').filter({has:page.locator('iframe')}).getByRole('button',{name:/Pay|Confirm/i}).click();
  await expect.poll(async()=>(await read('orders/'+id)).stripePaymentStatus?.stringValue,{timeout:35000}).toBe('succeeded');
  await expect(page.getByText('Verification Pending',{exact:true})).toBeVisible();
  const replay=await request.post('/api/stripe/confirm-payment',{headers:{authorization},data:{orderId:id,paymentIntentId:intent.paymentIntentId}});
  expect(replay.ok()).toBe(true);
  expect((await read('orders/'+id)).paymentSuccess.booleanValue).toBe(false);
  const adminContext = await browser.newContext({baseURL});
  try {
    const admin = await adminContext.newPage();
    await signInEmulatorAdmin(admin);
    await admin.getByRole('button', {name:/Payment Verification/}).click();
    const entry = admin.getByTestId('order-' + id);
    await entry.getByRole('button',{name:'Reject',exact:true}).click();
    await expect(page.getByRole('status').filter({hasText:'Your card payment was received'})).toBeVisible();
    await expect(page.getByRole('button',{name:/Re-upload deposit screenshot/})).toBeHidden();
    expect((await request.post('/api/stripe/create-payment-intent',{headers:{authorization},data:{orderId:id}})).ok()).toBe(false);
    await entry.getByRole('button',{name:/Verify/}).click();
    await expect.poll(async()=>(await read('orders/'+id)).paymentSuccess.booleanValue).toBe(true);
  } finally {
    await adminContext.close();
  }
});
