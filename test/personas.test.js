import { test } from 'node:test';
import assert from 'node:assert/strict';
import { personaFor, isEmergencyNumber, PERSONAS } from '../public/js/personas.js';

test('어떤 번호든 "들어주는 사람"이 받는다', () => {
  for (const n of ['1004', '5959', '1234', '010-1234-5678', '']) assert.equal(personaFor(n).id, 'listener', n);
  assert.deepEqual(Object.keys(PERSONAS), ['listener']);
  const { name, greeting } = PERSONAS.listener;
  assert.doesNotMatch(`${name} ${greeting}`, /AI|상담/);
  assert.match(greeting, /^여보세요\?$/);
});

test('긴급 번호는 하이픈이 있어도 알아본다', () => {
  for (const n of ['112', '119', '911', '109', '1393', '1577-0199']) assert.ok(isEmergencyNumber(n), n);
  for (const n of ['1004', '01012345678', '1234']) assert.ok(!isEmergencyNumber(n), n);
});
