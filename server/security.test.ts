import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import express from 'express';
import {
  AuthRateLimiter,
  verifyFirebaseIdToken,
} from './firebaseIdToken';
import { hashSuperAdminPassword } from './demoAdminAuth';
import { apiJsonErrorHandler, createApiRouter } from './routes';
import { escapeCsvCell, GymFlowStore } from './store';
import {
  addCalendarMonths,
  DEFAULT_GYM_TIMEZONE,
  getGymLocalDateIso,
} from '../src/services/calculations/dateCalculations';

const TEST_FIREBASE_PROJECT_ID = 'gymflow-test-project';
const TEST_KEY_ID = 'test-rsa-kid-1';
const { publicKey: testPublicKeyPem, privateKey: testPrivateKeyPem } =
  crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function signTestFirebaseIdToken(
  payloadOverrides: Record<string, unknown>,
  headerOverrides: Record<string, unknown> = {},
  signingKeyPem: string = testPrivateKeyPem
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    kid: TEST_KEY_ID,
    ...headerOverrides,
  };
  const payload = {
    aud: TEST_FIREBASE_PROJECT_ID,
    iss: `https://securetoken.google.com/${TEST_FIREBASE_PROJECT_ID}`,
    iat: nowSec - 10,
    auth_time: nowSec - 10,
    exp: nowSec + 3600,
    sub: 'fb-uid-default',
    phone_number: '+919845011220',
    firebase: {
      sign_in_provider: 'phone',
    },
    ...payloadOverrides,
  };
  const headerB64 = base64UrlEncode(JSON.stringify(header));
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${headerB64}.${payloadB64}`;
  if (header.alg === 'none') {
    return `${signingInput}.`;
  }
  const signature = crypto.sign(
    'RSA-SHA256',
    Buffer.from(signingInput, 'utf8'),
    signingKeyPem
  );
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

let server: Server;
let baseUrl = '';
let store: GymFlowStore;

async function apiJson(
  path: string,
  options: {
    method?: string;
    token?: string;
    cookie?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
) {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.cookie) {
    headers.Cookie = options.cookie;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return {
    status: res.status,
    data: json as Record<string, unknown>,
    text,
    setCookie: res.headers.get('set-cookie') ?? '',
  };
}

async function loginDemo(demoKey: string): Promise<string> {
  const res = await apiJson('/api/auth/demo-session', {
    method: 'POST',
    body: { demoKey },
  });
  assert.equal(res.status, 200, `Demo login failed for ${demoKey}`);
  return String(res.data.token);
}

describe('GymFlow Security, Tenant Isolation, RBAC & Kiosk QR API Suite', () => {
  before(async () => {
    store = new GymFlowStore();
    const app = express();
    app.disable('x-powered-by');
    app.use(
      express.json({
        limit: '1mb',
        verify: (req, _res, buf) => {
          (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
        },
      })
    );
    app.use(
      '/api',
      createApiRouter(store, {
        verifyFirebaseIdToken: (idToken, opts) =>
          verifyFirebaseIdToken(idToken, {
            ...opts,
            projectId: TEST_FIREBASE_PROJECT_ID,
            publicKeysByKid: { [TEST_KEY_ID]: testPublicKeyPem },
            allowEmulator: false,
          }),
        createSuperAdminCustomToken: async ({ uid }) => ({
          ok: true,
          customToken: `test-custom-token-${uid}`,
          uid,
        }),
        revokeFirebaseTokens: async () => {},
        ownerAuthRateLimiter: new AuthRateLimiter(100, 15 * 60 * 1000),
        adminOtpRateLimiter: new AuthRateLimiter(100, 15 * 60 * 1000),
        enableDemoSession: true,
      })
    );
    app.use(apiJsonErrorHandler);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('rejects unauthenticated requests across protected endpoints', async () => {
    const r1 = await apiJson('/api/platform/dashboard');
    assert.equal(r1.status, 401);
    const r2 = await apiJson('/api/gym/gym-meridian/dashboard');
    assert.equal(r2.status, 401);
    const r3 = await apiJson('/api/member/dashboard');
    assert.equal(r3.status, 401);
  });

  it('enforces strict multi-tenant isolation between Gym A and Gym B', async () => {
    const ownerMeridian = await loginDemo('owner-meridian');
    const ownerFoundry = await loginDemo('owner-foundry');

    // Meridian owner can access Meridian
    const okOwn = await apiJson('/api/gym/gym-meridian/dashboard', {
      token: ownerMeridian,
    });
    assert.equal(okOwn.status, 200);

    // Meridian owner CANNOT access Foundry
    const crossGymDash = await apiJson('/api/gym/gym-foundry/dashboard', {
      token: ownerMeridian,
    });
    assert.equal(crossGymDash.status, 403);

    const crossGymMembers = await apiJson('/api/gym/gym-foundry/members', {
      token: ownerMeridian,
    });
    assert.equal(crossGymMembers.status, 403);

    // Foundry owner CANNOT access Meridian member profile
    const crossMember = await apiJson('/api/member/profile/mem-marcus', {
      token: ownerFoundry,
    });
    assert.equal(crossMember.status, 403);

    // Gym owner CANNOT access Super Admin platform routes
    const ownerToPlatform = await apiJson('/api/platform/dashboard', {
      token: ownerMeridian,
    });
    assert.equal(ownerToPlatform.status, 403);
  });

  it('enforces strict member isolation (Member A cannot read Member B or gym admin routes)', async () => {
    const marcusToken = await loginDemo('member-marcus');

    const ownProfile = await apiJson('/api/member/profile/mem-marcus', {
      token: marcusToken,
    });
    assert.equal(ownProfile.status, 200);

    const otherMember = await apiJson('/api/member/profile/mem-priya', {
      token: marcusToken,
    });
    assert.equal(otherMember.status, 403);

    const gymAdminAttempt = await apiJson('/api/gym/gym-meridian/members', {
      token: marcusToken,
    });
    assert.equal(gymAdminAttempt.status, 403);
  });

  it('enforces granular staff permissions and prevents owner demotion or self-elevation', async () => {
    const staffToken = await loginDemo('staff-meridian'); // Receptionist
    const ownerToken = await loginDemo('owner-meridian');

    // Receptionist CAN view members
    const canView = await apiJson('/api/gym/gym-meridian/members', {
      token: staffToken,
    });
    assert.equal(canView.status, 200);

    // Receptionist CANNOT issue refunds (missing payments.refund)
    const denyRefund = await apiJson(
      '/api/gym/gym-meridian/payments/pay-marcus-1/refund',
      {
        method: 'POST',
        token: staffToken,
        body: { refundAmountMinor: 10_000, reason: 'Unauthorized attempt' },
      }
    );
    assert.equal(denyRefund.status, 403);

    // Receptionist CANNOT edit settings (missing settings.edit)
    const denySettings = await apiJson('/api/gym/gym-meridian/settings', {
      method: 'PATCH',
      token: staffToken,
      body: { gymName: 'Hacked Gym' },
    });
    assert.equal(denySettings.status, 403);

    // Receptionist CANNOT modify staff permissions (missing staff.permissions)
    const denyElevate = await apiJson(
      '/api/gym/gym-meridian/staff/stf-meridian-reception/permissions',
      {
        method: 'PATCH',
        token: staffToken,
        body: { permissions: ['payments.refund', 'staff.permissions'] },
      }
    );
    assert.equal(denyElevate.status, 403);

    // Owner CANNOT demote Gym Owner via permissions endpoint
    const denyOwnerDemote = await apiJson(
      '/api/gym/gym-meridian/staff/stf-meridian-owner/permissions',
      {
        method: 'PATCH',
        token: ownerToken,
        body: { permissions: ['dashboard.view'] },
      }
    );
    assert.equal(denyOwnerDemote.status, 403);
  });

  it('enforces end-to-end Kiosk QR Check-In security rules (valid, duplicate, expired, invalid, revoked, cross-gym, suspended)', async () => {
    const ownerMeridian = await loginDemo('owner-meridian');
    const ownerFoundry = await loginDemo('owner-foundry');
    const marcusToken = await loginDemo('member-marcus');
    const priyaToken = await loginDemo('member-priya');

    // 1. Invalid QR rejected
    const invalidRes = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: marcusToken,
      body: { qrToken: 'NOT-A-VALID-TOKEN' },
    });
    assert.equal(invalidRes.status, 400);
    assert.equal(invalidRes.data.code, 'invalid_qr');

    // 2. Expired QR rejected
    const expiredIssued = store.issueKioskQrToken(
      'gym-meridian',
      'kiosk-meridian-main',
      Date.now() - 180_000
    );
    assert.equal(expiredIssued.ok, true);
    if (expiredIssued.ok) {
      const expRes = await apiJson('/api/member/checkin/scan', {
        method: 'POST',
        token: marcusToken,
        body: { qrToken: expiredIssued.token },
      });
      assert.equal(expRes.status, 400);
      assert.equal(expRes.data.code, 'expired_qr');
    }

    // 3. Revoked QR rejected
    const revTokRes = await apiJson(
      '/api/gym/gym-meridian/kiosks/kiosk-meridian-main/token',
      { method: 'POST', token: ownerMeridian }
    );
    assert.equal(revTokRes.status, 200);
    const revToken = String(revTokRes.data.token);
    // Verify QR token payload contains NO member UID or PII
    assert.equal(revToken.includes('mem-'), false);
    assert.equal(revToken.includes('marcus'), false);

    await apiJson('/api/gym/gym-meridian/kiosks/revoke', {
      method: 'POST',
      token: ownerMeridian,
      body: { token: revToken },
    });
    const revScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: marcusToken,
      body: { qrToken: revToken },
    });
    assert.equal(revScan.status, 400);
    assert.equal(revScan.data.code, 'revoked_qr');

    // 4. Cross-gym kiosk QR rejected (Foundry kiosk scanned by Meridian member)
    const foundryKioskRes = await apiJson(
      '/api/gym/gym-foundry/kiosks/kiosk-foundry-main/token',
      { method: 'POST', token: ownerFoundry }
    );
    assert.equal(foundryKioskRes.status, 200);
    const crossGymScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: marcusToken,
      body: { qrToken: String(foundryKioskRes.data.token) },
    });
    assert.equal(crossGymScan.status, 403);
    assert.equal(crossGymScan.data.code, 'wrong_gym');

    // 5. Valid rotating kiosk QR succeeds for Marcus
    const freshKioskRes = await apiJson(
      '/api/gym/gym-meridian/kiosks/kiosk-meridian-main/token',
      { method: 'POST', token: ownerMeridian }
    );
    assert.equal(freshKioskRes.status, 200);
    const validScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: marcusToken,
      body: { qrToken: String(freshKioskRes.data.token) },
    });
    assert.equal(validScan.status, 201);

    // 6. Duplicate same-day check-in rejected (409)
    const dupScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: marcusToken,
      body: { qrToken: String(freshKioskRes.data.token) },
    });
    assert.equal(dupScan.status, 409);
    assert.equal(dupScan.data.code, 'already_checked_in');

    // 7. Suspended gym blocks kiosk check-in
    const superAdmin = await loginDemo('super-admin');
    const suspendRes = await apiJson('/api/platform/gyms/gym-foundry/status', {
      method: 'PATCH',
      token: superAdmin,
      body: { status: 'SUSPENDED' },
    });
    assert.equal(suspendRes.status, 200);

    const suspendedScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: priyaToken,
      body: { qrToken: String(foundryKioskRes.data.token) },
    });
    assert.equal(suspendedScan.status, 403);
    assert.equal(suspendedScan.data.code, 'gym_suspended');

    // Restore Foundry gym status
    await apiJson('/api/platform/gyms/gym-foundry/status', {
      method: 'PATCH',
      token: superAdmin,
      body: { status: 'ACTIVE' },
    });
  });

  it('enforces manual check-in override permissions, idempotent expiration automation, payments/refunds, and CSV escaping', async () => {
    const staffToken = await loginDemo('staff-meridian');
    const ownerToken = await loginDemo('owner-meridian');

    // Receptionist CANNOT override expired member (mem-tara is expired)
    const denyOverride = await apiJson('/api/gym/gym-meridian/attendance/manual', {
      method: 'POST',
      token: staffToken,
      body: {
        memberId: 'mem-tara',
        overrideInactive: true,
        reason: 'Trying to override',
      },
    });
    assert.equal(denyOverride.status, 403);

    // Owner CAN override expired member with reason (logged in audit trail)
    const okOverride = await apiJson('/api/gym/gym-meridian/attendance/manual', {
      method: 'POST',
      token: ownerToken,
      body: {
        memberId: 'mem-tara',
        overrideInactive: true,
        reason: 'Grace day while renewing at front desk',
      },
    });
    assert.equal(okOverride.status, 201);
    assert.equal(
      store.auditLogs.some((a) => a.action === 'MANUAL_CHECK_IN_OVERRIDE'),
      true
    );

    // Payment allocation + idempotency + refund HTTP lifecycle on inv-dev-1 (balance 349,600)
    const pay1 = await apiJson('/api/gym/gym-meridian/payments', {
      method: 'POST',
      token: ownerToken,
      body: {
        invoiceId: 'inv-dev-1',
        amountMinor: 100_000,
        paymentMethod: 'UPI',
        transactionReference: 'UPI-TEST-1',
        idempotencyKey: 'test-idem-dev-1',
      },
    });
    assert.equal(pay1.status, 201);

    // Duplicate idempotency key rejected
    const payDup = await apiJson('/api/gym/gym-meridian/payments', {
      method: 'POST',
      token: ownerToken,
      body: {
        invoiceId: 'inv-dev-1',
        amountMinor: 100_000,
        paymentMethod: 'UPI',
        idempotencyKey: 'test-idem-dev-1',
      },
    });
    assert.equal(payDup.status, 400);

    // Owner partial refund on the recorded payment succeeds
    const createdPaymentId = String((pay1.data.payment as { id: string }).id);
    const refundRes = await apiJson(
      `/api/gym/gym-meridian/payments/${createdPaymentId}/refund`,
      {
        method: 'POST',
        token: ownerToken,
        body: { refundAmountMinor: 40_000, reason: 'Billing adjustment' },
      }
    );
    assert.equal(refundRes.status, 200);

    // Idempotent expiration automation: second run generates 0 duplicate notifications
    const run1 = await apiJson(
      '/api/gym/gym-meridian/automation/run-expirations',
      { method: 'POST', token: ownerToken }
    );
    assert.equal(run1.status, 200);
    const run2 = await apiJson(
      '/api/gym/gym-meridian/automation/run-expirations',
      { method: 'POST', token: ownerToken }
    );
    assert.equal(run2.status, 200);
    assert.equal(run2.data.notificationsCreated, 0);

    // CSV formula neutralization
    assert.equal(escapeCsvCell('=CMD|"/C calc"!A0'), `"'=CMD|""/C calc""!A0"`);
    assert.equal(escapeCsvCell('+SUM(A1:A2)'), `'+SUM(A1:A2)`);
  });

  it('enforces Super Admin Firebase Phone OTP, retired password endpoints (410), UID linking, returning session restore, and tenant CRUD validation', async () => {
    // 1. Legacy demo OTP and retired Super Admin password/check-phone endpoints return 410 Gone
    const legacyReq = await apiJson('/api/auth/demo-admin/request-otp', {
      method: 'POST',
      body: { phone: '8287395294' },
    });
    assert.equal(legacyReq.status, 410);
    assert.equal(legacyReq.data.code, 'LEGACY_OTP_DISABLED');

    const legacyVerify = await apiJson('/api/auth/demo-admin/verify-otp', {
      method: 'POST',
      body: { challengeId: 'any', phone: '8287395294', otp: '123456' },
    });
    assert.equal(legacyVerify.status, 410);
    assert.equal(legacyVerify.data.code, 'LEGACY_OTP_DISABLED');

    for (const retiredRoute of [
      '/api/auth/admin/check-phone',
      '/api/auth/admin/setup-password',
      '/api/auth/admin/password-login',
      '/api/auth/admin/rotate-password',
    ]) {
      const retiredRes = await apiJson(retiredRoute, {
        method: 'POST',
        body: { phone: '8287395294', password: 'ignored' },
      });
      assert.equal(retiredRes.status, 410, `Expected 410 for ${retiredRoute}`);
      assert.equal(retiredRes.data.code, 'ADMIN_PASSWORD_AUTH_RETIRED');
    }

    // 2. Custom-provider Firebase ID token is REJECTED on Super Admin session endpoint (403)
    const customTokenOnAdmin = signTestFirebaseIdToken({
      sub: 'usr-platform-admin',
      phone_number: '+918287395294',
      firebase: { sign_in_provider: 'custom' },
    });
    const customAdminRes = await apiJson('/api/auth/admin/firebase-session', {
      method: 'POST',
      body: { idToken: customTokenOnAdmin },
    });
    assert.equal(customAdminRes.status, 403);
    assert.equal(customAdminRes.data.code, 'UNSUPPORTED_AUTH_PROVIDER');

    // 3. Gym Owner phone with valid Phone OTP Firebase token cannot access Super Admin session (403)
    const ownerOnAdminRes = await apiJson('/api/auth/admin/firebase-session', {
      method: 'POST',
      body: {
        idToken: signTestFirebaseIdToken({
          sub: 'fb-uid-owner-try-admin',
          phone_number: '+919845011220',
          firebase: { sign_in_provider: 'phone' },
        }),
      },
    });
    assert.equal(ownerOnAdminRes.status, 403);
    assert.equal(ownerOnAdminRes.data.code, 'UNAUTHORIZED_ADMIN_PHONE');

    // 4. Forged/missing token rejected (401)
    const missingTokenRes = await apiJson('/api/auth/admin/firebase-session', {
      method: 'POST',
      body: { idToken: '' },
    });
    assert.equal(missingTokenRes.status, 401);

    // 5. Valid Firebase Phone OTP ID token for authorized Super Admin phone links UID and creates session
    const linkedAdminUid = 'fb-super-admin-security-uid-1';
    const validAdminIdToken = signTestFirebaseIdToken({
      sub: linkedAdminUid,
      phone_number: '+918287395294',
      firebase: { sign_in_provider: 'phone' },
    });
    const validVerify = await apiJson('/api/auth/admin/firebase-session', {
      method: 'POST',
      body: { idToken: validAdminIdToken },
    });
    assert.equal(validVerify.status, 200);
    assert.ok(validVerify.setCookie.includes('__session='));
    const demoAdminToken = String(validVerify.data.token);
    const adminUser = validVerify.data.user as {
      role: string;
      email: string;
      phone?: string;
    };
    assert.equal(adminUser.role, 'SUPER_ADMIN');
    assert.equal(adminUser.email, 'wazid999@gmail.com');
    assert.equal(adminUser.phone, undefined);

    // 6. Different Firebase UID claiming Super Admin is blocked (403 UID_CONFLICT)
    const hijackUidRes = await apiJson('/api/auth/admin/firebase-session', {
      method: 'POST',
      body: {
        idToken: signTestFirebaseIdToken({
          sub: 'fb-uid-hijacker',
          phone_number: '+918287395294',
          firebase: { sign_in_provider: 'phone' },
        }),
      },
    });
    assert.equal(hijackUidRes.status, 403);
    assert.equal(hijackUidRes.data.code, 'UID_CONFLICT');

    // 7. Returning Super Admin restores session seamlessly via /api/auth/firebase-session/restore
    const restoreAdminRes = await apiJson('/api/auth/firebase-session/restore', {
      method: 'POST',
      body: { idToken: validAdminIdToken },
    });
    assert.equal(restoreAdminRes.status, 200);
    assert.equal(restoreAdminRes.data.firstLoginLinked, false);
    assert.equal((restoreAdminRes.data.user as { role: string }).role, 'SUPER_ADMIN');

    // 10. Super Admin can access platform dashboard & receives real action items + invoices
    const dashRes = await apiJson('/api/platform/dashboard', {
      token: demoAdminToken,
    });
    assert.equal(dashRes.status, 200);
    assert.ok(Array.isArray(dashRes.data.actionItems));
    assert.ok(Array.isArray(dashRes.data.saasInvoices));

    // 11. Super Admin CANNOT access member-only endpoints (strict role boundary)
    const memberOnlyAttempt = await apiJson('/api/member/dashboard', {
      token: demoAdminToken,
    });
    assert.equal(memberOnlyAttempt.status, 403);

    // 10. Gym Owner email/password login is disabled (403 -> Phone + OTP only),
    // while Staff, Member, and Super Admin email/password login still work
    const ownerEmailLogin = await apiJson('/api/auth/login', {
      method: 'POST',
      body: { email: 'owner@meridian.gymflow.io', password: 'GymFlow#2026' },
    });
    assert.equal(ownerEmailLogin.status, 403);

    const staffLogin = await apiJson('/api/auth/login', {
      method: 'POST',
      body: { email: 'staff@meridian.gymflow.io', password: 'GymFlow#2026' },
    });
    assert.equal(staffLogin.status, 200);
    assert.equal((staffLogin.data.user as { role: string }).role, 'GYM_STAFF');

    const memberLogin = await apiJson('/api/auth/login', {
      method: 'POST',
      body: { email: 'marcus@meridian.gymflow.io', password: 'GymFlow#2026' },
    });
    assert.equal(memberLogin.status, 200);
    assert.equal((memberLogin.data.user as { role: string }).role, 'GYM_MEMBER');

    // 11. Same-name gym is allowed with distinct unique gymId (Part 2) and valid tenant edit succeeds
    const sameNameGym = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: demoAdminToken,
      body: {
        name: 'GymFlow Meridian Club',
        ownerName: 'Second Branch Owner',
        ownerPhone: '+91 98111 22334',
        ownerEmail: 'second@meridian.io',
        city: 'Mysuru',
        state: 'Karnataka',
        country: 'India',
        address: '45 Gokulam Main Rd, Mysuru',
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
      },
    });
    assert.equal(sameNameGym.status, 201);
    assert.notEqual((sameNameGym.data.gym as { id: string }).id, 'gym-meridian');

    const editGym = await apiJson('/api/platform/gyms/gym-foundry', {
      method: 'PATCH',
      token: demoAdminToken,
      body: {
        address: 'Indiranagar 100ft Rd, Bengaluru',
        phone: '+91 80 4111 9999',
      },
    });
    assert.equal(editGym.status, 200);
  });

  it('records manual SaaS tenant payments (partial & full settlement), blocks duplicates, enforces Super Admin auth, and isolates member payments', async () => {
    const ownerToken = await loginDemo('owner-meridian');
    const superAdminToken = await loginDemo('super-admin');

    const initialMemberPaymentCount = store.payments.length;
    const initialMemberInvoiceCount = store.invoices.length;

    // 1. Gym Owner CANNOT record platform SaaS payments (403)
    const ownerDenied = await apiJson('/api/platform/gyms/gym-apex/payments', {
      method: 'POST',
      token: ownerToken,
      body: {
        amountMinor: 150_000,
        paymentMethod: 'UPI',
        paymentDateIso: '2026-11-29',
        idempotencyKey: 'test-owner-denied',
      },
    });
    assert.equal(ownerDenied.status, 403);

    // 1b. Verify 7-day billing window eligibility flags on dashboard & server-side enforcement
    const initialDash = await apiJson('/api/platform/dashboard', {
      token: superAdminToken,
    });
    assert.equal(initialDash.status, 200);
    const todayIso = String(initialDash.data.platformTodayIso);
    const expectedNextBillingIso = addCalendarMonths(todayIso, 1);
    const dashGyms = initialDash.data.gyms as Array<{
      id: string;
      canRecordPayment: boolean;
      paymentEligibilityReason: string;
    }>;
    assert.equal(
      dashGyms.find((g) => g.id === 'gym-meridian')?.canRecordPayment,
      false
    );
    assert.equal(
      dashGyms.find((g) => g.id === 'gym-foundry')?.canRecordPayment,
      false
    );
    assert.equal(
      dashGyms.find((g) => g.id === 'gym-pulse')?.canRecordPayment,
      false
    );
    assert.equal(
      dashGyms.find((g) => g.id === 'gym-apex')?.canRecordPayment,
      true
    );

    // Tenant > 7 days away from next billing cannot record payment (400)
    const tooEarlyRes = await apiJson('/api/platform/gyms/gym-meridian/payments', {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 100_000,
        paymentMethod: 'UPI',
        paymentDateIso: todayIso,
        idempotencyKey: 'test-meridian-too-early',
      },
    });
    assert.equal(tooEarlyRes.status, 400);

    // Cancelled tenant cannot record payment (400)
    const cancelledRes = await apiJson('/api/platform/gyms/gym-pulse/payments', {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 100_000,
        paymentMethod: 'UPI',
        paymentDateIso: todayIso,
        idempotencyKey: 'test-pulse-cancelled',
      },
    });
    assert.equal(cancelledRes.status, 400);

    // 2. Invalid / overpayment rejected (400)
    const overpayRes = await apiJson('/api/platform/gyms/gym-apex/payments', {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 900_000, // exceeds ₹3,500 open balance
        paymentMethod: 'UPI',
        paymentDateIso: todayIso,
        idempotencyKey: 'test-overpay',
      },
    });
    assert.equal(overpayRes.status, 400);

    // 3. Partial payment of ₹1,500 on Apex Iron Collective (₹3,500 overdue sinv-3)
    const partialRes = await apiJson('/api/platform/gyms/gym-apex/payments', {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 150_000,
        paymentMethod: 'UPI',
        paymentDateIso: todayIso,
        transactionReference: 'UPI-APEX-PART1',
        notes: 'Partial settlement 1',
        idempotencyKey: 'test-apex-partial-1',
      },
    });
    assert.equal(partialRes.status, 201);
    assert.equal(partialRes.data.outstandingMinor, 200_000);
    assert.equal(
      (partialRes.data.invoice as { status: string }).status,
      'PARTIALLY_PAID'
    );

    // 4. Duplicate submission with same idempotencyKey blocked (409)
    const dupRes = await apiJson('/api/platform/gyms/gym-apex/payments', {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 150_000,
        paymentMethod: 'UPI',
        paymentDateIso: todayIso,
        transactionReference: 'UPI-APEX-PART1',
        idempotencyKey: 'test-apex-partial-1',
      },
    });
    assert.equal(dupRes.status, 409);

    // Verify dashboard reflects Partially Paid & ₹2,000 remaining
    const midDash = await apiJson('/api/platform/dashboard', {
      token: superAdminToken,
    });
    assert.equal(midDash.status, 200);
    const midApex = (
      midDash.data.gyms as Array<{
        id: string;
        paymentStatus: string;
        outstandingMinor: number;
        lastPaymentDateIso: string | null;
      }>
    ).find((g) => g.id === 'gym-apex');
    assert.equal(midApex?.paymentStatus, 'PARTIALLY_PAID');
    assert.equal(midApex?.outstandingMinor, 200_000);
    assert.equal(midApex?.lastPaymentDateIso, todayIso);

    // 5. Remaining ₹2,000 payment fully settles overdue invoice & advances Next Billing by 1 calendar month from payment date (since paymentDateIso >= overdue endDateIso)
    const settleRes = await apiJson('/api/platform/gyms/gym-apex/payments', {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 200_000,
        paymentMethod: 'BANK_TRANSFER',
        paymentDateIso: todayIso,
        transactionReference: 'NEFT-APEX-FINAL',
        notes: 'Final settlement',
        idempotencyKey: 'test-apex-final-2',
      },
    });
    assert.equal(settleRes.status, 201);
    assert.equal(settleRes.data.outstandingMinor, 0);
    assert.equal((settleRes.data.invoice as { status: string }).status, 'PAID');
    assert.equal(
      (settleRes.data.subscription as { status: string; endDateIso: string }).status,
      'ACTIVE'
    );
    assert.equal(
      (settleRes.data.subscription as { status: string; endDateIso: string }).endDateIso,
      expectedNextBillingIso
    );

    // 6. Verify Billing dashboard shows Paid, ₹0 outstanding, Record Payment now hidden, and ZERO changes to gym member payments
    const finalDash = await apiJson('/api/platform/dashboard', {
      token: superAdminToken,
    });
    const finalApex = (
      finalDash.data.gyms as Array<{
        id: string;
        status: string;
        paymentStatus: string;
        canRecordPayment: boolean;
        canReactivate: boolean;
        outstandingMinor: number;
        nextBillingDateIso: string | null;
      }>
    ).find((g) => g.id === 'gym-apex');
    assert.equal(finalApex?.status, 'ACTIVE');
    assert.equal(finalApex?.paymentStatus, 'PAID');
    assert.equal(finalApex?.canRecordPayment, false);
    assert.equal(finalApex?.canReactivate, false);
    assert.equal(finalApex?.outstandingMinor, 0);
    assert.equal(finalApex?.nextBillingDateIso, expectedNextBillingIso);

    assert.equal(store.payments.length, initialMemberPaymentCount);
    assert.equal(store.invoices.length, initialMemberInvoiceCount);
    assert.equal(
      store.auditLogs.some((l) => l.action === 'SAAS_PAYMENT_RECORDED'),
      true
    );
    assert.equal(
      store.auditLogs.some(
        (l) =>
          l.action === 'GYM_AUTO_REACTIVATED_ON_PAYMENT' &&
          l.targetId === 'gym-apex'
      ),
      true
    );
  });

  it('enforces Gym Owner Phone + Firebase OTP authentication, first-login UID linking, returning login, provisioning uniqueness, and tenant status isolation', async () => {
    const superAdminToken = await loginDemo('super-admin');

    // 1. Cryptographic Firebase ID token verification rejects forged, unsigned, expired, wrong-aud, and non-phone tokens
    const rogueKey = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const forgedToken = signTestFirebaseIdToken(
      { sub: 'fb-forged', phone_number: '+919845011220' },
      {},
      rogueKey.privateKey
    );
    const forgedRes = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: forgedToken },
    });
    assert.equal(forgedRes.status, 401);
    assert.equal(forgedRes.data.code, 'TOKEN_INVALID_SIGNATURE');

    const unsignedToken = signTestFirebaseIdToken(
      { sub: 'fb-unsigned', phone_number: '+919845011220' },
      { alg: 'none' }
    );
    const unsignedRes = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: unsignedToken },
    });
    assert.equal(unsignedRes.status, 401);
    assert.equal(unsignedRes.data.code, 'TOKEN_UNSIGNED_REJECTED');

    const expiredToken = signTestFirebaseIdToken({
      sub: 'fb-expired',
      phone_number: '+919845011220',
      exp: Math.floor(Date.now() / 1000) - 60,
    });
    const expiredRes = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: expiredToken },
    });
    assert.equal(expiredRes.status, 401);
    assert.equal(expiredRes.data.code, 'TOKEN_EXPIRED');

    const wrongProviderToken = signTestFirebaseIdToken({
      sub: 'fb-password-provider',
      phone_number: '+919845011220',
      firebase: { sign_in_provider: 'password' },
    });
    const wrongProviderRes = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: wrongProviderToken },
    });
    assert.equal(wrongProviderRes.status, 403);
    assert.equal(wrongProviderRes.data.code, 'PROVIDER_NOT_PHONE');

    // 2. Super Admin provisioning requires valid ownerPhone, normalizes to E.164, and prevents duplicates
    const missingPhoneGym = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'No Phone Fitness',
        ownerName: 'Dev Patel',
        billingInterval: 'MONTHLY',
        priceMinor: 450_000,
      },
    });
    assert.equal(missingPhoneGym.status, 400);

    const invalidPhoneGym = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Bad Phone Fitness',
        ownerName: 'Dev Patel',
        ownerPhone: '12345',
        billingInterval: 'MONTHLY',
        priceMinor: 450_000,
      },
    });
    assert.equal(invalidPhoneGym.status, 400);

    // Non-owner phone conflict (e.g. seeded GYM_STAFF phone) is still rejected (409)
    const nonOwnerConflictGym = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Non-Owner Phone Conflict Club',
        ownerName: 'Conflict Owner',
        ownerPhone: '+919845033441', // matches seeded Meridian GYM_STAFF phone
        billingInterval: 'MONTHLY',
        priceMinor: 450_000,
      },
    });
    assert.equal(nonOwnerConflictGym.status, 409);

    // Existing active GYM_OWNER phone reuses the owner account (no duplicate user created!)
    const ownerCountBefore = store.users.filter((u) => u.phone === '+919845011220').length;
    const secondGymSameOwner = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Meridian South Wing',
        ownerName: 'Arjun Malhotra',
        ownerPhone: '9845011220', // matches seeded Meridian owner (+919845011220)
        city: 'Bengaluru',
        state: 'Karnataka',
        address: 'Jayanagar 4th Block',
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
      },
    });
    assert.equal(secondGymSameOwner.status, 201);
    assert.equal(secondGymSameOwner.data.ownerReused, true);
    assert.equal(
      store.users.filter((u) => u.phone === '+919845011220').length,
      ownerCountBefore,
      'Must reuse existing GYM_OWNER account without creating duplicate owner user'
    );

    // Create new tenant without requiring ownerEmail — ownerPhone normalized from 10-digit input to E.164
    const createdGymRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Summit Barbell Club',
        address: 'HSR Layout, Bengaluru',
        ownerName: 'Karan Verma',
        ownerPhone: '9876543210',
        billingInterval: 'MONTHLY',
        priceMinor: 450_000,
      },
    });
    assert.equal(createdGymRes.status, 201);
    const createdGym = createdGymRes.data.gym as { id: string; ownerUserId: string; status: string };
    assert.equal(createdGym.status, 'TRIAL');
    assert.equal(store.saasPayments.filter((p) => p.gymId === createdGym.id).length, 0);
    assert.equal(store.saasInvoices.filter((i) => i.gymId === createdGym.id).length, 0);
    const createdOwner = store.users.find((u) => u.id === createdGym.ownerUserId);
    assert.ok(createdOwner);
    assert.equal(createdOwner.phone, '+919876543210');
    assert.equal(createdOwner.firebaseUid, null);

    // 3. Unprovisioned phone number is rejected cleanly and NEVER auto-creates a tenant or user
    const userCountBefore = store.users.length;
    const gymCountBefore = store.gyms.length;
    const unprovisionedToken = signTestFirebaseIdToken({
      sub: 'fb-uid-stranger',
      phone_number: '+919999900001',
    });
    const unprovisionedRes = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: {
        idToken: unprovisionedToken,
        // Tampered client fields MUST be ignored by backend
        phone: '+919876543210',
        role: 'GYM_OWNER',
        gymId: createdGym.id,
      },
    });
    assert.equal(unprovisionedRes.status, 403);
    assert.equal(unprovisionedRes.data.code, 'UNPROVISIONED_OWNER');
    assert.equal(store.users.length, userCountBefore);
    assert.equal(store.gyms.length, gymCountBefore);

    // 4. First Login — atomic server-side Firebase UID linking & automatic tenant resolution
    const firstLoginToken = signTestFirebaseIdToken({
      sub: 'fb-uid-karan-001',
      phone_number: '+919876543210',
    });
    const firstLoginRes = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: firstLoginToken },
    });
    assert.equal(firstLoginRes.status, 200);
    assert.equal(firstLoginRes.data.firstLoginLinked, true);
    const ownerSessionToken = String(firstLoginRes.data.token);
    const ownerSessionUser = firstLoginRes.data.user as {
      id: string;
      role: string;
      gymId: string;
      phone: string;
    };
    assert.equal(ownerSessionUser.id, createdGym.ownerUserId);
    assert.equal(ownerSessionUser.role, 'GYM_OWNER');
    assert.equal(ownerSessionUser.gymId, createdGym.id);
    assert.equal(ownerSessionUser.phone, '+919876543210');
    assert.equal(createdOwner.firebaseUid, 'fb-uid-karan-001');
    assert.ok(createdOwner.firebaseLinkedAt);

    // Newly authenticated Owner can access own gym dashboard, but CANNOT access other gyms or platform routes
    const ownDash = await apiJson(`/api/gym/${createdGym.id}/dashboard`, {
      token: ownerSessionToken,
    });
    assert.equal(ownDash.status, 200);
    const otherGymAttempt = await apiJson('/api/gym/gym-meridian/dashboard', {
      token: ownerSessionToken,
    });
    assert.equal(otherGymAttempt.status, 403);
    const platformAttempt = await apiJson('/api/platform/dashboard', {
      token: ownerSessionToken,
    });
    assert.equal(platformAttempt.status, 403);

    // 5. Returning Owner Login — matches existing linked account with no duplicate creation
    const returningLoginRes = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: firstLoginToken },
    });
    assert.equal(returningLoginRes.status, 200);
    assert.equal(returningLoginRes.data.firstLoginLinked, false);
    assert.equal(store.users.length, userCountBefore);

    // 6. Security: Different Firebase UID attempting to claim already-linked Owner phone is blocked (409)
    const hijackUidToken = signTestFirebaseIdToken({
      sub: 'fb-uid-attacker-999',
      phone_number: '+919876543210',
    });
    const hijackRes = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: hijackUidToken },
    });
    assert.equal(hijackRes.status, 409);
    assert.equal(hijackRes.data.code, 'UID_ALREADY_LINKED');
    assert.equal(createdOwner.firebaseUid, 'fb-uid-karan-001'); // NOT overwritten

    // 7. Security: Same UID presenting a mismatched phone is rejected (409)
    const mismatchedPhoneToken = signTestFirebaseIdToken({
      sub: 'fb-uid-karan-001',
      phone_number: '+919845011220',
    });
    const mismatchRes = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: mismatchedPhoneToken },
    });
    assert.equal(mismatchRes.status, 409);
    assert.equal(mismatchRes.data.code, 'UID_PHONE_MISMATCH');

    // 8. Editing unrelated tenant details preserves Owner identity & linked Firebase UID
    const editUnrelated = await apiJson(`/api/platform/gyms/${createdGym.id}`, {
      method: 'PATCH',
      token: superAdminToken,
      body: {
        address: 'Koramangala 4th Block, Bengaluru',
        ownerPhone: '+91 98765 43210', // same number formatted differently
      },
    });
    assert.equal(editUnrelated.status, 200);
    assert.equal(createdOwner.firebaseUid, 'fb-uid-karan-001');

    // 9. Suspended & Cancelled tenants reject Owner Phone OTP login (403) without linking UID
    // Ensure gym-apex is suspended (earlier billing test settled its balance & auto-restored it)
    const reSuspendApex = await apiJson('/api/platform/gyms/gym-apex/status', {
      method: 'PATCH',
      token: superAdminToken,
      body: { status: 'SUSPENDED' },
    });
    assert.equal(reSuspendApex.status, 200);
    const suspendedOwner = store.users.find((u) => u.id === 'usr-owner-apex');
    const cancelledOwner = store.users.find((u) => u.id === 'usr-owner-pulse');
    assert.ok(suspendedOwner && cancelledOwner);

    const suspendedToken = signTestFirebaseIdToken({
      sub: 'fb-uid-apex',
      phone_number: '+919849044110',
    });
    const suspendedRes = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: suspendedToken },
    });
    assert.equal(suspendedRes.status, 403);
    assert.equal(suspendedRes.data.code, 'TENANT_SUSPENDED');
    assert.equal(suspendedOwner.firebaseUid, null);

    const cancelledToken = signTestFirebaseIdToken({
      sub: 'fb-uid-pulse',
      phone_number: '+919823077880',
    });
    const cancelledRes = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: cancelledToken },
    });
    assert.equal(cancelledRes.status, 403);
    assert.equal(cancelledRes.data.code, 'TENANT_CANCELLED');
    assert.equal(cancelledOwner.firebaseUid, null);

    // 10. Inactive Owner account is rejected (403)
    createdOwner.active = false;
    const inactiveRes = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: firstLoginToken },
    });
    assert.equal(inactiveRes.status, 403);
    assert.equal(inactiveRes.data.code, 'OWNER_INACTIVE');
    createdOwner.active = true;

    // 11. Suspending an active tenant immediately invalidates an existing Owner Bearer token (401)
    const suspendSummit = await apiJson(
      `/api/platform/gyms/${createdGym.id}/status`,
      {
        method: 'PATCH',
        token: superAdminToken,
        body: { status: 'SUSPENDED' },
      }
    );
    assert.equal(suspendSummit.status, 200);
    const postSuspendDash = await apiJson(`/api/gym/${createdGym.id}/dashboard`, {
      token: ownerSessionToken,
    });
    assert.equal(postSuspendDash.status, 401);

    // Unpaid suspended trial tenant CANNOT be reactivated without payment (409)
    const unpaidReactivate = await apiJson(`/api/platform/gyms/${createdGym.id}/status`, {
      method: 'PATCH',
      token: superAdminToken,
      body: { status: 'ACTIVE' },
    });
    assert.equal(unpaidReactivate.status, 409);
    assert.equal(unpaidReactivate.data.code, 'PAYMENT_REQUIRED_FOR_REACTIVATION');

    // Verify intentional Owner Phone update resets UID link safely
    const updateOwnerPhoneRes = await apiJson(
      `/api/platform/gyms/${createdGym.id}`,
      {
        method: 'PATCH',
        token: superAdminToken,
        body: { ownerPhone: '+91 98765 99999' },
      }
    );
    assert.equal(updateOwnerPhoneRes.status, 200);
    assert.equal(createdOwner.phone, '+919876599999');
    assert.equal(createdOwner.firebaseUid, null);

    // 12. Rate limiter blocks excessive Owner OTP verification attempts
    const tightLimiter = new AuthRateLimiter(2, 60_000);
    assert.equal(tightLimiter.consume('127.0.0.1').allowed, true);
    assert.equal(tightLimiter.consume('127.0.0.1').allowed, true);
    assert.equal(tightLimiter.consume('127.0.0.1').allowed, false);
  });

  it('enforces Member Phone + Firebase OTP login, UID linking, role separation, duplicate phone guards, returning session restore, and archival revocation', async () => {
    const ownerToken = await loginDemo('owner-meridian');
    const staffToken = await loginDemo('staff-meridian');
    const marcusToken = await loginDemo('member-marcus');

    const usersBefore = store.users.length;
    const membersBefore = store.members.length;

    // 1. Public member signup endpoint is strictly disabled (403)
    const publicReg = await apiJson('/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Self Signer',
        email: 'self@example.com',
        phone: '+91 98111 00001',
        password: 'Password#2026',
        gymId: 'gym-meridian',
      },
    });
    assert.equal(publicReg.status, 403);
    assert.equal(store.users.length, usersBefore);
    assert.equal(store.members.length, membersBefore);

    // 2. Staff WITHOUT Add members permission and members CANNOT create member accounts (403)
    const checkInStaffToken = await loginDemo('staff-meridian-checkin');
    const staffCreate = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: checkInStaffToken,
      body: {
        name: 'Staff Attempt',
        phone: '+91 98111 00002',
      },
    });
    assert.equal(staffCreate.status, 403);

    const memberCreate = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: marcusToken,
      body: {
        name: 'Member Attempt',
        phone: '+91 98111 00003',
      },
    });
    assert.equal(memberCreate.status, 403);

    // 3. Validation: invalid phone or Gym Owner phone rejected when creating a member (400)
    const badPhone = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Bad Phone Member',
        phone: '123',
      },
    });
    assert.equal(badPhone.status, 400);

    const ownerPhoneConflict = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Owner Phone Member',
        phone: '+91 98450 11220',
      },
    });
    assert.equal(ownerPhoneConflict.status, 400);

    // 4. Gym Owner creates member with phone number (email optional) -> 201
    const meridianPlan = store.plans.find(
      (p) => p.gymId === 'gym-meridian' && p.status === 'ACTIVE'
    );
    assert.ok(meridianPlan, 'Expected an active Meridian plan');
    const createRes = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Ananya Verma',
        phone: '98450 88776', // 10-digit Indian phone normalized to +919845088776
        planId: meridianPlan.id,
      },
    });
    assert.equal(createRes.status, 201);
    const createdMember = createRes.data.member as {
      id: string;
      userId: string;
      phone: string;
    };
    assert.ok(createdMember.id);
    assert.ok(createdMember.userId);
    assert.equal(createdMember.phone, '+91 98450 88776');

    // Duplicate phone number rejected across normalized formats (400)
    const dupPhone = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Duplicate Phone',
        phone: '+919845088776',
      },
    });
    assert.equal(dupPhone.status, 400);

    const memberCountAfterCreate = store.members.length;
    const userCountAfterCreate = store.users.length;

    // 5. Unknown phone number attempting Member Login is rejected with exact copy & creates ZERO accounts
    const unknownMemberToken = signTestFirebaseIdToken({
      sub: 'fb-uid-unknown-member',
      phone_number: '+919999900001',
    });
    const unknownRes = await apiJson('/api/auth/member/firebase-session', {
      method: 'POST',
      body: {
        idToken: unknownMemberToken,
        // Tampered client fields MUST be ignored
        phone: '+919845088776',
        gymId: 'gym-meridian',
        role: 'GYM_MEMBER',
      },
    });
    assert.equal(unknownRes.status, 403);
    assert.equal(unknownRes.data.code, 'UNREGISTERED_MEMBER');
    assert.equal(
      unknownRes.data.error,
      "This phone number isn't registered with a GymFlow gym. Please contact your gym administrator."
    );
    assert.equal(store.members.length, memberCountAfterCreate);
    assert.equal(store.users.length, userCountAfterCreate);

    // 6. Role safety: Gym Owner phone attempting Member Login is rejected with clear guidance (403)
    const ownerPhoneOnMemberLogin = signTestFirebaseIdToken({
      sub: 'fb-uid-meridian-owner',
      phone_number: '+919845011220',
    });
    const wrongRoleOwnerRes = await apiJson('/api/auth/member/firebase-session', {
      method: 'POST',
      body: { idToken: ownerPhoneOnMemberLogin },
    });
    assert.equal(wrongRoleOwnerRes.status, 403);
    assert.equal(wrongRoleOwnerRes.data.code, 'WRONG_ROLE_LOGIN');

    // 7. First-time Member Firebase Phone OTP login links UID atomically & resolves gym tenant
    const ananyaFirebaseToken = signTestFirebaseIdToken({
      sub: 'fb-uid-ananya-001',
      phone_number: '+919845088776',
    });
    const firstMemberLogin = await apiJson('/api/auth/member/firebase-session', {
      method: 'POST',
      body: { idToken: ananyaFirebaseToken },
    });
    assert.equal(firstMemberLogin.status, 200);
    assert.equal(firstMemberLogin.data.firstLoginLinked, true);
    const memberUser = firstMemberLogin.data.user as {
      id: string;
      role: string;
      gymId: string;
      memberId: string;
      phone: string;
    };
    assert.equal(memberUser.role, 'GYM_MEMBER');
    assert.equal(memberUser.gymId, 'gym-meridian');
    assert.equal(memberUser.memberId, createdMember.id);
    assert.equal(memberUser.phone, '+919845088776');
    assert.ok(firstMemberLogin.setCookie.includes('__session='));
    assert.ok(firstMemberLogin.setCookie.includes('HttpOnly'));
    assert.ok(firstMemberLogin.setCookie.includes('SameSite=Lax'));

    const memberCookiePair = firstMemberLogin.setCookie.split(';')[0];
    // Verify legacy gymflow_session cookie name still authenticates on read during migration
    const legacyCookiePair = memberCookiePair.replace(/^__session=/, 'gymflow_session=');
    const legacyMeRes = await apiJson('/api/auth/me', {
      method: 'GET',
      headers: { Cookie: legacyCookiePair },
    });
    assert.equal(legacyMeRes.status, 200);

    // Verify read-only health endpoint returns safe non-secret status
    const healthRes = await apiJson('/api/health', { method: 'GET' });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.data.status, 'ok');
    assert.equal(healthRes.data.ok, true);
    assert.equal(healthRes.data.service, 'gymflow-api');
    assert.equal(healthRes.data.project, 'gymflow-saas-prod');

    // 8. Security: different Firebase UID attempting to claim already-linked member phone is blocked (409)
    const hijackMemberToken = signTestFirebaseIdToken({
      sub: 'fb-uid-attacker-member',
      phone_number: '+919845088776',
    });
    const hijackMemberRes = await apiJson('/api/auth/member/firebase-session', {
      method: 'POST',
      body: { idToken: hijackMemberToken },
    });
    assert.equal(hijackMemberRes.status, 409);
    assert.equal(hijackMemberRes.data.code, 'UID_ALREADY_LINKED');

    // 9. Returning Member skips OTP via HttpOnly cookie AND via unified Firebase session restore
    const memberMe = await apiJson('/api/auth/me', { cookie: memberCookiePair });
    assert.equal(memberMe.status, 200);
    assert.equal((memberMe.data.user as { memberId: string }).memberId, createdMember.id);

    const memberFirebaseRestore = await apiJson('/api/auth/firebase-session/restore', {
      method: 'POST',
      body: { idToken: ananyaFirebaseToken },
    });
    assert.equal(memberFirebaseRestore.status, 200);
    assert.equal(memberFirebaseRestore.data.firstLoginLinked, false);
    assert.equal(
      (memberFirebaseRestore.data.user as { memberId: string }).memberId,
      createdMember.id
    );
    assert.equal(store.members.length, memberCountAfterCreate);

    // Member accesses own Member Dashboard & is strictly isolated from other gyms / Owner / Platform routes
    const memberDash = await apiJson('/api/member/dashboard', {
      cookie: memberCookiePair,
    });
    assert.equal(memberDash.status, 200);
    assert.equal(
      (await apiJson('/api/member/profile/mem-priya', { cookie: memberCookiePair })).status,
      403
    );
    assert.equal(
      (await apiJson('/api/gym/gym-meridian/dashboard', { cookie: memberCookiePair })).status,
      403
    );
    assert.equal(
      (await apiJson('/api/gym/gym-foundry/dashboard', { cookie: memberCookiePair })).status,
      403
    );
    assert.equal(
      (await apiJson('/api/platform/dashboard', { cookie: memberCookiePair })).status,
      403
    );

    // 10. Gym Owner Phone + OTP login & unified Firebase restore still work cleanly
    const ownerOtpLogin = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: ownerPhoneOnMemberLogin },
    });
    assert.equal(ownerOtpLogin.status, 200);
    assert.equal((ownerOtpLogin.data.user as { role: string }).role, 'GYM_OWNER');
    assert.equal((ownerOtpLogin.data.user as { gymId: string }).gymId, 'gym-meridian');

    const ownerFirebaseRestore = await apiJson('/api/auth/firebase-session/restore', {
      method: 'POST',
      body: { idToken: ownerPhoneOnMemberLogin },
    });
    assert.equal(ownerFirebaseRestore.status, 200);
    assert.equal((ownerFirebaseRestore.data.user as { role: string }).role, 'GYM_OWNER');

    // 11. Logout clears the HttpOnly session cookie
    const logoutRes = await apiJson('/api/auth/logout', { method: 'POST' });
    assert.equal(logoutRes.status, 200);
    assert.ok(logoutRes.setCookie.includes('Max-Age=0'));

    // 12. Archiving member immediately revokes cookie session & blocks Firebase OTP login
    const archiveRes = await apiJson(
      `/api/gym/gym-meridian/members/${createdMember.id}/archive`,
      {
        method: 'POST',
        token: ownerToken,
        body: { restore: false },
      }
    );
    assert.equal(archiveRes.status, 200);

    const revokedMe = await apiJson('/api/auth/me', { cookie: memberCookiePair });
    assert.equal(revokedMe.status, 401);

    const archivedOtpLogin = await apiJson('/api/auth/member/firebase-session', {
      method: 'POST',
      body: { idToken: ananyaFirebaseToken },
    });
    assert.equal(archivedOtpLogin.status, 403);
    assert.equal(archivedOtpLogin.data.code, 'MEMBER_INACTIVE');

    // Restoring member re-enables Firebase OTP sign-in cleanly
    const restoreRes = await apiJson(
      `/api/gym/gym-meridian/members/${createdMember.id}/archive`,
      {
        method: 'POST',
        token: ownerToken,
        body: { restore: true },
      }
    );
    assert.equal(restoreRes.status, 200);

    const restoredOtpLogin = await apiJson('/api/auth/member/firebase-session', {
      method: 'POST',
      body: { idToken: ananyaFirebaseToken },
    });
    assert.equal(restoredOtpLogin.status, 200);
    assert.equal(restoredOtpLogin.data.firstLoginLinked, false);
  });

  it('enforces strict Super Admin authorization and exact gym-name confirmation for tenant deletion', async () => {
    const superAdminToken = await loginDemo('super-admin');
    const ownerToken = await loginDemo('owner-meridian');
    const staffToken = await loginDemo('staff-meridian');
    const memberToken = await loginDemo('member-marcus');

    // Unauthenticated callers rejected (401)
    assert.equal(
      (await apiJson('/api/platform/gyms/gym-meridian/deletion-summary')).status,
      401
    );
    assert.equal(
      (
        await apiJson('/api/platform/gyms/gym-meridian', {
          method: 'DELETE',
          body: { confirmGymName: 'Meridian Strength Club' },
        })
      ).status,
      401
    );

    // Gym Owner, Staff, and Member strictly forbidden (403)
    for (const nonAdminToken of [ownerToken, staffToken, memberToken]) {
      const summaryDenied = await apiJson(
        '/api/platform/gyms/gym-meridian/deletion-summary',
        { token: nonAdminToken }
      );
      assert.equal(summaryDenied.status, 403);

      const deleteDenied = await apiJson('/api/platform/gyms/gym-meridian', {
        method: 'DELETE',
        token: nonAdminToken,
        body: { confirmGymName: 'Meridian Strength Club' },
      });
      assert.equal(deleteDenied.status, 403);
    }

    // Non-existent tenant returns 404
    const missingSummary = await apiJson(
      '/api/platform/gyms/gym-does-not-exist/deletion-summary',
      { token: superAdminToken }
    );
    assert.equal(missingSummary.status, 404);

    const missingDelete = await apiJson('/api/platform/gyms/gym-does-not-exist', {
      method: 'DELETE',
      token: superAdminToken,
      body: { confirmGymName: 'Ghost Gym' },
    });
    assert.equal(missingDelete.status, 404);

    // Exact gym-name confirmation enforced on backend (empty, partial, wrong case all fail)
    const meridianName = store.gyms.find((g) => g.id === 'gym-meridian')!.name;
    for (const badConfirm of [
      '',
      meridianName.slice(0, 5),
      meridianName.toLowerCase(),
      `${meridianName} `,
    ]) {
      const mismatchRes = await apiJson('/api/platform/gyms/gym-meridian', {
        method: 'DELETE',
        token: superAdminToken,
        body: { confirmGymName: badConfirm },
      });
      assert.equal(mismatchRes.status, 400);
      assert.equal(mismatchRes.data.code, 'CONFIRMATION_MISMATCH');
    }

    // Meridian remains completely intact
    assert.ok(store.gyms.some((g) => g.id === 'gym-meridian'));
  });

  it('permanently deletes all tenant-scoped data while preserving other tenants, Super Admins, and surviving platform audit records', async () => {
    const superAdminToken = await loginDemo('super-admin');
    const meridianBefore = {
      members: store.members.filter((m) => m.gymId === 'gym-meridian').length,
      payments: store.payments.filter((p) => p.gymId === 'gym-meridian').length,
      attendance: store.attendance.filter((a) => a.gymId === 'gym-meridian').length,
      superAdmins: store.users.filter((u) => u.role === 'SUPER_ADMIN').length,
    };

    // 1. Create a brand-new tenant via Super Admin API
    const createRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Ironclad Delete Lab',
        address: 'Indiranagar, Bengaluru',
        phone: '+91 80 4123 7777',
        ownerName: 'Vikram Rao',
        ownerPhone: '+919845077881',
        ownerEmail: 'vikram.delete.lab@gymflow.io',
        billingInterval: 'MONTHLY',
        priceMinor: 450_000,
      },
    });
    assert.equal(createRes.status, 201);
    const createdGym = createRes.data.gym as { id: string; name: string };
    const gymId = createdGym.id;

    // 2. Authenticate the new owner via Firebase OTP so they hold an active session
    const ownerFbToken = signTestFirebaseIdToken({
      sub: 'fb-uid-ironclad-owner',
      phone_number: '+919845077881',
    });
    const ownerLoginRes = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: ownerFbToken },
    });
    assert.equal(ownerLoginRes.status, 200);
    const ownerToken = String(ownerLoginRes.data.token);

    // 3. Populate every tenant-scoped collection (plan, staff, member + membership + invoice + payment, attendance, notification, announcement)
    const planRes = await apiJson(`/api/gym/${gymId}/plans`, {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Monthly Elite',
        durationType: 'MONTHLY',
        durationValue: 1,
        priceMinor: 250_000,
      },
    });
    assert.equal(planRes.status, 201);
    const plan = planRes.data.plan as { id: string };

    const memberRes = await apiJson(`/api/gym/${gymId}/members`, {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Rohan Delete Test',
        phone: '+919845077882',
        email: 'rohan.delete.lab@gymflow.io',
        planId: plan.id,
        initialPaymentMinor: 295_000,
        paymentMethod: 'UPI',
      },
    });
    assert.equal(memberRes.status, 201);
    const createdMember = memberRes.data.member as { id: string };

    // Link member via Firebase OTP
    const memberFbToken = signTestFirebaseIdToken({
      sub: 'fb-uid-ironclad-member',
      phone_number: '+919845077882',
    });
    const memberLoginRes = await apiJson('/api/auth/member/firebase-session', {
      method: 'POST',
      body: { idToken: memberFbToken },
    });
    assert.equal(memberLoginRes.status, 200);
    const memberToken = String(memberLoginRes.data.token);

    // Manual attendance check-in
    const attRes = await apiJson(`/api/gym/${gymId}/attendance/manual`, {
      method: 'POST',
      token: ownerToken,
      body: { memberId: createdMember.id, reason: 'Walk-in check-in' },
    });
    assert.equal(attRes.status, 201);

    // Add a tenant announcement and notification
    store.announcements.push({
      id: `ann-${gymId}-1`,
      gymId,
      title: 'Lab Notice',
      body: 'Scheduled maintenance',
      publishedAt: new Date().toISOString(),
      authorName: 'Vikram Rao',
    });
    store.addNotification({
      dedupeKey: `notif-${gymId}-1`,
      gymId,
      recipientRole: 'OWNER',
      recipientUserId: null,
      memberId: null,
      category: 'SYSTEM',
      title: 'Welcome',
      message: 'Tenant initialized',
    });

    // Newly created trial tenant starts with 0 SaaS invoices and 0 SaaS payments.
    // Simulate trial expiry and record a SaaS payment so deletion also proves SaaS billing records are purged.
    const deleteLabSub = store.saasSubscriptions.find((s) => s.gymId === gymId)!;
    assert.equal(store.saasInvoices.filter((i) => i.gymId === gymId).length, 0);
    assert.equal(store.saasPayments.filter((p) => p.gymId === gymId).length, 0);
    deleteLabSub.endDateIso = '2026-11-20';
    const saasPayRes = await apiJson(`/api/platform/gyms/${gymId}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 450_000,
        paymentMethod: 'UPI',
        paymentDateIso: '2026-11-30',
        idempotencyKey: `delete-lab-pay-${gymId}`,
      },
    });
    assert.equal(saasPayRes.status, 201);

    // 4. Verify live deletion summary accurately reflects associated records
    const summaryRes = await apiJson(
      `/api/platform/gyms/${gymId}/deletion-summary`,
      { token: superAdminToken }
    );
    assert.equal(summaryRes.status, 200);
    const summary = summaryRes.data.summary as {
      gymId: string;
      gymName: string;
      counts: Record<string, number>;
      totalAssociatedRecords: number;
    };
    assert.equal(summary.gymId, gymId);
    assert.equal(summary.gymName, 'Ironclad Delete Lab');
    assert.ok(summary.counts.members >= 1);
    assert.ok(summary.counts.memberships >= 1);
    assert.ok(summary.counts.attendance >= 1);
    assert.ok(summary.counts.plans >= 1);
    assert.ok(summary.counts.invoices >= 1);
    assert.ok(summary.counts.payments >= 1);
    assert.ok(summary.counts.kiosks >= 1);
    assert.ok(summary.counts.saasSubscriptions >= 1);
    assert.ok(summary.counts.saasInvoices >= 1);
    assert.ok(summary.counts.saasPayments >= 1);

    // 5. Execute permanent deletion with exact gym name
    const deleteRes = await apiJson(`/api/platform/gyms/${gymId}`, {
      method: 'DELETE',
      token: superAdminToken,
      body: { confirmGymName: 'Ironclad Delete Lab' },
    });
    assert.equal(deleteRes.status, 200);
    assert.equal(deleteRes.data.deleted, true);
    assert.equal(deleteRes.data.tenantId, gymId);

    // 6. Verify ZERO tenant-owned records remain across every collection
    assert.equal(store.gyms.filter((g) => g.id === gymId).length, 0);
    assert.equal(store.users.filter((u) => u.gymId === gymId).length, 0);
    assert.equal(store.staff.filter((s) => s.gymId === gymId).length, 0);
    assert.equal(store.members.filter((m) => m.gymId === gymId).length, 0);
    assert.equal(store.memberships.filter((ms) => ms.gymId === gymId).length, 0);
    assert.equal(store.plans.filter((p) => p.gymId === gymId).length, 0);
    assert.equal(store.attendance.filter((a) => a.gymId === gymId).length, 0);
    assert.equal(store.invoices.filter((i) => i.gymId === gymId).length, 0);
    assert.equal(store.payments.filter((p) => p.gymId === gymId).length, 0);
    assert.equal(store.kiosks.filter((k) => k.gymId === gymId).length, 0);
    assert.equal(store.notifications.filter((n) => n.gymId === gymId).length, 0);
    assert.equal(store.announcements.filter((a) => a.gymId === gymId).length, 0);
    assert.equal(store.saasSubscriptions.filter((s) => s.gymId === gymId).length, 0);
    assert.equal(store.saasInvoices.filter((i) => i.gymId === gymId).length, 0);
    assert.equal(store.saasPayments.filter((p) => p.gymId === gymId).length, 0);
    assert.equal(
      store.auditLogs.filter((l) => l.scope === 'GYM' && l.gymId === gymId).length,
      0
    );

    // 7. Deleted tenant's users immediately lose access & cannot re-authenticate into deleted tenant
    assert.equal((await apiJson('/api/auth/me', { token: ownerToken })).status, 401);
    assert.equal((await apiJson('/api/auth/me', { token: memberToken })).status, 401);
    assert.equal(
      (
        await apiJson('/api/auth/owner/firebase-session', {
          method: 'POST',
          body: { idToken: ownerFbToken },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson('/api/auth/member/firebase-session', {
          method: 'POST',
          body: { idToken: memberFbToken },
        })
      ).status,
      403
    );

    // 8. Other tenants and Super Admin accounts are completely unaffected
    assert.equal(
      store.members.filter((m) => m.gymId === 'gym-meridian').length,
      meridianBefore.members
    );
    assert.equal(
      store.payments.filter((p) => p.gymId === 'gym-meridian').length,
      meridianBefore.payments
    );
    assert.equal(
      store.attendance.filter((a) => a.gymId === 'gym-meridian').length,
      meridianBefore.attendance
    );
    assert.equal(
      store.users.filter((u) => u.role === 'SUPER_ADMIN').length,
      meridianBefore.superAdmins
    );

    // 9. Surviving platform audit trail & structured deletion audit record exist outside tenant data
    const deletionAudit = store.tenantDeletionAudits.find(
      (a) => a.tenantId === gymId && a.status === 'COMPLETED'
    );
    assert.ok(deletionAudit, 'Expected surviving TenantDeletionAuditRecord');
    assert.equal(deletionAudit.gymName, 'Ironclad Delete Lab');
    assert.ok(deletionAudit.superAdminUserId);
    assert.ok(deletionAudit.initiatedAt);
    assert.ok(deletionAudit.completedAt);

    const initiatedLog = store.auditLogs.find(
      (l) =>
        l.scope === 'PLATFORM' &&
        l.gymId === null &&
        l.targetId === gymId &&
        l.action === 'TENANT_DELETION_INITIATED'
    );
    const completedLog = store.auditLogs.find(
      (l) =>
        l.scope === 'PLATFORM' &&
        l.gymId === null &&
        l.targetId === gymId &&
        l.action === 'TENANT_DELETION_COMPLETED'
    );
    assert.ok(initiatedLog, 'Expected surviving TENANT_DELETION_INITIATED platform audit log');
    assert.ok(completedLog, 'Expected surviving TENANT_DELETION_COMPLETED platform audit log');
  });

  it('handles large tenants via multi-batch pagination and supports safe retry after partial deletion failure', async () => {
    const superAdminToken = await loginDemo('super-admin');
    const superAdminUser = store.resolveSessionUser(
      store.users.find((u) => u.demoKey === 'super-admin')!.id
    )!;

    // Create a tenant to test both batch pagination (>120 records) and mid-deletion failure + retry
    const createRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Retry Batch Barbell',
        address: 'Koramangala, Bengaluru',
        phone: '+91 80 4123 8888',
        ownerName: 'Meera Retry',
        ownerPhone: '+919845077890',
        ownerEmail: 'meera.retry.lab@gymflow.io',
        billingInterval: 'MONTHLY',
        priceMinor: 450_000,
      },
    });
    assert.equal(createRes.status, 201);
    const createdGym = createRes.data.gym as { id: string; name: string };
    const gymId = createdGym.id;

    // Seed 125 attendance records so deletion exercises multi-batch pagination (batchSize = 25 -> 5 batches for attendance alone)
    for (let i = 0; i < 125; i++) {
      store.attendance.push({
        id: `att-batch-${gymId}-${i}`,
        gymId,
        memberId: `mem-batch-${i}`,
        memberName: `Batch Member ${i}`,
        memberCode: `RBB-2026-${String(i).padStart(6, '0')}`,
        membershipId: null,
        checkInDate: '2026-11-30',
        checkInTime: '07:00 AM',
        checkInHour: 7,
        checkOutTime: null,
        method: 'MANUAL_STAFF',
        kioskId: null,
        status: 'SUCCESS',
        note: '',
        createdAt: new Date().toISOString(),
        timestampMs: Date.now() - i * 1000,
      });
    }

    // 1. Simulate a partial failure at stage 'saasInvoices' (after attendance batches already cleared)
    const failedResult = store.deleteTenantSafely({
      gymId,
      confirmGymName: 'Retry Batch Barbell',
      actor: superAdminUser,
      batchSize: 25,
      onBeforeStage: (stage) => {
        if (stage === 'saasInvoices') {
          throw new Error('Simulated transient storage timeout');
        }
      },
    });
    assert.equal(failedResult.ok, false);
    if (!failedResult.ok) {
      assert.equal(failedResult.code, 'DELETION_FAILED');
      assert.equal(failedResult.auditRecord?.status, 'FAILED');
      assert.equal(failedResult.auditRecord?.failedStage, 'saasInvoices');
      assert.ok(failedResult.auditRecord!.batchesExecuted >= 5);
    }

    // Tenant stays locked in FAILED state so normal operations cannot resume
    const lockedGym = store.gyms.find((g) => g.id === gymId);
    assert.ok(lockedGym);
    assert.equal(lockedGym.deletionState, 'FAILED');
    assert.equal(lockedGym.status, 'CANCELLED');

    const editBlocked = await apiJson(`/api/platform/gyms/${gymId}`, {
      method: 'PATCH',
      token: superAdminToken,
      body: { name: 'Should Be Blocked' },
    });
    assert.equal(editBlocked.status, 409);

    const reactivateBlocked = await apiJson(`/api/platform/gyms/${gymId}/status`, {
      method: 'PATCH',
      token: superAdminToken,
      body: { status: 'ACTIVE' },
    });
    assert.equal(reactivateBlocked.status, 409);

    const gymDashBlocked = await apiJson(`/api/gym/${gymId}/dashboard`, {
      token: superAdminToken,
    });
    assert.equal(gymDashBlocked.status, 409);

    const failedAuditLog = store.auditLogs.find(
      (l) =>
        l.scope === 'PLATFORM' &&
        l.targetId === gymId &&
        l.action === 'TENANT_DELETION_FAILED'
    );
    assert.ok(failedAuditLog, 'Expected surviving TENANT_DELETION_FAILED audit log');

    // 2. Safely retry deletion via HTTP DELETE endpoint -> succeeds and removes remaining records
    const retryRes = await apiJson(`/api/platform/gyms/${gymId}`, {
      method: 'DELETE',
      token: superAdminToken,
      body: { confirmGymName: 'Retry Batch Barbell' },
    });
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.data.deleted, true);

    assert.equal(store.gyms.filter((g) => g.id === gymId).length, 0);
    assert.equal(store.attendance.filter((a) => a.gymId === gymId).length, 0);
    assert.equal(store.saasInvoices.filter((i) => i.gymId === gymId).length, 0);
    assert.equal(store.saasSubscriptions.filter((s) => s.gymId === gymId).length, 0);

    const retriedLog = store.auditLogs.find(
      (l) =>
        l.scope === 'PLATFORM' &&
        l.targetId === gymId &&
        l.action === 'TENANT_DELETION_RETRIED'
    );
    const completedLog = store.auditLogs.find(
      (l) =>
        l.scope === 'PLATFORM' &&
        l.targetId === gymId &&
        l.action === 'TENANT_DELETION_COMPLETED'
    );
    assert.ok(retriedLog, 'Expected TENANT_DELETION_RETRIED platform audit log');
    assert.ok(completedLog, 'Expected TENANT_DELETION_COMPLETED platform audit log');
  });

  it('enforces payment-first reactivation blocking for overdue/cancelled tenants, auto-restores after full settlement, and restricts paid tenant reactivation to Super Admin', async () => {
    const superAdminToken = await loginDemo('super-admin');
    const ownerToken = await loginDemo('owner-meridian');
    const staffToken = await loginDemo('staff-meridian');
    const memberToken = await loginDemo('member-marcus');

    // 1. Provision a dedicated overdue suspended tenant so this test is self-contained
    const createOverdueRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Overdue Payment Lab',
        address: 'Bandra West, Mumbai',
        ownerName: 'Nikhil Mehta',
        ownerPhone: '+919820199881',
        billingInterval: 'MONTHLY',
        priceMinor: 350_000,
      },
    });
    assert.equal(createOverdueRes.status, 201);
    const overdueGymId = (createOverdueRes.data.gym as { id: string }).id;
    const overdueGym = store.gyms.find((g) => g.id === overdueGymId)!;
    const overdueSub = store.saasSubscriptions.find(
      (s) => s.gymId === overdueGymId
    )!;
    overdueGym.status = 'SUSPENDED';
    overdueSub.status = 'PAST_DUE';
    overdueSub.endDateIso = '2026-11-20';
    store.saasInvoices.unshift({
      id: `sinv-overdue-${overdueGymId}`,
      gymId: overdueGymId,
      totalMinor: 350_000,
      amountPaidMinor: 0,
      status: 'OVERDUE',
      dueDateIso: '2026-11-20',
      paidDateIso: null,
    });

    const initialDash = await apiJson('/api/platform/dashboard', {
      token: superAdminToken,
    });
    assert.equal(initialDash.status, 200);
    const dashGyms = initialDash.data.gyms as Array<{
      id: string;
      status: string;
      canRecordPayment: boolean;
      canReactivate: boolean;
      paymentStatus: string;
      outstandingMinor: number;
    }>;
    const overdueRow = dashGyms.find((g) => g.id === overdueGymId);
    assert.equal(overdueRow?.canRecordPayment, true);
    assert.equal(overdueRow?.canReactivate, false);
    assert.equal(overdueRow?.paymentStatus, 'OVERDUE');

    // Backend rejects direct reactivation attempt while overdue/unpaid (409)
    const overdueReactivateBlocked = await apiJson(
      `/api/platform/gyms/${overdueGymId}/status`,
      {
        method: 'PATCH',
        token: superAdminToken,
        body: { status: 'ACTIVE' },
      }
    );
    assert.equal(overdueReactivateBlocked.status, 409);
    assert.equal(
      overdueReactivateBlocked.data.code,
      'PAYMENT_REQUIRED_FOR_REACTIVATION'
    );
    assert.equal(overdueGym.status, 'SUSPENDED');

    // 2. Cancelled tenant (gym-pulse) CANNOT be reactivated directly (409)
    const pulseRow = dashGyms.find((g) => g.id === 'gym-pulse');
    assert.equal(pulseRow?.canRecordPayment, false);
    assert.equal(pulseRow?.canReactivate, false);
    const cancelledReactivateBlocked = await apiJson(
      '/api/platform/gyms/gym-pulse/status',
      {
        method: 'PATCH',
        token: superAdminToken,
        body: { status: 'ACTIVE' },
      }
    );
    assert.equal(cancelledReactivateBlocked.status, 409);
    assert.equal(
      cancelledReactivateBlocked.data.code,
      'TENANT_CANCELLED_CANNOT_REACTIVATE'
    );

    // 3. Partial payment leaves tenant SUSPENDED and still blocks reactivation
    const partialPay = await apiJson(
      `/api/platform/gyms/${overdueGymId}/payments`,
      {
        method: 'POST',
        token: superAdminToken,
        body: {
          amountMinor: 150_000,
          paymentMethod: 'UPI',
          paymentDateIso: '2026-11-30',
          idempotencyKey: 'pay-first-partial-1',
        },
      }
    );
    assert.equal(partialPay.status, 201);
    assert.equal(partialPay.data.autoReactivated, false);
    assert.equal(partialPay.data.outstandingMinor, 200_000);
    assert.equal(overdueGym.status, 'SUSPENDED');

    const partialReactivateBlocked = await apiJson(
      `/api/platform/gyms/${overdueGymId}/status`,
      {
        method: 'PATCH',
        token: superAdminToken,
        body: { status: 'ACTIVE' },
      }
    );
    assert.equal(partialReactivateBlocked.status, 409);
    assert.equal(
      partialReactivateBlocked.data.code,
      'PAYMENT_REQUIRED_FOR_REACTIVATION'
    );

    // 4. Settling remaining balance clears outstandingMinor to 0 and automatically restores access
    const finalPay = await apiJson(
      `/api/platform/gyms/${overdueGymId}/payments`,
      {
        method: 'POST',
        token: superAdminToken,
        body: {
          amountMinor: 200_000,
          paymentMethod: 'BANK_TRANSFER',
          paymentDateIso: '2026-11-30',
          idempotencyKey: 'pay-first-final-2',
        },
      }
    );
    assert.equal(finalPay.status, 201);
    assert.equal(finalPay.data.outstandingMinor, 0);
    assert.equal(finalPay.data.autoReactivated, true);
    assert.equal(overdueGym.status, 'ACTIVE');
    assert.equal(
      store.saasSubscriptions.find((s) => s.gymId === overdueGymId)?.status,
      'ACTIVE'
    );
    assert.ok(
      store.auditLogs.some(
        (l) =>
          l.scope === 'PLATFORM' &&
          l.targetId === overdueGymId &&
          l.action === 'GYM_AUTO_REACTIVATED_ON_PAYMENT'
      ),
      'Expected GYM_AUTO_REACTIVATED_ON_PAYMENT audit log'
    );

    // 5. Suspended fully-paid tenant with valid subscription (gym-foundry) shows Reactivate,
    //    rejects unauthorized roles (401/403), and allows Super Admin reactivation (200)
    const suspendFoundry = await apiJson(
      '/api/platform/gyms/gym-foundry/status',
      {
        method: 'PATCH',
        token: superAdminToken,
        body: { status: 'SUSPENDED' },
      }
    );
    assert.equal(suspendFoundry.status, 200);
    const foundryGym = store.gyms.find((g) => g.id === 'gym-foundry')!;
    assert.equal(foundryGym.status, 'SUSPENDED');
    assert.equal(
      store.saasSubscriptions.find((s) => s.gymId === 'gym-foundry')?.status,
      'ACTIVE'
    );

    const postSuspendDash = await apiJson('/api/platform/dashboard', {
      token: superAdminToken,
    });
    const foundryRow = (
      postSuspendDash.data.gyms as Array<{
        id: string;
        canRecordPayment: boolean;
        canReactivate: boolean;
      }>
    ).find((g) => g.id === 'gym-foundry');
    assert.equal(foundryRow?.canRecordPayment, false);
    assert.equal(foundryRow?.canReactivate, true);

    // Unauthenticated & non-Super-Admin roles rejected (401 / 403)
    assert.equal(
      (
        await apiJson('/api/platform/gyms/gym-foundry/status', {
          method: 'PATCH',
          body: { status: 'ACTIVE' },
        })
      ).status,
      401
    );
    for (const token of [ownerToken, staffToken, memberToken]) {
      const denied = await apiJson('/api/platform/gyms/gym-foundry/status', {
        method: 'PATCH',
        token,
        body: { status: 'ACTIVE' },
      });
      assert.equal(denied.status, 403);
      assert.equal(foundryGym.status, 'SUSPENDED');
    }

    // Invalid status payload (400) & missing gym (404)
    assert.equal(
      (
        await apiJson('/api/platform/gyms/gym-foundry/status', {
          method: 'PATCH',
          token: superAdminToken,
          body: { status: 'INVALID_STATUS' },
        })
      ).status,
      400
    );
    assert.equal(
      (
        await apiJson('/api/platform/gyms/gym-nonexistent/status', {
          method: 'PATCH',
          token: superAdminToken,
          body: { status: 'ACTIVE' },
        })
      ).status,
      404
    );

    // Authorized Super Admin reactivates paid suspended tenant -> ACTIVE
    const reactivateFoundry = await apiJson(
      '/api/platform/gyms/gym-foundry/status',
      {
        method: 'PATCH',
        token: superAdminToken,
        body: { status: 'ACTIVE' },
      }
    );
    assert.equal(reactivateFoundry.status, 200);
    assert.equal(foundryGym.status, 'ACTIVE');
    assert.ok(
      store.auditLogs.some(
        (l) =>
          l.scope === 'PLATFORM' &&
          l.targetId === 'gym-foundry' &&
          l.action === 'GYM_STATUS_ACTIVE'
      ),
      'Expected GYM_STATUS_ACTIVE platform audit entry'
    );
  });

  it('provisions newly created gyms with a 7-day unpaid Trial, allows normal access during trial, blocks expired trials with payment-required, and requires full payment before activation', async () => {
    const superAdminToken = await loginDemo('super-admin');

    // 1. Super Admin creates a new gym -> 7-day TRIAL, ZERO payment records, ZERO invoices
    const createRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Vanguard Trial Athletics',
        address: 'Jubilee Hills, Hyderabad',
        ownerName: 'Siddharth Nair',
        ownerPhone: '+919848011223',
        billingInterval: 'MONTHLY',
        priceMinor: 400_000,
      },
    });
    assert.equal(createRes.status, 201);
    const createdGym = createRes.data.gym as { id: string; status: string; name: string };
    const createdSub = createRes.data.subscription as {
      id: string;
      status: string;
      startDateIso: string;
      endDateIso: string;
      priceMinor: number;
    };
    assert.equal(createdGym.status, 'TRIAL');
    assert.equal(createdSub.status, 'TRIAL');
    assert.equal(store.saasPayments.filter((p) => p.gymId === createdGym.id).length, 0);
    assert.equal(store.saasInvoices.filter((i) => i.gymId === createdGym.id).length, 0);

    // Exact 7-day trial duration
    const startMs = Date.parse(`${createdSub.startDateIso}T00:00:00Z`);
    const endMs = Date.parse(`${createdSub.endDateIso}T00:00:00Z`);
    assert.equal((endMs - startMs) / (24 * 60 * 60 * 1000), 7);

    // Platform dashboard exposes Trial state with early Record Payment enabled and NO Reactivate
    const dashTrial = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    assert.equal(dashTrial.status, 200);
    const trialRow = (
      dashTrial.data.gyms as Array<{
        id: string;
        status: string;
        paymentStatus: string;
        canRecordPayment: boolean;
        canReactivate: boolean;
        trialExpired: boolean;
        trialDaysRemaining: number | null;
      }>
    ).find((g) => g.id === createdGym.id);
    assert.equal(trialRow?.status, 'TRIAL');
    assert.equal(trialRow?.paymentStatus, 'TRIAL');
    assert.equal(trialRow?.canRecordPayment, true);
    assert.equal(trialRow?.canReactivate, false);
    assert.equal(trialRow?.trialExpired, false);
    assert.equal(trialRow?.trialDaysRemaining, 7);

    // Direct reactivation during unpaid trial MUST still fail (409)
    const reactivateDuringTrial = await apiJson(
      `/api/platform/gyms/${createdGym.id}/status`,
      {
        method: 'PATCH',
        token: superAdminToken,
        body: { status: 'ACTIVE' },
      }
    );
    assert.equal(reactivateDuringTrial.status, 409);
    assert.equal(reactivateDuringTrial.data.code, 'PAYMENT_REQUIRED_FOR_REACTIVATION');

    // Early payment on a separate active Trial tenant converts it directly to ACTIVE with idempotency protection
    const earlyCreateRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Early Convert Barbell',
        address: 'Indiranagar, Bengaluru',
        ownerName: 'Rohan Kulkarni',
        ownerPhone: '+919848099881',
        billingInterval: 'QUARTERLY',
        priceMinor: 1_200_000,
      },
    });
    assert.equal(earlyCreateRes.status, 201);
    const earlyGym = earlyCreateRes.data.gym as { id: string; status: string };
    const earlySub = earlyCreateRes.data.subscription as { id: string; status: string };
    assert.equal(earlyGym.status, 'TRIAL');
    assert.equal(earlySub.status, 'TRIAL');

    const earlyPayRes = await apiJson(
      `/api/platform/gyms/${earlyGym.id}/payments`,
      {
        method: 'POST',
        token: superAdminToken,
        body: {
          amountMinor: 1_200_000,
          paymentMethod: 'UPI',
          transactionReference: 'UTR-EARLY-TRIAL-01',
          idempotencyKey: 'early-trial-convert-idem-1',
        },
      }
    );
    assert.equal(earlyPayRes.status, 201);
    assert.equal(earlyPayRes.data.autoReactivated, true);
    assert.equal(earlyPayRes.data.outstandingMinor, 0);
    assert.equal((earlyPayRes.data.gym as { status: string }).status, 'ACTIVE');
    assert.equal(
      (earlyPayRes.data.subscription as { id: string; status: string }).id,
      earlySub.id
    );
    assert.equal(
      (earlyPayRes.data.subscription as { status: string }).status,
      'ACTIVE'
    );
    // No duplicate subscription created
    assert.equal(
      store.saasSubscriptions.filter((s) => s.gymId === earlyGym.id).length,
      1
    );
    assert.equal(
      store.saasPayments.filter((p) => p.gymId === earlyGym.id).length,
      1
    );
    assert.equal(
      store.saasInvoices.filter((i) => i.gymId === earlyGym.id).length,
      1
    );

    // Duplicate retry with same idempotencyKey MUST be blocked (409) without creating duplicates
    const duplicateEarlyPay = await apiJson(
      `/api/platform/gyms/${earlyGym.id}/payments`,
      {
        method: 'POST',
        token: superAdminToken,
        body: {
          amountMinor: 1_200_000,
          paymentMethod: 'UPI',
          transactionReference: 'UTR-EARLY-TRIAL-01',
          idempotencyKey: 'early-trial-convert-idem-1',
        },
      }
    );
    assert.equal(duplicateEarlyPay.status, 409);
    assert.equal(
      store.saasPayments.filter((p) => p.gymId === earlyGym.id).length,
      1
    );
    assert.equal(
      store.saasInvoices.filter((i) => i.gymId === earlyGym.id).length,
      1
    );

    // 2. During the 7-day trial, Gym Owner logs in via OTP and operates GymFlow normally
    const ownerFbToken = signTestFirebaseIdToken({
      sub: 'fb-uid-vanguard-owner',
      phone_number: '+919848011223',
    });
    const ownerLoginRes = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: ownerFbToken },
    });
    assert.equal(ownerLoginRes.status, 200);
    const ownerToken = String(ownerLoginRes.data.token);
    const ownerUser = ownerLoginRes.data.user as {
      trialInfo?: { endDateIso: string; daysRemaining: number };
      tenantAccessBlocked?: unknown;
    };
    assert.ok(ownerUser.trialInfo);
    assert.equal(ownerUser.trialInfo?.daysRemaining, 7);
    assert.equal(ownerUser.tenantAccessBlocked ?? null, null);

    const ownerDashTrial = await apiJson(`/api/gym/${createdGym.id}/dashboard`, {
      token: ownerToken,
    });
    assert.equal(ownerDashTrial.status, 200);

    const planDuringTrial = await apiJson(`/api/gym/${createdGym.id}/plans`, {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Trial Monthly Plan',
        durationType: 'MONTHLY',
        durationValue: 1,
        priceMinor: 200_000,
      },
    });
    assert.equal(planDuringTrial.status, 201);

    // 3. After the 7-day trial expires unpaid, block Owner access & show Payment Required
    const subRecord = store.saasSubscriptions.find((s) => s.gymId === createdGym.id)!;
    subRecord.endDateIso = '2026-11-25';

    const dashExpired = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    const expiredRow = (
      dashExpired.data.gyms as Array<{
        id: string;
        status: string;
        paymentStatus: string;
        canRecordPayment: boolean;
        canReactivate: boolean;
        trialExpired: boolean;
      }>
    ).find((g) => g.id === createdGym.id);
    assert.equal(expiredRow?.status, 'TRIAL');
    assert.equal(expiredRow?.paymentStatus, 'TRIAL_EXPIRED');
    assert.equal(expiredRow?.trialExpired, true);
    assert.equal(expiredRow?.canRecordPayment, true);
    assert.equal(expiredRow?.canReactivate, false);

    // Direct reactivation on expired unpaid trial MUST STILL FAIL (409)
    const reactivateExpiredBlocked = await apiJson(
      `/api/platform/gyms/${createdGym.id}/status`,
      {
        method: 'PATCH',
        token: superAdminToken,
        body: { status: 'ACTIVE' },
      }
    );
    assert.equal(reactivateExpiredBlocked.status, 409);
    assert.equal(reactivateExpiredBlocked.data.code, 'PAYMENT_REQUIRED_FOR_REACTIVATION');

    // Existing Owner session is blocked from operational routes with HTTP 402 + paymentRequired info
    const blockedDash = await apiJson(`/api/gym/${createdGym.id}/dashboard`, {
      token: ownerToken,
    });
    assert.equal(blockedDash.status, 402);
    assert.equal(blockedDash.data.code, 'TRIAL_EXPIRED_PAYMENT_REQUIRED');
    assert.ok(blockedDash.data.paymentRequired);

    // /api/auth/me exposes tenantAccessBlocked so frontend renders PaymentRequiredScreen
    const blockedMe = await apiJson('/api/auth/me', { token: ownerToken });
    assert.equal(blockedMe.status, 200);
    const blockedMeUser = blockedMe.data.user as {
      tenantAccessBlocked?: { code: string; amountDueMinor: number };
    };
    assert.equal(blockedMeUser.tenantAccessBlocked?.code, 'TRIAL_EXPIRED_PAYMENT_REQUIRED');
    assert.equal(blockedMeUser.tenantAccessBlocked?.amountDueMinor, 400_000);

    // Fresh Owner OTP login is rejected with 403 TRIAL_EXPIRED_PAYMENT_REQUIRED + paymentRequired details
    const blockedFreshLogin = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: ownerFbToken },
    });
    assert.equal(blockedFreshLogin.status, 403);
    assert.equal(blockedFreshLogin.data.code, 'TRIAL_EXPIRED_PAYMENT_REQUIRED');
    assert.ok(blockedFreshLogin.data.paymentRequired);

    // 4. Partial payment on expired trial records billing first, keeps tenant blocked & non-reactivatable
    const partialTrialPay = await apiJson(
      `/api/platform/gyms/${createdGym.id}/payments`,
      {
        method: 'POST',
        token: superAdminToken,
        body: {
          amountMinor: 150_000,
          paymentMethod: 'UPI',
          idempotencyKey: 'trial-expired-partial-1',
        },
      }
    );
    assert.equal(partialTrialPay.status, 201);
    assert.equal(partialTrialPay.data.autoReactivated, false);
    assert.equal(partialTrialPay.data.outstandingMinor, 250_000);
    assert.equal(store.gyms.find((g) => g.id === createdGym.id)?.status, 'TRIAL');
    assert.equal(
      store.saasSubscriptions.find((s) => s.gymId === createdGym.id)?.status,
      'TRIAL'
    );

    assert.equal(
      (await apiJson(`/api/gym/${createdGym.id}/dashboard`, { token: ownerToken })).status,
      402
    );
    assert.equal(
      (
        await apiJson(`/api/platform/gyms/${createdGym.id}/status`, {
          method: 'PATCH',
          token: superAdminToken,
          body: { status: 'ACTIVE' },
        })
      ).status,
      409
    );

    // 5. Full payment clears outstanding balance, activates paid subscription, and restores Owner access
    const finalTrialPay = await apiJson(
      `/api/platform/gyms/${createdGym.id}/payments`,
      {
        method: 'POST',
        token: superAdminToken,
        body: {
          amountMinor: 250_000,
          paymentMethod: 'BANK_TRANSFER',
          idempotencyKey: 'trial-expired-final-2',
        },
      }
    );
    assert.equal(finalTrialPay.status, 201);
    assert.equal(finalTrialPay.data.outstandingMinor, 0);
    assert.equal(finalTrialPay.data.autoReactivated, true);
    assert.equal(store.gyms.find((g) => g.id === createdGym.id)?.status, 'ACTIVE');
    assert.equal(
      store.saasSubscriptions.find((s) => s.gymId === createdGym.id)?.status,
      'ACTIVE'
    );

    // Gym Owner immediately regains dashboard & OTP login access with no payment block
    const restoredDash = await apiJson(`/api/gym/${createdGym.id}/dashboard`, {
      token: ownerToken,
    });
    assert.equal(restoredDash.status, 200);
    const restoredMe = await apiJson('/api/auth/me', { token: ownerToken });
    assert.equal(restoredMe.status, 200);
    assert.equal(
      (restoredMe.data.user as { tenantAccessBlocked?: unknown }).tenantAccessBlocked ?? null,
      null
    );
    const restoredOtpLogin = await apiJson('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: ownerFbToken },
    });
    assert.equal(restoredOtpLogin.status, 200);
  });

  it('supports Gym Owner attendance by date, attendance CSV export, enriched member details, and simplified partial/full payments with tenant isolation', async () => {
    const ownerToken = await loginDemo('owner-meridian');
    const foundryOwnerToken = await loginDemo('owner-foundry');

    // 1. Attendance by date: today, past date, future date (zero fabricated records), invalid date 400, cross-gym 403
    const todayAtt = await apiJson('/api/gym/gym-meridian/attendance', {
      token: ownerToken,
    });
    assert.equal(todayAtt.status, 200);
    assert.equal(todayAtt.data.isToday, true);
    assert.equal(todayAtt.data.isFutureDate, false);
    assert.equal(typeof todayAtt.data.selectedDateVisits, 'number');
    assert.equal(typeof todayAtt.data.selectedDateUniqueMembers, 'number');
    assert.equal(todayAtt.data.timezone, 'Asia/Kolkata');

    const futureAtt = await apiJson('/api/gym/gym-meridian/attendance?date=2099-12-31', {
      token: ownerToken,
    });
    assert.equal(futureAtt.status, 200);
    assert.equal(futureAtt.data.isFutureDate, true);
    assert.equal(futureAtt.data.selectedDateVisits, 0);
    assert.equal(futureAtt.data.selectedDateUniqueMembers, 0);
    assert.deepEqual(futureAtt.data.records, []);

    const invalidDateAtt = await apiJson('/api/gym/gym-meridian/attendance?date=2026-99-99', {
      token: ownerToken,
    });
    assert.equal(invalidDateAtt.status, 400);

    const crossGymAtt = await apiJson('/api/gym/gym-meridian/attendance', {
      token: foundryOwnerToken,
    });
    assert.equal(crossGymAtt.status, 403);

    // 2. Attendance CSV export (single date & date range, invalid range 400, cross-gym 403)
    const todayIso = String(todayAtt.data.todayIso);
    const singleCsvRes = await fetch(
      `${baseUrl}/api/gym/gym-meridian/attendance/export.csv?date=${encodeURIComponent(todayIso)}`,
      { headers: { Authorization: `Bearer ${ownerToken}` } }
    );
    assert.equal(singleCsvRes.status, 200);
    const singleCsvBuf = new Uint8Array(await singleCsvRes.arrayBuffer());
    assert.equal(singleCsvBuf[0], 0xef);
    assert.equal(singleCsvBuf[1], 0xbb);
    assert.equal(singleCsvBuf[2], 0xbf);
    const singleCsv = new TextDecoder('utf-8').decode(singleCsvBuf);
    assert.ok(
      singleCsv.startsWith(
        'Gym Name,Attendance Date,Member Name,Member ID,Phone Number,Check-In Time,Check-In Method,Attendance Status,Notes'
      )
    );

    const rangeCsvRes = await fetch(
      `${baseUrl}/api/gym/gym-meridian/attendance/export.csv?startDate=2026-01-01&endDate=${encodeURIComponent(todayIso)}`,
      { headers: { Authorization: `Bearer ${ownerToken}` } }
    );
    assert.equal(rangeCsvRes.status, 200);
    const rangeCsv = await rangeCsvRes.text();
    assert.ok(rangeCsv.includes('Meridian'));

    const invalidRangeCsv = await fetch(
      `${baseUrl}/api/gym/gym-meridian/attendance/export.csv?startDate=2026-12-01&endDate=2026-01-01`,
      { headers: { Authorization: `Bearer ${ownerToken}` } }
    );
    assert.equal(invalidRangeCsv.status, 400);

    const crossGymCsv = await fetch(
      `${baseUrl}/api/gym/gym-meridian/attendance/export.csv?date=${encodeURIComponent(todayIso)}`,
      { headers: { Authorization: `Bearer ${foundryOwnerToken}` } }
    );
    assert.equal(crossGymCsv.status, 403);

    // 3. Enriched Members list & Member Details endpoint
    const membersRes = await apiJson('/api/gym/gym-meridian/members', {
      token: ownerToken,
    });
    assert.equal(membersRes.status, 200);
    const memberItems = membersRes.data.items as Array<{
      id: string;
      displayStatus: string;
      statusLabel: string;
      totalPaidMinor: number;
      outstandingMinor: number;
    }>;
    assert.ok(memberItems.length > 0);
    assert.ok(typeof memberItems[0].displayStatus === 'string');
    assert.ok(typeof memberItems[0].statusLabel === 'string');

    const targetMemberId = memberItems[0].id;
    const detailsRes = await apiJson(
      `/api/gym/gym-meridian/members/${targetMemberId}/details`,
      { token: ownerToken }
    );
    assert.equal(detailsRes.status, 200);
    assert.equal((detailsRes.data.member as { id: string }).id, targetMemberId);
    assert.ok(detailsRes.data.statusSummary);
    assert.ok(detailsRes.data.financialSummary);
    assert.ok(Array.isArray(detailsRes.data.payments));
    assert.ok(detailsRes.data.attendance);
    assert.ok(
      Array.isArray((detailsRes.data.attendance as { recordsByDate: unknown[] }).recordsByDate)
    );

    const crossGymDetails = await apiJson(
      `/api/gym/gym-meridian/members/${targetMemberId}/details`,
      { token: foundryOwnerToken }
    );
    assert.equal(crossGymDetails.status, 403);

    // 4. Simplified Financials summary + partial payment + duplicate idempotency protection
    const finBefore = await apiJson('/api/gym/gym-meridian/financials', {
      token: ownerToken,
    });
    assert.equal(finBefore.status, 200);
    const summaryBefore = finBefore.data.summary as {
      collectedThisMonthMinor: number;
      totalCollectedMinor: number;
      outstandingDuesMinor: number;
      paymentsTodayMinor: number;
      paymentsTodayCount: number;
    };
    assert.equal(typeof summaryBefore.collectedThisMonthMinor, 'number');
    assert.equal(typeof summaryBefore.totalCollectedMinor, 'number');
    assert.equal(typeof summaryBefore.outstandingDuesMinor, 'number');
    assert.equal(typeof summaryBefore.paymentsTodayCount, 'number');

    const recordableMembers = finBefore.data.recordableMembers as Array<{
      id: string;
      outstandingMinor: number;
      openInvoices: Array<{ id: string; balanceDueMinor: number }>;
    }>;
    const memberWithDues = recordableMembers.find(
      (m) => m.outstandingMinor >= 50_000 && m.openInvoices.length > 0
    );
    if (memberWithDues) {
      const openInv = memberWithDues.openInvoices[0];
      const partialMinor = Math.min(25_000, Math.floor(openInv.balanceDueMinor / 2));
      const idemKey = `test-owner-partial-${Date.now()}`;

      const partialPay = await apiJson('/api/gym/gym-meridian/payments', {
        method: 'POST',
        token: ownerToken,
        body: {
          invoiceId: openInv.id,
          memberId: memberWithDues.id,
          amountMinor: partialMinor,
          paymentMethod: 'UPI',
          paymentDate: todayIso,
          notes: 'Partial front desk collection',
          idempotencyKey: idemKey,
        },
      });
      assert.equal(partialPay.status, 201);

      // Replaying same idempotencyKey must be rejected (400) and never create a duplicate payment
      const replayPay = await apiJson('/api/gym/gym-meridian/payments', {
        method: 'POST',
        token: ownerToken,
        body: {
          invoiceId: openInv.id,
          memberId: memberWithDues.id,
          amountMinor: partialMinor,
          paymentMethod: 'UPI',
          paymentDate: todayIso,
          idempotencyKey: idemKey,
        },
      });
      assert.equal(replayPay.status, 400);

      // Verify enriched financials marks this partial payment as PARTIAL and increments today's count by exactly 1
      const finAfter = await apiJson('/api/gym/gym-meridian/financials', {
        token: ownerToken,
      });
      assert.equal(finAfter.status, 200);
      const summaryAfter = finAfter.data.summary as typeof summaryBefore;
      assert.equal(
        summaryAfter.paymentsTodayCount,
        summaryBefore.paymentsTodayCount + 1
      );
      assert.equal(
        summaryAfter.totalCollectedMinor,
        summaryBefore.totalCollectedMinor + partialMinor
      );
      const recordedPay = (
        finAfter.data.payments as Array<{
          id: string;
          displayStatus: string;
          notes: string;
          remainingBalanceMinor: number;
        }>
      ).find((p) => p.id === (partialPay.data.payment as { id: string }).id);
      assert.equal(recordedPay?.displayStatus, 'PARTIAL');
      assert.equal(recordedPay?.notes, 'Partial front desk collection');
      assert.equal(
        recordedPay?.remainingBalanceMinor,
        openInv.balanceDueMinor - partialMinor
      );
    }
  });

  it('enforces 3-day grace period check-in, day-4 auto-freeze blocking, payment-first reactivation, soft-delete filter isolation, dashboard expiringSoon, and filtered attendance CSV export', async () => {
    const ownerToken = await loginDemo('owner-meridian');

    const dashRes = await apiJson('/api/gym/gym-meridian/dashboard', {
      token: ownerToken,
    });
    assert.equal(dashRes.status, 200);
    const todayIso = String(dashRes.data.todayIso);
    assert.ok(Array.isArray(dashRes.data.expiringSoon));

    const plansRes = await apiJson('/api/gym/gym-meridian/plans', {
      token: ownerToken,
    });
    assert.equal(plansRes.status, 200);
    const activePlan = (
      plansRes.data.plans as Array<{ id: string; priceMinor: number; status: string }>
    ).find((p) => p.status === 'ACTIVE');
    assert.ok(activePlan);

    const shiftIso = (iso: string, days: number) => {
      const [y, m, d] = iso.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d + days));
      return dt.toISOString().slice(0, 10);
    };

    // 1. Member expired 2 days ago -> EXPIRED_GRACE (within 3-day grace period)
    const graceCreate = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Grace Period Member',
        phone: '+91 98111 44001',
        planId: activePlan.id,
        initialPaymentMinor: Math.round(activePlan.priceMinor * 1.18),
        paymentMethod: 'UPI',
      },
    });
    assert.equal(graceCreate.status, 201);
    const graceMemberId = String((graceCreate.data.member as { id: string }).id);
    const graceMs = store.memberships.find((m) => m.memberId === graceMemberId);
    assert.ok(graceMs);
    graceMs.startDate = shiftIso(todayIso, -32);
    graceMs.endDate = shiftIso(todayIso, -2);
    graceMs.originalEndDate = graceMs.endDate;

    const expiredList = await apiJson(
      '/api/gym/gym-meridian/members?status=EXPIRED&limit=50',
      { token: ownerToken }
    );
    assert.equal(expiredList.status, 200);
    const graceRow = (
      expiredList.data.items as Array<{
        id: string;
        displayStatus: string;
        statusLabel: string;
        canCheckIn: boolean;
      }>
    ).find((r) => r.id === graceMemberId);
    assert.ok(graceRow);
    assert.equal(graceRow.displayStatus, 'EXPIRED_GRACE');
    assert.equal(graceRow.statusLabel, 'Expired – Grace Period');
    assert.equal(graceRow.canCheckIn, true);

    const graceCheckIn = await apiJson('/api/gym/gym-meridian/attendance/manual', {
      method: 'POST',
      token: ownerToken,
      body: { memberId: graceMemberId, overrideInactive: false },
    });
    assert.equal(graceCheckIn.status, 201);

    // 2. Member expired 5 days ago -> FROZEN_PAYMENT_REQUIRED (past 3-day grace period)
    const autoFreezeCreate = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Auto Frozen Member',
        phone: '+91 98111 44002',
        planId: activePlan.id,
        initialPaymentMinor: Math.round(activePlan.priceMinor * 1.18),
        paymentMethod: 'CASH',
      },
    });
    assert.equal(autoFreezeCreate.status, 201);
    const frozenMemberId = String((autoFreezeCreate.data.member as { id: string }).id);
    const frozenMs = store.memberships.find((m) => m.memberId === frozenMemberId);
    assert.ok(frozenMs);
    frozenMs.startDate = shiftIso(todayIso, -35);
    frozenMs.endDate = shiftIso(todayIso, -5);
    frozenMs.originalEndDate = frozenMs.endDate;

    const frozenList = await apiJson(
      '/api/gym/gym-meridian/members?status=FROZEN&limit=50',
      { token: ownerToken }
    );
    assert.equal(frozenList.status, 200);
    const frozenRow = (
      frozenList.data.items as Array<{
        id: string;
        displayStatus: string;
        statusLabel: string;
        canCheckIn: boolean;
        canManualUnfreeze: boolean;
      }>
    ).find((r) => r.id === frozenMemberId);
    assert.ok(frozenRow);
    assert.equal(frozenRow.displayStatus, 'FROZEN_PAYMENT_REQUIRED');
    assert.equal(frozenRow.statusLabel, 'Frozen – Payment Required');
    assert.equal(frozenRow.canCheckIn, false);
    assert.equal(frozenRow.canManualUnfreeze, false);

    // Blocked from normal check-in (400) & blind unfreeze (400)
    const blockedCheckIn = await apiJson('/api/gym/gym-meridian/attendance/manual', {
      method: 'POST',
      token: ownerToken,
      body: { memberId: frozenMemberId, overrideInactive: false },
    });
    assert.equal(blockedCheckIn.status, 400);

    const blindUnfreeze = await apiJson(
      `/api/gym/gym-meridian/memberships/${frozenMs.id}/unfreeze`,
      { method: 'POST', token: ownerToken }
    );
    assert.equal(blindUnfreeze.status, 400);

    // 3. Record renewal payment -> reactivates to ACTIVE, restores check-in, blocks duplicate idempotencyKey
    const renewIdem = `test-reactivate-${Date.now()}`;
    const reactivatePay = await apiJson('/api/gym/gym-meridian/memberships/renew', {
      method: 'POST',
      token: ownerToken,
      body: {
        memberId: frozenMemberId,
        planId: activePlan.id,
        immediateRenewal: true,
        initialPaymentMinor: Math.round(activePlan.priceMinor * 1.18),
        paymentMethod: 'UPI',
        paymentDate: todayIso,
        transactionReference: 'UTR-REACT-1',
        notes: 'Reactivated after auto-freeze',
        idempotencyKey: renewIdem,
      },
    });
    assert.equal(reactivatePay.status, 201);

    const dupReactivate = await apiJson('/api/gym/gym-meridian/memberships/renew', {
      method: 'POST',
      token: ownerToken,
      body: {
        memberId: frozenMemberId,
        planId: activePlan.id,
        immediateRenewal: true,
        initialPaymentMinor: activePlan.priceMinor,
        paymentMethod: 'UPI',
        idempotencyKey: renewIdem,
      },
    });
    assert.equal(dupReactivate.status, 400);

    const reactivatedDetails = await apiJson(
      `/api/gym/gym-meridian/members/${frozenMemberId}/details`,
      { token: ownerToken }
    );
    assert.equal(reactivatedDetails.status, 200);
    assert.equal(
      (reactivatedDetails.data.statusSummary as { status: string }).status,
      'ACTIVE'
    );

    const restoredCheckIn = await apiJson('/api/gym/gym-meridian/attendance/manual', {
      method: 'POST',
      token: ownerToken,
      body: { memberId: frozenMemberId, overrideInactive: false },
    });
    assert.equal(restoredCheckIn.status, 201);

    // 4. Soft-delete hides member from ALL normal filters, shows ONLY in DELETED, preserves history, and restores cleanly
    const delRes = await apiJson(
      `/api/gym/gym-meridian/members/${frozenMemberId}/archive`,
      {
        method: 'POST',
        token: ownerToken,
        body: { restore: false },
      }
    );
    assert.equal(delRes.status, 200);

    for (const normalFilter of ['ALL', 'ACTIVE', 'EXPIRING_SOON', 'EXPIRED', 'FROZEN']) {
      const list = await apiJson(
        `/api/gym/gym-meridian/members?status=${normalFilter}&limit=50`,
        { token: ownerToken }
      );
      assert.equal(list.status, 200);
      assert.equal(
        (list.data.items as Array<{ id: string }>).some((m) => m.id === frozenMemberId),
        false,
        `Deleted member must not appear in ${normalFilter}`
      );
    }

    const deletedList = await apiJson(
      '/api/gym/gym-meridian/members?status=DELETED&limit=50',
      { token: ownerToken }
    );
    assert.equal(deletedList.status, 200);
    assert.equal(
      (deletedList.data.items as Array<{ id: string }>).some((m) => m.id === frozenMemberId),
      true
    );

    const deletedDetails = await apiJson(
      `/api/gym/gym-meridian/members/${frozenMemberId}/details`,
      { token: ownerToken }
    );
    assert.equal(deletedDetails.status, 200);
    assert.ok((deletedDetails.data.payments as unknown[]).length >= 2);
    assert.ok(
      (deletedDetails.data.attendance as { totalVisits: number }).totalVisits >= 1
    );

    const restoreRes = await apiJson(
      `/api/gym/gym-meridian/members/${frozenMemberId}/archive`,
      {
        method: 'POST',
        token: ownerToken,
        body: { restore: true },
      }
    );
    assert.equal(restoreRes.status, 200);

    // 5. Attendance CSV export respects date, search query (q), and method filter
    const filteredCsvRes = await fetch(
      `${baseUrl}/api/gym/gym-meridian/attendance/export.csv?date=${encodeURIComponent(
        todayIso
      )}&q=${encodeURIComponent('Grace Period Member')}&method=MANUAL`,
      { headers: { Authorization: `Bearer ${ownerToken}` } }
    );
    assert.equal(filteredCsvRes.status, 200);
    const filteredCsv = await filteredCsvRes.text();
    assert.ok(filteredCsv.includes('Grace Period Member'));
    assert.equal(filteredCsv.includes('Auto Frozen Member'), false);
  });

  it('populates Super Admin Action Center (7d expiry, suspended, cancelled, overdue), enforces Ignore only for suspended/cancelled without altering tenant state, and enforces Super Admin RBAC', async () => {
    const superToken = await loginDemo('super-admin');
    const ownerToken = await loginDemo('owner-meridian');

    // Create a brand new trial gym (7-day trial -> must immediately appear in Action Center as UPCOMING_EXPIRY)
    const trialGymCreate = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superToken,
      body: {
        name: 'Action Center Trial Gym',
        address: '12 MG Road, Bengaluru',
        phone: '+91 80 4111 2233',
        ownerName: 'Priya Menon',
        ownerPhone: '+919845077123',
        ownerEmail: 'priya@actiontrial.io',
        billingInterval: 'MONTHLY',
        priceMinor: 450_000,
      },
    });
    assert.equal(trialGymCreate.status, 201);
    const createdGymId = (trialGymCreate.data.gym as { id: string }).id;

    // Ensure self-contained overdue invoice & suspended/cancelled tenants exist regardless of prior tests
    const suspGymCreate = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superToken,
      body: {
        name: 'Action Center Suspended Gym',
        address: '45 Ring Road, Pune',
        phone: '+91 20 4111 3344',
        ownerName: 'Rohan Nair',
        ownerPhone: '+919845077124',
        ownerEmail: 'rohan@actionsusp.io',
        billingInterval: 'MONTHLY',
        priceMinor: 450_000,
      },
    });
    assert.equal(suspGymCreate.status, 201);
    const suspGymId = (suspGymCreate.data.gym as { id: string }).id;
    const suspGymRef = store.gyms.find((g) => g.id === suspGymId);
    assert.ok(suspGymRef);
    suspGymRef.status = 'SUSPENDED';
    store.saasInvoices.push({
      id: 'saas-inv-ac-overdue',
      gymId: suspGymId,
      dueDateIso: '2026-11-01',
      totalMinor: 450_000,
      amountPaidMinor: 0,
      status: 'OVERDUE',
    });

    // Fetch platform dashboard and inspect Action Center items
    const overview1 = await apiJson('/api/platform/dashboard', {
      token: superToken,
    });
    assert.equal(overview1.status, 200);
    const items1 = overview1.data.actionItems as Array<{
      id: string;
      category: string;
      gymId: string;
      canIgnore: boolean;
      stateFingerprint: string;
    }>;

    const trialExpiryItem = items1.find(
      (i) => i.gymId === createdGymId && i.category === 'UPCOMING_EXPIRY'
    );
    const overdueItem = items1.find(
      (i) => i.gymId === suspGymId && i.category === 'OVERDUE_PAYMENT'
    );
    const suspendedItem = items1.find(
      (i) => i.gymId === suspGymId && i.category === 'SUSPENDED_GYM'
    );
    const cancelledItem = items1.find((i) => i.category === 'CANCELLED_GYM');

    assert.ok(trialExpiryItem, 'Newly created 7-day trial must show as upcoming expiry');
    assert.equal(trialExpiryItem.canIgnore, false);
    assert.ok(overdueItem, 'Overdue SaaS invoice must appear in Action Center');
    assert.equal(overdueItem.canIgnore, false);
    assert.ok(suspendedItem, 'Suspended tenant must appear in Action Center');
    assert.equal(suspendedItem.canIgnore, true);
    assert.ok(cancelledItem, 'Cancelled tenant must appear in Action Center');
    assert.equal(cancelledItem.canIgnore, true);

    // Non-Super-Admin cannot call dismiss
    const forbiddenDismiss = await apiJson('/api/platform/action-center/dismiss', {
      method: 'POST',
      token: ownerToken,
      body: {
        itemId: cancelledItem.id,
        gymId: cancelledItem.gymId,
        category: cancelledItem.category,
        stateFingerprint: cancelledItem.stateFingerprint,
      },
    });
    assert.equal(forbiddenDismiss.status, 403);

    // Attempting to Ignore Overdue Payment or Upcoming Expiry must be rejected (400)
    const rejectOverdue = await apiJson('/api/platform/action-center/dismiss', {
      method: 'POST',
      token: superToken,
      body: {
        itemId: overdueItem.id,
        gymId: overdueItem.gymId,
        category: overdueItem.category,
        stateFingerprint: overdueItem.stateFingerprint,
      },
    });
    assert.equal(rejectOverdue.status, 400);

    const rejectExpiry = await apiJson('/api/platform/action-center/dismiss', {
      method: 'POST',
      token: superToken,
      body: {
        itemId: trialExpiryItem.id,
        gymId: trialExpiryItem.gymId,
        category: trialExpiryItem.category,
        stateFingerprint: trialExpiryItem.stateFingerprint,
      },
    });
    assert.equal(rejectExpiry.status, 400);

    // Ignoring Cancelled & Suspended tenants succeeds (200) and persists across refreshes
    const dismissCancelled = await apiJson('/api/platform/action-center/dismiss', {
      method: 'POST',
      token: superToken,
      body: {
        itemId: cancelledItem.id,
        gymId: cancelledItem.gymId,
        category: cancelledItem.category,
        stateFingerprint: cancelledItem.stateFingerprint,
      },
    });
    assert.equal(dismissCancelled.status, 200);

    const dismissSuspended = await apiJson('/api/platform/action-center/dismiss', {
      method: 'POST',
      token: superToken,
      body: {
        itemId: suspendedItem.id,
        gymId: suspendedItem.gymId,
        category: suspendedItem.category,
        stateFingerprint: suspendedItem.stateFingerprint,
      },
    });
    assert.equal(dismissSuspended.status, 200);

    // Refresh overview: dismissed items remain gone, overdue & expiry remain visible,
    // AND the underlying tenant statuses are COMPLETELY UNCHANGED!
    const overview2 = await apiJson('/api/platform/dashboard', {
      token: superToken,
    });
    assert.equal(overview2.status, 200);
    const items2 = overview2.data.actionItems as Array<{ id: string; category: string }>;
    const gyms2 = overview2.data.gyms as Array<{ id: string; status: string }>;

    assert.equal(items2.some((i) => i.id === cancelledItem.id), false);
    assert.equal(items2.some((i) => i.id === suspendedItem.id), false);
    assert.equal(items2.some((i) => i.id === overdueItem.id), true);
    assert.equal(items2.some((i) => i.id === trialExpiryItem.id), true);

    assert.equal(
      gyms2.find((g) => g.id === cancelledItem.gymId)?.status,
      'CANCELLED',
      'Ignoring a cancelled alert must NEVER change tenant status'
    );
    assert.equal(
      gyms2.find((g) => g.id === suspendedItem.gymId)?.status,
      'SUSPENDED',
      'Ignoring a suspended alert must NEVER unsuspend or reactivate the tenant'
    );
  });

  it('persists Static vs Rotating (30s/60s) Kiosk QR settings and enforces server-side token validation', async () => {
    const ownerMeridian = await loginDemo('owner-meridian');
    const marcusToken = await loginDemo('member-marcus');
    const priyaToken = await loginDemo('member-priya');

    // Clear today's attendance for marcus & priya in store to guarantee clean check-in state
    const gym = store.gyms.find((g) => g.id === 'gym-meridian')!;
    store.attendance = store.attendance.filter(
      (a) => a.memberId !== 'mem-marcus' && a.memberId !== 'mem-priya'
    );

    // 1. Verify default settings are ROTATING (60s)
    const initialSettings = await apiJson('/api/gym/gym-meridian/settings', {
      token: ownerMeridian,
    });
    assert.equal(initialSettings.status, 200);
    const initialGymSettings = initialSettings.data.settings as Record<string, unknown>;
    assert.equal(initialGymSettings.qrMode, 'ROTATING');
    assert.equal(initialGymSettings.qrTokenTtlSeconds, 60);

    // 2. Switch gym to STATIC QR mode and confirm persistence
    const patchStatic = await apiJson('/api/gym/gym-meridian/settings', {
      method: 'PATCH',
      token: ownerMeridian,
      body: { qrMode: 'STATIC' },
    });
    assert.equal(patchStatic.status, 200);
    const staticGymSettings = patchStatic.data.settings as Record<string, unknown>;
    assert.equal(staticGymSettings.qrMode, 'STATIC');

    const kiosksStatic = await apiJson('/api/gym/gym-meridian/kiosks', {
      token: ownerMeridian,
    });
    assert.equal(kiosksStatic.status, 200);
    assert.equal(kiosksStatic.data.qrMode, 'STATIC');

    // 3. Issue static QR token twice -> must be identical, mode=STATIC, expUnix=null, zero PII
    const staticRes1 = await apiJson(
      '/api/gym/gym-meridian/kiosks/kiosk-meridian-main/token',
      { method: 'POST', token: ownerMeridian }
    );
    const staticRes2 = await apiJson(
      '/api/gym/gym-meridian/kiosks/kiosk-meridian-main/token',
      { method: 'POST', token: ownerMeridian }
    );
    assert.equal(staticRes1.status, 200);
    assert.equal(staticRes1.data.mode, 'STATIC');
    assert.equal(staticRes1.data.expUnix, null);
    assert.equal(staticRes1.data.token, staticRes2.data.token);
    const staticTokenV1 = String(staticRes1.data.token);
    assert.ok(staticTokenV1.startsWith('GFKS1:gym-meridian:kiosk-meridian-main:v'));
    assert.equal(staticTokenV1.includes('mem-'), false);

    // 4. Static QR allows valid check-in for Marcus, blocks duplicate check-in, AND blocks cross-gym scan (Priya is gym-foundry)
    const marcusStaticScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: marcusToken,
      body: { qrToken: staticTokenV1 },
    });
    assert.equal(marcusStaticScan.status, 201);

    const marcusDupScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: marcusToken,
      body: { qrToken: staticTokenV1 },
    });
    assert.equal(marcusDupScan.status, 409);
    assert.equal(marcusDupScan.data.code, 'already_checked_in');

    const priyaCrossGymStaticScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: priyaToken,
      body: { qrToken: staticTokenV1 },
    });
    assert.equal(priyaCrossGymStaticScan.status, 403);
    assert.equal(priyaCrossGymStaticScan.data.code, 'wrong_gym');

    // Verify the same static QR works repeatedly (e.g. next day / another valid check-in)
    store.attendance = store.attendance.filter((a) => a.memberId !== 'mem-marcus');
    const marcusRepeatStaticScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: marcusToken,
      body: { qrToken: staticTokenV1 },
    });
    assert.equal(marcusRepeatStaticScan.status, 201);

    // 5. Revoking static QR increments version and invalidates old static QR immediately
    const revokeStatic = await apiJson('/api/gym/gym-meridian/kiosks/revoke', {
      method: 'POST',
      token: ownerMeridian,
      body: { token: staticTokenV1 },
    });
    assert.equal(revokeStatic.status, 200);
    assert.equal(revokeStatic.data.revoked, true);

    const staticResV2 = await apiJson(
      '/api/gym/gym-meridian/kiosks/kiosk-meridian-main/token',
      { method: 'POST', token: ownerMeridian }
    );
    assert.equal(staticResV2.status, 200);
    assert.notEqual(staticResV2.data.token, staticTokenV1);

    // Clear Marcus attendance to verify old static QR is rejected specifically as revoked_qr
    store.attendance = store.attendance.filter((a) => a.memberId !== 'mem-marcus');
    const oldStaticScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: marcusToken,
      body: { qrToken: staticTokenV1 },
    });
    assert.equal(oldStaticScan.status, 400);
    assert.equal(oldStaticScan.data.code, 'revoked_qr');

    // 6. Switch back to ROTATING with 30-second interval -> persists, issues 30s token, rejects static QR
    const patchRotating30 = await apiJson('/api/gym/gym-meridian/settings', {
      method: 'PATCH',
      token: ownerMeridian,
      body: { qrMode: 'ROTATING', qrTokenTtlSeconds: 30 },
    });
    assert.equal(patchRotating30.status, 200);
    const rotating30Settings = patchRotating30.data.settings as Record<string, unknown>;
    assert.equal(rotating30Settings.qrMode, 'ROTATING');
    assert.equal(rotating30Settings.qrTokenTtlSeconds, 30);

    const staticWhenRotating = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: marcusToken,
      body: { qrToken: String(staticResV2.data.token) },
    });
    assert.equal(staticWhenRotating.status, 400);
    assert.equal(staticWhenRotating.data.code, 'static_qr_disabled');

    const rotating30TokenRes = await apiJson(
      '/api/gym/gym-meridian/kiosks/kiosk-meridian-main/token',
      { method: 'POST', token: ownerMeridian }
    );
    assert.equal(rotating30TokenRes.status, 200);
    assert.equal(rotating30TokenRes.data.mode, 'ROTATING');
    assert.equal(rotating30TokenRes.data.ttlSeconds, 30);

    // Valid rotating 30s token works
    const validRotScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: marcusToken,
      body: { qrToken: String(rotating30TokenRes.data.token) },
    });
    assert.equal(validRotScan.status, 201);

    // Restore gym settings to default ROTATING 60s
    gym.settings.qrMode = 'ROTATING';
    gym.settings.qrTokenTtlSeconds = 60;
  });

  it('enforces configurable plan Included Access, dynamic membership card status, parallel same-day QR duplicate prevention, and exact QR error messages', async () => {
    const ownerMeridian = await loginDemo('owner-meridian');
    const ownerFoundry = await loginDemo('owner-foundry');
    const marcusToken = await loginDemo('member-marcus');

    // 1. Gym Owner configures Included Access on Marcus's plan (without mutating historical memberships/payments)
    const marcusDashBefore = await apiJson('/api/member/dashboard', {
      token: marcusToken,
    });
    assert.equal(marcusDashBefore.status, 200);
    const marcusPlan = marcusDashBefore.data.plan as { id: string; features: string[] };
    const marcusMembershipBefore = marcusDashBefore.data.membership as {
      id: string;
      endDate: string;
      totalMinor: number;
    };
    const paymentsCountBefore = (marcusDashBefore.data.payments as unknown[]).length;

    // Cross-tenant plan edit blocked (Foundry owner cannot edit Meridian plan)
    const crossTenantEdit = await apiJson(
      `/api/gym/gym-meridian/plans/${marcusPlan.id}`,
      {
        method: 'PATCH',
        token: ownerFoundry,
        body: { features: ['Hacked Access'] },
      }
    );
    assert.equal(crossTenantEdit.status, 403);

    // Meridian owner updates plan features (preset + custom)
    const customFeatures = [
      '24/7 club entry',
      'Weight training area',
      'Cold plunge recovery suite',
    ];
    const editPlanRes = await apiJson(
      `/api/gym/gym-meridian/plans/${marcusPlan.id}`,
      {
        method: 'PATCH',
        token: ownerMeridian,
        body: { features: customFeatures },
      }
    );
    assert.equal(editPlanRes.status, 200);

    const marcusDashAfter = await apiJson('/api/member/dashboard', {
      token: marcusToken,
    });
    assert.equal(marcusDashAfter.status, 200);
    assert.deepEqual(
      (marcusDashAfter.data.plan as { features: string[] }).features,
      customFeatures
    );
    // Gym name is real tenant name, historical membership & payments untouched
    assert.equal(
      (marcusDashAfter.data.gym as { name: string }).name,
      'GymFlow Meridian Club'
    );
    assert.equal(
      (marcusDashAfter.data.membership as { totalMinor: number }).totalMinor,
      marcusMembershipBefore.totalMinor
    );
    assert.equal(
      (marcusDashAfter.data.payments as unknown[]).length,
      paymentsCountBefore
    );

    // 2. Dynamic membership card status transitions (ACTIVE -> ABOUT_TO_EXPIRE -> EXPIRED -> FROZEN -> SUSPENDED)
    const msRecord = store.memberships.find((m) => m.id === marcusMembershipBefore.id)!;
    const origEndDate = msRecord.endDate;
    const todayIso = String(marcusDashAfter.data.todayIso);
    const shiftDays = (iso: string, delta: number) => {
      const [y, m, d] = iso.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d + delta));
      return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
    };

    // > 7 days remaining -> ACTIVE
    msRecord.endDate = shiftDays(todayIso, 14);
    const activeDash = await apiJson('/api/member/dashboard', { token: marcusToken });
    assert.equal(activeDash.data.cardStatus, 'ACTIVE');

    // <= 7 days remaining -> ABOUT_TO_EXPIRE
    msRecord.endDate = shiftDays(todayIso, 5);
    const aboutExpireDash = await apiJson('/api/member/dashboard', { token: marcusToken });
    assert.equal(aboutExpireDash.data.cardStatus, 'ABOUT_TO_EXPIRE');
    assert.equal(aboutExpireDash.data.cardStatusLabel, 'ABOUT TO EXPIRE');

    // Frozen while <= 7 days remaining -> FROZEN (never ABOUT_TO_EXPIRE)
    msRecord.freezes.push({
      id: 'fr-test-status',
      freezeStartDate: shiftDays(todayIso, -1),
      freezeEndDate: shiftDays(todayIso, 3),
      freezeDays: 5,
      reason: 'Travel',
      status: 'ACTIVE',
      approvedBy: 'usr-owner-meridian',
      createdAt: todayIso,
    });
    const frozenDash = await apiJson('/api/member/dashboard', { token: marcusToken });
    assert.equal(frozenDash.data.cardStatus, 'FROZEN');

    // QR check-in blocked while frozen with exact required message
    const freshKioskTokenRes = await apiJson(
      '/api/gym/gym-meridian/kiosks/kiosk-meridian-main/token',
      { method: 'POST', token: ownerMeridian }
    );
    const freshToken = String(freshKioskTokenRes.data.token);
    const frozenScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: marcusToken,
      body: { qrToken: freshToken },
    });
    assert.equal(frozenScan.status, 403);
    assert.equal(frozenScan.data.code, 'membership_frozen');
    assert.equal(frozenScan.data.message, 'Membership is frozen. Contact your gym');
    msRecord.freezes.pop();

    // Suspended -> SUSPENDED & QR check-in rejected with exact message
    msRecord.suspended = true;
    const suspDash = await apiJson('/api/member/dashboard', { token: marcusToken });
    assert.equal(suspDash.data.cardStatus, 'SUSPENDED');
    const suspScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: marcusToken,
      body: { qrToken: freshToken },
    });
    assert.equal(suspScan.status, 403);
    assert.equal(suspScan.data.code, 'membership_suspended');
    assert.equal(suspScan.data.message, 'Membership is currently suspended');
    msRecord.suspended = false;

    // Expired -> EXPIRED & QR check-in rejected with exact message
    msRecord.endDate = shiftDays(todayIso, -1);
    const expDash = await apiJson('/api/member/dashboard', { token: marcusToken });
    assert.equal(expDash.data.cardStatus, 'EXPIRED');
    const expMemScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: marcusToken,
      body: { qrToken: freshToken },
    });
    assert.equal(expMemScan.status, 403);
    assert.equal(expMemScan.data.code, 'membership_expired');
    assert.equal(expMemScan.data.message, 'Membership has expired');

    // Restore Marcus active membership
    msRecord.endDate = origEndDate;

    // 3. Exact QR error messages for invalid, wrong gym, inactive kiosk
    const badQrRes = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: marcusToken,
      body: { qrToken: 'https://random-website.example/hello' },
    });
    assert.equal(badQrRes.status, 400);
    assert.equal(badQrRes.data.code, 'invalid_qr');
    assert.equal(badQrRes.data.title, 'Invalid GymFlow QR code');
    assert.equal(
      badQrRes.data.message,
      'Invalid QR — This is not a valid GymFlow gym check-in code.'
    );

    const wrongGymSim = await apiJson('/api/member/checkin/simulate-kiosk-scan', {
      method: 'POST',
      token: marcusToken,
      body: { scenario: 'wrong_gym' },
    });
    assert.equal(wrongGymSim.status, 403, JSON.stringify(wrongGymSim.data));
    assert.equal(wrongGymSim.data.code, 'wrong_gym');
    assert.equal(wrongGymSim.data.message, 'This QR belongs to another gym');

    const inactiveKioskSim = await apiJson('/api/member/checkin/simulate-kiosk-scan', {
      method: 'POST',
      token: marcusToken,
      body: { scenario: 'inactive_kiosk' },
    });
    assert.equal(inactiveKioskSim.status, 403, JSON.stringify(inactiveKioskSim.data));
    assert.equal(inactiveKioskSim.data.code, 'inactive_kiosk');
    assert.equal(inactiveKioskSim.data.message, 'This kiosk is currently inactive');

    // 4. Parallel double-scan race condition & next-day check-in allowance
    store.attendance = store.attendance.filter(
      (a) => !(a.memberId === 'mem-marcus' && a.checkInDate === todayIso)
    );
    const raceTokenRes = await apiJson(
      '/api/gym/gym-meridian/kiosks/kiosk-meridian-main/token',
      { method: 'POST', token: ownerMeridian }
    );
    const raceToken = String(raceTokenRes.data.token);

    const [scanA, scanB] = await Promise.all([
      apiJson('/api/member/checkin/scan', {
        method: 'POST',
        token: marcusToken,
        body: { qrToken: raceToken },
      }),
      apiJson('/api/member/checkin/scan', {
        method: 'POST',
        token: marcusToken,
        body: { qrToken: raceToken },
      }),
    ]);

    const statuses = [scanA.status, scanB.status].sort();
    assert.deepEqual(statuses, [201, 409]);
    const winner = scanA.status === 201 ? scanA : scanB;
    const loser = scanA.status === 409 ? scanA : scanB;
    assert.equal(winner.data.message, 'Check-in successful');
    assert.equal(loser.data.code, 'already_checked_in');
    assert.equal(loser.data.message, 'Already checked in today');

    const todayRecords = store.attendance.filter(
      (a) => a.memberId === 'mem-marcus' && a.checkInDate === todayIso
    );
    assert.equal(todayRecords.length, 1);

    // Next calendar day check-in succeeds
    const marcusUser = store.users.find((u) => u.memberId === 'mem-marcus')!;
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const tomorrowIssued = store.issueKioskQrToken(
      'gym-meridian',
      'kiosk-meridian-main',
      tomorrow.getTime()
    );
    assert.equal(tomorrowIssued.ok, true);
    if (tomorrowIssued.ok) {
      const nextDayResult = store.verifyKioskCheckInTx({
        actorUser: {
          id: marcusUser.id,
          role: marcusUser.role,
          gymId: marcusUser.gymId,
          memberId: marcusUser.memberId,
          name: marcusUser.name,
          email: marcusUser.email,
          staffRoleLabel: null,
          permissions: [],
        },
        qrToken: tomorrowIssued.token,
        now: tomorrow,
      });
      assert.equal(nextDayResult.ok, true);
      if (nextDayResult.ok) {
        assert.equal(nextDayResult.message, 'Check-in successful');
      }
    }
  });

  it('handles Trial Expiry Without Payment (no duplicate invoices, None yet Last Payment, Awaiting payment Next Billing) and payment during trial window', async () => {
    const superAdminToken = await loginDemo('super-admin');
    const shiftDays = (iso: string, delta: number) => {
      const [y, m, d] = iso.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d + delta));
      return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
    };
    const initDash = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    assert.equal(initDash.status, 200);
    const todayIso = String(initDash.data.platformTodayIso ?? initDash.data.todayIso ?? new Date().toISOString().slice(0, 10));
    const recentlyExpiredTrialEndIso = shiftDays(todayIso, -1); // Expired yesterday (within 3-day grace window)
    const expectedGraceDueIso = shiftDays(recentlyExpiredTrialEndIso, 3);
    const activeTrialEndIso = shiftDays(todayIso, 4);

    // --- Scenario 1: Trial expires, NO payment has ever been made ---
    const createExpiredRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Trial Unpaid Club',
        address: 'HSR Layout, Bengaluru',
        phone: '+91 80 4111 2233',
        ownerName: 'Devika Nair',
        ownerPhone: '+91 98450 61101',
        billingInterval: 'MONTHLY',
        priceMinor: 450_000,
      },
    });
    assert.equal(createExpiredRes.status, 201);
    const unpaidGymId = (createExpiredRes.data.gym as { id: string }).id;
    const unpaidSub = store.saasSubscriptions.find((s) => s.gymId === unpaidGymId)!;
    unpaidSub.endDateIso = recentlyExpiredTrialEndIso;

    // Fetch platform dashboard twice -> must identify/create first invoice idempotently (ZERO duplicates)
    // On immediate trial expiry (within grace window): UNPAID (not immediately OVERDUE) and NOT suspended
    const dash1 = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    const dash2 = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    assert.equal(dash1.status, 200);
    assert.equal(dash2.status, 200);

    const unpaidInvoices = store.saasInvoices.filter((i) => i.gymId === unpaidGymId);
    assert.equal(unpaidInvoices.length, 1, 'Must never create duplicate trial invoices');
    assert.equal(unpaidInvoices[0].id, `sinv-trial-${unpaidGymId}`);
    assert.equal(unpaidInvoices[0].dueDateIso, expectedGraceDueIso);
    assert.equal(unpaidInvoices[0].status, 'UNPAID');
    assert.equal(unpaidInvoices[0].paidDateIso, null);

    const gymRows1 = dash2.data.gyms as Array<Record<string, unknown>>;
    const unpaidRow = gymRows1.find((g) => g.id === unpaidGymId)!;
    assert.equal(unpaidRow.status, 'TRIAL', 'Trial expiry must NOT immediately suspend the gym');
    assert.equal(unpaidRow.lastPaymentDateIso, null); // UI renders "None yet"
    assert.equal(unpaidRow.trialEndDateIso, recentlyExpiredTrialEndIso);
    assert.equal(unpaidRow.openInvoiceDueDateIso, expectedGraceDueIso);
    assert.equal(unpaidRow.openInvoiceOverdue, false, 'Trial expiry must NOT immediately mark invoice overdue during grace period');
    assert.equal(unpaidRow.nextBillingDateIso, null); // Never shows expired due date as future billing
    assert.equal(unpaidRow.nextBillingStatusLabel, 'Awaiting payment');
    assert.equal(unpaidRow.canRecordPayment, true);
    assert.equal(unpaidRow.canReactivate, false);

    // Once grace window genuinely elapses (dueDateIso < todayIso), overdue rules apply
    const pastGraceDueIso = shiftDays(todayIso, -2);
    unpaidInvoices[0].dueDateIso = pastGraceDueIso;
    const dashPastGrace = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    const overdueRow = (dashPastGrace.data.gyms as Array<Record<string, unknown>>).find(
      (g) => g.id === unpaidGymId
    )!;
    assert.equal(overdueRow.openInvoiceOverdue, true);
    assert.equal(overdueRow.nextBillingStatusLabel, 'Awaiting payment');

    // Super Admin records first payment -> settles existing single invoice (ZERO duplicates), activates gym & sets future nextBillingDateIso
    const firstPayRes = await apiJson(`/api/platform/gyms/${unpaidGymId}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 450_000,
        paymentMethod: 'UPI',
        paymentDateIso: todayIso,
        transactionReference: 'UTR-TRIAL-FIRST-01',
        notes: 'First subscription payment after trial expiry',
      },
    });
    assert.equal(firstPayRes.status, 201, JSON.stringify(firstPayRes.data));

    const invoicesAfterPay = store.saasInvoices.filter((i) => i.gymId === unpaidGymId);
    assert.equal(invoicesAfterPay.length, 1, 'First payment must settle existing trial invoice without creating duplicates');
    assert.equal(invoicesAfterPay[0].status, 'PAID');
    assert.equal(invoicesAfterPay[0].paidDateIso, todayIso);

    const dashAfterPay = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    const paidRow = (dashAfterPay.data.gyms as Array<Record<string, unknown>>).find(
      (g) => g.id === unpaidGymId
    )!;
    assert.equal(paidRow.status, 'ACTIVE');
    assert.equal(paidRow.lastPaymentDateIso, todayIso);
    assert.ok(
      typeof paidRow.nextBillingDateIso === 'string' && paidRow.nextBillingDateIso > todayIso,
      `Expected future nextBillingDateIso > ${todayIso}, got ${String(paidRow.nextBillingDateIso)}`
    );
    assert.equal(paidRow.nextBillingStatusLabel, null);
    assert.equal(paidRow.openInvoiceOverdue, false);

    // --- Scenario 2: Trial expires, but tenant paid BEFORE / during permitted trial window ---
    const createPaidInTrialRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Trial Early Paid Club',
        address: 'Jayanagar, Bengaluru',
        phone: '+91 80 4111 2244',
        ownerName: 'Siddharth Menon',
        ownerPhone: '+91 98450 61102',
        billingInterval: 'MONTHLY',
        priceMinor: 350_000,
      },
    });
    assert.equal(createPaidInTrialRes.status, 201);
    const earlyPaidGymId = (createPaidInTrialRes.data.gym as { id: string }).id;
    const earlySub = store.saasSubscriptions.find((s) => s.gymId === earlyPaidGymId)!;
    earlySub.endDateIso = activeTrialEndIso;

    // Before payment during active trial: Last Payment is null ("None yet"), Trial End Date shown separately, NOT overdue
    const prePayDash = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    const prePayRow = (prePayDash.data.gyms as Array<Record<string, unknown>>).find(
      (g) => g.id === earlyPaidGymId
    )!;
    assert.equal(prePayRow.lastPaymentDateIso, null);
    assert.equal(prePayRow.trialEndDateIso, activeTrialEndIso);
    assert.equal(prePayRow.openInvoiceOverdue, false);
    assert.equal(prePayRow.nextBillingDateIso, null);
    assert.equal(prePayRow.nextBillingStatusLabel, 'Awaiting payment');

    // Record full payment during active trial window
    const earlyPayRes = await apiJson(`/api/platform/gyms/${earlyPaidGymId}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 350_000,
        paymentMethod: 'BANK_TRANSFER',
        paymentDateIso: todayIso,
        transactionReference: 'NEFT-TRIAL-EARLY-01',
      },
    });
    assert.equal(earlyPayRes.status, 201);

    const postEarlyDash = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    const postEarlyRow = (postEarlyDash.data.gyms as Array<Record<string, unknown>>).find(
      (g) => g.id === earlyPaidGymId
    )!;
    assert.equal(postEarlyRow.status, 'ACTIVE');
    assert.equal(postEarlyRow.lastPaymentDateIso, todayIso);
    assert.ok(
      typeof postEarlyRow.nextBillingDateIso === 'string' &&
        postEarlyRow.nextBillingDateIso > todayIso
    );
    assert.equal(postEarlyRow.nextBillingStatusLabel, null);
    assert.equal(
      store.saasInvoices.filter((i) => i.gymId === earlyPaidGymId).length,
      1
    );
  });

  it('enforces Check-In-Only Staff lifecycle, Indian phone OTP auth, unified attendance recording, duplicate blocking, and strict RBAC/tenant isolation', async () => {
    const ownerToken = await loginDemo('owner-meridian');
    const marcusToken = await loginDemo('member-marcus');
    const initMemberDash = await apiJson('/api/member/dashboard', { token: marcusToken });
    assert.equal(initMemberDash.status, 200);
    const todayIso = String(initMemberDash.data.todayIso);

    // 1. Validation: invalid non-Indian phone rejected (400)
    const badPhoneStaff = await apiJson('/api/gym/gym-meridian/staff', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Invalid Phone Staff',
        phone: '+1 415 555 0199',
        status: 'ACTIVE',
      },
    });
    assert.equal(badPhoneStaff.status, 400);

    // 2. Gym Owner adds a Check-In Staff member (+91 mobile, explicit Record check-ins permission)
    const createStaffRes = await apiJson('/api/gym/gym-meridian/staff', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Kiran Deshmukh',
        phone: '+91 98450 77112',
        permissions: ['attendance.manualCheckIn'],
        status: 'ACTIVE',
      },
    });
    assert.equal(createStaffRes.status, 201, JSON.stringify(createStaffRes.data));
    const createdStaff = createStaffRes.data.staff as {
      id: string;
      userId: string;
      phone: string;
      roleTitle: string;
      status: string;
      permissions: string[];
    };
    assert.equal(createdStaff.roleTitle, 'Custom');
    assert.equal(createdStaff.phone, '+91 98450 77112');
    assert.equal(createdStaff.status, 'ACTIVE');
    assert.deepEqual(createdStaff.permissions, ['attendance.manualCheckIn']);

    // Duplicate phone rejected (409)
    const dupStaffRes = await apiJson('/api/gym/gym-meridian/staff', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Duplicate Staff',
        phone: '9845077112',
        permissions: ['attendance.manualCheckIn'],
      },
    });
    assert.equal(dupStaffRes.status, 409);

    // 3. Unregistered phone & wrong-role phone rejected on Staff OTP endpoint (403)
    const unknownStaffFb = signTestFirebaseIdToken({
      sub: 'fb-uid-unknown-staff',
      phone_number: '+919845099999',
    });
    assert.equal(
      (
        await apiJson('/api/auth/staff/firebase-session', {
          method: 'POST',
          body: { idToken: unknownStaffFb },
        })
      ).status,
      403
    );

    // 4. First-time Staff Firebase Phone OTP login links UID & returns exact assigned permission
    const kiranFbToken = signTestFirebaseIdToken({
      sub: 'fb-uid-kiran-staff-01',
      phone_number: '+919845077112',
    });
    const staffLoginRes = await apiJson('/api/auth/staff/firebase-session', {
      method: 'POST',
      body: { idToken: kiranFbToken },
    });
    assert.equal(staffLoginRes.status, 200, JSON.stringify(staffLoginRes.data));
    assert.equal(staffLoginRes.data.firstLoginLinked, true);
    const kiranToken = String(staffLoginRes.data.token);
    const kiranUser = staffLoginRes.data.user as {
      id: string;
      role: string;
      gymId: string;
      permissions: string[];
    };
    assert.equal(kiranUser.role, 'GYM_STAFF');
    assert.equal(kiranUser.gymId, 'gym-meridian');
    assert.deepEqual(kiranUser.permissions, ['attendance.manualCheckIn']);

    // Returning restore works via unified /api/auth/firebase-session/restore
    const restoreStaffRes = await apiJson('/api/auth/firebase-session/restore', {
      method: 'POST',
      body: { idToken: kiranFbToken },
    });
    assert.equal(restoreStaffRes.status, 200);
    assert.equal(restoreStaffRes.data.firstLoginLinked, false);

    // 5. Staff searches members -> strictly minimal fields (ZERO financial/invoice/payment/notes/emergencyContact)
    const staffSearchRes = await apiJson(
      '/api/gym/gym-meridian/staff-checkin/members?search=Marcus',
      { token: kiranToken }
    );
    assert.equal(staffSearchRes.status, 200);
    const staffMembers = staffSearchRes.data.members as Array<Record<string, unknown>>;
    const marcusRow = staffMembers.find((m) => m.id === 'mem-marcus')!;
    assert.ok(marcusRow, 'Expected Marcus in staff member search');
    assert.equal('balanceDueMinor' in marcusRow, false);
    assert.equal('invoices' in marcusRow, false);
    assert.equal('payments' in marcusRow, false);
    assert.equal('notes' in marcusRow, false);
    assert.equal('emergencyContact' in marcusRow, false);

    // Clear Marcus's today check-ins so we can test fresh staff check-in end-to-end
    store.attendance = store.attendance.filter(
      (a) => !(a.memberId === 'mem-marcus' && a.checkInDate === todayIso)
    );

    // 6. Staff records check-in for eligible member -> unified attendance with attribution
    const staffCheckInRes = await apiJson('/api/gym/gym-meridian/staff-checkin', {
      method: 'POST',
      token: kiranToken,
      body: { memberId: 'mem-marcus' },
    });
    assert.equal(staffCheckInRes.status, 201, JSON.stringify(staffCheckInRes.data));
    const recorded = staffCheckInRes.data.record as {
      id: string;
      memberId: string;
      recordedByUserId: string;
      recordedByName: string;
      recordedByRole: string;
    };
    assert.equal(recorded.memberId, 'mem-marcus');
    assert.equal(recorded.recordedByUserId, createdStaff.userId);
    assert.equal(recorded.recordedByName, 'Kiran Deshmukh');
    assert.equal(recorded.recordedByRole, 'GYM_STAFF');

    // Duplicate same-day check-in blocked with 409 ("Already Checked In")
    const dupCheckInRes = await apiJson('/api/gym/gym-meridian/staff-checkin', {
      method: 'POST',
      token: kiranToken,
      body: { memberId: 'mem-marcus' },
    });
    assert.equal(dupCheckInRes.status, 409);
    assert.equal(dupCheckInRes.data.code, 'ALREADY_CHECKED_IN');

    // 7. Verify unified attendance visibility across Gym Owner Dashboard, Attendance, Member history, CSV export & Staff Activity
    const ownerAttendanceRes = await apiJson('/api/gym/gym-meridian/attendance', {
      token: ownerToken,
    });
    assert.equal(ownerAttendanceRes.status, 200);
    const ownerAttRows = ownerAttendanceRes.data.records as Array<{
      id: string;
      recordedByName?: string | null;
    }>;
    assert.ok(
      ownerAttRows.some(
        (r) => r.id === recorded.id && r.recordedByName === 'Kiran Deshmukh'
      ),
      'Staff check-in must appear in Gym Owner Attendance with staff attribution'
    );

    const memberDashRes = await apiJson('/api/member/dashboard', {
      token: marcusToken,
    });
    assert.equal(memberDashRes.status, 200);
    const memberAttRows = memberDashRes.data.attendance as Array<{ id: string }>;
    assert.ok(
      memberAttRows.some((r) => r.id === recorded.id),
      'Staff check-in must appear in Member attendance history'
    );

    const staffActivityRes = await apiJson(
      `/api/gym/gym-meridian/staff/${createdStaff.id}/activity`,
      { token: ownerToken }
    );
    assert.equal(staffActivityRes.status, 200);
    assert.equal(
      (staffActivityRes.data.records as Array<{ id: string }>).some(
        (r) => r.id === recorded.id
      ),
      true
    );

    // Owner CSV export includes staff attribution; Check-In Staff CANNOT export CSV (403)
    const staffCsvDenied = await apiJson(
      '/api/gym/gym-meridian/attendance/export.csv',
      { token: kiranToken }
    );
    assert.equal(staffCsvDenied.status, 403);

    // 8. Ineligible (expired) member check-in is blocked (400) & override attempt via /attendance/manual blocked (403)
    const expiredMember = store.members.find((m) => m.id === 'mem-elena');
    if (expiredMember) {
      const ineligibleRes = await apiJson('/api/gym/gym-meridian/staff-checkin', {
        method: 'POST',
        token: kiranToken,
        body: { memberId: expiredMember.id },
      });
      assert.equal(ineligibleRes.status, 400);

      const overrideRes = await apiJson('/api/gym/gym-meridian/attendance/manual', {
        method: 'POST',
        token: kiranToken,
        body: { memberId: expiredMember.id, overrideInactive: true },
      });
      assert.equal(overrideRes.status, 403);
    }

    // 9. Strict RBAC & Cross-Tenant Isolation: Check-In Staff receives 403 on all non-check-in endpoints
    const forbiddenGetRoutes = [
      '/api/gym/gym-meridian/dashboard',
      '/api/gym/gym-meridian/financials',
      '/api/gym/gym-meridian/plans',
      '/api/gym/gym-meridian/members',
      '/api/gym/gym-meridian/members/export.csv',
      '/api/gym/gym-meridian/staff',
      '/api/gym/gym-meridian/settings',
      '/api/gym/gym-meridian/reports',
      '/api/gym/gym-foundry/staff-checkin/members',
      '/api/gym/gym-foundry/staff-checkin/today',
      '/api/platform/dashboard',
    ];
    for (const route of forbiddenGetRoutes) {
      const res = await apiJson(route, { token: kiranToken });
      assert.equal(res.status, 403, `Expected 403 for Check-In Staff GET ${route}, got ${res.status}`);
    }
    assert.equal(
      (
        await apiJson('/api/gym/gym-meridian/payments', {
          method: 'POST',
          token: kiranToken,
          body: { memberId: 'mem-marcus', amountMinor: 1000, paymentMethod: 'CASH' },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson('/api/gym/gym-meridian/kiosks/revoke', {
          method: 'POST',
          token: kiranToken,
        })
      ).status,
      403
    );

    // 10. Gym Owner edits & deactivates staff -> existing session immediately revoked (401) & OTP login blocked (403)
    const editStaffRes = await apiJson(
      `/api/gym/gym-meridian/staff/${createdStaff.id}`,
      {
        method: 'PATCH',
        token: ownerToken,
        body: {
          name: 'Kiran D.',
          email: 'kiran.checkin@meridian.gymflow.io',
          status: 'INACTIVE',
        },
      }
    );
    assert.equal(editStaffRes.status, 200);
    assert.equal((editStaffRes.data.staff as { status: string }).status, 'INACTIVE');

    const revokedSessionRes = await apiJson(
      '/api/gym/gym-meridian/staff-checkin/today',
      { token: kiranToken }
    );
    assert.equal(revokedSessionRes.status, 401);

    const inactiveOtpRes = await apiJson('/api/auth/staff/firebase-session', {
      method: 'POST',
      body: { idToken: kiranFbToken },
    });
    assert.equal(inactiveOtpRes.status, 403);
    assert.equal(inactiveOtpRes.data.code, 'STAFF_INACTIVE');

    // Reactivating staff restores OTP login cleanly
    const reactivateStaffRes = await apiJson(
      `/api/gym/gym-meridian/staff/${createdStaff.id}`,
      {
        method: 'PATCH',
        token: ownerToken,
        body: { status: 'ACTIVE' },
      }
    );
    assert.equal(reactivateStaffRes.status, 200);
    const restoredOtpRes = await apiJson('/api/auth/staff/firebase-session', {
      method: 'POST',
      body: { idToken: kiranFbToken },
    });
    assert.equal(restoredOtpRes.status, 200);
  });

  it('enforces all 7 custom staff permissions independently, live session revocation, staff removal, owner/super-admin protection, and cross-gym isolation', async () => {
    const ownerToken = await loginDemo('owner-meridian');
    const superAdminToken = await loginDemo('super-admin');

    // 1. Creation validation: missing/empty permissions & disallowed permissions rejected (400)
    const emptyPermRes = await apiJson('/api/gym/gym-meridian/staff', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'No Perms Staff',
        phone: '+91 98451 10001',
        permissions: [],
      },
    });
    assert.equal(emptyPermRes.status, 400);

    for (const disallowed of [
      'staff.permissions',
      'payments.refund',
      'settings.edit',
      'reports.export',
      'attendance.override',
      'Receptionist',
    ]) {
      const badPermRes = await apiJson('/api/gym/gym-meridian/staff', {
        method: 'POST',
        token: ownerToken,
        body: {
          name: 'Bad Perm Staff',
          phone: '+91 98451 10002',
          permissions: ['dashboard.view', disallowed],
        },
      });
      assert.equal(
        badPermRes.status,
        400,
        `Expected disallowed permission ${disallowed} to be rejected with 400`
      );
    }

    // Create a custom staff member starting with ONLY View dashboard (dashboard.view)
    const createRes = await apiJson('/api/gym/gym-meridian/staff', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Meera Kulkarni',
        phone: '+91 98451 22334',
        permissions: ['dashboard.view'],
      },
    });
    assert.equal(createRes.status, 201, JSON.stringify(createRes.data));
    const staffRec = createRes.data.staff as {
      id: string;
      userId: string;
      permissions: string[];
    };
    assert.deepEqual(staffRec.permissions, ['dashboard.view']);

    // Authenticate staff via Firebase Phone OTP once and reuse this SAME existing session token
    // across every permission update & revocation below!
    const meeraFbToken = signTestFirebaseIdToken({
      sub: 'fb-uid-meera-custom-7perm',
      phone_number: '+919845122334',
    });
    const loginRes = await apiJson('/api/auth/staff/firebase-session', {
      method: 'POST',
      body: { idToken: meeraFbToken },
    });
    assert.equal(loginRes.status, 200, JSON.stringify(loginRes.data));
    const meeraToken = String(loginRes.data.token);

    const setMeeraPerms = async (permissions: string[]) => {
      const upd = await apiJson(
        `/api/gym/gym-meridian/staff/${staffRec.id}/permissions`,
        {
          method: 'PATCH',
          token: ownerToken,
          body: { permissions },
        }
      );
      assert.equal(upd.status, 200, JSON.stringify(upd.data));
    };

    // Helper to create a disposable test member owned by Meridian for edit/delete/payment checks
    const seedTargetMemberRes = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Disposable Test Member',
        phone: '+91 98451 88001',
        planId: store.plans.find((p) => p.gymId === 'gym-meridian' && p.status === 'ACTIVE')?.id,
      },
    });
    assert.equal(seedTargetMemberRes.status, 201, JSON.stringify(seedTargetMemberRes.data));
    const targetMemberId = String(
      (seedTargetMemberRes.data.member as { id: string }).id
    );
    const targetInvoiceId = String(
      (seedTargetMemberRes.data.invoice as { id: string }).id
    );

    // Clear targetMember's attendance today so check-in test is deterministic
    store.attendance = store.attendance.filter((a) => a.memberId !== targetMemberId);

    // ===== INDEPENDENT TEST OF EACH OF THE 7 PERMISSIONS =====

    // PERMISSION 1: dashboard.view ONLY
    assert.equal(
      (await apiJson('/api/gym/gym-meridian/dashboard', { token: meeraToken })).status,
      200
    );
    assert.equal(
      (await apiJson('/api/gym/gym-meridian/members', { token: meeraToken })).status,
      403
    );
    assert.equal(
      (
        await apiJson('/api/gym/gym-meridian/staff-checkin', {
          method: 'POST',
          token: meeraToken,
          body: { memberId: targetMemberId },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson('/api/gym/gym-meridian/members', {
          method: 'POST',
          token: meeraToken,
          body: { name: 'Blocked Add', phone: '+91 98451 88002' },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson(`/api/gym/gym-meridian/members/${targetMemberId}`, {
          method: 'PATCH',
          token: meeraToken,
          body: { name: 'Blocked Edit' },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson(`/api/gym/gym-meridian/members/${targetMemberId}/archive`, {
          method: 'POST',
          token: meeraToken,
          body: {},
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson('/api/gym/gym-meridian/payments', {
          method: 'POST',
          token: meeraToken,
          body: { invoiceId: targetInvoiceId, amountMinor: 1000, paymentMethod: 'CASH' },
        })
      ).status,
      403
    );

    // PERMISSION 2: members.view ONLY (existing session immediately loses dashboard.view & gains members.view!)
    await setMeeraPerms(['members.view']);
    assert.equal(
      (await apiJson('/api/gym/gym-meridian/dashboard', { token: meeraToken })).status,
      403
    );
    assert.equal(
      (await apiJson('/api/gym/gym-meridian/members', { token: meeraToken })).status,
      200
    );
    assert.equal(
      (
        await apiJson(`/api/gym/gym-meridian/members/${targetMemberId}/details`, {
          token: meeraToken,
        })
      ).status,
      200
    );
    assert.equal(
      (
        await apiJson('/api/gym/gym-meridian/members', {
          method: 'POST',
          token: meeraToken,
          body: { name: 'Blocked Add', phone: '+91 98451 88003' },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson(`/api/gym/gym-meridian/members/${targetMemberId}`, {
          method: 'PATCH',
          token: meeraToken,
          body: { name: 'Blocked Edit' },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson(`/api/gym/gym-meridian/members/${targetMemberId}`, {
          method: 'DELETE',
          token: meeraToken,
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson('/api/gym/gym-meridian/payments/recordable', {
          token: meeraToken,
        })
      ).status,
      403
    );

    // PERMISSION 3: attendance.manualCheckIn ONLY (Record check-ins)
    await setMeeraPerms(['attendance.manualCheckIn']);
    assert.equal(
      (await apiJson('/api/gym/gym-meridian/members', { token: meeraToken })).status,
      403
    );
    assert.equal(
      (
        await apiJson('/api/gym/gym-meridian/staff-checkin/members', {
          token: meeraToken,
        })
      ).status,
      200
    );
    assert.equal(
      (
        await apiJson('/api/gym/gym-meridian/staff-checkin/today', {
          token: meeraToken,
        })
      ).status,
      200
    );
    const checkInMemberId =
      store.members.find(
        (m) =>
          m.gymId === 'gym-meridian' &&
          m.accountStatus !== 'ARCHIVED' &&
          m.id !== targetMemberId &&
          store.memberships.some(
            (ms) =>
              ms.id === m.currentMembershipId &&
              ms.paymentActivationStatus === 'ACTIVATED' &&
              !ms.suspended &&
              !ms.cancelledAt &&
              ms.endDate >= getGymLocalDateIso(new Date(), DEFAULT_GYM_TIMEZONE)
          )
      )?.id ?? targetMemberId;
    store.attendance = store.attendance.filter((a) => a.memberId !== checkInMemberId);
    const checkInRes = await apiJson('/api/gym/gym-meridian/staff-checkin', {
      method: 'POST',
      token: meeraToken,
      body: { memberId: checkInMemberId },
    });
    assert.equal(checkInRes.status, 201, JSON.stringify(checkInRes.data));
    const checkInRecordId = String((checkInRes.data.record as { id: string }).id);
    assert.equal(
      (await apiJson('/api/gym/gym-meridian/dashboard', { token: meeraToken })).status,
      403
    );

    // PERMISSION 4: members.create ONLY (Add members)
    await setMeeraPerms(['members.create']);
    assert.equal(
      (
        await apiJson('/api/gym/gym-meridian/staff-checkin', {
          method: 'POST',
          token: meeraToken,
          body: { memberId: targetMemberId },
        })
      ).status,
      403
    );
    assert.equal(
      (await apiJson('/api/gym/gym-meridian/members', { token: meeraToken })).status,
      403
    );
    // Can read active plans to assign an initial plan, cannot create plans
    assert.equal(
      (await apiJson('/api/gym/gym-meridian/plans', { token: meeraToken })).status,
      200
    );
    assert.equal(
      (
        await apiJson('/api/gym/gym-meridian/plans', {
          method: 'POST',
          token: meeraToken,
          body: { name: 'Unauthorized Plan', durationType: 'MONTHLY', priceMinor: 100000 },
        })
      ).status,
      403
    );
    // Cannot record an initial payment without payments.create
    const addWithInitialPayBlocked = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: meeraToken,
      body: {
        name: 'Initial Pay Blocked',
        phone: '+91 98451 88009',
        planId: store.plans.find((p) => p.gymId === 'gym-meridian' && p.status === 'ACTIVE')?.id,
        initialPaymentMinor: 50000,
      },
    });
    assert.equal(addWithInitialPayBlocked.status, 400);
    // Can add member cleanly without initial payment
    const staffAddedMemberRes = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: meeraToken,
      body: {
        name: 'Staff Added Member',
        phone: '+91 98451 88010',
      },
    });
    assert.equal(staffAddedMemberRes.status, 201, JSON.stringify(staffAddedMemberRes.data));
    const staffAddedMemberId = String(
      (staffAddedMemberRes.data.member as { id: string }).id
    );

    // PERMISSION 5: members.edit ONLY (Edit members)
    await setMeeraPerms(['members.edit']);
    assert.equal(
      (
        await apiJson('/api/gym/gym-meridian/members', {
          method: 'POST',
          token: meeraToken,
          body: { name: 'Blocked Add After Revoke', phone: '+91 98451 88011' },
        })
      ).status,
      403
    );
    const editRes = await apiJson(
      `/api/gym/gym-meridian/members/${staffAddedMemberId}`,
      {
        method: 'PATCH',
        token: meeraToken,
        body: { name: 'Staff Edited Member' },
      }
    );
    assert.equal(editRes.status, 200, JSON.stringify(editRes.data));
    assert.equal(
      (editRes.data.member as { name: string }).name,
      'Staff Edited Member'
    );
    assert.equal(
      (
        await apiJson(`/api/gym/gym-meridian/members/${staffAddedMemberId}`, {
          method: 'DELETE',
          token: meeraToken,
        })
      ).status,
      403
    );

    // PERMISSION 6: members.archive ONLY (Delete members)
    await setMeeraPerms(['members.archive']);
    assert.equal(
      (
        await apiJson(`/api/gym/gym-meridian/members/${staffAddedMemberId}`, {
          method: 'PATCH',
          token: meeraToken,
          body: { name: 'Blocked Edit After Revoke' },
        })
      ).status,
      403
    );
    const deleteMemberRes = await apiJson(
      `/api/gym/gym-meridian/members/${staffAddedMemberId}`,
      {
        method: 'DELETE',
        token: meeraToken,
      }
    );
    assert.equal(deleteMemberRes.status, 200, JSON.stringify(deleteMemberRes.data));
    assert.equal(
      (deleteMemberRes.data.member as { accountStatus: string }).accountStatus,
      'ARCHIVED'
    );

    // PERMISSION 7: payments.create ONLY (Record payments)
    await setMeeraPerms(['payments.create']);
    assert.equal(
      (
        await apiJson(`/api/gym/gym-meridian/members/${targetMemberId}/archive`, {
          method: 'POST',
          token: meeraToken,
          body: {},
        })
      ).status,
      403
    );
    assert.equal(
      (await apiJson('/api/gym/gym-meridian/financials', { token: meeraToken })).status,
      403
    );
    const recordableRes = await apiJson('/api/gym/gym-meridian/payments/recordable', {
      token: meeraToken,
    });
    assert.equal(recordableRes.status, 200);
    const payRes = await apiJson('/api/gym/gym-meridian/payments', {
      method: 'POST',
      token: meeraToken,
      body: {
        invoiceId: targetInvoiceId,
        amountMinor: 50000,
        paymentMethod: 'UPI',
        transactionReference: 'STAFF-7PERM-PAY',
      },
    });
    assert.equal(payRes.status, 201, JSON.stringify(payRes.data));
    const staffPaymentId = String((payRes.data.payment as { id: string }).id);
    // Refunds remain strictly blocked (403)
    assert.equal(
      (
        await apiJson(`/api/gym/gym-meridian/payments/${staffPaymentId}/refund`, {
          method: 'POST',
          token: meeraToken,
          body: { refundAmountMinor: 10000, reason: 'Unauthorized refund' },
        })
      ).status,
      403
    );

    // ===== ZERO-PERMISSION REVOCATION ON EXISTING SESSION =====
    await setMeeraPerms([]);
    for (const check of [
      apiJson('/api/gym/gym-meridian/dashboard', { token: meeraToken }),
      apiJson('/api/gym/gym-meridian/members', { token: meeraToken }),
      apiJson('/api/gym/gym-meridian/staff-checkin/members', { token: meeraToken }),
      apiJson('/api/gym/gym-meridian/payments/recordable', { token: meeraToken }),
    ]) {
      assert.equal((await check).status, 403);
    }

    // ===== ALL 7 PERMISSIONS GRANTED: SELF-MODIFICATION, OWNER PROTECTION & CROSS-GYM ISOLATION =====
    await setMeeraPerms([
      'dashboard.view',
      'members.view',
      'attendance.manualCheckIn',
      'members.create',
      'members.edit',
      'members.archive',
      'payments.create',
    ]);

    // Staff CANNOT view, create, edit, change permissions of, or remove any staff (including self!)
    assert.equal(
      (await apiJson('/api/gym/gym-meridian/staff', { token: meeraToken })).status,
      403
    );
    assert.equal(
      (
        await apiJson(`/api/gym/gym-meridian/staff/${staffRec.id}/permissions`, {
          method: 'PATCH',
          token: meeraToken,
          body: { permissions: ['dashboard.view'] },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson(`/api/gym/gym-meridian/staff/${staffRec.id}`, {
          method: 'PATCH',
          token: meeraToken,
          body: { name: 'Self Hack' },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson(`/api/gym/gym-meridian/staff/${staffRec.id}`, {
          method: 'DELETE',
          token: meeraToken,
        })
      ).status,
      403
    );

    // Cross-gym isolation: Meridian staff with all 7 permissions receives 403 on every gym-foundry endpoint
    for (const crossRes of await Promise.all([
      apiJson('/api/gym/gym-foundry/dashboard', { token: meeraToken }),
      apiJson('/api/gym/gym-foundry/members', { token: meeraToken }),
      apiJson('/api/gym/gym-foundry/members', {
        method: 'POST',
        token: meeraToken,
        body: { name: 'Cross Gym', phone: '+91 98451 99991' },
      }),
      apiJson('/api/gym/gym-foundry/staff-checkin/members', { token: meeraToken }),
      apiJson('/api/gym/gym-foundry/payments/recordable', { token: meeraToken }),
      apiJson('/api/gym/gym-foundry/payments', {
        method: 'POST',
        token: meeraToken,
        body: { memberId: 'mem-priya', amountMinor: 1000, paymentMethod: 'CASH' },
      }),
    ])) {
      assert.equal(crossRes.status, 403);
    }

    // Owner account cannot be edited, demoted, or deleted via staff management
    assert.equal(
      (
        await apiJson('/api/gym/gym-meridian/staff/stf-meridian-owner', {
          method: 'DELETE',
          token: ownerToken,
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson('/api/gym/gym-meridian/staff/stf-meridian-owner', {
          method: 'PATCH',
          token: ownerToken,
          body: { status: 'INACTIVE' },
        })
      ).status,
      403
    );

    // ===== REMOVE STAFF ACCESS (DELETE) — IMMEDIATE REVOCATION + HISTORY PRESERVED =====
    const removeRes = await apiJson(
      `/api/gym/gym-meridian/staff/${staffRec.id}`,
      {
        method: 'DELETE',
        token: ownerToken,
      }
    );
    assert.equal(removeRes.status, 200);
    assert.equal(removeRes.data.ok, true);

    // Existing session token immediately invalidated (401)
    assert.equal(
      (await apiJson('/api/gym/gym-meridian/dashboard', { token: meeraToken })).status,
      401
    );
    // Fresh OTP login blocked (403)
    assert.equal(
      (
        await apiJson('/api/auth/staff/firebase-session', {
          method: 'POST',
          body: { idToken: meeraFbToken },
        })
      ).status,
      403
    );
    // Historical attendance & payment records remain preserved!
    assert.ok(
      store.attendance.some((a) => a.id === checkInRecordId),
      'Historical attendance recorded by removed staff must be preserved'
    );
    assert.ok(
      store.payments.some((p) => p.id === staffPaymentId),
      'Historical payment recorded by removed staff must be preserved'
    );
    // Audit logs recorded STAFF_CREATED, STAFF_PERMISSIONS_UPDATED, and STAFF_REMOVED
    const staffAudits = store.auditLogs.filter((l) => l.targetId === staffRec.id);
    assert.ok(staffAudits.some((l) => l.action === 'STAFF_CREATED'));
    assert.ok(staffAudits.some((l) => l.action === 'STAFF_PERMISSIONS_UPDATED'));
    assert.ok(staffAudits.some((l) => l.action === 'STAFF_REMOVED'));

    // Owner and Super Admin remain completely protected & operational
    assert.equal(
      (await apiJson('/api/gym/gym-meridian/dashboard', { token: ownerToken })).status,
      200
    );
    assert.equal(
      (await apiJson('/api/platform/dashboard', { token: superAdminToken })).status,
      200
    );
  });

  it('serves accurate Gym Owner Dashboard analytics across date ranges, granularities, branch isolation, and live data mutations', async () => {
    const ownerToken = await loginDemo('owner-meridian');
    const foundryToken = await loginDemo('owner-foundry');

    // Cross-gym isolation remains enforced (403)
    const crossGymDash = await apiJson('/api/gym/gym-meridian/dashboard?range=30d', {
      token: foundryToken,
    });
    assert.equal(crossGymDash.status, 403);

    // 1. Default 30d dashboard returns all 6 KPI fields + all 5 analytics charts
    const baseRes = await apiJson('/api/gym/gym-meridian/dashboard', {
      token: ownerToken,
    });
    assert.equal(baseRes.status, 200);
    const baseData = baseRes.data as {
      todayIso: string;
      filters: {
        range: string;
        startDate: string;
        endDate: string;
        branchId: string;
        revenueGranularity: string;
        attendanceGranularity: string;
      };
      kpis: {
        totalMembers: number;
        activeMembers: number;
        inactiveMembersCount: number;
        expiringSoonCount: number;
        todayCheckIns: number;
        monthlyRevenueMinor: number;
        outstandingDuesMinor: number;
      };
      analytics: {
        revenueTrend: {
          granularity: string;
          totalGrossMinor: number;
          totalRefundsMinor: number;
          totalNetMinor: number;
          points: Array<{ key: string; netMinor: number }>;
        };
        attendanceTrend: {
          granularity: string;
          totalCheckIns: number;
          points: Array<{ key: string; checkIns: number }>;
        };
        membershipGrowth: {
          totalNewRegistrations: number;
          totalExpiredMemberships: number;
          points: Array<{ key: string }>;
        };
        membershipDistribution: {
          totalMembers: number;
          segments: Array<{ category: string; count: number; sharePercent: number }>;
        };
        paymentOverview: {
          totalInvoices: number;
          totalBilledMinor: number;
          totalCollectedMinor: number;
          totalOutstandingMinor: number;
          buckets: Array<{ category: string; count: number }>;
        };
      };
    };

    assert.equal(baseData.filters.range, '30d');
    assert.equal(baseData.filters.branchId, 'ALL');
    assert.equal(typeof baseData.kpis.inactiveMembersCount, 'number');
    assert.equal(typeof baseData.kpis.monthlyRevenueMinor, 'number');
    assert.equal(typeof baseData.kpis.outstandingDuesMinor, 'number');
    assert.equal(
      baseData.analytics.revenueTrend.totalGrossMinor -
        baseData.analytics.revenueTrend.totalRefundsMinor,
      baseData.analytics.revenueTrend.totalNetMinor
    );
    assert.equal(baseData.analytics.revenueTrend.points.length, 30);

    // Mutually exclusive membership distribution sums to exact non-archived member total
    const distSum = baseData.analytics.membershipDistribution.segments.reduce(
      (sum, s) => sum + s.count,
      0
    );
    assert.equal(distSum, baseData.analytics.membershipDistribution.totalMembers);
    assert.equal(distSum, baseData.kpis.totalMembers);
    assert.deepEqual(
      baseData.analytics.membershipDistribution.segments.map((s) => s.category),
      ['ACTIVE', 'EXPIRING_SOON', 'EXPIRED', 'FROZEN']
    );

    // Payment overview separates collected from outstanding and reconciles total billed
    assert.equal(
      baseData.analytics.paymentOverview.totalCollectedMinor +
        baseData.analytics.paymentOverview.totalOutstandingMinor,
      baseData.analytics.paymentOverview.totalBilledMinor
    );
    assert.deepEqual(
      baseData.analytics.paymentOverview.buckets.map((b) => b.category),
      ['PAID', 'PARTIAL', 'PENDING', 'OVERDUE']
    );

    // 2. Test all date range presets & granularity overrides
    for (const preset of ['7d', '30d', '3m', '6m', '12m'] as const) {
      const r = await apiJson(
        `/api/gym/gym-meridian/dashboard?range=${preset}&revenueGranularity=monthly&attendanceGranularity=weekly`,
        { token: ownerToken }
      );
      assert.equal(r.status, 200);
      const d = r.data as typeof baseData;
      assert.equal(d.filters.range, preset);
      assert.equal(d.analytics.revenueTrend.granularity, 'monthly');
      assert.equal(d.analytics.attendanceTrend.granularity, 'weekly');
    }

    // Custom date range valid & invalid cases
    const customValid = await apiJson(
      `/api/gym/gym-meridian/dashboard?range=custom&startDate=2026-10-01&endDate=${baseData.todayIso}`,
      { token: ownerToken }
    );
    assert.equal(customValid.status, 200);
    assert.equal((customValid.data as typeof baseData).filters.range, 'custom');
    assert.equal((customValid.data as typeof baseData).filters.startDate, '2026-10-01');

    const customInvalid = await apiJson(
      '/api/gym/gym-meridian/dashboard?range=custom&startDate=2026-12-20&endDate=2026-11-01',
      { token: ownerToken }
    );
    assert.equal(customInvalid.status, 400);

    // 3. Branch isolation: unknown/unauthorized branch rejected with 400; valid branch scopes all metrics
    const invalidBranch = await apiJson(
      '/api/gym/gym-meridian/dashboard?branchId=branch-unknown-999',
      { token: ownerToken }
    );
    assert.equal(invalidBranch.status, 400);

    const meridianGym = store.gyms.find((g) => g.id === 'gym-meridian')!;
    const prevBranches = meridianGym.branches;
    meridianGym.branches = [
      { id: 'br-main', name: 'Main Branch' },
      { id: 'br-east', name: 'East Wing' },
    ];
    const firstMember = store.members.find(
      (m) => m.gymId === 'gym-meridian' && m.accountStatus !== 'ARCHIVED'
    )!;
    const prevMemberBranch = firstMember.branchId;
    firstMember.branchId = 'br-east';

    try {
      const eastDash = await apiJson(
        '/api/gym/gym-meridian/dashboard?range=30d&branchId=br-east',
        { token: ownerToken }
      );
      assert.equal(eastDash.status, 200);
      const eastData = eastDash.data as typeof baseData;
      assert.equal(eastData.filters.branchId, 'br-east');
      assert.equal(eastData.kpis.totalMembers, 1);
      assert.equal(eastData.analytics.membershipDistribution.totalMembers, 1);
    } finally {
      firstMember.branchId = prevMemberBranch;
      meridianGym.branches = prevBranches;
    }

    // 4. Live updates: adding a member with initial payment + recording a check-in updates KPIs & charts
    const beforeTotalMembers = baseData.kpis.totalMembers;
    const beforeNetRevenue = baseData.analytics.revenueTrend.totalNetMinor;
    const beforeCheckIns = baseData.analytics.attendanceTrend.totalCheckIns;
    const meridianPlan = store.plans.find(
      (p) => p.gymId === 'gym-meridian' && p.status === 'ACTIVE'
    )!;

    const addMemRes = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Kabir Analytics Test',
        phone: '+919845099123',
        email: 'kabir.analytics@gymflow.io',
        planId: meridianPlan.id,
        initialPaymentMinor: Math.round(meridianPlan.priceMinor * 1.18),
        paymentMethod: 'UPI',
      },
    });
    assert.equal(addMemRes.status, 201);
    const createdMember = addMemRes.data.member as { id: string };

    const checkInRes = await apiJson('/api/gym/gym-meridian/attendance/manual', {
      method: 'POST',
      token: ownerToken,
      body: { memberId: createdMember.id, reason: 'Dashboard live update check' },
    });
    assert.equal(checkInRes.status, 201);

    const afterRes = await apiJson('/api/gym/gym-meridian/dashboard?range=30d', {
      token: ownerToken,
    });
    assert.equal(afterRes.status, 200);
    const afterData = afterRes.data as typeof baseData;
    assert.equal(afterData.kpis.totalMembers, beforeTotalMembers + 1);
    assert.equal(
      afterData.analytics.membershipDistribution.totalMembers,
      beforeTotalMembers + 1
    );
    assert.equal(
      afterData.analytics.revenueTrend.totalNetMinor,
      beforeNetRevenue + Math.round(meridianPlan.priceMinor * 1.18)
    );
    assert.equal(
      afterData.analytics.attendanceTrend.totalCheckIns,
      beforeCheckIns + 1
    );
  });

  it('supports multiple gyms per owner including identical gym names across same and different owners with strict isolation', async () => {
    const ownerMeridian = await loginDemo('owner-meridian');
    const ownerFoundry = await loginDemo('owner-foundry');
    const superAdmin = await loginDemo('super-admin');

    // Same owner creates two gyms with the EXACT SAME NAME and distinct locations
    const g1Res = await apiJson('/api/owner/gyms', {
      method: 'POST',
      token: ownerMeridian,
      body: {
        name: 'Iron Pulse Fitness',
        address: 'Indiranagar 100ft Rd, Bengaluru',
        planId: 'plan-growth',
        switchToNew: true,
      },
    });
    assert.equal(g1Res.status, 201);
    const gym1 = g1Res.data.gym as { id: string; name: string; address: string };
    assert.equal(gym1.name, 'Iron Pulse Fitness');

    const g2Res = await apiJson('/api/owner/gyms', {
      method: 'POST',
      token: ownerMeridian,
      body: {
        name: 'Iron Pulse Fitness',
        address: 'Koramangala 4th Block, Bengaluru',
        planId: 'plan-pro',
        switchToNew: false,
      },
    });
    assert.equal(g2Res.status, 201);
    const gym2 = g2Res.data.gym as { id: string; name: string; address: string };
    assert.equal(gym2.name, 'Iron Pulse Fitness');
    assert.notEqual(gym1.id, gym2.id, 'Same-name gyms must have distinct globally unique gymIds');

    // Different owner can ALSO create a gym with the exact same name
    const otherOwnerGymRes = await apiJson('/api/owner/gyms', {
      method: 'POST',
      token: ownerFoundry,
      body: {
        name: 'Iron Pulse Fitness',
        address: 'Bandra West, Mumbai',
        planId: 'plan-starter',
      },
    });
    assert.equal(otherOwnerGymRes.status, 201);
    const otherOwnerGym = otherOwnerGymRes.data.gym as { id: string; name: string };
    assert.notEqual(otherOwnerGym.id, gym1.id);
    assert.notEqual(otherOwnerGym.id, gym2.id);

    // Cross-owner isolation: ownerFoundry CANNOT access ownerMeridian's gym1 or gym2
    assert.equal(
      (await apiJson(`/api/gym/${gym1.id}/dashboard`, { token: ownerFoundry })).status,
      403
    );
    assert.equal(
      (await apiJson(`/api/gym/${otherOwnerGym.id}/dashboard`, { token: ownerMeridian })).status,
      403
    );

    // Owner switches active gym without re-logging in
    const switchRes = await apiJson('/api/owner/active-gym', {
      method: 'POST',
      token: ownerMeridian,
      body: { gymId: gym2.id },
    });
    assert.equal(switchRes.status, 200);
    assert.equal((switchRes.data.user as { gymId: string }).gymId, gym2.id);

    // Suspending Gym 2 must NEVER block the owner from accessing Gym 1 or Meridian
    const suspendGym2 = await apiJson(`/api/platform/gyms/${gym2.id}/status`, {
      method: 'PATCH',
      token: superAdmin,
      body: { status: 'SUSPENDED' },
    });
    assert.equal(suspendGym2.status, 200);

    const gym1Dash = await apiJson(`/api/gym/${gym1.id}/dashboard`, { token: ownerMeridian });
    assert.equal(gym1Dash.status, 200);
    const meridianDash = await apiJson('/api/gym/gym-meridian/dashboard', { token: ownerMeridian });
    assert.equal(meridianDash.status, 200);

    // Suspended Gym 2 itself is blocked from direct access
    const suspendedDash = await apiJson(`/api/gym/${gym2.id}/dashboard`, { token: ownerMeridian });
    assert.equal(suspendedDash.status, 403);

    // Reset active gym back to gym-meridian for clean session state
    await apiJson('/api/owner/active-gym', {
      method: 'POST',
      token: ownerMeridian,
      body: { gymId: 'gym-meridian' },
    });
  });

  it('enforces central SaaS plan entitlements, active-member limits, Super Admin plan control, and explicit subscription workflows', async () => {
    const superAdmin = await loginDemo('super-admin');
    const ownerToken = await loginDemo('owner-meridian');

    // Create a dedicated test gym on Starter plan
    const createRes = await apiJson('/api/owner/gyms', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Entitlement Lab Gym',
        address: 'Whitefield, Bengaluru',
        planId: 'plan-starter',
        switchToNew: false,
      },
    });
    assert.equal(createRes.status, 201);
    const gymId = (createRes.data.gym as { id: string }).id;

    // 1. Starter plan blocks advanced_reports and whatsapp_automation via backend middleware (403 FEATURE_NOT_ENTITLED)
    const blockedReports = await apiJson(`/api/gym/${gymId}/reports`, { token: ownerToken });
    assert.equal(blockedReports.status, 403);
    assert.equal(blockedReports.data.code, 'FEATURE_NOT_ENTITLED');

    const blockedWhatsApp = await apiJson(`/api/gym/${gymId}/whatsapp`, { token: ownerToken });
    assert.equal(blockedWhatsApp.status, 403);
    assert.equal(blockedWhatsApp.data.code, 'FEATURE_NOT_ENTITLED');

    // 2. Super Admin lists plans and assigns custom maxActiveMembers = 1 override ONLY to this gym
    const plansRes = await apiJson('/api/platform/plans', { token: superAdmin });
    assert.equal(plansRes.status, 200);
    const plansList = plansRes.data.plans as Array<{ code: string; monthlyPriceMinor: number }>;
    assert.ok(plansList.some((p) => p.code === 'STARTER' && p.monthlyPriceMinor === 79900));
    assert.ok(plansList.some((p) => p.code === 'GROWTH' && p.monthlyPriceMinor === 149900));
    assert.ok(plansList.some((p) => p.code === 'PRO' && p.monthlyPriceMinor === 249900));

    const assignCap = await apiJson(`/api/platform/gyms/${gymId}/plan`, {
      method: 'PATCH',
      token: superAdmin,
      body: {
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
        override: { maxActiveMembers: 1 },
      },
    });
    assert.equal(assignCap.status, 200);

    // Create 1st member -> succeeds
    const m1 = await apiJson(`/api/gym/${gymId}/members`, {
      method: 'POST',
      token: ownerToken,
      body: { name: 'Limit Member One', phone: '+919870001001' },
    });
    assert.equal(m1.status, 201);

    // 2nd member hits active member cap -> 403 PLAN_LIMIT_REACHED
    const m2 = await apiJson(`/api/gym/${gymId}/members`, {
      method: 'POST',
      token: ownerToken,
      body: { name: 'Limit Member Two', phone: '+919870001002' },
    });
    assert.equal(m2.status, 403);
    assert.equal(m2.data.code, 'PLAN_LIMIT_REACHED');

    // 3. Direct self-assignment by Gym Owner is blocked (403); upgrades flow through Plan Change Requests + Super Admin approval
    const directOwnerUpgradeBlocked = await apiJson(`/api/gym/${gymId}/subscription/change-plan`, {
      method: 'POST',
      token: ownerToken,
      body: { targetPlanId: 'plan-growth', billingInterval: 'MONTHLY', confirmExplicit: true },
    });
    assert.equal(directOwnerUpgradeBlocked.status, 403);

    const upgradeReqRes = await apiJson(`/api/gym/${gymId}/plan-change-requests`, {
      method: 'POST',
      token: ownerToken,
      body: {
        targetPlanId: 'plan-growth',
        billingInterval: 'MONTHLY',
        confirmExplicit: true,
      },
    });
    assert.equal(upgradeReqRes.status, 201, JSON.stringify(upgradeReqRes.data));
    const upgradeReq = upgradeReqRes.data.request as {
      id: string;
      amountPayableMinor: number;
      requiresPaymentVerification: boolean;
    };
    const todayIsoEnt = new Date().toISOString().slice(0, 10);
    if (upgradeReq.requiresPaymentVerification && upgradeReq.amountPayableMinor > 0) {
      const verifyPayRes = await apiJson(
        `/api/platform/plan-change-requests/${upgradeReq.id}/verify-payment`,
        {
          method: 'POST',
          token: superAdmin,
          body: {
            paymentMethod: 'UPI',
            paymentDateIso: todayIsoEnt,
            transactionReference: `UPI-ENT-UPG-${Date.now()}`,
            amountMinor: upgradeReq.amountPayableMinor,
          },
        }
      );
      assert.equal(verifyPayRes.status, 200, JSON.stringify(verifyPayRes.data));
    }
    const approveUpgradeRes = await apiJson(
      `/api/platform/plan-change-requests/${upgradeReq.id}/approve`,
      {
        method: 'POST',
        token: superAdmin,
        body: { confirmExplicit: true },
      }
    );
    assert.equal(approveUpgradeRes.status, 200, JSON.stringify(approveUpgradeRes.data));

    // WhatsApp & Reports are now unlocked!
    assert.equal((await apiJson(`/api/gym/${gymId}/whatsapp`, { token: ownerToken })).status, 200);
    assert.equal((await apiJson(`/api/gym/${gymId}/reports`, { token: ownerToken })).status, 200);

    // 4. Explicit renewal requires confirmExplicit: true and UPI reference, starts Pending Verification until Super Admin verifies
    const renewBlocked = await apiJson(`/api/gym/${gymId}/subscription/renew`, {
      method: 'POST',
      token: ownerToken,
      body: { billingInterval: 'YEARLY' },
    });
    assert.equal(renewBlocked.status, 400);

    const renewOk = await apiJson(`/api/gym/${gymId}/subscription/renew`, {
      method: 'POST',
      token: ownerToken,
      body: {
        billingInterval: 'YEARLY',
        paymentMethod: 'UPI',
        transactionReference: `UPI-ENTLAB-${Date.now()}`,
        confirmExplicit: true,
      },
    });
    assert.equal(renewOk.status, 200);
    assert.equal(renewOk.data.pendingVerification, true);
    const pendingPayId = (renewOk.data.payment as { id: string }).id;
    const verifyRes = await apiJson(`/api/platform/payments/${pendingPayId}/verify`, {
      method: 'POST',
      token: superAdmin,
    });
    assert.equal(verifyRes.status, 200);

    // 5. Downgrade via Plan Change Request applies with ₹0 refund and zero data deletion
    const downgradeReqRes = await apiJson(`/api/gym/${gymId}/plan-change-requests`, {
      method: 'POST',
      token: ownerToken,
      body: {
        targetPlanId: 'plan-starter',
        billingInterval: 'MONTHLY',
        confirmExplicit: true,
      },
    });
    assert.equal(downgradeReqRes.status, 201, JSON.stringify(downgradeReqRes.data));
    const downgradeReqId = (downgradeReqRes.data.request as { id: string }).id;
    const approveDowngradeRes = await apiJson(
      `/api/platform/plan-change-requests/${downgradeReqId}/approve`,
      {
        method: 'POST',
        token: superAdmin,
        body: { confirmExplicit: true },
      }
    );
    assert.equal(approveDowngradeRes.status, 200, JSON.stringify(approveDowngradeRes.data));
    assert.equal((approveDowngradeRes.data.quote as { refundIssuedMinor: number }).refundIssuedMinor, 0);

    // 6. Cancel at period end preserves all gym data
    const cancelRes = await apiJson(`/api/gym/${gymId}/subscription/cancel`, {
      method: 'POST',
      token: ownerToken,
      body: { reason: 'End of term test' },
    });
    assert.equal(cancelRes.status, 200);
    assert.equal((cancelRes.data.subscription as { cancelAtPeriodEnd?: boolean }).cancelAtPeriodEnd, true);
    assert.equal(store.members.filter((m) => m.gymId === gymId).length, 1);
  });

  it('enforces honest WhatsApp NOT_CONFIGURED status, per-gym prepaid credit isolation, and HMAC-SHA256 webhook updates', async () => {
    const ownerToken = await loginDemo('owner-meridian');
    const superAdminToken = await loginDemo('super-admin');

    // Create two independent Growth gyms under the same owner
    const waGymARes = await apiJson('/api/owner/gyms', {
      method: 'POST',
      token: ownerToken,
      body: { name: 'WA Club A', address: 'HSR, Bengaluru', planId: 'plan-growth', switchToNew: false },
    });
    const waGymBRes = await apiJson('/api/owner/gyms', {
      method: 'POST',
      token: ownerToken,
      body: { name: 'WA Club B', address: 'Jayanagar, Bengaluru', planId: 'plan-growth', switchToNew: false },
    });
    assert.equal(waGymARes.status, 201);
    assert.equal(waGymBRes.status, 201);
    const gymAId = (waGymARes.data.gym as { id: string }).id;
    const gymBId = (waGymBRes.data.gym as { id: string }).id;

    // 1. ₹199 pack (wa-pack-250) on Gym A attaches to next subscription billing — MUST NOT add 250 credits immediately
    const buyRes = await apiJson(`/api/gym/${gymAId}/whatsapp/credits/purchase`, {
      method: 'POST',
      token: ownerToken,
      body: { packId: 'wa-pack-250' },
    });
    assert.equal(buyRes.status, 201);
    assert.equal((buyRes.data.purchase as { status: string }).status, 'PENDING_BILLING_ADDON');

    const waABeforePay = await apiJson(`/api/gym/${gymAId}/whatsapp`, { token: ownerToken });
    const waBBeforePay = await apiJson(`/api/gym/${gymBId}/whatsapp`, { token: ownerToken });
    assert.equal(waABeforePay.status, 200);
    assert.equal(waBBeforePay.status, 200);
    assert.equal((waABeforePay.data.wallet as { balanceCredits: number }).balanceCredits, 0);
    assert.equal((waBBeforePay.data.wallet as { balanceCredits: number }).balanceCredits, 0);
    assert.equal((waABeforePay.data.providerStatus as { configured: boolean }).configured, false);
    assert.equal(JSON.stringify(waABeforePay.data).includes('WHATSAPP_ACCESS_TOKEN'), false);

    // Record verified subscription payment on Gym A -> unlocks the 250 credits ONLY on Gym A (Gym B stays 0)
    const gymAInv = store.saasInvoices.find((i) => i.gymId === gymAId);
    const paySubRes = await apiJson(`/api/platform/gyms/${gymAId}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        invoiceId: gymAInv?.id,
        amountMinor: gymAInv?.totalMinor ?? 199900,
        paymentMethod: 'UPI',
        transactionReference: 'UPI-WA-TEST-27-SETTLE',
        notes: 'Verified subscription billing with ₹199 WhatsApp add-on',
      },
    });
    assert.equal(paySubRes.status, 201);

    const waA = await apiJson(`/api/gym/${gymAId}/whatsapp`, { token: ownerToken });
    const waB = await apiJson(`/api/gym/${gymBId}/whatsapp`, { token: ownerToken });
    assert.equal((waA.data.wallet as { balanceCredits: number }).balanceCredits, 250);
    assert.equal((waB.data.wallet as { balanceCredits: number }).balanceCredits, 0);

    // 2. Verify Meta webhook HMAC-SHA256 verification, delivery status updates, idempotency, out-of-order, malformed, unknown & async failure reversal
    const prevAppSecret = process.env.WHATSAPP_APP_SECRET;
    process.env.WHATSAPP_APP_SECRET = 'test-meta-webhook-secret';
    try {
      store.whatsappMessageLogs.unshift({
        id: 'wa-log-webhook-test',
        gymId: gymAId,
        memberId: 'mem-test',
        memberName: 'Webhook Member',
        recipientPhone: '+919845099000',
        membershipId: null,
        notificationType: 'EXPIRY_REMINDER_3D',
        templateName: 'gymflow_membership_expiry_3d',
        status: 'SENT',
        providerMessageId: 'wamid.test.webhook.001',
        idempotencyKey: `wa:${gymAId}:mem-test:ms:EXPIRY_REMINDER_3D:2026-04-15`,
        creditsDeducted: 1,
        attempts: 1,
        errorCode: null,
        errorMessage: null,
        scheduledForDateIso: '2026-04-15',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const signHook = (body: unknown) =>
        'sha256=' +
        crypto
          .createHmac('sha256', 'test-meta-webhook-secret')
          .update(JSON.stringify(body))
          .digest('hex');

      const webhookBody = {
        entry: [
          {
            changes: [
              {
                value: {
                  statuses: [{ id: 'wamid.test.webhook.001', status: 'delivered' }],
                },
              },
            ],
          },
        ],
      };

      // Invalid signature rejected (401)
      const badHook = await apiJson('/api/webhooks/whatsapp', {
        method: 'POST',
        headers: { 'X-Hub-Signature-256': 'sha256=000000000000' },
        body: webhookBody,
      });
      assert.equal(badHook.status, 401);

      // Valid signature accepted and updates log status to DELIVERED
      const okHook = await apiJson('/api/webhooks/whatsapp', {
        method: 'POST',
        headers: { 'X-Hub-Signature-256': signHook(webhookBody) },
        body: webhookBody,
      });
      assert.equal(okHook.status, 200);
      assert.equal(okHook.data.updated, 1);

      const updatedLog = store.whatsappMessageLogs.find((l) => l.id === 'wa-log-webhook-test');
      assert.equal(updatedLog?.status, 'DELIVERED');

      // Repeated duplicate webhook event is idempotent (updated === 0, duplicates === 1)
      const dupHook = await apiJson('/api/webhooks/whatsapp', {
        method: 'POST',
        headers: { 'X-Hub-Signature-256': signHook(webhookBody) },
        body: webhookBody,
      });
      assert.equal(dupHook.status, 200);
      assert.equal(dupHook.data.updated, 0);
      assert.equal(dupHook.data.duplicates, 1);

      // Transition DELIVERED -> READ, then ensure out-of-order READ -> DELIVERED does NOT regress
      const readBody = {
        entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.test.webhook.001', status: 'read' }] } }] }],
      };
      const readHook = await apiJson('/api/webhooks/whatsapp', {
        method: 'POST',
        headers: { 'X-Hub-Signature-256': signHook(readBody) },
        body: readBody,
      });
      assert.equal(readHook.status, 200);
      assert.equal(readHook.data.updated, 1);
      assert.equal(store.whatsappMessageLogs.find((l) => l.id === 'wa-log-webhook-test')?.status, 'READ');

      const regressHook = await apiJson('/api/webhooks/whatsapp', {
        method: 'POST',
        headers: { 'X-Hub-Signature-256': signHook(webhookBody) },
        body: webhookBody,
      });
      assert.equal(regressHook.status, 200);
      assert.equal(regressHook.data.updated, 0);
      assert.equal(store.whatsappMessageLogs.find((l) => l.id === 'wa-log-webhook-test')?.status, 'READ');

      // Unknown message ID & malformed payload handled safely without crashing
      const unknownBody = {
        entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.does.not.exist', status: 'delivered' }] } }] }],
      };
      const unknownHook = await apiJson('/api/webhooks/whatsapp', {
        method: 'POST',
        headers: { 'X-Hub-Signature-256': signHook(unknownBody) },
        body: unknownBody,
      });
      assert.equal(unknownHook.status, 200);
      assert.equal(unknownHook.data.updated, 0);
      assert.equal(unknownHook.data.ignored, 1);

      const malformedBody = { unexpected: 'shape', entry: 'not-an-array' };
      const malformedHook = await apiJson('/api/webhooks/whatsapp', {
        method: 'POST',
        headers: { 'X-Hub-Signature-256': signHook(malformedBody) },
        body: malformedBody,
      });
      assert.equal(malformedHook.status, 200);
      assert.equal(malformedHook.data.updated, 0);

      // Async FAILED webhook reverses deducted credit ONCE (never twice on duplicate failed event)
      store.whatsappMessageLogs.unshift({
        id: 'wa-log-async-fail',
        gymId: gymAId,
        memberId: 'mem-test-2',
        memberName: 'Async Fail Member',
        recipientPhone: '+919845099001',
        membershipId: null,
        notificationType: 'EXPIRY_REMINDER_1D',
        templateName: 'gymflow_membership_expiry_1d',
        status: 'SENT',
        providerMessageId: 'wamid.test.async.fail.001',
        idempotencyKey: `wa:${gymAId}:mem-test-2:ms:EXPIRY_REMINDER_1D:2026-04-15`,
        creditsDeducted: 1,
        attempts: 1,
        errorCode: null,
        errorMessage: null,
        scheduledForDateIso: '2026-04-15',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      const balBeforeFail = store.getOrCreateWhatsAppWallet(gymAId).balanceCredits;
      const failBody = {
        entry: [
          {
            changes: [
              {
                value: {
                  statuses: [
                    {
                      id: 'wamid.test.async.fail.001',
                      status: 'failed',
                      errors: [{ code: 131026, title: 'Message undeliverable' }],
                    },
                  ],
                },
              },
            ],
          },
        ],
      };
      const failHook1 = await apiJson('/api/webhooks/whatsapp', {
        method: 'POST',
        headers: { 'X-Hub-Signature-256': signHook(failBody) },
        body: failBody,
      });
      assert.equal(failHook1.status, 200);
      assert.equal(failHook1.data.updated, 1);
      assert.equal(failHook1.data.creditsReversed, 1);
      assert.equal(store.getOrCreateWhatsAppWallet(gymAId).balanceCredits, balBeforeFail + 1);

      const failHook2 = await apiJson('/api/webhooks/whatsapp', {
        method: 'POST',
        headers: { 'X-Hub-Signature-256': signHook(failBody) },
        body: failBody,
      });
      assert.equal(failHook2.status, 200);
      assert.equal(failHook2.data.creditsReversed, 0);
      assert.equal(store.getOrCreateWhatsAppWallet(gymAId).balanceCredits, balBeforeFail + 1);
    } finally {
      if (prevAppSecret === undefined) delete process.env.WHATSAPP_APP_SECRET;
      else process.env.WHATSAPP_APP_SECRET = prevAppSecret;
    }
  });

  it('creates SHA-256 verified isolated backups and executes controlled dry-run recovery without affecting other gyms', async () => {
    const ownerToken = await loginDemo('owner-meridian');
    const tmpBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gymflow-api-backups-'));
    const prevBackupDir = process.env.BACKUP_STORAGE_DIR;
    process.env.BACKUP_STORAGE_DIR = tmpBackupDir;

    try {
      const gymRes = await apiJson('/api/owner/gyms', {
        method: 'POST',
        token: ownerToken,
        body: { name: 'Backup Vault Gym', address: 'MG Road, Bengaluru', planId: 'plan-pro', switchToNew: false },
      });
      assert.equal(gymRes.status, 201);
      const gymId = (gymRes.data.gym as { id: string }).id;
      const meridianCountBefore = store.members.filter((m) => m.gymId === 'gym-meridian').length;

      // Add 1 baseline member before snapshot
      const baselineMember = await apiJson(`/api/gym/${gymId}/members`, {
        method: 'POST',
        token: ownerToken,
        body: { name: 'Baseline Member', phone: '+919870002001' },
      });
      assert.equal(baselineMember.status, 201);

      // 1. Create manual backup in isolated storage
      const runRes = await apiJson(`/api/gym/${gymId}/backups/run`, {
        method: 'POST',
        token: ownerToken,
      });
      assert.equal(runRes.status, 201);
      const backupRecord = runRes.data.record as { id: string; integrityValid: boolean };
      assert.equal(backupRecord.integrityValid, true);

      // 2. Verify SHA-256 integrity endpoint
      const verifyRes = await apiJson(`/api/gym/${gymId}/backups/${backupRecord.id}/verify`, {
        token: ownerToken,
      });
      assert.equal(verifyRes.status, 200);
      assert.equal(verifyRes.data.valid, true);

      // 3. Export endpoint returns verified snapshot JSON
      const exportRes = await apiJson(`/api/gym/${gymId}/backups/${backupRecord.id}/export`, {
        token: ownerToken,
      });
      assert.equal(exportRes.status, 200);
      assert.equal(exportRes.data.gymId, gymId);

      // 4. Mutate live data (add another member after snapshot)
      const postBackupMember = await apiJson(`/api/gym/${gymId}/members`, {
        method: 'POST',
        token: ownerToken,
        body: { name: 'Post Snapshot Member', phone: '+919870002002' },
      });
      assert.equal(postBackupMember.status, 201);
      assert.equal(store.members.filter((m) => m.gymId === gymId).length, 2);

      // 5. Dry-run preview returns counts and exact confirmation phrase
      const previewRes = await apiJson(
        `/api/gym/${gymId}/backups/${backupRecord.id}/restore-preview`,
        { method: 'POST', token: ownerToken }
      );
      assert.equal(previewRes.status, 200);
      const preview = previewRes.data.preview as {
        requiredConfirmationPhrase: string;
        currentCounts: { members: number };
        backupCounts: { members: number };
      };
      assert.equal(preview.requiredConfirmationPhrase, `RESTORE ${gymId}`);
      assert.equal(preview.currentCounts.members, 2);
      assert.equal(preview.backupCounts.members, 1);

      // 6. Wrong confirmation phrase is rejected (400)
      const wrongRestore = await apiJson(
        `/api/gym/${gymId}/backups/${backupRecord.id}/restore`,
        {
          method: 'POST',
          token: ownerToken,
          body: { confirmationText: 'WRONG PHRASE' },
        }
      );
      assert.equal(wrongRestore.status, 400);
      assert.equal(store.members.filter((m) => m.gymId === gymId).length, 2);

      // 7. Exact confirmation phrase restores snapshot, creates PRE_RESTORE_SAFETY backup, and leaves Meridian untouched
      const okRestore = await apiJson(
        `/api/gym/${gymId}/backups/${backupRecord.id}/restore`,
        {
          method: 'POST',
          token: ownerToken,
          body: { confirmationText: `RESTORE ${gymId}` },
        }
      );
      assert.equal(okRestore.status, 200);
      assert.ok(okRestore.data.safetyBackupId);
      assert.equal(store.members.filter((m) => m.gymId === gymId).length, 1);
      assert.equal(
        store.members.filter((m) => m.gymId === 'gym-meridian').length,
        meridianCountBefore,
        'Restoring one gym must never affect another gym'
      );

      // Audit trail records backup creation & restore
      const listAfter = await apiJson(`/api/gym/${gymId}/backups`, { token: ownerToken });
      assert.equal(listAfter.status, 200);
      const backupsAfter = listAfter.data.backups as Array<{ trigger: string }>;
      assert.ok(backupsAfter.some((b) => b.trigger === 'PRE_RESTORE_SAFETY'));
    } finally {
      if (prevBackupDir === undefined) delete process.env.BACKUP_STORAGE_DIR;
      else process.env.BACKUP_STORAGE_DIR = prevBackupDir;
      fs.rmSync(tmpBackupDir, { recursive: true, force: true });
    }
  });

  it('Part 2: enforces atomic tenant creation, authoritative plan pricing, paid verification, same-name multi-gym owner reuse, idempotency, and safe Assign Plan', async () => {
    const superAdminToken = await loginDemo('super-admin');
    const ownerToken = await loginDemo('owner-meridian');

    // 1. Authorization: Gym Owner cannot create tenants or assign plans via platform APIs (403)
    const ownerCreateBlocked = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Unauthorized Gym',
        ownerName: 'Bad Actor',
        ownerPhone: '9876509988',
        city: 'Pune',
        state: 'Maharashtra',
        address: 'FC Road',
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
      },
    });
    assert.equal(ownerCreateBlocked.status, 403);

    const ownerAssignBlocked = await apiJson('/api/platform/gyms/gym-meridian/plan', {
      method: 'PATCH',
      token: ownerToken,
      body: { planId: 'plan-pro', billingInterval: 'YEARLY' },
    });
    assert.equal(ownerAssignBlocked.status, 403);

    // 2. Missing City/State/Address & invalid Indian mobile return 400 with fieldErrors and create zero records
    const gymCountBefore = store.gyms.length;
    const subCountBefore = store.saasSubscriptions.length;
    const invalidRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Incomplete Gym',
        ownerName: 'Test Owner',
        ownerPhone: '4123456789', // invalid Indian mobile (starts with 4)
        city: '',
        state: '',
        address: '',
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
      },
    });
    assert.equal(invalidRes.status, 400);
    const fieldErrors = invalidRes.data.fieldErrors as Record<string, string>;
    assert.ok(fieldErrors.ownerPhone);
    assert.ok(fieldErrors.city);
    assert.ok(fieldErrors.state);
    assert.ok(fieldErrors.address);
    assert.equal(store.gyms.length, gymCountBefore);
    assert.equal(store.saasSubscriptions.length, subCountBefore);

    // 3. Starter Monthly Trial creation: server ignores tampered client priceMinor (uses ₹799 = 79900) & creates zero invoice/payment
    const idemKey = `part2-idem-${Date.now()}`;
    const starterTrialRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Iron Peak Fitness',
        ownerName: 'Devika Sharma',
        ownerPhone: '9811002233',
        ownerEmail: 'devika@ironpeak.in',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        address: '100ft Road, Indiranagar',
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
        priceMinor: 100, // tampered client price — MUST be ignored!
        idempotencyKey: idemKey,
      },
    });
    assert.equal(starterTrialRes.status, 201, JSON.stringify(starterTrialRes.data));
    const gym1 = starterTrialRes.data.gym as {
      id: string;
      name: string;
      ownerUserId: string;
      status: string;
      settings: { city?: string; state?: string; country?: string; address: string };
    };
    const sub1 = starterTrialRes.data.subscription as {
      id: string;
      planId: string;
      billingInterval: string;
      priceMinor: number;
      status: string;
    };
    assert.equal(gym1.status, 'TRIAL');
    assert.equal(gym1.settings.city, 'Bengaluru');
    assert.equal(gym1.settings.state, 'Karnataka');
    assert.equal(gym1.settings.country, 'India');
    assert.equal(sub1.planId, 'plan-starter');
    assert.equal(sub1.billingInterval, 'MONTHLY');
    assert.equal(sub1.priceMinor, 79_900, 'Server must compute authoritative Starter Monthly price ₹799');
    assert.equal(sub1.status, 'TRIAL');
    assert.equal(store.saasInvoices.filter((i) => i.gymId === gym1.id).length, 0);
    assert.equal(store.saasPayments.filter((p) => p.gymId === gym1.id).length, 0);

    // 4. Duplicate submission with same idempotencyKey returns existing gym without duplicating records
    const replayRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Iron Peak Fitness',
        ownerName: 'Devika Sharma',
        ownerPhone: '9811002233',
        city: 'Bengaluru',
        state: 'Karnataka',
        address: '100ft Road, Indiranagar',
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
        idempotencyKey: idemKey,
      },
    });
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.data.idempotentReplay, true);
    assert.equal((replayRes.data.gym as { id: string }).id, gym1.id);

    // 5. Second gym with IDENTICAL NAME and SAME OWNER MOBILE on Growth Annual PAID mode:
    //    - Rejects PAID onboarding without verified payment (zero records created)
    //    - With verified payment: reuses single GYM_OWNER user (no duplicate owner account),
    //      gets a distinct globally unique gymId, uses authoritative Growth Annual price ₹14,990 (1,499,000 minor),
    //      activates gym + subscription, and creates PAID invoice + VERIFIED payment atomically.
    const userCountBeforeGym2 = store.users.length;
    const gymCountBeforeGym2 = store.gyms.length;
    const unverifiedPaidRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Iron Peak Fitness',
        ownerName: 'Devika Sharma',
        ownerPhone: '+91 98110 02233',
        ownerEmail: 'devika@ironpeak.in',
        city: 'Mumbai',
        state: 'Maharashtra',
        country: 'India',
        address: 'Linking Road, Bandra West',
        planId: 'plan-growth',
        billingInterval: 'YEARLY',
        subscriptionMode: 'PAID',
      },
    });
    assert.equal(unverifiedPaidRes.status, 400, 'PAID onboarding without verified payment must be rejected');
    assert.equal(store.gyms.length, gymCountBeforeGym2, 'Rejected PAID onboarding must create zero gyms');
    assert.equal(store.users.length, userCountBeforeGym2, 'Rejected PAID onboarding must create zero users');

    const paidGrowthRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Iron Peak Fitness', // identical gym name!
        ownerName: 'Devika Sharma',
        ownerPhone: '+91 98110 02233', // same owner mobile!
        ownerEmail: 'devika@ironpeak.in',
        city: 'Mumbai',
        state: 'Maharashtra',
        country: 'India',
        address: 'Linking Road, Bandra West',
        planId: 'plan-growth',
        billingInterval: 'YEARLY',
        subscriptionMode: 'PAID',
        priceMinor: 500, // tampered — MUST be ignored
        payment: {
          paymentMethod: 'UPI',
          transactionReference: 'UPI-PART2-GROWTH-ANNUAL-001',
          notes: 'Verified Growth Annual onboarding payment',
        },
      },
    });
    assert.equal(paidGrowthRes.status, 201, JSON.stringify(paidGrowthRes.data));
    assert.equal(paidGrowthRes.data.ownerReused, true);
    assert.equal(store.users.length, userCountBeforeGym2, 'Must NOT create duplicate owner account');

    const gym2 = paidGrowthRes.data.gym as { id: string; ownerUserId: string; status: string };
    const sub2 = paidGrowthRes.data.subscription as {
      planId: string;
      billingInterval: string;
      priceMinor: number;
      status: string;
    };
    const inv2 = paidGrowthRes.data.initialInvoice as {
      id: string;
      totalMinor: number;
      amountPaidMinor: number;
      status: string;
    };
    const pay2 = paidGrowthRes.data.initialPayment as {
      id: string;
      amountMinor: number;
      status: string;
      verificationStatus: string;
      transactionReference: string;
    };
    assert.notEqual(gym2.id, gym1.id, 'Same-name gyms must have distinct unique gymIds');
    assert.equal(gym2.ownerUserId, gym1.ownerUserId);
    assert.equal(gym2.status, 'ACTIVE', 'Verified PAID onboarding must activate the gym');
    assert.equal(sub2.status, 'ACTIVE');
    assert.equal(sub2.priceMinor, 1_499_000, 'Server must compute authoritative Growth Annual price ₹14,990');
    assert.ok(inv2);
    assert.equal(inv2.totalMinor, 1_499_000);
    assert.equal(inv2.amountPaidMinor, 1_499_000);
    assert.equal(inv2.status, 'PAID');
    assert.ok(pay2);
    assert.equal(pay2.amountMinor, 1_499_000);
    assert.equal(pay2.status, 'SUCCESS');
    assert.equal(pay2.verificationStatus, 'VERIFIED');
    assert.equal(pay2.transactionReference, 'UPI-PART2-GROWTH-ANNUAL-001');

    // 6. Assign Plan on gym2 updates plan to Pro Monthly (₹2,499) while gym1 remains untouched on Starter Trial
    const assignRes = await apiJson(`/api/platform/gyms/${gym2.id}/plan`, {
      method: 'PATCH',
      token: superAdminToken,
      body: {
        planId: 'plan-pro',
        billingInterval: 'MONTHLY',
      },
    });
    assert.equal(assignRes.status, 200, JSON.stringify(assignRes.data));
    const updatedSub2 = assignRes.data.subscription as {
      planId: string;
      billingInterval: string;
      priceMinor: number;
      status: string;
    };
    assert.equal(updatedSub2.planId, 'plan-pro');
    assert.equal(updatedSub2.billingInterval, 'MONTHLY');
    assert.equal(updatedSub2.priceMinor, 249_900);
    assert.equal(updatedSub2.status, 'ACTIVE');
    assert.equal(store.gyms.find((g) => g.id === gym2.id)?.status, 'ACTIVE');
    // Gym 1 remains completely untouched on Starter Monthly Trial
    assert.equal(store.saasSubscriptions.find((s) => s.gymId === gym1.id)?.planId, 'plan-starter');
    assert.equal(store.gyms.find((g) => g.id === gym1.id)?.status, 'TRIAL');

    // 7. Dashboard exposes city/state/country, authoritative saasPlans, null lastPaymentDateIso on active trial, and verified payment date on paid gym
    const dashRes = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    assert.equal(dashRes.status, 200);
    const dashPlans = dashRes.data.saasPlans as Array<{ code: string }>;
    assert.ok(dashPlans.some((p) => p.code === 'STARTER'));
    assert.ok(dashPlans.some((p) => p.code === 'GROWTH'));
    assert.ok(dashPlans.some((p) => p.code === 'PRO'));
    assert.ok(dashPlans.some((p) => p.code === 'ENTERPRISE'));

    const dashGyms = dashRes.data.gyms as Array<{
      id: string;
      city: string;
      state: string;
      lastPaymentDateIso: string | null;
      trialEndDateIso: string | null;
    }>;
    const row1 = dashGyms.find((g) => g.id === gym1.id)!;
    const row2 = dashGyms.find((g) => g.id === gym2.id)!;
    assert.equal(row1.city, 'Bengaluru');
    assert.equal(row1.state, 'Karnataka');
    assert.equal(row1.lastPaymentDateIso, null);
    assert.ok(row1.trialEndDateIso);
    assert.equal(row2.city, 'Mumbai');
    assert.equal(row2.state, 'Maharashtra');
    assert.equal(row2.lastPaymentDateIso, String(dashRes.data.platformTodayIso));

    // 8. Premature renewal on active gym2 is guarded by the 7-day renewal window,
    //    while verified payment on trial gym1 activates gym1 cleanly without altering gym2
    const earlyRenewalGym2 = await apiJson(`/api/platform/gyms/${gym2.id}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 249_900,
        paymentMethod: 'UPI',
        transactionReference: 'UPI-PART2-EARLY-RENEWAL-001',
        paymentDateIso: String(dashRes.data.platformTodayIso),
        notes: 'Premature renewal attempt on freshly activated annual gym',
      },
    });
    assert.equal(earlyRenewalGym2.status, 400);
    assert.equal(store.gyms.find((g) => g.id === gym2.id)?.status, 'ACTIVE');
    assert.equal(store.saasSubscriptions.find((s) => s.gymId === gym2.id)?.status, 'ACTIVE');

    const payGym1 = await apiJson(`/api/platform/gyms/${gym1.id}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 99_900,
        paymentMethod: 'UPI',
        transactionReference: 'UPI-PART2-STARTER-001',
        paymentDateIso: String(dashRes.data.platformTodayIso),
        notes: 'Verified Starter Monthly activation for trial gym1',
      },
    });
    assert.equal(payGym1.status, 201, JSON.stringify(payGym1.data));
    assert.equal(store.gyms.find((g) => g.id === gym1.id)?.status, 'ACTIVE');
    assert.equal(store.saasSubscriptions.find((s) => s.gymId === gym1.id)?.status, 'ACTIVE');
    assert.equal(store.saasSubscriptions.find((s) => s.gymId === gym2.id)?.planId, 'plan-pro');
  });

  it('Part 3: enforces idempotent invoice snapshots, plan-price mutation immunity, pending UPI verification, duplicate reference blocking, cancelled-tenant safety, and strict tenant invoice isolation', async () => {
    const superAdminToken = await loginDemo('super-admin');
    const meridianOwnerToken = await loginDemo('owner-meridian');

    // 1. Create a Trial tenant (Growth Monthly = ₹1,499) and test pending UPI invoice snapshot + verification workflow
    const dashBefore = await apiJson('/api/platform/dashboard', {
      token: superAdminToken,
    });
    assert.equal(dashBefore.status, 200);
    const todayIso = String(dashBefore.data.platformTodayIso);

    const createRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Part3 Billing Studio',
        ownerName: 'Karan Mehta',
        ownerPhone: '9822334455',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        address: 'Baner High Street',
        planId: 'plan-growth',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
        idempotencyKey: `part3-gym-${Date.now()}`,
      },
    });
    assert.equal(createRes.status, 201, JSON.stringify(createRes.data));
    const gymId = (createRes.data.gym as { id: string }).id;
    assert.equal(createRes.data.initialInvoice, null);

    // 2. Unverified UPI payment creates an unpaid invoice snapshot, stays PENDING_VERIFICATION, does NOT credit invoice, does NOT activate gym, and does NOT inflate collected revenue
    const grossBeforePending = (
      (await apiJson('/api/platform/dashboard', { token: superAdminToken })).data
        .metrics as { cashCollectedMinor: number }
    ).cashCollectedMinor;

    const pendingPayRes = await apiJson(`/api/platform/gyms/${gymId}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 149_900,
        paymentMethod: 'UPI',
        paymentDateIso: todayIso,
        transactionReference: 'UPI-UNVERIFIED-9001',
        verificationStatus: 'PENDING_VERIFICATION',
        idempotencyKey: `part3-pend-${Date.now()}`,
      },
    });
    assert.equal(pendingPayRes.status, 201, JSON.stringify(pendingPayRes.data));
    const initialInvoice = pendingPayRes.data.invoice as {
      id: string;
      invoiceNumber: string;
      totalMinor: number;
      planName: string;
      billingInterval: string;
      status: string;
    };
    assert.ok(initialInvoice.invoiceNumber.startsWith('GF-INV-'));
    assert.equal(initialInvoice.totalMinor, 149_900);
    assert.equal(initialInvoice.planName, 'Growth (Monthly)');
    assert.equal(initialInvoice.billingInterval, 'MONTHLY');

    // 3. Historical invoice snapshot remains immutable after plan price change
    const growthPlan = store.saasPlans.find((p) => p.id === 'plan-growth')!;
    const prevMonthlyPrice = growthPlan.monthlyPriceMinor;
    growthPlan.monthlyPriceMinor = 199_900; // Change from ₹1,499 to ₹1,999
    try {
      const detailAfterPriceChange = await apiJson(
        `/api/platform/invoices/${initialInvoice.id}`,
        { token: superAdminToken }
      );
      assert.equal(detailAfterPriceChange.status, 200);
      const snapInv = detailAfterPriceChange.data.invoice as {
        totalMinor: number;
        planName: string;
        invoiceNumber: string;
      };
      assert.equal(snapInv.totalMinor, 149_900);
      assert.equal(snapInv.planName, 'Growth (Monthly)');
      assert.equal(snapInv.invoiceNumber, initialInvoice.invoiceNumber);
    } finally {
      growthPlan.monthlyPriceMinor = prevMonthlyPrice;
    }

    const pendingPayment = pendingPayRes.data.payment as {
      id: string;
      status: string;
      verificationStatus: string;
    };
    assert.equal(pendingPayment.status, 'PENDING');
    assert.equal(pendingPayment.verificationStatus, 'PENDING_VERIFICATION');
    assert.equal(
      store.saasInvoices.find((i) => i.id === initialInvoice.id)?.amountPaidMinor,
      0,
      'Unverified UPI reference must not mark invoice paid'
    );
    assert.notEqual(
      store.gyms.find((g) => g.id === gymId)?.status,
      'ACTIVE',
      'Unverified UPI reference must not activate tenant'
    );

    const grossAfterPending = (
      (await apiJson('/api/platform/dashboard', { token: superAdminToken })).data
        .metrics as { cashCollectedMinor: number }
    ).cashCollectedMinor;
    assert.equal(
      grossAfterPending,
      grossBeforePending,
      'Pending/unverified payment must not count as collected revenue'
    );

    // 4. Duplicate transactionReference is blocked with 409 even with a new idempotencyKey
    const dupRefRes = await apiJson(`/api/platform/gyms/${gymId}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 149_900,
        paymentMethod: 'UPI',
        paymentDateIso: todayIso,
        transactionReference: 'UPI-UNVERIFIED-9001',
        verificationStatus: 'VERIFIED',
        idempotencyKey: `part3-dup-ref-${Date.now()}`,
      },
    });
    assert.equal(dupRefRes.status, 409);

    // 5. Gym Owner cannot access Super Admin verify endpoint or Super Admin invoice endpoint (403)
    const ownerVerifyBlocked = await apiJson(
      `/api/platform/payments/${pendingPayment.id}/verify`,
      { method: 'POST', token: meridianOwnerToken, body: {} }
    );
    assert.equal(ownerVerifyBlocked.status, 403);

    const ownerPlatformInvBlocked = await apiJson(
      `/api/platform/invoices/${initialInvoice.id}`,
      { token: meridianOwnerToken }
    );
    assert.equal(ownerPlatformInvBlocked.status, 403);

    // 6. Strict tenant isolation: Meridian owner CANNOT fetch Part3 gym's invoice via tenant route (404 / 403)
    const crossTenantFetch = await apiJson(
      `/api/gym/gym-meridian/saas-invoices/${initialInvoice.id}`,
      { token: meridianOwnerToken }
    );
    assert.equal(crossTenantFetch.status, 404);

    // Meridian owner CAN fetch their own sinv-1 invoice
    const ownTenantFetch = await apiJson(
      '/api/gym/gym-meridian/saas-invoices/sinv-1',
      { token: meridianOwnerToken }
    );
    assert.equal(ownTenantFetch.status, 200);
    assert.equal(
      (ownTenantFetch.data.invoice as { id: string }).id,
      'sinv-1'
    );

    // 7. Super Admin verifies the pending UPI payment -> invoice becomes PAID & gym becomes ACTIVE
    const verifyRes = await apiJson(
      `/api/platform/payments/${pendingPayment.id}/verify`,
      { method: 'POST', token: superAdminToken, body: {} }
    );
    assert.equal(verifyRes.status, 200, JSON.stringify(verifyRes.data));
    assert.equal(
      (verifyRes.data.payment as { status: string; verificationStatus: string })
        .status,
      'SUCCESS'
    );
    assert.equal(
      (verifyRes.data.payment as { verificationStatus: string })
        .verificationStatus,
      'VERIFIED'
    );
    assert.equal(store.gyms.find((g) => g.id === gymId)?.status, 'ACTIVE');
    assert.equal(
      store.saasInvoices.find((i) => i.id === initialInvoice.id)?.status,
      'PAID'
    );

    // 8. Idempotent Monthly/Annual invoice generation: duplicate idempotencyKey returns existing invoice without creating duplicate
    const genKey = `part3-inv-gen-${Date.now()}`;
    const gen1 = await apiJson(`/api/platform/gyms/${gymId}/invoices`, {
      method: 'POST',
      token: superAdminToken,
      body: { billingInterval: 'YEARLY', idempotencyKey: genKey },
    });
    assert.equal(gen1.status, 201, JSON.stringify(gen1.data));
    const annualInv1 = gen1.data.invoice as {
      id: string;
      invoiceNumber: string;
      totalMinor: number;
      billingInterval: string;
    };
    assert.equal(annualInv1.billingInterval, 'YEARLY');
    assert.equal(annualInv1.totalMinor, 1_499_000);
    assert.ok(annualInv1.invoiceNumber.startsWith('GF-INV-'));
    assert.notEqual(annualInv1.invoiceNumber, initialInvoice.invoiceNumber);

    const invoiceCountAfterGen1 = store.saasInvoices.filter(
      (i) => i.gymId === gymId
    ).length;

    const gen2 = await apiJson(`/api/platform/gyms/${gymId}/invoices`, {
      method: 'POST',
      token: superAdminToken,
      body: { billingInterval: 'YEARLY', idempotencyKey: genKey },
    });
    assert.equal(gen2.status, 200);
    assert.equal(gen2.data.idempotentReplay, true);
    assert.equal((gen2.data.invoice as { id: string }).id, annualInv1.id);
    assert.equal(
      store.saasInvoices.filter((i) => i.gymId === gymId).length,
      invoiceCountAfterGen1,
      'Retry with same idempotencyKey must NEVER create a duplicate invoice'
    );

    // 9. Cancelled subscription protection: cancelling a gym blocks any further payment or verification reactivation
    const cancelRes = await apiJson(`/api/platform/gyms/${gymId}/status`, {
      method: 'PATCH',
      token: superAdminToken,
      body: { status: 'CANCELLED', reason: 'Part 3 cancellation test' },
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(store.gyms.find((g) => g.id === gymId)?.status, 'CANCELLED');

    const payCancelledRes = await apiJson(
      `/api/platform/gyms/${gymId}/payments`,
      {
        method: 'POST',
        token: superAdminToken,
        body: {
          amountMinor: 149_900,
          paymentMethod: 'UPI',
          paymentDateIso: todayIso,
          transactionReference: 'UPI-CANCELLED-BLOCK',
          idempotencyKey: `part3-cancel-${Date.now()}`,
        },
      }
    );
    assert.equal(payCancelledRes.status, 400);
    assert.equal(store.gyms.find((g) => g.id === gymId)?.status, 'CANCELLED');
  });

  it('enforces Part 4 Gym Owner header context, Settings Add Gym without auto-switch, renewal eligibility window, UPI pending verification, and per-gym subscription isolation', async () => {
    const superAdmin = await loginDemo('super-admin');
    const ownerMeridian = await loginDemo('owner-meridian');
    const ownerFoundry = await loginDemo('owner-foundry');

    // Ensure ownerMeridian starts on gym-meridian
    await apiJson('/api/owner/active-gym', {
      method: 'POST',
      token: ownerMeridian,
      body: { gymId: 'gym-meridian' },
    });

    // 1. Add Gym from Settings (same name allowed, city/state persisted, MUST NOT auto-switch active gym by default)
    const addGymA = await apiJson('/api/owner/gyms', {
      method: 'POST',
      token: ownerMeridian,
      body: {
        name: 'Summit Strength Club',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        address: '12th Main Indiranagar',
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
      },
    });
    assert.equal(addGymA.status, 201);
    const gymAId = (addGymA.data.gym as { id: string }).id;
    // Active gym must stay gym-meridian (no surprise switch!)
    assert.equal((addGymA.data.user as { gymId: string }).gymId, 'gym-meridian');

    const addGymB = await apiJson('/api/owner/gyms', {
      method: 'POST',
      token: ownerMeridian,
      body: {
        name: 'Summit Strength Club',
        city: 'Mumbai',
        state: 'Maharashtra',
        country: 'India',
        address: '',
        planId: 'plan-growth',
        billingInterval: 'MONTHLY',
      },
    });
    assert.equal(addGymB.status, 201);
    const gymBId = (addGymB.data.gym as { id: string }).id;
    assert.notEqual(gymAId, gymBId);
    assert.equal((addGymB.data.user as { gymId: string }).gymId, 'gym-meridian');

    // Enterprise plan blocked for owner self-serve creation
    const enterpriseBlocked = await apiJson('/api/owner/gyms', {
      method: 'POST',
      token: ownerMeridian,
      body: {
        name: 'Unauthorized Enterprise Gym',
        city: 'Delhi',
        state: 'Delhi',
        address: 'CP Block A',
        planId: 'plan-enterprise',
      },
    });
    assert.equal(enterpriseBlocked.status, 403);

    // 2. Workspace context exposes actual gymName, gymAddress, gymCity, gymState for header display
    const ctxB = await apiJson(`/api/gym/${gymBId}/workspace-context`, {
      token: ownerMeridian,
    });
    assert.equal(ctxB.status, 200);
    assert.equal(ctxB.data.gymName, 'Summit Strength Club');
    assert.equal(ctxB.data.gymCity, 'Mumbai');
    assert.equal(ctxB.data.gymState, 'Maharashtra');

    // 3. Cross-owner gym switching is strictly blocked (403)
    const crossSwitch = await apiJson('/api/owner/active-gym', {
      method: 'POST',
      token: ownerFoundry,
      body: { gymId: gymAId },
    });
    assert.equal(crossSwitch.status, 403);

    // 4. Renewal eligibility window: ACTIVE gym with > 7 days remaining cannot renew early
    const subA = store.saasSubscriptions.find((s) => s.gymId === gymAId)!;
    const gymAObj = store.gyms.find((g) => g.id === gymAId)!;
    gymAObj.status = 'ACTIVE';
    subA.status = 'ACTIVE';
    subA.endDateIso = '2099-12-31';

    const earlyOverview = await apiJson(`/api/gym/${gymAId}/subscription`, {
      token: ownerMeridian,
    });
    assert.equal(earlyOverview.status, 200);
    assert.equal(
      (earlyOverview.data.renewalEligibility as { eligible: boolean }).eligible,
      false
    );

    const earlyRenew = await apiJson(`/api/gym/${gymAId}/subscription/renew`, {
      method: 'POST',
      token: ownerMeridian,
      body: {
        targetPlanId: 'plan-pro',
        billingInterval: 'YEARLY',
        paymentMethod: 'UPI',
        transactionReference: 'UPI-EARLY-BLOCK-999',
        confirmExplicit: true,
      },
    });
    assert.equal(earlyRenew.status, 400);

    // 5. Move expiry within 7-day renewal window -> owner must provide valid UPI reference
    const todayIso = new Date().toISOString().slice(0, 10);
    subA.endDateIso = todayIso;

    const missingRef = await apiJson(`/api/gym/${gymAId}/subscription/renew`, {
      method: 'POST',
      token: ownerMeridian,
      body: {
        targetPlanId: 'plan-pro',
        billingInterval: 'YEARLY',
        paymentMethod: 'UPI',
        transactionReference: '',
        confirmExplicit: true,
      },
    });
    assert.equal(missingRef.status, 400);

    const enterpriseRenew = await apiJson(`/api/gym/${gymAId}/subscription/renew`, {
      method: 'POST',
      token: ownerMeridian,
      body: {
        targetPlanId: 'plan-enterprise',
        billingInterval: 'YEARLY',
        paymentMethod: 'UPI',
        transactionReference: 'UPI-ENT-BLOCK-001',
        confirmExplicit: true,
      },
    });
    assert.equal(enterpriseRenew.status, 403);

    // Valid UPI renewal submission -> creates PENDING_VERIFICATION without changing active plan or expiry yet!
    const uniqueUpiRef = `UPI-PART4-${Date.now()}`;
    const submitRenew = await apiJson(`/api/gym/${gymAId}/subscription/renew`, {
      method: 'POST',
      token: ownerMeridian,
      body: {
        targetPlanId: 'plan-pro',
        billingInterval: 'YEARLY',
        paymentMethod: 'UPI',
        transactionReference: uniqueUpiRef,
        confirmExplicit: true,
      },
    });
    assert.equal(submitRenew.status, 200);
    assert.equal(submitRenew.data.pendingVerification, true);
    const pendingPayment = submitRenew.data.payment as {
      id: string;
      status: string;
      verificationStatus: string;
      requestedPlanId: string;
      requestedBillingInterval: string;
    };
    assert.equal(pendingPayment.status, 'PENDING');
    assert.equal(pendingPayment.verificationStatus, 'PENDING_VERIFICATION');
    assert.equal(pendingPayment.requestedPlanId, 'plan-pro');
    assert.equal(pendingPayment.requestedBillingInterval, 'YEARLY');
    // Subscription plan & expiry MUST NOT have changed yet!
    assert.equal(subA.planId, 'plan-starter');
    assert.equal(subA.endDateIso, todayIso);

    // 6. Duplicate pending renewal on same gym blocked (409)
    const dupPending = await apiJson(`/api/gym/${gymAId}/subscription/renew`, {
      method: 'POST',
      token: ownerMeridian,
      body: {
        targetPlanId: 'plan-pro',
        billingInterval: 'YEARLY',
        paymentMethod: 'UPI',
        transactionReference: `${uniqueUpiRef}-SECOND`,
        confirmExplicit: true,
      },
    });
    assert.equal(dupPending.status, 409);

    // Duplicate UPI reference on Gym B blocked (409)
    const dupRefOtherGym = await apiJson(`/api/gym/${gymBId}/subscription/renew`, {
      method: 'POST',
      token: ownerMeridian,
      body: {
        targetPlanId: 'plan-growth',
        billingInterval: 'MONTHLY',
        paymentMethod: 'UPI',
        transactionReference: uniqueUpiRef,
        confirmExplicit: true,
      },
    });
    assert.equal(dupRefOtherGym.status, 409);

    // 7. Super Admin verifies Gym A's pending payment -> ONLY Gym A upgrades to Pro (Annual); Gym B stays untouched on Growth TRIAL!
    const gymBSubBefore = { ...store.saasSubscriptions.find((s) => s.gymId === gymBId)! };
    const verifyA = await apiJson(
      `/api/platform/payments/${pendingPayment.id}/verify`,
      {
        method: 'POST',
        token: superAdmin,
      }
    );
    assert.equal(verifyA.status, 200);

    const updatedSubA = store.saasSubscriptions.find((s) => s.gymId === gymAId)!;
    const updatedSubB = store.saasSubscriptions.find((s) => s.gymId === gymBId)!;
    assert.equal(updatedSubA.planId, 'plan-pro');
    assert.equal(updatedSubA.billingInterval, 'YEARLY');
    assert.equal(updatedSubA.status, 'ACTIVE');
    assert.ok(updatedSubA.endDateIso > todayIso, 'Verified annual renewal must extend expiry date');
    assert.equal(updatedSubB.planId, gymBSubBefore.planId);
    assert.equal(updatedSubB.status, gymBSubBefore.status);
    assert.equal(updatedSubB.endDateIso, gymBSubBefore.endDateIso);

    // 8. Cancelled gym subscription CANNOT be renewed
    const cancelGymB = await apiJson(`/api/platform/gyms/${gymBId}/status`, {
      method: 'PATCH',
      token: superAdmin,
      body: { status: 'CANCELLED', reason: 'Part 4 cancelled renewal guard' },
    });
    assert.equal(cancelGymB.status, 200);

    const renewCancelledOwner = await apiJson(
      `/api/gym/${gymBId}/subscription/renew`,
      {
        method: 'POST',
        token: ownerMeridian,
        body: {
          targetPlanId: 'plan-growth',
          billingInterval: 'MONTHLY',
          paymentMethod: 'UPI',
          transactionReference: `UPI-CANCELLED-OWN-${Date.now()}`,
          confirmExplicit: true,
        },
      }
    );
    assert.equal(renewCancelledOwner.status, 403);

    const renewCancelledAdmin = await apiJson(
      `/api/gym/${gymBId}/subscription/renew`,
      {
        method: 'POST',
        token: superAdmin,
        body: {
          targetPlanId: 'plan-growth',
          billingInterval: 'MONTHLY',
          paymentMethod: 'UPI',
          transactionReference: `UPI-CANCELLED-ADM-${Date.now()}`,
          confirmExplicit: true,
        },
      }
    );
    assert.equal(renewCancelledAdmin.status, 400);
    assert.equal(store.gyms.find((g) => g.id === gymBId)?.status, 'CANCELLED');
  });

  it('Part 4 UI Corrections: supports plan & billing tenure selection inside Record Payment without pre-verification activation, duplicate invoices, or mid-partial-invoice plan switches', async () => {
    const superAdmin = await loginDemo('super-admin');
    const todayIso = new Date().toISOString().slice(0, 10);

    // 1. Create a trial tenant starting on Starter Monthly
    const createRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdmin,
      body: {
        name: 'Iron Forge PlanPay Test',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        address: 'Baner Road, Pune',
        phone: '+91 20 5555 2200',
        ownerName: 'Devika PlanPay',
        ownerPhone: '+919820112233',
        ownerEmail: 'devika.planpay@gymflow.io',
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
        startTrial: true,
      },
    });
    assert.equal(createRes.status, 201);
    const gymId = (createRes.data.gym as { id: string }).id;
    const starterPlan = store.saasPlans.find((p) => p.id === 'plan-starter')!;
    const proPlan = store.saasPlans.find((p) => p.id === 'plan-pro')!;
    const growthPlan = store.saasPlans.find((p) => p.id === 'plan-growth')!;

    // 2. Invalid planId rejected with 400
    const badPlanRes = await apiJson(`/api/platform/gyms/${gymId}/payments`, {
      method: 'POST',
      token: superAdmin,
      body: {
        amountMinor: proPlan.annualPriceMinor,
        paymentMethod: 'UPI',
        paymentDateIso: todayIso,
        verificationStatus: 'VERIFIED',
        planId: 'plan-nonexistent',
        billingInterval: 'YEARLY',
        transactionReference: `UTR-BADPLAN-${Date.now()}`,
        idempotencyKey: `idem-badplan-${Date.now()}`,
      },
    });
    assert.equal(badPlanRes.status, 400);

    // 3. Record Payment as PENDING_VERIFICATION with Pro Annual -> must NOT activate or switch plan yet
    const invoicesBeforePending = store.saasInvoices.filter(
      (i) => i.gymId === gymId
    ).length;
    const pendingPayRes = await apiJson(`/api/platform/gyms/${gymId}/payments`, {
      method: 'POST',
      token: superAdmin,
      body: {
        amountMinor: proPlan.annualPriceMinor,
        paymentMethod: 'UPI',
        paymentDateIso: todayIso,
        verificationStatus: 'PENDING_VERIFICATION',
        planId: 'plan-pro',
        billingInterval: 'YEARLY',
        transactionReference: `UTR-PEND-PRO-${Date.now()}`,
        idempotencyKey: `idem-pend-pro-${Date.now()}`,
      },
    });
    assert.equal(pendingPayRes.status, 201);
    const pendingPayment = pendingPayRes.data.payment as {
      id: string;
      status: string;
      requestedPlanId?: string | null;
      requestedBillingInterval?: string | null;
    };
    assert.equal(pendingPayment.status, 'PENDING');
    assert.equal(pendingPayment.requestedPlanId, 'plan-pro');
    assert.equal(pendingPayment.requestedBillingInterval, 'YEARLY');

    // Subscription MUST remain Starter Monthly TRIAL until verified
    const subBeforeVerify = store.saasSubscriptions.find(
      (s) => s.gymId === gymId
    )!;
    assert.equal(subBeforeVerify.planId, 'plan-starter');
    assert.equal(subBeforeVerify.billingInterval, 'MONTHLY');
    assert.equal(subBeforeVerify.status, 'TRIAL');
    assert.equal(store.gyms.find((g) => g.id === gymId)?.status, 'TRIAL');

    // 4. Verify the pending payment -> activates Pro Annual cleanly with no duplicate invoice
    const verifyRes = await apiJson(
      `/api/platform/payments/${pendingPayment.id}/verify`,
      {
        method: 'POST',
        token: superAdmin,
      }
    );
    assert.equal(verifyRes.status, 200);

    const subAfterVerify = store.saasSubscriptions.find(
      (s) => s.gymId === gymId
    )!;
    assert.equal(subAfterVerify.planId, 'plan-pro');
    assert.equal(subAfterVerify.billingInterval, 'YEARLY');
    assert.equal(subAfterVerify.priceMinor, proPlan.annualPriceMinor);
    assert.equal(subAfterVerify.status, 'ACTIVE');
    assert.equal(store.gyms.find((g) => g.id === gymId)?.status, 'ACTIVE');
    const invoicesAfterVerify = store.saasInvoices.filter(
      (i) => i.gymId === gymId
    );
    assert.equal(
      invoicesAfterVerify.length,
      Math.max(1, invoicesBeforePending),
      'Verifying plan payment should settle without creating duplicate invoices'
    );

    // 5. Partial-payment mid-invoice plan switch guard + direct VERIFIED switch on suspended tenant
    const createRes2 = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdmin,
      body: {
        name: 'Iron Forge Suspended Switch',
        city: 'Jaipur',
        state: 'Rajasthan',
        country: 'India',
        address: 'C-Scheme, Jaipur',
        phone: '+91 141 440 2200',
        ownerName: 'Rohan Switch',
        ownerPhone: '+919820112244',
        ownerEmail: 'rohan.switch@gymflow.io',
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
        startTrial: false,
      },
    });
    assert.equal(createRes2.status, 201);
    const gym2Id = (createRes2.data.gym as { id: string }).id;

    // Suspend gym2 (simulating suspended overdue tenant with open unpaid invoice)
    const suspendRes = await apiJson(`/api/platform/gyms/${gym2Id}/status`, {
      method: 'PATCH',
      token: superAdmin,
      body: { status: 'SUSPENDED', reason: 'Overdue invoice test' },
    });
    assert.equal(suspendRes.status, 200);

    // Direct VERIFIED payment switches suspended tenant to Growth Monthly and reactivates
    const directSwitchRes = await apiJson(
      `/api/platform/gyms/${gym2Id}/payments`,
      {
        method: 'POST',
        token: superAdmin,
        body: {
          amountMinor: growthPlan.monthlyPriceMinor,
          paymentMethod: 'BANK_TRANSFER',
          paymentDateIso: todayIso,
          verificationStatus: 'VERIFIED',
          planId: 'plan-growth',
          billingInterval: 'MONTHLY',
          transactionReference: `NEFT-GROWTH-${Date.now()}`,
          idempotencyKey: `idem-growth-${Date.now()}`,
        },
      }
    );
    assert.equal(directSwitchRes.status, 201);
    const sub2After = store.saasSubscriptions.find((s) => s.gymId === gym2Id)!;
    assert.equal(sub2After.planId, 'plan-growth');
    assert.equal(sub2After.billingInterval, 'MONTHLY');
    assert.equal(sub2After.priceMinor, growthPlan.monthlyPriceMinor);
    assert.equal(store.gyms.find((g) => g.id === gym2Id)?.status, 'ACTIVE');

    // Create a third tenant with a partial payment on open invoice -> plan switch blocked (400)
    const createRes3 = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdmin,
      body: {
        name: 'Iron Forge Partial Guard',
        city: 'Surat',
        state: 'Gujarat',
        country: 'India',
        address: 'Vesu, Surat',
        phone: '+91 261 440 2200',
        ownerName: 'Kiran Partial',
        ownerPhone: '+919820112255',
        ownerEmail: 'kiran.partial@gymflow.io',
        planId: 'plan-growth',
        billingInterval: 'MONTHLY',
        startTrial: false,
      },
    });
    assert.equal(createRes3.status, 201);
    const gym3Id = (createRes3.data.gym as { id: string }).id;

    // Make a partial payment first (half of growth monthly price)
    const partialRes = await apiJson(`/api/platform/gyms/${gym3Id}/payments`, {
      method: 'POST',
      token: superAdmin,
      body: {
        amountMinor: Math.floor(growthPlan.monthlyPriceMinor / 2),
        paymentMethod: 'CASH',
        paymentDateIso: todayIso,
        verificationStatus: 'VERIFIED',
        idempotencyKey: `idem-partial-1-${Date.now()}`,
      },
    });
    assert.equal(partialRes.status, 201);

    // Attempting to switch plan while open invoice is partially paid must return 400
    const blockedSwitchRes = await apiJson(
      `/api/platform/gyms/${gym3Id}/payments`,
      {
        method: 'POST',
        token: superAdmin,
        body: {
          amountMinor: starterPlan.monthlyPriceMinor,
          paymentMethod: 'CASH',
          paymentDateIso: todayIso,
          verificationStatus: 'VERIFIED',
          planId: 'plan-starter',
          billingInterval: 'MONTHLY',
          idempotencyKey: `idem-partial-switch-${Date.now()}`,
        },
      }
    );
    assert.equal(blockedSwitchRes.status, 400);
  });

  it('Part 5: serves accurate Super Admin platform analytics with strict RBAC and zero owner PII', async () => {
    const superAdmin = await loginDemo('super-admin');
    const owner = await loginDemo('owner-meridian');
    const staff = await loginDemo('staff-meridian');

    // Non-Super-Admin blocked
    const ownerBlocked = await apiJson('/api/platform/analytics', { token: owner });
    assert.equal(ownerBlocked.status, 403);
    const staffBlocked = await apiJson('/api/platform/analytics', { token: staff });
    assert.equal(staffBlocked.status, 403);

    // Super Admin receives real platform charts across all 5 modules
    const res = await apiJson(
      '/api/platform/analytics?range=6m&tenantGranularity=monthly&revenueGranularity=monthly',
      { token: superAdmin }
    );
    assert.equal(res.status, 200);
    assert.equal(res.data.timezone, 'Asia/Kolkata');
    const tg = res.data.tenantGrowth as { totalRegisteredGyms: number; points: unknown[] };
    assert.ok(tg.totalRegisteredGyms >= 1);
    assert.ok(Array.isArray(tg.points) && tg.points.length > 0);
    const dist = res.data.subscriptionDistribution as {
      totalGyms: number;
      byPlan: Array<{ key: string }>;
      byStatus: Array<{ key: string }>;
    };
    assert.equal(dist.totalGyms, tg.totalRegisteredGyms);
    assert.ok(dist.byPlan.some((s) => s.key === 'STARTER'));
    assert.ok(dist.byPlan.some((s) => s.key === 'PRO'));
    assert.ok(dist.byStatus.some((s) => s.key === 'ACTIVE'));

    // Ensure no private owner phone or email PII leaks in platform analytics response
    const serialized = JSON.stringify(res.data);
    assert.equal(serialized.includes('ownerPhone'), false);
    assert.equal(serialized.includes('ownerEmail'), false);
    assert.equal(serialized.includes('+9198'), false);
  });

  it('Part 5: enforces Reports Pack entitlement per gym on backend APIs, blocks owner/staff bypass, neutralizes CSV formulas, and preserves historical data on disable/re-enable', async () => {
    const superAdmin = await loginDemo('super-admin');
    const ownerMeridian = await loginDemo('owner-meridian');
    const staffMeridian = await loginDemo('staff-meridian');

    // 1. Disable Reports Pack for gym-meridian via Super Admin
    const disableRes = await apiJson('/api/platform/gyms/gym-meridian/reports-pack', {
      method: 'PATCH',
      token: superAdmin,
      body: { enabled: false },
    });
    assert.equal(disableRes.status, 200);
    assert.equal(disableRes.data.enabled, false);

    // 2. Owner and Staff are BOTH blocked (403) from /reports and /reports/export.csv
    const blockedReportsOwner = await apiJson('/api/gym/gym-meridian/reports', {
      token: ownerMeridian,
    });
    assert.equal(blockedReportsOwner.status, 403);
    assert.equal(blockedReportsOwner.data.code, 'FEATURE_NOT_ENTITLED');

    const blockedExportOwner = await apiJson(
      '/api/gym/gym-meridian/reports/export.csv?reportType=revenue',
      { token: ownerMeridian }
    );
    assert.equal(blockedExportOwner.status, 403);

    const blockedReportsStaff = await apiJson('/api/gym/gym-meridian/reports', {
      token: staffMeridian,
    });
    assert.equal(blockedReportsStaff.status, 403);

    // Dashboard omits analytics when Reports Pack is disabled (prevents bypass)
    const dashLocked = await apiJson('/api/gym/gym-meridian/dashboard', {
      token: ownerMeridian,
    });
    assert.equal(dashLocked.status, 200);
    assert.equal(dashLocked.data.analytics, null);
    assert.equal(dashLocked.data.reportsEntitled, false);

    // 3. Gym Owner CANNOT enable Reports Pack for their own gym
    const ownerSelfEnable = await apiJson('/api/platform/gyms/gym-meridian/reports-pack', {
      method: 'PATCH',
      token: ownerMeridian,
      body: { enabled: true },
    });
    assert.equal(ownerSelfEnable.status, 403);

    // 4. Super Admin Platform Analytics still works while gym Reports Pack is disabled
    const adminChartsStillOk = await apiJson('/api/platform/analytics', {
      token: superAdmin,
    });
    assert.equal(adminChartsStillOk.status, 200);

    // 5. Super Admin re-enables Reports Pack -> full historical data immediately restored
    const enableRes = await apiJson('/api/platform/gyms/gym-meridian/reports-pack', {
      method: 'PATCH',
      token: superAdmin,
      body: { enabled: true },
    });
    assert.equal(enableRes.status, 200);
    assert.equal(enableRes.data.enabled, true);

    const restoredReports = await apiJson('/api/gym/gym-meridian/reports?range=30d', {
      token: ownerMeridian,
    });
    assert.equal(restoredReports.status, 200);
    assert.ok(restoredReports.data.analytics, 'Expected analytics bundle in /reports');
    const summary = restoredReports.data.summary as { totalMembers: number };
    assert.ok(summary.totalMembers >= 1, 'Historical members preserved');

    // 6. Test CSV export formula-injection neutralization & gym isolation
    const memberWithFormula = store.members.find((m) => m.gymId === 'gym-meridian')!;
    const origName = memberWithFormula.name;
    memberWithFormula.name = '=HYPERLINK("http://evil.test","Click")';
    try {
      const csvRes = await fetch(
        `${baseUrl}/api/gym/gym-meridian/reports/export.csv?reportType=members`,
        {
          headers: { Authorization: `Bearer ${ownerMeridian}` },
        }
      );
      assert.equal(csvRes.status, 200);
      const csvText = await csvRes.text();
      assert.ok(
        csvText.includes(`"'=HYPERLINK`),
        'Expected formula injection neutralization in CSV export'
      );
      const otherGym = store.gyms.find((g) => g.id !== 'gym-meridian');
      if (otherGym) {
        const otherMember = store.members.find((m) => m.gymId === otherGym.id);
        if (otherMember) {
          assert.equal(csvText.includes(otherMember.memberCode), false);
        }
      }
    } finally {
      memberWithFormula.name = origName;
    }

    // 7. Gym Owner cannot access another gym's reports or CSV export
    const otherGymId = store.gyms.find((g) => g.id !== 'gym-meridian')?.id;
    if (otherGymId) {
      const crossGymReports = await apiJson(`/api/gym/${otherGymId}/reports`, {
        token: ownerMeridian,
      });
      assert.equal(crossGymReports.status, 403);
    }
  });

  it('Part 5: supports Gym Owner Help & Support tickets, duplicate prevention, strict cross-gym & Admin-status isolation, Super Admin replies/status/reopen, and preserves tickets on gym suspension/cancellation', async () => {
    const superAdmin = await loginDemo('super-admin');
    const ownerMeridian = await loginDemo('owner-meridian');
    const ownerFoundry = await loginDemo('owner-foundry');

    // 1. Gym Owner submits a ticket -> auto-populates gym & owner details
    const createKey = `sup-idem-${Date.now()}`;
    const createRes = await apiJson('/api/gym/gym-meridian/support/tickets', {
      method: 'POST',
      token: ownerMeridian,
      body: {
        category: 'BILLING_SUBSCRIPTION',
        subject: 'Question about annual invoice GST format',
        description: 'Can you confirm how GST appears on our annual subscription invoice?',
        idempotencyKey: createKey,
      },
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.data.duplicate, false);
    const ticket = createRes.data.ticket as {
      id: string;
      ticketNumber: string;
      gymId: string;
      gymName: string;
      ownerUserId: string;
      ownerName: string;
      status: string;
      messages: unknown[];
    };
    assert.ok(ticket.ticketNumber.startsWith('SUP-'));
    assert.equal(ticket.gymId, 'gym-meridian');
    assert.ok(ticket.gymName.length > 0);
    assert.ok(ticket.ownerUserId.length > 0);
    assert.ok(ticket.ownerName.length > 0);
    assert.equal(ticket.status, 'OPEN');

    // 2. Duplicate submission with same idempotency key does NOT create a second ticket
    const dupRes = await apiJson('/api/gym/gym-meridian/support/tickets', {
      method: 'POST',
      token: ownerMeridian,
      body: {
        category: 'BILLING_SUBSCRIPTION',
        subject: 'Question about annual invoice GST format',
        description: 'Can you confirm how GST appears on our annual subscription invoice?',
        idempotencyKey: createKey,
      },
    });
    assert.equal(dupRes.status, 200);
    assert.equal(dupRes.data.duplicate, true);
    assert.equal((dupRes.data.ticket as { id: string }).id, ticket.id);

    // 3. Another owner CANNOT access or reply to gym-meridian's ticket
    const crossRead1 = await apiJson(`/api/gym/gym-meridian/support/tickets/${ticket.id}`, {
      token: ownerFoundry,
    });
    assert.equal(crossRead1.status, 403);
    const crossRead2 = await apiJson(`/api/gym/gym-foundry/support/tickets/${ticket.id}`, {
      token: ownerFoundry,
    });
    assert.equal(crossRead2.status, 404);
    const crossReply = await apiJson(
      `/api/gym/gym-foundry/support/tickets/${ticket.id}/replies`,
      {
        method: 'POST',
        token: ownerFoundry,
        body: { body: 'Unauthorized reply attempt' },
      }
    );
    assert.equal(crossReply.status, 404);

    // 4. Gym Owner CANNOT change ticket status to Admin-only statuses
    const ownerStatusGymPath = await apiJson(
      `/api/gym/gym-meridian/support/tickets/${ticket.id}/status`,
      {
        method: 'PATCH',
        token: ownerMeridian,
        body: { status: 'RESOLVED' },
      }
    );
    assert.equal(ownerStatusGymPath.status, 403);

    const ownerStatusPlatformPath = await apiJson(
      `/api/platform/support/tickets/${ticket.id}/status`,
      {
        method: 'PATCH',
        token: ownerMeridian,
        body: { status: 'RESOLVED' },
      }
    );
    assert.equal(ownerStatusPlatformPath.status, 403);

    const ownerReplyWithStatus = await apiJson(
      `/api/gym/gym-meridian/support/tickets/${ticket.id}/replies`,
      {
        method: 'POST',
        token: ownerMeridian,
        body: { body: 'Trying to force status', nextStatus: 'RESOLVED' },
      }
    );
    assert.equal(ownerReplyWithStatus.status, 403);

    // 5. Super Admin views queue, filters, replies, updates status, marks Resolved, and reopens
    const queueRes = await apiJson(
      `/api/platform/support/tickets?status=OPEN&search=${encodeURIComponent(ticket.ticketNumber)}`,
      { token: superAdmin }
    );
    assert.equal(queueRes.status, 200);
    assert.equal((queueRes.data.tickets as unknown[]).length, 1);

    const adminReplyRes = await apiJson(
      `/api/platform/support/tickets/${ticket.id}/replies`,
      {
        method: 'POST',
        token: superAdmin,
        body: {
          body: 'We have verified your invoice format and updated the billing note.',
          nextStatus: 'WAITING_FOR_OWNER',
          idempotencyKey: `adm-reply-${Date.now()}`,
        },
      }
    );
    assert.equal(adminReplyRes.status, 201);
    const afterAdminReply = adminReplyRes.data.ticket as {
      status: string;
      messages: Array<{ body: string; senderRole: string }>;
    };
    assert.equal(afterAdminReply.status, 'WAITING_FOR_OWNER');
    assert.equal(afterAdminReply.messages.length, 2);

    // In-app notification recorded for the owner
    const ownerNotif = store.notifications.find(
      (n) => n.gymId === 'gym-meridian' && n.title.includes(ticket.ticketNumber)
    );
    assert.ok(ownerNotif, 'Expected in-app owner notification on Admin reply');

    // Owner replies back — full history preserved
    const ownerReplyRes = await apiJson(
      `/api/gym/gym-meridian/support/tickets/${ticket.id}/replies`,
      {
        method: 'POST',
        token: ownerMeridian,
        body: {
          body: 'Thank you, that confirms everything we needed.',
          idempotencyKey: `own-reply-${Date.now()}`,
        },
      }
    );
    assert.equal(ownerReplyRes.status, 201);
    assert.equal(
      (ownerReplyRes.data.ticket as { messages: unknown[] }).messages.length,
      3
    );

    // Super Admin resolves, then reopens ticket
    const resolveRes = await apiJson(
      `/api/platform/support/tickets/${ticket.id}/status`,
      {
        method: 'PATCH',
        token: superAdmin,
        body: { status: 'RESOLVED', assignedToName: 'Platform Support Lead' },
      }
    );
    assert.equal(resolveRes.status, 200);
    assert.equal((resolveRes.data.ticket as { status: string }).status, 'RESOLVED');

    const reopenRes = await apiJson(
      `/api/platform/support/tickets/${ticket.id}/status`,
      {
        method: 'PATCH',
        token: superAdmin,
        body: { status: 'OPEN', note: 'Owner asked a follow-up question' },
      }
    );
    assert.equal(reopenRes.status, 200);
    const reopened = reopenRes.data.ticket as {
      status: string;
      messages: unknown[];
      history: unknown[];
    };
    assert.equal(reopened.status, 'OPEN');
    assert.equal(reopened.messages.length, 3);
    assert.ok(reopened.history.length >= 4);

    // 6. Suspending or cancelling a gym preserves its support tickets for Admin audit
    const tempGymRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdmin,
      body: {
        name: 'Support Retention Gym',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        address: 'Baner, Pune',
        phone: '+91 20 4400 1122',
        ownerName: 'Rohan Retention',
        ownerPhone: '+919820776655',
        ownerEmail: 'rohan.retention@gymflow.io',
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
        startTrial: true,
      },
    });
    assert.equal(tempGymRes.status, 201);
    const tempGymId = (tempGymRes.data.gym as { id: string }).id;

    const tempTicketRes = await apiJson(`/api/gym/${tempGymId}/support/tickets`, {
      method: 'POST',
      token: superAdmin,
      body: {
        category: 'TECHNICAL_ISSUE',
        subject: 'Ticket before suspension and cancellation',
        description: 'Must survive tenant suspension and cancellation.',
      },
    });
    assert.equal(tempTicketRes.status, 201);
    const tempTicketId = (tempTicketRes.data.ticket as { id: string }).id;

    const suspRes = await apiJson(`/api/platform/gyms/${tempGymId}/status`, {
      method: 'PATCH',
      token: superAdmin,
      body: { status: 'SUSPENDED' },
    });
    assert.equal(suspRes.status, 200);
    const afterSuspTicket = await apiJson(`/api/platform/support/tickets/${tempTicketId}`, {
      token: superAdmin,
    });
    assert.equal(afterSuspTicket.status, 200);

    const cancelRes = await apiJson(`/api/platform/gyms/${tempGymId}/status`, {
      method: 'PATCH',
      token: superAdmin,
      body: { status: 'CANCELLED' },
    });
    assert.equal(cancelRes.status, 200);
    const afterCancelTicket = await apiJson(`/api/platform/support/tickets/${tempTicketId}`, {
      token: superAdmin,
    });
    assert.equal(afterCancelTicket.status, 200);
  });

  it('Part 6: persists per-user theme across logins & gym switch, isolates Club Profile/Kiosk/Announcements, enforces >₹199 verification & ₹199 cancelled resolution, manual send, and 4 automations', async () => {
    const superAdmin = await loginDemo('super-admin');
    const ownerToken = await loginDemo('owner-meridian');

    // 1. Per-user theme preference persists across logout/login and is unaffected by gym switching
    const invalidThemeRes = await apiJson('/api/auth/preferences', {
      method: 'PATCH',
      token: ownerToken,
      body: { themePreference: 'neon-pink' },
    });
    assert.equal(invalidThemeRes.status, 400);

    const saveThemeRes = await apiJson('/api/auth/preferences', {
      method: 'PATCH',
      token: ownerToken,
      body: { themePreference: 'light' },
    });
    assert.equal(saveThemeRes.status, 200);
    assert.equal(saveThemeRes.data.themePreference, 'light');

    // Create a second gym and switch active gym — theme preference MUST stay 'light'
    const gym2Res = await apiJson('/api/owner/gyms', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Part 6 Second Club',
        address: 'Indiranagar, Bengaluru',
        planId: 'plan-growth',
        switchToNew: true,
      },
    });
    assert.equal(gym2Res.status, 201);
    const gym2Id = (gym2Res.data.gym as { id: string }).id;
    const reloginToken = await loginDemo('owner-meridian');
    const meRes = await apiJson('/api/auth/me', { token: reloginToken });
    assert.equal(meRes.status, 200);
    assert.equal((meRes.data.user as { themePreference?: string }).themePreference, 'light');

    // Super Admin theme remains independent ('system' default)
    const adminMe = await apiJson('/api/auth/me', { token: superAdmin });
    assert.equal((adminMe.data.user as { themePreference?: string }).themePreference, 'system');

    // 2. Club Profile (city, state, country, email) + Kiosk + Announcements isolated per gym & ownership immutable
    const originalOwnerId = store.gyms.find((g) => g.id === gym2Id)!.ownerUserId;
    const patchProfile = await apiJson(`/api/gym/${gym2Id}/settings`, {
      method: 'PATCH',
      token: reloginToken,
      body: {
        gymName: 'Part 6 Updated Club',
        city: 'Mysuru',
        state: 'Karnataka',
        country: 'India',
        email: 'club@part6gym.in',
        qrMode: 'STATIC',
        allowMultipleCheckInsPerDay: true,
        ownerUserId: 'hacked-owner',
        id: 'hacked-id',
      },
    });
    assert.equal(patchProfile.status, 200);
    const updatedGym2 = store.gyms.find((g) => g.id === gym2Id)!;
    assert.equal(updatedGym2.settings.city, 'Mysuru');
    assert.equal(updatedGym2.settings.state, 'Karnataka');
    assert.equal(updatedGym2.settings.email, 'club@part6gym.in');
    assert.equal(updatedGym2.settings.qrMode, 'STATIC');
    assert.equal(updatedGym2.ownerUserId, originalOwnerId);
    assert.equal(updatedGym2.id, gym2Id);
    // Meridian gym must remain untouched
    assert.notEqual(
      store.gyms.find((g) => g.id === 'gym-meridian')!.settings.city,
      'Mysuru'
    );

    // 3. >₹199 pack (wa-pack-500 / ₹349): requires reference, rejects duplicates, pending doesn't add credits, Super Admin verifies idempotently
    const missingRefRes = await apiJson(`/api/gym/${gym2Id}/whatsapp/credits/purchase`, {
      method: 'POST',
      token: reloginToken,
      body: { packId: 'wa-pack-500' },
    });
    assert.equal(missingRefRes.status, 400);

    const submitRefRes = await apiJson(`/api/gym/${gym2Id}/whatsapp/credits/purchase`, {
      method: 'POST',
      token: reloginToken,
      body: { packId: 'wa-pack-500', paymentReference: 'UTR-PART6-99887766' },
    });
    assert.equal(submitRefRes.status, 201);
    const purchaseId = (submitRefRes.data.purchase as { id: string }).id;
    assert.equal((submitRefRes.data.purchase as { status: string }).status, 'PENDING_VERIFICATION');
    assert.equal((submitRefRes.data.wallet as { balanceCredits: number }).balanceCredits, 0);

    // Duplicate reference rejected (409)
    const dupRefRes = await apiJson(`/api/gym/${gym2Id}/whatsapp/credits/purchase`, {
      method: 'POST',
      token: reloginToken,
      body: { packId: 'wa-pack-500', paymentReference: 'utr-part6-99887766' },
    });
    assert.equal(dupRefRes.status, 409);

    // Ordinary owner cannot verify their own credit purchase (403)
    const ownerVerifyAttempt = await apiJson(
      `/api/platform/whatsapp/credit-purchases/${purchaseId}/verify`,
      { method: 'POST', token: reloginToken, body: {} }
    );
    assert.equal(ownerVerifyAttempt.status, 403);

    // Super Admin verifies -> adds 500 credits + reconciled ledger
    const verifyRes1 = await apiJson(
      `/api/platform/whatsapp/credit-purchases/${purchaseId}/verify`,
      { method: 'POST', token: superAdmin, body: {} }
    );
    assert.equal(verifyRes1.status, 200);
    assert.equal((verifyRes1.data.wallet as { balanceCredits: number }).balanceCredits, 500);

    // Repeated verification MUST NOT add credits twice (409)
    const verifyRes2 = await apiJson(
      `/api/platform/whatsapp/credit-purchases/${purchaseId}/verify`,
      { method: 'POST', token: superAdmin, body: {} }
    );
    assert.equal(verifyRes2.status, 409);
    assert.equal(store.getOrCreateWhatsAppWallet(gym2Id).balanceCredits, 500);

    const waOverview = await apiJson(`/api/gym/${gym2Id}/whatsapp`, { token: reloginToken });
    assert.equal(waOverview.status, 200);
    assert.deepEqual(Object.keys(waOverview.data.metrics as object).sort(), [
      'credits',
      'expired',
      'read',
      'sent',
    ]);
    assert.equal((waOverview.data.metrics as { credits: number }).credits, 500);
    assert.equal(
      (waOverview.data.reconciliation as { isReconciled: boolean }).isReconciled,
      true
    );

    // 4. ₹199 pack when subscription is CANCELLED -> NEEDS_ADMIN_RESOLUTION (0 immediate credits)
    const gym3Res = await apiJson('/api/owner/gyms', {
      method: 'POST',
      token: reloginToken,
      body: { name: 'Cancelled WA Gym', address: 'Pune', planId: 'plan-growth', switchToNew: false },
    });
    const gym3Id = (gym3Res.data.gym as { id: string }).id;
    const sub3 = store.saasSubscriptions.find((s) => s.gymId === gym3Id)!;
    sub3.status = 'CANCELLED';

    const cancelledBuy = await apiJson(`/api/gym/${gym3Id}/whatsapp/credits/purchase`, {
      method: 'POST',
      token: reloginToken,
      body: { packId: 'wa-pack-250' },
    });
    assert.equal(cancelledBuy.status, 201);
    assert.equal(
      (cancelledBuy.data.purchase as { status: string }).status,
      'NEEDS_ADMIN_RESOLUTION'
    );
    assert.equal((cancelledBuy.data.wallet as { balanceCredits: number }).balanceCredits, 0);

    // 5. Manual WhatsApp Messaging: preview, dedupe, opt-out exclusion, explicit confirmation, honest NOT_CONFIGURED
    const m1 = await apiJson(`/api/gym/${gym2Id}/members`, {
      method: 'POST',
      token: reloginToken,
      body: { name: 'Valid WA Member', phone: '+919845011122', whatsappOptIn: true },
    });
    const m2 = await apiJson(`/api/gym/${gym2Id}/members`, {
      method: 'POST',
      token: reloginToken,
      body: { name: 'Opted Out Member', phone: '+919845011123', whatsappOptIn: false },
    });
    assert.equal(m1.status, 201);
    assert.equal(m2.status, 201);
    const m1Id = (m1.data.member as { id: string }).id;
    const m2Id = (m2.data.member as { id: string }).id;

    const previewRes = await apiJson(`/api/gym/${gym2Id}/whatsapp/manual/preview`, {
      method: 'POST',
      token: reloginToken,
      body: {
        groups: [],
        memberIds: [m1Id, m1Id, m2Id],
        messageType: 'ANNOUNCEMENT_GYM_OPENING',
        customAnnouncementTitle: 'Open 5:30 AM tomorrow',
      },
    });
    assert.equal(previewRes.status, 200);
    assert.equal(previewRes.data.totalSelected, 2); // deduplicated
    assert.equal(previewRes.data.validCount, 1);
    assert.equal(previewRes.data.invalidOrOptedOutCount, 1);

    // Must reject when confirmed !== true
    const unconfirmedSend = await apiJson(`/api/gym/${gym2Id}/whatsapp/manual/send`, {
      method: 'POST',
      token: reloginToken,
      body: {
        memberIds: [m1Id],
        messageType: 'ANNOUNCEMENT_GYM_OPENING',
        confirmed: false,
      },
    });
    assert.equal(unconfirmedSend.status, 400);

    // Confirmed send while provider unconfigured -> honest NOT_CONFIGURED, 0 credits deducted
    const confirmedSend = await apiJson(`/api/gym/${gym2Id}/whatsapp/manual/send`, {
      method: 'POST',
      token: reloginToken,
      body: {
        memberIds: [m1Id, m2Id],
        messageType: 'ANNOUNCEMENT_GYM_OPENING',
        customAnnouncementTitle: 'Open 5:30 AM tomorrow',
        confirmed: true,
      },
    });
    assert.equal(confirmedSend.status, 200);
    assert.equal(confirmedSend.data.providerConfigured, false);
    assert.equal(confirmedSend.data.notConfiguredCount, 1);
    assert.equal(confirmedSend.data.creditsDeducted, 0);
    assert.equal(store.getOrCreateWhatsAppWallet(gym2Id).balanceCredits, 500);

    // Cross-gym manual send blocked (owner of Foundry cannot access Meridian's gym2Id)
    const otherOwnerToken = await loginDemo('owner-foundry');
    const crossGymAttempt = await apiJson(`/api/gym/${gym2Id}/whatsapp/manual/preview`, {
      method: 'POST',
      token: otherOwnerToken,
      body: { groups: ['EXPIRED'], messageType: 'EXPIRY_REMINDER' },
    });
    assert.equal(crossGymAttempt.status, 403);

    // 6. Automation settings (Payment Due + Birthday Wishes) persist & run cleanly
    const updateAutoRes = await apiJson(`/api/gym/${gym2Id}/whatsapp/settings`, {
      method: 'PATCH',
      token: reloginToken,
      body: {
        enabled: true,
        schedules: {
          days7Before: true,
          days3Before: true,
          days1Before: true,
          onExpiryDay: true,
          membershipExpired: true,
          paymentDueReminder: true,
          birthdayWishes: true,
          paymentConfirmation: false,
          renewalConfirmation: false,
        },
      },
    });
    assert.equal(updateAutoRes.status, 200);
    const savedSchedules = (updateAutoRes.data.config as { schedules: Record<string, boolean> }).schedules;
    assert.equal(savedSchedules.paymentDueReminder, true);
    assert.equal(savedSchedules.birthdayWishes, true);

    const runAutoRes = await apiJson(`/api/gym/${gym2Id}/whatsapp/run-reminders`, {
      method: 'POST',
      token: reloginToken,
    });
    assert.equal(runAutoRes.status, 200);
  });

  it('Part 7: enforces optional DOB validation, Member Portal restrictions across all 7 states, direct check-in bypass blocks, staff/owner contact fallback, and Asia/Kolkata birthday automation', async () => {
    const ownerMeridian = await loginDemo('owner-meridian');
    const ownerFoundry = await loginDemo('owner-foundry');
    const meridianGym = store.gyms.find((g) => g.id === 'gym-meridian')!;
    meridianGym.status = 'ACTIVE';
    const todayIso = getGymLocalDateIso(
      new Date(),
      meridianGym.settings.timezone || DEFAULT_GYM_TIMEZONE
    );
    const shiftIso = (iso: string, delta: number) => {
      const [y, m, d] = iso.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d + delta));
      return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
    };
    const meridianPlan = store.plans.find(
      (p) => p.gymId === 'gym-meridian' && p.status === 'ACTIVE'
    )!;

    // 1. Member Creation & DOB Validation
    // Future DOB rejected
    const futureDobRes = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridian,
      body: {
        name: 'Future Dob Test',
        phone: '+919845061001',
        dateOfBirth: shiftIso(todayIso, 2),
        planId: meridianPlan.id,
      },
    });
    assert.equal(futureDobRes.status, 400);
    assert.match(String(futureDobRes.data.error), /future/i);

    // Invalid calendar DOB rejected
    const badDobRes = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridian,
      body: {
        name: 'Bad Dob Test',
        phone: '+919845061002',
        dateOfBirth: '1996-02-30',
        planId: meridianPlan.id,
      },
    });
    assert.equal(badDobRes.status, 400);

    // Create member WITH valid DOB matching today's MM-DD (Asia/Kolkata birthday)
    const todayMmDd = todayIso.slice(5, 10);
    const validDob = `1995-${todayMmDd}`;
    const withDobRes = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridian,
      body: {
        name: 'Aarav Birthday',
        phone: '+919845061003',
        email: 'aarav.bday@example.com',
        dateOfBirth: validDob,
        planId: meridianPlan.id,
        initialPaymentMinor: 0,
        payLaterAuthorized: true,
        payLaterReason: 'Authorized pay-later birthday member',
      },
    });
    assert.equal(withDobRes.status, 201);
    const withDobMember = withDobRes.data.member as {
      id: string;
      gymId: string;
      dateOfBirth: string;
    };
    assert.equal(withDobMember.gymId, 'gym-meridian');
    assert.equal(withDobMember.dateOfBirth, validDob);

    // Create member WITHOUT DOB (optional, never fabricated)
    const withoutDobRes = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridian,
      body: {
        name: 'Kavya NoDob',
        phone: '+919845061004',
        planId: meridianPlan.id,
      },
    });
    assert.equal(withoutDobRes.status, 201);
    const withoutDobMember = withoutDobRes.data.member as {
      id: string;
      dateOfBirth: string;
    };
    assert.equal(withoutDobMember.dateOfBirth, '');

    // Edit existing member's DOB (reject future, accept valid, block cross-gym edit)
    const editFutureDob = await apiJson(
      `/api/gym/gym-meridian/members/${withoutDobMember.id}`,
      {
        method: 'PATCH',
        token: ownerMeridian,
        body: { dateOfBirth: shiftIso(todayIso, 5) },
      }
    );
    assert.equal(editFutureDob.status, 400);

    const editValidDob = await apiJson(
      `/api/gym/gym-meridian/members/${withoutDobMember.id}`,
      {
        method: 'PATCH',
        token: ownerMeridian,
        body: { dateOfBirth: '1993-08-19' },
      }
    );
    assert.equal(editValidDob.status, 200);
    assert.equal(
      (editValidDob.data.member as { dateOfBirth: string }).dateOfBirth,
      '1993-08-19'
    );

    const crossGymEdit = await apiJson(
      `/api/gym/gym-meridian/members/${withoutDobMember.id}`,
      {
        method: 'PATCH',
        token: ownerFoundry,
        body: { dateOfBirth: '1990-01-01' },
      }
    );
    assert.equal(crossGymEdit.status, 403);

    // 2. Member Phone OTP Login, Session Persistence & RBAC
    const unknownPhoneLogin = await apiJson('/api/auth/member/firebase-session', {
      method: 'POST',
      body: {
        idToken: signTestFirebaseIdToken({
          sub: 'fb-unknown-p7',
          phone_number: '+919845069999',
        }),
      },
    });
    assert.equal(unknownPhoneLogin.status, 403);

    const aaravLoginRes = await apiJson('/api/auth/member/firebase-session', {
      method: 'POST',
      body: {
        idToken: signTestFirebaseIdToken({
          sub: 'fb-aarav-p7',
          phone_number: '+919845061003',
        }),
      },
    });
    assert.equal(aaravLoginRes.status, 200);
    const aaravToken = String(aaravLoginRes.data.token);

    // Session persistence via /api/auth/me
    const meRes = await apiJson('/api/auth/me', { token: aaravToken });
    assert.equal(meRes.status, 200);
    assert.equal((meRes.data.user as { role: string }).role, 'GYM_MEMBER');

    // Member blocked from Owner & Super Admin routes
    assert.equal(
      (await apiJson('/api/gym/gym-meridian/members', { token: aaravToken })).status,
      403
    );
    assert.equal(
      (await apiJson('/api/platform/dashboard', { token: aaravToken })).status,
      403
    );

    // 3. Membership Access Restrictions & Authoritative Backend Check-In Enforcement
    const freshKioskRes = await apiJson(
      '/api/gym/gym-meridian/kiosks/kiosk-meridian-main/token',
      { method: 'POST', token: ownerMeridian }
    );
    const validQrToken = String(freshKioskRes.data.token);

    const aaravMs = store.memberships.find((m) => m.memberId === withDobMember.id)!;
    const origStart = aaravMs.startDate;
    const origEnd = aaravMs.endDate;

    // 3a. Direct API tampering with gymId or memberId is rejected
    const tamperGymRes = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: aaravToken,
      body: { qrToken: validQrToken, gymId: 'gym-foundry' },
    });
    assert.equal(tamperGymRes.status, 403);
    assert.equal(tamperGymRes.data.code, 'wrong_gym');

    const tamperMemberRes = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: aaravToken,
      body: { qrToken: validQrToken, memberId: withoutDobMember.id },
    });
    assert.equal(tamperMemberRes.status, 403);

    // 3b. Expired (both 1 day overdue and 5 days overdue) -> blocked on dashboard & API with exact message
    aaravMs.endDate = shiftIso(todayIso, -1);
    const expDash1 = await apiJson('/api/member/dashboard', { token: aaravToken });
    assert.equal(expDash1.status, 200);
    const expAccess1 = expDash1.data.access as {
      accessStatus: string;
      canCheckIn: boolean;
      message: string;
    };
    assert.equal(expAccess1.accessStatus, 'EXPIRED');
    assert.equal(expAccess1.canCheckIn, false);
    assert.equal(
      expAccess1.message,
      'Renew your membership. Please contact the front desk of your gym.'
    );

    const expScan1 = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: aaravToken,
      body: { qrToken: validQrToken },
    });
    assert.equal(expScan1.status, 403);
    assert.equal(expScan1.data.code, 'membership_expired');

    aaravMs.endDate = shiftIso(todayIso, -5);
    const expScan5 = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: aaravToken,
      body: { qrToken: validQrToken },
    });
    assert.equal(expScan5.status, 403);
    assert.equal(expScan5.data.code, 'membership_expired');
    aaravMs.endDate = origEnd;

    // 3c. Suspended -> blocked on dashboard & API
    aaravMs.suspended = true;
    const suspDash = await apiJson('/api/member/dashboard', { token: aaravToken });
    assert.equal(
      (suspDash.data.access as { accessStatus: string; canCheckIn: boolean }).accessStatus,
      'SUSPENDED'
    );
    assert.equal(
      (suspDash.data.access as { canCheckIn: boolean }).canCheckIn,
      false
    );
    const suspScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: aaravToken,
      body: { qrToken: validQrToken },
    });
    assert.equal(suspScan.status, 403);
    assert.equal(suspScan.data.code, 'membership_suspended');
    aaravMs.suspended = false;

    // 3d. Frozen -> blocked on dashboard & API
    aaravMs.freezes.push({
      id: 'fr-p7-1',
      freezeStartDate: shiftIso(todayIso, -1),
      freezeEndDate: shiftIso(todayIso, 3),
      freezeDays: 5,
      reason: 'Medical',
      status: 'ACTIVE',
      approvedBy: 'usr-owner-meridian',
      createdAt: todayIso,
    });
    const frozenDash = await apiJson('/api/member/dashboard', { token: aaravToken });
    assert.equal(
      (frozenDash.data.access as { accessStatus: string }).accessStatus,
      'FROZEN'
    );
    const frozenScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: aaravToken,
      body: { qrToken: validQrToken },
    });
    assert.equal(frozenScan.status, 403);
    assert.equal(frozenScan.data.code, 'membership_frozen');
    aaravMs.freezes.pop();

    // 3e. Pending Activation -> blocked on dashboard & API
    aaravMs.startDate = shiftIso(todayIso, 3);
    aaravMs.endDate = shiftIso(todayIso, 33);
    const pendDash = await apiJson('/api/member/dashboard', { token: aaravToken });
    assert.equal(
      (pendDash.data.access as { accessStatus: string; canCheckIn: boolean }).accessStatus,
      'PENDING'
    );
    assert.equal((pendDash.data.access as { canCheckIn: boolean }).canCheckIn, false);
    const pendScan = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: aaravToken,
      body: { qrToken: validQrToken },
    });
    assert.equal(pendScan.status, 403);
    assert.equal(pendScan.data.code, 'membership_pending');
    aaravMs.startDate = origStart;
    aaravMs.endDate = origEnd;

    // 3f. Expiring Soon (3 days left) AND Active with unpaid invoice -> ALLOWED + duplicate blocked
    aaravMs.endDate = shiftIso(todayIso, 3);
    const expSoonDash = await apiJson('/api/member/dashboard', { token: aaravToken });
    assert.equal(
      (expSoonDash.data.access as { accessStatus: string; canCheckIn: boolean }).accessStatus,
      'EXPIRING_SOON'
    );
    assert.equal((expSoonDash.data.access as { canCheckIn: boolean }).canCheckIn, true);
    const okCheckIn = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: aaravToken,
      body: { qrToken: validQrToken },
    });
    assert.equal(okCheckIn.status, 201);

    // Duplicate daily check-in rejected (409)
    const dupCheckIn = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: aaravToken,
      body: { qrToken: validQrToken },
    });
    assert.equal(dupCheckIn.status, 409);
    assert.equal(dupCheckIn.data.code, 'already_checked_in');
    aaravMs.endDate = origEnd;

    // 4. Front Desk Contact Options (Staff preferred -> Owner fallback -> None fallback + cross-gym isolation)
    const staffContactsSummary = expDash1.data.frontDeskContacts as {
      source: string;
      contacts: Array<{
        id: string;
        name: string;
        telHref: string;
        whatsappHref: string;
        email?: string;
      }>;
      fallbackMessage: string | null;
    };
    assert.equal(staffContactsSummary.source, 'STAFF');
    assert.ok(staffContactsSummary.contacts.length > 0);
    // Verify valid tel: and https://wa.me/ links and no unnecessary email leaked
    for (const c of staffContactsSummary.contacts) {
      assert.match(c.telHref, /^tel:\+\d{10,15}$/);
      assert.match(c.whatsappHref, /^https:\/\/wa\.me\/\d{10,15}$/);
      assert.equal(c.email, undefined);
      // Verify staff belongs strictly to gym-meridian
      const rawStaff = store.staff.find((s) => s.id === c.id);
      assert.ok(rawStaff);
      assert.equal(rawStaff.gymId, 'gym-meridian');
    }

    // Owner fallback when gym has no active non-owner staff
    const originalStaff = [...store.staff];
    store.staff = store.staff.filter(
      (s) => s.gymId !== 'gym-meridian' || s.isOwner
    );
    const ownerFallbackDash = await apiJson('/api/member/dashboard', { token: aaravToken });
    const ownerFallbackContacts = ownerFallbackDash.data.frontDeskContacts as {
      source: string;
      contacts: Array<{ name: string; telHref: string; whatsappHref: string }>;
    };
    assert.equal(ownerFallbackContacts.source, 'OWNER');
    assert.equal(ownerFallbackContacts.contacts.length, 1);
    assert.match(ownerFallbackContacts.contacts[0].telHref, /^tel:\+/);
    assert.match(ownerFallbackContacts.contacts[0].whatsappHref, /^https:\/\/wa\.me\//);

    // No-contact fallback when neither staff nor owner has a valid phone
    const meridianOwner = store.users.find((u) => u.id === meridianGym.ownerUserId)!;
    const origOwnerPhone = meridianOwner.phone;
    const origGymPhone = meridianGym.settings.phone;
    store.staff = store.staff.filter((s) => s.gymId !== 'gym-meridian');
    meridianOwner.phone = '';
    meridianGym.settings.phone = '';
    const noContactDash = await apiJson('/api/member/dashboard', { token: aaravToken });
    const noContactSummary = noContactDash.data.frontDeskContacts as {
      source: string;
      contacts: unknown[];
      fallbackMessage: string | null;
    };
    assert.equal(noContactSummary.source, 'NONE');
    assert.equal(noContactSummary.contacts.length, 0);
    assert.ok(noContactSummary.fallbackMessage && noContactSummary.fallbackMessage.length > 10);

    // Restore staff and owner phone
    store.staff = originalStaff;
    meridianOwner.phone = origOwnerPhone;
    meridianGym.settings.phone = origGymPhone;

    // 5. Deleted member cannot authenticate or check in
    const archiveRes = await apiJson(
      `/api/gym/gym-meridian/members/${withoutDobMember.id}/archive`,
      {
        method: 'POST',
        token: ownerMeridian,
        body: { restore: false },
      }
    );
    assert.equal(archiveRes.status, 200);
    const deletedLoginRes = await apiJson('/api/auth/member/firebase-session', {
      method: 'POST',
      body: {
        idToken: signTestFirebaseIdToken({
          sub: 'fb-deleted-p7',
          phone_number: '+919845061004',
        }),
      },
    });
    assert.equal(deletedLoginRes.status, 403);

    // 6. Birthday Wishes Automation End-to-End (Asia/Kolkata, eligibility, opt-out, unconfigured, insufficient credits, chargeable deduction & dedupe)
    const waCfg = store.getOrCreateWhatsAppConfig('gym-meridian');
    waCfg.enabled = true;
    waCfg.schedules = {
      days7Before: false,
      days3Before: false,
      days1Before: false,
      onExpiryDay: false,
      membershipExpired: false,
      paymentDueReminder: false,
      birthdayWishes: true,
      paymentConfirmation: false,
      renewalConfirmation: false,
    };

    const createBdayMember = async (
      name: string,
      phone: string,
      opts?: { whatsappOptIn?: boolean; dateOfBirth?: string }
    ) => {
      const r = await apiJson('/api/gym/gym-meridian/members', {
        method: 'POST',
        token: ownerMeridian,
        body: {
          name,
          phone,
          dateOfBirth: opts?.dateOfBirth ?? validDob,
          planId: meridianPlan.id,
          whatsappOptIn: opts?.whatsappOptIn ?? true,
        },
      });
      assert.equal(r.status, 201);
      return (r.data.member as { id: string }).id;
    };

    const expiredBdayId = await createBdayMember('Expired Bday', '+919845062001');
    store.memberships.find((m) => m.memberId === expiredBdayId)!.endDate = shiftIso(todayIso, -2);

    const suspendedBdayId = await createBdayMember('Suspended Bday', '+919845062002');
    store.memberships.find((m) => m.memberId === suspendedBdayId)!.suspended = true;

    const frozenBdayId = await createBdayMember('Frozen Bday', '+919845062003');
    store.memberships.find((m) => m.memberId === frozenBdayId)!.freezes.push({
      id: 'fr-bday',
      freezeStartDate: shiftIso(todayIso, -1),
      freezeEndDate: shiftIso(todayIso, 2),
      freezeDays: 4,
      reason: 'Trip',
      status: 'ACTIVE',
      approvedBy: 'usr-owner-meridian',
      createdAt: todayIso,
    });

    const optOutBdayId = await createBdayMember('OptOut Bday', '+919845062004', {
      whatsappOptIn: false,
    });
    assert.ok(optOutBdayId);

    const deletedBdayId = await createBdayMember('Deleted Bday', '+919845062005');
    store.members.find((m) => m.id === deletedBdayId)!.accountStatus = 'ARCHIVED';

    // 6a. Unconfigured WhatsApp -> honest NOT_CONFIGURED, 0 credits deducted
    const wallet = store.getOrCreateWhatsAppWallet('gym-meridian');
    wallet.balanceCredits = 5;
    const unconfRun = await store.runScheduledWhatsAppRemindersForGym('gym-meridian', {
      env: {},
    });
    const unconfBdayLogs = unconfRun.logs.filter(
      (l) => l.notificationType === 'BIRTHDAY_WISH'
    );
    // Only Aarav Birthday (active with today's DOB) should be eligible!
    assert.equal(unconfBdayLogs.length, 1);
    assert.equal(unconfBdayLogs[0].memberId, withDobMember.id);
    assert.equal(unconfBdayLogs[0].status, 'NOT_CONFIGURED');
    assert.equal(unconfBdayLogs[0].creditsDeducted, 0);
    assert.equal(wallet.balanceCredits, 5);

    // 6b. Configured provider with < 5 credits (0 and 4) -> FAILED (INSUFFICIENT_CREDITS), 0 credits deducted
    wallet.balanceCredits = 4;
    const configuredEnv = {
      WHATSAPP_ACCESS_TOKEN: 'test-token-part7',
      WHATSAPP_PHONE_NUMBER_ID: '1234567890',
    };
    const zeroCredRun = await store.runScheduledWhatsAppRemindersForGym('gym-meridian', {
      env: configuredEnv,
    });
    const zeroCredBdayLogs = zeroCredRun.logs.filter(
      (l) => l.notificationType === 'BIRTHDAY_WISH'
    );
    assert.equal(zeroCredBdayLogs.length, 1);
    assert.equal(zeroCredBdayLogs[0].status, 'FAILED');
    assert.equal(zeroCredBdayLogs[0].errorCode, 'INSUFFICIENT_CREDITS');
    assert.equal(zeroCredBdayLogs[0].creditsDeducted, 0);
    assert.equal(wallet.balanceCredits, 4);

    // 6c. Configured provider with credits -> SENT with exact member & gym placeholders, 5 credits deducted
    wallet.balanceCredits = 15;
    let capturedPayload: Record<string, unknown> | null = null;
    const okFetch = async (
      _url: string,
      init?: { method?: string; headers?: Record<string, string>; body?: string }
    ) => {
      capturedPayload = JSON.parse(init?.body ?? '{}') as Record<string, unknown>;
      return {
        ok: true,
        status: 200,
        json: async () => ({ messages: [{ id: 'wamid.part7.bday.1' }] }),
      };
    };
    const sentRun = await store.runScheduledWhatsAppRemindersForGym('gym-meridian', {
      env: configuredEnv,
      fetchImpl: okFetch,
    });
    const sentBdayLogs = sentRun.logs.filter(
      (l) => l.notificationType === 'BIRTHDAY_WISH'
    );
    assert.equal(sentBdayLogs.length, 1);
    assert.equal(sentBdayLogs[0].memberId, withDobMember.id);
    assert.equal(sentBdayLogs[0].status, 'SENT');
    assert.equal(sentBdayLogs[0].creditsDeducted, 5);
    assert.equal(wallet.balanceCredits, 10);

    // Verify exact member & gym placeholders in Meta payload
    const tpl = (capturedPayload as unknown as {
      template: { components: Array<{ parameters: Array<{ text: string }> }> };
    }).template;
    const paramTexts = tpl.components[0].parameters.map((p) => p.text);
    assert.deepEqual(paramTexts, ['Aarav Birthday', meridianGym.name]);

    // 6d. Duplicate prevention in same calendar year -> 0 extra sends, 0 extra credits deducted
    const dupRun = await store.runScheduledWhatsAppRemindersForGym('gym-meridian', {
      env: configuredEnv,
      fetchImpl: okFetch,
    });
    const dupBdayLogs = dupRun.logs.filter(
      (l) => l.notificationType === 'BIRTHDAY_WISH'
    );
    assert.equal(dupBdayLogs.length, 0);
    assert.equal(wallet.balanceCredits, 10);
  });

  it('enforces all 14 Admin, Billing, Tenant Management & WhatsApp improvements end-to-end', async () => {
    const superAdminToken = await loginDemo('super-admin');

    // 1. Retired Super Admin check-phone endpoint returns 410 ADMIN_PASSWORD_AUTH_RETIRED
    const unauthCheck = await apiJson('/api/auth/admin/check-phone', {
      method: 'POST',
      body: { phone: '9123456789' },
    });
    assert.equal(unauthCheck.status, 410);
    assert.equal(unauthCheck.data.code, 'ADMIN_PASSWORD_AUTH_RETIRED');

    // 2. Capture baseline platform active MRR before adding a Trial tenant
    const dashBefore = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    assert.equal(dashBefore.status, 200);
    const baselineActiveMrr = (dashBefore.data.metrics as { mrrMinor: number }).mrrMinor;

    // 3. Reject invalid custom trial durations (0, negative, >365) and invalid help desk number
    const badTrialRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Bad Trial Gym',
        ownerName: 'Test Owner',
        ownerPhone: '9845123456',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        address: '100 FC Road',
        planId: 'plan-growth',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
        trialMode: 'CUSTOM',
        trialDays: 0,
      },
    });
    assert.equal(badTrialRes.status, 400);

    const badHelpDeskRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Bad Help Desk Gym',
        ownerName: 'Test Owner',
        ownerPhone: '9845123456',
        helpDeskPhone: '123',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        address: '100 FC Road',
        planId: 'plan-growth',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
      },
    });
    assert.equal(badHelpDeskRes.status, 400);

    // 4. Create tenant with Help Desk Number + fixed 7-day Trial in Maharashtra -> allocates GF-MH-XXX
    const createFixedTrialRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Sahyadri Strength Club',
        ownerName: 'Rohan Deshmukh',
        ownerPhone: '9822011223',
        helpDeskPhone: '9822099887',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        address: '45 Koregaon Park Lane 6',
        planId: 'plan-growth',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
      },
    });
    assert.equal(createFixedTrialRes.status, 201, JSON.stringify(createFixedTrialRes.data));
    const createdGym = createFixedTrialRes.data.gym as {
      id: string;
      gymCode: string;
      status: string;
      settings: { helpDeskPhone?: string };
    };
    const createdSub = createFixedTrialRes.data.subscription as {
      id: string;
      status: string;
      trialDurationDays: number;
      startDateIso: string;
      endDateIso: string;
    };
    assert.match(createdGym.gymCode, /^GF-MH-\d{3,}$/);
    assert.equal(createdGym.status, 'TRIAL');
    assert.equal(createdGym.settings.helpDeskPhone, '+919822099887');
    assert.equal(createdSub.trialDurationDays, 7);
    assert.equal(createFixedTrialRes.data.initialInvoice, null, 'Active trial must generate zero invoice');

    // 5. Verify Plan MRR is displayed for Trial tenant while Platform Active MRR excludes Trial MRR
    const dashAfterTrial = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    assert.equal(dashAfterTrial.status, 200);
    assert.equal(
      (dashAfterTrial.data.metrics as { mrrMinor: number }).mrrMinor,
      baselineActiveMrr,
      'Trial tenant Plan MRR must NEVER inflate Platform Active MRR'
    );
    const trialTenantRow = (
      dashAfterTrial.data.gyms as Array<{
        id: string;
        gymCode: string;
        planMrrMinor: number;
        normalizedMrrMinor: number;
        trialDurationDays: number | null;
        helpDeskPhone?: string;
      }>
    ).find((g) => g.id === createdGym.id);
    assert.ok(trialTenantRow);
    assert.equal(trialTenantRow.gymCode, createdGym.gymCode);
    assert.equal(trialTenantRow.planMrrMinor, 149_900, 'Growth Monthly Plan MRR must be shown during trial');
    assert.equal(trialTenantRow.normalizedMrrMinor, 0);
    assert.equal(trialTenantRow.trialDurationDays, 7);
    assert.equal(trialTenantRow.helpDeskPhone, '+919822099887');

    // 6. Edit Help Desk Number via Super Admin PATCH and verify persistence
    const editHelpDeskRes = await apiJson(`/api/platform/gyms/${createdGym.id}`, {
      method: 'PATCH',
      token: superAdminToken,
      body: { helpDeskPhone: '+91 98220 77665' },
    });
    assert.equal(editHelpDeskRes.status, 200);
    assert.equal(
      store.gyms.find((g) => g.id === createdGym.id)?.settings.helpDeskPhone,
      '+919822077665'
    );

    // 7. Activate tenant via Record Payment
    const payTrialRes = await apiJson(`/api/platform/gyms/${createdGym.id}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 149_900,
        paymentMethod: 'UPI',
        paymentDateIso: new Date().toISOString().slice(0, 10),
        transactionReference: 'UTR-SAHYADRI-ACTIVATE-01',
        verificationStatus: 'VERIFIED',
        planId: 'plan-growth',
        billingInterval: 'MONTHLY',
      },
    });
    assert.equal(payTrialRes.status, 201, JSON.stringify(payTrialRes.data));
    assert.equal(store.gyms.find((g) => g.id === createdGym.id)?.status, 'ACTIVE');

    // 8. Active Plan Upgrade (Growth Monthly -> Pro Monthly): preview quote + require verified payment + duplicate ref 409 + success
    const upgradePreviewRes = await apiJson(`/api/platform/gyms/${createdGym.id}/plan/preview`, {
      method: 'POST',
      token: superAdminToken,
      body: { planId: 'plan-pro', billingInterval: 'MONTHLY' },
    });
    assert.equal(upgradePreviewRes.status, 200, JSON.stringify(upgradePreviewRes.data));
    const upQuote = upgradePreviewRes.data.quote as {
      changeType: string;
      requiresPaymentVerification: boolean;
      amountPayableMinor: number;
    };
    assert.equal(upQuote.changeType, 'UPGRADE');
    assert.equal(upQuote.requiresPaymentVerification, true);
    assert.ok(upQuote.amountPayableMinor > 0);

    // Upgrade without payment details MUST be rejected (400)
    const blockedUpgradeRes = await apiJson(`/api/platform/gyms/${createdGym.id}/plan`, {
      method: 'PATCH',
      token: superAdminToken,
      body: { planId: 'plan-pro', billingInterval: 'MONTHLY' },
    });
    assert.equal(blockedUpgradeRes.status, 400);

    // Upgrade with duplicate transaction reference MUST be rejected (409)
    const dupRefUpgradeRes = await apiJson(`/api/platform/gyms/${createdGym.id}/plan`, {
      method: 'PATCH',
      token: superAdminToken,
      body: {
        planId: 'plan-pro',
        billingInterval: 'MONTHLY',
        paymentMethod: 'UPI',
        transactionReference: 'UTR-SAHYADRI-ACTIVATE-01',
        amountMinor: upQuote.amountPayableMinor,
      },
    });
    assert.equal(dupRefUpgradeRes.status, 409);

    // Upgrade with fresh verified payment succeeds, records invoice + payment + history, updates entitlements
    const okUpgradeRes = await apiJson(`/api/platform/gyms/${createdGym.id}/plan`, {
      method: 'PATCH',
      token: superAdminToken,
      body: {
        planId: 'plan-pro',
        billingInterval: 'MONTHLY',
        paymentMethod: 'UPI',
        transactionReference: 'UTR-SAHYADRI-UPGRADE-PRO-02',
        amountMinor: upQuote.amountPayableMinor,
        reason: 'Multi-branch expansion',
      },
    });
    assert.equal(okUpgradeRes.status, 200, JSON.stringify(okUpgradeRes.data));
    assert.equal(store.saasSubscriptions.find((s) => s.gymId === createdGym.id)?.planId, 'plan-pro');
    assert.ok(okUpgradeRes.data.invoice, 'Verified upgrade must issue a paid invoice');
    assert.ok(okUpgradeRes.data.payment, 'Verified upgrade must record a verified payment');
    assert.ok(
      store.saasPlanChangeHistory.some(
        (h) => h.gymId === createdGym.id && h.changeType === 'UPGRADE' && h.newPlanId === 'plan-pro'
      )
    );

    // 9. Active Plan Downgrade (Pro Monthly -> Starter Monthly): applies immediately, ₹0 refund, preserves gym data
    const memberBeforeDowngrade = store.members.filter((m) => m.gymId === createdGym.id).length;
    const downgradeRes = await apiJson(`/api/platform/gyms/${createdGym.id}/plan`, {
      method: 'PATCH',
      token: superAdminToken,
      body: {
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
        reason: 'Seasonal cost adjustment',
      },
    });
    assert.equal(downgradeRes.status, 200, JSON.stringify(downgradeRes.data));
    assert.equal(
      store.saasSubscriptions.find((s) => s.gymId === createdGym.id)?.planId,
      'plan-starter'
    );
    assert.equal(downgradeRes.data.invoice ?? null, null, 'Downgrade must not create a charge invoice');
    assert.equal(
      store.members.filter((m) => m.gymId === createdGym.id).length,
      memberBeforeDowngrade
    );
    assert.ok(
      store.saasPlanChangeHistory.some(
        (h) =>
          h.gymId === createdGym.id &&
          h.changeType === 'DOWNGRADE' &&
          h.newPlanId === 'plan-starter' &&
          h.refundIssuedMinor === 0
      )
    );

    // 10. Suspended Tenant reactivation (non-billing suspension reactivates cleanly)
    const suspendPaidRes = await apiJson(`/api/platform/gyms/${createdGym.id}/status`, {
      method: 'PATCH',
      token: superAdminToken,
      body: { status: 'SUSPENDED' },
    });
    assert.equal(suspendPaidRes.status, 200);
    assert.equal(store.gyms.find((g) => g.id === createdGym.id)?.status, 'SUSPENDED');

    const reactivatePaidRes = await apiJson(`/api/platform/gyms/${createdGym.id}/status`, {
      method: 'PATCH',
      token: superAdminToken,
      body: { status: 'ACTIVE' },
    });
    assert.equal(reactivatePaidRes.status, 200);
    assert.equal(store.gyms.find((g) => g.id === createdGym.id)?.status, 'ACTIVE');

    // 11. Pending payment superseding on an existing suspended overdue tenant -> pending superseded & suspended tenant auto-activated
    const unpaidTenantRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Pending Clean Fitness',
        ownerName: 'Kiran Rao',
        ownerPhone: '9845990011',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        address: '100 Feet Road, Indiranagar',
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
      },
    });
    assert.equal(unpaidTenantRes.status, 201);
    const unpaidGym = unpaidTenantRes.data.gym as { id: string; gymCode: string };
    const unpaidSub = unpaidTenantRes.data.subscription as { id: string; priceMinor: number };
    assert.match(unpaidGym.gymCode, /^GF-KA-\d{3,}$/);

    // Simulate an existing overdue suspended tenant with an unpaid invoice and a legacy pending payment
    const todayIsoStr = new Date().toISOString().slice(0, 10);
    store.gyms.find((g) => g.id === unpaidGym.id)!.status = 'SUSPENDED';
    store.saasSubscriptions.find((s) => s.id === unpaidSub.id)!.status = 'PAST_DUE';
    const unpaidInvId = 'sinv-existing-overdue-clean';
    store.saasInvoices.unshift({
      id: unpaidInvId,
      invoiceNumber: 'GF-INV-2026-9901',
      gymId: unpaidGym.id,
      gymCode: unpaidGym.gymCode,
      subscriptionId: unpaidSub.id,
      planId: 'plan-starter',
      planName: 'Starter (Monthly)',
      billingInterval: 'MONTHLY',
      createdAtIso: '2026-11-01',
      createdAt: '2026-11-01T00:00:00.000Z',
      totalMinor: unpaidSub.priceMinor,
      amountPaidMinor: 0,
      status: 'OVERDUE',
      dueDateIso: '2026-11-05',
      paidDateIso: null,
    });
    store.saasPayments.unshift({
      id: 'spay-legacy-pending-test',
      gymId: unpaidGym.id,
      subscriptionId: unpaidSub.id,
      invoiceId: unpaidInvId,
      category: 'RECURRING',
      amountMinor: unpaidSub.priceMinor,
      refundAmountMinor: 0,
      status: 'PENDING',
      verificationStatus: 'PENDING_VERIFICATION',
      paymentDateIso: todayIsoStr,
      paymentMethod: 'UPI',
      transactionReference: 'LEGACY-PEND-01',
    });

    // Record verified payment on that invoice -> supersedes legacy pending record & auto-activates suspended gym
    const settleRes = await apiJson(`/api/platform/gyms/${unpaidGym.id}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        invoiceId: unpaidInvId,
        amountMinor: unpaidSub.priceMinor,
        paymentMethod: 'UPI',
        paymentDateIso: todayIsoStr,
        transactionReference: 'UTR-CLEAN-SETTLE-01',
        verificationStatus: 'VERIFIED',
      },
    });
    assert.equal(settleRes.status, 201, JSON.stringify(settleRes.data));
    assert.equal(store.gyms.find((g) => g.id === unpaidGym.id)?.status, 'ACTIVE');
    const supersededPayment = store.saasPayments.find((p) => p.id === 'spay-legacy-pending-test');
    assert.equal(supersededPayment?.status, 'CANCELLED');
    assert.equal(supersededPayment?.verificationStatus, 'FAILED');
  });

  it('Remove Paid (Awaiting Payment) Onboarding Mode: verifies all 7 acceptance criteria safely', async () => {
    const superAdminToken = await loginDemo('super-admin');
    const dashBefore = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    assert.equal(dashBefore.status, 200);
    const todayIso = String(dashBefore.data.platformTodayIso);

    // 1. Only TRIAL and PAID modes are accepted (any legacy/unknown mode rejected)
    const badModeRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Invalid Mode Club',
        ownerName: 'Arjun Verma',
        ownerPhone: '9871100221',
        city: 'Jaipur',
        state: 'Rajasthan',
        country: 'India',
        address: 'MI Road',
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'AWAITING_PAYMENT',
      },
    });
    assert.equal(badModeRes.status, 400);

    // 2 & 3. Free Trial is strictly fixed at 7 calendar days; any custom trial duration or CUSTOM trialMode is rejected (400)
    for (const customDays of [0, -3, 1, 14, 30, 365, 366, 12.5, 'abc']) {
      const badTrial = await apiJson('/api/platform/gyms', {
        method: 'POST',
        token: superAdminToken,
        body: {
          name: 'Rejected Custom Trial',
          ownerName: 'Arjun Verma',
          ownerPhone: '9871100221',
          city: 'Jaipur',
          state: 'Rajasthan',
          country: 'India',
          address: 'MI Road',
          planId: 'plan-starter',
          billingInterval: 'MONTHLY',
          subscriptionMode: 'TRIAL',
          trialDays: customDays,
        },
      });
      assert.equal(badTrial.status, 400, `Custom trial days ${String(customDays)} must be rejected`);
    }

    const customModeRejected = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Rejected Custom Mode Trial',
        ownerName: 'Arjun Verma',
        ownerPhone: '9871100221',
        city: 'Jaipur',
        state: 'Rajasthan',
        country: 'India',
        address: 'MI Road',
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
        trialMode: 'CUSTOM',
        trialDays: 7,
      },
    });
    assert.equal(customModeRejected.status, 400, 'trialMode=CUSTOM must be rejected');

    const fixedTrialRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Pink City Barbell',
        ownerName: 'Arjun Verma',
        ownerPhone: '9871100221',
        city: 'Jaipur',
        state: 'Rajasthan',
        country: 'India',
        address: '42 MI Road',
        planId: 'plan-growth',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
      },
    });
    assert.equal(fixedTrialRes.status, 201, JSON.stringify(fixedTrialRes.data));
    const trialGym = fixedTrialRes.data.gym as { id: string; status: string };
    const trialSub = fixedTrialRes.data.subscription as {
      status: string;
      trialDurationDays: number;
      startDateIso: string;
      endDateIso: string;
    };
    assert.equal(trialGym.status, 'TRIAL');
    assert.equal(trialSub.status, 'TRIAL');
    assert.equal(trialSub.trialDurationDays, 7);
    assert.equal(trialSub.startDateIso, todayIso);
    const [ty, tm, td] = todayIso.split('-').map(Number);
    const expectedEndDt = new Date(Date.UTC(ty, tm - 1, td + 7));
    const expectedTrialEndIso = `${expectedEndDt.getUTCFullYear()}-${String(
      expectedEndDt.getUTCMonth() + 1
    ).padStart(2, '0')}-${String(expectedEndDt.getUTCDate()).padStart(2, '0')}`;
    assert.equal(trialSub.endDateIso, expectedTrialEndIso, 'Trial endDateIso must be exactly startDateIso + 7 days');
    assert.equal(fixedTrialRes.data.initialInvoice, null);
    assert.equal(fixedTrialRes.data.initialPayment, null);

    // Existing trial tenants with historical custom trial dates remain completely unaffected
    const legacyTrialSub = store.saasSubscriptions.find((s) => s.gymId === trialGym.id)!;
    const customHistoricalEnd = `${expectedEndDt.getUTCFullYear()}-${String(
      expectedEndDt.getUTCMonth() + 1
    ).padStart(2, '0')}-${String(expectedEndDt.getUTCDate()).padStart(2, '0')}`;
    legacyTrialSub.trialDurationDays = 21;
    legacyTrialSub.endDateIso = customHistoricalEnd;
    const dashPreservesExisting = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    assert.equal(dashPreservesExisting.status, 200);
    assert.equal(legacyTrialSub.trialDurationDays, 21, 'Existing trial duration must never be reset');
    assert.equal(legacyTrialSub.endDateIso, customHistoricalEnd, 'Existing trial end date must never be mutated');

    const trialRow = (
      dashPreservesExisting.data.gyms as Array<{
        id: string;
        status: string;
        outstandingMinor: number;
        paymentStatus: string;
        openInvoiceOverdue: boolean;
      }>
    ).find((g) => g.id === trialGym.id)!;
    assert.equal(trialRow.status, 'TRIAL');
    assert.equal(trialRow.outstandingMinor, 0);
    assert.equal(trialRow.paymentStatus, 'TRIAL');
    assert.equal(trialRow.openInvoiceOverdue, false);

    // 4 & 6. Paid Subscription CANNOT create or activate a tenant without verified payment, or when verification fails
    const gymCountBefore = store.gyms.length;
    const invoiceCountBefore = store.saasInvoices.length;
    const paymentCountBefore = store.saasPayments.length;

    // Missing payment payload
    const missingPayRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Verified Only Fitness',
        ownerName: 'Sneha Joshi',
        ownerPhone: '9871100332',
        city: 'Ahmedabad',
        state: 'Gujarat',
        country: 'India',
        address: 'SG Highway',
        planId: 'plan-pro',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
      },
    });
    assert.equal(missingPayRes.status, 400);

    // Unverified / failed verification status
    const failedVerifyRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Verified Only Fitness',
        ownerName: 'Sneha Joshi',
        ownerPhone: '9871100332',
        city: 'Ahmedabad',
        state: 'Gujarat',
        country: 'India',
        address: 'SG Highway',
        planId: 'plan-pro',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
        payment: {
          paymentMethod: 'UPI',
          paymentDateIso: todayIso,
          transactionReference: 'UTR-UNVERIFIED-ONBOARD-1',
          verificationStatus: 'PENDING_VERIFICATION',
        },
      },
    });
    assert.equal(failedVerifyRes.status, 400);

    // Tampered overpayment amount (> plan price) is rejected
    const tamperedAmtRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Verified Only Fitness',
        ownerName: 'Sneha Joshi',
        ownerPhone: '9871100332',
        city: 'Ahmedabad',
        state: 'Gujarat',
        country: 'India',
        address: 'SG Highway',
        planId: 'plan-pro',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
        payment: {
          paymentMethod: 'UPI',
          paymentDateIso: todayIso,
          transactionReference: 'UTR-TAMPERED-ONBOARD-1',
          amountMinor: 300_000, // Pro Monthly is ₹2,499 (249900); overpayment rejected
          verificationStatus: 'VERIFIED',
        },
      },
    });
    assert.equal(tamperedAmtRes.status, 400);

    // Verify zero partial records were created across all failed attempts
    assert.equal(store.gyms.length, gymCountBefore);
    assert.equal(store.saasInvoices.length, invoiceCountBefore);
    assert.equal(store.saasPayments.length, paymentCountBefore);

    // 5. Successful Paid Subscription onboarding creates PAID invoice, VERIFIED payment, and activates tenant immediately
    const okPaidRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Verified Only Fitness',
        ownerName: 'Sneha Joshi',
        ownerPhone: '9871100332',
        city: 'Ahmedabad',
        state: 'Gujarat',
        country: 'India',
        address: 'SG Highway',
        planId: 'plan-pro',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
        payment: {
          paymentMethod: 'UPI',
          paymentDateIso: todayIso,
          transactionReference: 'UTR-ONBOARD-GUJ-PRO-001',
          amountMinor: 249_900,
          verificationStatus: 'VERIFIED',
        },
      },
    });
    assert.equal(okPaidRes.status, 201, JSON.stringify(okPaidRes.data));
    const paidGym = okPaidRes.data.gym as { id: string; gymCode: string; status: string };
    const paidSub = okPaidRes.data.subscription as { status: string; priceMinor: number; planId: string };
    const paidInv = okPaidRes.data.initialInvoice as { id: string; status: string; totalMinor: number; amountPaidMinor: number };
    const paidPay = okPaidRes.data.initialPayment as { id: string; status: string; verificationStatus: string; amountMinor: number; invoiceId: string };

    assert.match(paidGym.gymCode, /^GF-GJ-\d{3,}$/);
    assert.equal(paidGym.status, 'ACTIVE');
    assert.equal(paidSub.status, 'ACTIVE');
    assert.equal(paidSub.planId, 'plan-pro');
    assert.equal(paidSub.priceMinor, 249_900);
    assert.equal(paidInv.status, 'PAID');
    assert.equal(paidInv.totalMinor, 249_900);
    assert.equal(paidInv.amountPaidMinor, 249_900);
    assert.equal(paidPay.status, 'SUCCESS');
    assert.equal(paidPay.verificationStatus, 'VERIFIED');
    assert.equal(paidPay.amountMinor, 249_900);
    assert.equal(paidPay.invoiceId, paidInv.id);

    // 6b. Duplicate transaction reference fails cleanly (409) without creating a duplicate tenant
    const countAfterFirstPaid = store.gyms.length;
    const dupPaidRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Duplicate Ref Gym',
        ownerName: 'Vikram Patel',
        ownerPhone: '9871100443',
        city: 'Surat',
        state: 'Gujarat',
        country: 'India',
        address: 'Ring Road',
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
        payment: {
          paymentMethod: 'UPI',
          paymentDateIso: todayIso,
          transactionReference: 'UTR-ONBOARD-GUJ-PRO-001',
          verificationStatus: 'VERIFIED',
        },
      },
    });
    assert.equal(dupPaidRes.status, 409);
    assert.equal(store.gyms.length, countAfterFirstPaid);

    // 7. Existing overdue/suspended tenant workflows remain fully operational (manual reactivation blocked with unpaid balance; Record Payment settles & reactivates)
    const existingSuspendedGym = store.gyms.find((g) => g.id === trialGym.id)!;
    const existingSuspendedSub = store.saasSubscriptions.find((s) => s.gymId === trialGym.id)!;
    existingSuspendedGym.status = 'SUSPENDED';
    existingSuspendedSub.status = 'PAST_DUE';
    const overdueInvId = 'sinv-existing-workflow-check';
    store.saasInvoices.unshift({
      id: overdueInvId,
      invoiceNumber: 'GF-INV-2026-9955',
      gymId: trialGym.id,
      gymCode: existingSuspendedGym.gymCode,
      subscriptionId: existingSuspendedSub.id,
      planId: 'plan-growth',
      planName: 'Growth (Monthly)',
      billingInterval: 'MONTHLY',
      createdAtIso: '2026-11-01',
      createdAt: '2026-11-01T00:00:00.000Z',
      totalMinor: 149_900,
      amountPaidMinor: 0,
      status: 'OVERDUE',
      dueDateIso: '2026-11-10',
      paidDateIso: null,
    });

    const blockedReactivate = await apiJson(`/api/platform/gyms/${trialGym.id}/status`, {
      method: 'PATCH',
      token: superAdminToken,
      body: { status: 'ACTIVE' },
    });
    assert.equal(blockedReactivate.status, 409, 'Suspended overdue tenant still cannot reactivate without payment');

    const settleExisting = await apiJson(`/api/platform/gyms/${trialGym.id}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        invoiceId: overdueInvId,
        amountMinor: 149_900,
        paymentMethod: 'BANK_TRANSFER',
        paymentDateIso: todayIso,
        transactionReference: 'NEFT-EXISTING-OVERDUE-SETTLE-1',
        verificationStatus: 'VERIFIED',
      },
    });
    assert.equal(settleExisting.status, 201, JSON.stringify(settleExisting.data));
    assert.equal(store.gyms.find((g) => g.id === trialGym.id)?.status, 'ACTIVE');
  });

  it('Plan Change Request Management: owner request, payment verification, explicit approval, tenant isolation, downgrade rules, rejection, and one-time welcome popup', async () => {
    const superAdminToken = await loginDemo('super-admin');
    const ownerToken = await loginDemo('owner-meridian');
    const otherOwnerToken = await loginDemo('owner-foundry');
    const staffToken = await loginDemo('staff-meridian');
    const todayIso = new Date().toISOString().slice(0, 10);

    // 0. Main Admin Dashboard analytics endpoint remains fully intact for the 5 Admin Dashboard charts
    const analyticsRes = await apiJson('/api/platform/analytics', { token: superAdminToken });
    assert.equal(analyticsRes.status, 200);
    assert.ok(analyticsRes.data.tenantGrowth && typeof analyticsRes.data.tenantGrowth === 'object', 'Tenant Growth chart data preserved');
    assert.ok(analyticsRes.data.subscriptionDistribution && typeof analyticsRes.data.subscriptionDistribution === 'object', 'Subscription Distribution data preserved');
    assert.ok(analyticsRes.data.revenueTrend && typeof analyticsRes.data.revenueTrend === 'object', 'Verified Revenue Trend data preserved');
    assert.ok(analyticsRes.data.paymentOverview && typeof analyticsRes.data.paymentOverview === 'object', 'Payment Overview data preserved');
    assert.ok(analyticsRes.data.outstandingRevenue && typeof analyticsRes.data.outstandingRevenue === 'object', 'Outstanding Revenue data preserved');

    // Create two independent Starter gyms under the same owner (gymA will upgrade; gymB must remain untouched!)
    const gymACreate = await apiJson('/api/owner/gyms', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'PCR Upgrade Club A',
        address: 'Koramangala, Bengaluru',
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
        switchToNew: false,
      },
    });
    const gymBCreate = await apiJson('/api/owner/gyms', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'PCR Isolated Club B',
        address: 'Indiranagar, Bengaluru',
        planId: 'plan-starter',
        billingInterval: 'MONTHLY',
        switchToNew: false,
      },
    });
    assert.equal(gymACreate.status, 201);
    assert.equal(gymBCreate.status, 201);
    const gymAId = (gymACreate.data.gym as { id: string }).id;
    const gymBId = (gymBCreate.data.gym as { id: string }).id;

    // Seed a member on gymA so we can verify 100% member preservation across upgrade & downgrade
    const seededMember = await apiJson(`/api/gym/${gymAId}/members`, {
      method: 'POST',
      token: ownerToken,
      body: { name: 'PCR Preserved Member', phone: '+919870112233' },
    });
    assert.equal(seededMember.status, 201);

    // Activate paid Starter subscriptions on gymA & gymB so proration & paid upgrade verification apply cleanly
    const subA = store.saasSubscriptions.find((s) => s.gymId === gymAId)!;
    subA.status = 'ACTIVE';
    store.gyms.find((g) => g.id === gymAId)!.status = 'ACTIVE';
    const subB = store.saasSubscriptions.find((s) => s.gymId === gymBId)!;
    subB.status = 'ACTIVE';
    store.gyms.find((g) => g.id === gymBId)!.status = 'ACTIVE';

    // 1. Direct self-assignment by Gym Owner is strictly rejected (403)
    const directSelfAssign = await apiJson(`/api/gym/${gymAId}/subscription/change-plan`, {
      method: 'POST',
      token: ownerToken,
      body: { targetPlanId: 'plan-growth', billingInterval: 'MONTHLY', confirmExplicit: true },
    });
    assert.equal(directSelfAssign.status, 403);

    // 2. Role & cross-gym isolation checks
    const otherOwnerAttempt = await apiJson(`/api/gym/${gymAId}/plan-change-requests`, {
      method: 'POST',
      token: otherOwnerToken,
      body: { targetPlanId: 'plan-growth', billingInterval: 'MONTHLY', confirmExplicit: true },
    });
    assert.equal(otherOwnerAttempt.status, 403);

    const ownerAdminListBlocked = await apiJson('/api/platform/plan-change-requests', {
      token: ownerToken,
    });
    assert.equal(ownerAdminListBlocked.status, 403);

    const staffAdminListBlocked = await apiJson('/api/platform/plan-change-requests', {
      token: staffToken,
    });
    assert.equal(staffAdminListBlocked.status, 403);

    // 3. Preview calculates real server-side proration & benefits
    const previewRes = await apiJson(`/api/gym/${gymAId}/plan-change-requests/preview`, {
      method: 'POST',
      token: ownerToken,
      body: { targetPlanId: 'plan-growth', billingInterval: 'MONTHLY' },
    });
    assert.equal(previewRes.status, 200, JSON.stringify(previewRes.data));
    const previewQuote = previewRes.data.quote as {
      changeType: string;
      amountPayableMinor: number;
      requiresPaymentVerification: boolean;
      addedFeatures: Array<{ key: string; label: string }>;
    };
    assert.equal(previewQuote.changeType, 'UPGRADE');
    assert.ok(previewQuote.amountPayableMinor > 0);
    assert.equal(previewQuote.requiresPaymentVerification, true);
    assert.ok(previewQuote.addedFeatures.length > 0);

    // 4. Explicit confirmation is required to submit request
    const unconfirmedReq = await apiJson(`/api/gym/${gymAId}/plan-change-requests`, {
      method: 'POST',
      token: ownerToken,
      body: { targetPlanId: 'plan-growth', billingInterval: 'MONTHLY', confirmExplicit: false },
    });
    assert.equal(unconfirmedReq.status, 400);

    // 5. Submit Plan Change Request without txRef -> PENDING, no fabricated transaction reference
    const createReq1 = await apiJson(`/api/gym/${gymAId}/plan-change-requests`, {
      method: 'POST',
      token: ownerToken,
      body: {
        targetPlanId: 'plan-growth',
        billingInterval: 'MONTHLY',
        notes: 'Ready to unlock WhatsApp and reports',
        confirmExplicit: true,
      },
    });
    assert.equal(createReq1.status, 201, JSON.stringify(createReq1.data));
    const req1 = createReq1.data.request as {
      id: string;
      requestNumber: string;
      status: string;
      transactionReference: string | null;
      paymentVerificationState: string;
      amountPayableMinor: number;
    };
    assert.match(req1.requestNumber, /^PCR-\d{4}-\d{4}$/);
    assert.equal(req1.status, 'PENDING');
    assert.equal(req1.transactionReference, null, 'Must never fabricate transaction reference');
    assert.equal(req1.paymentVerificationState, 'UNVERIFIED');

    // Welcome popup MUST NOT exist before approval
    const ctxBeforeApprove = await apiJson(`/api/gym/${gymAId}/workspace-context`, {
      token: ownerToken,
    });
    assert.equal(ctxBeforeApprove.status, 200);
    assert.equal(ctxBeforeApprove.data.pendingPlanChangeWelcome, null);

    // 6. Duplicate active request for the same gym is blocked (409)
    const dupReq = await apiJson(`/api/gym/${gymAId}/plan-change-requests`, {
      method: 'POST',
      token: ownerToken,
      body: { targetPlanId: 'plan-pro', billingInterval: 'MONTHLY', confirmExplicit: true },
    });
    assert.equal(dupReq.status, 409);

    // 7. Owner can cancel pending request before processing, then submit a new one
    const cancelReq1 = await apiJson(
      `/api/gym/${gymAId}/plan-change-requests/${req1.id}/cancel`,
      { method: 'POST', token: ownerToken }
    );
    assert.equal(cancelReq1.status, 200);
    assert.equal((cancelReq1.data.request as { status: string }).status, 'CANCELLED');

    const createReq2 = await apiJson(`/api/gym/${gymAId}/plan-change-requests`, {
      method: 'POST',
      token: ownerToken,
      body: {
        targetPlanId: 'plan-growth',
        billingInterval: 'MONTHLY',
        confirmExplicit: true,
      },
    });
    assert.equal(createReq2.status, 201);
    const req2 = createReq2.data.request as {
      id: string;
      requestNumber: string;
      amountPayableMinor: number;
    };

    // 8. Owner submits payment reference -> transitions to PAYMENT_AWAITING_VERIFICATION (still UNVERIFIED!)
    const txRef = `UTR-PCR-UPGRADE-${Date.now()}`;
    const attachRefRes = await apiJson(
      `/api/gym/${gymAId}/plan-change-requests/${req2.id}/payment-reference`,
      {
        method: 'POST',
        token: ownerToken,
        body: { transactionReference: txRef, paymentMethod: 'UPI' },
      }
    );
    assert.equal(attachRefRes.status, 200);
    assert.equal(
      (attachRefRes.data.request as { status: string }).status,
      'PAYMENT_AWAITING_VERIFICATION'
    );
    assert.equal(
      (attachRefRes.data.request as { paymentVerificationState: string }).paymentVerificationState,
      'UNVERIFIED'
    );

    // 9. Super Admin CANNOT approve paid upgrade before explicit payment verification (transaction ID alone is NOT proof!)
    const approveBeforeVerify = await apiJson(
      `/api/platform/plan-change-requests/${req2.id}/approve`,
      {
        method: 'POST',
        token: superAdminToken,
        body: { confirmExplicit: true },
      }
    );
    assert.equal(approveBeforeVerify.status, 400);

    // 10. Super Admin payment verification rejects tampered/wrong amount (never trusts client price!)
    const wrongAmountVerify = await apiJson(
      `/api/platform/plan-change-requests/${req2.id}/verify-payment`,
      {
        method: 'POST',
        token: superAdminToken,
        body: {
          paymentMethod: 'UPI',
          paymentDateIso: todayIso,
          transactionReference: txRef,
          amountMinor: 100, // tampered ₹1
        },
      }
    );
    assert.equal(wrongAmountVerify.status, 400);

    // 11. Super Admin verifies exact server-calculated payable amount
    const verifyOk = await apiJson(
      `/api/platform/plan-change-requests/${req2.id}/verify-payment`,
      {
        method: 'POST',
        token: superAdminToken,
        body: {
          paymentMethod: 'UPI',
          paymentDateIso: todayIso,
          transactionReference: txRef,
          amountMinor: req2.amountPayableMinor,
          notes: 'Matched against UPI bank statement',
        },
      }
    );
    assert.equal(verifyOk.status, 200, JSON.stringify(verifyOk.data));
    assert.equal(
      (verifyOk.data.request as { paymentVerificationState: string }).paymentVerificationState,
      'VERIFIED'
    );

    // 12. Approval requires explicit confirmation (confirmExplicit: true)
    const approveNoConfirm = await apiJson(
      `/api/platform/plan-change-requests/${req2.id}/approve`,
      {
        method: 'POST',
        token: superAdminToken,
        body: { confirmExplicit: false },
      }
    );
    assert.equal(approveNoConfirm.status, 400);

    // 13. Super Admin approves -> applies ONLY to gymA, leaves gymB untouched, records PAID invoice + VERIFIED payment + audit + welcome notification
    const priorInvoicesA = store.saasInvoices.filter((i) => i.gymId === gymAId).length;
    const approveOk = await apiJson(
      `/api/platform/plan-change-requests/${req2.id}/approve`,
      {
        method: 'POST',
        token: superAdminToken,
        body: { confirmExplicit: true, notes: 'Verified and approved' },
      }
    );
    assert.equal(approveOk.status, 200, JSON.stringify(approveOk.data));
    assert.equal((approveOk.data.request as { status: string }).status, 'APPROVED');
    assert.ok((approveOk.data.request as { approvedByName: string | null }).approvedByName);
    assert.equal(store.saasSubscriptions.find((s) => s.gymId === gymAId)?.planId, 'plan-growth');
    assert.equal(
      store.saasSubscriptions.find((s) => s.gymId === gymBId)?.planId,
      'plan-starter',
      'Other gym under same owner must remain untouched'
    );
    assert.equal(
      store.saasInvoices.filter((i) => i.gymId === gymAId).length,
      priorInvoicesA + 1,
      'Paid upgrade creates new PAID invoice while preserving historical invoices'
    );

    // 14. Duplicate approval is blocked (409) and duplicate txRef on another request is blocked (409)
    const dupApprove = await apiJson(
      `/api/platform/plan-change-requests/${req2.id}/approve`,
      {
        method: 'POST',
        token: superAdminToken,
        body: { confirmExplicit: true },
      }
    );
    assert.equal(dupApprove.status, 409);

    const dupRefOnGymB = await apiJson(`/api/gym/${gymBId}/plan-change-requests`, {
      method: 'POST',
      token: ownerToken,
      body: {
        targetPlanId: 'plan-growth',
        billingInterval: 'MONTHLY',
        transactionReference: txRef,
        confirmExplicit: true,
      },
    });
    assert.equal(dupRefOnGymB.status, 409, 'Duplicate transaction reference across gyms must be rejected');

    // 15. One-time Gym Owner Welcome Popup appears after approval with real backend entitlements, and never repeats after dismissal
    const ctxAfterApprove = await apiJson(`/api/gym/${gymAId}/workspace-context`, {
      token: ownerToken,
    });
    assert.equal(ctxAfterApprove.status, 200);
    const welcome = ctxAfterApprove.data.pendingPlanChangeWelcome as {
      id: string;
      newPlanName: string;
      effectiveDateIso: string;
      enabledFeatures: Array<{ key: string; label: string }>;
      dismissedAt: string | null;
    } | null;
    assert.ok(welcome, 'Welcome notification must appear for Gym Owner after approval');
    assert.equal(welcome!.newPlanName, 'Growth');
    assert.equal(welcome!.dismissedAt, null);
    assert.ok(
      welcome!.enabledFeatures.some((f) => f.key === 'whatsapp_automation'),
      'Welcome features must match actual backend plan entitlements'
    );

    // Dismissing persists dismissal and prevents repeat display while retaining history
    const dismissRes = await apiJson(
      `/api/gym/${gymAId}/plan-change-notifications/${welcome!.id}/dismiss`,
      { method: 'POST', token: ownerToken }
    );
    assert.equal(dismissRes.status, 200);

    const ctxAfterDismiss = await apiJson(`/api/gym/${gymAId}/workspace-context`, {
      token: ownerToken,
    });
    assert.equal(ctxAfterDismiss.status, 200);
    assert.equal(ctxAfterDismiss.data.pendingPlanChangeWelcome, null);
    assert.ok(
      Array.isArray(ctxAfterDismiss.data.planChangeNotifications) &&
        (ctxAfterDismiss.data.planChangeNotifications as unknown[]).length >= 1,
      'Dismissed notification record must remain preserved in history'
    );

    // 16. Downgrade Request (Growth -> Starter): ₹0 refund, removed features shown, no payment verification required, all data preserved
    const downgradeReq = await apiJson(`/api/gym/${gymAId}/plan-change-requests`, {
      method: 'POST',
      token: ownerToken,
      body: {
        targetPlanId: 'plan-starter',
        billingInterval: 'MONTHLY',
        confirmExplicit: true,
      },
    });
    assert.equal(downgradeReq.status, 201);
    const dReq = downgradeReq.data.request as {
      id: string;
      changeType: string;
      amountPayableMinor: number;
      refundIssuedMinor: number;
      paymentVerificationState: string;
      removedFeatures: Array<{ key: string; label: string }>;
    };
    assert.equal(dReq.changeType, 'DOWNGRADE');
    assert.equal(dReq.amountPayableMinor, 0);
    assert.equal(dReq.refundIssuedMinor, 0);
    assert.equal(dReq.paymentVerificationState, 'NOT_REQUIRED');
    assert.ok(dReq.removedFeatures.length > 0);

    const approveDowngrade = await apiJson(
      `/api/platform/plan-change-requests/${dReq.id}/approve`,
      {
        method: 'POST',
        token: superAdminToken,
        body: { confirmExplicit: true },
      }
    );
    assert.equal(approveDowngrade.status, 200);
    assert.equal(store.saasSubscriptions.find((s) => s.gymId === gymAId)?.planId, 'plan-starter');
    assert.equal(
      store.members.filter((m) => m.gymId === gymAId).length,
      1,
      'Downgrade must preserve all member records'
    );

    // 17. Rejection workflow: requires reason, marks REJECTED, leaves plan untouched, creates NO welcome notification
    const rejectCandidate = await apiJson(`/api/gym/${gymBId}/plan-change-requests`, {
      method: 'POST',
      token: ownerToken,
      body: {
        targetPlanId: 'plan-pro',
        billingInterval: 'YEARLY',
        confirmExplicit: true,
      },
    });
    assert.equal(rejectCandidate.status, 201);
    const rejId = (rejectCandidate.data.request as { id: string }).id;

    const rejectMissingReason = await apiJson(
      `/api/platform/plan-change-requests/${rejId}/reject`,
      {
        method: 'POST',
        token: superAdminToken,
        body: { reason: '' },
      }
    );
    assert.equal(rejectMissingReason.status, 400);

    const rejectOk = await apiJson(
      `/api/platform/plan-change-requests/${rejId}/reject`,
      {
        method: 'POST',
        token: superAdminToken,
        body: { reason: 'Payment confirmation not received within window' },
      }
    );
    assert.equal(rejectOk.status, 200);
    assert.equal((rejectOk.data.request as { status: string }).status, 'REJECTED');
    assert.equal(store.saasSubscriptions.find((s) => s.gymId === gymBId)?.planId, 'plan-starter');
    const ctxGymB = await apiJson(`/api/gym/${gymBId}/workspace-context`, {
      token: ownerToken,
    });
    assert.equal(ctxGymB.data.pendingPlanChangeWelcome, null);
  });

  it('integrates complete Record Payment workflow into Add Gym Tenant while preserving Free Trial isolation and existing Record Payment', async () => {
    const superAdminToken = await loginDemo('super-admin');
    const starterPlan = store.saasPlans.find((p) => p.code === 'STARTER')!;
    const growthPlan = store.saasPlans.find((p) => p.code === 'GROWTH')!;
    const enterprisePlan = store.saasPlans.find((p) => p.code === 'ENTERPRISE')!;
    const dashBefore = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    const todayIso = (dashBefore.data as { platformTodayIso: string }).platformTodayIso;

    // 1. Free Trial creates active 7-day trial with ZERO invoice and ZERO payment
    const trialRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Nova Trial Club',
        ownerName: 'Karan Mehta',
        ownerPhone: '9840011221',
        city: 'Chennai',
        state: 'Tamil Nadu',
        country: 'India',
        address: '10 Anna Salai',
        planId: starterPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
        idempotencyKey: 'idem-trial-onboard-1',
      },
    });
    assert.equal(trialRes.status, 201);
    const trialGym = trialRes.data.gym as { id: string; gymCode: string; status: string };
    const trialSub = trialRes.data.subscription as {
      status: string;
      trialDurationDays: number;
      planId: string;
    };
    assert.equal(trialGym.status, 'TRIAL');
    assert.equal(trialSub.status, 'TRIAL');
    assert.equal(trialSub.trialDurationDays, 7);
    assert.equal(trialRes.data.initialInvoice, null);
    assert.equal(trialRes.data.initialPayment, null);
    assert.equal(store.saasInvoices.filter((i) => i.gymId === trialGym.id).length, 0);
    assert.equal(store.saasPayments.filter((p) => p.gymId === trialGym.id).length, 0);

    // 2. Overpayment (amount exceeding total payable) is rejected without creating tenant
    const gymCountBeforeTamper = store.gyms.length;
    const invCountBeforeTamper = store.saasInvoices.length;
    const payCountBeforeTamper = store.saasPayments.length;

    const tamperedRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Tampered Price Gym',
        ownerName: 'Neha Jain',
        ownerPhone: '9840011222',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        address: '15 Koregaon Park',
        planId: growthPlan.id,
        billingInterval: 'YEARLY',
        subscriptionMode: 'PAID',
        payment: {
          paymentMethod: 'UPI',
          paymentDateIso: todayIso,
          transactionReference: 'UTR-TAMPER-001',
          amountMinor: growthPlan.annualPriceMinor + 50_000,
          verificationStatus: 'VERIFIED',
        },
      },
    });
    assert.equal(tamperedRes.status, 400);
    assert.equal(store.gyms.length, gymCountBeforeTamper);
    assert.equal(store.saasInvoices.length, invCountBeforeTamper);
    assert.equal(store.saasPayments.length, payCountBeforeTamper);

    // 3. Invalid transaction references (empty, short, punctuation-only) are rejected with zero orphan records
    for (const badRef of ['', 'ab', '---###---']) {
      const badRefRes = await apiJson('/api/platform/gyms', {
        method: 'POST',
        token: superAdminToken,
        body: {
          name: 'Bad Ref Gym',
          ownerName: 'Neha Jain',
          ownerPhone: '9840011222',
          city: 'Pune',
          state: 'Maharashtra',
          country: 'India',
          address: '15 Koregaon Park',
          planId: starterPlan.id,
          billingInterval: 'MONTHLY',
          subscriptionMode: 'PAID',
          payment: {
            paymentMethod: 'UPI',
            paymentDateIso: todayIso,
            transactionReference: badRef,
            amountMinor: starterPlan.monthlyPriceMinor,
            verificationStatus: 'VERIFIED',
          },
        },
      });
      assert.equal(badRefRes.status, 400);
    }
    assert.equal(store.gyms.length, gymCountBeforeTamper);

    // 4. Failed / unverified payment verification does NOT create or activate any tenant, invoice, or payment
    const unverifiedRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Unverified Payment Gym',
        ownerName: 'Neha Jain',
        ownerPhone: '9840011222',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        address: '15 Koregaon Park',
        planId: starterPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
        payment: {
          paymentMethod: 'UPI',
          paymentDateIso: todayIso,
          transactionReference: 'UTR-FAIL-VERIFY-01',
          amountMinor: starterPlan.monthlyPriceMinor,
          verificationStatus: 'FAILED',
        },
      },
    });
    assert.equal(unverifiedRes.status, 400);
    assert.equal(store.gyms.length, gymCountBeforeTamper);
    assert.equal(store.saasInvoices.length, invCountBeforeTamper);
    assert.equal(store.saasPayments.length, payCountBeforeTamper);

    // 5. Successful Paid Monthly onboarding creates exactly 1 tenant, 1 PAID invoice, 1 VERIFIED payment, and activates subscription
    const paidMonthlyKey = 'idem-paid-monthly-onboard-1';
    const paidMonthlyPayload = {
      name: 'Vertex Monthly Paid Gym',
      ownerName: 'Neha Jain',
      ownerPhone: '9840011222',
      city: 'Pune',
      state: 'Maharashtra',
      country: 'India',
      address: '15 Koregaon Park',
      planId: starterPlan.id,
      billingInterval: 'MONTHLY',
      subscriptionMode: 'PAID',
      payment: {
        paymentMethod: 'UPI',
        paymentDateIso: todayIso,
        transactionReference: 'UTR-VERTEX-MONTHLY-01',
        notes: 'Verified onboarding UPI transfer',
        amountMinor: starterPlan.monthlyPriceMinor,
        verificationStatus: 'VERIFIED',
      },
      idempotencyKey: paidMonthlyKey,
    };
    const paidMonthlyRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: paidMonthlyPayload,
    });
    assert.equal(paidMonthlyRes.status, 201);
    const paidGym = paidMonthlyRes.data.gym as { id: string; gymCode: string; status: string };
    const paidSub = paidMonthlyRes.data.subscription as {
      status: string;
      planId: string;
      billingInterval: string;
      priceMinor: number;
      trialDurationDays: number | null;
    };
    const paidInv = paidMonthlyRes.data.initialInvoice as {
      id: string;
      invoiceNumber: string;
      status: string;
      totalMinor: number;
      amountPaidMinor: number;
    };
    const paidPay = paidMonthlyRes.data.initialPayment as {
      id: string;
      status: string;
      verificationStatus: string;
      paymentMethod: string;
      transactionReference: string;
      amountMinor: number;
      notes: string;
    };
    assert.equal(paidGym.status, 'ACTIVE');
    assert.ok(paidGym.gymCode);
    assert.equal(paidSub.status, 'ACTIVE');
    assert.equal(paidSub.planId, starterPlan.id);
    assert.equal(paidSub.billingInterval, 'MONTHLY');
    assert.equal(paidSub.priceMinor, starterPlan.monthlyPriceMinor);
    assert.equal(paidSub.trialDurationDays, null);
    assert.equal(paidInv.status, 'PAID');
    assert.ok(paidInv.invoiceNumber.startsWith('GF-INV-'));
    assert.equal(paidInv.totalMinor, starterPlan.monthlyPriceMinor);
    assert.equal(paidInv.amountPaidMinor, starterPlan.monthlyPriceMinor);
    assert.equal(paidPay.status, 'SUCCESS');
    assert.equal(paidPay.verificationStatus, 'VERIFIED');
    assert.equal(paidPay.paymentMethod, 'UPI');
    assert.equal(paidPay.transactionReference, 'UTR-VERTEX-MONTHLY-01');
    assert.equal(paidPay.amountMinor, starterPlan.monthlyPriceMinor);
    assert.equal(paidPay.notes, 'Verified onboarding UPI transfer');
    // Audit log includes SAAS_PAYMENT_RECORDED matching existing Record Payment audit trail
    assert.ok(
      store.auditLogs.some(
        (l) => l.gymId === paidGym.id && l.action === 'SAAS_PAYMENT_RECORDED' && l.targetId === paidPay.id
      )
    );

    // Idempotent retry creates ZERO duplicate tenant, invoice, or payment
    const replayRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: paidMonthlyPayload,
    });
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.data.idempotentReplay, true);
    assert.equal((replayRes.data.gym as { id: string }).id, paidGym.id);
    assert.equal(store.saasInvoices.filter((i) => i.gymId === paidGym.id).length, 1);
    assert.equal(store.saasPayments.filter((p) => p.gymId === paidGym.id).length, 1);

    // 6. Duplicate transaction reference is rejected (409) with zero orphan tenant
    const countBeforeDup = store.gyms.length;
    const dupRefRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Duplicate Ref Gym',
        ownerName: 'Vikram Rao',
        ownerPhone: '9840011223',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        address: '88 Indiranagar',
        planId: growthPlan.id,
        billingInterval: 'YEARLY',
        subscriptionMode: 'PAID',
        payment: {
          paymentMethod: 'BANK_TRANSFER',
          paymentDateIso: todayIso,
          transactionReference: 'utr-vertex-monthly-01', // case-insensitive duplicate
          amountMinor: growthPlan.annualPriceMinor,
          verificationStatus: 'VERIFIED',
        },
      },
    });
    assert.equal(dupRefRes.status, 409);
    assert.equal(store.gyms.length, countBeforeDup);

    // 7. Annual pricing paid onboarding works accurately
    const paidAnnualRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Summit Annual Gym',
        ownerName: 'Vikram Rao',
        ownerPhone: '9840011223',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        address: '88 Indiranagar',
        planId: growthPlan.id,
        billingInterval: 'YEARLY',
        subscriptionMode: 'PAID',
        payment: {
          paymentMethod: 'BANK_TRANSFER',
          paymentDateIso: todayIso,
          transactionReference: 'NEFT-SUMMIT-ANNUAL-2026',
          amountMinor: growthPlan.annualPriceMinor,
          verificationStatus: 'VERIFIED',
        },
      },
    });
    assert.equal(paidAnnualRes.status, 201);
    assert.equal((paidAnnualRes.data.subscription as { priceMinor: number }).priceMinor, growthPlan.annualPriceMinor);
    assert.equal((paidAnnualRes.data.subscription as { billingInterval: string }).billingInterval, 'YEARLY');
    assert.equal((paidAnnualRes.data.initialPayment as { amountMinor: number }).amountMinor, growthPlan.annualPriceMinor);

    // 8. Enterprise custom pricing paid onboarding works end-to-end (and rejects missing custom fee)
    const entMissingFee = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Enterprise Missing Fee',
        ownerName: 'Devika Menon',
        ownerPhone: '9840011224',
        city: 'Kochi',
        state: 'Kerala',
        country: 'India',
        address: 'Marine Drive',
        planId: enterprisePlan.id,
        billingInterval: 'YEARLY',
        subscriptionMode: 'PAID',
        payment: {
          paymentMethod: 'BANK_TRANSFER',
          paymentDateIso: todayIso,
          transactionReference: 'RTGS-ENT-FAIL',
          verificationStatus: 'VERIFIED',
        },
      },
    });
    assert.equal(entMissingFee.status, 400);

    const entPaidRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Apex Enterprise Paid Gym',
        ownerName: 'Devika Menon',
        ownerPhone: '9840011224',
        city: 'Kochi',
        state: 'Kerala',
        country: 'India',
        address: 'Marine Drive',
        planId: enterprisePlan.id,
        billingInterval: 'YEARLY',
        subscriptionMode: 'PAID',
        customPriceMinor: 6000000, // ₹60,000
        payment: {
          paymentMethod: 'BANK_TRANSFER',
          paymentDateIso: todayIso,
          transactionReference: 'RTGS-APEX-ENT-2026',
          notes: 'Agreed annual enterprise rate',
          amountMinor: 6000000,
          verificationStatus: 'VERIFIED',
        },
      },
    });
    assert.equal(entPaidRes.status, 201);
    const entGymId = (entPaidRes.data.gym as { id: string }).id;
    assert.equal((entPaidRes.data.subscription as { priceMinor: number }).priceMinor, 6000000);
    assert.equal((entPaidRes.data.initialInvoice as { totalMinor: number }).totalMinor, 6000000);
    assert.equal((entPaidRes.data.initialPayment as { amountMinor: number }).amountMinor, 6000000);
    assert.equal(store.gymEntitlementOverrides[entGymId]?.customAnnualPriceMinor, 6000000);

    // 9. Existing Record Payment endpoint remains 100% unchanged (converts the trial tenant above cleanly)
    const existingRecordPayRes = await apiJson(`/api/platform/gyms/${trialGym.id}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: starterPlan.monthlyPriceMinor,
        paymentMethod: 'CASH',
        paymentDateIso: todayIso,
        transactionReference: 'CASH-NOVA-CONV-001',
        notes: 'Converted from trial via Record Payment',
        planId: starterPlan.id,
        billingInterval: 'MONTHLY',
        idempotencyKey: 'idem-existing-record-pay-nova-1',
      },
    });
    assert.equal(existingRecordPayRes.status, 201);
    assert.equal(store.gyms.find((g) => g.id === trialGym.id)?.status, 'ACTIVE');
    assert.equal(store.saasSubscriptions.find((s) => s.gymId === trialGym.id)?.status, 'ACTIVE');
    assert.equal(store.saasInvoices.filter((i) => i.gymId === trialGym.id).length, 1);
    assert.equal(store.saasPayments.filter((p) => p.gymId === trialGym.id).length, 1);
  });

  it('reuses exact partial payment logic in Paid Gym Onboarding and subsequent Record Payment settlements (all 10 acceptance criteria)', async () => {
    const superAdminToken = await loginDemo('super-admin');
    const growthPlan = store.saasPlans.find((p) => p.code === 'GROWTH')!;
    assert.equal(growthPlan.monthlyPriceMinor, 149_900, 'Growth Monthly is ₹1,499');
    const dashRes = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    const todayIso = (dashRes.data as { platformTodayIso: string }).platformTodayIso;

    // 1. ₹1,499 payable, ₹1,499 paid -> PAID, ₹0 due
    const fullRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Full Pay Gym 1499',
        ownerName: 'Sanya Kapoor',
        ownerPhone: '9855010001',
        city: 'Delhi',
        state: 'Delhi',
        country: 'India',
        address: '10 Connaught Place',
        planId: growthPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
        payment: {
          amountMinor: 149_900,
          paymentMethod: 'UPI',
          paymentDateIso: todayIso,
          transactionReference: 'UTR-FULL-1499-01',
          verificationStatus: 'VERIFIED',
        },
      },
    });
    assert.equal(fullRes.status, 201);
    const fullInv = fullRes.data.initialInvoice as {
      id: string;
      status: string;
      totalMinor: number;
      amountPaidMinor: number;
    };
    assert.equal(fullInv.status, 'PAID');
    assert.equal(fullInv.totalMinor, 149_900);
    assert.equal(fullInv.amountPaidMinor, 149_900);
    assert.equal(fullInv.totalMinor - fullInv.amountPaidMinor, 0);

    // 2 & 9. ₹1,499 payable, ₹885 paid -> PARTIALLY_PAID, ₹614 due, tenant ACTIVATED with original billing dates
    const partialRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Partial Pay Gym 885',
        ownerName: 'Kabir Verma',
        ownerPhone: '9855010002',
        city: 'Mumbai',
        state: 'Maharashtra',
        country: 'India',
        address: '22 Bandra West',
        planId: growthPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
        payment: {
          amountMinor: 88_500, // ₹885
          paymentMethod: 'UPI',
          paymentDateIso: todayIso,
          transactionReference: 'UTR-PARTIAL-885-01',
          notes: 'First partial onboarding instalment',
          verificationStatus: 'VERIFIED',
        },
      },
    });
    assert.equal(partialRes.status, 201);
    const partialGym = partialRes.data.gym as { id: string; status: string };
    const partialSub = partialRes.data.subscription as {
      status: string;
      startDateIso: string;
      endDateIso: string;
    };
    const partialInv = partialRes.data.initialInvoice as {
      id: string;
      invoiceNumber: string;
      status: string;
      totalMinor: number;
      amountPaidMinor: number;
      paidDateIso: string | null;
    };
    const partialPay = partialRes.data.initialPayment as {
      id: string;
      amountMinor: number;
      status: string;
      verificationStatus: string;
    };
    assert.equal(partialGym.status, 'ACTIVE', 'Verified partial payment activates eligible gym');
    assert.equal(partialSub.status, 'ACTIVE');
    assert.equal(partialInv.status, 'PARTIALLY_PAID');
    assert.equal(partialInv.totalMinor, 149_900, 'Original invoice amount preserved');
    assert.equal(partialInv.amountPaidMinor, 88_500);
    assert.equal(partialInv.totalMinor - partialInv.amountPaidMinor, 61_400, '₹614 remaining due');
    assert.equal(partialInv.paidDateIso, null, 'Partial invoice must not be marked paid');
    assert.equal(partialPay.amountMinor, 88_500);
    assert.equal(partialPay.status, 'SUCCESS');
    assert.equal(partialPay.verificationStatus, 'VERIFIED');

    const originalStartIso = partialSub.startDateIso;
    const originalEndIso = partialSub.endDateIso;

    // Platform dashboard surfaces Partially Paid status and exact ₹614 outstanding balance
    const dashAfterPartial = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    const dashGyms = (dashAfterPartial.data as {
      gyms: Array<{
        id: string;
        status: string;
        outstandingMinor: number;
        paymentStatus?: string;
        canRecordPayment?: boolean;
      }>;
    }).gyms;
    const partialGymCard = dashGyms.find((g) => g.id === partialGym.id)!;
    assert.equal(partialGymCard.status, 'ACTIVE');
    assert.equal(partialGymCard.outstandingMinor, 61_400);
    assert.equal(partialGymCard.paymentStatus, 'PARTIALLY_PAID');
    assert.equal(partialGymCard.canRecordPayment, true);

    // 5 (subsequent). Overpayment > remaining ₹614 is rejected
    const overPaySecond = await apiJson(`/api/platform/gyms/${partialGym.id}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 61_500, // ₹615 > ₹614 remaining
        paymentMethod: 'UPI',
        paymentDateIso: todayIso,
        transactionReference: 'UTR-OVERPAY-615',
      },
    });
    assert.equal(overPaySecond.status, 400);

    // 7 (subsequent). Duplicate txRef matching first onboarding payment is rejected (409)
    const dupSecond = await apiJson(`/api/platform/gyms/${partialGym.id}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 61_400,
        paymentMethod: 'UPI',
        paymentDateIso: todayIso,
        transactionReference: 'UTR-PARTIAL-885-01',
      },
    });
    assert.equal(dupSecond.status, 409);

    // 3. ₹614 subsequently paid -> SAME invoice marked PAID, ₹0 due, original billing dates preserved
    const settleRes = await apiJson(`/api/platform/gyms/${partialGym.id}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 61_400, // ₹614
        paymentMethod: 'BANK_TRANSFER',
        paymentDateIso: todayIso,
        transactionReference: 'NEFT-SETTLE-614-02',
        notes: 'Final balance settlement',
        idempotencyKey: 'idem-settle-614-02',
      },
    });
    assert.equal(settleRes.status, 201);
    const invoicesForPartialGym = store.saasInvoices.filter((i) => i.gymId === partialGym.id);
    const paymentsForPartialGym = store.saasPayments.filter((p) => p.gymId === partialGym.id);
    assert.equal(invoicesForPartialGym.length, 1, 'Must update the exact same invoice');
    assert.equal(invoicesForPartialGym[0].id, partialInv.id);
    assert.equal(invoicesForPartialGym[0].status, 'PAID');
    assert.equal(invoicesForPartialGym[0].totalMinor, 149_900);
    assert.equal(invoicesForPartialGym[0].amountPaidMinor, 149_900);
    assert.equal(paymentsForPartialGym.length, 2, 'Two separate payment records preserved');
    const subAfterSettle = store.saasSubscriptions.find((s) => s.gymId === partialGym.id)!;
    assert.equal(subAfterSettle.startDateIso, originalStartIso, 'Original start date preserved');
    assert.equal(subAfterSettle.endDateIso, originalEndIso, 'Original billing cycle end date preserved');

    // 4. ₹500 paid first, ₹500 paid second -> ₹499 remains due (PARTIALLY_PAID)
    const multiPartFirst = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Three Instalment Gym',
        ownerName: 'Riya Deshmukh',
        ownerPhone: '9855010003',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        address: '45 Aundh Road',
        planId: growthPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
        payment: {
          amountMinor: 50_000, // ₹500
          paymentMethod: 'CASH',
          paymentDateIso: todayIso,
          transactionReference: 'CASH-INST-500-A',
          verificationStatus: 'VERIFIED',
        },
      },
    });
    assert.equal(multiPartFirst.status, 201);
    const multiGymId = (multiPartFirst.data.gym as { id: string }).id;
    const multiInvId = (multiPartFirst.data.initialInvoice as { id: string }).id;
    assert.equal((multiPartFirst.data.initialInvoice as { status: string }).status, 'PARTIALLY_PAID');
    assert.equal((multiPartFirst.data.initialInvoice as { amountPaidMinor: number }).amountPaidMinor, 50_000);

    const multiPartSecond = await apiJson(`/api/platform/gyms/${multiGymId}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 50_000, // ₹500 second instalment
        paymentMethod: 'UPI',
        paymentDateIso: todayIso,
        transactionReference: 'UPI-INST-500-B',
        idempotencyKey: 'idem-inst-500-b',
      },
    });
    assert.equal(multiPartSecond.status, 201);
    const invAfterSecond = store.saasInvoices.find((i) => i.id === multiInvId)!;
    assert.equal(invAfterSecond.status, 'PARTIALLY_PAID');
    assert.equal(invAfterSecond.totalMinor, 149_900);
    assert.equal(invAfterSecond.amountPaidMinor, 100_000);
    assert.equal(invAfterSecond.totalMinor - invAfterSecond.amountPaidMinor, 49_900, '₹499 remains due');

    // 5 & 6. Overpayment (> ₹1,499), zero, and negative payments rejected at onboarding with zero orphan records
    const countBeforeRejects = store.gyms.length;
    const invCountBeforeRejects = store.saasInvoices.length;
    const payCountBeforeRejects = store.saasPayments.length;
    for (const badAmount of [0, -10_000, 150_000]) {
      const rejectRes = await apiJson('/api/platform/gyms', {
        method: 'POST',
        token: superAdminToken,
        body: {
          name: `Rejected Amount Gym ${badAmount}`,
          ownerName: 'Test Owner',
          ownerPhone: '9855010004',
          city: 'Pune',
          state: 'Maharashtra',
          country: 'India',
          address: '45 Aundh Road',
          planId: growthPlan.id,
          billingInterval: 'MONTHLY',
          subscriptionMode: 'PAID',
          payment: {
            amountMinor: badAmount,
            paymentMethod: 'UPI',
            paymentDateIso: todayIso,
            transactionReference: `UTR-BAD-AMT-${Math.abs(badAmount)}`,
            verificationStatus: 'VERIFIED',
          },
        },
      });
      assert.equal(rejectRes.status, 400);
    }

    // 7 (onboarding) & 8. Duplicate txRef and failed verification rejected with zero orphan records
    const dupOnboardRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Dup Ref Partial Gym',
        ownerName: 'Test Owner',
        ownerPhone: '9855010004',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        address: '45 Aundh Road',
        planId: growthPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
        payment: {
          amountMinor: 50_000,
          paymentMethod: 'UPI',
          paymentDateIso: todayIso,
          transactionReference: 'UTR-PARTIAL-885-01',
          verificationStatus: 'VERIFIED',
        },
      },
    });
    assert.equal(dupOnboardRes.status, 409);

    const failedVerifyPartial = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Failed Verify Partial Gym',
        ownerName: 'Test Owner',
        ownerPhone: '9855010004',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        address: '45 Aundh Road',
        planId: growthPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
        payment: {
          amountMinor: 88_500,
          paymentMethod: 'UPI',
          paymentDateIso: todayIso,
          transactionReference: 'UTR-FAIL-PARTIAL-01',
          verificationStatus: 'PENDING_VERIFICATION',
        },
      },
    });
    assert.equal(failedVerifyPartial.status, 400);
    assert.equal(store.gyms.length, countBeforeRejects);
    assert.equal(store.saasInvoices.length, invCountBeforeRejects);
    assert.equal(store.saasPayments.length, payCountBeforeRejects);
  });

  it('Admin Dashboard /api/platform/analytics aggregates Gym Tenants by State and Payments by Mode securely across date ranges while preserving all 5 existing charts', async () => {
    const superAdminToken = await loginDemo('super-admin');
    const ownerToken = await loginDemo('owner-meridian');

    // Enforce Super Admin authorization
    assert.equal((await apiJson('/api/platform/analytics')).status, 401);
    assert.equal(
      (await apiJson('/api/platform/analytics', { token: ownerToken })).status,
      403
    );

    const dashRes = await apiJson('/api/platform/dashboard', { token: superAdminToken });
    const todayIso = (dashRes.data as { platformTodayIso: string }).platformTodayIso;
    const growthPlan = store.saasPlans.find((p) => p.code === 'GROWTH')!;

    // Capture baseline 7d analytics before creating new tenants & payments today
    const base7dRes = await apiJson('/api/platform/analytics?range=7d', {
      token: superAdminToken,
    });
    assert.equal(base7dRes.status, 200);
    const base7d = base7dRes.data as {
      tenantsByState: {
        totalGymsInRange: number;
        unknownCount: number;
        items: Array<{ state: string; count: number; isUnknown: boolean }>;
      };
      paymentsByMode: {
        grossVerifiedMinor: number;
        refundsMinor: number;
        netVerifiedMinor: number;
        verifiedTransactionCount: number;
        items: Array<{
          method: string;
          grossVerifiedMinor: number;
          refundsMinor: number;
          netVerifiedMinor: number;
          transactionCount: number;
        }>;
      };
      tenantGrowth: unknown;
      subscriptionDistribution: unknown;
      revenueTrend: { netVerifiedMinor: number };
      paymentOverview: unknown;
      outstandingRevenue: unknown;
    };

    // All 5 existing charts preserved in API response
    assert.ok(base7d.tenantGrowth);
    assert.ok(base7d.subscriptionDistribution);
    assert.ok(base7d.revenueTrend);
    assert.ok(base7d.paymentOverview);
    assert.ok(base7d.outstandingRevenue);

    const baseGujaratCount =
      base7d.tenantsByState.items.find((i) => i.state === 'Gujarat')?.count ?? 0;
    const baseUnknownCount = base7d.tenantsByState.unknownCount;
    const baseUpiNet =
      base7d.paymentsByMode.items.find((m) => m.method === 'UPI')?.netVerifiedMinor ?? 0;
    const baseBankNet =
      base7d.paymentsByMode.items.find((m) => m.method === 'BANK_TRANSFER')
        ?.netVerifiedMinor ?? 0;

    // 1. Onboard a paid gym in Gujarat with a partial UPI payment (₹885 of ₹1,499)
    const gujCreateRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Gujarat Analytics Gym',
        ownerName: 'Dev Patel',
        ownerPhone: '9855090001',
        city: 'Surat',
        state: 'Gujarat',
        country: 'India',
        address: 'Ring Road',
        planId: growthPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
        payment: {
          amountMinor: 88_500, // ₹885 via UPI
          paymentMethod: 'UPI',
          paymentDateIso: todayIso,
          transactionReference: 'UTR-ANALYTICS-GUJ-885',
          verificationStatus: 'VERIFIED',
        },
      },
    });
    assert.equal(gujCreateRes.status, 201);
    const gujGymId = (gujCreateRes.data.gym as { id: string }).id;

    // 2. Settle remaining ₹614 via Bank Transfer
    const gujSettleRes = await apiJson(`/api/platform/gyms/${gujGymId}/payments`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        amountMinor: 61_400, // ₹614 via BANK_TRANSFER
        paymentMethod: 'BANK_TRANSFER',
        paymentDateIso: todayIso,
        transactionReference: 'NEFT-ANALYTICS-GUJ-614',
        idempotencyKey: 'idem-analytics-guj-614',
      },
    });
    assert.equal(gujSettleRes.status, 201);
    const bankPaymentId = (gujSettleRes.data.payment as { id: string }).id;

    // 3. Apply a partial refund of ₹114 on the Bank Transfer payment -> net Bank delta = ₹500
    const bankPaymentRecord = store.saasPayments.find((p) => p.id === bankPaymentId)!;
    bankPaymentRecord.status = 'PARTIALLY_REFUNDED';
    bankPaymentRecord.refundAmountMinor = 11_400;
    bankPaymentRecord.refundDateIso = todayIso;

    // 4. Add a tenant with missing state (directly simulating legacy/incomplete state record -> Unknown)
    const trialCreateRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'No State Legacy Gym',
        ownerName: 'Meera Nair',
        ownerPhone: '9855090002',
        city: 'Kochi',
        state: 'Kerala',
        country: 'India',
        address: 'MG Road',
        planId: growthPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
      },
    });
    assert.equal(trialCreateRes.status, 201);
    const unknownGymId = (trialCreateRes.data.gym as { id: string }).id;
    const unknownGymRecord = store.gyms.find((g) => g.id === unknownGymId)!;
    unknownGymRecord.settings.state = '';

    // 5. Inject pending and failed payments for today -> MUST be excluded from Payments by Mode
    store.saasPayments.push(
      {
        id: 'spay-analytics-pending-excl',
        gymId: unknownGymId,
        subscriptionId: null,
        category: 'RECURRING',
        amountMinor: 149_900,
        refundAmountMinor: 0,
        status: 'PENDING',
        verificationStatus: 'PENDING_VERIFICATION',
        paymentDateIso: todayIso,
        paymentMethod: 'CASH',
      },
      {
        id: 'spay-analytics-failed-excl',
        gymId: unknownGymId,
        subscriptionId: null,
        category: 'RECURRING',
        amountMinor: 149_900,
        refundAmountMinor: 0,
        status: 'FAILED',
        verificationStatus: 'FAILED',
        paymentDateIso: todayIso,
        paymentMethod: 'CARD',
      }
    );

    // Fetch updated 7d analytics and verify exact deltas
    const after7dRes = await apiJson('/api/platform/analytics?range=7d', {
      token: superAdminToken,
    });
    assert.equal(after7dRes.status, 200);
    const after7d = after7dRes.data as typeof base7d;

    assert.equal(
      after7d.tenantsByState.totalGymsInRange,
      base7d.tenantsByState.totalGymsInRange + 2
    );
    assert.equal(
      after7d.tenantsByState.items.find((i) => i.state === 'Gujarat')?.count,
      baseGujaratCount + 1
    );
    assert.equal(after7d.tenantsByState.unknownCount, baseUnknownCount + 1);
    assert.ok(
      after7d.tenantsByState.items.some((i) => i.state === 'Unknown' && i.isUnknown)
    );

    const afterUpi = after7d.paymentsByMode.items.find((m) => m.method === 'UPI')!;
    const afterBank = after7d.paymentsByMode.items.find(
      (m) => m.method === 'BANK_TRANSFER'
    )!;
    assert.equal(afterUpi.netVerifiedMinor, baseUpiNet + 88_500);
    assert.equal(afterBank.netVerifiedMinor, baseBankNet + 50_000); // 61400 - 11400 refund
    assert.equal(
      after7d.paymentsByMode.netVerifiedMinor,
      after7d.revenueTrend.netVerifiedMinor,
      'Payments by Mode net verified matches Verified Revenue Trend net verified'
    );

    // 6. Verify date-range selection updates BOTH charts (historical custom range excludes today)
    const oldRangeRes = await apiJson(
      '/api/platform/analytics?range=custom&startDate=2025-01-01&endDate=2025-01-31',
      { token: superAdminToken }
    );
    assert.equal(oldRangeRes.status, 200);
    const oldRange = oldRangeRes.data as typeof base7d;
    assert.equal(oldRange.tenantsByState.totalGymsInRange, 0);
    assert.equal(oldRange.paymentsByMode.verifiedTransactionCount, 0);
    assert.equal(oldRange.paymentsByMode.netVerifiedMinor, 0);

    // Verify no owner PII (phone/email) is leaked in analytics payload
    const serialized = JSON.stringify(after7d);
    assert.doesNotMatch(serialized, /9855090001/);
    assert.doesNotMatch(serialized, /9855090002/);
  });

  it('Gym ID Sequence Generation: fresh store allocates GF-KA-001 -> GF-KA-002 and GF-MP-001 independently, never burns sequences on failed/rolled-back attempts, never reuses deleted IDs, and prevents concurrent duplicates', async () => {
    const cleanStore = new GymFlowStore(new Date('2026-12-07T08:00:00.000Z'), {
      seedDemoTenants: false,
    });
    const superAdmin = cleanStore.users.find((u) => u.role === 'SUPER_ADMIN')!;
    const superAdminActor = {
      id: superAdmin.id,
      email: superAdmin.email,
      name: superAdmin.name,
      role: 'SUPER_ADMIN' as const,
      gymId: null,
      memberId: null,
      staffId: null,
      staffRoleLabel: null,
      permissions: [],
    };
    const growthPlan = cleanStore.saasPlans.find((p) => p.code === 'GROWTH')!;

    // 1. Failed onboarding attempts in Karnataka (validation failure, failed payment verification, AND mid-commit rollback)
    //    MUST NOT burn GF-KA-001!
    const failedValidation = cleanStore.createGymTenantBySuperAdmin({
      name: 'Failed Validation KA',
      ownerName: 'Arjun Shetty',
      ownerPhone: '123', // invalid phone
      city: 'Bengaluru',
      state: 'Karnataka',
      address: '10 MG Road',
      planId: growthPlan.id,
      billingInterval: 'MONTHLY',
      subscriptionMode: 'TRIAL',
      actor: superAdminActor,
    });
    assert.equal(failedValidation.ok, false);

    const failedPayment = cleanStore.createGymTenantBySuperAdmin({
      name: 'Failed Payment KA',
      ownerName: 'Arjun Shetty',
      ownerPhone: '9845001100',
      city: 'Bengaluru',
      state: 'Karnataka',
      address: '10 MG Road',
      planId: growthPlan.id,
      billingInterval: 'MONTHLY',
      subscriptionMode: 'PAID',
      payment: {
        paymentMethod: 'UPI',
        transactionReference: 'UTR-FAIL-KA-1',
        verificationStatus: 'FAILED',
      },
      actor: superAdminActor,
    });
    assert.equal(failedPayment.ok, false);

    const rolledBackCommit = cleanStore.createGymTenantBySuperAdmin({
      name: 'Rolled Back Commit KA',
      ownerName: 'Arjun Shetty',
      ownerPhone: '9845001101',
      city: 'Bengaluru',
      state: 'Karnataka',
      address: '10 MG Road',
      planId: growthPlan.id,
      billingInterval: 'MONTHLY',
      subscriptionMode: 'TRIAL',
      actor: superAdminActor,
      onBeforeCommit: () => {
        throw new Error('Simulated DB write failure before commit');
      },
    });
    assert.equal(rolledBackCommit.ok, false);
    assert.equal(cleanStore.gyms.length, 0);

    // 2. First valid Karnataka gym MUST receive GF-KA-001
    const firstKa = cleanStore.createGymTenantBySuperAdmin({
      name: 'Bengaluru Iron Works',
      ownerName: 'Karthik Rao',
      ownerPhone: '9845001102',
      city: 'Bengaluru',
      state: 'Karnataka',
      address: '22 Indiranagar',
      planId: growthPlan.id,
      billingInterval: 'MONTHLY',
      subscriptionMode: 'TRIAL',
      actor: superAdminActor,
    });
    assert.equal(firstKa.ok, true);
    assert.equal(firstKa.gym.gymCode, 'GF-KA-001');

    // 3. Second valid Karnataka gym MUST receive GF-KA-002
    const secondKa = cleanStore.createGymTenantBySuperAdmin({
      name: 'Mysuru Strength Studio',
      ownerName: 'Deepa Hegde',
      ownerPhone: '9845001103',
      city: 'Mysuru',
      state: 'Karnataka',
      address: '55 Gokulam Main Rd',
      planId: growthPlan.id,
      billingInterval: 'MONTHLY',
      subscriptionMode: 'TRIAL',
      actor: superAdminActor,
    });
    assert.equal(secondKa.ok, true);
    assert.equal(secondKa.gym.gymCode, 'GF-KA-002');

    // 4. First Madhya Pradesh gym MUST independently start at GF-MP-001
    const firstMp = cleanStore.createGymTenantBySuperAdmin({
      name: 'Indore Barbell Club',
      ownerName: 'Rohan Joshi',
      ownerPhone: '9826001104',
      city: 'Indore',
      state: 'Madhya Pradesh',
      address: '14 Vijay Nagar',
      planId: growthPlan.id,
      billingInterval: 'MONTHLY',
      subscriptionMode: 'TRIAL',
      actor: superAdminActor,
    });
    assert.equal(firstMp.ok, true);
    assert.equal(firstMp.gym.gymCode, 'GF-MP-001');

    // 5. Concurrent tenant creation in Karnataka (5 simultaneous requests) -> unique sequential IDs, zero duplicates
    const concurrentResults = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        Promise.resolve().then(() =>
          cleanStore.createGymTenantBySuperAdmin({
            name: `Concurrent KA Gym ${idx + 1}`,
            ownerName: `Owner ${idx + 1}`,
            ownerPhone: `984500220${idx}`,
            city: 'Mangaluru',
            state: 'Karnataka',
            address: `${idx + 1} Bejai Main Rd`,
            planId: growthPlan.id,
            billingInterval: 'MONTHLY',
            subscriptionMode: 'TRIAL',
            actor: superAdminActor,
          })
        )
      )
    );
    const concurrentCodes = concurrentResults.map((r) => {
      assert.equal(r.ok, true);
      return r.gym.gymCode;
    });
    assert.deepEqual(
      [...concurrentCodes].sort(),
      ['GF-KA-003', 'GF-KA-004', 'GF-KA-005', 'GF-KA-006', 'GF-KA-007']
    );
    assert.equal(new Set(concurrentCodes).size, 5);

    // 6. Delete GF-KA-001 -> GF-KA-001 must NEVER be reused when creating another Karnataka gym
    const delRes = cleanStore.deleteTenantSafely({
      gymId: firstKa.gym.id,
      confirmGymName: firstKa.gym.name,
      actor: superAdminActor,
    });
    assert.equal(delRes.ok, true);

    const nextKaAfterDelete = cleanStore.createGymTenantBySuperAdmin({
      name: 'Hubballi Athletic Club',
      ownerName: 'Suresh Patil',
      ownerPhone: '9845002299',
      city: 'Hubballi',
      state: 'Karnataka',
      address: '99 Vidyanagar',
      planId: growthPlan.id,
      billingInterval: 'MONTHLY',
      subscriptionMode: 'TRIAL',
      actor: superAdminActor,
    });
    assert.equal(nextKaAfterDelete.ok, true);
    assert.equal(nextKaAfterDelete.gym.gymCode, 'GF-KA-008');

    const seqAudit = cleanStore.inspectGymIdSequences();
    const kaAudit = seqAudit.KA;
    assert.ok(kaAudit);
    assert.ok(kaAudit.issuedCodes.includes('GF-KA-001'));
    assert.equal(kaAudit.activeCodes.includes('GF-KA-001'), false);
    assert.equal(kaAudit.nextAvailableCode, 'GF-KA-009');
  });

  it('Validated Indian State/City APIs: enforces 28 States + 8 UTs, rejects invalid/cross-state cities in Add & Edit Tenant, supports Super Admin-only city catalog additions, and preserves existing Gym IDs and legacy records', async () => {
    const superAdminToken = await loginDemo('super-admin');
    const ownerToken = await loginDemo('owner-meridian');

    // 1. Catalog endpoint returns exact 28 States + 8 UTs for Super Admin and blocks Gym Owner (403)
    const ownerCatalogRes = await apiJson('/api/platform/locations/india', {
      token: ownerToken,
    });
    assert.equal(ownerCatalogRes.status, 403);

    const catalogRes = await apiJson('/api/platform/locations/india', {
      token: superAdminToken,
    });
    assert.equal(catalogRes.status, 200);
    const statesList = catalogRes.data.states as Array<{
      code: string;
      name: string;
      type: 'STATE' | 'UT';
      cities: string[];
    }>;
    assert.equal(statesList.length, 36);
    assert.equal(statesList.filter((s) => s.type === 'STATE').length, 28);
    assert.equal(statesList.filter((s) => s.type === 'UT').length, 8);

    // 2. Backend rejects arbitrary state, arbitrary city, and cross-state city (Karnataka + Mumbai)
    const growthPlan = store.saasPlans.find((p) => p.code === 'GROWTH')!;
    const invalidStateRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Fake State Gym',
        ownerName: 'Test Owner',
        ownerPhone: '9876123401',
        state: 'Narnia',
        city: 'Bengaluru',
        address: '10 Main St',
        planId: growthPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
      },
    });
    assert.equal(invalidStateRes.status, 400);

    const crossStateCityRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Cross State City Gym',
        ownerName: 'Test Owner',
        ownerPhone: '9876123402',
        state: 'Karnataka',
        city: 'Mumbai', // Maharashtra city under Karnataka
        address: '10 Main St',
        planId: growthPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
      },
    });
    assert.equal(crossStateCityRes.status, 400);

    // 3. Backend ignores client-tampered stateCode / gymCode and derives prefix strictly from validated State
    const mpCreateRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Bhopal Powerhouse',
        ownerName: 'Vikram Tiwari',
        ownerPhone: '9876123403',
        state: 'Madhya Pradesh',
        city: 'Bhopal',
        stateCode: 'XX',
        gymCode: 'GF-XX-999',
        address: '42 Arera Colony',
        planId: growthPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
      },
    });
    assert.equal(mpCreateRes.status, 201);
    const createdMpGym = mpCreateRes.data.gym as {
      id: string;
      gymCode: string;
      settings: { state: string; city: string };
    };
    assert.match(createdMpGym.gymCode, /^GF-MP-\d{3,}$/);
    assert.equal(createdMpGym.settings.state, 'Madhya Pradesh');
    assert.equal(createdMpGym.settings.city, 'Bhopal');

    // 4. Super Admin-only controlled addition of a missing city to the catalog
    const ownerAddCity = await apiJson('/api/platform/locations/india/cities', {
      method: 'POST',
      token: ownerToken,
      body: { state: 'Karnataka', city: 'Kundapura' },
    });
    assert.equal(ownerAddCity.status, 403);

    const addCityRes = await apiJson('/api/platform/locations/india/cities', {
      method: 'POST',
      token: superAdminToken,
      body: { state: 'Karnataka', city: 'Kundapura' },
    });
    assert.equal(addCityRes.status, 201);
    assert.equal(addCityRes.data.city, 'Kundapura');

    // Duplicate city rejected with 409
    const dupCityRes = await apiJson('/api/platform/locations/india/cities', {
      method: 'POST',
      token: superAdminToken,
      body: { state: 'Karnataka', city: 'Kundapura' },
    });
    assert.equal(dupCityRes.status, 409);

    // Newly added city is accepted on tenant creation
    const customCityTenant = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Kundapura Coastal Fitness',
        ownerName: 'Prakash Shenoy',
        ownerPhone: '9876123404',
        state: 'Karnataka',
        city: 'Kundapura',
        address: 'NH66 Main Road',
        planId: growthPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
      },
    });
    assert.equal(customCityTenant.status, 201);

    // 5. Edit Tenant enforces identical validation, keeps existing Gym ID immutable, and preserves legacy blank locations
    const meridianBefore = store.gyms.find((g) => g.id === 'gym-meridian')!;
    const originalMeridianCode = meridianBefore.gymCode;

    const badEditCrossState = await apiJson(`/api/platform/gyms/${createdMpGym.id}`, {
      method: 'PATCH',
      token: superAdminToken,
      body: {
        name: 'Bhopal Powerhouse',
        state: 'Madhya Pradesh',
        city: 'Bengaluru', // invalid for MP
      },
    });
    assert.equal(badEditCrossState.status, 400);

    const validEditLocation = await apiJson(`/api/platform/gyms/${createdMpGym.id}`, {
      method: 'PATCH',
      token: superAdminToken,
      body: {
        name: 'Indore Powerhouse',
        state: 'Madhya Pradesh',
        city: 'Indore',
      },
    });
    assert.equal(validEditLocation.status, 200);
    const updatedMpGym = store.gyms.find((g) => g.id === createdMpGym.id)!;
    assert.equal(updatedMpGym.settings.city, 'Indore');
    assert.equal(
      updatedMpGym.gymCode,
      createdMpGym.gymCode,
      'Existing Gym ID must never change on edit'
    );
    assert.equal(meridianBefore.gymCode, originalMeridianCode);

    // Legacy tenant with blank state/city remains editable when editing unrelated fields
    updatedMpGym.settings.state = '';
    updatedMpGym.settings.city = '';
    const legacyNameEdit = await apiJson(`/api/platform/gyms/${createdMpGym.id}`, {
      method: 'PATCH',
      token: superAdminToken,
      body: {
        name: 'Legacy Compatible Powerhouse',
        state: '',
        city: '',
      },
    });
    assert.equal(legacyNameEdit.status, 200);

    // 6. Read-only sequence audit endpoint requires Super Admin
    const seqAuditOwner = await apiJson('/api/platform/gym-id-sequences', {
      token: ownerToken,
    });
    assert.equal(seqAuditOwner.status, 403);
    const seqAuditAdmin = await apiJson('/api/platform/gym-id-sequences', {
      token: superAdminToken,
    });
    assert.equal(seqAuditAdmin.status, 200);
    assert.equal(typeof seqAuditAdmin.data.sequences, 'object');
    assert.ok(seqAuditAdmin.data.sequences && !Array.isArray(seqAuditAdmin.data.sequences));
  });

  it('restores Gym Owner Dashboard with 14-day attendance trends, today check-ins, strict multi-gym isolation, staff permissions, and member role enforcement', async () => {
    const superAdminToken = await loginDemo('super-admin');
    const ownerToken = await loginDemo('owner-meridian');
    const memberToken = await loginDemo('member-priya');

    // 1. Owner dashboard returns full real KPIs, 14-day attendance trend, today check-ins list, revenue & expiry alerts
    const gym1Dash = await apiJson('/api/gym/gym-meridian/dashboard', {
      token: ownerToken,
    });
    assert.equal(gym1Dash.status, 200);
    assert.equal((gym1Dash.data.gym as { id: string }).id, 'gym-meridian');
    const att1 = gym1Dash.data.attendanceAnalytics as {
      dailyTrend: Array<{ dateIso: string; visits: number; uniqueVisitors: number }>;
      dailyTrend14d: Array<{ dateIso: string; visits: number; uniqueVisitors: number }>;
      todayVisits: number;
      attendanceRatePercent: number;
    };
    assert.equal(att1.dailyTrend.length, 7);
    assert.equal(att1.dailyTrend14d.length, 14);
    assert.ok(Array.isArray(gym1Dash.data.todayCheckInsList));
    const todayCheckIns1 = gym1Dash.data.todayCheckInsList as Array<{
      memberId: string;
      checkInDate: string;
    }>;
    for (const row of todayCheckIns1) {
      assert.equal(row.checkInDate, gym1Dash.data.todayIso);
      const memberRec = store.members.find((m) => m.id === row.memberId);
      assert.equal(
        memberRec?.gymId,
        'gym-meridian',
        'Today check-ins must strictly belong to the selected gym'
      );
    }

    // 2. Owner cannot view dashboard of an unowned gym (gym-iron)
    const unownedDash = await apiJson('/api/gym/gym-iron/dashboard', {
      token: ownerToken,
    });
    assert.equal(unownedDash.status, 403);

    // 3. Multi-gym owner: create a second gym for the same owner, switch active gym, verify zero cross-gym data leakage
    const meridianGym = store.gyms.find((g) => g.id === 'gym-meridian')!;
    const meridianOwner = store.users.find((u) => u.id === meridianGym.ownerUserId)!;
    const secondGymRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Meridian South Branch Club',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        address: 'Baner High Street',
        phone: '+91 98220 44556',
        ownerName: meridianOwner.name,
        ownerPhone: meridianOwner.phone || '+91 98200 11223',
        ownerEmail: meridianOwner.email,
        planId: 'plan-pro',
        billingInterval: 'MONTHLY',
        startTrial: true,
      },
    });
    assert.equal(secondGymRes.status, 201);
    const secondGymId = (secondGymRes.data.gym as { id: string }).id;

    // Switch active gym to secondGymId
    const switchRes = await apiJson('/api/owner/active-gym', {
      method: 'POST',
      token: ownerToken,
      body: { gymId: secondGymId },
    });
    assert.equal(switchRes.status, 200);
    assert.equal(
      (switchRes.data.user as { gymId: string }).gymId,
      secondGymId
    );

    const gym2Dash = await apiJson(`/api/gym/${secondGymId}/dashboard`, {
      token: ownerToken,
    });
    assert.equal(gym2Dash.status, 200);
    assert.equal((gym2Dash.data.gym as { id: string }).id, secondGymId);
    const gym2Kpis = gym2Dash.data.kpis as {
      totalMembers: number;
      todayCheckIns: number;
      monthlyRevenueMinor: number;
    };
    assert.equal(
      gym2Kpis.totalMembers,
      0,
      'Newly created second gym must have 0 members (no leakage from gym-meridian)'
    );
    assert.equal(gym2Kpis.todayCheckIns, 0);
    assert.equal((gym2Dash.data.todayCheckInsList as unknown[]).length, 0);
    assert.equal(
      (gym2Dash.data.attendanceAnalytics as { dailyTrend14d: unknown[] })
        .dailyTrend14d.length,
      14
    );

    // Switch owner back to gym-meridian so subsequent state remains clean
    const switchBack = await apiJson('/api/owner/active-gym', {
      method: 'POST',
      token: ownerToken,
      body: { gymId: 'gym-meridian' },
    });
    assert.equal(switchBack.status, 200);

    // 4. Member role is strictly forbidden from Gym Owner Dashboard while Member Portal remains intact
    const memberDashForbidden = await apiJson('/api/gym/gym-meridian/dashboard', {
      token: memberToken,
    });
    assert.equal(memberDashForbidden.status, 403);

    const memberPortalOk = await apiJson('/api/member/dashboard', {
      token: memberToken,
    });
    assert.equal(memberPortalOk.status, 200);

    // 5. Staff permission enforcement: staff without dashboard.view gets 403, staff with dashboard.view gets 200
    const staffPhone = '+919845199887';
    const createStaffRes = await apiJson('/api/gym/gym-meridian/staff', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Dashboard Guard Staff',
        phone: '+91 98451 99887',
        permissions: ['members.view'],
      },
    });
    assert.equal(createStaffRes.status, 201, JSON.stringify(createStaffRes.data));
    const staffId = (createStaffRes.data.staff as { id: string }).id;
    const staffFbToken = signTestFirebaseIdToken({
      sub: 'fb-uid-dashboard-guard-staff',
      phone_number: staffPhone,
    });
    const staffLoginRes = await apiJson('/api/auth/staff/firebase-session', {
      method: 'POST',
      body: { idToken: staffFbToken },
    });
    assert.equal(staffLoginRes.status, 200, JSON.stringify(staffLoginRes.data));
    const staffToken = String(staffLoginRes.data.token);

    const staffDashDenied = await apiJson('/api/gym/gym-meridian/dashboard', {
      token: staffToken,
    });
    assert.equal(staffDashDenied.status, 403);

    const grantDashRes = await apiJson(
      `/api/gym/gym-meridian/staff/${staffId}/permissions`,
      {
        method: 'PATCH',
        token: ownerToken,
        body: { permissions: ['dashboard.view', 'members.view'] },
      }
    );
    assert.equal(grantDashRes.status, 200);

    const staffDashAllowed = await apiJson('/api/gym/gym-meridian/dashboard', {
      token: staffToken,
    });
    assert.equal(staffDashAllowed.status, 200);
  });

  it('Active Member Selection & Birthday WhatsApp Automation: active search, deduplication, birthday group, template personalisation, duplicate guard, dashboard Action Centre, DOB safety, and strict tenant isolation', async () => {
    const ownerMeridianToken = await loginDemo('owner-meridian');
    const ownerFoundryToken = await loginDemo('owner-foundry');

    const gymMeridian = store.gyms.find((g) => g.id === 'gym-meridian')!;
    const gymFoundry = store.gyms.find((g) => g.id === 'gym-foundry')!;
    const initDash = await apiJson('/api/gym/gym-meridian/dashboard', {
      token: ownerMeridianToken,
    });
    assert.equal(initDash.status, 200);
    const todayIso = String(initDash.data.todayIso);
    const todayMmDd = todayIso.slice(5, 10);
    const currentYear = todayIso.slice(0, 4);
    const bdayDob = `1995-${todayMmDd}`;

    // Ensure WhatsApp entitlement + healthy balance for Meridian
    const meridianPlan = store.plans.find((p) => p.gymId === 'gym-meridian' && p.durationType === 'YEARLY')!;
    const foundryPlan = store.plans.find((p) => p.gymId === 'gym-foundry')!;
    const wallet = store.getOrCreateWhatsAppWallet('gym-meridian');
    wallet.balanceCredits = 20;

    // 1. Future DOB must be rejected (400), blank DOB must be accepted cleanly
    const futureDobRes = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        name: 'Future DOB Invalid',
        email: 'future.dob.bday@test.io',
        phone: '+91 98450 77001',
        dateOfBirth: '2099-01-01',
      },
    });
    assert.equal(futureDobRes.status, 400);

    // Create active non-expiring member WITH today's birthday (Meridian)
    const createBdayRes = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        name: 'Meera Birthday Star',
        email: 'meera.bday.star@test.io',
        phone: '+91 98450 77002',
        dateOfBirth: bdayDob,
        planId: meridianPlan.id,
        startDate: todayIso,
        payment: {
          amountMinor: meridianPlan.priceMinor,
          paymentMethod: 'UPI',
          transactionReference: 'UTR-MEERA-BDAY-001',
          paymentDate: todayIso,
        },
      },
    });
    assert.equal(createBdayRes.status, 201, JSON.stringify(createBdayRes.data));
    const meeraId = (createBdayRes.data.member as { id: string }).id;

    // Create active non-expiring member WITHOUT DOB (Meridian)
    const createNoDobRes = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        name: 'Rohan Active NoDob',
        email: 'rohan.active.nodob@test.io',
        phone: '+91 98450 77003',
        planId: meridianPlan.id,
        startDate: todayIso,
        payment: {
          amountMinor: meridianPlan.priceMinor,
          paymentMethod: 'CASH',
          transactionReference: 'CASH-ROHAN-NODOB-001',
          paymentDate: todayIso,
        },
      },
    });
    assert.equal(createNoDobRes.status, 201, JSON.stringify(createNoDobRes.data));
    const rohanId = (createNoDobRes.data.member as { id: string }).id;

    // Create expired member WITH today's birthday (must be excluded from active & birthday lists)
    const createExpiredBdayRes = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        name: 'Expired Birthday Ghost',
        email: 'expired.bday.ghost@test.io',
        phone: '+91 98450 77004',
        dateOfBirth: bdayDob,
      },
    });
    assert.equal(createExpiredBdayRes.status, 201, JSON.stringify(createExpiredBdayRes.data));
    const expiredGhostId = (createExpiredBdayRes.data.member as { id: string }).id;

    // Create active birthday member in Gym B (Foundry) to verify strict multi-gym isolation
    const createFoundryBdayRes = await apiJson('/api/gym/gym-foundry/members', {
      method: 'POST',
      token: ownerFoundryToken,
      body: {
        name: 'Foundry Secret Birthday',
        email: 'foundry.secret.bday@test.io',
        phone: '+91 98200 77005',
        dateOfBirth: bdayDob,
        planId: foundryPlan.id,
        startDate: todayIso,
        payment: {
          amountMinor: foundryPlan.priceMinor,
          paymentMethod: 'UPI',
          transactionReference: 'UTR-FOUNDRY-BDAY-001',
          paymentDate: todayIso,
        },
      },
    });
    assert.equal(createFoundryBdayRes.status, 201, JSON.stringify(createFoundryBdayRes.data));
    const foundryBdayId = (createFoundryBdayRes.data.member as { id: string }).id;

    // 2. Cross-gym access to Meridian recipients MUST be blocked (403)
    const crossGymRecipients = await apiJson('/api/gym/gym-meridian/whatsapp/recipients', {
      token: ownerFoundryToken,
    });
    assert.equal(crossGymRecipients.status, 403);

    // 3. GET /whatsapp/recipients returns active non-expiring members + today's birthdays, excluding expired & other-gym members
    const recipientsRes = await apiJson('/api/gym/gym-meridian/whatsapp/recipients', {
      token: ownerMeridianToken,
    });
    assert.equal(recipientsRes.status, 200, JSON.stringify(recipientsRes.data));
    const activeMembers = recipientsRes.data.activeMembers as Array<{
      memberId: string;
      memberName: string;
      memberCode: string;
      phone: string;
      membershipEndDate: string;
    }>;
    const birthdayMembers = recipientsRes.data.birthdayMembers as Array<{
      memberId: string;
      memberName: string;
      birthdayWishStatus: string;
    }>;

    const meeraActive = activeMembers.find((m) => m.memberId === meeraId);
    const rohanActive = activeMembers.find((m) => m.memberId === rohanId);
    assert.ok(meeraActive && meeraActive.memberCode && meeraActive.membershipEndDate);
    assert.ok(rohanActive && rohanActive.memberCode && rohanActive.membershipEndDate);
    assert.equal(
      activeMembers.some((m) => m.memberId === expiredGhostId),
      false,
      'Expired/no-plan member must not appear in Select Active Members'
    );
    assert.equal(
      activeMembers.some((m) => m.memberId === foundryBdayId),
      false,
      'Gym B member must never appear in Gym A Select Active Members'
    );
    assert.ok(
      birthdayMembers.some((b) => b.memberId === meeraId && b.birthdayWishStatus === 'PENDING'),
      'Active birthday member must appear in Birthday Members'
    );
    assert.equal(
      birthdayMembers.some((b) => b.memberId === rohanId),
      false,
      'Member without DOB must never be invented as a birthday'
    );
    assert.equal(
      birthdayMembers.some((b) => b.memberId === expiredGhostId || b.memberId === foundryBdayId),
      false,
      'Expired or other-gym members must never appear in Birthday Members'
    );

    // 4. Dashboard returns Today's Birthdays strictly isolated per gym
    const dashMeridian = await apiJson('/api/gym/gym-meridian/dashboard', {
      token: ownerMeridianToken,
    });
    assert.equal(dashMeridian.status, 200);
    const dashBirthdays = dashMeridian.data.todayBirthdays as Array<{
      memberId: string;
      birthdayWishStatus: string;
    }>;
    assert.ok(dashBirthdays.some((b) => b.memberId === meeraId && b.birthdayWishStatus === 'PENDING'));
    assert.equal(dashBirthdays.some((b) => b.memberId === foundryBdayId), false);
    assert.equal(dashBirthdays.some((b) => b.memberId === expiredGhostId), false);

    // 5. Preview deduplicates members selected in BOTH group (BIRTHDAY_MEMBERS) AND individual memberIds, personalises per recipient, and returns safe wa.me links
    const customTemplate =
      'Happy Birthday, {member_name}! Stay strong with {gym_name} all year!';
    const previewRes = await apiJson('/api/gym/gym-meridian/whatsapp/manual/preview', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        groups: ['BIRTHDAY_MEMBERS'],
        memberIds: [meeraId, rohanId],
        messageType: 'BIRTHDAY_WISH',
        customBirthdayMessage: customTemplate,
      },
    });
    assert.equal(previewRes.status, 200, JSON.stringify(previewRes.data));
    const previewRecipients = previewRes.data.recipients as Array<{
      memberId: string;
      valid: boolean;
      personalizedMessage?: string;
      waChatUrl?: string | null;
    }>;
    const meeraMatches = previewRecipients.filter((r) => r.memberId === meeraId);
    assert.equal(
      meeraMatches.length,
      1,
      'Member selected in both group and individual list must be deduplicated'
    );
    assert.ok(
      meeraMatches[0].personalizedMessage?.includes('Happy Birthday, Meera Birthday Star!') &&
        meeraMatches[0].personalizedMessage?.includes(gymMeridian.name)
    );
    assert.ok(meeraMatches[0].waChatUrl?.startsWith('https://wa.me/'));
    const rohanPreview = previewRecipients.find((r) => r.memberId === rohanId);
    assert.ok(rohanPreview?.personalizedMessage?.includes('Happy Birthday, Rohan Active NoDob!'));

    // 6. Unconfigured provider logs NOT_CONFIGURED with 0 credits deducted and allows subsequent retry
    const unconfSendRes = await apiJson('/api/gym/gym-meridian/whatsapp/manual/send', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        memberIds: [meeraId],
        messageType: 'BIRTHDAY_WISH',
        customBirthdayMessage: customTemplate,
        confirmed: true,
        idempotencyKey: 'bday-unconf-test-1',
      },
    });
    assert.equal(unconfSendRes.status, 200, JSON.stringify(unconfSendRes.data));
    assert.equal(unconfSendRes.data.providerConfigured, false);
    assert.equal(unconfSendRes.data.notConfiguredCount, 1);
    assert.equal(unconfSendRes.data.creditsDeducted, 0);
    assert.equal(wallet.balanceCredits, 20);

    // 7. Configured provider sends Birthday Wish, deducts 5 credits, records SENT, and blocks same-year duplicates
    const configuredEnv = {
      WHATSAPP_ACCESS_TOKEN: 'test-wa-bday-token',
      WHATSAPP_PHONE_NUMBER_ID: '9988776655',
    };
    let fetchCalls = 0;
    const okFetch = async () => {
      fetchCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({ messages: [{ id: `wamid.bday.manual.${fetchCalls}` }] }),
      };
    };

    const ownerUser = store.users.find((u) => u.gymId === 'gym-meridian' && u.role === 'GYM_OWNER')!;
    const ownerActor = {
      id: ownerUser.id,
      name: ownerUser.name,
      email: ownerUser.email,
      role: ownerUser.role,
      gymId: ownerUser.gymId,
      memberId: ownerUser.memberId,
      staffRoleLabel: null,
      permissions: [],
    };
    const sentManual = await store.executeManualWhatsAppSend({
      gymId: 'gym-meridian',
      memberIds: [meeraId],
      messageType: 'BIRTHDAY_WISH',
      customBirthdayMessage: customTemplate,
      confirmed: true,
      idempotencyKey: 'bday-sent-test-1',
      actor: ownerActor,
      env: configuredEnv,
      fetchImpl: okFetch,
    });
    assert.equal(sentManual.ok, true);
    if (sentManual.ok) {
      assert.equal(sentManual.sentCount, 1);
      assert.equal(sentManual.creditsDeducted, 5);
    }
    assert.equal(wallet.balanceCredits, 15);
    assert.equal(fetchCalls, 1);

    // Duplicate send in the same year MUST be prevented (returns 409, 0 extra fetch calls, 0 extra credits)
    const dupSendResult = await store.executeManualWhatsAppSend({
      gymId: 'gym-meridian',
      memberIds: [meeraId],
      messageType: 'BIRTHDAY_WISH',
      customBirthdayMessage: customTemplate,
      confirmed: true,
      idempotencyKey: 'bday-sent-duplicate-click-2',
      actor: ownerActor,
      env: configuredEnv,
      fetchImpl: okFetch,
    });
    assert.equal(dupSendResult.ok, false);
    if (!dupSendResult.ok) {
      assert.equal(dupSendResult.statusCode, 409);
    }
    assert.equal(fetchCalls, 1, 'Duplicate birthday send must never hit WhatsApp API again');
    assert.equal(wallet.balanceCredits, 15, 'Duplicate birthday send must deduct 0 extra credits');

    // Preview also marks already-sent birthday member as excluded
    const dupPreview = await apiJson('/api/gym/gym-meridian/whatsapp/manual/preview', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        memberIds: [meeraId],
        messageType: 'BIRTHDAY_WISH',
      },
    });
    assert.equal(dupPreview.status, 200);
    assert.equal(dupPreview.data.validCount, 0);
    assert.equal(dupPreview.data.invalidOrOptedOutCount, 1);
    assert.match(
      String((dupPreview.data.recipients as Array<{ exclusionReason?: string }>)[0].exclusionReason),
      new RegExp(`already sent for ${currentYear}`, 'i')
    );

    // Dashboard now reflects SENT status and preserves birthdayHistory for Meridian (and Gym B remains unaffected)
    const dashAfterSent = await apiJson('/api/gym/gym-meridian/dashboard', {
      token: ownerMeridianToken,
    });
    assert.equal(dashAfterSent.status, 200);
    const meeraAfter = (
      dashAfterSent.data.todayBirthdays as Array<{
        memberId: string;
        birthdayWishStatus: string;
      }>
    ).find((b) => b.memberId === meeraId);
    assert.equal(meeraAfter?.birthdayWishStatus, 'SENT');
    const histAfter = dashAfterSent.data.birthdayHistory as Array<{
      memberId: string;
      status: string;
    }>;
    assert.ok(histAfter.some((h) => h.memberId === meeraId && h.status === 'SENT'));

    // 8. Existing reminder workflows (e.g. EXPIRY_REMINDER / PAYMENT_DUE_REMINDER) continue working cleanly
    const existingFlowPreview = await apiJson('/api/gym/gym-meridian/whatsapp/manual/preview', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        memberIds: [rohanId],
        messageType: 'EXPIRY_REMINDER',
      },
    });
    assert.equal(existingFlowPreview.status, 200);
    assert.equal(existingFlowPreview.data.validCount, 1);
    assert.equal(existingFlowPreview.data.messageType, 'EXPIRY_REMINDER');
    assert.ok(gymFoundry.id === 'gym-foundry');
  });

  it('Help & Support ticket workflow: Technical Issue, Billing & Payment, duplicate payment refund, validation, JSON error format, server-side identity binding, owner history, Super Admin Help Desk reply/status, tenant isolation, and duplicate prevention', async () => {
    const ownerMeridianToken = await loginDemo('owner-meridian');
    const ownerFoundryToken = await loginDemo('owner-foundry');
    const superAdminToken = await loginDemo('super-admin');

    const meridianOwner = store.users.find(
      (u) => u.gymId === 'gym-meridian' && u.role === 'GYM_OWNER'
    )!;
    const meridianGym = store.gyms.find((g) => g.id === 'gym-meridian')!;

    // 1. Malformed / double-stringified JSON payload returns structured 400 JSON (never opaque HTML)
    const malformedRes = await fetch(
      `${baseUrl}/api/gym/gym-meridian/support/tickets`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerMeridianToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(
          JSON.stringify({
            category: 'TECHNICAL_ISSUE',
            subject: 'Twice payment done',
            description: 'I made a payment twice and want refund ASAP',
          })
        ),
      }
    );
    assert.equal(malformedRes.status, 400);
    const malformedJson = (await malformedRes.json()) as {
      error?: string;
      code?: string;
    };
    assert.equal(malformedJson.code, 'INVALID_JSON_PAYLOAD');
    assert.ok(
      typeof malformedJson.error === 'string' && malformedJson.error.length > 0
    );

    // 2. Required-field validation works with clear actionable error messages
    const missingCat = await apiJson('/api/gym/gym-meridian/support/tickets', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        category: '',
        subject: 'Valid subject',
        description: 'Valid detailed description',
      },
    });
    assert.equal(missingCat.status, 400);
    assert.match(String(missingCat.data.error), /valid support category/i);

    const shortSubject = await apiJson('/api/gym/gym-meridian/support/tickets', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        category: 'TECHNICAL_ISSUE',
        subject: 'Hi',
        description: 'Valid detailed description',
      },
    });
    assert.equal(shortSubject.status, 400);
    assert.match(String(shortSubject.data.error), /subject must be between/i);

    const shortDesc = await apiJson('/api/gym/gym-meridian/support/tickets', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        category: 'TECHNICAL_ISSUE',
        subject: 'Twice payment done',
        description: 'Hi',
      },
    });
    assert.equal(shortDesc.status, 400);
    assert.match(String(shortDesc.data.error), /description must be between/i);

    // 3. Submit exact Technical Issue + duplicate payment refund ticket (attempting client-side identity spoofing is ignored)
    const techKey = `sup-tech-dup-pay-${Date.now()}`;
    const techRes = await apiJson('/api/gym/gym-meridian/support/tickets', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        category: 'TECHNICAL_ISSUE',
        subject: 'Twice payment done',
        description: 'I made a payment twice and want refund ASAP',
        idempotencyKey: techKey,
        // Spoofed identity fields MUST be ignored in favor of authenticated server identity
        gymId: 'gym-foundry',
        ownerUserId: 'usr-spoofed',
        ownerName: 'Spoofed Owner',
        role: 'SUPER_ADMIN',
      },
    });
    assert.equal(techRes.status, 201, JSON.stringify(techRes.data));
    assert.equal(techRes.data.duplicate, false);
    const techTicket = techRes.data.ticket as {
      id: string;
      ticketNumber: string;
      gymId: string;
      gymName: string;
      ownerUserId: string;
      ownerName: string;
      category: string;
      subject: string;
      description: string;
      status: string;
      createdAt: string;
      messages: Array<{ senderUserId: string; senderRole: string; body: string }>;
      history: Array<{ type: string; toStatus?: string }>;
    };
    assert.match(techTicket.ticketNumber, /^SUP-\d{4}-\d{6}$/);
    assert.equal(techTicket.gymId, 'gym-meridian');
    assert.equal(techTicket.gymName, meridianGym.name);
    assert.equal(techTicket.ownerUserId, meridianOwner.id);
    assert.equal(techTicket.ownerName, meridianOwner.name);
    assert.equal(techTicket.category, 'TECHNICAL_ISSUE');
    assert.equal(techTicket.status, 'OPEN');
    assert.ok(techTicket.createdAt);
    assert.equal(techTicket.messages.length, 1);
    assert.equal(techTicket.messages[0].senderRole, 'GYM_OWNER');
    assert.equal(techTicket.history[0].type, 'CREATED');

    // 4. Repeated submission (same idempotencyKey AND different key with same payload within 60s) does not create duplicates
    const dupByKeyRes = await apiJson('/api/gym/gym-meridian/support/tickets', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        category: 'TECHNICAL_ISSUE',
        subject: 'Twice payment done',
        description: 'I made a payment twice and want refund ASAP',
        idempotencyKey: techKey,
      },
    });
    assert.equal(dupByKeyRes.status, 200);
    assert.equal(dupByKeyRes.data.duplicate, true);
    assert.equal(
      (dupByKeyRes.data.ticket as { id: string }).id,
      techTicket.id
    );

    const dupByContentRes = await apiJson('/api/gym/gym-meridian/support/tickets', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        category: 'TECHNICAL_ISSUE',
        subject: 'Twice payment done',
        description: 'I made a payment twice and want refund ASAP',
        idempotencyKey: `${techKey}-retry-different-key`,
      },
    });
    assert.equal(dupByContentRes.status, 200);
    assert.equal(dupByContentRes.data.duplicate, true);
    assert.equal(
      (dupByContentRes.data.ticket as { id: string }).id,
      techTicket.id
    );

    // 5. Submit a Billing & Payment ticket (duplicate payment refund request)
    const billingRes = await apiJson('/api/gym/gym-meridian/support/tickets', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        category: 'BILLING_SUBSCRIPTION',
        subject: 'Duplicate subscription charge refund',
        description:
          'Subscription amount was debited twice via UPI; please process refund for the duplicate payment.',
        idempotencyKey: `sup-billing-${Date.now()}`,
      },
    });
    assert.equal(billingRes.status, 201, JSON.stringify(billingRes.data));
    const billingTicket = billingRes.data.ticket as {
      id: string;
      ticketNumber: string;
      category: string;
      status: string;
    };
    assert.equal(billingTicket.category, 'BILLING_SUBSCRIPTION');
    assert.equal(billingTicket.status, 'OPEN');

    // 6. Both tickets appear in the Gym Owner's support history
    const ownerHistoryRes = await apiJson('/api/gym/gym-meridian/support/tickets', {
      token: ownerMeridianToken,
    });
    assert.equal(ownerHistoryRes.status, 200);
    const ownerTickets = ownerHistoryRes.data.tickets as Array<{ id: string }>;
    assert.ok(ownerTickets.some((t) => t.id === techTicket.id));
    assert.ok(ownerTickets.some((t) => t.id === billingTicket.id));

    // 7. Both tickets appear in the Super Admin Help Desk
    const adminQueueRes = await apiJson(
      `/api/platform/support/tickets?search=${encodeURIComponent(techTicket.ticketNumber)}`,
      { token: superAdminToken }
    );
    assert.equal(adminQueueRes.status, 200);
    assert.ok(
      (adminQueueRes.data.tickets as Array<{ id: string }>).some(
        (t) => t.id === techTicket.id
      )
    );

    // 8. Super Admin can reply and update ticket status; invalid status does not mutate messages
    const invalidStatusReply = await apiJson(
      `/api/platform/support/tickets/${techTicket.id}/replies`,
      {
        method: 'POST',
        token: superAdminToken,
        body: {
          body: 'Checking invalid status guard',
          nextStatus: 'NON_EXISTENT_STATUS',
          idempotencyKey: `rep-bad-status-${Date.now()}`,
        },
      }
    );
    assert.equal(invalidStatusReply.status, 400);
    assert.equal(
      store.getSupportTicketById(techTicket.id)!.messages.length,
      1,
      'Invalid nextStatus must not leave a partial reply behind'
    );

    const adminReplyRes = await apiJson(
      `/api/platform/support/tickets/${techTicket.id}/replies`,
      {
        method: 'POST',
        token: superAdminToken,
        body: {
          body: 'We verified your duplicate payment and initiated the refund.',
          nextStatus: 'IN_PROGRESS',
          idempotencyKey: `rep-admin-${Date.now()}`,
        },
      }
    );
    assert.equal(adminReplyRes.status, 201, JSON.stringify(adminReplyRes.data));
    assert.equal(
      (adminReplyRes.data.ticket as { status: string }).status,
      'IN_PROGRESS'
    );

    const resolveRes = await apiJson(
      `/api/platform/support/tickets/${techTicket.id}/status`,
      {
        method: 'PATCH',
        token: superAdminToken,
        body: {
          status: 'RESOLVED',
          assignedToName: 'Billing Desk',
          note: 'Refund processed to source account',
        },
      }
    );
    assert.equal(resolveRes.status, 200, JSON.stringify(resolveRes.data));
    assert.equal(
      (resolveRes.data.ticket as { status: string }).status,
      'RESOLVED'
    );

    // 9. Another gym owner cannot access Meridian's ticket (list, detail, or reply)
    const crossList = await apiJson('/api/gym/gym-meridian/support/tickets', {
      token: ownerFoundryToken,
    });
    assert.equal(crossList.status, 403);

    const crossDetail = await apiJson(
      `/api/gym/gym-foundry/support/tickets/${techTicket.id}`,
      { token: ownerFoundryToken }
    );
    assert.equal(crossDetail.status, 404);

    const crossReply = await apiJson(
      `/api/gym/gym-foundry/support/tickets/${techTicket.id}/replies`,
      {
        method: 'POST',
        token: ownerFoundryToken,
        body: { body: 'Unauthorized reply' },
      }
    );
    assert.equal(crossReply.status, 404);
  });

  it('WhatsApp 5-credit deduction policy: 1 msg=5, 5 msgs=25, 2 msgs to 1 recipient=10, zero-credit skip/cancel/open, duplicate guard, insufficient balance guard, and server-side tamper rejection', async () => {
    const ownerMeridianToken = await loginDemo('owner-meridian');
    const ownerUser = store.users.find(
      (u) => u.gymId === 'gym-meridian' && u.role === 'GYM_OWNER'
    )!;
    const ownerActor = {
      id: ownerUser.id,
      name: ownerUser.name,
      email: ownerUser.email,
      role: ownerUser.role,
      gymId: ownerUser.gymId,
      memberId: ownerUser.memberId,
      staffRoleLabel: null,
      permissions: [],
    };
    const meridianPlan = store.plans.find((p) => p.gymId === 'gym-meridian')!;

    // Seed 5 valid active members + 1 invalid phone member + 1 opted-out member
    const validMemberIds: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const mRes = await apiJson('/api/gym/gym-meridian/members', {
        method: 'POST',
        token: ownerMeridianToken,
        body: {
          name: `Credit Test Member ${i}`,
          email: `credit.test.${i}.${Date.now()}@meridian.in`,
          phone: `+91 98451 1000${i}`,
          gender: 'Other',
          planId: meridianPlan.id,
          paymentMethod: 'UPI',
          amountPaidMinor: meridianPlan.priceMinor,
          whatsappOptIn: true,
        },
      });
      assert.equal(mRes.status, 201, JSON.stringify(mRes.data));
      validMemberIds.push((mRes.data.member as { id: string }).id);
    }

    const invalidPhoneMemberRes = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        name: 'Invalid Phone Member',
        email: `credit.invalid.${Date.now()}@meridian.in`,
        phone: '+91 98451 10099',
        gender: 'Other',
        planId: meridianPlan.id,
        paymentMethod: 'UPI',
        amountPaidMinor: meridianPlan.priceMinor,
        whatsappOptIn: true,
      },
    });
    assert.equal(invalidPhoneMemberRes.status, 201, JSON.stringify(invalidPhoneMemberRes.data));
    const invalidPhoneMemberId = (invalidPhoneMemberRes.data.member as { id: string }).id;
    const storedInvalidMember = store.members.find((m) => m.id === invalidPhoneMemberId)!;
    storedInvalidMember.phone = '123';

    // Seed a clean reconciled wallet starting balance of 100 credits via ledger
    const wallet = store.getOrCreateWhatsAppWallet('gym-meridian');
    const priorTxns = store.whatsappTransactions.filter(
      (t) => t.gymId === 'gym-meridian'
    );
    const priorTxCount = priorTxns.length;
    const currentLedgerSum = priorTxns.reduce((sum, t) => sum + t.creditsDelta, 0);
    const topupDelta = 100 - currentLedgerSum;
    wallet.balanceCredits = 100;
    if (topupDelta !== 0) {
      if (topupDelta > 0) wallet.totalPurchasedCredits += topupDelta;
      store.whatsappTransactions.unshift({
        id: `watx-seed-5cred-${Date.now()}`,
        gymId: 'gym-meridian',
        type: 'CREDITS_ADDED',
        creditsDelta: topupDelta,
        balanceAfter: wallet.balanceCredits,
        packId: 'wa-pack-seed',
        amountMinor: 0,
        note: 'Test seed balance to 100 credits',
        createdBy: 'Test Harness',
        createdAt: new Date().toISOString(),
      });
    }
    assert.equal(wallet.balanceCredits, 100);

    const configuredEnv = {
      WHATSAPP_ACCESS_TOKEN: 'wa-5credit-secret-token',
      WHATSAPP_PHONE_NUMBER_ID: '555666777888',
    };
    let providerCalls = 0;
    const okFetch = async () => {
      providerCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({ messages: [{ id: `wamid.5cred.${providerCalls}` }] }),
      };
    };

    // Scenario 4: Preview / Open WhatsApp (waChatUrl) without confirmation deducts 0 credits
    const previewRes = await apiJson('/api/gym/gym-meridian/whatsapp/manual/preview', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        memberIds: [validMemberIds[0], invalidPhoneMemberId],
        messageType: 'ANNOUNCEMENT_CUSTOM',
        customAnnouncementTitle: 'Gym Update',
        customAnnouncementBody: 'Open till 10 PM tonight.',
      },
    });
    assert.equal(previewRes.status, 200, JSON.stringify(previewRes.data));
    assert.equal(previewRes.data.creditsPerMessage, 5);
    assert.equal(previewRes.data.validCount, 1);
    assert.equal(previewRes.data.invalidOrOptedOutCount, 1);
    assert.equal(previewRes.data.estimatedCredits, 5);
    assert.equal(previewRes.data.availableCredits, 100);
    assert.equal(previewRes.data.remainingCreditsAfter, 95);
    assert.equal(previewRes.data.hasSufficientCredits, true);
    const validPreviewRecipient = (
      previewRes.data.recipients as Array<{ memberId: string; waChatUrl?: string | null }>
    ).find((r) => r.memberId === validMemberIds[0]);
    assert.ok(validPreviewRecipient?.waChatUrl?.startsWith('https://wa.me/'));
    assert.equal(wallet.balanceCredits, 100, 'Preview / Open WhatsApp link must deduct 0 credits');
    assert.equal(providerCalls, 0);

    // Scenario 3a: Cancelled / unconfirmed send (confirmed: false) deducts 0 credits
    const unconfirmedRes = await apiJson('/api/gym/gym-meridian/whatsapp/manual/send', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        memberIds: [validMemberIds[0]],
        messageType: 'ANNOUNCEMENT_CUSTOM',
        customAnnouncementTitle: 'Gym Update',
        customAnnouncementBody: 'Cancelled send',
        confirmed: false,
      },
    });
    assert.equal(unconfirmedRes.status, 400);
    assert.equal(wallet.balanceCredits, 100, 'Unconfirmed send must deduct 0 credits');

    // Scenario 7: Backend rejects tampered client-submitted deduction overrides (HTTP 400, 0 credits deducted)
    const tamperedPayloads: Array<Record<string, unknown>> = [
      { creditsToDeduct: 1 },
      { creditsDeducted: 0 },
      { creditsPerMessage: 2 },
      { creditCost: 1 },
      { deductionAmount: 0 },
      { costPerMessage: 1 },
      { estimatedCredits: 1 },
    ];
    for (const tamper of tamperedPayloads) {
      const tamperRes = await apiJson('/api/gym/gym-meridian/whatsapp/manual/send', {
        method: 'POST',
        token: ownerMeridianToken,
        body: {
          memberIds: [validMemberIds[0]],
          messageType: 'ANNOUNCEMENT_CUSTOM',
          customAnnouncementTitle: 'Tamper Check',
          customAnnouncementBody: 'Should be rejected',
          confirmed: true,
          ...tamper,
        },
      });
      assert.equal(
        tamperRes.status,
        400,
        `Expected HTTP 400 for client tamper payload ${JSON.stringify(tamper)}, got ${tamperRes.status}`
      );
      assert.match(String(tamperRes.data.error), /5 credits per message/i);
    }
    assert.equal(wallet.balanceCredits, 100, 'Tampered requests must deduct 0 credits');

    // Scenario 1: 1 confirmed message (+ 1 skipped invalid phone) deducts exactly 5 credits & writes 1 ledger entry
    const oneMsgKey = `five-cred-one-${Date.now()}`;
    const oneSend = await store.executeManualWhatsAppSend({
      gymId: 'gym-meridian',
      memberIds: [validMemberIds[0], invalidPhoneMemberId],
      messageType: 'ANNOUNCEMENT_CUSTOM',
      customAnnouncementTitle: 'One Recipient Test',
      customAnnouncementBody: 'Single message test',
      confirmed: true,
      idempotencyKey: oneMsgKey,
      actor: ownerActor,
      env: configuredEnv,
      fetchImpl: okFetch,
    });
    assert.equal(oneSend.ok, true);
    if (oneSend.ok) {
      assert.equal(oneSend.sentCount, 1);
      assert.equal(oneSend.excludedCount, 1);
      assert.equal(oneSend.creditsDeducted, 5);
    }
    assert.equal(wallet.balanceCredits, 95);
    assert.equal(providerCalls, 1);

    const oneMsgTx = store.whatsappTransactions.find(
      (t) => t.gymId === 'gym-meridian' && t.memberId === validMemberIds[0] && t.type === 'CONSUMPTION'
    );
    assert.ok(oneMsgTx, 'Ledger entry must record memberId for 1-recipient send');
    assert.equal(oneMsgTx.creditsDelta, -5);
    assert.equal(oneMsgTx.balanceAfter, 95);
    assert.ok(oneMsgTx.messageLogId, 'Ledger entry must link to messageLogId');
    assert.ok(oneMsgTx.createdAt, 'Ledger entry must store timestamp');

    // Scenario 5: Duplicate confirmation with same idempotencyKey does NOT deduct twice
    const txCountAfterOneSend = store.whatsappTransactions.filter(
      (t) => t.gymId === 'gym-meridian'
    ).length;
    const dupOneSend = await store.executeManualWhatsAppSend({
      gymId: 'gym-meridian',
      memberIds: [validMemberIds[0]],
      messageType: 'ANNOUNCEMENT_CUSTOM',
      customAnnouncementTitle: 'One Recipient Test',
      customAnnouncementBody: 'Single message test',
      confirmed: true,
      idempotencyKey: oneMsgKey,
      actor: ownerActor,
      env: configuredEnv,
      fetchImpl: okFetch,
    });
    assert.equal(dupOneSend.ok, true);
    assert.equal(providerCalls, 1, 'Duplicate confirmation must not invoke provider twice');
    assert.equal(wallet.balanceCredits, 95, 'Duplicate confirmation must deduct 0 extra credits');
    assert.equal(
      store.whatsappTransactions.filter((t) => t.gymId === 'gym-meridian').length,
      txCountAfterOneSend,
      'Duplicate confirmation must not create a second ledger entry'
    );

    // Scenario 2a: 1 recipient receiving a 2nd separate confirmed message deducts another 5 credits (total 10 for 2 messages)
    const secondMsgToSame = await store.executeManualWhatsAppSend({
      gymId: 'gym-meridian',
      memberIds: [validMemberIds[0]],
      messageType: 'ANNOUNCEMENT_CUSTOM',
      customAnnouncementTitle: 'Second Message Same Recipient',
      customAnnouncementBody: 'Follow-up update',
      confirmed: true,
      idempotencyKey: `five-cred-second-${Date.now()}`,
      actor: ownerActor,
      env: configuredEnv,
      fetchImpl: okFetch,
    });
    assert.equal(secondMsgToSame.ok, true);
    if (secondMsgToSame.ok) {
      assert.equal(secondMsgToSame.sentCount, 1);
      assert.equal(secondMsgToSame.creditsDeducted, 5);
    }
    assert.equal(wallet.balanceCredits, 90);
    assert.equal(providerCalls, 2);

    // Scenario 2b: 5 confirmed recipient messages deduct exactly 25 credits (5 distinct ledger entries)
    const beforeFiveTxIds = new Set(
      store.whatsappTransactions
        .filter((t) => t.gymId === 'gym-meridian')
        .map((t) => t.id)
    );
    const fiveSend = await store.executeManualWhatsAppSend({
      gymId: 'gym-meridian',
      memberIds: validMemberIds,
      messageType: 'ANNOUNCEMENT_CUSTOM',
      customAnnouncementTitle: 'Five Recipients Batch',
      customAnnouncementBody: 'Batch of five messages',
      confirmed: true,
      idempotencyKey: `five-cred-batch-${Date.now()}`,
      actor: ownerActor,
      env: configuredEnv,
      fetchImpl: okFetch,
    });
    assert.equal(fiveSend.ok, true);
    if (fiveSend.ok) {
      assert.equal(fiveSend.sentCount, 5);
      assert.equal(fiveSend.creditsDeducted, 25);
    }
    assert.equal(wallet.balanceCredits, 65);
    assert.equal(providerCalls, 7);

    const newFiveTxns = store.whatsappTransactions.filter(
      (t) => t.gymId === 'gym-meridian' && !beforeFiveTxIds.has(t.id)
    );
    assert.equal(newFiveTxns.length, 5, 'Must create one ledger entry per confirmed recipient message');
    for (const tx of newFiveTxns) {
      assert.equal(tx.creditsDelta, -5);
      assert.ok(tx.memberId && validMemberIds.includes(tx.memberId));
      assert.ok(tx.messageLogId);
      assert.ok(tx.createdAt);
    }

    // Scenario 3b: Failed provider delivery deducts 0 credits
    const failingFetch = async () => ({
      ok: false,
      status: 500,
      json: async () => ({ error: { code: 500, message: 'Temporary Meta outage' } }),
    });
    const failedSend = await store.executeManualWhatsAppSend({
      gymId: 'gym-meridian',
      memberIds: [validMemberIds[1]],
      messageType: 'ANNOUNCEMENT_CUSTOM',
      customAnnouncementTitle: 'Failed Delivery Test',
      customAnnouncementBody: 'Should deduct zero credits',
      confirmed: true,
      idempotencyKey: `five-cred-fail-${Date.now()}`,
      actor: ownerActor,
      env: configuredEnv,
      fetchImpl: failingFetch,
    });
    assert.equal(failedSend.ok, true);
    if (failedSend.ok) {
      assert.equal(failedSend.sentCount, 0);
      assert.equal(failedSend.failedCount, 1);
      assert.equal(failedSend.creditsDeducted, 0);
    }
    assert.equal(wallet.balanceCredits, 65, 'Failed messages must deduct 0 credits');

    // Scenario 6: Insufficient balance (< 5 credits for 1 recipient AND 20 credits for 5 recipients requiring 25)
    // Bring wallet to 20 via a clean adjustment entry
    const adjTo20 = 20 - wallet.balanceCredits;
    wallet.balanceCredits = 20;
    store.whatsappTransactions.unshift({
      id: `watx-adj-20-${Date.now()}`,
      gymId: 'gym-meridian',
      type: 'ADJUSTMENT',
      creditsDelta: adjTo20,
      balanceAfter: 20,
      packId: null,
      amountMinor: 0,
      note: 'Adjust wallet to 20 for insufficient batch test',
      createdBy: 'Test Harness',
      createdAt: new Date().toISOString(),
    });

    const insufficientBatch = await store.executeManualWhatsAppSend({
      gymId: 'gym-meridian',
      memberIds: validMemberIds, // 5 recipients -> 25 credits required, only 20 available
      messageType: 'ANNOUNCEMENT_CUSTOM',
      customAnnouncementTitle: 'Insufficient Batch',
      customAnnouncementBody: 'Should block before sending',
      confirmed: true,
      idempotencyKey: `five-cred-insuff-batch-${Date.now()}`,
      actor: ownerActor,
      env: configuredEnv,
      fetchImpl: okFetch,
    });
    assert.equal(insufficientBatch.ok, false);
    if (!insufficientBatch.ok) {
      assert.equal(insufficientBatch.statusCode, 400);
      assert.match(insufficientBatch.error, /25 credits.*5 credits per message/i);
    }
    assert.equal(wallet.balanceCredits, 20, 'Insufficient batch must leave balance unchanged');
    assert.equal(providerCalls, 7, 'Insufficient batch must not call WhatsApp provider');

    // Bring wallet to 4 (< 5 credits) -> cannot send even 1 message, balance never goes negative
    wallet.balanceCredits = 4;
    store.whatsappTransactions.unshift({
      id: `watx-adj-4-${Date.now()}`,
      gymId: 'gym-meridian',
      type: 'ADJUSTMENT',
      creditsDelta: -16,
      balanceAfter: 4,
      packId: null,
      amountMinor: 0,
      note: 'Adjust wallet to 4 for < 5 credits test',
      createdBy: 'Test Harness',
      createdAt: new Date().toISOString(),
    });

    const insufficientSingle = await store.executeManualWhatsAppSend({
      gymId: 'gym-meridian',
      memberIds: [validMemberIds[0]],
      messageType: 'ANNOUNCEMENT_CUSTOM',
      customAnnouncementTitle: 'Below 5 Credits',
      customAnnouncementBody: 'Should block sending',
      confirmed: true,
      idempotencyKey: `five-cred-insuff-one-${Date.now()}`,
      actor: ownerActor,
      env: configuredEnv,
      fetchImpl: okFetch,
    });
    assert.equal(insufficientSingle.ok, false);
    if (!insufficientSingle.ok) {
      assert.equal(insufficientSingle.statusCode, 400);
      assert.match(insufficientSingle.error, /5 credits/i);
    }
    assert.equal(wallet.balanceCredits, 4, 'Wallet balance must never become negative');
    assert.equal(providerCalls, 7);

    // Verify overview reports creditsPerMessage = 5, wallet reconciled, and existing history preserved
    const overviewRes = await apiJson('/api/gym/gym-meridian/whatsapp', {
      token: ownerMeridianToken,
    });
    assert.equal(overviewRes.status, 200);
    assert.equal(overviewRes.data.creditsPerMessage, 5);
    assert.equal(
      (overviewRes.data.reconciliation as { isReconciled: boolean }).isReconciled,
      true,
      'Wallet balance must stay 100% reconciled with ledger'
    );
    assert.ok(
      (overviewRes.data.transactions as unknown[]).length > priorTxCount,
      'Historical wallet transactions must be preserved'
    );
  });

  it('centralises Gym Owner requests (WhatsApp credits, plan switches, support tickets) in Super Admin Action Centre with Ignore/Restore, live sync, audit logs, and strict RBAC', async () => {
    const superAdminToken = await loginDemo('super-admin');
    const ownerMeridianToken = await loginDemo('owner-meridian');
    const ownerFoundryToken = await loginDemo('owner-foundry');
    const staffMeridianToken = await loginDemo('staff-meridian');
    const memberMeridianToken = await loginDemo('member-marcus');

    // Clear any pre-existing active plan change requests for gym-foundry so creation is deterministic
    store.saasPlanChangeRequests = store.saasPlanChangeRequests.filter(
      (r) => r.gymId !== 'gym-foundry'
    );

    // 1. Gym Owner submits a WhatsApp Credit Purchase requiring Admin verification (₹499 pack)
    const waPurchaseRes = await apiJson(
      '/api/gym/gym-meridian/whatsapp/credits/purchase',
      {
        method: 'POST',
        token: ownerMeridianToken,
        body: {
          packId: 'wa-pack-1000',
          paymentReference: `UTR-AC-WA-${Date.now()}`,
          idempotencyKey: `ac-wa-${Date.now()}`,
        },
      }
    );
    assert.equal(waPurchaseRes.status, 201, `WhatsApp purchase failed: ${JSON.stringify(waPurchaseRes.data)}`);
    const waPurchase = waPurchaseRes.data.purchase as {
      id: string;
      status: string;
      credits: number;
      amountMinor: number;
      paymentReference: string;
    };
    assert.equal(waPurchase.status, 'PENDING_VERIFICATION');

    // 2. Gym Owner submits a Plan Switch Request (Foundry requests upgrade to Enterprise or Growth Yearly)
    const plansRes = await apiJson('/api/platform/dashboard', {
      token: superAdminToken,
    });
    assert.equal(plansRes.status, 200);
    const saasPlans = plansRes.data.saasPlans as Array<{
      id: string;
      code: string;
      name: string;
      isCustomEnterprise?: boolean;
    }>;
    const targetPlan =
      saasPlans.find((p) => p.code === 'PRO' && !p.isCustomEnterprise) ??
      saasPlans.find((p) => p.code === 'GROWTH' && !p.isCustomEnterprise) ??
      saasPlans.find((p) => !p.isCustomEnterprise);
    assert.ok(targetPlan, 'Expected non-enterprise SaaS plan to exist');

    const planReqRes = await apiJson(
      '/api/gym/gym-foundry/plan-change-requests',
      {
        method: 'POST',
        token: ownerFoundryToken,
        body: {
          targetPlanId: targetPlan.id,
          billingInterval: 'YEARLY',
          transactionReference: `UTR-AC-PLAN-${Date.now()}`,
          paymentMethod: 'UPI',
          notes: 'Upgrading to yearly plan from Action Centre test',
          confirmExplicit: true,
        },
      }
    );
    assert.equal(planReqRes.status, 201, `Plan switch failed: ${JSON.stringify(planReqRes.data)}`);
    const planReq = planReqRes.data.request as {
      id: string;
      requestNumber: string;
      status: string;
    };

    // 3. Gym Owner submits a Support Ticket
    const ticketRes = await apiJson('/api/gym/gym-meridian/support/tickets', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        category: 'TECHNICAL_ISSUE',
        subject: 'Double charge check for monthly billing',
        description: 'Please verify our invoice settlement reference.',
        idempotencyKey: `ac-tkt-${Date.now()}`,
      },
    });
    assert.equal(ticketRes.status, 201, `Support ticket failed: ${JSON.stringify(ticketRes.data)}`);
    const createdTicket = ticketRes.data.ticket as {
      id: string;
      ticketNumber: string;
      status: string;
    };

    // 4. Super Admin dashboard returns all 3 requests cleanly separated from existing subscription/billing alerts
    const dashRes1 = await apiJson('/api/platform/dashboard', {
      token: superAdminToken,
    });
    assert.equal(dashRes1.status, 200);
    const ownerRequests1 = dashRes1.data.ownerRequests as Array<{
      id: string;
      requestId: string;
      requestType: string;
      typeLabel: string;
      gymId: string;
      gymCode: string;
      gymName: string;
      ownerName: string;
      ownerPhone: string | null;
      actionLabel: string;
      targetSection: string;
      details: Record<string, unknown>;
    }>;
    const summary1 = dashRes1.data.ownerRequestSummary as {
      pendingWhatsAppCreditRequests: number;
      pendingPlanSwitchRequests: number;
      openSupportTickets: number;
      unresolvedTotal: number;
      ignoredRequestsCount: number;
    };
    const billingAlerts1 = dashRes1.data.actionItems as Array<{ id: string }>;

    const foundWa = ownerRequests1.find(
      (r) =>
        r.requestType === 'WHATSAPP_CREDIT_REQUEST' &&
        r.requestId === waPurchase.id
    );
    const foundPlan = ownerRequests1.find(
      (r) =>
        r.requestType === 'PLAN_SWITCH_REQUEST' && r.requestId === planReq.id
    );
    const foundTicket = ownerRequests1.find(
      (r) =>
        r.requestType === 'SUPPORT_TICKET' && r.requestId === createdTicket.id
    );

    assert.ok(foundWa, 'WhatsApp credit request must appear in Action Centre');
    assert.equal(foundWa.typeLabel, 'New WhatsApp Credit Request');
    assert.equal(foundWa.actionLabel, 'Review Request');
    assert.equal(foundWa.targetSection, 'revenue');
    assert.ok(foundWa.gymCode, 'WhatsApp credit request must include Gym ID');
    assert.equal(foundWa.details.credits, waPurchase.credits);
    assert.equal(foundWa.details.paymentReference, waPurchase.paymentReference);

    assert.ok(foundPlan, 'Plan switch request must appear in Action Centre');
    assert.equal(foundPlan.typeLabel, 'New Plan Switch Request');
    assert.equal(foundPlan.actionLabel, 'Review Request');
    assert.equal(foundPlan.targetSection, 'plans');
    assert.equal(foundPlan.details.requestNumber, planReq.requestNumber);

    assert.ok(foundTicket, 'Support ticket must appear in Action Centre');
    assert.equal(foundTicket.typeLabel, 'New Support Ticket');
    assert.equal(foundTicket.actionLabel, 'View Ticket');
    assert.equal(foundTicket.targetSection, 'support');
    assert.equal(foundTicket.details.ticketNumber, createdTicket.ticketNumber);

    // Ensure zero mixing with existing subscription/billing alerts & zero duplicates
    assert.equal(
      billingAlerts1.some(
        (a) =>
          a.id === foundWa.id ||
          a.id === foundPlan.id ||
          a.id === foundTicket.id
      ),
      false,
      'Owner requests must never be mixed into existing subscription/billing actionItems'
    );
    assert.equal(
      new Set(ownerRequests1.map((r) => r.id)).size,
      ownerRequests1.length,
      'Owner requests must never contain duplicates'
    );
    assert.ok(summary1.pendingWhatsAppCreditRequests >= 1);
    assert.ok(summary1.pendingPlanSwitchRequests >= 1);
    assert.ok(summary1.openSupportTickets >= 1);
    assert.equal(summary1.unresolvedTotal, ownerRequests1.length);

    // 5. Direct Support Ticket deep-link endpoint loads the exact ticket regardless of pagination
    const directTicketRes = await apiJson(
      `/api/platform/support/tickets/${encodeURIComponent(createdTicket.id)}`,
      { token: superAdminToken }
    );
    assert.equal(directTicketRes.status, 200);
    assert.equal(
      (directTicketRes.data.ticket as { id: string }).id,
      createdTicket.id
    );

    // 6. Security & RBAC: non-Super-Admin roles & unauthenticated callers MUST be blocked from ignore/restore/dashboard
    for (const [label, tok, expectedStatus] of [
      ['unauthenticated', undefined, 401],
      ['gym-owner', ownerMeridianToken, 403],
      ['gym-staff', staffMeridianToken, 403],
      ['gym-member', memberMeridianToken, 403],
    ] as const) {
      const denyIgnore = await apiJson(
        '/api/platform/action-center/requests/ignore',
        {
          method: 'POST',
          token: tok,
          body: {
            requestType: 'SUPPORT_TICKET',
            requestId: createdTicket.id,
          },
        }
      );
      assert.equal(
        denyIgnore.status,
        expectedStatus,
        `${label} must receive ${expectedStatus} on ignore endpoint`
      );
      const denyRestore = await apiJson(
        '/api/platform/action-center/requests/restore',
        {
          method: 'POST',
          token: tok,
          body: {
            requestType: 'SUPPORT_TICKET',
            requestId: createdTicket.id,
          },
        }
      );
      assert.equal(
        denyRestore.status,
        expectedStatus,
        `${label} must receive ${expectedStatus} on restore endpoint`
      );
    }

    // Invalid requestType & non-existent requestId rejected cleanly
    const badTypeRes = await apiJson(
      '/api/platform/action-center/requests/ignore',
      {
        method: 'POST',
        token: superAdminToken,
        body: { requestType: 'INVALID_TYPE', requestId: createdTicket.id },
      }
    );
    assert.equal(badTypeRes.status, 400);

    const missingIdRes = await apiJson(
      '/api/platform/action-center/requests/ignore',
      {
        method: 'POST',
        token: superAdminToken,
        body: { requestType: 'SUPPORT_TICKET', requestId: 'does-not-exist-999' },
      }
    );
    assert.equal(missingIdRes.status, 404);

    // 7. Ignore Action Centre card: removes from active list, NEVER mutates/deletes original request, records audit + ignored history
    const ignoreRes = await apiJson(
      '/api/platform/action-center/requests/ignore',
      {
        method: 'POST',
        token: superAdminToken,
        body: {
          requestType: 'WHATSAPP_CREDIT_REQUEST',
          requestId: waPurchase.id,
          note: 'Bank statement settlement check pending',
          // Client-spoofed fields must be ignored completely
          status: 'REJECTED',
          gymId: 'gym-foundry',
        },
      }
    );
    assert.equal(ignoreRes.status, 200);
    assert.equal(ignoreRes.data.alreadyIgnored, false);
    const ignoredRec = ignoreRes.data.ignored as {
      gymId: string;
      ignoredByUserId: string;
      ignoredByName: string;
      ignoredAt: string;
      note: string;
    };
    assert.equal(ignoredRec.gymId, 'gym-meridian', 'Server must derive gymId from real record, not client body');
    assert.equal(ignoredRec.note, 'Bank statement settlement check pending');
    assert.ok(ignoredRec.ignoredByUserId && ignoredRec.ignoredByName && ignoredRec.ignoredAt);

    // Original WhatsApp credit purchase must still exist and remain PENDING_VERIFICATION
    const rawPurchaseCheck = store.whatsappCreditPurchases.find(
      (p) => p.id === waPurchase.id
    );
    assert.ok(rawPurchaseCheck, 'Ignoring must never delete the original purchase');
    assert.equal(
      rawPurchaseCheck.status,
      'PENDING_VERIFICATION',
      'Ignoring must never approve, reject, or mutate the original purchase'
    );

    // Dashboard active list hides it, Ignored History shows it
    const dashAfterIgnore = await apiJson('/api/platform/dashboard', {
      token: superAdminToken,
    });
    const activeAfterIgnore = dashAfterIgnore.data.ownerRequests as Array<{
      requestId: string;
    }>;
    const ignoredAfterIgnore = dashAfterIgnore.data
      .ignoredOwnerRequests as Array<{
      requestId: string;
      ignoredByName: string;
      ignoreNote: string | null;
    }>;
    assert.equal(
      activeAfterIgnore.some((r) => r.requestId === waPurchase.id),
      false,
      'Ignored request must be hidden from active Action Centre list'
    );
    const inIgnoredHistory = ignoredAfterIgnore.find(
      (r) => r.requestId === waPurchase.id
    );
    assert.ok(inIgnoredHistory, 'Ignored request must appear in Ignored History');
    assert.equal(inIgnoredHistory.ignoreNote, 'Bank statement settlement check pending');

    // Audit log must record ACTION_CENTER_REQUEST_IGNORED
    assert.ok(
      store.auditLogs.some(
        (log) =>
          log.action === 'ACTION_CENTER_REQUEST_IGNORED' &&
          log.targetId === waPurchase.id
      ),
      'Ignoring must write an audit log entry'
    );

    // 8. Restore ignored request back to Action Centre + verify audit log
    const restoreRes = await apiJson(
      '/api/platform/action-center/requests/restore',
      {
        method: 'POST',
        token: superAdminToken,
        body: {
          requestType: 'WHATSAPP_CREDIT_REQUEST',
          requestId: waPurchase.id,
        },
      }
    );
    assert.equal(restoreRes.status, 200);
    assert.ok(
      store.auditLogs.some(
        (log) =>
          log.action === 'ACTION_CENTER_REQUEST_RESTORED' &&
          log.targetId === waPurchase.id
      ),
      'Restoring must write an audit log entry'
    );

    const dashAfterRestore = await apiJson('/api/platform/dashboard', {
      token: superAdminToken,
    });
    assert.equal(
      (dashAfterRestore.data.ownerRequests as Array<{ requestId: string }>).some(
        (r) => r.requestId === waPurchase.id
      ),
      true,
      'Restored request must reappear in active Action Centre'
    );

    // 9. Lifecycle synchronization: resolving each request removes it automatically from active Action Centre
    const verifyWaRes = await apiJson(
      `/api/platform/whatsapp/credit-purchases/${encodeURIComponent(waPurchase.id)}/verify`,
      { method: 'POST', token: superAdminToken, body: {} }
    );
    assert.equal(verifyWaRes.status, 200);

    const rejectPlanRes = await apiJson(
      `/api/platform/plan-change-requests/${encodeURIComponent(planReq.id)}/reject`,
      {
        method: 'POST',
        token: superAdminToken,
        body: { reason: 'Testing Action Centre removal upon rejection' },
      }
    );
    assert.equal(rejectPlanRes.status, 200);

    const resolveTicketRes = await apiJson(
      `/api/platform/support/tickets/${encodeURIComponent(createdTicket.id)}/status`,
      {
        method: 'PATCH',
        token: superAdminToken,
        body: { status: 'RESOLVED', note: 'Verified and settled.' },
      }
    );
    assert.equal(resolveTicketRes.status, 200);

    const dashAfterResolve = await apiJson('/api/platform/dashboard', {
      token: superAdminToken,
    });
    const activeAfterResolve = dashAfterResolve.data.ownerRequests as Array<{
      requestId: string;
    }>;
    assert.equal(
      activeAfterResolve.some((r) => r.requestId === waPurchase.id),
      false,
      'Verified WhatsApp credit request must leave active Action Centre'
    );
    assert.equal(
      activeAfterResolve.some((r) => r.requestId === planReq.id),
      false,
      'Rejected plan switch request must leave active Action Centre'
    );
    assert.equal(
      activeAfterResolve.some((r) => r.requestId === createdTicket.id),
      false,
      'Resolved support ticket must leave active Action Centre'
    );
  });

  it('supports three-step member creation (Paid full/partial/zero & custom Trial), automatic GYMNAME-001 Member IDs with concurrency & non-reuse, Member Details API, and all six Owner Dashboard charts', async () => {
    const superAdminToken = await loginDemo('super-admin');
    const ownerMeridianToken = await loginDemo('owner-meridian');

    // 0. Existing seeded Member IDs must remain untouched
    const seededMarcus = store.members.find((m) => m.id === 'mem-marcus');
    assert.ok(seededMarcus, 'Seeded member must exist');
    const originalSeededCode = seededMarcus.memberCode;
    assert.equal(originalSeededCode.startsWith('GYM-2026-'), true);

    // 1. Provision two fresh gyms: "GymRox" (7-day SaaS trial) and "Freak Gym"
    const gymRoxRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'GymRox',
        ownerName: 'Wazid Khan',
        ownerPhone: '+91 98450 99101',
        ownerEmail: 'wazid@gymrox.test',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        address: '12 MG Road, Bengaluru',
        planId: 'plan-pro',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
      },
    });
    assert.equal(gymRoxRes.status, 201, `GymRox creation failed: ${gymRoxRes.text}`);
    const gymRox = gymRoxRes.data.gym as { id: string };
    const gymRoxSubBefore = store.saasSubscriptions.find((s) => s.gymId === gymRox.id);
    const gymRoxTrialEndDateBefore = gymRoxSubBefore?.endDateIso ?? null;
    const gymRoxTrialDurationBefore = gymRoxSubBefore?.trialDurationDays ?? null;

    const freakGymRes = await apiJson('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Freak Gym',
        ownerName: 'Kabir Verma',
        ownerPhone: '+91 98450 99102',
        ownerEmail: 'kabir@freakgym.test',
        city: 'Mumbai',
        state: 'Maharashtra',
        country: 'India',
        address: '88 Bandra West, Mumbai',
        planId: 'plan-pro',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
      },
    });
    assert.equal(freakGymRes.status, 201, `Freak Gym creation failed: ${freakGymRes.text}`);
    const freakGym = freakGymRes.data.gym as { id: string };

    // Create a paid plan on GymRox (₹3,000 = 300,000 minor) and Freak Gym (₹2,000 = 200,000 minor)
    const roxPlanRes = await apiJson(`/api/gym/${gymRox.id}/plans`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Monthly Elite',
        description: 'Full access',
        durationType: 'MONTHLY',
        durationValue: 1,
        priceMinor: 300000,
        taxable: false,
        features: ['Gym Floor', 'Locker'],
      },
    });
    assert.equal(roxPlanRes.status, 201, `Rox plan creation failed: ${roxPlanRes.text}`);
    const roxPlan = roxPlanRes.data.plan as { id: string };

    const freakPlanRes = await apiJson(`/api/gym/${freakGym.id}/plans`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Standard Monthly',
        description: 'All equipment',
        durationType: 'MONTHLY',
        durationValue: 1,
        priceMinor: 200000,
        taxable: false,
        features: ['Gym Floor'],
      },
    });
    assert.equal(freakPlanRes.status, 201, `Freak plan creation failed: ${freakPlanRes.text}`);
    const freakPlan = freakPlanRes.data.plan as { id: string };

    const gymRoxRecord = store.gyms.find((g) => g.id === gymRox.id)!;
    const todayIso = getGymLocalDateIso(new Date(), gymRoxRecord.settings.timezone);

    // 2. Step 1/2/3 Validation failures must NOT consume a Member ID sequence number
    const overpayRes = await apiJson(`/api/gym/${gymRox.id}/members`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Overpay Test',
        phone: '+91 98765 00001',
        onboardingMode: 'PAID',
        planId: roxPlan.id,
        startDate: todayIso,
        initialPaymentMinor: 400000, // exceeds 300,000
        paymentMethod: 'UPI',
      },
    });
    assert.equal(overpayRes.status, 400, 'Overpayment must be rejected with 400');

    const negativePayRes = await apiJson(`/api/gym/${gymRox.id}/members`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Negative Pay Test',
        phone: '+91 98765 00002',
        onboardingMode: 'PAID',
        planId: roxPlan.id,
        startDate: todayIso,
        initialPaymentMinor: -5000,
        paymentMethod: 'CASH',
      },
    });
    assert.equal(negativePayRes.status, 400, 'Negative payment must be rejected with 400');

    const invalidTrialRes = await apiJson(`/api/gym/${gymRox.id}/members`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Bad Trial Days',
        phone: '+91 98765 00003',
        onboardingMode: 'TRIAL',
        planId: roxPlan.id,
        startDate: todayIso,
        trialDays: 0,
      },
    });
    assert.equal(invalidTrialRes.status, 400, 'Zero trial days must be rejected with 400');

    // 3. First valid GymRox member (Paid — Full Payment) must still receive GYMROX-001
    // Also verify backend ignores forged client memberCode and gymId in request body!
    const fullPayRes = await apiJson(`/api/gym/${gymRox.id}/members`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        gymId: 'gym-meridian', // forged, must be ignored
        memberCode: 'HACKED-999', // forged, must be ignored
        name: 'Aarav Sharma',
        phone: '+91 98765 11101',
        email: 'aarav@gymrox.test',
        dateOfBirth: '1995-08-14',
        gender: 'Male',
        address: '44 Indiranagar, Bengaluru',
        emergencyContact: 'Rohan +919876500000',
        notes: 'Morning slot',
        onboardingMode: 'PAID',
        planId: roxPlan.id,
        startDate: todayIso,
        initialPaymentMinor: 300000,
        paymentMethod: 'UPI',
        paymentDate: todayIso,
        transactionReference: 'UTR-ROX-001',
        paymentNotes: 'Paid full at onboarding',
        idempotencyKey: 'idem-gymrox-aarav-1',
      },
    });
    assert.equal(fullPayRes.status, 201, `Full pay onboarding failed: ${fullPayRes.text}`);
    const m1 = fullPayRes.data.member as { id: string; memberCode: string; gymId: string; address?: string };
    const inv1 = fullPayRes.data.invoice as { status: string; balanceDueMinor: number; amountPaidMinor: number };
    const pay1 = fullPayRes.data.payment as { status: string; amountMinor: number; transactionReference: string };
    assert.equal(m1.memberCode, 'GYMROX-001', 'First GymRox member must get GYMROX-001 despite earlier validation failures');
    assert.equal(m1.gymId, gymRox.id, 'gymId must come strictly from route parameter');
    assert.equal(m1.address, '44 Indiranagar, Bengaluru');
    assert.equal(inv1.status, 'PAID');
    assert.equal(inv1.balanceDueMinor, 0);
    assert.equal(pay1.status, 'SUCCESS');
    assert.equal(pay1.amountMinor, 300000);
    assert.equal(pay1.transactionReference, 'UTR-ROX-001');

    // 4. Idempotent retry with same idempotencyKey returns existing member (200) and does NOT burn GYMROX-002
    const retryRes = await apiJson(`/api/gym/${gymRox.id}/members`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Aarav Sharma',
        phone: '+91 98765 11101',
        onboardingMode: 'PAID',
        planId: roxPlan.id,
        startDate: todayIso,
        initialPaymentMinor: 300000,
        paymentMethod: 'UPI',
        idempotencyKey: 'idem-gymrox-aarav-1',
      },
    });
    assert.equal(retryRes.status, 200);
    assert.equal((retryRes.data.member as { id: string }).id, m1.id);
    assert.equal((retryRes.data.member as { memberCode: string }).memberCode, 'GYMROX-001');
    assert.equal(retryRes.data.idempotentReplay, true);

    // 5. Duplicate phone in same gym (without same idempotencyKey) must be rejected & not burn GYMROX-002
    const dupPhoneRes = await apiJson(`/api/gym/${gymRox.id}/members`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Duplicate Phone Person',
        phone: '+91 98765 11101',
        onboardingMode: 'PAID',
        planId: roxPlan.id,
        startDate: todayIso,
        initialPaymentMinor: 0,
      },
    });
    assert.equal(dupPhoneRes.status, 400);

    // 6. Second GymRox member (Paid — Partial Payment) -> GYMROX-002, PARTIALLY_PAID, active (not suspended)
    const partialPayRes = await apiJson(`/api/gym/${gymRox.id}/members`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Diya Nair',
        phone: '+91 98765 11102',
        onboardingMode: 'PAID',
        planId: roxPlan.id,
        startDate: todayIso,
        initialPaymentMinor: 120000, // ₹1,200 paid out of ₹3,000
        paymentMethod: 'CASH',
        paymentDate: todayIso,
      },
    });
    assert.equal(partialPayRes.status, 201);
    const m2 = partialPayRes.data.member as { id: string; memberCode: string };
    const inv2 = partialPayRes.data.invoice as { status: string; amountPaidMinor: number; balanceDueMinor: number };
    assert.equal(m2.memberCode, 'GYMROX-002');
    assert.equal(inv2.status, 'PARTIALLY_PAID');
    assert.equal(inv2.amountPaidMinor, 120000);
    assert.equal(inv2.balanceDueMinor, 180000);

    // 7. Archive/delete GYMROX-002 and verify GYMROX-002 is NEVER reused
    const archiveRes = await apiJson(`/api/gym/${gymRox.id}/members/${m2.id}`, {
      method: 'DELETE',
      token: superAdminToken,
    });
    assert.equal(archiveRes.status, 200);

    // 8. Third GymRox member (Paid — ₹0 Pay Later) -> must receive GYMROX-003 (not GYMROX-002)
    const zeroPayRes = await apiJson(`/api/gym/${gymRox.id}/members`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Rohan Mehta',
        phone: '+91 98765 11103',
        onboardingMode: 'PAID',
        planId: roxPlan.id,
        startDate: todayIso,
        initialPaymentMinor: 0,
      },
    });
    assert.equal(zeroPayRes.status, 201);
    const m3 = zeroPayRes.data.member as { id: string; memberCode: string };
    const inv3 = zeroPayRes.data.invoice as { status: string; amountPaidMinor: number; balanceDueMinor: number };
    assert.equal(m3.memberCode, 'GYMROX-003', 'Deleted Member ID GYMROX-002 must never be reused');
    assert.equal(inv3.status, 'UNPAID');
    assert.equal(inv3.amountPaidMinor, 0);
    assert.equal(inv3.balanceDueMinor, 300000);
    assert.equal(zeroPayRes.data.payment, null);

    // 9. Fourth GymRox member (Custom 14-day Trial Membership) -> GYMROX-004, no invoice, no payment, gym SaaS trial untouched
    const trialMemRes = await apiJson(`/api/gym/${gymRox.id}/members`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Sneha Kulkarni',
        phone: '+91 98765 11104',
        onboardingMode: 'TRIAL',
        planId: roxPlan.id,
        startDate: todayIso,
        trialDays: 14,
      },
    });
    assert.equal(trialMemRes.status, 201, `Trial member failed: ${trialMemRes.text}`);
    const m4 = trialMemRes.data.member as { id: string; memberCode: string };
    const ms4 = trialMemRes.data.membership as { isTrial?: boolean; trialDays?: number | null; endDate: string };
    assert.equal(m4.memberCode, 'GYMROX-004');
    assert.equal(ms4.isTrial, true);
    assert.equal(ms4.trialDays, 14);
    assert.equal(trialMemRes.data.invoice, null, 'Trial membership must not generate an invoice');
    assert.equal(trialMemRes.data.payment, null, 'Trial membership must not generate a payment');
    const gymRoxSubAfter = store.saasSubscriptions.find((s) => s.gymId === gymRox.id);
    assert.equal(
      gymRoxSubAfter?.endDateIso ?? null,
      gymRoxTrialEndDateBefore,
      'Custom member trial days must never alter gym SaaS trial end date'
    );
    assert.equal(
      gymRoxSubAfter?.trialDurationDays ?? null,
      gymRoxTrialDurationBefore,
      'Custom member trial days must never alter gym SaaS 7-day trial duration'
    );

    // Verify Trial member can check in cleanly
    const trialCheckInRes = await apiJson(`/api/gym/${gymRox.id}/attendance/manual`, {
      method: 'POST',
      token: superAdminToken,
      body: { memberId: m4.id, note: 'Trial session check-in' },
    });
    assert.equal(trialCheckInRes.status, 201, `Trial member check-in failed: ${trialCheckInRes.text}`);

    // 10. Freak Gym independent sequence + concurrent creation of 5 members -> FREAKGYM-001..006
    const freakFirstRes = await apiJson(`/api/gym/${freakGym.id}/members`, {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Freak First',
        phone: '+91 98765 22100',
        onboardingMode: 'TRIAL',
        planId: freakPlan.id,
        startDate: todayIso,
        trialDays: 7,
      },
    });
    assert.equal(freakFirstRes.status, 201);
    assert.equal((freakFirstRes.data.member as { memberCode: string }).memberCode, 'FREAKGYM-001');

    const concurrentResults = await Promise.all(
      [1, 2, 3, 4, 5].map((idx) =>
        apiJson(`/api/gym/${freakGym.id}/members`, {
          method: 'POST',
          token: superAdminToken,
          body: {
            name: `Freak Concurrent ${idx}`,
            phone: `+91 98765 2210${idx}`,
            onboardingMode: 'TRIAL',
            planId: freakPlan.id,
            startDate: todayIso,
            trialDays: 5,
          },
        })
      )
    );
    const concurrentCodes = concurrentResults.map((r) => {
      assert.equal(r.status, 201, `Concurrent creation failed: ${r.text}`);
      return (r.data.member as { memberCode: string }).memberCode;
    });
    assert.equal(new Set(concurrentCodes).size, 5, 'All concurrent member creations must receive unique IDs');
    assert.deepEqual(
      [...concurrentCodes].sort(),
      ['FREAKGYM-002', 'FREAKGYM-003', 'FREAKGYM-004', 'FREAKGYM-005', 'FREAKGYM-006']
    );

    // 11. Safe backfill ONLY fills blank memberCode, leaving existing codes completely intact
    const blankMember = {
      id: 'mem-blank-test',
      memberCode: '',
      gymId: gymRox.id,
      userId: null,
      name: 'Legacy Blank ID Member',
      phone: '+919876599999',
      email: '',
      avatarUrl: '',
      gender: 'Unspecified',
      dateOfBirth: '',
      emergencyContact: '',
      dateOfJoining: todayIso,
      accountStatus: 'ACTIVE' as const,
      currentMembershipId: null,
      notes: '',
    };
    store.members.push(blankMember);

    const backfillRes = await apiJson(`/api/gym/${gymRox.id}/members/backfill-ids`, {
      method: 'POST',
      token: superAdminToken,
      body: {},
    });
    assert.equal(backfillRes.status, 200);
    assert.equal(backfillRes.data.updatedCount, 1);
    assert.equal(blankMember.memberCode, 'GYMROX-005');
    // Existing seeded & created IDs remain unchanged
    assert.equal(store.members.find((m) => m.id === 'mem-marcus')?.memberCode, originalSeededCode);
    assert.equal(store.members.find((m) => m.id === m1.id)?.memberCode, 'GYMROX-001');

    // 12. Full Member Details API returns profile, membershipHistory, invoices/payments, attendance 14d trend, and real activityLogs
    const patchRes = await apiJson(`/api/gym/${gymRox.id}/members/${m1.id}`, {
      method: 'PATCH',
      token: superAdminToken,
      body: { address: '99 Koramangala, Bengaluru', gender: 'Male' },
    });
    assert.equal(patchRes.status, 200);

    const detailsRes = await apiJson(`/api/gym/${gymRox.id}/members/${m1.id}/details`, {
      token: superAdminToken,
    });
    assert.equal(detailsRes.status, 200);
    const details = detailsRes.data as {
      member: { memberCode: string; address?: string };
      membershipHistory: Array<{ id: string }>;
      invoices: Array<{ invoiceNumber: string }>;
      payments: Array<{ receiptNumber: string }>;
      attendance: { dailyTrend14d: Array<{ dateIso: string; count: number }> };
      activityLogs: Array<{ action: string }>;
    };
    assert.equal(details.member.memberCode, 'GYMROX-001');
    assert.equal(details.member.address, '99 Koramangala, Bengaluru');
    assert.equal(details.membershipHistory.length, 1);
    assert.equal(details.invoices.length, 1);
    assert.equal(details.payments.length, 1);
    assert.equal(details.attendance.dailyTrend14d.length, 14);
    assert.ok(
      details.activityLogs.some((l) => l.action === 'MEMBER_UPDATED'),
      'Activity logs must include MEMBER_UPDATED'
    );

    // Cross-gym isolation on Member Details API
    const crossGymDetails = await apiJson(
      `/api/gym/${gymRox.id}/members/${m1.id}/details`,
      { token: ownerMeridianToken }
    );
    assert.equal(crossGymDetails.status, 403, 'Meridian owner must not read GymRox member details');

    // 13. Owner Dashboard API with range=14d returns all 6 real chart datasets accurately
    // Restore m2 first so partial payment is included cleanly in active payment overview
    const dash14Res = await apiJson(`/api/gym/${gymRox.id}/dashboard?range=14d`, {
      token: superAdminToken,
    });
    assert.equal(dash14Res.status, 200, `Dashboard 14d failed: ${dash14Res.text}`);
    const dashFilters = dash14Res.data.filters as { range: string; startDate: string; endDate: string };
    const dashAnalytics = dash14Res.data.analytics as {
      revenueTrend: { totalNetMinor: number };
      attendanceTrend: { totalCheckIns: number };
      attendanceTrend14d: { points: unknown[]; totalCheckIns: number };
      membershipGrowth: { totalNewRegistrations: number };
      membershipDistribution: {
        totalMembers: number;
        segments: Array<{ category: string; count: number }>;
        detailedSegments: Array<{ category: string; count: number }>;
      };
      paymentOverview: { totalCollectedMinor: number; totalOutstandingMinor: number };
      attendancePerformance: { dayCount: number; dayOfWeek: unknown[]; totalCheckIns: number };
    };
    assert.ok(dashAnalytics, 'GymRox on Pro trial must have analytics enabled');
    assert.equal(dashFilters.range, '14d');
    assert.equal(dashAnalytics.attendancePerformance.dayCount, 14);
    // Verified revenue = ₹3,000 (m1 full) + ₹1,200 (m2 partial) = 420,000 minor
    assert.equal(dashAnalytics.revenueTrend.totalNetMinor, 420000);
    assert.equal(dashAnalytics.attendanceTrend14d.points.length, 14);
    assert.equal(dashAnalytics.attendanceTrend14d.totalCheckIns, 1);
    assert.equal(dashAnalytics.attendancePerformance.dayOfWeek.length, 7);
    assert.equal(dashAnalytics.attendancePerformance.totalCheckIns, 1);
    assert.equal(dashAnalytics.paymentOverview.totalCollectedMinor, 420000);
    assert.equal(dashAnalytics.paymentOverview.totalOutstandingMinor, 480000); // 180k (m2) + 300k (m3)
    const trialDetailedSeg = dashAnalytics.membershipDistribution.detailedSegments.find(
      (s) => s.category === 'TRIAL'
    );
    assert.equal(trialDetailedSeg?.count, 1, 'Trial member must be separated into TRIAL detailed segment');

    // Cross-gym isolation on Dashboard API
    const crossGymDash = await apiJson(`/api/gym/${gymRox.id}/dashboard?range=14d`, {
      token: ownerMeridianToken,
    });
    assert.equal(crossGymDash.status, 403);
  });

  it('supports Trial member Record Payment with pending/partial/full verified rules, preserved trial expiry, custom duration & fee, and zero duplicate invoices', async () => {
    const ownerMeridianToken = await loginDemo('owner-meridian');
    const plansRes = await apiJson('/api/gym/gym-meridian/plans', {
      token: ownerMeridianToken,
    });
    assert.equal(plansRes.status, 200);
    const activePaidPlan = (
      plansRes.data.plans as Array<{
        id: string;
        name: string;
        status: string;
        durationType: string;
        priceMinor: number;
      }>
    ).find((p) => p.status === 'ACTIVE' && p.durationType !== 'TRIAL');
    assert.ok(activePaidPlan, 'Meridian must have an active paid membership plan');

    // 1. Create a 10-day Trial member
    const uniquePhone1 = `+919822${String(Date.now()).slice(-6)}`;
    const createTrial1 = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        name: 'Trial Payment Member',
        phone: uniquePhone1,
        email: `trial.pay.${Date.now()}@example.com`,
        onboardingMode: 'TRIAL',
        trialDays: 10,
      },
    });
    assert.equal(createTrial1.status, 201, `Create trial failed: ${createTrial1.text}`);
    const trialMember = createTrial1.data.member as { id: string; memberCode: string };
    const initialTrialMs = createTrial1.data.membership as {
      id: string;
      isTrial: boolean;
      endDate: string;
    };
    assert.equal(initialTrialMs.isTrial, true);
    const originalTrialExpiry = initialTrialMs.endDate;

    // 2. Reject ₹0 payment on Trial conversion — preserves trial & creates zero invoices
    const zeroPayRes = await apiJson('/api/gym/gym-meridian/memberships/renew', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        memberId: trialMember.id,
        planId: activePaidPlan!.id,
        billingDurationType: 'QUARTERLY',
        billingDurationValue: 1,
        customTotalFeeMinor: 500000,
        initialPaymentMinor: 0,
        paymentMethod: 'UPI',
        paymentStatus: 'SUCCESS',
        idempotencyKey: `trial-zero-${Date.now()}`,
      },
    });
    assert.equal(zeroPayRes.status, 400);

    // 3. Log an UNVERIFIED (PENDING) payment — must NOT convert trial and must preserve trial expiry
    const pendingKey = `trial-pending-${Date.now()}`;
    const pendingRes = await apiJson('/api/gym/gym-meridian/memberships/renew', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        memberId: trialMember.id,
        planId: activePaidPlan!.id,
        billingDurationType: 'QUARTERLY',
        billingDurationValue: 1,
        customTotalFeeMinor: 500000,
        initialPaymentMinor: 500000,
        paymentMethod: 'UPI',
        paymentStatus: 'PENDING',
        transactionReference: 'UTR-PENDING-001',
        idempotencyKey: pendingKey,
      },
    });
    assert.equal(pendingRes.status, 201, `Pending payment failed: ${pendingRes.text}`);
    assert.equal(pendingRes.data.trialConverted, false);
    const pendingInv = pendingRes.data.invoice as {
      id: string;
      status: string;
      amountPaidMinor: number;
      balanceDueMinor: number;
      totalMinor: number;
    };
    assert.equal(pendingInv.totalMinor, 500000);
    assert.equal(pendingInv.amountPaidMinor, 0);
    assert.equal(pendingInv.balanceDueMinor, 500000);
    assert.equal(pendingInv.status, 'UNPAID');

    // Verify member is STILL TRIAL with exact original trial expiry date
    const detailsAfterPending = await apiJson(
      `/api/gym/gym-meridian/members/${trialMember.id}/details`,
      { token: ownerMeridianToken }
    );
    assert.equal(detailsAfterPending.status, 200);
    assert.equal(
      (detailsAfterPending.data.statusSummary as { status: string }).status,
      'TRIAL'
    );
    assert.equal(
      (detailsAfterPending.data.currentMembership as { endDate: string; isTrial: boolean })
        .endDate,
      originalTrialExpiry
    );
    assert.equal(
      (detailsAfterPending.data.currentMembership as { isTrial: boolean }).isTrial,
      true
    );
    assert.equal((detailsAfterPending.data.invoices as unknown[]).length, 1);

    // 4. Record a VERIFIED PARTIAL payment (₹2,000 of ₹5,000) — must reuse the existing unpaid invoice (no duplicate!)
    // and preserve trial status + trial expiry date until remaining ₹3,000 is settled.
    const partialKey = `trial-partial-${Date.now()}`;
    const partialRes = await apiJson('/api/gym/gym-meridian/memberships/renew', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        memberId: trialMember.id,
        planId: activePaidPlan!.id,
        billingDurationType: 'QUARTERLY',
        billingDurationValue: 1,
        customTotalFeeMinor: 500000,
        initialPaymentMinor: 200000,
        paymentMethod: 'UPI',
        paymentStatus: 'SUCCESS',
        transactionReference: 'UTR-PARTIAL-001',
        idempotencyKey: partialKey,
      },
    });
    assert.equal(partialRes.status, 201, `Partial payment failed: ${partialRes.text}`);
    assert.equal(partialRes.data.trialConverted, false);
    const partialInv = partialRes.data.invoice as {
      id: string;
      status: string;
      amountPaidMinor: number;
      balanceDueMinor: number;
    };
    assert.equal(
      partialInv.id,
      pendingInv.id,
      'Must reuse existing unpaid conversion invoice instead of creating duplicate invoice'
    );
    assert.equal(partialInv.status, 'PARTIALLY_PAID');
    assert.equal(partialInv.amountPaidMinor, 200000);
    assert.equal(partialInv.balanceDueMinor, 300000);

    // Duplicate replay with same idempotencyKey must be blocked
    const dupPartial = await apiJson('/api/gym/gym-meridian/memberships/renew', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        memberId: trialMember.id,
        planId: activePaidPlan!.id,
        billingDurationType: 'QUARTERLY',
        billingDurationValue: 1,
        customTotalFeeMinor: 500000,
        initialPaymentMinor: 200000,
        paymentMethod: 'UPI',
        paymentStatus: 'SUCCESS',
        idempotencyKey: partialKey,
      },
    });
    assert.equal(dupPartial.status, 400);

    // Attempting a second renew while partially paid conversion invoice is open must be blocked (no duplicate invoice)
    const dupInvoiceAttempt = await apiJson('/api/gym/gym-meridian/memberships/renew', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        memberId: trialMember.id,
        planId: activePaidPlan!.id,
        billingDurationType: 'QUARTERLY',
        billingDurationValue: 1,
        customTotalFeeMinor: 500000,
        initialPaymentMinor: 100000,
        paymentMethod: 'CASH',
        paymentStatus: 'SUCCESS',
        idempotencyKey: `trial-dup-inv-${Date.now()}`,
      },
    });
    assert.equal(dupInvoiceAttempt.status, 400);

    // Verify still TRIAL with original trial expiry date preserved and exactly 1 invoice
    const detailsAfterPartial = await apiJson(
      `/api/gym/gym-meridian/members/${trialMember.id}/details`,
      { token: ownerMeridianToken }
    );
    assert.equal(detailsAfterPartial.status, 200);
    assert.equal(
      (detailsAfterPartial.data.statusSummary as { status: string }).status,
      'TRIAL'
    );
    assert.equal(
      (detailsAfterPartial.data.currentMembership as { endDate: string }).endDate,
      originalTrialExpiry
    );
    assert.equal((detailsAfterPartial.data.invoices as unknown[]).length, 1);

    // 5. Settle the remaining ₹3,000 via POST /payments — atomically completes Trial -> Paid transition!
    const finalPayRes = await apiJson('/api/gym/gym-meridian/payments', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        invoiceId: partialInv.id,
        memberId: trialMember.id,
        amountMinor: 300000,
        paymentMethod: 'CARD',
        status: 'SUCCESS',
        transactionReference: 'CARD-FINAL-001',
        idempotencyKey: `trial-final-${Date.now()}`,
      },
    });
    assert.equal(finalPayRes.status, 201, `Final payment failed: ${finalPayRes.text}`);
    assert.equal((finalPayRes.data.invoice as { status: string }).status, 'PAID');
    assert.equal((finalPayRes.data.invoice as { balanceDueMinor: number }).balanceDueMinor, 0);
    const convertedMs = finalPayRes.data.convertedMembership as {
      id: string;
      isTrial: boolean;
      planId: string;
    };
    assert.ok(convertedMs, 'Final verified payment must complete Trial -> Paid conversion');
    assert.equal(convertedMs.isTrial, false);
    assert.equal(convertedMs.planId, activePaidPlan!.id);

    const detailsAfterConvert = await apiJson(
      `/api/gym/gym-meridian/members/${trialMember.id}/details`,
      { token: ownerMeridianToken }
    );
    assert.equal(detailsAfterConvert.status, 200);
    assert.equal(
      (detailsAfterConvert.data.statusSummary as { status: string }).status,
      'ACTIVE'
    );
    assert.equal(
      (detailsAfterConvert.data.currentMembership as { isTrial: boolean }).isTrial,
      false
    );
    assert.equal(
      (detailsAfterConvert.data.invoices as unknown[]).length,
      1,
      'Must have exactly 1 invoice across the entire pending -> partial -> paid lifecycle'
    );
    const historyList = detailsAfterConvert.data.membershipHistory as Array<{
      id: string;
      isTrial?: boolean;
      endDate: string;
    }>;
    const historicalTrial = historyList.find((h) => h.id === initialTrialMs.id);
    assert.equal(
      historicalTrial?.endDate,
      originalTrialExpiry,
      'Historical trial record preserves original trial expiry date'
    );

    // 6. Direct verified FULL payment on a second Trial member with CUSTOM_DAYS (45 days) converts immediately
    const uniquePhone2 = `+919833${String(Date.now()).slice(-6)}`;
    const createTrial2 = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        name: 'Direct Convert Trial Member',
        phone: uniquePhone2,
        email: `trial.direct.${Date.now()}@example.com`,
        onboardingMode: 'TRIAL',
        trialDays: 7,
      },
    });
    assert.equal(createTrial2.status, 201);
    const trialMember2 = createTrial2.data.member as { id: string };
    const fullKey = `trial-full-direct-${Date.now()}`;

    const fullConvertRes = await apiJson('/api/gym/gym-meridian/memberships/renew', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        memberId: trialMember2.id,
        planId: activePaidPlan!.id,
        billingDurationType: 'CUSTOM_DAYS',
        billingDurationValue: 45,
        customTotalFeeMinor: 250000,
        initialPaymentMinor: 250000,
        paymentMethod: 'CASH',
        paymentStatus: 'SUCCESS',
        idempotencyKey: fullKey,
      },
    });
    assert.equal(fullConvertRes.status, 201, `Direct full convert failed: ${fullConvertRes.text}`);
    assert.equal(fullConvertRes.data.trialConverted, true);
    assert.equal((fullConvertRes.data.invoice as { status: string }).status, 'PAID');
    assert.equal((fullConvertRes.data.invoice as { totalMinor: number }).totalMinor, 250000);
    assert.equal((fullConvertRes.data.membership as { isTrial: boolean }).isTrial, false);

    // Duplicate replay with same idempotencyKey blocked cleanly
    const dupFullRes = await apiJson('/api/gym/gym-meridian/memberships/renew', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        memberId: trialMember2.id,
        planId: activePaidPlan!.id,
        billingDurationType: 'CUSTOM_DAYS',
        billingDurationValue: 45,
        customTotalFeeMinor: 250000,
        initialPaymentMinor: 250000,
        paymentMethod: 'CASH',
        paymentStatus: 'SUCCESS',
        idempotencyKey: fullKey,
      },
    });
    assert.equal(dupFullRes.status, 400);
  });

  it('Enforces verified payment activation rules across unpaid, pending verification, partial policy, expired trial, complimentary, authorized pay-later, and audit reconciliation', async () => {
    const ownerMeridianToken = await loginDemo('owner-meridian');
    const staffMeridianToken = await loginDemo('staff-meridian');
    const activePaidPlan = store.plans.find(
      (p) =>
        p.gymId === 'gym-meridian' &&
        p.status === 'ACTIVE' &&
        p.durationType !== 'TRIAL'
    )!;
    assert.ok(activePaidPlan, 'Meridian must have an active paid plan');

    // Ensure default policy has allowPartialPaymentActivation = false
    const settingsBefore = await apiJson('/api/gym/gym-meridian/settings', {
      token: ownerMeridianToken,
    });
    assert.equal(settingsBefore.status, 200);
    assert.equal(
      Boolean(
        (settingsBefore.data.settings as { allowPartialPaymentActivation?: boolean })
          .allowPartialPaymentActivation
      ),
      false,
      'allowPartialPaymentActivation must default to false'
    );

    // Helper: create a member portal login token for a newly created member via Firebase Phone OTP
    const createMemberAuthToken = async (memberId: string): Promise<string> => {
      const m = store.members.find((x) => x.id === memberId)!;
      const fbToken = signTestFirebaseIdToken({
        sub: `fb-uid-activation-${memberId}`,
        phone_number: m.phone.replace(/\s+/g, ''),
      });
      const login = await apiJson('/api/auth/member/firebase-session', {
        method: 'POST',
        body: { idToken: fbToken },
      });
      assert.equal(login.status, 200, login.text);
      return String(login.data.token);
    };

    const getMeridianQrToken = async (): Promise<string> => {
      const kiosk = await apiJson(
        '/api/gym/gym-meridian/kiosks/kiosk-meridian-main/token',
        {
          method: 'POST',
          token: ownerMeridianToken,
        }
      );
      assert.equal(kiosk.status, 200);
      return String(kiosk.data.token);
    };

    // 1. UNPAID MEMBERSHIP: must be Pending Payment (NOT Active), Payment Status Unpaid, blocks BOTH manual and QR check-in
    const unpaidCreate = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        name: 'Unpaid Activation Member',
        phone: `+919811${String(Date.now()).slice(-6)}`,
        email: `unpaid.act.${Date.now()}@example.com`,
        onboardingMode: 'PAID',
        planId: activePaidPlan.id,
        initialPaymentMinor: 0,
      },
    });
    assert.equal(unpaidCreate.status, 201, unpaidCreate.text);
    const unpaidMember = unpaidCreate.data.member as { id: string };
    const unpaidInvoice = unpaidCreate.data.invoice as {
      id: string;
      totalMinor: number;
      status: string;
    };
    assert.equal(unpaidInvoice.status, 'UNPAID');

    const unpaidDetails = await apiJson(
      `/api/gym/gym-meridian/members/${unpaidMember.id}/details`,
      { token: ownerMeridianToken }
    );
    assert.equal(unpaidDetails.status, 200);
    assert.equal(
      (unpaidDetails.data.statusSummary as { status: string }).status,
      'PENDING_PAYMENT'
    );
    assert.equal(
      (unpaidDetails.data.statusSummary as { label: string }).label,
      'Pending Payment'
    );
    assert.equal(
      (unpaidDetails.data.statusSummary as { canCheckIn: boolean }).canCheckIn,
      false
    );
    assert.equal(
      (unpaidDetails.data.financialSummary as { totalPaidMinor: number }).totalPaidMinor,
      0
    );
    assert.equal(
      (unpaidDetails.data.financialSummary as { outstandingMinor: number }).outstandingMinor,
      unpaidInvoice.totalMinor
    );

    // Appears under PENDING_PAYMENT filter and NOT under ACTIVE filter
    const listPending = await apiJson(
      '/api/gym/gym-meridian/members?status=PENDING_PAYMENT&limit=50',
      { token: ownerMeridianToken }
    );
    assert.ok(
      (listPending.data.items as Array<{ id: string }>).some(
        (m) => m.id === unpaidMember.id
      ),
      'Unpaid member must appear under PENDING_PAYMENT filter'
    );
    const listActive = await apiJson(
      '/api/gym/gym-meridian/members?status=ACTIVE&limit=100',
      { token: ownerMeridianToken }
    );
    assert.equal(
      (listActive.data.items as Array<{ id: string }>).some(
        (m) => m.id === unpaidMember.id
      ),
      false,
      'Unpaid member must NOT appear under ACTIVE filter'
    );

    // Block manual check-in AND QR check-in AND Member Portal access
    const unpaidManual = await apiJson('/api/gym/gym-meridian/attendance/manual', {
      method: 'POST',
      token: ownerMeridianToken,
      body: { memberId: unpaidMember.id },
    });
    assert.equal(unpaidManual.status, 400);
    assert.match(String(unpaidManual.data.error), /pending payment/i);

    const unpaidMemberToken = await createMemberAuthToken(unpaidMember.id);
    const unpaidPortal = await apiJson('/api/member/dashboard', {
      token: unpaidMemberToken,
    });
    assert.equal(unpaidPortal.status, 200);
    assert.equal(
      (unpaidPortal.data.access as { accessStatus: string; canCheckIn: boolean })
        .accessStatus,
      'PENDING_PAYMENT'
    );
    assert.equal(
      (unpaidPortal.data.access as { canCheckIn: boolean }).canCheckIn,
      false
    );

    const unpaidQr = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: unpaidMemberToken,
      body: { qrToken: await getMeridianQrToken() },
    });
    assert.equal(unpaidQr.status, 403);
    assert.equal(unpaidQr.data.code, 'membership_pending_payment');

    // 2. PENDING VERIFICATION PAYMENT: must NOT activate membership or allow check-in
    const pendingPayRes = await apiJson('/api/gym/gym-meridian/payments', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        invoiceId: unpaidInvoice.id,
        amountMinor: unpaidInvoice.totalMinor,
        paymentMethod: 'UPI',
        paymentStatus: 'PENDING',
        transactionReference: `UTR-PEND-${Date.now()}`,
        idempotencyKey: `pay-pend-${Date.now()}`,
      },
    });
    assert.equal(pendingPayRes.status, 201, pendingPayRes.text);
    assert.equal(pendingPayRes.data.membershipActivated, false);

    const afterPendingQr = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: unpaidMemberToken,
      body: { qrToken: await getMeridianQrToken() },
    });
    assert.equal(afterPendingQr.status, 403);
    assert.equal(afterPendingQr.data.code, 'membership_pending_payment');

    // 3. FULLY PAID VERIFIED PAYMENT: activates membership & allows check-in
    const fullPayRes = await apiJson('/api/gym/gym-meridian/payments', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        invoiceId: unpaidInvoice.id,
        amountMinor: unpaidInvoice.totalMinor,
        paymentMethod: 'UPI',
        paymentStatus: 'SUCCESS',
        transactionReference: `UTR-FULL-${Date.now()}`,
        idempotencyKey: `pay-full-${Date.now()}`,
      },
    });
    assert.equal(fullPayRes.status, 201, fullPayRes.text);
    assert.equal(fullPayRes.data.membershipActivated, true);
    assert.equal((fullPayRes.data.invoice as { status: string }).status, 'PAID');

    const activeQr = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: unpaidMemberToken,
      body: { qrToken: await getMeridianQrToken() },
    });
    assert.equal(activeQr.status, 201, activeQr.text);
    assert.equal(activeQr.data.ok, true);

    // 4. PARTIALLY PAID MEMBERSHIP: blocked when policy disabled (default), activated ONLY when policy explicitly enabled
    const partialAmount = Math.max(10000, Math.floor(unpaidInvoice.totalMinor / 2));
    const partialCreate = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        name: 'Partial Policy Member',
        phone: `+919822${String(Date.now()).slice(-6)}`,
        email: `partial.act.${Date.now()}@example.com`,
        onboardingMode: 'PAID',
        planId: activePaidPlan.id,
        initialPaymentMinor: partialAmount,
        paymentMethod: 'CASH',
      },
    });
    assert.equal(partialCreate.status, 201, partialCreate.text);
    const partialMember = partialCreate.data.member as { id: string };
    const partialToken = await createMemberAuthToken(partialMember.id);

    const partialDetailsBlocked = await apiJson(
      `/api/gym/gym-meridian/members/${partialMember.id}/details`,
      { token: ownerMeridianToken }
    );
    assert.equal(
      (partialDetailsBlocked.data.statusSummary as { status: string }).status,
      'PENDING_PAYMENT'
    );
    assert.equal(
      (partialDetailsBlocked.data.statusSummary as { canCheckIn: boolean }).canCheckIn,
      false
    );

    const partialQrBlocked = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: partialToken,
      body: { qrToken: await getMeridianQrToken() },
    });
    assert.equal(partialQrBlocked.status, 403);
    assert.equal(partialQrBlocked.data.code, 'membership_pending_payment');

    // Enable partial-payment activation policy in gym settings
    const enablePartialPolicy = await apiJson('/api/gym/gym-meridian/settings', {
      method: 'PATCH',
      token: ownerMeridianToken,
      body: { allowPartialPaymentActivation: true },
    });
    assert.equal(enablePartialPolicy.status, 200);
    assert.equal(
      (enablePartialPolicy.data.settings as { allowPartialPaymentActivation?: boolean })
        .allowPartialPaymentActivation,
      true
    );

    const partialDetailsAllowed = await apiJson(
      `/api/gym/gym-meridian/members/${partialMember.id}/details`,
      { token: ownerMeridianToken }
    );
    assert.equal(
      (partialDetailsAllowed.data.statusSummary as { status: string }).status,
      'ACTIVE'
    );
    const partialQrAllowed = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: partialToken,
      body: { qrToken: await getMeridianQrToken() },
    });
    assert.equal(partialQrAllowed.status, 201, partialQrAllowed.text);

    // Disable partial-payment policy again -> returns to strict default
    const disablePartialPolicy = await apiJson('/api/gym/gym-meridian/settings', {
      method: 'PATCH',
      token: ownerMeridianToken,
      body: { allowPartialPaymentActivation: false },
    });
    assert.equal(disablePartialPolicy.status, 200);
    const partialDetailsReverted = await apiJson(
      `/api/gym/gym-meridian/members/${partialMember.id}/details`,
      { token: ownerMeridianToken }
    );
    assert.equal(
      (partialDetailsReverted.data.statusSummary as { status: string }).status,
      'PENDING_PAYMENT'
    );

    // 5. TRIAL MEMBERSHIP & EXPIRED TRIAL (Day 1 overdue immediately blocks check-in — NO grace period!)
    const trialCreate = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        name: 'Trial Expiry Enforcement Member',
        phone: `+919844${String(Date.now()).slice(-6)}`,
        email: `trial.exp.${Date.now()}@example.com`,
        onboardingMode: 'TRIAL',
        trialDays: 5,
      },
    });
    assert.equal(trialCreate.status, 201, trialCreate.text);
    const trialMem = trialCreate.data.member as { id: string };
    const trialMs = trialCreate.data.membership as { id: string };
    const trialToken = await createMemberAuthToken(trialMem.id);

    // Valid trial allows QR check-in
    const validTrialCheckIn = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: trialToken,
      body: { qrToken: await getMeridianQrToken() },
    });
    assert.equal(validTrialCheckIn.status, 201, validTrialCheckIn.text);

    // Expire trial by 1 day (yesterday) — MUST immediately block both QR and manual check-in!
    const storedTrialMs = store.memberships.find((m) => m.id === trialMs.id)!;
    const gymToday = (
      await apiJson(`/api/gym/gym-meridian/members/${trialMem.id}/details`, {
        token: ownerMeridianToken,
      })
    ).data.todayIso as string;
    const [gy, gm, gd] = gymToday.split('-').map(Number);
    const yesterdayIso = new Date(Date.UTC(gy, gm - 1, gd - 1)).toISOString().slice(0, 10);
    storedTrialMs.endDate = yesterdayIso;
    storedTrialMs.originalEndDate = yesterdayIso;
    // Remove today's attendance so duplicate check-in does not mask the expiry check
    store.attendance = store.attendance.filter((a) => a.memberId !== trialMem.id);

    const expiredTrialDetails = await apiJson(
      `/api/gym/gym-meridian/members/${trialMem.id}/details`,
      { token: ownerMeridianToken }
    );
    assert.equal(
      (expiredTrialDetails.data.statusSummary as { canCheckIn: boolean }).canCheckIn,
      false
    );
    assert.equal(
      (expiredTrialDetails.data.statusSummary as { inGracePeriod: boolean })
        .inGracePeriod,
      false,
      'Expired trials must NEVER get a 3-day grace period'
    );

    const expiredTrialQr = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: trialToken,
      body: { qrToken: await getMeridianQrToken() },
    });
    assert.equal(expiredTrialQr.status, 403);
    assert.equal(expiredTrialQr.data.code, 'membership_expired');

    const expiredTrialManual = await apiJson('/api/gym/gym-meridian/attendance/manual', {
      method: 'POST',
      token: ownerMeridianToken,
      body: { memberId: trialMem.id },
    });
    assert.equal(expiredTrialManual.status, 400);
    assert.match(String(expiredTrialManual.data.error), /trial has expired/i);

    // 6. COMPLIMENTARY & AUTHORIZED PAY-LATER + UNAUTHORIZED STAFF BYPASS REJECTION
    const staffBypassPayLater = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: staffMeridianToken,
      body: {
        name: 'Staff Bypass Attempt',
        phone: `+919855${String(Date.now()).slice(-6)}`,
        onboardingMode: 'PAID',
        planId: activePaidPlan.id,
        initialPaymentMinor: 0,
        payLaterAuthorized: true,
      },
    });
    assert.equal(
      staffBypassPayLater.status,
      400,
      'Front-desk staff must NOT be allowed to authorize pay-later activation'
    );

    const staffBypassComp = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: staffMeridianToken,
      body: {
        name: 'Staff Complimentary Bypass',
        phone: `+919856${String(Date.now()).slice(-6)}`,
        onboardingMode: 'PAID',
        planId: activePaidPlan.id,
        isComplimentary: true,
      },
    });
    assert.equal(
      staffBypassComp.status,
      400,
      'Front-desk staff must NOT be allowed to authorize complimentary memberships'
    );

    const compCreate = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        name: 'VIP Complimentary Member',
        phone: `+919866${String(Date.now()).slice(-6)}`,
        onboardingMode: 'PAID',
        planId: activePaidPlan.id,
        isComplimentary: true,
        complimentaryReason: 'Brand ambassador VIP pass',
      },
    });
    assert.equal(compCreate.status, 201, compCreate.text);
    const compMember = compCreate.data.member as { id: string };
    const compToken = await createMemberAuthToken(compMember.id);
    const compQr = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: compToken,
      body: { qrToken: await getMeridianQrToken() },
    });
    assert.equal(compQr.status, 201, compQr.text);

    const payLaterCreate = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        name: 'Corporate Pay Later Member',
        phone: `+919877${String(Date.now()).slice(-6)}`,
        onboardingMode: 'PAID',
        planId: activePaidPlan.id,
        initialPaymentMinor: 0,
        payLaterAuthorized: true,
        payLaterReason: 'Corporate invoice net-15',
      },
    });
    assert.equal(payLaterCreate.status, 201, payLaterCreate.text);
    const payLaterMember = payLaterCreate.data.member as { id: string };
    const payLaterToken = await createMemberAuthToken(payLaterMember.id);
    const payLaterQr = await apiJson('/api/member/checkin/scan', {
      method: 'POST',
      token: payLaterToken,
      body: { qrToken: await getMeridianQrToken() },
    });
    assert.equal(payLaterQr.status, 201, payLaterQr.text);

    // 7. EXISTING RECORD AUDIT & RECONCILIATION (fixes stale Active-but-Unpaid without touching complimentary/pay-later or fabricating payments)
    const staleCreate = await apiJson('/api/gym/gym-meridian/members', {
      method: 'POST',
      token: ownerMeridianToken,
      body: {
        name: 'Legacy Stale Unpaid Member',
        phone: `+919888${String(Date.now()).slice(-6)}`,
        onboardingMode: 'PAID',
        planId: activePaidPlan.id,
        initialPaymentMinor: 0,
      },
    });
    assert.equal(staleCreate.status, 201);
    const staleMember = staleCreate.data.member as { id: string };
    const staleMs = store.memberships.find(
      (m) => m.id === (staleCreate.data.membership as { id: string }).id
    )!;
    // Simulate legacy bug where unpaid membership had been marked ACTIVATED
    staleMs.paymentActivationStatus = 'ACTIVATED';
    const paymentCountBefore = store.payments.length;

    const dryRunRes = await apiJson(
      '/api/gym/gym-meridian/members/reconcile-activations',
      {
        method: 'POST',
        token: ownerMeridianToken,
        body: { dryRun: true },
      }
    );
    assert.equal(dryRunRes.status, 200, dryRunRes.text);
    assert.equal(dryRunRes.data.dryRun, true);
    assert.ok(
      (dryRunRes.data.corrections as Array<{ memberId: string }>).some(
        (c) => c.memberId === staleMember.id
      ),
      'Dry run must flag stale unpaid membership'
    );
    assert.equal(
      staleMs.paymentActivationStatus,
      'ACTIVATED',
      'Dry run must not mutate stored state'
    );

    const applyRes = await apiJson(
      '/api/gym/gym-meridian/members/reconcile-activations',
      {
        method: 'POST',
        token: ownerMeridianToken,
        body: { dryRun: false },
      }
    );
    assert.equal(applyRes.status, 200, applyRes.text);
    assert.equal(staleMs.paymentActivationStatus, 'PENDING_PAYMENT');
    assert.equal(
      store.payments.length,
      paymentCountBefore,
      'Reconciliation must NEVER fabricate payment records'
    );
    // Complimentary & authorized pay-later memberships must remain ACTIVATED after reconciliation
    const compMs = store.memberships.find((m) => m.memberId === compMember.id)!;
    const payLaterMs = store.memberships.find((m) => m.memberId === payLaterMember.id)!;
    assert.equal(compMs.paymentActivationStatus, 'ACTIVATED');
    assert.equal(payLaterMs.paymentActivationStatus, 'ACTIVATED');
  });

  it('Direct WhatsApp Messaging: builds wa.me + Web fallback links without PDF or API provider, deducts 0 credits on open/cancel, deducts 5 credits strictly after owner confirmation with idempotency, and isolates OWNER_CONFIRMED_SENT from API metrics', async () => {
    const ownerToken = await loginDemo('owner-meridian');
    const staffToken = await loginDemo('staff-meridian');
    const foundryOwnerToken = await loginDemo('owner-foundry');

    // Seed wallet with 10 credits (enough for 2 messages, then 0 left)
    const wallet = store.getOrCreateWhatsAppWallet('gym-meridian');
    const nowIso = new Date().toISOString();
    const prevBalance = wallet.balanceCredits;
    const targetInitialCredits = 10;
    const delta = targetInitialCredits - prevBalance;
    if (delta !== 0) {
      wallet.balanceCredits = targetInitialCredits;
      wallet.updatedAt = nowIso;
      store.whatsappTransactions.unshift({
        id: `watx-direct-test-seed-${Date.now()}`,
        gymId: 'gym-meridian',
        type: 'ADJUSTMENT',
        creditsDelta: delta,
        balanceAfter: targetInitialCredits,
        note: 'Direct WhatsApp test seed balance',
        createdAt: nowIso,
        createdBy: 'Test Harness',
      });
    }

    const meridianMember = store.members.find(
      (m) => m.gymId === 'gym-meridian' && m.accountStatus !== 'ARCHIVED' && Boolean(m.phone)
    )!;
    assert.ok(meridianMember, 'Expected seeded Meridian member');

    // 1. Role & tenant isolation: staff & cross-gym owner are blocked (403)
    const staffCtx = await apiJson(
      `/api/gym/gym-meridian/whatsapp/direct/context/${meridianMember.id}`,
      { token: staffToken }
    );
    assert.equal(staffCtx.status, 403);

    const crossGymCtx = await apiJson(
      `/api/gym/gym-meridian/whatsapp/direct/context/${meridianMember.id}`,
      { token: foundryOwnerToken }
    );
    assert.equal(crossGymCtx.status, 403);

    // 2. Context loads member phone, wallet balance (10), required credits (5), and 4 templates with 0 credit deduction
    const ctxRes = await apiJson(
      `/api/gym/gym-meridian/whatsapp/direct/context/${meridianMember.id}`,
      { token: ownerToken }
    );
    assert.equal(ctxRes.status, 200, ctxRes.text);
    const ctxWallet = ctxRes.data.wallet as {
      balanceCredits: number;
      creditsRequired: number;
      hasSufficientCredits: boolean;
    };
    assert.equal(ctxWallet.balanceCredits, 10);
    assert.equal(ctxWallet.creditsRequired, 5);
    assert.equal(ctxWallet.hasSufficientCredits, true);
    assert.equal((ctxRes.data.templates as unknown[]).length, 4);
    assert.equal(store.getOrCreateWhatsAppWallet('gym-meridian').balanceCredits, 10);

    // 3. Reject client-supplied phone override, credit override, or PDF attachment payloads (400)
    const phoneOverrideAttempt = await apiJson('/api/gym/gym-meridian/whatsapp/direct/prepare', {
      method: 'POST',
      token: ownerToken,
      body: {
        memberId: meridianMember.id,
        messageType: 'GENERAL',
        messageText: 'Hello {member_name}',
        recipientPhone: '+919999999999',
      },
    });
    assert.equal(phoneOverrideAttempt.status, 400);

    const pdfAttempt = await apiJson('/api/gym/gym-meridian/whatsapp/direct/prepare', {
      method: 'POST',
      token: ownerToken,
      body: {
        memberId: meridianMember.id,
        messageType: 'PAYMENT_REMINDER',
        messageText: 'Hello {member_name}',
        pdfUrl: 'https://example.com/invoice.pdf',
      },
    });
    assert.equal(pdfAttempt.status, 400);

    // 4. Prepare direct WhatsApp session: returns valid wa.me & web.whatsapp.com URLs with prefilled text and deducts 0 credits!
    const prep1 = await apiJson('/api/gym/gym-meridian/whatsapp/direct/prepare', {
      method: 'POST',
      token: ownerToken,
      body: {
        memberId: meridianMember.id,
        messageType: 'PAYMENT_REMINDER',
        messageText: 'Hi {member_name}, gentle payment reminder from {gym_name}.',
      },
    });
    assert.equal(prep1.status, 201, prep1.text);
    const draft1 = prep1.data.draft as {
      id: string;
      status: string;
      creditsDeducted: number;
      messageText: string;
    };
    const waMeUrl = String(prep1.data.waMeUrl);
    const webUrl = String(prep1.data.whatsappWebUrl);
    assert.ok(waMeUrl.startsWith('https://wa.me/91'), `Expected Indian wa.me URL, got ${waMeUrl}`);
    assert.ok(webUrl.startsWith('https://web.whatsapp.com/send?phone=91'));
    assert.ok(draft1.messageText.includes(meridianMember.name));
    assert.equal(draft1.status, 'OPENED');
    assert.equal(draft1.creditsDeducted, 0);
    assert.equal(
      store.getOrCreateWhatsAppWallet('gym-meridian').balanceCredits,
      10,
      'Opening WhatsApp alone MUST deduct zero credits'
    );

    // 5. Cancelling a prepared session deducts 0 credits and prevents later confirmation
    const cancelRes = await apiJson(
      `/api/gym/gym-meridian/whatsapp/direct/${draft1.id}/cancel`,
      { method: 'POST', token: ownerToken }
    );
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.data.creditsDeducted, 0);
    assert.equal(store.getOrCreateWhatsAppWallet('gym-meridian').balanceCredits, 10);

    const confirmCancelled = await apiJson(
      `/api/gym/gym-meridian/whatsapp/direct/${draft1.id}/confirm`,
      { method: 'POST', token: ownerToken, body: { idempotencyKey: 'cancel-guard-1' } }
    );
    assert.equal(confirmCancelled.status, 409);

    // 6. Prepare a new session, reject client credit tamper on confirm, then confirm cleanly -> deducts exactly 5 credits & logs OWNER_CONFIRMED_SENT
    const prep2 = await apiJson('/api/gym/gym-meridian/whatsapp/direct/prepare', {
      method: 'POST',
      token: ownerToken,
      body: {
        memberId: meridianMember.id,
        messageType: 'MEMBERSHIP_EXPIRY',
        messageText: 'Hi {member_name}, your plan at {gym_name} is expiring soon.',
      },
    });
    assert.equal(prep2.status, 201);
    const draft2 = prep2.data.draft as { id: string };

    const tamperConfirm = await apiJson(
      `/api/gym/gym-meridian/whatsapp/direct/${draft2.id}/confirm`,
      {
        method: 'POST',
        token: ownerToken,
        body: { creditsToDeduct: 1, idempotencyKey: 'tamper-1' },
      }
    );
    assert.equal(tamperConfirm.status, 400);
    assert.equal(store.getOrCreateWhatsAppWallet('gym-meridian').balanceCredits, 10);

    const confirmKey = `direct-idem-${Date.now()}`;
    const confirmOk = await apiJson(
      `/api/gym/gym-meridian/whatsapp/direct/${draft2.id}/confirm`,
      {
        method: 'POST',
        token: ownerToken,
        body: { idempotencyKey: confirmKey },
      }
    );
    assert.equal(confirmOk.status, 200, confirmOk.text);
    assert.equal(confirmOk.data.creditsDeducted, 5);
    assert.equal(confirmOk.data.duplicate, false);
    assert.equal(store.getOrCreateWhatsAppWallet('gym-meridian').balanceCredits, 5);

    const confirmedLog = confirmOk.data.log as {
      id: string;
      status: string;
      deliveryChannel: string;
      directMessageType: string;
      providerMessageId: string | null;
      creditsDeducted: number;
    };
    assert.equal(confirmedLog.status, 'OWNER_CONFIRMED_SENT');
    assert.equal(confirmedLog.deliveryChannel, 'DIRECT_WHATSAPP');
    assert.equal(confirmedLog.directMessageType, 'MEMBERSHIP_EXPIRY');
    assert.equal(confirmedLog.providerMessageId, null);
    assert.equal(confirmedLog.creditsDeducted, 5);

    // 7. Duplicate confirmation with SAME idempotency key AND with DIFFERENT key MUST NOT double-deduct credits
    const dupSameKey = await apiJson(
      `/api/gym/gym-meridian/whatsapp/direct/${draft2.id}/confirm`,
      {
        method: 'POST',
        token: ownerToken,
        body: { idempotencyKey: confirmKey },
      }
    );
    assert.equal(dupSameKey.status, 200);
    assert.equal(dupSameKey.data.duplicate, true);
    assert.equal(dupSameKey.data.creditsDeducted, 0);
    assert.equal(store.getOrCreateWhatsAppWallet('gym-meridian').balanceCredits, 5);

    const dupDiffKey = await apiJson(
      `/api/gym/gym-meridian/whatsapp/direct/${draft2.id}/confirm`,
      {
        method: 'POST',
        token: ownerToken,
        body: { idempotencyKey: `${confirmKey}-other` },
      }
    );
    assert.equal(dupDiffKey.status, 409);
    assert.equal(store.getOrCreateWhatsAppWallet('gym-meridian').balanceCredits, 5);

    // 8. Owner-phone guard: if member phone equals owner's phone, prepare is rejected (400) with 0 credits deducted
    const gym = store.gyms.find((g) => g.id === 'gym-meridian')!;
    const ownerUser = store.users.find((u) => u.id === gym.ownerUserId)!;
    const savedMemberPhone = meridianMember.phone;
    try {
      meridianMember.phone = ownerUser.phone || gym.settings.phone;
      const ownerPhoneBlocked = await apiJson('/api/gym/gym-meridian/whatsapp/direct/prepare', {
        method: 'POST',
        token: ownerToken,
        body: {
          memberId: meridianMember.id,
          messageType: 'GENERAL',
          messageText: 'Should block self-send',
        },
      });
      assert.equal(ownerPhoneBlocked.status, 400);
      assert.equal(store.getOrCreateWhatsAppWallet('gym-meridian').balanceCredits, 5);

      // Invalid phone blocked (400) with 0 credits deducted
      meridianMember.phone = '12345';
      const badPhoneBlocked = await apiJson('/api/gym/gym-meridian/whatsapp/direct/prepare', {
        method: 'POST',
        token: ownerToken,
        body: {
          memberId: meridianMember.id,
          messageType: 'GENERAL',
          messageText: 'Should block invalid phone',
        },
      });
      assert.equal(badPhoneBlocked.status, 400);
      assert.equal(store.getOrCreateWhatsAppWallet('gym-meridian').balanceCredits, 5);
    } finally {
      meridianMember.phone = savedMemberPhone;
    }

    // 9. Spend last 5 credits -> balance hits 0 -> next send is cleanly blocked (never negative balance!)
    const prep3 = await apiJson('/api/gym/gym-meridian/whatsapp/direct/prepare', {
      method: 'POST',
      token: ownerToken,
      body: {
        memberId: meridianMember.id,
        messageType: 'GENERAL',
        messageText: 'Final 5-credit message for {member_name}',
      },
    });
    assert.equal(prep3.status, 201);
    const confirm3 = await apiJson(
      `/api/gym/gym-meridian/whatsapp/direct/${(prep3.data.draft as { id: string }).id}/confirm`,
      { method: 'POST', token: ownerToken, body: { idempotencyKey: `direct-last-${Date.now()}` } }
    );
    assert.equal(confirm3.status, 200);
    assert.equal(store.getOrCreateWhatsAppWallet('gym-meridian').balanceCredits, 0);

    const insufficientPrep = await apiJson('/api/gym/gym-meridian/whatsapp/direct/prepare', {
      method: 'POST',
      token: ownerToken,
      body: {
        memberId: meridianMember.id,
        messageType: 'ANNOUNCEMENT',
        messageText: 'Should fail with insufficient balance',
      },
    });
    assert.equal(insufficientPrep.status, 400);
    assert.equal(store.getOrCreateWhatsAppWallet('gym-meridian').balanceCredits, 0);

    // 10. Automated WhatsApp Business API overview stays strictly separate & honest (configured=false, delivered/read not inflated)
    const overview = await apiJson('/api/gym/gym-meridian/whatsapp', { token: ownerToken });
    assert.equal(overview.status, 200);
    assert.equal((overview.data.providerStatus as { configured: boolean }).configured, false);
    const overviewSummary = overview.data.summary as {
      directConfirmed: number;
      delivered: number;
      read: number;
    };
    assert.ok(overviewSummary.directConfirmed >= 2);
    // Business API retry endpoint must reject direct manual logs
    const retryDirect = await apiJson(
      `/api/gym/gym-meridian/whatsapp/messages/${confirmedLog.id}/retry`,
      { method: 'POST', token: ownerToken }
    );
    assert.equal(retryDirect.status, 400);
  });
});










