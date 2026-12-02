// 토스 미니앱 번들을 실제로 빌드해서 정적 파일로만 띄워 놓고 끝까지 통화해 본다.
// 이 앱은 서버도 AI도 쓰지 않는다. 그래서 번들이 자기 파일 말고는 어떤 주소에도 요청하지 않는지가 핵심이다.
// 실행: npm run e2e:toss   (콘솔용 스크린샷 636×1048: TOSS_SHOTS=폴더 npm run e2e:toss)
//
// 토스 앱 밖(일반 Chrome)이라 앱인토스 브릿지는 없다. 브릿지 호출이 멈추지 않고
// 웹 방식으로 대신 동작하는지도 함께 확인한다.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { build } from 'vite';
import { findChrome } from '../scripts/chrome.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const shotsDir = process.env.TOSS_SHOTS;
const STORE_SHOT = { width: 636, height: 1048 }; // 앱인토스 콘솔 세로 스크린샷 규격

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
function staticServer(dir) {
  return http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://x').pathname;
    if (pathname === '/favicon.ico') return res.writeHead(204).end(); // 토스 WebView는 요청하지 않는다
    const file = path.join(dir, pathname === '/' ? 'index.html' : pathname);
    if (!file.startsWith(dir)) return res.writeHead(404).end();
    try {
      const data = await readFile(file);
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
}
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const close = (server) => {
  server.closeAllConnections?.();
  return new Promise((resolve) => server.close(() => resolve()));
};

let step = 0;
const log = (msg) => console.log(`  ${String(++step).padStart(2, '0')}. ${msg}`);
const problems = [];
const outside = []; // 번들 밖으로 나간 요청
const outDir = await mkdtemp(path.join(tmpdir(), 'ai-dial-toss-'));
let browser;
let web;

try {
  // ── 빌드: 서버 없이 정적 파일만 ─────────────────────────────
  console.log('\n[토스 번들 빌드]');
  web = staticServer(outDir);
  const webOrigin = `http://127.0.0.1:${await listen(web)}`;
  process.env.AI_DIAL_OUT_DIR = outDir;
  await build({ configFile: path.join(root, 'vite.config.js'), logLevel: 'silent' });
  const html = await readFile(path.join(outDir, 'index.html'), 'utf8');
  assert.match(html, /<html lang="ko" data-platform="toss">/);
  assert.match(html, /user-scalable=no/);
  assert.match(html, /<meta name="color-scheme" content="light">/);
  assert.doesNotMatch(html, /rel="manifest"|apple-touch-icon/);
  assert.doesNotMatch(html, /(?:href|src)="https?:/, '외부 글꼴·스크립트가 없어야 함');
  log('Vite 번들: 라이트 모드 고정, 핀치 줌 막기, PWA 정보와 외부 글꼴 제거');

  const assets = await readdir(path.join(outDir, 'assets'));
  const code = (await Promise.all(assets.map((f) => readFile(path.join(outDir, 'assets', f), 'utf8')))).join('\n');
  for (const needle of ['/api/', 'workers.dev', 'anthropic', 'jsdelivr', 'api.ipify']) {
    assert.ok(!code.includes(needle), `번들에 "${needle}"가 남아 있음`);
  }
  log('번들 코드에 서버·AI 주소(/api/, workers.dev, anthropic)가 없다');

  browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required', '--lang=ko-KR'],
  });

  // galaxy: 안드로이드 WebView UA로 열어 갤럭시 모양을 본다. android: 음성 기능이 없는 WebView를 흉내 낸다.
  const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 15; SM-S931N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36';
  async function openPhone({ width = 390, height = 844, scale = 2, android = false, galaxy = false } = {}) {
    const page = await browser.newPage();
    if (galaxy) await page.setUserAgent(ANDROID_UA);
    await page.setViewport({ width, height, deviceScaleFactor: scale, isMobile: true, hasTouch: true });
    if (android) {
      // 안드로이드 WebView처럼 음성 합성(TTS)과 음성 인식(STT)이 아예 없는 환경을 만든다.
      await page.evaluateOnNewDocument(() => {
        for (const name of ['speechSynthesis', 'SpeechSynthesisUtterance', 'SpeechRecognition', 'webkitSpeechRecognition']) {
          Object.defineProperty(window, name, { value: undefined, configurable: true, writable: true });
        }
        window.greetingPlayback = [];
        const createSource = AudioContext.prototype.createBufferSource;
        AudioContext.prototype.createBufferSource = function () {
          const source = createSource.call(this);
          const start = source.start;
          source.start = (...args) => {
            start.apply(source, args);
            const buffer = source.buffer;
            if (buffer.duration > 0.5 && buffer.duration < 1) {
              window.greetingPlayback.push({
                duration: buffer.duration,
                hasVoice: buffer.getChannelData(0).some((sample) => Math.abs(sample) > 0.1),
              });
            }
          };
          return source;
        };
      });
    }
    // 시스템이 다크 모드여도 미니앱은 밝게 보여야 한다.
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
    page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') problems.push(`console.error: ${msg.text()} (${msg.location()?.url ?? ''})`);
    });
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith(webOrigin) && !url.startsWith('data:') && !url.startsWith('blob:')) outside.push(url);
    });
    await page.goto(webOrigin, { waitUntil: 'networkidle0' });
    return page;
  }
  const text = (page, sel) => page.$eval(sel, (el) => el.textContent.trim());
  const bg = (page, sel) => page.$eval(sel, (el) => getComputedStyle(el).backgroundColor);
  const waitAttr = (page, sel, attr, value, timeout = 12000) =>
    page.waitForFunction((s, a, v) => document.querySelector(s)?.getAttribute(a) === v, { timeout }, sel, attr, value);
  const waitText = (page, sel, pattern, timeout = 12000) =>
    page.waitForFunction((s, src) => new RegExp(src).test(document.querySelector(s)?.textContent ?? ''), { timeout }, sel, pattern.source);
  const visibleText = (page) => page.evaluate(() => document.body.innerText);
  async function say(page, words) {
    if (await page.$eval('#type-form', (el) => el.hidden)) await page.tap('#btn-type');
    await page.waitForSelector('#type-form:not([hidden])');
    await page.click('#type-input', { count: 3 });
    await page.type('#type-input', words);
    await page.keyboard.press('Enter');
  }
  async function shot(page, name, size = null) {
    if (!shotsDir) return;
    await mkdir(shotsDir, { recursive: true });
    const file = path.join(shotsDir, `${name}.png`);
    if (!size) return page.screenshot({ path: file });
    // 390px 폭에서 636×1048은 높이가 정수 CSS 픽셀로 떨어지지 않는다. puppeteer의 clip은 CSS 픽셀로
    // 반올림하므로 CDP를 직접 불러 소수 높이로 잘라 찍고, PNG 머리글로 정확한 픽셀 크기를 확인한다.
    const { width } = page.viewport();
    const scale = size.width / width;
    const cdp = await page.createCDPSession();
    const { data } = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: 0, y: 0, width, height: size.height / scale, scale },
    });
    await cdp.detach();
    const png = Buffer.from(data, 'base64');
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [size.width, size.height], `${name}.png 크기`);
    await writeFile(file, png);
  }
  async function dial(page, digits) {
    for (const k of digits) await page.tap(`#keypad .key[data-key="${k}"]`);
  }
  async function connect(page) {
    await page.tap('#call');
    await waitAttr(page, '#call-screen', 'data-state', 'connected');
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

  // ── 통화: 인사 한 마디 뒤로는 대답 없이 듣기만 ─────────────────────
  console.log('\n[venting]');
  {
    const page = await openPhone();
    assert.equal(await page.$eval('html', (el) => el.dataset.platform), 'toss');
    assert.equal(await bg(page, 'body'), 'rgb(255, 255, 255)');
    assert.equal(await page.$eval('html', (el) => getComputedStyle(el).colorScheme), 'light');
    log('시스템이 다크 모드여도 키패드 화면은 라이트 모드');

    assert.match(await visibleText(page), /가상 전화에 털어놓고,\s*끊으면 지워져요/);
    assert.match(await visibleText(page), /바로 털어놓기/);
    log('첫 화면에 가상 전화임과 종료 시 삭제를 알리고, 바로 연결할 수 있다');

    assert.equal(await page.$('#speed-dials'), null, '빠른 다이얼이 없어야 함');
    await dial(page, '01012345678');
    await waitText(page, '#number', /^010-1234-5678$/);
    assert.equal(await text(page, '#caller-id'), '들어주는 사람');
    await shot(page, 'toss-01-dialer');
    await page.tap('#call');
    await waitAttr(page, '#call-screen', 'data-state', 'ringing');
    await waitAttr(page, '#call-screen', 'data-state', 'connected');
    assert.equal(await page.$eval('#call-screen', (el) => getComputedStyle(el).color), 'rgb(25, 31, 40)', '토스에서는 통화 화면도 밝아야 함');
    assert.equal(await text(page, '#call-name'), '들어주는 사람');
    assert.equal(await text(page, '#call-sub'), '010-1234-5678');
    assert.doesNotMatch(await page.$eval('#call-screen', (el) => el.innerText), /가짜/);
    await waitText(page, '#cap-ai', /^여보세요\?$/);
    assert.match(await page.$eval('#cap-ai', (el) => getComputedStyle(el, '::before').content), /상대/);
    log('아무 번호나 걸면 저장된 연락처처럼 "들어주는 사람"이 받아 인사 한 마디를 한다(가짜 전화 표시 없음)');

    await waitListening(page);
    await say(page, '오늘 회사에서 팀장 때문에 너무 화났어');
    await waitText(page, '#cap-me', /팀장 때문에 너무 화났어/);
    await assertNoReply(page);
    await shot(page, 'toss-02-listening');
    log('털어놓으면 내 말만 자막에 남고, 상대는 대답하지 않는다');

    await say(page, '이제 좀 후련하다 끊을게');
    await waitText(page, '#cap-me', /후련하다/);
    await assertNoReply(page);
    await page.tap('#hangup');
    await waitText(page, '#call-status', /통화 종료/);
    await waitText(page, '#hint', /통화 내용이 지워졌어요/);
    assert.equal(await text(page, '#cap-me'), '');
    assert.equal(await text(page, '#cap-ai'), '');
    await page.waitForSelector('#call-screen', { hidden: true, timeout: 8000 });
    log('작별 인사를 해도 상대는 먼저 끊지 않는다. 직접 끊으면 털어놓은 내용을 화면에서도 바로 지운다');
    await page.close();
  }

  // ── 통화 중 키패드: 소리와 번호 표시만 ─────────────────────────────
  console.log('\n[통화 중 키패드]');
  {
    const page = await openPhone();
    await dial(page, '1234');
    await connect(page);
    await waitListening(page);
    const greeting = await text(page, '#cap-ai');
    await page.tap('#btn-keypad');
    await page.waitForSelector('#incall-pad:not([hidden])');
    await page.tap('#incall-keys .key[data-key="1"]');
    await waitText(page, '#dtmf-digits', /^1$/);
    await new Promise((r) => setTimeout(r, 2500));
    assert.equal(await text(page, '#cap-ai'), greeting, '키패드를 눌러도 상대가 말하면 안 됨');
    assert.notEqual(await activity(page), 'speaking');
    log('통화 중 키패드는 누른 번호만 보이고, 상대는 대답하지 않는다');
    await page.tap('#hangup');
    await page.waitForSelector('#call-screen', { hidden: true, timeout: 6000 });
    await page.close();
  }

  // ── 위기 신호: 대답은 없어도 109 버튼은 뜬다 ───────────────────────
  console.log('\n[위기 신호]');
  {
    const page = await openPhone();
    await dial(page, '5959');
    await connect(page);
    await waitListening(page);
    await say(page, '요즘 너무 힘들어서 그냥 죽고 싶어');
    await page.waitForSelector('#safety-card:not([hidden])');
    assert.equal(await page.$eval('#safety-card', (a) => a.getAttribute('href')), 'tel:109');
    await assertNoReply(page);
    await say(page, '그만 할게 끊을게');
    await assertNoReply(page);
    assert.equal(await page.$eval('#safety-card', (el) => el.hidden), false, '109 버튼은 통화가 끝날 때까지 남음');
    log('위기 신호가 감지되면 109 연결 버튼이 뜬다. 상대는 대답하지 않고 먼저 끊지도 않는다');
    await page.tap('#hangup');
    await page.waitForSelector('#call-screen', { hidden: true, timeout: 6000 });
    await page.close();
  }

  // ── 안드로이드 WebView: 음성 합성·인식이 없으면 자막과 글 입력으로 통화한다 ──────
  console.log('\n[음성 기능이 없는 WebView]');
  {
    const page = await openPhone({ android: true });
    assert.equal(await page.evaluate(() => typeof window.speechSynthesis), 'undefined');
    await page.tap('#call');
    await waitAttr(page, '#call-screen', 'data-state', 'ringing');
    assert.deepEqual(await page.evaluate(() => window.greetingPlayback), []);
    await waitAttr(page, '#call-screen', 'data-state', 'connected');
    assert.equal(await page.$eval('#btn-captions', (b) => b.getAttribute('aria-pressed')), 'false');
    assert.equal(await page.$eval('#type-form', (el) => el.hidden), false, '음성 인식이 없으면 글 입력창이 바로 열려야 함');
    assert.equal(await text(page, '#call-name'), '들어주는 사람');
    assert.equal(await text(page, '#call-sub'), '가상 전화');
    await waitText(page, '#cap-ai', /^여보세요\?$/);
    await page.waitForFunction(() => window.greetingPlayback.length === 1);
    assert.equal(await page.evaluate(() => window.greetingPlayback[0].hasVoice), true);
    log('음성 합성·인식 없이도 연결 후 인사 음성과 자막이 나오고, 글 입력이 보인다');
    await waitAttr(page, '#call-screen', 'data-activity', 'waiting', 12000);
    assert.equal(await text(page, '#cap-ai'), '');
    assert.equal(await text(page, '#hint'), '천천히, 하고 싶었던 말부터.');
    assert.equal(await text(page, '#call-privacy'), '마이크 꺼짐 · 저장 안 함');
    await page.tap('#btn-captions');
    await waitText(page, '#hint', /내 말 자막을 쓸 수 없어요/);
    assert.equal(await page.$eval('#voice-privacy', (el) => el.open), false);
    await say(page, '오늘 너무 피곤했어요');
    await waitText(page, '#cap-me', /피곤했어요/);
    await assertNoReply(page);
    assert.equal(await activity(page), 'waiting');
    log('목소리 없이도 글로 털어놓을 수 있고, 상대는 대답하지 않고 기다린다');
    await page.tap('#hangup');
    await page.waitForSelector('#call-screen', { hidden: true, timeout: 6000 });
    await page.close();
  }

  // ── 화면 높이: 토스 내비게이션 바만큼 줄어든 작은 폰에서도 겹치지 않는다 ────────
  console.log('\n[화면 높이별 배치]');
  {
    const sizes = [
      [360, 600],
      [375, 590],
      [390, 643],
      [390, 750],
      [430, 830],
    ];
    const resize = (page, [width, height]) => page.setViewport({ width, height, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const dialerIssues = (page) =>
      page.evaluate(() => {
        const r = (sel) => document.querySelector(sel).getBoundingClientRect();
        const display = document.querySelector('#display');
        const [box, number, callerId, quick, keypad, call] = ['#display', '#number', '#caller-id', '#quick-call', '#keypad', '#call'].map(r);
        const out = [];
        if (number.height && number.top < box.top - 1) out.push('번호가 위로 잘림');
        if (callerId.bottom > box.bottom + 1) out.push('받는 사람 이름이 다 보이지 않음');
        if (quick.bottom > box.bottom + 1) out.push('바로 털어놓기 버튼이 잘림');
        if (display.scrollHeight > display.clientHeight + 1) out.push('번호 영역 내용이 넘침');
        if (box.bottom > keypad.top + 1) out.push('번호 영역이 키패드를 덮음');
        if (call.bottom > innerHeight + 1) out.push('통화 버튼이 화면 밖');
        return out;
      });
    const callIssues = (page) =>
      page.evaluate(() => {
        const r = (sel) => document.querySelector(sel).getBoundingClientRect();
        const [head, orb, captions, typeBar, controls, hangup] = ['.call-head', '#orb', '#captions', '#type-form', '.controls', '#hangup'].map(r);
        const out = [];
        if (orb.top < head.bottom - 1) out.push('프로필이 이름·번호·통화 시간 줄을 덮음');
        if (captions.height < 48) out.push(`자막 칸이 너무 작음(${Math.round(captions.height)}px)`);
        if (captions.bottom > typeBar.top + 1) out.push('자막이 입력창을 덮음');
        if (typeBar.bottom > controls.top + 1) out.push('입력창이 버튼을 덮음');
        if (hangup.bottom > innerHeight + 1) out.push('종료 버튼이 화면 밖');
        return out;
      });
    // 통화 중 키패드를 열었을 때. 글 입력창이 함께 열려 있어도 겹치면 안 된다.
    const padIssues = (page) =>
      page.evaluate(() => {
        const r = (sel) => document.querySelector(sel).getBoundingClientRect();
        const [head, digits, keys, typeBar, controls, hangup] = ['.call-head', '#dtmf-digits', '#incall-keys', '#type-form', '.controls', '#hangup'].map(r);
        const below = typeBar.height > 0 ? typeBar : controls;
        const out = [];
        if (digits.top < head.bottom - 1) out.push('누른 번호 줄이 이름·번호·통화 시간 줄을 덮음');
        if (keys.bottom > below.top + 1) out.push(typeBar.height > 0 ? '키패드가 입력창을 덮음' : '키패드가 버튼을 덮음');
        if (typeBar.height > 0 && typeBar.bottom > controls.top + 1) out.push('입력창이 버튼을 덮음');
        if (hangup.bottom > innerHeight + 1) out.push('종료 버튼이 화면 밖');
        return out;
      });
    const safetyIssues = (page) =>
      page.evaluate(() => {
        const r = (sel) => document.querySelector(sel).getBoundingClientRect();
        const [orb, card, captions] = ['#orb', '#safety-card', '#captions'].map(r);
        const out = [];
        if (card.top < orb.bottom - 1) out.push('109 버튼이 프로필을 덮음');
        if (card.bottom > captions.top + 1) out.push('109 버튼이 자막을 덮음');
        if (card.right > innerWidth || card.left < 0) out.push('109 버튼이 화면 밖으로 나감');
        return out;
      });

    const found = [];
    // 아이폰 모양(기본)과 갤럭시 모양(안드로이드) 모두 확인한다.
    for (const look of ['아이폰', '갤럭시']) {
    const page = await openPhone({ galaxy: look === '갤럭시' });
    assert.equal(await page.$eval('html', (el) => el.dataset.os), look === '갤럭시' ? 'android' : 'ios');
    for (const size of sizes) {
      await resize(page, size);
      await settle(page);
      for (const issue of await dialerIssues(page)) found.push(`${look} 키패드 ${size.join('×')}: ${issue}`);
    }
    await dial(page, '01012345678');
    for (const size of sizes) {
      await resize(page, size);
      await settle(page);
      for (const issue of await dialerIssues(page)) found.push(`${look} 키패드(번호 입력) ${size.join('×')}: ${issue}`);
    }
    await connect(page);
    await say(page, '오늘 진짜 억울한 일 있었어');
    await waitText(page, '#cap-me', /억울/);
    await page.$eval('#type-input', (el) => el.blur());
    for (const size of sizes) {
      await resize(page, size);
      await settle(page);
      for (const issue of await callIssues(page)) found.push(`${look} 통화 ${size.join('×')}: ${issue}`);
    }
    for (const typing of [true, false]) {
      // 글 입력창을 연 상태/닫은 상태 각각에서 키패드를 연다.
      if (!(await page.$eval('#incall-pad', (el) => el.hidden))) await page.tap('#hide-pad');
      if (typing === (await page.$eval('#type-form', (el) => el.hidden))) await page.tap('#btn-type');
      await page.$eval('#type-input', (el) => el.blur());
      await page.tap('#btn-keypad');
      await page.waitForSelector('#incall-pad:not([hidden])');
      for (const size of sizes) {
        await resize(page, size);
        await settle(page);
        for (const issue of await padIssues(page)) found.push(`${look} 통화 키패드${typing ? '+입력창' : ''} ${size.join('×')}: ${issue}`);
      }
    }
    // 키패드가 열린 채로 '글로 말하기'를 누르면 키패드를 닫고 입력창을 연다.
    await page.tap('#btn-type');
    await page.waitForSelector('#incall-pad', { hidden: true });
    assert.ok(await page.$eval('#type-form', (el) => el.getBoundingClientRect().height > 0), '입력창이 보여야 함');

    // 위기 신호: 109 버튼이 나타나도(입력창이 열린 채로) 다른 요소와 겹치지 않는다.
    await say(page, '요즘 너무 힘들어서 죽고 싶어요');
    await page.waitForSelector('#safety-card:not([hidden])');
    await waitText(page, '#cap-me', /죽고 싶어요/);
    await page.$eval('#type-input', (el) => el.blur());
    for (const size of sizes) {
      await resize(page, size);
      await settle(page);
      for (const issue of [...(await callIssues(page)), ...(await safetyIssues(page))]) found.push(`${look} 109 안내 ${size.join('×')}: ${issue}`);
      if (size[1] === 590) await shot(page, `toss-03-safety-375x590-${look === '갤럭시' ? 'galaxy' : 'iphone'}`);
    }
    await page.tap('#hangup');
    await page.waitForSelector('#call-screen', { hidden: true, timeout: 6000 });
    await page.close();
    }
    assert.deepEqual(found, []);
    log(`아이폰·갤럭시 모양 모두 폭·높이 ${sizes.map((s) => s.join('×')).join(', ')}에서 키패드, 통화 화면, 통화 중 키패드, 109 안내 버튼이 겹치지 않는다`);
  }

  // ── 긴급 번호 ────────────────────────────────────────────
  console.log('\n[긴급 번호]');
  {
    const page = await openPhone();
    await dial(page, '119');
    await page.tap('#call');
    await page.waitForSelector('#emergency[open]');
    assert.equal(await bg(page, '#emergency'), 'rgb(255, 255, 255)');
    assert.equal(await page.$eval('#em-call', (a) => a.getAttribute('href')), 'tel:119');
    assert.match(await text(page, '#emergency'), /이 앱으로 걸 수 없어요/);
    await page.tap('#em-close');
    await page.waitForSelector('#emergency:not([open])');
    log('119 같은 긴급 번호는 가짜 전화 대신 휴대폰 전화 앱으로 거는 안내를 띄운다');
    await page.close();
  }

  // ── 콘솔 등록용 세로 스크린샷(636×1048) ───────────────────────────
  if (shotsDir) {
    // 콘솔 스크린샷 규격 636×1048을 실제 폰 폭(390)으로 그린다: 390×643 화면을 636/390배로 찍는다.
    // 아이폰 모양은 store-*, 갤럭시 모양은 store-galaxy-* 로 저장한다.
    for (const galaxy of [false, true]) {
      const prefix = galaxy ? 'store-galaxy-' : 'store-';
      const page = await openPhone({ width: 390, height: Math.ceil((390 * STORE_SHOT.height) / STORE_SHOT.width), scale: STORE_SHOT.width / 390, galaxy });
      await shot(page, `${prefix}1-dialer`, STORE_SHOT);
      await dial(page, '01012345678');
      await waitText(page, '#number', /^010-1234-5678$/);
      // 누른 키가 옅어지는 효과가 끝난 뒤에 찍는다(갤럭시 모양은 키 배경이 없어 남은 자국이 동그라미로 보인다).
      await page.waitForFunction(() => document.getAnimations().length === 0, { timeout: 5000 });
      await shot(page, `${prefix}2-number`, STORE_SHOT);
      await connect(page);
      await say(page, '오늘 회사에서 진짜 억울한 일 있었어');
      await waitText(page, '#cap-me', /억울/);
      await page.$eval('#type-input', (el) => el.blur());
      await shot(page, `${prefix}3-call`, STORE_SHOT);
      await page.tap('#hangup');
      await page.close();
    }
    log(`콘솔 등록용 스크린샷 저장: ${shotsDir}`);
  }

  assert.deepEqual(outside, [], `번들 밖으로 나간 요청:\n${outside.join('\n')}`);
  log('모든 단계에서 번들 파일 말고는 어떤 주소에도 요청하지 않았다(서버·AI·외부 글꼴 없음)');
  assert.deepEqual(problems, [], `브라우저 오류:\n${problems.join('\n')}`);
  console.log(`\n✓ 토스 번들 E2E 통과 (${step}단계, 브라우저 콘솔 오류 0건)\n`);
} catch (err) {
  console.error('\n✗ 토스 번들 E2E 실패:', err.message);
  if (problems.length) console.error(problems.join('\n'));
  process.exitCode = 1;
} finally {
  if (web) await close(web).catch(() => {});
  await browser?.close();
  // Chrome 보조 프로세스가 상속한 출력 스트림이 테스트 종료를 막지 않게 한다.
  browser?.process()?.stdout?.destroy();
  browser?.process()?.stderr?.destroy();
  await rm(outDir, { recursive: true, force: true });
}
