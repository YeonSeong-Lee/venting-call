import test from 'node:test';
import assert from 'node:assert/strict';
import { createPersonalData, MemoryDraft } from '../public/js/personal-data.js';

function storage() {
  const rows = new Map();
  return { getItem: (key) => rows.get(key) ?? null, setItem: (key, value) => rows.set(key, value), removeItem: (key) => rows.delete(key), rows };
}

test('저장을 선택한 통화에서만 보낸 글과 확정 자막을 모은다', () => {
  const draft = new MemoryDraft();
  draft.start(false);
  draft.append({ who: 'me', text: '남기지 않을 말' });
  assert.equal(draft.finish(), null);
  draft.start(true);
  draft.append({ who: 'ai', text: '인사' });
  draft.append({ who: 'me', text: '아직 인식 중', interim: true });
  draft.append({ who: 'me', text: '첫 번째 말' });
  draft.append({ who: 'me', text: '두 번째 말', interim: false });
  const entry = draft.finish();
  assert.equal(entry.text, '첫 번째 말\n\n두 번째 말');
  assert.deepEqual(Object.keys(entry).sort(), ['createdAt', 'id', 'text']);
  assert.equal(draft.finish(), null, '종료하면 메모리의 통화 내용도 지운다');
  draft.start(false);
  draft.append({ who: 'me', text: '다음 통화' });
  assert.equal(draft.finish(), null, '앞 통화의 저장 선택이 이어지지 않는다');
});

test('통화 저장 재시도는 중복되지 않고, 선택한 통화만 삭제한다', () => {
  const store = storage();
  const data = createPersonalData(() => store);
  const first = { id: 'first', createdAt: new Date().toISOString(), text: '첫 통화' };
  const second = { ...first, id: 'second', text: '두 번째 통화' };
  data.saveMemory(first);
  data.saveMemory(first);
  data.saveMemory(second);
  assert.deepEqual(data.memories(), [second, first]);
  data.deleteMemory('first');
  assert.deepEqual(createPersonalData(() => store).memories(), [second]);
});

test('저장 실패나 손상된 기록을 조용히 덮어쓰지 않는다', () => {
  const store = storage();
  const data = createPersonalData(() => store);
  store.setItem('venting:memories:v1', '{broken');
  assert.throws(() => data.saveMemory({ id: 'new', text: '내용' }));
  assert.equal(store.getItem('venting:memories:v1'), '{broken');
  const denied = createPersonalData(() => ({ setItem() { throw new Error('QuotaExceeded'); } }));
  assert.throws(() => denied.checkWritable(), /QuotaExceeded/);
});

test('키패드 설정과 상품 지급 기록을 저장하며 잘못된 값을 거부한다', () => {
  const store = storage();
  const data = createPersonalData(() => store);
  data.checkWritable();
  assert.equal(store.rows.size, 0);
  data.setTheme('mint');
  assert.equal(data.theme(), 'mint');
  assert.throws(() => data.setTheme('invalid'));
  assert.throws(() => data.grant('memory', ''));
  data.grant('memory', 'order-1');
  assert.deepEqual(JSON.parse(store.getItem('venting:purchase-grants:v1')), { memory: 'order-1' });
});
