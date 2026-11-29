// 한국 전화번호를 "입력하는 동안" 진짜 폰처럼 하이픈으로 묶어 보여준다.
// 브라우저와 Node(테스트)에서 모두 쓰는 순수 모듈이다.

export const MAX_DIAL_LENGTH = 20;

/** 다이얼 가능한 문자(0-9 * # +)만 남긴다. */
export function sanitizeDial(input) {
  return String(input ?? '').replace(/[^0-9*#+]/g, '').slice(0, MAX_DIAL_LENGTH);
}

/** 숫자만 남긴다. 페르소나 조회 등 비교용. */
export function digitsOnly(input) {
  return String(input ?? '').replace(/\D/g, '');
}

// 앞자리 뒤의 나머지(rest)를 3-3, 3-4, 4-4 형태로 나눈다.
function groupRest(prefix, rest) {
  if (!rest) return prefix;
  if (rest.length <= 3) return `${prefix}-${rest}`;
  if (rest.length <= 7) return `${prefix}-${rest.slice(0, 3)}-${rest.slice(3)}`;
  if (rest.length === 8) return `${prefix}-${rest.slice(0, 4)}-${rest.slice(4)}`;
  return null; // 너무 길면 포맷하지 않는다.
}

function formatDomestic(d) {
  if (d.length <= 3) return d;

  // 서울 02
  if (d.startsWith('02')) return groupRest('02', d.slice(2)) ?? d;

  // 휴대폰 010: 항상 11자리(010-1234-5678)라 4-4로 묶는다.
  if (d.startsWith('010')) {
    const rest = d.slice(3);
    if (rest.length <= 4) return `010-${rest}`;
    if (rest.length <= 8) return `010-${rest.slice(0, 4)}-${rest.slice(4)}`;
    return d;
  }

  // 050X 평생번호: 앞자리 4개
  if (/^050\d/.test(d)) return groupRest(d.slice(0, 4), d.slice(4)) ?? d;

  // 그 밖의 0XX (지역번호 031, 051…, 070, 011 등)
  if (d.startsWith('0')) return groupRest(d.slice(0, 3), d.slice(3)) ?? d;

  // 15XX, 16XX, 18XX 대표번호: 1588-1234
  if (/^1[568]\d{2}/.test(d)) {
    if (d.length <= 4) return d;
    if (d.length <= 8) return `${d.slice(0, 4)}-${d.slice(4)}`;
    return d;
  }

  // 지역번호 없는 시내 번호, 짧은 특수번호(114, 1004, 8282…)는 그대로 둔다.
  if (d.length <= 4) return d;
  if (d.length <= 7) return `${d.slice(0, 3)}-${d.slice(3)}`;
  if (d.length === 8) return `${d.slice(0, 4)}-${d.slice(4)}`;
  return d;
}

/** 화면에 보여줄 번호 문자열. */
export function formatDial(input) {
  const raw = sanitizeDial(input);
  if (!raw) return '';
  // *, # 가 섞인 번호(ARS, 특수 코드)는 손대지 않는다.
  if (/[*#]/.test(raw)) return raw;
  if (raw.startsWith('+')) {
    const rest = raw.slice(1);
    if (rest.startsWith('82') && rest.length > 2) {
      const national = formatDomestic('0' + rest.slice(2));
      return `+82 ${national.slice(1)}`;
    }
    return raw;
  }
  return formatDomestic(raw);
}
