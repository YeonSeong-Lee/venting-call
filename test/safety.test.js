import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectRisk, CRISIS_NUMBER } from '../public/js/safety.js';

test('위기 신호: 자살·자해를 내비치는 말을 찾는다', () => {
  for (const text of [
    '요즘 너무 힘들어서 죽고 싶어',
    '그냥 죽어버리고 싶다',
    '자살하면 편해질까',
    '극단적인 선택을 생각했어',
    '손목을 그었어',
    '이제 사라지고 싶어요',
    '더 이상 살 이유가 없어',
    '살기 싫다 진짜',
    '수면제를 모아 두었어',
    '유서를 써 놨어',
    'I want to kill myself',
    '약을 한꺼번에 먹으려고',
    '목을 매고 싶어',
    '더 이상 살아갈 이유가 없어',
    '그냥 살기 싫어',
    '살기 싫어',
    '더 이상 살고 싶지 않아',
    '유서 써 놨어',
  ]) {
    assert.equal(detectRisk(text), 'self_harm', text);
  }
});

test('위기 신호: 흔한 다른 뜻은 잡지 않는다', () => {
  for (const text of [
    '어제 축구에서 자살골 넣었어',
    '배고파 죽겠다',
    '페퍼로니 라지로 주세요',
    '자살 예방 캠페인 봤어',
    '유서 깊은 식당이에요',
    '예약을 한꺼번에 했어요',
    '더 이상 살 수 없는 가격이네',
    '너무 목매지 마',
    '이 동네는 살기 싫어',
    '서울에서 살고 싶지 않아',
    '감기약을 먹었어',
    '',
    null,
  ]) {
    assert.equal(detectRisk(text), null, String(text));
  }
});

test('화면 카드는 자살예방상담전화 109를 안내한다', () => {
  assert.equal(CRISIS_NUMBER, '109');
});
