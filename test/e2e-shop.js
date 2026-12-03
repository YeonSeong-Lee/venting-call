// 상품·저장 UI의 실제 브라우저 테스트. 결제 SDK 대역은 이 테스트의 요청 가로채기에만 존재한다.
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile, mkdir } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';
import { createStaticServer } from '../scripts/serve.js';
import { findChrome } from '../scripts/chrome.js';

const root = path.resolve(import.meta.dirname, '..');
const server = createStaticServer(path.join(root, 'public'));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const problems = [];
const platform = (await readFile(path.join(root, 'public/js/platform.js'), 'utf8')).replace(
  'createPurchases({ data })',
  "createPurchases({ data, skus: { memory: 'memory-test', keypad: 'keypad-test' }, iap: window.shopTest.iap })",
);
const shots = process.env.SHOP_SHOTS;
async function shot(page, name) {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
}
async function open(mock = true) {
  const page = await browser.newPage();
  page.on('pageerror', (error) => problems.push(error.message));
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  if (mock) {
    await page.evaluateOnNewDocument(() => {
      const read = () => JSON.parse(sessionStorage.getItem('test-orders') || '[]');
      const state = window.shopTest = { cancel: false, attempts: 0 };
      state.iap = {
        async getProductItemList() { return { products: ['memory', 'keypad'].map((id) => ({ sku: `${id}-test`, type: 'NON_CONSUMABLE', displayAmount: '495원' })) }; },
        async getCompletedOrRefundedOrders() { return { orders: read(), hasNext: false }; },
        async getPendingOrders() { return { orders: [] }; },
        async completeProductGrant() { return true; },
        createOneTimePurchaseOrder({ options, onEvent, onError }) {
          state.attempts++;
          const timer = setTimeout(async () => {
            if (state.cancel) return onError({ code: 'USER_CANCELED' });
            const orderId = crypto.randomUUID();
            try {
              if (!await options.processProductGrant({ orderId })) throw new Error('not granted');
              sessionStorage.setItem('test-orders', JSON.stringify([...read(), { orderId, sku: options.sku, status: 'COMPLETED' }]));
              onEvent({ type: 'success', data: { orderId } });
            } catch (error) { onError(error); }
          }, 20);
          return () => clearTimeout(timer);
        },
      };
      // 글 입력 흐름으로 검사하고 외부 음성 인식 요청은 만들지 않는다.
      window.SpeechRecognition = undefined;
      window.webkitSpeechRecognition = undefined;
    });
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      if (new URL(req.url()).pathname === '/js/platform.js') req.respond({ status: 200, contentType: 'application/javascript', body: platform });
      else req.continue();
    });
  }
  await page.goto(origin, { waitUntil: 'networkidle0' });
  return page;
}
const text = (page, selector) => page.$eval(selector, (el) => el.textContent);
const waitText = (page, selector, value) => page.waitForFunction((s, v) => document.querySelector(s).textContent.includes(v), {}, selector, value);
async function buy(page, id) {
  await page.click(`#open-${id}`);
  await waitText(page, '#buy-product', '495원에 구매하기');
  await page.click('#buy-product');
  await waitText(page, `#${id}-price`, '구매 완료');
}
async function startCall(page, save) {
  if (save) await page.click('#remember-call');
  await page.click('#quick-call');
  await page.waitForFunction(() => document.querySelector('#call-screen').dataset.state === 'connected');
}
async function say(page, message) {
  if (await page.$eval('#type-form', (el) => el.hidden)) await page.click('#btn-type');
  await page.type('#type-input', message);
  await page.keyboard.press('Enter');
  await waitText(page, '#cap-me', message);
}
async function hangup(page) {
  await page.click('#hangup');
  await page.waitForFunction(() => document.querySelector('#call-screen').hidden);
}

try {
  const plain = await open(false);
  await plain.click('#open-memory');
  assert.equal(await plain.$eval('#buy-product', (el) => el.disabled), true);
  assert.match(await text(plain, '#buy-product'), /준비/);
  await plain.click('#close-product');
  await plain.evaluate(() => {
    localStorage.setItem('venting:purchase-grants:v1', JSON.stringify({ keypad: 'fake' }));
    localStorage.setItem('venting:keypad-theme:v1', JSON.stringify('mint'));
  });
  await plain.reload({ waitUntil: 'networkidle0' });
  assert.equal(await plain.$eval('html', (el) => el.dataset.keypadTheme), 'default', '저장소 변조로 구매 권한을 얻지 못한다');
  await plain.evaluate(() => localStorage.clear());
  await plain.close();
  console.log('✓ 웹·미등록 상품은 결제와 기능을 열지 않음');

  const page = await open();
  for (const [width, height] of [[320, 568], [390, 600], [390, 844], [1100, 940]]) {
    await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: width < 600, hasTouch: true });
    const layout = await page.evaluate(() => {
      const selectors = ['#open-memory', '#open-keypad', '#quick-call', '#keypad', '#call'];
      return selectors.map((s) => {
        const el = document.querySelector(s), r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return { s, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, hit: el.contains(hit) };
      });
    });
    assert.ok(layout.every((r) => r.inside && r.hit), `${width}×${height}: ${JSON.stringify(layout)}`);
    await shot(page, `shop-${width}-${height}`);
  }
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await page.evaluate(() => window.shopTest.cancel = true);
  await page.click('#open-memory');
  await waitText(page, '#buy-product', '495원에 구매하기');
  await page.click('#buy-product');
  await waitText(page, '#product-status', '취소');
  assert.equal(await page.$eval('#remember-option', (el) => el.hidden), true);
  await page.click('#close-product');
  await page.evaluate(() => window.shopTest.cancel = false);
  await buy(page, 'memory');
  await shot(page, 'memory-purchased');
  await page.click('#close-product');
  assert.equal(await page.$eval('#remember-call', (el) => el.checked), false, '구매만으로 저장을 켜지 않음');
  const layoutCdp = await page.createCDPSession();
  for (const os of ['ios', 'android']) {
    await page.evaluate((os) => {
      document.documentElement.dataset.os = os;
      document.documentElement.dataset.platform = 'toss';
    }, os);
    for (const insets of [{ top: 0, bottom: 0 }, { top: 24, bottom: 34 }]) {
      await layoutCdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
      for (const [width, height] of [[320, 568], [375, 590], [390, 643], [390, 750], [390, 844]]) {
        await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
        const layout = await page.evaluate(() => {
          const display = document.querySelector('#display');
          const r = document.querySelector('#remember-call').getBoundingClientRect();
          return { scroll: display.scrollHeight, height: display.clientHeight, checkboxVisible: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.id === 'remember-call' };
        });
        assert.ok(layout.scroll <= layout.height + 1 && layout.checkboxVisible, `${os} 구매 후 ${width}×${height}, safe bottom ${insets.bottom}: ${JSON.stringify(layout)}`);
      }
    }
  }
  await layoutCdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 0 } });
  await layoutCdp.detach();
  await page.evaluate(() => { document.documentElement.dataset.os = 'ios'; delete document.documentElement.dataset.platform; });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });

  await startCall(page, true);
  assert.equal(await text(page, '#call-privacy'), '마이크 꺼짐 · 글·자막 기기 저장');
  await say(page, '기억할 첫 번째 문장');
  await say(page, '기억할 두 번째 문장');
  for (const [width, height] of [[375, 590], [390, 643], [390, 844]]) {
    await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const fits = await page.evaluate(() => {
      const r = (selector) => document.querySelector(selector).getBoundingClientRect();
      return r('#remember-indicator').bottom <= r('#orb').top && r('#captions').height >= 48 && r('#captions').bottom <= r('#type-form').top && r('#hangup').bottom <= innerHeight;
    });
    assert.ok(fits, `저장 중 통화 화면 ${width}×${height}`);
  }
  await page.click('#hangup');
  await waitText(page, '#hint', '저장했어요');
  assert.equal(await page.$eval('#wipe', (el) => getComputedStyle(el).display), 'none');
  await page.waitForFunction(() => document.querySelector('#call-screen').hidden);
  assert.equal(await page.$eval('#remember-call', (el) => el.checked), false);
  await page.click('#open-memory');
  await page.click('#show-memories');
  assert.match(await text(page, '#memories-list'), /첫 번째 문장/);
  assert.match(await text(page, '#memories-list'), /두 번째 문장/);
  await shot(page, 'saved-memory');
  await page.click('#close-memories');
  await startCall(page, false);
  assert.equal(await text(page, '#call-privacy'), '마이크 꺼짐 · 저장 안 함', '저장 선택은 다음 통화로 이어지지 않는다');
  await say(page, '이 문장은 저장하면 안 돼요');
  await hangup(page);
  assert.doesNotMatch(await page.evaluate(() => localStorage.getItem('venting:memories:v1')), /저장하면 안/);
  console.log('✓ 구매 후 매 통화 선택, 전체 글 저장, 기본 통화 삭제');

  await buy(page, 'keypad');
  await page.click('[data-theme-choice="mint"]');
  await page.click('#buy-product');
  await waitText(page, '#product-status', '바꿨어요');
  await page.click('#close-product');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#keypad .key')).backgroundColor === 'rgb(212, 239, 228)');
  await shot(page, 'mint-keypad');
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => document.documentElement.dataset.keypadTheme === 'mint');
  await page.click('#open-keypad');
  await waitText(page, '#product-price', '구매한 기능');
  assert.equal(await page.evaluate(() => window.shopTest.attempts), 0, '다시 열어도 재결제하지 않음');
  await page.click('#close-product');
  console.log('✓ 키패드 적용·새로고침·구매 복원');

  await startCall(page, true);
  await say(page, '저장 실패 후 복구할 내용');
  await page.evaluate(() => {
    window.shopTest.realSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'venting:memories:v1') throw new DOMException('full', 'QuotaExceededError');
      return window.shopTest.realSet.call(this, key, value);
    };
  });
  await hangup(page);
  await page.waitForSelector('#memories-sheet[open]');
  assert.equal(await page.$eval('#pending-memory-text', (el) => el.value), '저장 실패 후 복구할 내용');
  await page.evaluate(() => Storage.prototype.setItem = window.shopTest.realSet);
  await page.click('#retry-memory');
  await waitText(page, '#memories-status', '저장했어요');
  await page.click('.memory-delete');
  assert.doesNotMatch(await text(page, '#memories-list'), /복구할 내용/);
  await page.click('#close-memories');
  await page.reload({ waitUntil: 'networkidle0' });
  assert.doesNotMatch(await page.evaluate(() => localStorage.getItem('venting:memories:v1')), /복구할 내용/);
  console.log('✓ 저장 실패 안내·재시도·개별 삭제');
  assert.deepEqual(problems, []);
  await page.close();
} finally {
  await browser.close();
  // Chrome 보조 프로세스가 상속한 출력 스트림 때문에 검사가 종료되지 않는 일을 막는다.
  browser.process()?.stdout?.destroy();
  browser.process()?.stderr?.destroy();
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
}
