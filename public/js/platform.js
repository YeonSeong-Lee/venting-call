// 실행 환경마다 다른 부분을 한곳에 모은다. 이 파일은 일반 브라우저(웹) 버전이다.
// 토스 미니앱 번들을 만들 때는 vite.config.js가 이 모듈을 toss/platform.js로 바꿔 끼운다.
// 두 파일은 같은 이름의 export를 가져야 한다.
import { haptic as vibrate } from './haptics.js';
import { createPurchases } from './purchases.js';

export const makePurchases = (data) => createPurchases({ data });

/** 'web' | 'toss' */
export const PLATFORM = 'web';

/** 웹은 CSS env(safe-area-inset-*)를 사용한다. */
export function setupSafeArea() {}

/** 손끝 진동: 'tap' | 'heavy' | 'double' */
export const haptic = vibrate;

/**
 * 시스템 뒤로가기를 가로챈다. 돌려받은 함수를 부르면 가로채기를 푼다.
 * 웹에서는 브라우저 기본 동작을 그대로 둔다.
 */
export function onBack(_handler) {
  return () => {};
}

/** 통화 중에는 화면이 꺼지지 않게 한다. 웹은 별도 처리 없이 둔다. */
export function keepAwake(_on) {}

/**
 * 음성 인식 전에 마이크 권한을 확인한다. 웹은 브라우저가 직접 묻는다.
 * @returns {Promise<'allowed'|'denied'>}
 */
export async function ensureMic(_options) {
  return 'allowed';
}

/**
 * 실제 전화 앱으로 번호를 넘긴다. false를 돌려주면 tel: 링크의 기본 동작에 맡긴다.
 * @returns {boolean}
 */
export function dialReal(_number) {
  return false;
}
