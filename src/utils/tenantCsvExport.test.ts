import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildTenantsCsv,
  escapeCsvCell,
  TENANT_CSV_HEADERS,
  type ExportableTenantRow,
} from './tenantCsvExport';

describe('tenantCsvExport (Part 2 — Tenant CSV Export)', () => {
  it('neutralizes CSV formula injection while preserving formatted +91 mobile numbers', () => {
    assert.equal(escapeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
    assert.equal(escapeCsvCell('@SUM(A1:A2)'), `'@SUM(A1:A2)`);
    assert.equal(escapeCsvCell('-2+3'), `'-2+3`);
    assert.equal(escapeCsvCell('+1+1'), `'+1+1`);
    // Valid international phone numbers remain readable without formula prefix
    assert.equal(escapeCsvCell('+91 98450 11220'), '+91 98450 11220');
  });

  it('exports all required Part 2 columns, omits Last Payment Date for unpaid trials, and never leaks secrets', () => {
    const rows: ExportableTenantRow[] = [
      {
        id: 'gym-iron-01',
        name: 'Iron Peak Fitness',
        ownerName: 'Rohan Mehta',
        ownerPhone: '+91 98450 11220',
        ownerEmail: 'rohan@ironpeak.in',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        address: '100ft Rd, Indiranagar',
        planName: 'Growth',
        billingInterval: 'MONTHLY',
        subscriptionStatus: 'TRIAL',
        gymStatus: 'TRIAL',
        trialEndDateIso: '2026-12-12',
        nextBillingDateIso: null,
        lastPaymentDateIso: null,
      },
      {
        id: 'gym-iron-02',
        name: 'Iron Peak Fitness',
        ownerName: 'Rohan Mehta',
        ownerPhone: '+91 98450 11220',
        ownerEmail: 'rohan@ironpeak.in',
        city: 'Mumbai',
        state: 'Maharashtra',
        country: 'India',
        address: 'Linking Road, Bandra West',
        planName: 'Pro',
        billingInterval: 'YEARLY',
        subscriptionStatus: 'ACTIVE',
        gymStatus: 'ACTIVE',
        trialEndDateIso: null,
        nextBillingDateIso: '2027-12-05',
        lastPaymentDateIso: '2026-12-05',
      },
    ];

    const csv = buildTenantsCsv(rows).trimEnd();
    const lines = csv.split('\r\n');
    assert.equal(lines.length, 3);
    assert.equal(lines[0], TENANT_CSV_HEADERS.join(','));

    // Verify all 15 required columns exist
    assert.ok(lines[0].includes('Gym Name'));
    assert.ok(lines[0].includes('Gym ID'));
    assert.ok(lines[0].includes('Owner Name'));
    assert.ok(lines[0].includes('Owner Mobile'));
    assert.ok(lines[0].includes('City'));
    assert.ok(lines[0].includes('State'));
    assert.ok(lines[0].includes('Country'));
    assert.ok(lines[0].includes('Plan'));
    assert.ok(lines[0].includes('Billing Tenure'));
    assert.ok(lines[0].includes('Subscription Status'));
    assert.ok(lines[0].includes('Trial End Date'));
    assert.ok(lines[0].includes('Next Billing Date'));
    assert.ok(lines[0].includes('Last Payment Date'));

    // Trial row ends with empty Next Billing Date and empty Last Payment Date
    assert.ok(lines[1].endsWith(',TRIAL,2026-12-12,,'));
    // Active paid row includes actual Next Billing Date and Last Payment Date
    assert.ok(lines[2].endsWith(',ACTIVE,,2027-12-05,2026-12-05'));

    // Confirm no sensitive fields appear in header or output
    assert.equal(csv.toLowerCase().includes('password'), false);
    assert.equal(csv.toLowerCase().includes('token'), false);
    assert.equal(csv.toLowerCase().includes('secret'), false);
  });
});
