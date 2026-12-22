import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveGymFrontDeskContacts,
  resolveMemberPortalAccess,
  validateDateOfBirth,
} from './memberAccessService.ts';
import type { MembershipRecord } from '../../types/saas';

const TODAY = '2026-12-06';

function makeMembership(overrides: Partial<MembershipRecord> = {}): MembershipRecord {
  return {
    id: 'ms-1',
    gymId: 'gym-a',
    memberId: 'mem-1',
    planId: 'plan-1',
    planName: 'Monthly Pro',
    startDate: '2026-11-15',
    activationDate: '2026-11-15',
    endDate: '2026-12-30',
    originalEndDate: '2026-12-30',
    suspended: false,
    cancelledAt: null,
    freezes: [],
    renewalOfMembershipId: null,
    statusEvents: [],
    createdDate: '2026-11-15',
    ...overrides,
  };
}

test('validateDateOfBirth accepts empty, accepts valid past dates, and rejects invalid/future dates', () => {
  assert.deepEqual(validateDateOfBirth(undefined, TODAY), { valid: true, value: '' });
  assert.deepEqual(validateDateOfBirth('', TODAY), { valid: true, value: '' });
  assert.deepEqual(validateDateOfBirth('1996-05-14', TODAY), {
    valid: true,
    value: '1996-05-14',
  });
  assert.deepEqual(validateDateOfBirth(TODAY, TODAY), { valid: true, value: TODAY });

  const future = validateDateOfBirth('2026-12-07', TODAY);
  assert.equal(future.valid, false);
  assert.match(future.error ?? '', /future/i);

  const impossible = validateDateOfBirth('1998-02-30', TODAY);
  assert.equal(impossible.valid, false);

  const malformed = validateDateOfBirth('14/05/1996', TODAY);
  assert.equal(malformed.valid, false);
});

test('resolveMemberPortalAccess enforces all 7 membership lifecycle states accurately', () => {
  // Active
  const active = resolveMemberPortalAccess({
    member: { accountStatus: 'ACTIVE' },
    membership: makeMembership({ endDate: '2026-12-25' }),
    todayIso: TODAY,
  });
  assert.equal(active.accessStatus, 'ACTIVE');
  assert.equal(active.canCheckIn, true);

  // Expiring Soon (within 7 days)
  const expiring = resolveMemberPortalAccess({
    member: { accountStatus: 'ACTIVE' },
    membership: makeMembership({ endDate: '2026-12-09' }),
    todayIso: TODAY,
  });
  assert.equal(expiring.accessStatus, 'EXPIRING_SOON');
  assert.equal(expiring.canCheckIn, true);

  // Expired
  const expired = resolveMemberPortalAccess({
    member: { accountStatus: 'ACTIVE' },
    membership: makeMembership({ endDate: '2026-12-05' }),
    todayIso: TODAY,
  });
  assert.equal(expired.accessStatus, 'EXPIRED');
  assert.equal(expired.canCheckIn, false);
  assert.equal(
    expired.message,
    'Renew your membership. Please contact the front desk of your gym.'
  );

  // Suspended
  const suspended = resolveMemberPortalAccess({
    member: { accountStatus: 'ACTIVE' },
    membership: makeMembership({ suspended: true }),
    todayIso: TODAY,
  });
  assert.equal(suspended.accessStatus, 'SUSPENDED');
  assert.equal(suspended.canCheckIn, false);

  // Frozen
  const frozen = resolveMemberPortalAccess({
    member: { accountStatus: 'ACTIVE' },
    membership: makeMembership({
      freezes: [
        {
          id: 'fr-1',
          freezeStartDate: '2026-12-01',
          freezeEndDate: '2026-12-10',
          freezeDays: 10,
          reason: 'Travel',
          status: 'ACTIVE',
          approvedBy: 'owner-1',
          createdAt: '2026-12-01',
        },
      ],
    }),
    todayIso: TODAY,
  });
  assert.equal(frozen.accessStatus, 'FROZEN');
  assert.equal(frozen.canCheckIn, false);

  // Pending Activation
  const pending = resolveMemberPortalAccess({
    member: { accountStatus: 'ACTIVE' },
    membership: makeMembership({ startDate: '2026-12-10', endDate: '2027-01-10' }),
    todayIso: TODAY,
  });
  assert.equal(pending.accessStatus, 'PENDING');
  assert.equal(pending.canCheckIn, false);

  // Pending Payment (unpaid / disallowed partial membership blocks check-in)
  const pendingPayment = resolveMemberPortalAccess({
    member: { accountStatus: 'ACTIVE' },
    membership: makeMembership({ endDate: '2026-12-25' }),
    paymentActivationState: 'PENDING_PAYMENT',
    todayIso: TODAY,
  });
  assert.equal(pendingPayment.accessStatus, 'PENDING_PAYMENT');
  assert.equal(pendingPayment.canCheckIn, false);
  assert.equal(pendingPayment.title, 'Pending Payment');

  // Expired Trial blocks check-in immediately
  const expiredTrial = resolveMemberPortalAccess({
    member: { accountStatus: 'ACTIVE' },
    membership: makeMembership({ isTrial: true, endDate: '2026-12-05' }),
    todayIso: TODAY,
  });
  assert.equal(expiredTrial.accessStatus, 'EXPIRED');
  assert.equal(expiredTrial.canCheckIn, false);
  assert.equal(expiredTrial.title, 'Trial Expired');

  // Deleted (ARCHIVED)
  const deleted = resolveMemberPortalAccess({
    member: { accountStatus: 'ARCHIVED' },
    membership: makeMembership(),
    todayIso: TODAY,
  });
  assert.equal(deleted.accessStatus, 'DELETED');
  assert.equal(deleted.canCheckIn, false);
});

test('resolveGymFrontDeskContacts prefers linked active staff, falls back to owner, handles no contact, and isolates tenants', () => {
  const gymA = {
    id: 'gym-a',
    name: 'Ironworks Indiranagar',
    ownerUserId: 'usr-owner-a',
    settings: { phone: '+91 98450 10000' } as never,
  };

  const users = [
    { id: 'usr-owner-a', name: 'Vikram Owner', phone: '+919845011111', active: true },
    { id: 'usr-owner-b', name: 'Other Gym Owner', phone: '+919845099999', active: true },
  ];

  // 1. Prefers active non-owner staff of gym-a and never leaks gym-b staff
  const withStaff = resolveGymFrontDeskContacts({
    gym: gymA,
    staff: [
      {
        id: 'stf-other-gym',
        gymId: 'gym-b',
        name: 'Leaked Staff',
        phone: '+91 98450 88888',
        roleTitle: 'Receptionist',
        isOwner: false,
        status: 'ACTIVE',
      },
      {
        id: 'stf-inactive',
        gymId: 'gym-a',
        name: 'Former Staff',
        phone: '+91 98450 77777',
        roleTitle: 'Receptionist',
        isOwner: false,
        status: 'INACTIVE',
      },
      {
        id: 'stf-a-desk',
        gymId: 'gym-a',
        name: 'Ananya Front Desk',
        phone: '+91 98450 22222',
        roleTitle: 'Receptionist',
        isOwner: false,
        status: 'ACTIVE',
      },
    ],
    users,
  });
  assert.equal(withStaff.source, 'STAFF');
  assert.equal(withStaff.contacts.length, 1);
  assert.equal(withStaff.contacts[0].name, 'Ananya Front Desk');
  assert.equal(withStaff.contacts[0].telHref, 'tel:+919845022222');
  assert.equal(withStaff.contacts[0].whatsappHref, 'https://wa.me/919845022222');

  // 2. Falls back to Owner when no eligible staff exists for gym-a
  const ownerFallback = resolveGymFrontDeskContacts({
    gym: gymA,
    staff: [
      {
        id: 'stf-other-gym',
        gymId: 'gym-b',
        name: 'Leaked Staff',
        phone: '+91 98450 88888',
        roleTitle: 'Receptionist',
        isOwner: false,
        status: 'ACTIVE',
      },
    ],
    users,
  });
  assert.equal(ownerFallback.source, 'OWNER');
  assert.equal(ownerFallback.contacts.length, 1);
  assert.equal(ownerFallback.contacts[0].name, 'Vikram Owner');
  assert.equal(ownerFallback.contacts[0].telHref, 'tel:+919845011111');
  assert.equal(ownerFallback.contacts[0].whatsappHref, 'https://wa.me/919845011111');

  // 3. Graceful no-contact fallback when neither staff nor owner has a valid phone
  const noContact = resolveGymFrontDeskContacts({
    gym: {
      id: 'gym-c',
      name: 'No Phone Gym',
      ownerUserId: 'usr-owner-c',
      settings: { phone: '' } as never,
    },
    staff: [],
    users: [{ id: 'usr-owner-c', name: 'Silent Owner', phone: '', active: true }],
  });
  assert.equal(noContact.source, 'NONE');
  assert.equal(noContact.contacts.length, 0);
  assert.ok(noContact.fallbackMessage && noContact.fallbackMessage.length > 10);
});
