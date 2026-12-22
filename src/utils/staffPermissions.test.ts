import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CUSTOM_STAFF_PERMISSIONS,
  CUSTOM_STAFF_PERMISSION_KEYS,
  extractCustomStaffPermissions,
  getStaffDefaultRoute,
  isCustomStaffPermission,
  isOnlyCheckInStaff,
  summarizeStaffPermissions,
  validateCustomStaffPermissions,
} from './staffPermissions';

test('defines exactly the 7 required custom staff permissions with expected labels', () => {
  assert.equal(CUSTOM_STAFF_PERMISSIONS.length, 7);
  assert.deepEqual(
    CUSTOM_STAFF_PERMISSIONS.map((p) => p.label),
    [
      'View dashboard',
      'View members',
      'Record check-ins',
      'Add members',
      'Edit members',
      'Delete members',
      'Record payments',
    ]
  );
  assert.deepEqual(CUSTOM_STAFF_PERMISSION_KEYS, [
    'dashboard.view',
    'members.view',
    'attendance.manualCheckIn',
    'members.create',
    'members.edit',
    'members.archive',
    'payments.create',
  ]);
});

test('validateCustomStaffPermissions accepts any subset of the 7 keys and orders canonically', () => {
  const res = validateCustomStaffPermissions([
    'payments.create',
    'members.view',
    'payments.create',
  ]);
  assert.equal(res.ok, true);
  assert.deepEqual(res.permissions, ['members.view', 'payments.create']);

  // Empty array allowed when requireAtLeastOne is not set (never auto-grants all)
  const emptyRes = validateCustomStaffPermissions([]);
  assert.equal(emptyRes.ok, true);
  assert.deepEqual(emptyRes.permissions, []);

  // Empty array rejected when requireAtLeastOne is true
  const reqRes = validateCustomStaffPermissions([], { requireAtLeastOne: true });
  assert.equal(reqRes.ok, false);
});

test('validateCustomStaffPermissions strictly rejects disallowed, elevated, or unknown permissions', () => {
  const disallowed = [
    'staff.permissions',
    'staff.view',
    'staff.create',
    'settings.edit',
    'payments.refund',
    'payments.export',
    'reports.view',
    'reports.export',
    'attendance.override',
    'membership.create',
    'Receptionist',
    'Manager',
    'Trainer',
  ];

  for (const key of disallowed) {
    assert.equal(isCustomStaffPermission(key), false);
    const res = validateCustomStaffPermissions(['members.view', key]);
    assert.equal(res.ok, false, `Expected ${key} to be rejected`);
    assert.deepEqual(res.invalidPermissions, [key]);
  }
});

test('extractCustomStaffPermissions never escalates legacy permission arrays', () => {
  const extracted = extractCustomStaffPermissions([
    'attendance.view',
    'attendance.manualCheckIn',
  ]);
  assert.deepEqual(extracted, ['attendance.manualCheckIn']);
});

test('summarizeStaffPermissions never includes role titles and formats counts accurately', () => {
  const none = summarizeStaffPermissions([]);
  assert.equal(none.summaryText, 'No permissions assigned');
  assert.equal(none.count, 0);

  const two = summarizeStaffPermissions(['members.view', 'attendance.manualCheckIn']);
  assert.equal(two.summaryText, 'View members · Record check-ins');
  assert.equal(two.count, 2);

  const four = summarizeStaffPermissions([
    'dashboard.view',
    'members.view',
    'members.create',
    'payments.create',
  ]);
  assert.equal(four.summaryText, 'View dashboard · View members +2 more');
  assert.equal(four.count, 4);

  const allSeven = summarizeStaffPermissions([...CUSTOM_STAFF_PERMISSION_KEYS]);
  assert.equal(allSeven.summaryText, 'All 7 permissions');
  assert.equal(allSeven.count, 7);
  assert.doesNotMatch(allSeven.summaryText, /Receptionist|Manager|Trainer/i);
});

test('isOnlyCheckInStaff and getStaffDefaultRoute handle every combination cleanly', () => {
  assert.equal(
    isOnlyCheckInStaff({
      role: 'GYM_STAFF',
      permissions: ['attendance.manualCheckIn'],
    }),
    true
  );
  assert.equal(
    isOnlyCheckInStaff({
      role: 'GYM_STAFF',
      permissions: ['attendance.view', 'attendance.manualCheckIn'],
    }),
    true
  );
  assert.equal(
    isOnlyCheckInStaff({
      role: 'GYM_STAFF',
      permissions: ['members.view', 'attendance.manualCheckIn'],
    }),
    false
  );
  assert.equal(
    isOnlyCheckInStaff({
      role: 'GYM_OWNER',
      permissions: ['attendance.manualCheckIn'],
    }),
    false
  );

  assert.equal(getStaffDefaultRoute(['dashboard.view']), '/gym/dashboard');
  assert.equal(getStaffDefaultRoute(['attendance.manualCheckIn']), '/gym/checkin');
  assert.equal(getStaffDefaultRoute(['members.view']), '/gym/members');
  assert.equal(getStaffDefaultRoute(['members.create']), '/gym/members');
  assert.equal(getStaffDefaultRoute(['payments.create']), '/gym/payments');
  assert.equal(getStaffDefaultRoute([]), '/gym/no-access');
});
