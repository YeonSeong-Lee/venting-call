// 토스 미니앱(앱인토스 WebView) 버전. public/js/platform.js와 같은 이름을 export한다.
// vite.config.js가 토스 번들을 만들 때만 이 파일을 쓴다.
//
// 앱인토스 브릿지 호출은 응답 시한이 없다(timeout 0). 토스 앱 밖(일반 브라우저·로컬 테스트)에서는
// 응답이 영영 오지 않을 수 있으므로, 토스 앱 안인지 먼저 확인하고 기다릴 때는 항상 시한을 둔다.
import { Device, Screen, SafeAreaInsets, IAP, graniteEvent, getPermission, requestPermission, openPermissionDialog } from '@apps-in-toss/web-framework';
import { haptic as vibrate } from '../public/js/haptics.js';
import { createPurchases } from '../public/js/purchases.js';
import config from '../toss.config.json';

export const PLATFORM = 'toss';

/** 토스 앱이 페이지를 열기 전에 넣어 주는 값이 있으면 토스 앱 안이다. */
const inToss = typeof window !== 'undefined' && window.__appsInTossConstants != null;

export const makePurchases = (data) => createPurchases({ iap: inToss ? IAP : null, skus: config.products, data });

const quiet = (fn) => {
  try {
    const p = fn();
    p?.catch?.(() => {});
  } catch {
    // 브릿지가 없거나 지원하지 않는 버전이면 조용히 넘어간다.
  }
};

/** WebView의 CSS env 값 대신 호스트가 알려 준 여백을 사용한다. 내비게이션 바 높이는 더하지 않는다. */
export function setupSafeArea() {
  if (!inToss) return;
  const apply = (insets) => {
    for (const edge of ['top', 'right', 'bottom', 'left']) {
      const value = insets?.[edge];
      if (Number.isFinite(value) && value >= 0) {
        document.documentElement.style.setProperty(`--safe-${edge}`, `${value}px`);
      }
    }
  };
  let unsubscribe;
  const start = () => {
    quiet(() => apply(SafeAreaInsets.get()));
    quiet(() => { unsubscribe = SafeAreaInsets.subscribe({ onEvent: apply }); });
  };
  // bfcache로 돌아올 때도 최신 여백을 다시 읽고 구독한다.
  addEventListener('pagehide', () => { quiet(() => unsubscribe?.()); unsubscribe = null; });
  addEventListener('pageshow', (event) => { if (event.persisted) start(); });
  start();
}

/** 정해진 시간 안에 끝나지 않으면 fallback을 돌려준다. */
function within(promise, ms, fallback) {
  let timer = 0;
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

// 진짜 폰 키패드처럼 가벼운 톡, 통화 버튼은 묵직하게, 연결되면 성공 느낌.
const HAPTIC_TYPES = { tap: 'tap', heavy: 'basicMedium', double: 'success' };
let lastHapticAt = 0;
export function haptic(kind = 'tap') {
  if (!inToss) return vibrate(kind);
  // 키를 아주 빠르게 연타해도 브릿지를 과하게 부르지 않도록 최소 간격을 둔다.
  const now = performance.now();
  if (now - lastHapticAt < 35) return;
  lastHapticAt = now;
  quiet(() => Device.triggerHaptic({ type: HAPTIC_TYPES[kind] ?? 'tap' }));
}

/**
 * 뒤로가기(안드로이드 시스템 버튼, 내비게이션 바 뒤로가기)를 가로챈다.
 * 가로채는 동안에는 미니앱이 닫히지 않으므로, 필요한 동안만 잡고 꼭 풀어야 한다.
 */
export function onBack(handler) {
  if (!inToss) return () => {};
  let unsubscribe = null;
  try {
    unsubscribe = graniteEvent.addEventListener('backEvent', {
      onEvent: () => handler(),
      onError: () => {},
    });
  } catch {
    return () => {};
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    try {
      unsubscribe?.();
    } catch {
      // 무시
    }
  };
}

let awake = false;
export function keepAwake(on) {
  if (!inToss || awake === on) return;
  awake = on;
  quiet(() => Screen.setAwakeMode({ enabled: on }));
}

const MIC = { name: 'microphone', access: 'access' };

/**
 * 음성 인식 전에 토스 앱의 마이크 권한을 확인하고, 처음이면 묻는다.
 * retry가 true이고 이미 거절한 상태라면 권한 설정 창을 띄운다.
 */
export async function ensureMic({ retry = false } = {}) {
  if (!inToss) return 'allowed';
  const status = await within(getPermission(MIC), 4000, 'unknown');
  if (status === 'allowed') return 'allowed';
  if (status === 'notDetermined') {
    // 사용자가 시스템 권한 창에 답할 시간을 넉넉히 준다.
    return (await within(requestPermission(MIC), 60_000, 'denied')) === 'allowed' ? 'allowed' : 'denied';
  }
  if (status === 'denied' && retry) {
    return (await within(openPermissionDialog(MIC), 60_000, 'denied')) === 'allowed' ? 'allowed' : 'denied';
  }
  // 상태를 알 수 없으면(구버전 등) 음성 인식이 직접 권한을 묻게 둔다.
  return status === 'unknown' ? 'allowed' : 'denied';
}

/** 긴급 번호 안내에서 휴대폰 전화 앱으로 넘긴다. */
export function dialReal(number) {
  if (!inToss) return false;
  Promise.resolve()
    .then(() => Device.openURL(`tel:${number}`))
    .catch(() => {});
  return true;
}
