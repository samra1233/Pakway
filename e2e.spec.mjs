import { test, expect } from '@playwright/test';

test.use({ baseURL: process.env.PAKWAY_E2E_BASE_URL || 'http://localhost:3000', channel: 'chrome' });
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Shop Anything/ })).toBeVisible();
});

const paths = [
  ['Post a Sourcing Request', 'Buyer Account'],
  ['Join as Lahore Rider', 'Rider Application'],
  ['Join as a Lahore Rider', 'Rider Application'],
  ['Get Started Now', 'Buyer Account'],
  ['Create Overseas Buyer Account', 'Buyer Account'],
  ['Join as Local Shopper / Rider', 'Rider Application'],
  ['Rider Portal Login', 'Rider Sign In'],
];

test('Admin access stays hidden and Buyer/Rider sign-in uses Google only', async ({page}) => {
  const publicAdminEntry = page.getByRole('button', {name:/^(Admin Portal|Admin Portal Login|Admin Clearance Portal)$/});
  await expect(publicAdminEntry).toHaveCount(0);
  await page.getByRole('button', {name:'Rider Portal Login'}).click();
  await expect(publicAdminEntry).toHaveCount(0);
  await expect(page.getByPlaceholder('Enter your password')).toHaveCount(0);
  await expect(page.getByRole('button', {name:'Forgot password?'})).toHaveCount(0);
  await page.getByRole('button', {name:'Back to Home', exact:true}).click();
  const logo = page.locator('footer button').first();
  for (let i = 0; i < 7; i++) await logo.click({delay:50});
  await expect(page.getByRole('heading', {name:'Admin Portal Sign In'})).toBeVisible();
  expect(new URL(page.url()).searchParams.get('role')).toBeNull();
  await expect(publicAdminEntry).toHaveCount(0);
  await expect(page.getByPlaceholder('Enter master password')).toHaveCount(0);
});

test('Admin order approval API rejects unauthenticated requests', async ({request}) => {
  const response = await request.post('/api/admin/orders/unauthenticated-approval-check/approve');
  expect(response.status()).toBe(401);
  expect(await response.json()).toMatchObject({error:'Sign in with the authorized PakWay Admin account.'});
});

for (const [entry, heading] of paths) {
  test(entry, async ({ page }) => {
    const buttons = page.getByRole('button', { name: entry, exact: true });
    const count = await buttons.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      await buttons.nth(i).click();
      await expect(page.getByRole('heading', { name: heading })).toBeVisible();
      await page.getByRole('button', { name: 'Back to Home', exact: true }).click();
      await expect(page.getByRole('heading', { name: /Shop Anything/ })).toBeVisible();
    }
  });
}

test('a rider login link survives refresh and browser history navigation', async ({ page }) => {
  await page.getByRole('button', { name: 'Rider Portal Login' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Rider Sign In' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: /Shop Anything/ })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Rider Sign In' })).toBeVisible();
});

test('mobile menu and FAQ', async ({ page }) => {
  await page.setViewportSize({width:390,height:844});
  const toggle = page.getByRole('button', {name:'Toggle menu'});
  await toggle.click();
  const menu = page.getByRole('navigation', {name:'Mobile navigation'});
  await expect(menu).toBeVisible();
  await menu.getByRole('link', {name:/FAQ/i}).click();
  await expect(menu).toBeHidden();
  const questions = page.locator('#faq button');
  await expect(questions).toHaveCount(5);
  for (let i = 1; i <= 5; i++) {
    const question = questions.nth(i % 5);
    await question.click();
    await expect(question.locator('..').locator('p')).toBeVisible();
  }
});

test('Google-only sign-in supports Buyer and Rider roles', async ({ page }) => {
  await page.getByRole('button', {name:'Rider Portal Login'}).click();
  await expect(page.getByRole('button', {name:'Continue with Google as Rider'})).toBeVisible();
  await expect(page.getByPlaceholder('Enter your password')).toHaveCount(0);
  await page.getByRole('button',{name:'Overseas Buyer'}).click();
  await expect(page.getByRole('button', {name:'Continue with Google as Buyer'})).toBeVisible();
  await page.getByRole('button',{name:'Sign Up',exact:true}).click();
  await expect(page.getByRole('button',{name:'Continue with Google as Buyer'})).toBeVisible();
  await expect(page.getByPlaceholder('you@example.com')).toHaveCount(0);
});

test('footer section links and desktop navigation', async ({page}) => {
  await page.setViewportSize({width:1440,height:960});
  for (const link of await page.locator('a[href^="#"]:visible').all()) {
    const target = await link.getAttribute('href');
    await link.click();
    await expect(page.locator(target)).toBeInViewport({timeout:5000});
  }
});

test('Google authentication opens from rider signup', async ({page}) => {
  await page.getByRole('button',{name:'Join as Lahore Rider'}).click();
  const popup = page.waitForEvent('popup', {timeout:10000});
  await page.getByRole('button',{name:'Continue with Google as Rider'}).click();
  const auth = await popup;
  await expect(auth).toHaveURL(/accounts\.google\.com|firebaseapp\.com\/__\/auth\/handler/);
  await auth.close();
  await expect(page.getByRole('button',{name:'Continue with Google as Rider'})).toBeEnabled({timeout:15000});
});

test('Buyer and Rider login do not expose manual email or password recovery', async ({page}) => {
  await page.getByRole('button',{name:'Rider Portal Login'}).click();
  await expect(page.getByRole('button',{name:/Continue with Google as Rider/})).toBeVisible();
  await expect(page.getByRole('button',{name:/Forgot password/})).toHaveCount(0);
  await expect(page.getByPlaceholder('you@example.com')).toHaveCount(0);
});

test('Admin can block and unblock a Buyer from the account list and details', async ({page}) => {
  await page.route('**/buyer-block-fixture', async (route) => {
    const entry = await route.fetch({url: new URL('/', route.request().url()).href});
    const body = (await entry.text()).replace(/<script type="module" src="\/src\/main\.tsx[^"]*"><\/script>/, `<script type="module">
      import '/src/index.css';
      import React from '/node_modules/.vite/deps/react.js';
      import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';
      import { AdminDashboard } from '/src/components/AdminDashboard.tsx';
      function Harness() {
        const [blocked, setBlocked] = React.useState(false);
        const [userExists, setUserExists] = React.useState(true);
        const user = {uid:'buyer-block-test', role:'buyer', fullName:'Block Test Buyer', email:'buyer@example.test',
          phone:'03001234567', country:'United Kingdom', city:'Leeds', streetAddress:'1 Test Street',
          verificationStatus:'Verified Buyer', profileCompleted:true};
        return React.createElement(AdminDashboard, {
          orders:[{id:'HISTORY-TEST',buyerUid:user.uid,buyerName:user.fullName,title:'Read Only History Order',
            status:'Pending Admin Review',marketplaceOpen:false,destinationAddress:'Private',quantity:1,createdAt:'Today'}],
          onOrdersChange:async()=>true,
          riderFeeConfig:{regularPerOrderFeeUSD:15, extraFullDayFeeUSD:35}, onRiderFeeConfigChange:async()=>true,
          shopArticles:[], onShopArticlesChange:async()=>true,
          registeredUsers:userExists?[{...user,isBlocked:blocked}]:[],
          onAdminSetBuyerBlocked:async(_uid,_name,nextBlocked)=>setBlocked(nextBlocked),
          onAdminDeleteUser:async()=>{setUserExists(false);return true;},
          onReviewPayment:async()=>{}, onLogout:()=>{}, onSwitchPortal:()=>{},
        });
      }
      ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Harness));
    </script>`);
    await route.fulfill({status:200, contentType:'text/html', body});
  });
  await page.goto('/buyer-block-fixture');
  await page.getByRole('button',{name:/Users & Approvals/}).click();
  const account = page.getByTestId('account-buyer-block-test');
  await account.getByRole('button',{name:'Block Buyer'}).click();
  await expect(account.getByText('Blocked Buyer')).toBeVisible();
  await expect(account.getByRole('button',{name:'Unblock Buyer'})).toBeVisible();
  await account.getByRole('button',{name:'Details'}).click();
  const details = page.locator('.fixed.inset-0').last();
  await expect(details.getByText('Blocked · buyer access disabled')).toBeVisible();
  await details.getByRole('button',{name:'Unblock Buyer'}).click();
  await expect(account.getByRole('button',{name:'Block Buyer'})).toBeVisible();
  await details.getByRole('button',{name:'Close Window'}).click();

  page.once('dialog', dialog => dialog.accept());
  await account.getByRole('button',{name:'Delete User'}).click();
  await expect(page.getByTestId('account-buyer-block-test')).toHaveCount(0);

  await page.getByRole('button',{name:/Master Order History/}).click();
  const historyOrder = page.getByTestId('order-HISTORY-TEST');
  await expect(historyOrder.getByRole('button',{name:'Details'})).toBeVisible();
  await expect(historyOrder.getByRole('button',{name:/Verify|Reject|Delete/})).toHaveCount(0);
  await historyOrder.getByRole('button',{name:'Details'}).click();
  const historyDetails = page.locator('.fixed.inset-0').last();
  await expect(historyDetails.getByRole('button',{name:'Reject Request'})).toHaveCount(0);
  await expect(historyDetails.getByRole('button',{name:/Verify & Approve|Verify Payment/})).toHaveCount(0);
});

test('Admin and Rider see the Buyer request details and estimated product price', async ({page}) => {
  const order = {
    id:'EXACT-SOURCE-TEST',buyerUid:'buyer-exact-test',title:'Blue lawn suit (Fabric)',
    description:'Product #1: Blue lawn suit (Fabric) | Qty: 2 | Market: Lahore | Price Idea: $42.5 USD — Details: Navy blue, 3 piece cotton lawn set',targetMarket:'Lahore',quantity:2,
    buyerName:'Exact Test Buyer',buyerCountry:'United Kingdom',destinationAddress:'Private',
    status:'Pending Admin Review',marketplaceOpen:false,createdAt:'Today',
    items:[{id:'item-exact-1',productType:'Fabric',title:'Blue lawn suit',
      targetMarket:'Lahore',quantity:2,priceKnown:false}],
  };
  await page.route('**/admin-source-details-fixture', async route => {
    const entry = await route.fetch({url:new URL('/',route.request().url()).href});
    const body = (await entry.text()).replace(/<script type="module" src="\/src\/main\.tsx[^"]*"><\/script>/, `<script type="module">
      import '/src/index.css';
      import React from '/node_modules/.vite/deps/react.js';
      import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';
      import { AdminDashboard } from '/src/components/AdminDashboard.tsx';
      const order = ${JSON.stringify(order)};
      ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(AdminDashboard, {
        orders:[order], onOrdersChange:async()=>true,
        onApproveCustomerRequest:async orderId=>{window.__pakwayApprovedOrderId=orderId;},
        riderFeeConfig:{regularPerOrderFeeUSD:15,extraFullDayFeeUSD:35},onRiderFeeConfigChange:async()=>true,
        shopArticles:[],onShopArticlesChange:async()=>true,onReviewPayment:async()=>{},onLogout:()=>{},
      }));
    </script>`);
    await route.fulfill({status:200,contentType:'text/html',body});
  });
  await page.goto('/admin-source-details-fixture');
  const adminOrder = page.getByTestId('order-EXACT-SOURCE-TEST');
  await expect(adminOrder.getByText(/Est\. \$42\.5/)).toBeVisible();
  await adminOrder.getByRole('button',{name:'Details',exact:true}).click();
  await expect(page.getByText(/Buyer's estimated product price: \$42\.50 USD/)).toBeVisible();
  await expect(page.getByText('Navy blue, 3 piece cotton lawn set',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Verify & Approve'}).click();
  await expect.poll(()=>page.evaluate(()=>window.__pakwayApprovedOrderId)).toBe(order.id);
  await expect(page.getByText('Live for Verified Riders')).toBeVisible();

  const riderOrder = {...order,status:'Approved - Live in Rider Marketplace',marketplaceOpen:true};
  await page.route('**/rider-source-details-fixture', async route => {
    const entry = await route.fetch({url:new URL('/',route.request().url()).href});
    const body = (await entry.text()).replace(/<script type="module" src="\/src\/main\.tsx[^"]*"><\/script>/, `<script type="module">
      import React from '/node_modules/.vite/deps/react.js';
      import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';
      import { RiderDashboard } from '/src/components/RiderDashboard.tsx';
      const order = ${JSON.stringify(riderOrder)};
      ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(RiderDashboard, {
        rider:{uid:'rider-exact-test',fullName:'Test Rider',email:'rider@example.test',city:'Lahore Hub',
          kycStatus:'KYC Verified',rating:5,completedDeliveries:0,totalEarningsPKR:0,phone:'03001234567',vehicleType:'motorcycle'},
        orders:[order],onOrdersChange:async()=>{},
        riderFeeConfig:{regularPerOrderFeeUSD:15,extraFullDayFeeUSD:35},onLogout:()=>{},
      }));
    </script>`);
    await route.fulfill({status:200,contentType:'text/html',body});
  });
  await page.goto('/rider-source-details-fixture');
  const riderCard = page.getByTestId('order-EXACT-SOURCE-TEST');
  await expect(riderCard.getByText('Buyer estimate: $42.50')).toBeVisible();
  await riderCard.getByRole('button',{name:'Order Detail'}).click();
  await expect(page.getByText('Customer Price Idea: $42.50 USD')).toBeVisible();
  await expect(page.getByText('Navy blue, 3 piece cotton lawn set',{exact:true})).toBeVisible();
});

test('rider price waits for confirmation and preserves the amount on rejection', async ({ page }) => {
  // Mount the actual dashboard with a synthetic order and a controlled save response.
  await page.route('**/price-test-fixture', async (route) => {
    const entry = await route.fetch({url: new URL('/', route.request().url()).href});
    const body = (await entry.text()).replace(/<script type="module" src="\/src\/main\.tsx[^"]*"><\/script>/, `<script type="module">
      import React from '/node_modules/.vite/deps/react.js';
      import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';
      import { RiderDashboard } from '/src/components/RiderDashboard.tsx';
      ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(RiderDashboard, {
        rider: { uid: 'test-rider', fullName: 'Test Rider', city: 'Lahore', email: 'rider@example.test',
          kycStatus: 'KYC Verified', rating: 5, completedDeliveries: 0, totalEarningsPKR: 0,
          phone: '03001234567', vehicleType: 'motorcycle' },
        orders: [{ id: 'PRICE-TEST', title: 'Product', targetMarket: 'Lahore', quantity: 1,
          assignedRiderUid: 'test-rider', buyerName: 'Test Buyer',
          status: 'Quote Received - Action Required', description: 'Example' }],
        riderFeeConfig: { regularPerOrderFeeUSD: 15, extraFullDayFeeUSD: 35 },
        onOrdersChange: () => { throw new Error('Price save must use the dedicated service'); },
        onLogout: () => {},
      }));
    </script>`);
    await route.fulfill({contentType: 'text/html', body});
  });
  await page.route(/\/src\/firebase\.ts(?:\?.*)?$/, (route) => route.fulfill({
    contentType: 'text/javascript',
    body: "export const db = {}; export const auth = { currentUser: { uid: 'test-rider' } };",
  }));
  await page.route(/\/src\/services\/firestoreSync\.ts(?:\?.*)?$/, (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `
      export async function lockOrderProductPrice(orderId, user, priceUSD) {
        const response = await fetch('/price-test-save', {
          method: 'POST', body: JSON.stringify({ orderId, uid: user.uid, priceUSD }),
        });
        if (!response.ok) throw Object.assign(new Error('Denied'), { code: 'permission-denied' });
        return priceUSD;
      }
      export const claimMarketplaceOrder = () => {};
      export const requestOrderWithdrawal = () => {};
      export const sendOrderChatMessage = () => {};
    `,
  }));
  await page.goto('/price-test-fixture');
  await page.getByRole('button', { name: /Open Buyer Chat/ }).click({timeout: 7000});
  const price = page.getByLabel(/Product Price Final/);
  const lock = page.getByRole('button', {name: /Lock Product Price Final/});
  await price.fill('42.75');

  for (const status of [403, 200]) {
    let resolveRequest;
    const pendingRequest = new Promise((resolve) => { resolveRequest = resolve; });
    await page.route('**/price-test-save', resolveRequest, {times: 1});
    await lock.click();
    const request = await pendingRequest;
    expect(request.request().postDataJSON()).toEqual({
      orderId: 'PRICE-TEST', uid: 'test-rider', priceUSD: 42.75,
    });
    await expect(lock).toBeDisabled();
    await expect(page.getByText(/locked and sent to the customer/)).toBeHidden();
    await request.fulfill({status, body: ''});
    if (status === 403) {
      await expect(page.getByText(/Firebase denied the price update/)).toBeVisible();
      await expect(price).toHaveValue('42.75');
    }
  }
  await expect(page.getByText(/locked and sent to the customer/)).toBeVisible();
});

test('buyer waits for deal and deposit saves, and retries a rejected upload', async ({ page }) => {
  const fixturePath = '/buyer-payment-test-fixture';
  const user = {
    uid: 'test-buyer', email: 'buyer@example.test', fullName: 'Test Buyer',
    verificationStatus: 'Verified Buyer', profileCompleted: true,
  };
  const order = {
    id: 'PAYMENT-TEST', buyerUid: user.uid, title: 'Product', quantity: 1, targetMarket: 'Lahore',
    description: 'Example', status: 'In Chat & Price Negotiation', riderQuotedProductPriceUSD: 42.75,
    productPriceFinalizedByCustomer: true, assignedRiderName: 'Test Rider', assignedRiderUid: 'test-rider',
  };
  await page.route(`**${fixturePath}`, async (route) => {
    const entry = await route.fetch({ url: new URL('/', route.request().url()).href });
    const body = (await entry.text()).replace(/<script type="module" src="\/src\/main\.tsx[^"]*"><\/script>/, `<script type="module">
      import React from '/node_modules/.vite/deps/react.js';
      import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';
      import { CustomerDashboard } from '/src/components/CustomerDashboard.tsx';
      function PaymentFixture() {
        const [currentOrder, setOrder] = React.useState(${JSON.stringify(order)});
        React.useEffect(() => {
          const applySavedOrder = ({ detail }) => setOrder((current) => ({ ...current, ...detail }));
          window.addEventListener('buyer-test-order-saved', applySavedOrder);
          return () => window.removeEventListener('buyer-test-order-saved', applySavedOrder);
        }, []);
        return React.createElement(CustomerDashboard, {
          user: ${JSON.stringify(user)},
          orders: [currentOrder],
          riderFeeConfig: { regularPerOrderFeeUSD: 15, extraFullDayFeeUSD: 35 },
          onOrdersChange: () => { throw new Error('Payment must use the dedicated service'); },
          onLogout: () => {},
        });
      }
      ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(PaymentFixture));
    </script>`);
    await route.fulfill({ contentType: 'text/html', body });
  });
  await page.route(/\/src\/firebase\.ts(?:\?.*)?$/, (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `export const db = {}; export const auth = { currentUser: ${JSON.stringify(user)} };`,
  }));
  await page.route(/\/src\/services\/firestoreSync\.ts(?:\?.*)?$/, (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `
      async function save(kind, payload) {
        const response = await fetch('/buyer-payment-test-' + kind, {
          method: 'POST', body: JSON.stringify(payload),
        });
        if (!response.ok) throw Object.assign(new Error('Denied'), { code: 'permission-denied' });
        window.dispatchEvent(new CustomEvent('buyer-test-order-saved', { detail: await response.json() }));
      }
      export const confirmBuyerOrderDeal = (shownOrder, user, shownTotalUSD) =>
        save('confirm', { orderId: shownOrder.id, uid: user.uid, shownTotalUSD });
      export const submitBuyerDepositProof = (orderId, user, screenshot) =>
        save('deposit', { orderId, uid: user.uid, screenshot });
      export const sendOrderChatMessage = () => {};
    `,
  }));
  const captureRequest = async (kind, button) => {
    let resolveRoute;
    const request = new Promise((resolve) => { resolveRoute = resolve; });
    await page.route(`**/buyer-payment-test-${kind}`, resolveRoute, { times: 1 });
    await button.click();
    return request;
  };

  await page.goto(fixturePath);
  await page.getByRole('button', { name: 'Live Chat', exact: true }).click();
  const confirm = page.getByRole('button', { name: /Confirm Deal & Proceed to Pay|Confirming deal/ });
  const depositHeading = page.getByRole('heading', { name: 'Complete payment' });
  for (const status of [403, 200]) {
    const pendingConfirm = await captureRequest('confirm', confirm);
    expect(pendingConfirm.request().postDataJSON()).toEqual({
      orderId: order.id, uid: user.uid, shownTotalUSD: 60.64,
    });
    await expect(confirm).toBeDisabled();
    await expect(depositHeading).toBeHidden();
    await pendingConfirm.fulfill({
      status,
      json: { status: 'Deal Locked - Awaiting Bank Deposit', lockedPriceUSD: 60.64, lockedPricePKR: 16858 },
    });
    if (status === 403) {
      await expect(confirm).toBeEnabled();
      await expect(page.getByText(/Firebase could not confirm this deal/)).toBeVisible();
      await expect(depositHeading).toBeHidden();
    }
  }
  await expect(depositHeading).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to Rider Chat' })).toBeHidden();

  const submit = page.getByRole('button', { name: /Submit for verification|Submitting screenshot/ });
  const tracking = page.getByRole('heading', { name: 'Payment Proof Submitted — Order Tracking' });
  await submit.click();
  await expect(page.getByText('Attach your bank deposit screenshot before submitting.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Attach Verified Sample Payment Screenshot/ })).toBeHidden();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Upload screenshot/ }).click();
  const receiptName = 'test-deposit.png';
  const receiptBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQKAgAAAFkANEyLV7LAAAAAElFTkSuQmCC';
  await (await chooser).setFiles({
    name: receiptName, mimeType: 'image/png', buffer: Buffer.from(receiptBase64, 'base64'),
  });
  await expect(page.getByText(receiptName, { exact: true })).toBeVisible();

  for (const status of [403, 200]) {
    const pendingProof = await captureRequest('deposit', submit);
    const { screenshot, ...identity } = pendingProof.request().postDataJSON();
    expect(identity).toEqual({ orderId: order.id, uid: user.uid });
    expect(screenshot).toMatchObject({
      name: receiptName, type: 'image/png', dataUrl: `data:image/png;base64,${receiptBase64}`,
    });
    await expect(submit).toBeDisabled();
    await expect(tracking).toBeHidden();
    await pendingProof.fulfill({
      status,
      json: {
        status: 'Payment SS Uploaded - Pending Admin Verification',
        paymentScreenshot: screenshot,
        paymentSuccess: false,
      },
    });
    if (status === 403) {
      await expect(submit).toBeEnabled();
      await expect(page.getByText(/Firebase could not save your screenshot/)).toBeVisible();
      await expect(page.getByText(receiptName, { exact: true })).toBeVisible();
      await expect(depositHeading).toBeVisible();
    }
  }
  await expect(tracking).toBeVisible();
  await expect(page.getByRole('textbox', { name: /chat|message/i })).toBeHidden();
});
