import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeKioskRotationProgress } from './kioskProgress';
import { normalizeIndianMobileNumber } from './phoneUtils';

describe('Kiosk QR Rotation Progress Synchronization', () => {
  it('computes full, midpoint, and rotation-trigger ratios for 60-second rotation', () => {
    const startMs = 1_700_000_000_000;
    const expiresAtMs = startMs + 60_000;

    const atStart = computeKioskRotationProgress({
      nowMs: startMs,
      expiresAtMs,
      ttlSeconds: 60,
    });
    assert.equal(atStart.progressRatio, 1);
    assert.equal(atStart.remainingMs, 60_000);
    assert.equal(atStart.shouldRotate, false);

    const atMidpoint = computeKioskRotationProgress({
      nowMs: startMs + 30_000,
      expiresAtMs,
      ttlSeconds: 60,
    });
    assert.equal(atMidpoint.progressRatio, 0.5);
    assert.equal(atMidpoint.remainingMs, 30_000);
    assert.equal(atMidpoint.shouldRotate, false);

    const nearExpiry = computeKioskRotationProgress({
      nowMs: startMs + 59_200,
      expiresAtMs,
      ttlSeconds: 60,
      refreshLeadMs: 1000,
    });
    assert.equal(nearExpiry.shouldRotate, true);
    assert.ok(nearExpiry.progressRatio > 0 && nearExpiry.progressRatio < 0.02);

    const pastExpiry = computeKioskRotationProgress({
      nowMs: expiresAtMs + 5_000,
      expiresAtMs,
      ttlSeconds: 60,
    });
    assert.equal(pastExpiry.progressRatio, 0);
    assert.equal(pastExpiry.remainingMs, 0);
    assert.equal(pastExpiry.shouldRotate, true);
  });

  it('supports 30-second rotation and resets cleanly when a new QR token is issued', () => {
    const startMs = 1_700_000_100_000;
    const expiresAtMs = startMs + 30_000;

    const atQuarter = computeKioskRotationProgress({
      nowMs: startMs + 7_500,
      expiresAtMs,
      ttlSeconds: 30,
    });
    assert.equal(atQuarter.progressRatio, 0.75);
    assert.equal(atQuarter.remainingMs, 22_500);
    assert.equal(atQuarter.shouldRotate, false);

    // Next token issued right at expiry resets ratio back to 1
    const nextTokenStart = computeKioskRotationProgress({
      nowMs: expiresAtMs,
      expiresAtMs: expiresAtMs + 30_000,
      ttlSeconds: 30,
    });
    assert.equal(nextTokenStart.progressRatio, 1);
    assert.equal(nextTokenStart.shouldRotate, false);

    // Clock skew before token issued clamps cleanly to 1
    const skewed = computeKioskRotationProgress({
      nowMs: startMs - 4_000,
      expiresAtMs,
      ttlSeconds: 30,
    });
    assert.equal(skewed.progressRatio, 1);
  });
});

describe('Strict Indian Mobile Number Validation for Staff Accounts', () => {
  it('accepts valid +91 mobile numbers across standard user formatting styles', () => {
    for (const raw of [
      '+91 98450 99881',
      '+919845099881',
      '9845099881',
      '09845099881',
      '919845099881',
      '+91-60001-23456',
      '71234 56789',
      '8800112233',
    ]) {
      const res = normalizeIndianMobileNumber(raw);
      assert.equal(res.valid, true, `Expected ${raw} to be valid`);
      assert.match(res.e164, /^\+91[6-9]\d{9}$/);
    }
  });

  it('rejects non-Indian country codes, invalid subscriber prefixes, short numbers, and letters', () => {
    for (const bad of [
      '',
      '+1 415 555 2671',
      '+44 7700 900077',
      '+91 58450 99881', // starts with 5
      '+91 12345 67890', // starts with 1
      '984509988', // 9 digits
      '+91 98450 998811', // 11 digits
      '+91 98450 abcde',
    ]) {
      const res = normalizeIndianMobileNumber(bad);
      assert.equal(res.valid, false, `Expected ${bad} to be rejected`);
      assert.ok(res.error);
    }
  });
});
