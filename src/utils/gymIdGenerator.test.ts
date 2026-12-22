import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { INDIAN_STATES_AND_UTS } from '../data/indianLocations.ts';
import {
  allocateNextGymDisplayCode,
  formatGymDisplayCode,
  inspectGymIdSequences,
  parseGymDisplayCode,
  resolveDisplayGymId,
  resolveIndianStateCode,
} from './gymIdGenerator.ts';

describe('gymIdGenerator — Standardised Gym IDs (GF-STATE-001)', () => {
  it('maps Indian states and union territories accurately with deterministic IN fallback', () => {
    assert.equal(resolveIndianStateCode('Maharashtra'), 'MH');
    assert.equal(resolveIndianStateCode('Karnataka'), 'KA');
    assert.equal(resolveIndianStateCode('Madhya Pradesh'), 'MP');
    assert.equal(resolveIndianStateCode('Tamil Nadu'), 'TN');
    assert.equal(resolveIndianStateCode('Delhi'), 'DL');
    assert.equal(resolveIndianStateCode('NCT of Delhi'), 'DL');
    assert.equal(resolveIndianStateCode('Telangana'), 'TS');
    assert.equal(resolveIndianStateCode('Uttar Pradesh'), 'UP');
    assert.equal(resolveIndianStateCode('West Bengal'), 'WB');
    assert.equal(resolveIndianStateCode('Jammu & Kashmir'), 'JK');
    assert.equal(resolveIndianStateCode('MH'), 'MH');
    assert.equal(resolveIndianStateCode(''), 'IN');
    assert.equal(resolveIndianStateCode('Unknown Region'), 'UN');

    // Every one of the 28 States and 8 Union Territories maps to its unique 2-letter code
    assert.equal(INDIAN_STATES_AND_UTS.length, 36);
    const states = INDIAN_STATES_AND_UTS.filter((s) => s.type === 'STATE');
    const uts = INDIAN_STATES_AND_UTS.filter((s) => s.type === 'UT');
    assert.equal(states.length, 28);
    assert.equal(uts.length, 8);
    const uniqueCodes = new Set(INDIAN_STATES_AND_UTS.map((s) => s.code));
    assert.equal(uniqueCodes.size, 36);
    for (const entry of INDIAN_STATES_AND_UTS) {
      assert.equal(resolveIndianStateCode(entry.name), entry.code);
    }
  });

  it('formats and parses GF-STATE-NNN codes with 3-digit zero padding and 4-digit rollover', () => {
    assert.equal(formatGymDisplayCode('MH', 1), 'GF-MH-001');
    assert.equal(formatGymDisplayCode('ka', 42), 'GF-KA-042');
    assert.equal(formatGymDisplayCode('DL', 1000), 'GF-DL-1000');

    assert.deepEqual(parseGymDisplayCode('GF-MH-007'), {
      prefix: 'GF',
      stateCode: 'MH',
      sequence: 7,
    });
    assert.equal(parseGymDisplayCode('gym-meridian'), null);
  });

  it('allocates sequential per-state IDs without collisions, never reuses deleted issued IDs, and supports rollback', () => {
    const counters: Record<string, number> = {};
    const existing: string[] = [];
    const issued = new Set<string>();

    const firstMh = allocateNextGymDisplayCode({
      state: 'Maharashtra',
      stateCounters: counters,
      existingCodes: existing,
      issuedCodes: issued,
    });
    assert.equal(firstMh.gymCode, 'GF-MH-001');
    assert.equal(firstMh.previousCounter, 0);
    existing.push(firstMh.gymCode);
    issued.add(firstMh.gymCode);

    const secondMh = allocateNextGymDisplayCode({
      state: 'Maharashtra',
      stateCounters: counters,
      existingCodes: existing,
      issuedCodes: issued,
    });
    assert.equal(secondMh.gymCode, 'GF-MH-002');
    existing.push(secondMh.gymCode);
    issued.add(secondMh.gymCode);

    // Simulate failed Karnataka onboarding rolled back before commit -> next KA still gets GF-KA-001
    const rolledBackKa = allocateNextGymDisplayCode({
      state: 'Karnataka',
      stateCounters: counters,
      existingCodes: existing,
      issuedCodes: issued,
    });
    assert.equal(rolledBackKa.gymCode, 'GF-KA-001');
    assert.equal(rolledBackKa.previousCounter, 0);
    delete counters[rolledBackKa.stateCode];

    const firstKa = allocateNextGymDisplayCode({
      state: 'Karnataka',
      stateCounters: counters,
      existingCodes: existing,
      issuedCodes: issued,
    });
    assert.equal(firstKa.gymCode, 'GF-KA-001');
    existing.push(firstKa.gymCode);
    issued.add(firstKa.gymCode);

    // Delete GF-KA-001 from active list (but keep in issuedCodes) -> next KA MUST be GF-KA-002, never reusing 001
    existing.splice(existing.indexOf('GF-KA-001'), 1);
    delete counters['KA'];
    const secondKaAfterDelete = allocateNextGymDisplayCode({
      state: 'Karnataka',
      stateCounters: counters,
      existingCodes: existing,
      issuedCodes: issued,
    });
    assert.equal(secondKaAfterDelete.gymCode, 'GF-KA-002');
    existing.push(secondKaAfterDelete.gymCode);
    issued.add(secondKaAfterDelete.gymCode);

    // Pre-existing higher sequence code prevents collision and advances cleanly
    existing.push('GF-MH-010');
    issued.add('GF-MH-010');
    const afterGapMh = allocateNextGymDisplayCode({
      state: 'Maharashtra',
      stateCounters: counters,
      existingCodes: existing,
      issuedCodes: issued,
    });
    assert.equal(afterGapMh.gymCode, 'GF-MH-011');
    issued.add(afterGapMh.gymCode);

    const report = inspectGymIdSequences({
      activeCodes: existing,
      issuedCodes: issued,
      stateCounters: counters,
    });
    const kaReport = report.KA;
    assert.ok(kaReport);
    assert.deepEqual(kaReport.activeCodes, ['GF-KA-002']);
    assert.deepEqual(kaReport.issuedCodes, ['GF-KA-001', 'GF-KA-002']);
    assert.equal(kaReport.nextAvailableCode, 'GF-KA-003');
  });

  it('resolves display Gym ID cleanly with legacy fallback', () => {
    assert.equal(resolveDisplayGymId({ id: 'gym-123', gymCode: 'GF-KA-002' }), 'GF-KA-002');
    assert.equal(resolveDisplayGymId({ id: 'gym-legacy', gymCode: '' }), 'gym-legacy');
  });
});
