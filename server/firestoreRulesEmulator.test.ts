import fs from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';

/**
 * Real Cloud Firestore Security Rules Emulator Test Suite (`@firebase/rules-unit-testing`).
 *
 * Run via:
 *   npm run test:rules-emulator
 * or with a running Firestore Emulator:
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx tsx --test server/firestoreRulesEmulator.test.ts
 *
 * Never targets production (`gymflow-saas-prod` live database). Connects strictly to the local
 * Firestore Emulator host/port using the repository's `firestore.rules`.
 */

const PROJECT_ID = 'gymflow-saas-prod';
const EMULATOR_HOST_ENV = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').trim();
const [EMULATOR_HOST, EMULATOR_PORT_RAW] = EMULATOR_HOST_ENV.split(':');
const EMULATOR_PORT = Number(EMULATOR_PORT_RAW) || 8080;

describe('Firestore Security Rules — Real Emulator Enforcement Matrix', () => {
  let testEnv: RulesTestEnvironment;

  before(async () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        host: EMULATOR_HOST || '127.0.0.1',
        port: EMULATOR_PORT,
        rules,
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();

    // Seed test fixtures via admin bypass (simulating backend Firebase Admin SDK writes)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();

      // Users
      await setDoc(doc(db, 'users/usr-platform-admin'), {
        role: 'SUPER_ADMIN',
        active: true,
        email: 'wazid999@gmail.com',
      });
      await setDoc(doc(db, 'users/uid-owner-a'), {
        role: 'GYM_OWNER',
        active: true,
        gymId: 'gym-a',
      });
      await setDoc(doc(db, 'users/uid-owner-b'), {
        role: 'GYM_OWNER',
        active: true,
        gymId: 'gym-b',
      });
      await setDoc(doc(db, 'users/uid-owner-suspended'), {
        role: 'GYM_OWNER',
        active: true,
        gymId: 'gym-suspended',
      });
      await setDoc(doc(db, 'users/uid-owner-cancelled'), {
        role: 'GYM_OWNER',
        active: true,
        gymId: 'gym-cancelled',
      });
      await setDoc(doc(db, 'users/uid-staff-viewer'), {
        role: 'GYM_STAFF',
        active: true,
        gymId: 'gym-a',
        staffId: 'staff-viewer',
      });
      await setDoc(doc(db, 'users/uid-staff-archiver'), {
        role: 'GYM_STAFF',
        active: true,
        gymId: 'gym-a',
        staffId: 'staff-archiver',
      });
      await setDoc(doc(db, 'users/uid-staff-cashier'), {
        role: 'GYM_STAFF',
        active: true,
        gymId: 'gym-a',
        staffId: 'staff-cashier',
      });
      await setDoc(doc(db, 'users/uid-staff-suspended'), {
        role: 'GYM_STAFF',
        active: true,
        gymId: 'gym-suspended',
        staffId: 'staff-suspended',
      });
      await setDoc(doc(db, 'users/uid-member-a'), {
        role: 'GYM_MEMBER',
        active: true,
        gymId: 'gym-a',
        memberId: 'mem-a',
      });
      await setDoc(doc(db, 'users/uid-member-b'), {
        role: 'GYM_MEMBER',
        active: true,
        gymId: 'gym-a',
        memberId: 'mem-b',
      });
      await setDoc(doc(db, 'users/uid-member-suspended'), {
        role: 'GYM_MEMBER',
        active: true,
        gymId: 'gym-suspended',
        memberId: 'mem-susp',
      });

      // Gyms (ACTIVE, ACTIVE-B, SUSPENDED, CANCELLED)
      await setDoc(doc(db, 'gyms/gym-a'), {
        name: 'Gym A',
        ownerUserId: 'uid-owner-a',
        status: 'ACTIVE',
        entitlements: {
          members: true,
          staff_management: true,
          whatsapp_automation: true,
          backup_management: true,
        },
      });
      await setDoc(doc(db, 'gyms/gym-b'), {
        name: 'Gym B',
        ownerUserId: 'uid-owner-b',
        status: 'ACTIVE',
        entitlements: { members: true },
      });
      await setDoc(doc(db, 'gyms/gym-suspended'), {
        name: 'Suspended Gym',
        ownerUserId: 'uid-owner-suspended',
        status: 'SUSPENDED',
        entitlements: { members: true },
      });
      await setDoc(doc(db, 'gyms/gym-cancelled'), {
        name: 'Cancelled Gym',
        ownerUserId: 'uid-owner-cancelled',
        status: 'CANCELLED',
        entitlements: { members: true },
      });

      // Staff docs
      await setDoc(doc(db, 'gyms/gym-a/staff/staff-viewer'), {
        gymId: 'gym-a',
        userId: 'uid-staff-viewer',
        status: 'ACTIVE',
        isOwner: false,
        permissions: ['dashboard.view', 'members.view'],
      });
      await setDoc(doc(db, 'gyms/gym-a/staff/staff-archiver'), {
        gymId: 'gym-a',
        userId: 'uid-staff-archiver',
        status: 'ACTIVE',
        isOwner: false,
        permissions: ['members.archive'],
      });
      await setDoc(doc(db, 'gyms/gym-a/staff/staff-cashier'), {
        gymId: 'gym-a',
        userId: 'uid-staff-cashier',
        status: 'ACTIVE',
        isOwner: false,
        permissions: ['payments.create', 'attendance.manualCheckIn'],
      });
      await setDoc(doc(db, 'gyms/gym-suspended/staff/staff-suspended'), {
        gymId: 'gym-suspended',
        userId: 'uid-staff-suspended',
        status: 'ACTIVE',
        isOwner: false,
        permissions: ['dashboard.view', 'members.view'],
      });

      // Members, plans, attendance, payments, invoices, wallet, auditLogs, memberships
      await setDoc(doc(db, 'gyms/gym-a/members/mem-a'), { gymId: 'gym-a', name: 'Member A' });
      await setDoc(doc(db, 'gyms/gym-a/members/mem-b'), { gymId: 'gym-a', name: 'Member B' });
      await setDoc(doc(db, 'gyms/gym-b/members/mem-gym-b'), { gymId: 'gym-b', name: 'Member Gym B' });
      await setDoc(doc(db, 'gyms/gym-suspended/members/mem-susp'), {
        gymId: 'gym-suspended',
        name: 'Suspended Member',
      });

      await setDoc(doc(db, 'gyms/gym-a/plans/plan-1'), { gymId: 'gym-a', name: 'Monthly' });
      await setDoc(doc(db, 'gyms/gym-a/attendance/att-a'), { gymId: 'gym-a', memberId: 'mem-a' });
      await setDoc(doc(db, 'gyms/gym-a/attendance/att-b'), { gymId: 'gym-a', memberId: 'mem-b' });
      await setDoc(doc(db, 'gyms/gym-a/payments/pay-a'), {
        gymId: 'gym-a',
        memberId: 'mem-a',
        amountMinor: 150000,
      });
      await setDoc(doc(db, 'gyms/gym-a/payments/pay-b'), {
        gymId: 'gym-a',
        memberId: 'mem-b',
        amountMinor: 250000,
      });
      await setDoc(doc(db, 'gyms/gym-a/invoices/inv-a'), { gymId: 'gym-a', memberId: 'mem-a' });
      await setDoc(doc(db, 'gyms/gym-a/invoices/inv-b'), { gymId: 'gym-a', memberId: 'mem-b' });
      await setDoc(doc(db, 'gyms/gym-a/whatsappWallet/wallet'), {
        gymId: 'gym-a',
        balanceCredits: 100,
      });
      await setDoc(doc(db, 'gyms/gym-a/auditLogs/aud-1'), {
        gymId: 'gym-a',
        actorUserId: 'uid-owner-a',
      });
      await setDoc(doc(db, 'gyms/gym-a/memberships/ms-a'), { gymId: 'gym-a', memberId: 'mem-a' });

      // Platform / server-only docs
      await setDoc(doc(db, 'saasPlans/plan-pro'), { name: 'Pro', priceMinor: 299900 });
      await setDoc(doc(db, 'saasSubscriptions/sub-a'), { gymId: 'gym-a', status: 'ACTIVE' });
      await setDoc(doc(db, 'saasInvoices/sinv-a'), { gymId: 'gym-a', amountMinor: 299900 });
      await setDoc(doc(db, 'saasPayments/spay-a'), { gymId: 'gym-a', amountMinor: 299900 });
      await setDoc(doc(db, 'supportTickets/tkt-1'), { gymId: 'gym-a', subject: 'Billing' });
      await setDoc(doc(db, 'platformAuditLogs/paud-1'), { action: 'ADMIN_SIGN_IN' });
      await setDoc(doc(db, 'systemConfig/superAdminAuth'), {
        passwordHash: 'scrypt:deadbeef:cafebabe',
      });
      await setDoc(doc(db, 'unknownCollection/secret-doc'), { secret: true });
    });
  });

  after(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  it('1. Super Admin with valid custom claim + custom provider can read gyms/users, cannot write directly or read systemConfig', async () => {
    const db = testEnv
      .authenticatedContext('usr-platform-admin', {
        role: 'SUPER_ADMIN',
        firebase: { sign_in_provider: 'custom' },
      })
      .firestore();

    await assertSucceeds(getDoc(doc(db, 'gyms/gym-a')));
    await assertSucceeds(getDoc(doc(db, 'gyms/gym-suspended')));
    await assertSucceeds(getDoc(doc(db, 'users/uid-owner-a')));
    await assertSucceeds(getDoc(doc(db, 'gyms/gym-a/payments/pay-a')));

    // Backend-mediated model: even Super Admin client SDK cannot write directly
    await assertFails(setDoc(doc(db, 'gyms/gym-new'), { name: 'Bypass' }));
    await assertFails(updateDoc(doc(db, 'saasPlans/plan-pro'), { priceMinor: 0 }));
    await assertFails(setDoc(doc(db, 'gyms/gym-a/payments/pay-forged'), { amountMinor: 1 }));
  });

  it('2. Super Admin without custom claim is strictly denied Super Admin reads', async () => {
    const db = testEnv
      .authenticatedContext('usr-platform-admin', {
        firebase: { sign_in_provider: 'custom' },
      })
      .firestore();

    await assertFails(getDoc(doc(db, 'gyms/gym-a')));
    await assertFails(getDoc(doc(db, 'users/uid-owner-a')));
    await assertFails(getDoc(doc(db, 'gyms/gym-a/payments/pay-a')));
  });

  it('3. Phone-authenticated user attempting Super Admin access is strictly denied', async () => {
    const db = testEnv
      .authenticatedContext('usr-platform-admin', {
        role: 'SUPER_ADMIN',
        phone_number: '+918287395294',
        firebase: { sign_in_provider: 'phone' },
      })
      .firestore();

    await assertFails(getDoc(doc(db, 'gyms/gym-a')));
    await assertFails(getDoc(doc(db, 'users/uid-owner-a')));
    await assertFails(getDoc(doc(db, 'gyms/gym-a/members/mem-a')));
  });

  it('4. Gym Owner A versus Gym B enforces strict cross-gym isolation and denies direct client writes', async () => {
    const ownerA = testEnv
      .authenticatedContext('uid-owner-a', {
        firebase: { sign_in_provider: 'phone' },
      })
      .firestore();

    // Allowed reads on own operational gym
    await assertSucceeds(getDoc(doc(ownerA, 'gyms/gym-a')));
    await assertSucceeds(getDoc(doc(ownerA, 'gyms/gym-a/members/mem-a')));
    await assertSucceeds(getDoc(doc(ownerA, 'gyms/gym-a/payments/pay-a')));
    await assertSucceeds(getDoc(doc(ownerA, 'gyms/gym-a/invoices/inv-a')));

    // Strictly denied reading Gym B
    await assertFails(getDoc(doc(ownerA, 'gyms/gym-b')));
    await assertFails(getDoc(doc(ownerA, 'gyms/gym-b/members/mem-gym-b')));

    // Strictly denied direct client writes even on own gym
    await assertFails(updateDoc(doc(ownerA, 'gyms/gym-a'), { name: 'Tampered' }));
    await assertFails(deleteDoc(doc(ownerA, 'gyms/gym-a/payments/pay-a')));
    await assertFails(deleteDoc(doc(ownerA, 'gyms/gym-a/members/mem-a')));
  });

  it('5. Staff permission matrix enforces scoped reads and blocks ALL direct writes including member hard-delete', async () => {
    const viewer = testEnv
      .authenticatedContext('uid-staff-viewer', { firebase: { sign_in_provider: 'phone' } })
      .firestore();
    const archiver = testEnv
      .authenticatedContext('uid-staff-archiver', { firebase: { sign_in_provider: 'phone' } })
      .firestore();
    const cashier = testEnv
      .authenticatedContext('uid-staff-cashier', { firebase: { sign_in_provider: 'phone' } })
      .firestore();

    // Viewer has dashboard.view + members.view
    await assertSucceeds(getDoc(doc(viewer, 'gyms/gym-a')));
    await assertSucceeds(getDoc(doc(viewer, 'gyms/gym-a/members/mem-a')));
    await assertSucceeds(getDoc(doc(viewer, 'gyms/gym-a/plans/plan-1')));
    await assertFails(getDoc(doc(viewer, 'gyms/gym-a/payments/pay-a')));
    await assertFails(getDoc(doc(viewer, 'gyms/gym-a/invoices/inv-a')));
    await assertFails(getDoc(doc(viewer, 'gyms/gym-a/attendance/att-a')));
    await assertFails(getDoc(doc(viewer, 'gyms/gym-b/members/mem-gym-b')));

    // Archiver has members.archive ONLY: cannot read dashboard/members/payments AND cannot hard-delete member
    await assertFails(getDoc(doc(archiver, 'gyms/gym-a')));
    await assertFails(getDoc(doc(archiver, 'gyms/gym-a/members/mem-a')));
    await assertFails(deleteDoc(doc(archiver, 'gyms/gym-a/members/mem-a')));
    await assertFails(updateDoc(doc(archiver, 'gyms/gym-a/members/mem-a'), { accountStatus: 'ARCHIVED' }));

    // Cashier has payments.create + attendance.manualCheckIn
    await assertSucceeds(getDoc(doc(cashier, 'gyms/gym-a/invoices/inv-a')));
    await assertSucceeds(getDoc(doc(cashier, 'gyms/gym-a/attendance/att-a')));
    await assertFails(getDoc(doc(cashier, 'gyms/gym-a/payments/pay-a')));
    await assertFails(setDoc(doc(cashier, 'gyms/gym-a/payments/pay-new'), { amountMinor: 5000 }));
    await assertFails(setDoc(doc(cashier, 'gyms/gym-a/attendance/att-new'), { memberId: 'mem-a' }));
  });

  it('6. Member A versus Member B enforces strict self-only privacy and denies writes', async () => {
    const memberA = testEnv
      .authenticatedContext('uid-member-a', { firebase: { sign_in_provider: 'phone' } })
      .firestore();

    // Own records readable
    await assertSucceeds(getDoc(doc(memberA, 'gyms/gym-a/members/mem-a')));
    await assertSucceeds(getDoc(doc(memberA, 'gyms/gym-a/attendance/att-a')));
    await assertSucceeds(getDoc(doc(memberA, 'gyms/gym-a/payments/pay-a')));
    await assertSucceeds(getDoc(doc(memberA, 'gyms/gym-a/invoices/inv-a')));

    // Member B records strictly denied
    await assertFails(getDoc(doc(memberA, 'gyms/gym-a/members/mem-b')));
    await assertFails(getDoc(doc(memberA, 'gyms/gym-a/attendance/att-b')));
    await assertFails(getDoc(doc(memberA, 'gyms/gym-a/payments/pay-b')));
    await assertFails(getDoc(doc(memberA, 'gyms/gym-a/invoices/inv-b')));

    // All direct writes denied
    await assertFails(updateDoc(doc(memberA, 'gyms/gym-a/members/mem-a'), { name: 'Hacked' }));
  });

  it('7. Suspended and cancelled tenants block Owners, Staff, and Members', async () => {
    const ownerSusp = testEnv
      .authenticatedContext('uid-owner-suspended', { firebase: { sign_in_provider: 'phone' } })
      .firestore();
    const ownerCanc = testEnv
      .authenticatedContext('uid-owner-cancelled', { firebase: { sign_in_provider: 'phone' } })
      .firestore();
    const staffSusp = testEnv
      .authenticatedContext('uid-staff-suspended', { firebase: { sign_in_provider: 'phone' } })
      .firestore();
    const memberSusp = testEnv
      .authenticatedContext('uid-member-suspended', { firebase: { sign_in_provider: 'phone' } })
      .firestore();

    await assertFails(getDoc(doc(ownerSusp, 'gyms/gym-suspended')));
    await assertFails(getDoc(doc(ownerSusp, 'gyms/gym-suspended/members/mem-susp')));
    await assertFails(getDoc(doc(ownerCanc, 'gyms/gym-cancelled')));
    await assertFails(getDoc(doc(staffSusp, 'gyms/gym-suspended/members/mem-susp')));
    await assertFails(getDoc(doc(memberSusp, 'gyms/gym-suspended/members/mem-susp')));
  });

  it('8. Direct financial collection writes are denied for all client roles', async () => {
    const ownerA = testEnv
      .authenticatedContext('uid-owner-a', { firebase: { sign_in_provider: 'phone' } })
      .firestore();
    const admin = testEnv
      .authenticatedContext('usr-platform-admin', {
        role: 'SUPER_ADMIN',
        firebase: { sign_in_provider: 'custom' },
      })
      .firestore();

    for (const db of [ownerA, admin]) {
      await assertFails(setDoc(doc(db, 'gyms/gym-a/payments/pay-x'), { amountMinor: 100 }));
      await assertFails(updateDoc(doc(db, 'gyms/gym-a/payments/pay-a'), { amountMinor: 0 }));
      await assertFails(setDoc(doc(db, 'gyms/gym-a/invoices/inv-x'), { totalMinor: 100 }));
      await assertFails(setDoc(doc(db, 'gyms/gym-a/whatsappWallet/wallet'), { balanceCredits: 9999 }));
      await assertFails(setDoc(doc(db, 'saasPlans/plan-free'), { priceMinor: 0 }));
      await assertFails(setDoc(doc(db, 'saasSubscriptions/sub-x'), { status: 'ACTIVE' }));
      await assertFails(setDoc(doc(db, 'saasInvoices/sinv-x'), { status: 'PAID' }));
      await assertFails(setDoc(doc(db, 'saasPayments/spay-x'), { amountMinor: 1 }));
    }
  });

  it('9. systemConfig is strictly denied to all clients including Super Admin', async () => {
    const admin = testEnv
      .authenticatedContext('usr-platform-admin', {
        role: 'SUPER_ADMIN',
        firebase: { sign_in_provider: 'custom' },
      })
      .firestore();
    const ownerA = testEnv
      .authenticatedContext('uid-owner-a', { firebase: { sign_in_provider: 'phone' } })
      .firestore();

    await assertFails(getDoc(doc(admin, 'systemConfig/superAdminAuth')));
    await assertFails(setDoc(doc(admin, 'systemConfig/superAdminAuth'), { passwordHash: 'x' }));
    await assertFails(getDoc(doc(ownerA, 'systemConfig/superAdminAuth')));
  });

  it('10. Default-deny blocks all unmatched & server-only collections for every role', async () => {
    const admin = testEnv
      .authenticatedContext('usr-platform-admin', {
        role: 'SUPER_ADMIN',
        firebase: { sign_in_provider: 'custom' },
      })
      .firestore();
    const ownerA = testEnv
      .authenticatedContext('uid-owner-a', { firebase: { sign_in_provider: 'phone' } })
      .firestore();

    const deniedPaths = [
      'saasSubscriptions/sub-a',
      'saasInvoices/sinv-a',
      'saasPayments/spay-a',
      'supportTickets/tkt-1',
      'platformAuditLogs/paud-1',
      'gyms/gym-a/memberships/ms-a',
      'unknownCollection/secret-doc',
    ];

    for (const p of deniedPaths) {
      await assertFails(getDoc(doc(admin, p)));
      await assertFails(setDoc(doc(admin, p), { tampered: true }));
      await assertFails(getDoc(doc(ownerA, p)));
      await assertFails(setDoc(doc(ownerA, p), { tampered: true }));
    }
  });
});
