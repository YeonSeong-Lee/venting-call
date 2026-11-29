import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDial, sanitizeDial, digitsOnly } from '../public/js/format.js';

test('휴대폰 번호는 입력하는 동안 010-1234-5678 꼴로 묶인다', () => {
  const steps = ['0', '01', '010', '010-1', '010-12', '010-123', '010-1234', '010-1234-5', '010-1234-56', '010-1234-567', '010-1234-5678'];
  const typed = '01012345678';
  for (let i = 1; i <= typed.length; i++) {
    assert.equal(formatDial(typed.slice(0, i)), steps[i - 1], `입력: ${typed.slice(0, i)}`);
  }
});

test('서울 02 번호는 9자리, 10자리 모두 맞게 묶인다', () => {
  assert.equal(formatDial('021234567'), '02-123-4567');
  assert.equal(formatDial('0212345678'), '02-1234-5678');
  assert.equal(formatDial('0212'), '02-12');
});

test('지역번호, 인터넷 전화, 평생번호', () => {
  assert.equal(formatDial('0311234567'), '031-123-4567');
  assert.equal(formatDial('03112345678'), '031-1234-5678');
  assert.equal(formatDial('07012345678'), '070-1234-5678');
  assert.equal(formatDial('05051234567'), '0505-123-4567');
});

test('대표번호와 짧은 번호', () => {
  assert.equal(formatDial('15881234'), '1588-1234');
  assert.equal(formatDial('15881'), '1588-1');
  assert.equal(formatDial('1004'), '1004');
  assert.equal(formatDial('8282'), '8282');
  assert.equal(formatDial('114'), '114');
  assert.equal(formatDial('1234567'), '123-4567');
  assert.equal(formatDial('12345678'), '1234-5678');
});

test('국제번호, 특수문자, 너무 긴 번호', () => {
  assert.equal(formatDial('+821012345678'), '+82 10-1234-5678');
  assert.equal(formatDial('+1415'), '+1415');
  assert.equal(formatDial('*123#'), '*123#');
  assert.equal(formatDial('010123456789'), '010123456789');
  assert.equal(formatDial(''), '');
});

test('정리 함수', () => {
  assert.equal(sanitizeDial('010-12a3 4'), '0101234');
  assert.equal(sanitizeDial('1'.repeat(30)).length, 20);
  assert.equal(digitsOnly('+82 10-1234'), '82101234');
});
