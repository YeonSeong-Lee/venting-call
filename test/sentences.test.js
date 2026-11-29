import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SentenceChunker, cleanCaption, speechText } from '../public/js/sentences.js';

function feed(chunks) {
  const c = new SentenceChunker();
  const out = [];
  for (const ch of chunks) out.push(...c.push(ch));
  out.push(...c.flush());
  return out;
}

test('조각이 어디서 잘려도 같은 문장으로 나뉜다', () => {
  const text = '안녕하세요! 무엇을 도와드릴까요? 오늘 3.5도 정도래요. 좋네요';
  const whole = feed([text]);
  assert.deepEqual(whole, ['안녕하세요!', '무엇을 도와드릴까요?', '오늘 3.5도 정도래요.', '좋네요']);
  // 한 글자씩 넣어도 결과가 같다.
  assert.deepEqual(feed([...text]), whole);
});

test('마침표 없이 긴 문장은 쉼표에서 미리 끊는다', () => {
  const long = '그러니까 제가 오늘 드리고 싶은 말씀은요, ' + '정말 정말 '.repeat(20);
  const c = new SentenceChunker({ softLimit: 40 });
  const first = c.push(long);
  assert.equal(first.length, 1);
  assert.equal(first[0], '그러니까 제가 오늘 드리고 싶은 말씀은요,');
  // 너무 짧은 앞부분에서는 끊지 않는다.
  assert.deepEqual(new SentenceChunker({ softLimit: 40 }).push('네, ' + '정말 '.repeat(20)), []);
});

test('자막과 음성 정리', () => {
  assert.equal(cleanCaption('**네~** 좋아요 😀'), '네~ 좋아요');
  assert.equal(speechText('네~ 좋아요'), '네 좋아요');
});
