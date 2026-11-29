// 손끝 진동. 안드로이드는 Vibration API를 쓰고,
// 진동 API가 없는 iOS Safari(18+)에서는 switch 체크박스를 토글할 때 나는 시스템 햅틱을 빌려 쓴다.

const nav = globalThis.navigator;
const canVibrate = typeof nav?.vibrate === 'function';
const isAppleTouch =
  !!nav && (/iP(hone|ad|od)/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1));

const PATTERNS = { tap: 8, heavy: 24, double: [10, 50, 10] };

function appleTick() {
  const label = document.createElement('label');
  label.ariaHidden = 'true';
  label.style.display = 'none';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('switch', '');
  label.append(input);
  document.head.append(label);
  label.click();
  label.remove();
}

export function haptic(kind = 'tap') {
  try {
    if (canVibrate) nav.vibrate(PATTERNS[kind] ?? PATTERNS.tap);
    else if (isAppleTouch) appleTick();
  } catch {
    // 진동은 있으면 좋은 정도라 실패해도 무시한다.
  }
}
