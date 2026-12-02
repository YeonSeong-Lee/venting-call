// 실제 Chrome(헤드리스)으로 휴대폰 크기 화면을 띄워 키패드와 통화 흐름을 끝까지 눌러 본다.
// 실행: npm run e2e   (스크린샷: E2E_SHOTS=폴더 npm run e2e)
// 앱은 서버 없이 동작하므로 public/을 정적 파일로만 띄운다(npm start와 같은 scripts/serve.js).
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createStaticServer } from '../scripts/serve.js';
import { findChrome } from '../scripts/chrome.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(here, '..', 'public');
const shotsDir = process.env.E2E_SHOTS;

const openServers = [];
async function serve() {
  const server = createStaticServer(publicDir);
  openServers.push(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

// ── 브라우저 도우미 ─────────────────────────────────────────
const browser = await puppeteer.launch({
  executablePath: findChrome(),
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--lang=ko-KR'],
});

const problems = [];
let step = 0;
const log = (msg) => console.log(`  ${String(++step).padStart(2, '0')}. ${msg}`);

// 갤럭시 모양을 확인할 때 쓰는 안드로이드 휴대폰 브라우저 UA
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 15; SM-S931N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

async function openPhone(base, { colorScheme = 'dark', userAgent = null, mockSpeech = false } = {}) {
  const page = await browser.newPage();
  if (mockSpeech) {
    await page.evaluateOnNewDocument(() => {
      const speech = window.voiceTest = { starts: 0, aborts: 0, fail: false, current: null };
      window.SpeechRecognition = class {
        start() {
          speech.current = this;
          speech.starts++;
          if (speech.fail) setTimeout(() => {
            this.onerror?.({ error: 'not-allowed' });
            this.onend?.();
          }, 0);
        }
        abort() {
          speech.aborts++;
        }
      };
    });
  }
  if (userAgent) await page.setUserAgent(userAgent);
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: colorScheme }]);
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(`console.error: ${msg.text()}`);
  });
  await page.goto(base, { waitUntil: 'networkidle0' });
  return page;
}

async function shot(page, name) {
  if (!shotsDir) return;
  await mkdir(shotsDir, { recursive: true });
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`) });
}

const text = (page, sel) => page.$eval(sel, (el) => el.textContent.trim());
const tapKey = (page, key, pad = '#keypad') => page.tap(`${pad} .key[data-key="${key}"]`);
async function tapKeys(page, keys) {
  for (const k of keys) await tapKey(page, k);
}
const waitText = (page, sel, pattern, timeout = 12000) =>
  page.waitForFunction(
    (s, src) => new RegExp(src).test(document.querySelector(s)?.textContent ?? ''),
    { timeout },
    sel,
    pattern.source,
  );
const waitAttr = (page, sel, attr, value, timeout = 12000) =>
  page.waitForFunction((s, a, v) => document.querySelector(s)?.getAttribute(a) === v, { timeout }, sel, attr, value);
const isHidden = (page, sel) => page.$eval(sel, (el) => el.hidden);

async function ensureTypeBar(page) {
  if (await isHidden(page, '#type-form')) await page.tap('#btn-type');
  await page.waitForSelector('#type-form:not([hidden])');
}
async function say(page, words) {
  await ensureTypeBar(page);
  await page.click('#type-input', { count: 3 });
  await page.type('#type-input', words);
  await page.keyboard.press('Enter');
}
const activity = (page) => page.$eval('#call-screen', (el) => el.dataset.activity);
// 인사가 끝나고 듣는 상태(음성 인식 중이거나 글을 기다림)가 될 때까지
const waitListening = (page, timeout = 12000) =>
  page.waitForFunction(() => ['listening', 'waiting'].includes(document.querySelector('#call-screen').dataset.activity), { timeout });
/** 털어놓은 뒤 잠시 기다려도 상대가 말하지 않았는지 확인한다. */
async function assertNoReply(page, ms = 2500) {
  await new Promise((r) => setTimeout(r, ms));
  assert.equal(await text(page, '#cap-ai'), '', '상대가 대답하면 안 됨');
  assert.notEqual(await activity(page), 'speaking', '상대가 말하면 안 됨');
  assert.equal(await page.$eval('#call-screen', (el) => el.dataset.state), 'connected', '상대가 먼저 끊으면 안 됨');
}

try {
  // ── 0. 소리: 실제 파형을 렌더링해 주파수와 박자를 잰다 ─────────────
  console.log('\n[소리 합성]');
  {
    const { server, base } = await serve();
    const page = await openPhone(base);
    const r = await page.evaluate(async () => {
      const { ToneEngine } = await import('/js/tones.js');
      const rate = 16000;
      // 특정 주파수의 세기(Goertzel 알고리즘)
      const power = (d, from, len, f) => {
        const k = 2 * Math.cos((2 * Math.PI * f) / rate);
        let s1 = 0;
        let s2 = 0;
        for (let i = from; i < from + len; i++) {
          const s = d[i] + k * s1 - s2;
          s2 = s1;
          s1 = s;
        }
        return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2)) / len;
      };
      const keys = {};
      const tails = {};
      for (const key of ['1', '5', '9', '*', '0', '#']) {
        const ctx = new OfflineAudioContext(1, rate * 0.45, rate);
        const tones = new ToneEngine({ context: ctx });
        tones.stopDtmf(tones.startDtmf(key), 0.3); // 0.3초 누르고 뗌
        const d = (await ctx.startRendering()).getChannelData(0);
        const ranked = [697, 770, 852, 941, 1209, 1336, 1477]
          .map((f) => [f, power(d, rate * 0.05, rate * 0.2, f)])
          .sort((a, b) => b[1] - a[1]);
        keys[key] = ranked.slice(0, 2).map(([f]) => f).sort((a, b) => a - b);
        tails[key] = Math.max(...Array.from(d.slice(rate * 0.36), Math.abs));
      }
      const ctx = new OfflineAudioContext(1, rate * 6.6, rate);
      const ringingMs = new ToneEngine({ context: ctx }).startRingback();
      const d = (await ctx.startRendering()).getChannelData(0);
      const rms = (samples, a, b) => {
        let s = 0;
        for (let i = Math.floor(a * rate); i < Math.floor(b * rate); i++) s += samples[i] * samples[i];
        return Math.sqrt(s / ((b - a) * rate));
      };
      const at = (f) => power(d, rate * 0.2, rate * 0.5, f);

      async function dialTone(interrupt) {
        const context = new OfflineAudioContext(1, rate * 0.4, rate);
        const tones = new ToneEngine({ context });
        tones.playDialTone();
        const stop = interrupt ? context.suspend(0.08).then(() => {
          tones.stopCallTone();
          return context.resume();
        }) : Promise.resolve();
        const [rendered] = await Promise.all([context.startRendering(), stop]);
        return rendered.getChannelData(0);
      }
      const dial = await dialTone(false);
      const canceled = await dialTone(true);
      const dialAt = (f) => power(dial, rate * 0.04, rate * 0.24, f);
      return {
        keys, tails,
        ringingMs, ringOn: rms(d, 0.2, 0.95), ringOff: rms(d, 1.2, 2.95),
        ringAgain: rms(d, 3.15, 3.95), ringTail: rms(d, 4.14, 6.55),
        r440: at(440), r480: at(480), r620: at(620),
        dialOn: rms(dial, 0.02, 0.08), dialTail: rms(dial, 0.29, 0.39),
        canceledTail: rms(canceled, 0.14, 0.24), d350: dialAt(350), d440: dialAt(440), d480: dialAt(480),
      };
    });
    const expected = { 1: [697, 1209], 5: [770, 1336], 9: [852, 1477], '*': [941, 1209], 0: [941, 1336], '#': [941, 1477] };
    for (const [key, freqs] of Object.entries(expected)) {
      assert.deepEqual(r.keys[key], freqs, `키 ${key}`);
      assert.ok(r.tails[key] < 1e-3, `키 ${key}를 뗀 뒤에도 소리가 남음`);
    }
    log('키마다 표준 DTMF 두 주파수가 나고(예: 5 = 770+1336Hz), 떼면 바로 멈춘다');
    assert.ok(r.dialOn > 0.02 && r.dialTail < 1e-3, '발신음은 바로 시작하고 짧게 끝나야 함');
    assert.ok(r.d350 > 10 * r.d480 && r.d440 > 10 * r.d480, '발신음 주파수가 다름');
    assert.ok(r.canceledTail < 1e-3, '통화를 바로 끊은 뒤에 발신음이 남음');
    log('발신음은 350+440Hz로 바로 울리고, 걸자마자 끊으면 멈춘다');
    assert.equal(r.ringingMs, 4050);
    assert.ok(r.ringOn > 0.02 && r.ringAgain > 0.02, '연결음이 두 번 울려야 함');
    assert.ok(r.ringOff < 1e-3, '연결음 쉬는 구간에 소리가 남');
    assert.ok(r.ringTail < 1e-3, '두 번째 연결음 뒤에 소리가 남');
    assert.ok(r.r440 > 10 * r.r620 && r.r480 > 10 * r.r620, '연결음 주파수가 다름');
    log('연결음은 440+480Hz로 1초 울리고 2초 쉰 뒤 한 번 더 울린다');
    await page.close();
    server.closeAllConnections();
    server.close();
  }

  // ── 1. 키패드 손맛과 통화 전체 흐름 ─────────────────────────
  console.log('\n[통화 흐름]');
  {
    const { server, base } = await serve();
    const page = await openPhone(base, { mockSpeech: true });
    assert.equal(await page.$eval('html', (el) => el.dataset.os), 'ios');
    assert.match(await text(page, '#dial-intro'), /가상 전화에 털어놓고,\s*끊으면 지워져요/);
    assert.match(await text(page, '#intro-guide'), /인사 뒤에는 답하지 않는 가상 전화/);
    assert.equal(await page.$$eval('link[rel="stylesheet"]', (ls) => ls.map((l) => l.getAttribute('href'))).then((h) => h.join()), './styles.css');
    await shot(page, '01-dialer-empty');
    await page.tap('#call');
    await waitAttr(page, '#call-screen', 'data-state', 'connected');
    assert.equal(await text(page, '#call-sub'), '가상 전화');
    await waitAttr(page, '#call-screen', 'data-activity', 'waiting');
    assert.equal(await text(page, '#cap-ai'), '', '인사가 끝나면 인사 자막을 정리한다');
    assert.equal(await text(page, '#hint'), '천천히, 하고 싶었던 말부터.');
    assert.equal(await isHidden(page, '#call-privacy'), false);
    assert.equal(await text(page, '#call-privacy'), '마이크 꺼짐 · 저장 안 함');
    assert.equal(await page.evaluate(() => window.voiceTest.starts), 0);
    assert.equal(await page.$eval('#btn-captions', (b) => b.getAttribute('aria-pressed')), 'false');
    log('초록 통화 버튼도 번호나 마이크 없이 시작하고, 인사 뒤 안내와 개인정보 상태를 보여 준다');

    await page.tap('#btn-captions');
    await page.waitForSelector('#voice-privacy[open]');
    assert.match(await text(page, '#voice-description'), /음성이 외부 서버에서 처리/);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#voice-privacy:not([open])');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'btn-captions');
    assert.equal(await page.evaluate(() => window.voiceTest.starts), 0);
    assert.equal(await text(page, '#mic-state'), '마이크 꺼짐', '자막 안내를 취소하면 마이크 상태도 유지한다');
    await page.tap('#btn-captions');
    await page.tap('#voice-choice [value="enable"]');
    await page.waitForFunction(() => window.voiceTest.starts === 1);
    assert.equal(await page.$eval('#btn-captions', (b) => b.getAttribute('aria-pressed')), 'true');
    assert.equal(await text(page, '#call-privacy'), '자막용 마이크 사용 · 저장 안 함');
    await page.evaluate(() => window.voiceTest.current.onresult({
      resultIndex: 0,
      results: [[{ transcript: '음성 자막 확인' }]],
    }));
    assert.equal(await text(page, '#cap-me'), '음성 자막 확인');
    await page.tap('#btn-captions');
    await waitAttr(page, '#call-screen', 'data-activity', 'waiting');
    assert.equal(await page.evaluate(() => window.voiceTest.aborts), 1);
    assert.equal(await text(page, '#cap-me'), '');
    assert.equal(await text(page, '#mic-state'), '마이크 꺼짐');
    log('음성 처리 안내를 승인해야 자막을 켜고, 끄면 인식과 작성 중인 자막이 즉시 멈춘다');

    await page.evaluate(() => { window.voiceTest.fail = true; });
    await page.tap('#btn-captions');
    await page.tap('#voice-choice [value="enable"]');
    await waitText(page, '#hint', /내 말 자막을 쓸 수 없어요/);
    assert.equal(await page.$eval('#btn-captions', (b) => b.getAttribute('aria-pressed')), 'false');
    assert.equal(await isHidden(page, '#type-form'), false);
    assert.equal(await text(page, '#mic-state'), '마이크 꺼짐', '권한 거절 시 마이크 사용 표시도 꺼져야 한다');
    log('마이크 권한을 거절하면 자막을 끄고 글 입력을 바로 열어 준다');
    await page.evaluate(() => { window.voiceTest.fail = false; });
    await page.tap('#btn-captions');
    await page.tap('#voice-choice [value="enable"]');
    await page.waitForFunction(() => window.voiceTest.starts === 3);
    await page.tap('#hangup');
    assert.equal(await page.evaluate(() => window.voiceTest.aborts), 2);
    await page.waitForSelector('#call-screen', { hidden: true, timeout: 5000 });
    assert.equal(await page.evaluate(() => document.activeElement.id), 'call');
    assert.equal(await isHidden(page, '#call-privacy'), true);
    assert.equal(await page.evaluate(() => localStorage.getItem('ai-dialer:last-number')), null);

    await tapKeys(page, '01012345678');
    assert.equal(await isHidden(page, '#dial-intro'), true);
    assert.equal(await text(page, '#number'), '010-1234-5678');
    assert.equal(await text(page, '#caller-id'), '들어주는 사람');
    log('키를 누르면 010-1234-5678 로 묶여 표시된다');
    await shot(page, '02-dialer-number');

    await page.tap('#backspace');
    assert.equal(await text(page, '#number'), '010-1234-567');
    log('지우기 버튼은 한 글자씩 지운다');

    // 누르고 있는 동안만 하이라이트(그리고 소리)가 유지된다.
    const five = await page.$('#keypad .key[data-key="5"]');
    const box = await five.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(await five.evaluate((b) => b.classList.contains('is-pressed')), true);
    await page.mouse.up();
    assert.equal(await five.evaluate((b) => b.classList.contains('is-pressed')), false);
    log('키는 누르고 있는 동안만 눌린 상태이고, 떼면 바로 풀린다');

    // 0을 길게 누르면 +
    const zero = await page.$('#keypad .key[data-key="0"]');
    const zb = await zero.boundingBox();
    await page.mouse.move(zb.x + zb.width / 2, zb.y + zb.height / 2);
    await page.mouse.down();
    await new Promise((r) => setTimeout(r, 750));
    await page.mouse.up();
    assert.match(await text(page, '#number'), /\+$/);
    log('0을 길게 누르면 + 로 바뀐다');

    // 지우기를 길게 누르면 전부 지워진다.
    const bs = await (await page.$('#backspace')).boundingBox();
    await page.mouse.move(bs.x + bs.width / 2, bs.y + bs.height / 2);
    await page.mouse.down();
    await new Promise((r) => setTimeout(r, 2600));
    await page.mouse.up();
    assert.equal(await text(page, '#number'), '');
    assert.equal(await page.$$eval('.key.is-pressed', (els) => els.length), 0);
    log('지우기를 길게 누르면 전부 지워지고, 눌린 채 남은 키가 없다');

    await tapKeys(page, '0212345678');
    await page.tap('#call');
    await page.waitForSelector('#call-screen:not([hidden])');
    await waitAttr(page, '#call-screen', 'data-state', 'ringing');
    assert.equal(await text(page, '#call-name'), '들어주는 사람');
    assert.equal(await text(page, '#call-sub'), '02-1234-5678');
    assert.doesNotMatch(await page.evaluate(() => document.querySelector('#call-screen').innerText), /가짜/);
    assert.equal(await text(page, '#call-status'), '통화 연결 중…');
    log('통화 버튼을 누르면 발신 → 연결음 단계로 가고, 저장된 연락처처럼 이름과 번호가 보인다');
    await shot(page, '03-call-ringing');

    await waitAttr(page, '#call-screen', 'data-state', 'connected');
    await waitText(page, '#call-status', /^00:0\d$/);
    await waitText(page, '#cap-ai', /^여보세요\?$/);
    log('상대가 받으면 타이머가 돌고, 인사 한 마디가 자막으로 나온다');
    await shot(page, '04-call-connected');

    await waitListening(page);
    await say(page, '오늘 너무 힘들었어');
    await waitText(page, '#cap-me', /오늘 너무 힘들었어/);
    await assertNoReply(page);
    log('글로 털어놓으면 내 말만 자막에 보이고, 상대는 대답하지 않는다');
    await shot(page, '05-call-listening');

    await page.type('#type-input', '임시로 쓴 글');
    await page.tap('#btn-keypad');
    await page.waitForSelector('#incall-pad:not([hidden])');
    await tapKey(page, '1', '#incall-keys');
    await waitText(page, '#dtmf-digits', /^1$/);
    await assertNoReply(page, 1500);
    await shot(page, '06-call-keypad');
    log('통화 중 키패드가 열리고 누른 번호가 표시되지만, 상대는 대답하지 않는다');

    await page.tap('#hangup');
    await waitText(page, '#call-status', /통화 종료/);
    await waitText(page, '#hint', /통화 내용이 지워졌어요/);
    assert.ok(await page.$eval('#hint', (el) => el.getBoundingClientRect().height));
    assert.equal(await page.$eval('#type-input', (el) => el.value), '');
    assert.equal(await text(page, '#dtmf-digits'), '');
    assert.equal(await text(page, '#cap-me'), '');
    await page.waitForSelector('#call-screen', { hidden: true, timeout: 5000 });
    assert.equal(await text(page, '#wipe-ink'), '');
    assert.equal(await text(page, '#number'), '');
    log('직접 끊으면 털어놓은 말을 화면에서도 지우고 키패드로 돌아온다');

    assert.equal(await page.evaluate(() => localStorage.getItem('ai-dialer:last-number')), null, '번호를 새로 저장하지 않는다');
    await page.evaluate(() => localStorage.setItem('ai-dialer:last-number', '0212345678'));
    await page.tap('#call');
    await waitAttr(page, '#call-screen', 'data-state', 'connected');
    assert.equal(await text(page, '#number'), '');
    assert.equal(await text(page, '#call-sub'), '가상 전화');
    log('과거 버전의 마지막 번호가 있어도 빈 통화 버튼은 번호 없이 바로 시작한다');

    // 인사 도중에 끊어도 그 뒤로 아무 일도 일어나지 않아야 한다.
    await page.tap('#hangup');
    await waitText(page, '#call-status', /통화 종료/);
    await page.waitForSelector('#call-screen', { hidden: true, timeout: 5000 });
    await new Promise((r) => setTimeout(r, 3000));
    assert.equal(await isHidden(page, '#call-screen'), true);
    assert.equal(await text(page, '#cap-ai'), '');
    log('인사 도중 끊어도 끊은 뒤에는 말하거나 화면이 바뀌지 않는다');

    // 연결음이 울리는 중에 끊기
    await page.tap('#call');
    await waitAttr(page, '#call-screen', 'data-state', 'ringing');
    await page.tap('#hangup');
    await page.waitForSelector('#call-screen', { hidden: true, timeout: 5000 });
    await new Promise((r) => setTimeout(r, 6500));
    assert.equal(await isHidden(page, '#call-screen'), true);
    assert.notEqual(await page.$eval('#call-screen', (el) => el.dataset.state), 'connected');
    log('연결음 중에 끊으면 나중에 "받는" 일이 생기지 않는다');

    // 물리 키보드
    await page.keyboard.type('0212345678');
    assert.equal(await text(page, '#number'), '02-1234-5678');
    await page.keyboard.press('Escape');
    assert.equal(await text(page, '#number'), '');
    log('물리 키보드 숫자 입력과 Esc 지우기가 된다');

    await page.close();
    server.closeAllConnections();
    server.close();
  }

  // ── 2. 라이트 모드 ────────────────────────────────────────
  console.log('\n[라이트 모드]');
  {
    const { server, base } = await serve();
    const page = await openPhone(base, { colorScheme: 'light' });
    await page.keyboard.type('01055551234');
    await shot(page, '07-dialer-light');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#call-screen:not([hidden])');
    const ring = await page.$eval('#hangup', (b) => ({ visible: b.matches(':focus-visible'), color: getComputedStyle(b).outlineColor }));
    assert.deepEqual(ring, { visible: true, color: 'rgb(255, 255, 255)' });
    log('라이트 모드에서도 어두운 통화 화면의 포커스 링은 흰색으로 보인다');
    await page.tap('#hangup');
    await page.waitForSelector('#call-screen', { hidden: true, timeout: 5000 });
    await page.close();
    server.closeAllConnections();
    server.close();
  }

  // ── 3. 긴급 번호 ─────────────────────────────────────────
  console.log('\n[긴급 번호]');
  {
    const { server, base } = await serve();
    const page = await openPhone(base);
    await tapKeys(page, '112');
    assert.equal(await text(page, '#caller-id'), '긴급 번호');
    await page.tap('#call');
    await page.waitForSelector('#emergency[open]');
    assert.equal(await page.$eval('#em-call', (a) => a.getAttribute('href')), 'tel:112');
    assert.equal(await isHidden(page, '#call-screen'), true);
    await shot(page, '08-emergency');
    await page.tap('#em-close');
    await page.waitForSelector('#emergency:not([open])');
    log('112는 가짜 전화 대신 "진짜 전화가 아니에요" 안내와 실제 전화 링크를 띄운다');
    await page.close();
    server.closeAllConnections();
    server.close();
  }

  // ── 4. 갤럭시 모양: 안드로이드에서는 갤럭시 전화 앱처럼 ─────────────────
  console.log('\n[갤럭시 모양]');
  {
    const { server, base } = await serve();
    for (const colorScheme of ['light', 'dark']) {
      const page = await openPhone(base, { colorScheme, userAgent: ANDROID_UA });
      assert.equal(await page.$eval('html', (el) => el.dataset.os), 'android');
      const key = await page.$eval('#keypad .key[data-key="5"]', (b) => getComputedStyle(b).backgroundColor);
      assert.equal(key, 'rgba(0, 0, 0, 0)', '갤럭시 키패드는 키 배경이 없다');
      await shot(page, `09-galaxy-dialer-${colorScheme}`);
      await tapKeys(page, '01012345678');
      assert.equal(await text(page, '#caller-id'), '들어주는 사람');
      await page.tap('#call');
      await waitAttr(page, '#call-screen', 'data-state', 'connected');
      await waitText(page, '#cap-ai', /^여보세요\?$/);
      const look = await page.evaluate(() => {
        const icon = getComputedStyle(document.querySelector('#btn-captions .ctl-icon'));
        const screen = getComputedStyle(document.querySelector('#call-screen'));
        return { radius: icon.borderRadius, color: screen.color };
      });
      assert.notEqual(look.radius, '50%', '갤럭시 통화 버튼은 둥근 사각형');
      // 갤럭시 통화 화면은 시스템 다크 모드를 따른다(아이폰 모양은 늘 어둡다).
      assert.equal(look.color, colorScheme === 'dark' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)');
      await waitListening(page);
      await say(page, '오늘 너무 힘들었어');
      await waitText(page, '#cap-me', /오늘 너무 힘들었어/);
      await page.$eval('#type-input', (el) => el.blur());
      await shot(page, `10-galaxy-call-${colorScheme}`);
      await page.tap('#btn-keypad');
      await page.waitForSelector('#incall-pad:not([hidden])');
      await shot(page, `11-galaxy-keypad-${colorScheme}`);
      await page.tap('#hangup');
      await page.waitForSelector('#call-screen', { hidden: true, timeout: 5000 });
      await page.close();
    }
    log('안드로이드에서는 갤럭시 모양: 배경 없는 숫자 키, 둥근 사각형 버튼, 시스템 다크 모드를 따르는 통화 화면');
    server.closeAllConnections();
    server.close();
  }

  // ── 5. 정적 호스팅: 하위 경로(예: GitHub Pages 프로젝트 사이트)에 올려도 동작 ──────────
  console.log('\n[정적 호스팅]');
  {
    // 저장소 폴더 전체를 띄워 앱이 /public/ 아래에 있게 한다. 절대 경로(/js/…)가 남아 있으면 여기서 깨진다.
    const server = createStaticServer(path.join(publicDir, '..'));
    openServers.push(server);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const app = `http://127.0.0.1:${server.address().port}/public/`;
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const requests = [];
    page.on('request', (req) => requests.push(req.url()));
    page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      problems.push(`console.error (하위 경로): ${msg.text()}`);
    });
    await page.goto(app, { waitUntil: 'networkidle0' });
    assert.ok(await page.$eval('#keypad', (el) => getComputedStyle(el).display === 'grid'), '스타일시트가 적용되지 않음');
    assert.match(await page.$eval('meta[http-equiv="Content-Security-Policy"]', (m) => m.content), /connect-src 'none'/);

    const manifestUrl = await page.$eval('link[rel="manifest"]', (l) => l.href);
    assert.ok(manifestUrl.startsWith(app), manifestUrl);
    const manifest = await (await fetch(manifestUrl)).json();
    assert.equal(new URL(manifest.start_url, manifestUrl).href, app);
    for (const icon of manifest.icons) {
      const res = await fetch(new URL(icon.src, manifestUrl));
      assert.equal(res.status, 200, icon.src);
    }
    log('하위 경로(/public/)에 올려도 화면·스타일·PWA 정보(시작 주소, 아이콘)가 제자리를 찾는다');

    await tapKeys(page, '01012345678');
    await page.tap('#call');
    await waitText(page, '#cap-ai', /^여보세요\?$/, 15000);
    await page.tap('#hangup');
    await page.waitForSelector('#call-screen', { hidden: true, timeout: 5000 });
    const elsewhere = requests.filter((u) => !u.startsWith(app) && !u.startsWith('data:'));
    assert.deepEqual(elsewhere, [], `앱 파일 말고 나간 요청:\n${elsewhere.join('\n')}`);
    log('통화까지 해도 앱 파일 말고는 어떤 주소에도 요청하지 않는다(외부 글꼴도 없음)');
    await page.close();
  }

  assert.deepEqual(problems, [], `브라우저 오류:\n${problems.join('\n')}`);
  console.log(`\n✓ E2E 통과 (${step}단계, 브라우저 콘솔 오류 0건)\n`);
} catch (err) {
  console.error('\n✗ E2E 실패:', err.message);
  if (problems.length) console.error(problems.join('\n'));
  process.exitCode = 1;
} finally {
  // 실패해도 서버와 브라우저를 모두 닫아 프로세스가 멈춰 있지 않게 한다.
  for (const s of openServers) {
    s.closeAllConnections();
    s.close();
  }
  await browser.close();
  // Chrome 보조 프로세스가 상속한 출력 스트림이 테스트 종료를 막지 않게 한다.
  browser.process()?.stdout?.destroy();
  browser.process()?.stderr?.destroy();
}
