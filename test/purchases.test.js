import test from 'node:test';
import assert from 'node:assert/strict';
import { createPurchases, isExpectedProductPrice } from '../public/js/purchases.js';

function setup(overrides = {}) {
  const grants = [];
  const completed = [];
  let request;
  let cleanups = 0;
  const products = ['memory', 'keypad'].map((id) => ({ sku: `${id}-sku`, type: 'NON_CONSUMABLE', displayAmount: '495원' }));
  const iap = {
    getProductItemList: async () => ({ products }),
    getCompletedOrRefundedOrders: async () => ({ orders: [], hasNext: false }),
    getPendingOrders: async () => ({ orders: [] }),
    completeProductGrant: async ({ params }) => { completed.push(params.orderId); return true; },
    createOneTimePurchaseOrder: (options) => { request = options; return () => { cleanups++; }; },
    ...overrides,
  };
  const data = { checkWritable() {}, grant: (id, order) => grants.push([id, order]) };
  const client = createPurchases({ iap, skus: { memory: 'memory-sku', keypad: 'keypad-sku' }, data, timeoutMs: 20, purchaseTimeoutMs: 100 });
  return { client, data, products, grants, completed, get request() { return request; }, get cleanups() { return cleanups; } };
}

test('웹·SKU 미등록·구버전은 구매 기능을 열지 않는다', async () => {
  const web = createPurchases();
  await web.refresh();
  assert.equal(web.state.available.size, 0);
  await assert.rejects(web.buy('memory'));
  const s = setup({ getPendingOrders: Object.assign(async () => ({}), { isSupported: () => false }) });
  await s.client.refresh();
  assert.match(s.client.state.message, /업데이트/);
});

test('실제 상품이 등록한 495원 비소모품일 때만 구매를 연다', async () => {
  for (const price of ['495원', '₩495', 'KRW 495', '495 KRW']) assert.equal(isExpectedProductPrice({ type: 'NON_CONSUMABLE', displayAmount: price }), true);
  for (const price of ['500원', '506원', '5,000원', '$495', '₩4950', '495']) assert.equal(isExpectedProductPrice({ type: 'NON_CONSUMABLE', displayAmount: price }), false);
  const s = setup();
  s.products[1].type = 'CONSUMABLE';
  await s.client.refresh();
  assert.deepEqual([...s.client.state.available], ['memory']);
  await assert.rejects(s.client.buy('keypad'));
  s.products[0].displayAmount = '500원';
  await s.client.refresh();
  assert.equal(s.client.state.available.size, 0);
  await assert.rejects(s.client.buy('memory'));
});

test('취소와 실패는 권한을 주지 않으며, 이중 결제를 막고 정리한다', async () => {
  const s = setup();
  await s.client.refresh();
  const purchase = s.client.buy('memory');
  await assert.rejects(s.client.buy('memory'), /확인/);
  s.request.onError({ code: 'USER_CANCELED' });
  await assert.rejects(purchase, /취소/);
  assert.equal(s.client.state.owned.size, 0);
  assert.equal(s.cleanups, 1);
  assert.equal(s.client.state.busy, false);
});

test('상품을 저장하고 일치하는 성공 주문을 받았을 때만 구매 완료로 바꾼다', async () => {
  const s = setup();
  await s.client.refresh();
  const purchase = s.client.buy('memory');
  assert.equal(s.request.options.sku, 'memory-sku');
  assert.equal(s.request.options.processProductGrant({ orderId: 'paid-order' }), true);
  assert.equal(s.client.state.owned.size, 0);
  s.request.onEvent({ type: 'success', data: { orderId: 'paid-order' } });
  await purchase;
  assert.deepEqual([...s.client.state.owned], ['memory']);
  assert.deepEqual(s.grants, [['memory', 'paid-order']]);
  assert.equal(s.cleanups, 1);
  await s.client.buy('memory');
  assert.equal(s.cleanups, 1, '이미 구매한 상품은 재결제하지 않는다');
});

test('지급 확인 없는 성공 이벤트와 저장 실패를 구매 완료로 처리하지 않는다', async () => {
  const s = setup();
  await s.client.refresh();
  const purchase = s.client.buy('memory');
  s.request.onEvent({ type: 'success', data: { orderId: 'unknown' } });
  await assert.rejects(purchase, /구매 결과/);
  assert.equal(s.client.state.owned.size, 0);
  assert.equal(s.client.state.available.size, 0, '결제 결과가 불확실하면 먼저 복원해야 한다');
  await s.client.refresh();
  s.data.checkWritable = () => { throw new Error('storage blocked'); };
  await assert.rejects(s.client.buy('memory'), /구매 정보를 저장할 수 없어요/);
  assert.equal(s.client.state.busy, false);
});

test('완료 주문의 모든 페이지를 복원하고 환불된 기능은 잠근다', async () => {
  let refunded = false;
  const s = setup({ getCompletedOrRefundedOrders: async (args) => args?.key ? {
    orders: [{ orderId: 'm', sku: 'memory-sku', status: refunded ? 'REFUNDED' : 'COMPLETED' }], hasNext: false,
  } : { orders: [{ orderId: 'k', sku: 'keypad-sku', status: 'COMPLETED' }], hasNext: true, nextKey: 'page2' } });
  await s.client.refresh();
  assert.deepEqual([...s.client.state.owned].sort(), ['keypad', 'memory']);
  refunded = true;
  await s.client.refresh();
  assert.deepEqual([...s.client.state.owned], ['keypad']);
});

test('결제 후 미지급 주문은 복원하며 다른 상품·환불 주문에는 지급하지 않는다', async () => {
  const s = setup({
    getCompletedOrRefundedOrders: async () => ({ orders: [{ orderId: 'refund', sku: 'memory-sku', status: 'REFUNDED' }], hasNext: false }),
    getPendingOrders: async () => ({ orders: [
      { orderId: 'pending', sku: 'keypad-sku' }, { orderId: 'foreign', sku: 'other' }, { orderId: 'refund', sku: 'memory-sku' },
    ] }),
  });
  await s.client.refresh();
  assert.deepEqual(s.grants, [['keypad', 'pending']]);
  assert.deepEqual(s.completed, ['pending']);
  assert.deepEqual([...s.client.state.owned], ['keypad']);
});

test('지급 완료 통지가 실패해도 이미 결제한 기능을 재결제시키지 않는다', async () => {
  const s = setup({ getPendingOrders: async () => ({ orders: [{ orderId: 'p', sku: 'memory-sku' }] }), completeProductGrant: async () => false });
  await s.client.refresh();
  assert.equal(s.client.state.owned.has('memory'), true);
  assert.match(s.client.state.message, /다시 시도/);
  await s.client.buy('memory');
  assert.equal(s.request, undefined);
});

test('응답 지연·반복 페이지는 멈추고 구매 복원을 안내한다', async () => {
  for (const getCompletedOrRefundedOrders of [
    () => new Promise(() => {}),
    async () => ({ orders: [], hasNext: true, nextKey: 'same-page' }),
  ]) {
    const s = setup({ getCompletedOrRefundedOrders });
    await s.client.refresh();
    assert.equal(s.client.state.loading, false);
    assert.equal(s.client.state.available.size, 0);
    assert.match(s.client.state.message, /구매 복원/);
  }
});

test('종료 후 도착한 구매 이벤트는 기능을 열지 않고 다음 복원으로 넘긴다', async () => {
  const s = setup();
  await s.client.refresh();
  const purchase = s.client.buy('memory');
  s.client.dispose();
  await assert.rejects(purchase, /복원/);
  assert.equal(s.request.options.processProductGrant({ orderId: 'late' }), false);
  s.request.onEvent({ type: 'success', data: { orderId: 'late' } });
  assert.equal(s.client.state.owned.size, 0);
});
