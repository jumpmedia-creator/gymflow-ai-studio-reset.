import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_MEMBER_TRIAL_DAYS,
  MIN_MEMBER_ID_DIGITS,
  deriveMemberIdPrefix,
  extractMemberCodeSequence,
  formatMemberCode,
  validateMemberTrialDays,
} from './memberIdGenerator.ts';

test('deriveMemberIdPrefix normalizes gym names by removing spaces and non-alphanumeric chars', () => {
  assert.equal(deriveMemberIdPrefix('GymRox'), 'GYMROX');
  assert.equal(deriveMemberIdPrefix('Freak Gym'), 'FREAKGYM');
  assert.equal(deriveMemberIdPrefix('  Iron & Steel — Fitness!  '), 'IRONSTEELFITNESS');
  assert.equal(deriveMemberIdPrefix('24/7 Fit Club'), '247FITCLUB');
  assert.equal(deriveMemberIdPrefix('   ---   '), 'MEMBER');
  assert.equal(deriveMemberIdPrefix(''), 'MEMBER');
});

test('formatMemberCode formats sequential IDs with minimum 3 digits and rolls over cleanly past 999', () => {
  assert.equal(MIN_MEMBER_ID_DIGITS, 3);
  assert.equal(formatMemberCode('GymRox', 1), 'GYMROX-001');
  assert.equal(formatMemberCode('GymRox', 2), 'GYMROX-002');
  assert.equal(formatMemberCode('GymRox', 42), 'GYMROX-042');
  assert.equal(formatMemberCode('GymRox', 999), 'GYMROX-999');
  assert.equal(formatMemberCode('GymRox', 1000), 'GYMROX-1000');
  assert.equal(formatMemberCode('GymRox', 1001), 'GYMROX-1001');
  assert.equal(formatMemberCode('Freak Gym', 1), 'FREAKGYM-001');
  assert.equal(formatMemberCode('Freak Gym', 15), 'FREAKGYM-015');
});

test('formatMemberCode rejects non-positive or non-integer sequence numbers', () => {
  assert.throws(() => formatMemberCode('GymRox', 0));
  assert.throws(() => formatMemberCode('GymRox', -3));
  assert.throws(() => formatMemberCode('GymRox', 1.5));
});

test('extractMemberCodeSequence extracts trailing sequence only for matching prefix', () => {
  assert.equal(extractMemberCodeSequence('GYMROX-001', 'GYMROX'), 1);
  assert.equal(extractMemberCodeSequence('GYMROX-024', 'GYMROX'), 24);
  assert.equal(extractMemberCodeSequence('GYMROX-1050', 'GYMROX'), 1050);
  assert.equal(extractMemberCodeSequence('gymrox-007', 'GYMROX'), 7);
  // Different prefix or legacy format must return null so legacy IDs never break new sequence
  assert.equal(extractMemberCodeSequence('GYM-2026-000001', 'GYMROX'), null);
  assert.equal(extractMemberCodeSequence('FREAKGYM-001', 'GYMROX'), null);
  assert.equal(extractMemberCodeSequence('', 'GYMROX'), null);
});

test('validateMemberTrialDays enforces positive whole-number trial days within 1..90', () => {
  assert.equal(MAX_MEMBER_TRIAL_DAYS, 90);

  for (const valid of [1, 3, 7, 14, 30, 90]) {
    const res = validateMemberTrialDays(valid);
    assert.equal(res.valid, true);
    if (res.valid) assert.equal(res.days, valid);
  }

  for (const invalid of [0, -1, -7, 1.5, 91, 365, Number.NaN, 'abc', null, undefined]) {
    const res = validateMemberTrialDays(invalid);
    assert.equal(res.valid, false);
  }
});
