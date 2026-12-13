import test from 'node:test';
import assert from 'node:assert/strict';
import { deleteField, FieldValue, serverTimestamp } from 'firebase/firestore';
import { sanitizeOrderForCreate, stripUndefinedDeep } from './firestoreSync.ts';

test('stripUndefinedDeep preserves Firestore FieldValue sentinels (serverTimestamp, deleteField)', () => {
  const ts = serverTimestamp();
  const del = deleteField();
  const cleaned = stripUndefinedDeep({
    name: 'Samra',
    optional: undefined,
    nested: { a: 1, b: undefined },
    arr: [{ x: 1, y: undefined }],
    serverCreatedAt: ts,
    serverUpdatedAt: del,
  });

  assert.equal('optional' in cleaned, false);
  assert.equal('b' in cleaned.nested, false);
  assert.equal('y' in cleaned.arr[0], false);
  assert.equal(cleaned.serverCreatedAt instanceof FieldValue, true);
  assert.equal(cleaned.serverUpdatedAt instanceof FieldValue, true);
  assert.equal(cleaned.serverCreatedAt, ts);
  assert.equal(cleaned.serverUpdatedAt, del);
});

test('sanitizeOrderForCreate preserves serverTimestamp sentinels and enforces required string min lengths', () => {
  const payload = sanitizeOrderForCreate(
    {
      id: 'PW-1001',
      title: ' ',
      description: 'X',
      targetMarket: '',
      quantity: 2,
      destinationAddress: 'London, UK',
      deliveryDetails: {
        fullName: 'Buyer',
        phone: '12345',
        streetAddress: '1 Example Street',
        city: 'London',
        stateProvince: 'London',
        postalCode: '12345',
        country: 'UK',
      },
      status: 'Pending Admin Review',
      createdAt: 'Now',
      buyerName: undefined,
    },
    'A21MAZgt8qTYplE80MJ4F19o61o2'
  );

  assert.equal(payload.destinationAddress, 'Private');
  assert.equal('deliveryDetails' in payload, false);
  assert.equal(payload.title, 'Sourcing Request');
  assert.equal(payload.description, 'Sourcing request details');
  assert.equal(payload.targetMarket, 'Lahore');
  assert.equal('buyerName' in payload, false);
  assert.equal(payload.serverCreatedAt instanceof FieldValue, true);
  assert.equal(payload.serverUpdatedAt instanceof FieldValue, true);
});
