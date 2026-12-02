// 플랫폼 SDK를 주입해 실제 구매와 복구를 처리한다. 웹에서는 결제를 흉내 내지 않는다.
export const PRODUCT_IDS = ['memory', 'keypad'];
export const PRODUCT_PRICE_WON = 495;
export const PRODUCT_PRICE_LABEL = `${PRODUCT_PRICE_WON}원`;
const unavailable = '구매 기능을 준비하고 있어요.';

export function isExpectedProductPrice(product) {
  const amount = String(product?.displayAmount).replace(/\s/g, '');
  return product?.type === 'NON_CONSUMABLE' &&
    [`₩${PRODUCT_PRICE_WON}`, PRODUCT_PRICE_LABEL, `KRW${PRODUCT_PRICE_WON}`, `${PRODUCT_PRICE_WON}KRW`].includes(amount);
}

export function createPurchases({ iap = null, skus = {}, data, timeoutMs = 8000, purchaseTimeoutMs = 180000 } = {}) {
  const state = { owned: new Set(), available: new Set(), loading: false, busy: false, message: unavailable };
  const listeners = new Set();
  let refreshing = null;
  let cancelPurchase = null;
  const emit = () => listeners.forEach((fn) => fn(state));
  const configured = PRODUCT_IDS.filter((id) => typeof skus[id] === 'string' && skus[id].trim());
  const configuredSkuSet = new Set(configured.map((id) => skus[id]));
  const supported = () => {
    try {
      return iap && configured.length && configuredSkuSet.size === configured.length &&
        ['getProductItemList', 'getCompletedOrRefundedOrders', 'getPendingOrders', 'completeProductGrant', 'createOneTimePurchaseOrder']
          .every((name) => typeof iap[name] === 'function' && iap[name].isSupported?.() !== false);
    } catch { return false; }
  };
  const productFor = (sku) => configured.find((id) => skus[id] === sku);
  async function timed(work) {
    let timer;
    try {
      return await Promise.race([work, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('구매 내역 확인이 늦어지고 있어요. 다시 시도해 주세요.')), timeoutMs);
      })]);
    } finally { clearTimeout(timer); }
  }

  async function refresh() {
    if (state.busy) return state;
    if (refreshing) return refreshing;
    if (!supported()) {
      state.message = iap && configured.length ? '토스 앱을 업데이트한 뒤 다시 시도해 주세요.' : unavailable;
      emit();
      return state;
    }
    state.loading = true;
    state.available.clear();
    emit();
    refreshing = (async () => {
      try {
        const catalog = await timed(iap.getProductItemList());
        if (!Array.isArray(catalog?.products)) throw new Error();
        const orders = new Map();
        const visited = new Set();
        let key;
        do {
          const page = await timed(iap.getCompletedOrRefundedOrders(key ? { key } : undefined));
          if (!Array.isArray(page?.orders)) throw new Error();
          for (const order of page.orders) {
            // 환불을 우선해, 같은 주문이 페이지 경계에 반복되어도 되살아나지 않게 한다.
            if (orders.get(order.orderId)?.status !== 'REFUNDED') orders.set(order.orderId, order);
          }
          if (!page.hasNext) break;
          if (!page.nextKey || visited.has(page.nextKey)) throw new Error();
          key = page.nextKey;
          visited.add(key);
        } while (true);
        const owned = new Set();
        for (const order of orders.values()) {
          const id = productFor(order.sku);
          if (id && order.status === 'COMPLETED') owned.add(id);
        }
        const pending = await timed(iap.getPendingOrders());
        if (!Array.isArray(pending?.orders)) throw new Error();
        let needsRecovery = false;
        for (const order of pending.orders) {
          const id = productFor(order.sku);
          if (!id || orders.get(order.orderId)?.status === 'REFUNDED') continue;
          // 이미 결제한 상품은 재결제 없이 지급한다. 완료 통지가 실패해도 다음 복원 때 재시도한다.
          data.grant(id, order.orderId);
          owned.add(id);
          try {
            if (await timed(iap.completeProductGrant({ params: { orderId: order.orderId } })) !== true) needsRecovery = true;
          } catch { needsRecovery = true; }
        }
        state.owned = owned;
        state.available = new Set(configured.filter((id) => catalog.products.some(
          (product) => product.sku === skus[id] && isExpectedProductPrice(product),
        )));
        state.message = needsRecovery ? '구매한 기능을 복원했어요. 지급 확인은 구매 복원에서 다시 시도해 주세요.' : '';
      } catch {
        // 실패한 조회나 저장된 영수증만으로 구매 권한을 새로 부여하지 않는다.
        state.available.clear();
        state.message = '구매 내역을 확인하지 못했어요. 구매 복원을 눌러 다시 시도해 주세요.';
      } finally {
        state.loading = false;
        refreshing = null;
        emit();
      }
      return state;
    })();
    return refreshing;
  }

  async function buy(id) {
    if (state.busy || state.loading) throw new Error('구매 확인이 끝난 뒤 다시 시도해 주세요.');
    if (state.owned.has(id)) return;
    if (!state.available.has(id)) throw new Error(unavailable);
    try { data.checkWritable(); }
    catch { throw new Error('기기에 구매 정보를 저장할 수 없어요. 저장 공간과 브라우저 설정을 확인해 주세요.'); }
    state.busy = true;
    state.message = '';
    emit();
    try {
      await new Promise((resolve, reject) => {
        let cleanup;
        let settled = false;
        let grantedOrder;
        let timer;
        const finish = (error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try { cleanup?.(); } catch { /* 결제 결과는 정리 실패와 무관하게 전달한다. */ }
          cancelPurchase = null;
          error ? reject(error) : resolve();
        };
        cancelPurchase = () => finish(new Error('결제 결과는 구매 복원에서 확인해 주세요.'));
        timer = setTimeout(cancelPurchase, purchaseTimeoutMs);
        try {
          cleanup = iap.createOneTimePurchaseOrder({
            options: {
              sku: skus[id],
              processProductGrant: ({ orderId }) => {
                if (settled) return false;
                data.grant(id, orderId);
                grantedOrder = orderId;
                return true;
              },
            },
            onEvent: (event) => {
              if (settled || event.type !== 'success') return;
              if (!grantedOrder || event.data?.orderId !== grantedOrder) {
                finish(new Error('구매 결과를 확인하지 못했어요. 구매 복원을 눌러 주세요.'));
                return;
              }
              state.owned.add(id);
              finish();
            },
            onError: (error) => finish(Object.assign(new Error(error?.code === 'USER_CANCELED'
              ? '결제를 취소했어요.' : '결제를 완료하지 못했어요. 결제됐다면 구매 복원을 눌러 주세요.'), { code: error?.code })),
          });
          if (settled) { try { cleanup?.(); } catch { /* 이미 결과를 전달했다. */ } }
        } catch (error) { finish(error); }
      });
    } catch (error) {
      // 결제됐을 가능성이 있는 실패에서는 먼저 주문을 복원하게 해 중복 결제를 막는다.
      if (error.code !== 'USER_CANCELED') {
        state.available.clear();
        state.message = '구매 복원으로 결제 결과를 확인한 뒤 다시 시도해 주세요.';
      }
      throw error;
    } finally {
      state.busy = false;
      emit();
    }
  }

  return { state, refresh, buy, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }, dispose() { cancelPurchase?.(); } };
}
