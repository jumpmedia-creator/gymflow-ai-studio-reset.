import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatPhoneDisplay,
  maskE164Phone,
  normalizePhoneToE164,
} from './phoneUtils';

describe('phoneUtils — E.164 normalization, validation & masking', () => {
  it('normalizes 10-digit, leading-zero, 91-prefixed, and formatted Indian numbers to E.164', () => {
    assert.deepEqual(normalizePhoneToE164('9845011220'), {
      valid: true,
      e164: '+919845011220',
    });
    assert.deepEqual(normalizePhoneToE164('09845011220'), {
      valid: true,
      e164: '+919845011220',
    });
    assert.deepEqual(normalizePhoneToE164('919845011220'), {
      valid: true,
      e164: '+919845011220',
    });
    assert.deepEqual(normalizePhoneToE164('+91 98450-11220'), {
      valid: true,
      e164: '+919845011220',
    });
    assert.deepEqual(normalizePhoneToE164('0091 (98450) 11220'), {
      valid: true,
      e164: '+919845011220',
    });
  });

  it('accepts valid international E.164 phone numbers', () => {
    assert.deepEqual(normalizePhoneToE164('+1 (415) 555-2671'), {
      valid: true,
      e164: '+14155552671',
    });
    assert.deepEqual(normalizePhoneToE164('+44 7700 900123'), {
      valid: true,
      e164: '+447700900123',
    });
  });

  it('rejects empty, malformed, too-short, too-long, and invalid +91 phone inputs', () => {
    assert.equal(normalizePhoneToE164('').valid, false);
    assert.equal(normalizePhoneToE164('12345').valid, false);
    assert.equal(normalizePhoneToE164('+91 98450 112').valid, false);
    assert.equal(normalizePhoneToE164('+91 98450 112200').valid, false);
    assert.equal(normalizePhoneToE164('+0123456789').valid, false);
    assert.equal(normalizePhoneToE164('+91 98450 ABCDE').valid, false);
    assert.equal(normalizePhoneToE164('+91+9845011220').valid, false);
  });

  it('formats and masks E.164 phone numbers safely', () => {
    assert.equal(formatPhoneDisplay('+919845011220'), '+91 98450 11220');
    assert.equal(formatPhoneDisplay('+14155552671'), '+14155552671');
    assert.equal(maskE164Phone('+919845011220'), '+91 ••••• ••220');
    assert.equal(maskE164Phone('+14155552671'), '+141 •••• 671');
  });
});
