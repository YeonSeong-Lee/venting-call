// 전화를 받는 사람(가짜 전화 상대)과 긴급 번호.
import { digitsOnly } from './format.js';

/**
 * 실제 긴급·위기 상담 번호. 이 번호로는 가상 통화를 하지 않고
 * "진짜 전화가 아니다"라고 안내한 뒤 휴대폰 전화 앱으로 넘긴다.
 */
const EMERGENCY = new Set(['112', '119', '911', '999', '110', '122', '109', '1393', '15770199', '15889191']);

export function isEmergencyNumber(number) {
  return EMERGENCY.has(digitsOnly(number));
}

// 전화를 받는 상대. 어떤 번호를 눌러도 같은 상대가 받는다.
// 받을 때 인사 한 마디만 하고, 그 뒤로는 대답하지 않고 듣기만 한다(call.js).
export const PERSONAS = {
  listener: {
    id: 'listener',
    name: '들어주는 사람',
    greeting: '여보세요?',
    voice: { rate: 1.0, pitch: 1.0 },
    hue: 210,
  },
};

/** 번호와 상관없이 '들어주는 사람'이 받는다. */
export function personaFor(_number) {
  return PERSONAS.listener;
}

