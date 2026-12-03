// 화면과 입력을 묶는다. 키패드의 손맛(소리·진동·눌림)과 통화 화면 표시를 담당한다.
import { formatDial, digitsOnly, MAX_DIAL_LENGTH } from './format.js';
import { personaFor, isEmergencyNumber } from './personas.js';
import { ToneEngine } from './tones.js';
import { haptic, onBack, keepAwake, ensureMic, dialReal, setupSafeArea } from './platform.js';
import { Speaker, Listener } from './speech.js';
import { CallSession } from './call.js';
import { detectRisk, CRISIS_NUMBER } from './safety.js';
import { setupShop } from './shop.js';

// 실제 전화 화면과 똑같이 보이도록 기기에 맞는 모양을 고른다(styles.css).
// 안드로이드는 갤럭시 전화 앱, 그 밖(아이폰, PC)은 아이폰 전화 앱 모양이다.
const isAndroid = navigator.userAgentData?.platform === 'Android' || /Android/i.test(navigator.userAgent);
setupSafeArea();
document.documentElement.dataset.os = isAndroid ? 'android' : 'ios';

const $ = (id) => document.getElementById(id);
const el = {
  dialer: $('dialer'),
  display: $('display'),
  dialIntro: $('dial-intro'),
  number: $('number'),
  callerId: $('caller-id'),
  keypad: $('keypad'),
  call: $('call'),
  quickCall: $('quick-call'),
  backspace: $('backspace'),
  callScreen: $('call-screen'),
  announcer: $('announcer'),
  callStatus: $('call-status'),
  callName: $('call-name'),
  callSub: $('call-sub'),
  callPrivacy: $('call-privacy'),
  micState: $('mic-state'),
  orb: $('orb'),
  hint: $('hint'),
  safetyCard: $('safety-card'),
  capAi: $('cap-ai'),
  capMe: $('cap-me'),
  wipe: $('wipe'),
  wipeInk: $('wipe-ink'),
  incallPad: $('incall-pad'),
  incallKeys: $('incall-keys'),
  dtmfDigits: $('dtmf-digits'),
  typeForm: $('type-form'),
  typeInput: $('type-input'),
  controls: $('call-controls'),
  btnKeypad: $('btn-keypad'),
  btnType: $('btn-type'),
  btnCaptions: $('btn-captions'),
  voiceDialog: $('voice-privacy'),
  voiceChoice: $('voice-choice'),
  hangup: $('hangup'),
  hidePad: $('hide-pad'),
  emergency: $('emergency'),
  emNumber: $('em-number'),
  emCall: $('em-call'),
  emClose: $('em-close'),
};

const tones = new ToneEngine();
const speaker = new Speaker();
const listener = new Listener('ko-KR', { prepare: ensureMic });
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const shop = setupShop();

let dial = '';
let session = null;
let callTrigger = el.call;

// ── 번호 표시 ─────────────────────────────────────────────
function renderDial() {
  const shown = formatDial(dial);
  el.number.textContent = shown;
  el.number.dataset.size = shown.length > 15 ? 's' : shown.length > 12 ? 'm' : 'l';
  const empty = dial.length === 0;
  el.display.classList.toggle('is-empty', empty);
  el.dialIntro.hidden = !empty;
  el.backspace.classList.toggle('is-visible', !empty);

  el.callerId.className = 'caller-id';
  if (empty) {
    el.callerId.textContent = '';
  } else if (isEmergencyNumber(dial)) {
    el.callerId.textContent = '긴급 번호';
    el.callerId.classList.add('is-danger');
  } else {
    // 실제 전화 앱이 저장된 연락처를 찾아 이름을 보여 주듯, 받을 사람 이름을 번호 아래에 띄운다.
    el.callerId.textContent = dial.length >= 3 ? personaFor(dial).name : '';
  }
}

function appendDigit(k) {
  if (dial.length >= MAX_DIAL_LENGTH) return;
  dial += k;
  renderDial();
}
function deleteDigit() {
  if (!dial) return;
  dial = dial.slice(0, -1);
  renderDial();
}
function clearDial() {
  dial = '';
  renderDial();
}

// ── 키 누름: 소리·진동·하이라이트 ─────────────────────────────
// 누르는 순간 소리가 나고, 손을 떼는 순간 멈춘다. 실제 전화기처럼 길게 누르면 길게 울린다.
function pressKey(btn, handlers) {
  if (!btn) return () => {};
  const key = btn.dataset.key;
  btn.classList.add('is-pressed');
  const voice = tones.startDtmf(key);
  haptic('tap');
  handlers.onDigit(key);
  let longTimer = 0;
  if (key === '0' && handlers.onLongZero) {
    longTimer = setTimeout(() => {
      handlers.onLongZero();
      haptic('tap');
    }, 550);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    clearTimeout(longTimer);
    btn.classList.remove('is-pressed');
    tones.stopDtmf(voice);
  };
}

const pointerPresses = new Map();
const keyboardPresses = new Map();

function releasePointer(id) {
  const release = pointerPresses.get(id);
  if (!release) return;
  pointerPresses.delete(id);
  release();
}
function releaseAll() {
  for (const id of [...pointerPresses.keys()]) releasePointer(id);
  for (const release of keyboardPresses.values()) release();
  keyboardPresses.clear();
  stopBackspaceRepeat();
}

function bindKeypad(container, handlers) {
  container.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('.key');
    if (!btn || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault(); // 텍스트 선택, 포커스 이동, 더블탭 확대를 막는다.
    try {
      btn.setPointerCapture(e.pointerId);
    } catch {
      // 일부 환경은 캡처를 지원하지 않는다.
    }
    releasePointer(e.pointerId);
    pointerPresses.set(e.pointerId, pressKey(btn, handlers));
  });
  const end = (e) => releasePointer(e.pointerId);
  container.addEventListener('pointerup', end);
  container.addEventListener('pointercancel', end);
  container.addEventListener('lostpointercapture', end);
  // 키보드(Tab + Enter/Space)나 스크린 리더로 누른 경우. 포인터 입력은 위에서 이미 처리했다.
  container.addEventListener('click', (e) => {
    if (e.detail !== 0) return;
    const btn = e.target.closest('.key');
    if (!btn) return;
    const release = pressKey(btn, handlers);
    setTimeout(release, 130);
  });
  container.addEventListener('contextmenu', (e) => e.preventDefault());
}

window.addEventListener('blur', releaseAll);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) releaseAll();
});

const dialHandlers = {
  onDigit: appendDigit,
  // 0을 길게 누르면 국제전화 +
  onLongZero() {
    if (dial.endsWith('0')) {
      dial = `${dial.slice(0, -1)}+`;
      renderDial();
    }
  },
};
bindKeypad(el.keypad, dialHandlers);

// ── 지우기: 한 번 누르면 한 글자, 누르고 있으면 연속 삭제 후 전체 삭제 ─────
let bsDelay = 0;
let bsRepeat = 0;
function stopBackspaceRepeat() {
  clearTimeout(bsDelay);
  clearInterval(bsRepeat);
}
el.backspace.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  try {
    el.backspace.setPointerCapture(e.pointerId);
  } catch {
    // 무시
  }
  stopBackspaceRepeat();
  deleteDigit();
  haptic('tap');
  const startedAt = performance.now();
  bsDelay = setTimeout(() => {
    bsRepeat = setInterval(() => {
      if (performance.now() - startedAt > 1900) {
        clearDial();
        haptic('heavy');
      } else {
        deleteDigit();
      }
      if (!dial) stopBackspaceRepeat();
    }, 95);
  }, 450);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  el.backspace.addEventListener(type, stopBackspaceRepeat);
}
el.backspace.addEventListener('click', (e) => {
  if (e.detail !== 0) return;
  deleteDigit();
  haptic('tap');
});
el.backspace.addEventListener('contextmenu', (e) => e.preventDefault());

// ── 통화 걸기 ─────────────────────────────────────────────
el.call.addEventListener('click', () => placeCall());
el.quickCall.addEventListener('click', () => placeCall({ quick: true }));

function placeCall({ quick = false } = {}) {
  if (session) return;
  tones.ensure();
  haptic('heavy');
  const number = quick ? '' : dial;
  if (isEmergencyNumber(number)) {
    openEmergency(number);
    return;
  }
  speaker.unlock();
  // 번호가 비어 있어도 두 통화 버튼 모두 바로 시작한다.
  startCall(number, quick ? el.quickCall : el.call);
}

let releaseDialogBack = () => {};
function openEmergency(n) {
  el.emNumber.textContent = formatDial(n);
  el.emCall.href = `tel:${digitsOnly(n)}`;
  el.emCall.dataset.number = digitsOnly(n);
  el.emCall.textContent = `${formatDial(n)}에 실제로 전화하기`;
  el.emergency.showModal();
  // 안내가 떠 있는 동안 뒤로가기는 미니앱을 닫지 않고 안내만 닫는다.
  releaseDialogBack();
  releaseDialogBack = onBack(() => el.emergency.close());
}
el.emergency.addEventListener('close', () => {
  releaseDialogBack();
  releaseDialogBack = () => {};
});
el.emCall.addEventListener('click', (e) => {
  // 토스 앱 안에서는 링크 대신 앱의 전화 연결 기능으로 넘긴다.
  if (dialReal(el.emCall.dataset.number)) e.preventDefault();
});
el.emClose.addEventListener('click', () => el.emergency.close());

// 위기 신호가 감지되면 실제 상담 전화(109) 버튼을 통화가 끝날 때까지 보여 준다.
function showSafety() {
  if (!el.safetyCard.hidden) return;
  el.safetyCard.hidden = false;
  el.callScreen.classList.add('has-safety');
  announce(`자살예방상담전화 ${CRISIS_NUMBER}로 바로 연결할 수 있는 버튼이 나타났어요`);
}
function hideSafety() {
  el.safetyCard.hidden = true;
  el.callScreen.classList.remove('has-safety');
}
el.safetyCard.addEventListener('click', (e) => {
  haptic('heavy');
  if (dialReal(CRISIS_NUMBER)) e.preventDefault();
});
el.emergency.addEventListener('click', (e) => {
  if (e.target === el.emergency) el.emergency.close(); // 바깥 영역을 누르면 닫는다.
});

// ── 통화 화면 ─────────────────────────────────────────────
let timer = 0;
let hintTimer = 0;
let orbFrame = 0;
let releaseCallBack = () => {};

const pad2 = (n) => String(n).padStart(2, '0');

function setPressed(btn, on) {
  btn.setAttribute('aria-pressed', String(on));
}

function announce(text) {
  el.announcer.textContent = text;
}

function startCall(number, trigger) {
  if (!shop.startCall()) return;
  const persona = personaFor(number);
  const shown = formatDial(number);
  const s = new CallSession({ number, tones, speaker, listener });
  session = s;
  callTrigger = trigger;

  el.callScreen.style.setProperty('--hue', String(persona.hue));
  el.callScreen.dataset.state = 'dialing';
  el.callScreen.dataset.retained = 'false';
  el.callScreen.dataset.activity = '';
  // 저장된 연락처에 전화할 때처럼 이름을 크게, 번호를 그 아래에 보여 준다.
  el.callName.textContent = persona.name;
  el.callSub.textContent = shown || '가상 전화';
  el.callStatus.textContent = '발신 중…';
  el.micState.textContent = '마이크 꺼짐';
  el.callPrivacy.hidden = false;
  el.capAi.textContent = '';
  el.capMe.textContent = '';
  el.hint.textContent = '';
  el.dtmfDigits.textContent = '';
  hideSafety();
  setPressed(el.btnCaptions, false);
  el.controls.inert = false;
  el.hangup.disabled = false;
  el.orb.disabled = false;
  el.btnCaptions.disabled = true;
  togglePad(false);
  toggleType(!listener.available);

  const live = (fn) => (e) => {
    if (session === s) fn(e.detail);
  };
  s.addEventListener('state', live(({ state }) => onState(s, state)));
  s.addEventListener('activity', live(({ activity }) => onActivity(activity)));
  s.addEventListener('caption', live(onCaption));
  s.addEventListener('voice-captions', live(({ enabled }) => {
    setPressed(el.btnCaptions, enabled);
    el.micState.textContent = enabled ? '자막용 마이크 사용' : '마이크 꺼짐';
    if (!enabled && el.capMe.classList.contains('is-interim')) {
      el.capMe.textContent = '';
      el.capMe.classList.remove('is-interim');
    }
  }));
  s.addEventListener('voice-unavailable', live(showVoiceFallback));

  // 통화 중 뒤로가기: 키패드가 열려 있으면 닫고, 아니면 전화를 끊는다(미니앱이 바로 닫히지 않게).
  releaseCallBack();
  releaseCallBack = onBack(() => {
    if (session !== s) return;
    if (el.voiceDialog.open) return el.voiceDialog.close();
    if (s.state === 'ended') return finishCall(s);
    if (!el.incallPad.hidden) return togglePad(false);
    haptic('heavy');
    s.hangup('local');
  });

  el.dialer.inert = true;
  el.callScreen.hidden = false;
  el.hangup.focus({ preventScroll: true });
  startOrbLoop(s);
  announce(shown ? `${shown}에 전화를 거는 중` : '가상 전화를 거는 중');
  s.start();
}

function onState(s, state) {
  el.callScreen.dataset.state = state;
  if (state === 'dialing') el.callStatus.textContent = '발신 중…';
  if (state === 'ringing') el.callStatus.textContent = '통화 연결 중…';
  if (state === 'connected') {
    el.btnCaptions.disabled = false;
    haptic('double'); // 진짜 폰처럼 상대가 받는 순간 톡톡
    keepAwake(true);
    announce('통화가 연결되었습니다');
    if (!tones.canPlayGreeting && !speaker.canSpeak) flashHint('이 기기에서는 목소리 대신 자막으로 보여 드려요', 6000);
    const tick = () => {
      const sec = Math.floor((performance.now() - s.connectedAt) / 1000);
      el.callStatus.textContent = `${pad2(Math.floor(sec / 60))}:${pad2(sec % 60)}`;
    };
    tick();
    clearInterval(timer);
    timer = setInterval(tick, 500);
  }
  if (state === 'ended') {
    const memory = shop.endCall();
    el.callScreen.dataset.retained = String(memory.retained);
    keepAwake(false);
    clearInterval(timer);
    el.callStatus.textContent = s.endReason === 'error' ? '통화 연결이 끊겼습니다' : '통화 종료';
    el.callPrivacy.hidden = true;
    el.micState.textContent = '마이크 꺼짐';
    if (el.voiceDialog.open) el.voiceDialog.close();
    releaseAll();
    hideSafety();
    togglePad(false);
    toggleType(false);
    el.controls.inert = true;
    el.hangup.disabled = true;
    el.orb.disabled = true;
    setPressed(el.btnCaptions, false);
    if (!memory.retained) crumple(el.capMe.textContent);
    el.capAi.textContent = '';
    el.capMe.textContent = '';
    el.capMe.classList.remove('is-interim');
    el.typeInput.value = '';
    el.dtmfDigits.textContent = '';
    micLevel = 0;
    clearTimeout(hintTimer);
    hintTimer = 0;
    el.hint.textContent = memory.message;
    // 종이가 휴지통에 들어가고(1.5초), 지웠다는 안내를 읽을 시간을 조금 둔다.
    setTimeout(() => finishCall(s), 2400);
  }
}

// 끊는 순간 화면에 있던 내 말을 종이에 옮겨 적는다(자막이 없었으면 줄만 그어진 종이). 종이는 구겨져 휴지통에 들어간다(styles.css의 .wipe).
// 진짜 자막은 바로 지우고, 이 사본도 글씨가 사라지는 대로(늦어도 화면이 닫힐 때) 지운다.
function crumple(said) {
  const text = said.trim();
  el.wipeInk.textContent = text;
  el.wipe.classList.toggle('is-blank', !text);
}
el.wipeInk.addEventListener('animationend', () => el.wipeInk.textContent = '');

function finishCall(s) {
  if (session !== s) return;
  session = null;
  releaseCallBack();
  releaseCallBack = () => {};
  keepAwake(false);
  cancelAnimationFrame(orbFrame);
  releaseAll();
  el.wipeInk.textContent = '';
  el.callScreen.hidden = true;
  el.dialer.inert = false;
  clearDial();
  callTrigger.focus({ preventScroll: true });
  shop.finishCall();
}

function hintFor(activity) {
  if (activity === 'listening' || activity === 'waiting') return '천천히, 하고 싶었던 말부터.';
  return '';
}

function onActivity(activity) {
  el.callScreen.dataset.activity = activity ?? '';
  if (!hintTimer) el.hint.textContent = hintFor(activity);
  el.orb.setAttribute('aria-label', activity === 'speaking' ? '인사 건너뛰기' : '전화 상대');
}

function flashHint(text, ms = 3500) {
  clearTimeout(hintTimer);
  el.hint.textContent = text;
  hintTimer = setTimeout(() => {
    hintTimer = 0;
    if (session) el.hint.textContent = hintFor(session.activity);
  }, ms);
}

let micLevel = 0;
function onCaption({ who, text, interim, reset }) {
  shop.caption({ who, text, interim, reset });
  if (who === 'ai') {
    el.capAi.textContent = reset ? '' : text;
  } else {
    el.capMe.textContent = text;
    el.capMe.classList.toggle('is-interim', !!interim);
    if (interim) micLevel = 1;
    else if (detectRisk(text)) showSafety();
  }
}

// 상대가 인사하는 동안 프로필 테두리가 목소리처럼 일렁인다.
function startOrbLoop(s) {
  cancelAnimationFrame(orbFrame);
  let level = 0;
  let target = 0;
  let nextAt = 0;
  const frame = (now) => {
    if (session !== s) return;
    const speaking = s.activity === 'speaking' && !reducedMotion.matches;
    if (speaking && now >= nextAt) {
      target = Math.random() < 0.15 ? 0.08 : 0.35 + Math.random() * 0.65;
      nextAt = now + 90 + Math.random() * 90;
    }
    if (!speaking) target = 0;
    level += (target - level) * 0.22;
    micLevel *= 0.94;
    el.callScreen.style.setProperty('--level', level.toFixed(3));
    el.callScreen.style.setProperty('--mic', reducedMotion.matches ? '0' : micLevel.toFixed(3));
    orbFrame = requestAnimationFrame(frame);
  };
  orbFrame = requestAnimationFrame(frame);
}

el.orb.addEventListener('click', () => {
  const s = session;
  if (!s || s.state !== 'connected') return;
  if (s.activity === 'speaking') {
    haptic('tap');
    s.interrupt();
  }
});

el.hangup.addEventListener('click', () => {
  if (!session) return;
  haptic('heavy');
  session.hangup('local');
});

function togglePad(open) {
  el.incallPad.hidden = !open;
  el.hidePad.hidden = !open;
  el.callScreen.classList.toggle('pad-open', open);
  setPressed(el.btnKeypad, open);
  // 키패드가 열린 동안 글 입력창은 숨는다(styles.css). 버튼 표시도 보이는 상태에 맞춘다.
  setPressed(el.btnType, !open && !el.typeForm.hidden);
}
el.btnKeypad.addEventListener('click', () => {
  haptic('tap');
  togglePad(el.incallPad.hidden);
});
el.hidePad.addEventListener('click', () => togglePad(false));

function toggleType(open) {
  el.typeForm.hidden = !open;
  setPressed(el.btnType, open && el.incallPad.hidden);
}
el.btnType.addEventListener('click', () => {
  const padOpen = !el.incallPad.hidden;
  const open = el.typeForm.hidden || padOpen;
  if (padOpen) togglePad(false); // 키패드 대신 입력창을 보여 준다
  toggleType(open);
  if (open) el.typeInput.focus();
});
el.typeForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (session?.state !== 'connected') return;
  session.sendText(el.typeInput.value);
  el.typeInput.value = '';
});

function showVoiceFallback() {
  togglePad(false);
  toggleType(true);
  flashHint('내 말 자막을 쓸 수 없어요. 글로 털어놓을 수 있어요.');
}

el.btnCaptions.addEventListener('click', () => {
  const s = session;
  if (s?.state !== 'connected') return;
  if (s.voiceCaptions) {
    s.setVoiceCaptions(false);
  } else if (listener.available) {
    el.btnCaptions.focus({ preventScroll: true });
    el.voiceDialog.showModal();
  } else {
    showVoiceFallback();
  }
});
el.voiceChoice.addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'enable') return;
  e.preventDefault();
  el.voiceDialog.close();
  session?.setVoiceCaptions(true);
});

// 통화 중 키패드: 진짜 전화처럼 소리가 나고 누른 번호가 보이지만, 상대는 대답하지 않는다.
for (const key of el.keypad.querySelectorAll('.key')) el.incallKeys.append(key.cloneNode(true));
const incallHandlers = {
  onDigit(k) {
    el.dtmfDigits.textContent = (el.dtmfDigits.textContent + k).slice(-18);
  },
};
bindKeypad(el.incallKeys, incallHandlers);

// ── 물리 키보드 ───────────────────────────────────────────
document.addEventListener('keydown', (e) => {
  if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || el.emergency.open || el.voiceDialog.open || shop.isDialogOpen()) return;
  const k = e.key;
  const inCall = !!session && session.state !== 'ended';

  if (/^[0-9*#]$/.test(k)) {
    e.preventDefault();
    if (e.repeat || keyboardPresses.has(k)) return;
    if (session && !inCall) return;
    const pad = inCall ? el.incallKeys : el.keypad;
    const btn = pad.querySelector(`.key[data-key="${CSS.escape(k)}"]`);
    tones.ensure();
    keyboardPresses.set(k, pressKey(btn, inCall ? incallHandlers : dialHandlers));
    return;
  }
  if (session) {
    if (k === 'Escape' && !el.incallPad.hidden) togglePad(false);
    return;
  }
  if (k === '+') {
    e.preventDefault();
    appendDigit('+');
  } else if (k === 'Backspace') {
    e.preventDefault();
    deleteDigit();
  } else if (k === 'Enter' && !(t instanceof HTMLButtonElement || t instanceof HTMLAnchorElement)) {
    e.preventDefault();
    placeCall();
  } else if (k === 'Escape' && dial) {
    clearDial();
  }
});
// Shift+3(#)처럼 떼는 순서가 섞여도 소리가 남지 않게, 아무 키나 떼면 모두 멈춘다.
document.addEventListener('keyup', () => {
  for (const release of keyboardPresses.values()) release();
  keyboardPresses.clear();
});

// 첫 터치에서 오디오를 깨워 두면 첫 키음부터 바로 난다(iOS).
document.addEventListener('pointerup', () => tones.ensure(), { once: true });

window.addEventListener('pagehide', () => {
  session?.hangup('local');
  shop.dispose();
});

renderDial();
