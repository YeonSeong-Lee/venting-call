// 전화 앱의 기준 치수가 토스 상단 바·홈 표시줄·PC 프레임 때문에 달라지지 않는지 검사한다.
// 실제 SDK의 SafeAreaInsets.get()을 사용하되 호스트 상수만 주입한다. 실제 토스 브릿지 검증은 아니다.
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import puppeteer from 'puppeteer-core';
import { build } from 'vite';
import { createStaticServer } from '../scripts/serve.js';
import { findChrome } from '../scripts/chrome.js';

const root = path.resolve(import.meta.dirname, '..');
const outDir = await mkdtemp(path.join(tmpdir(), 'venting-layout-'));
const servers = [];
const errors = [];
const zero = { top: 0, right: 0, bottom: 0, left: 0 };
const shots = process.env.LAYOUT_SHOTS;
let browser;
async function serve(dir) {
  const server = createStaticServer(dir);
  servers.push(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1, `${label}: ${actual} ≠ ${expected}`);
const settle = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function measure(page) {
  await settle(page);
  await page.$eval('#call-screen', (el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
  return page.evaluate(() => {
    const r = (selector) => document.querySelector(selector).getBoundingClientRect();
    const device = r('.device');
    const bottom = (selector) => device.bottom - (r(selector).top + r(selector).height / 2);
    return {
      key: r('#keypad .key').width,
      column: r('#keypad .key:nth-child(2)').left - r('#keypad .key').left,
      row: r('#keypad .key:nth-child(4)').top - r('#keypad .key').top,
      dialBottom: bottom('#call'),
      control: r('.ctl-icon').width,
      end: r('#hangup').width,
      endBottom: bottom('#hangup'),
      name: parseFloat(getComputedStyle(document.querySelector('#call-name')).fontSize),
    };
  });
}
async function screenshot(page, name) {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
}

try {
  process.env.AI_DIAL_OUT_DIR = outDir;
  await build({ configFile: path.join(root, 'vite.config.js'), logLevel: 'silent' });
  const web = await serve(path.join(root, 'public'));
  const toss = await serve(outDir);
  browser = await puppeteer.launch({ executablePath: findChrome(), headless: true });

  async function open({ os, height = 844, width = 390, native = false, insets = zero, cssInsets = insets, desktop = false }) {
    const page = await browser.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: !desktop, hasTouch: !desktop });
    if (os === 'android') await page.setUserAgent('Mozilla/5.0 (Linux; Android 15; SM-S931N; wv) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36');
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }]);
    const cdp = await page.createCDPSession();
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: cssInsets });
    if (native) await page.evaluateOnNewDocument((safeAreaInsets) => { window.__appsInTossConstants = { safeAreaInsets }; }, insets);
    await page.goto(native ? toss : web, { waitUntil: 'networkidle0' });
    await page.waitForSelector('html[data-os]');
    return page;
  }

  for (const os of ['ios', 'android']) {
    const expected = os === 'ios'
      ? { key: 78, column: 103, row: 97, dialBottom: 180, control: 77, end: 77, endBottom: 106, name: 30 }
      : { key: 72, column: 116, row: 83, dialBottom: 113, control: 69, end: 72, endBottom: 118, name: 42 };
    const bottomInset = os === 'ios' ? 34 : 24;
    for (const mode of ['web', 'toss', 'toss-zero', 'desktop']) {
      const native = mode.startsWith('toss');
      const page = await open({
        os, native, height: native ? 750 : mode === 'desktop' ? 900 : 844,
        width: mode === 'desktop' ? 1100 : 390, desktop: mode === 'desktop',
        insets: mode === 'web' ? { ...zero, top: os === 'ios' ? 47 : 24, bottom: bottomInset }
          : mode === 'toss' ? { ...zero, bottom: bottomInset } : zero,
        // 호스트가 이미 확보한 영역은 SDK의 0을 따른다. env 값과 더하거나 max를 취하면 안 된다.
        ...(mode === 'toss-zero' ? { cssInsets: { ...zero, top: 47, bottom: 34 } } : {}),
      });
      const dialer = await measure(page);
      for (const key of ['key', 'column', 'row', 'dialBottom']) near(dialer[key], expected[key], `${os} ${mode} ${key}`);
      await screenshot(page, `${os}-${mode}-dialer`);
      await page.click('#call');
      await page.waitForSelector('#call-screen:not([hidden])');
      const call = await measure(page);
      for (const key of ['control', 'end', 'endBottom', 'name']) near(call[key], expected[key], `${os} ${mode} ${key}`);
      await screenshot(page, `${os}-${mode}-call`);
      await page.close();
    }
    console.log(`✓ ${os}: 웹·토스·PC 프레임에서 전화 앱 기준 키 크기·간격·하단 버튼 위치 일치`);

    for (const [width, height] of [[320, 568], [375, 590], [390, 643], [390, 750]]) {
      const page = await open({ os, width, height, native: true, insets: { ...zero, top: 24, bottom: 34 } });
      const issues = await page.evaluate(() => {
        const out = [];
        const r = (selector) => document.querySelector(selector).getBoundingClientRect();
        const display = document.querySelector('#display');
        if (display.scrollHeight > display.clientHeight + 1) out.push('첫 화면 안내가 잘림');
        for (const selector of ['#quick-call', '#open-memory', '#open-keypad', '#keypad .key', '#call']) {
          const el = document.querySelector(selector), box = r(selector);
          if (!el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))) out.push(`${selector} 터치 불가`);
        }
        if (r('#call').bottom > innerHeight - 34) out.push('홈 표시줄이 통화 버튼을 덮음');
        return out;
      });
      assert.deepEqual(issues, [], `${os} ${width}×${height}`);
      await page.click('#call');
      await page.waitForSelector('#call-screen:not([hidden])');
      await settle(page);
      assert.ok(await page.$eval('#hangup', (el) => el.getBoundingClientRect().bottom <= innerHeight - 34), '종료 버튼의 안전 영역');
      await page.click('#btn-type');
      await settle(page);
      assert.ok(await page.evaluate(() => {
        const r = (selector) => document.querySelector(selector).getBoundingClientRect();
        return r('#orb').top >= r('.call-head').bottom && r('#captions').height >= 48 && r('#captions').bottom <= r('#type-form').top;
      }), `${os} ${width}×${height}: 안전 영역이 있어도 프로필·자막·입력창이 겹치지 않음`);
      await page.click('#btn-keypad');
      await settle(page);
      assert.ok(await page.evaluate(() => {
        const r = (selector) => document.querySelector(selector).getBoundingClientRect();
        return r('#dtmf-digits').top >= r('.call-head').bottom && r('#incall-keys').bottom <= r('.controls').top;
      }), `${os} ${width}×${height}: 안전 영역이 있어도 통화 중 키패드가 겹치지 않음`);
      await page.click('#hide-pad');
      await screenshot(page, `${os}-${width}-${height}-safe-call`);
      // 복귀 시 변경된 여백을 다시 읽어야 한다.
      await page.evaluate(() => {
        dispatchEvent(new PageTransitionEvent('pagehide'));
        window.__appsInTossConstants.safeAreaInsets = { top: 0, right: 12, bottom: 0, left: 12 };
        dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      });
      const padding = await page.$eval('#call-screen', (el) => {
        const css = getComputedStyle(el);
        return [css.paddingTop, css.paddingRight, css.paddingBottom, css.paddingLeft];
      });
      assert.deepEqual(padding, ['0px', '12px', '0px', '12px']);
      await page.close();
    }
    console.log(`✓ ${os}: 작은 화면의 노치·홈 표시줄, 호스트 여백 변경 후 복귀`);
  }
  assert.deepEqual(errors, []);
  console.log('✓ 레이아웃 E2E 통과 (16개 환경, 브라우저 오류 0건)');
} finally {
  await browser?.close();
  browser?.process()?.stdout?.destroy();
  browser?.process()?.stderr?.destroy();
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  await rm(outDir, { recursive: true, force: true });
}
