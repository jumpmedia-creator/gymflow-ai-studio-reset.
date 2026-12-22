import 'dotenv/config';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import express from 'express';
import { AuthRateLimiter, verifyFirebaseIdToken } from './firebaseIdToken.ts';
import {
  AUTHORIZED_SUPER_ADMIN_FIREBASE_UID,
  AUTHORIZED_SUPER_ADMIN_USER_ID,
  getAuthorizedSuperAdminPhone,
  isLegacySuperAdminUidPlaceholder,
} from './demoAdminAuth.ts';
import {
  GymFlowFirestoreRepository,
  type FirestoreCollectionDriver,
} from './firestoreRepository.ts';
import { apiJsonErrorHandler, createApiRouter } from './routes.ts';
import { GymFlowStore } from './store.ts';

const TEST_PROJECT_ID = 'gymflow-saas-prod';
const TEST_KID = 'firebase-test-kid';
const { publicKey: testPublicKeyPem, privateKey: testPrivateKeyPem } =
  crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

function base64Url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function signFirebaseJwt(overrides: Record<string, unknown> = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: TEST_KID })
  );
  const payload = base64Url(
    JSON.stringify({
      aud: TEST_PROJECT_ID,
      iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
      iat: now - 5,
      auth_time: now - 5,
      exp: now + 3600,
      sub: 'real-firebase-phone-uid-001',
      phone_number: getAuthorizedSuperAdminPhone(),
      firebase: { sign_in_provider: 'phone' },
      ...overrides,
    })
  );
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign(
    'RSA-SHA256',
    Buffer.from(signingInput, 'utf8'),
    testPrivateKeyPem
  );
  return `${signingInput}.${base64Url(sig)}`;
}

function createInMemoryFirestoreDriver(): {
  driver: FirestoreCollectionDriver;
  data: Map<string, Record<string, unknown>>;
  setPermissionDenied: (denied: boolean) => void;
} {
  const data = new Map<string, Record<string, unknown>>();
  let denyAll = false;

  const maybeThrow = () => {
    if (denyAll) {
      const err = new Error('PERMISSION_DENIED: Missing or insufficient permissions');
      (err as Error & { code?: string }).code = 'permission-denied';
      throw err;
    }
  };

  const getDoc = async (collectionPath: string, docId: string) => {
    maybeThrow();
    const found = data.get(`${collectionPath}/${docId}`);
    return found ? structuredClone(found) : null;
  };

  const listDocs = async (collectionPath: string) => {
    maybeThrow();
    const prefix = `${collectionPath}/`;
    const results: Array<{ id: string; data: Record<string, unknown> }> = [];
    for (const [key, value] of data.entries()) {
      if (key.startsWith(prefix)) {
        const remainder = key.slice(prefix.length);
        if (!remainder.includes('/')) {
          results.push({ id: remainder, data: structuredClone(value) });
        }
      }
    }
    return results;
  };

  const setDoc = async (
    collectionPath: string,
    docId: string,
    value: Record<string, unknown>,
    options = { merge: true }
  ) => {
    maybeThrow();
    const docPath = `${collectionPath}/${docId}`;
    if (options.merge !== false && data.has(docPath)) {
      data.set(docPath, { ...data.get(docPath)!, ...structuredClone(value) });
    } else {
      data.set(docPath, structuredClone(value));
    }
  };

  const deleteDoc = async (collectionPath: string, docId: string) => {
    maybeThrow();
    data.delete(`${collectionPath}/${docId}`);
  };

  return {
    data,
    setPermissionDenied: (denied: boolean) => {
      denyAll = denied;
    },
    driver: {
      listDocuments: listDocs,
      getDocument: getDoc,
      setDocument: setDoc,
      deleteDocument: deleteDoc,
      runTransaction: async (fn) => {
        maybeThrow();
        const stagedWrites: Array<() => Promise<void>> = [];
        const tx = {
          getDocument: getDoc,
          listDocuments: listDocs,
          setDocument: async (
            collectionPath: string,
            docId: string,
            value: Record<string, unknown>,
            options = { merge: true }
          ) => {
            stagedWrites.push(() => setDoc(collectionPath, docId, value, options));
          },
          deleteDocument: async (collectionPath: string, docId: string) => {
            stagedWrites.push(() => deleteDoc(collectionPath, docId));
          },
        };
        const result = await fn(tx);
        for (const write of stagedWrites) {
          await write();
        }
        return result;
      },
    },
  };
}

async function startTestServer(options?: {
  store?: GymFlowStore;
  withFirestore?: boolean;
  seedUsers?: Array<{ id: string; data: Record<string, unknown> }>;
  revokedUids?: string[];
  sendSuperAdminPhoneOtp?: (params: {
    phoneNumberE164: string;
    recaptchaToken: string;
  }) => Promise<
    | { ok: true; sessionInfo: string }
    | { ok: false; statusCode: number; code: string; error: string }
  >;
  verifySuperAdminPhoneOtp?: (params: {
    sessionInfo: string;
    code: string;
  }) => Promise<
    | { ok: true; idToken: string }
    | { ok: false; statusCode: number; code: string; error: string }
  >;
}) {
  const store = options?.store ?? new GymFlowStore();
  const fsMem = options?.withFirestore ? createInMemoryFirestoreDriver() : null;
  if (fsMem) {
    const adminUser = store.users.find((u) => u.id === AUTHORIZED_SUPER_ADMIN_USER_ID);
    if (options?.seedUsers) {
      for (const u of options.seedUsers) {
        fsMem.data.set(`users/${u.id}`, structuredClone(u.data));
      }
    } else if (adminUser) {
      fsMem.data.set(`users/${adminUser.id}`, {
        ...structuredClone(adminUser),
      });
    }
  }
  const repo = fsMem
    ? new GymFlowFirestoreRepository(fsMem.driver)
    : new GymFlowFirestoreRepository();

  const revokedUids = options?.revokedUids ?? [];
  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createApiRouter(store, {
      firestoreRepo: repo,
      requireFirestorePersistence: false,
      requireStartupHydration: false,
      adminOtpRateLimiter: new AuthRateLimiter(100, 60_000),
      revokeFirebaseTokens: async (uid) => {
        revokedUids.push(uid);
      },
      ...(options?.sendSuperAdminPhoneOtp
        ? { sendSuperAdminPhoneOtp: options.sendSuperAdminPhoneOtp }
        : {}),
      ...(options?.verifySuperAdminPhoneOtp
        ? { verifySuperAdminPhoneOtp: options.verifySuperAdminPhoneOtp }
        : {}),
      verifyFirebaseIdToken: (idToken, opts) =>
        verifyFirebaseIdToken(idToken, {
          ...opts,
          projectId: TEST_PROJECT_ID,
          publicKeysByKid: { [TEST_KID]: testPublicKeyPem },
          useAdminSdk: false,
        }),
    })
  );
  app.use('/api', apiJsonErrorHandler);

  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    store,
    repo,
    fsMem,
    revokedUids,
    baseUrl,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

describe('Super Admin Firebase Phone OTP & UID Migration Suite', () => {
  it('recognizes legacy placeholder UID values safely', () => {
    assert.equal(isLegacySuperAdminUidPlaceholder(''), true);
    assert.equal(isLegacySuperAdminUidPlaceholder(null), true);
    assert.equal(isLegacySuperAdminUidPlaceholder(undefined), true);
    assert.equal(
      isLegacySuperAdminUidPlaceholder(AUTHORIZED_SUPER_ADMIN_FIREBASE_UID),
      true
    );
    assert.equal(isLegacySuperAdminUidPlaceholder('real-fb-uid-123'), false);
  });

  it('returns safe Phone OTP config from GET /api/auth/admin/config without exposing phone number, UIDs, or secrets', async () => {
    const srv = await startTestServer();
    try {
      const res = await fetch(`${srv.baseUrl}/api/auth/admin/config`);
      assert.equal(res.status, 200);
      const raw = await res.text();
      const body = JSON.parse(raw) as Record<string, unknown>;
      assert.equal(body.authMethod, 'FIREBASE_PHONE_OTP');
      assert.equal(body.otpEnabled, true);
      assert.equal(body.uidLinked, false);
      assert.equal('adminPhoneLocal' in body, false);
      assert.equal('countryCode' in body, false);
      assert.equal('phone' in body, false);
      assert.equal('firebaseUid' in body, false);
      assert.equal('passwordHash' in body, false);
      assert.equal('setupToken' in body, false);
      assert.ok(!/82873|95294|5294|\+91/.test(raw));
    } finally {
      await srv.close();
    }
  });

  it('dispatches fixed-destination OTP, verifies code server-side, ignores client phone/UID/role, omits phone from responses and logs', async () => {
    const dispatchedPhones: string[] = [];
    const loggedLines: string[] = [];
    const origInfo = console.info;
    const origWarn = console.warn;
    console.info = (...args: unknown[]) => {
      loggedLines.push(args.map(String).join(' '));
    };
    console.warn = (...args: unknown[]) => {
      loggedLines.push(args.map(String).join(' '));
    };

    const srv = await startTestServer({
      withFirestore: true,
      sendSuperAdminPhoneOtp: async ({ phoneNumberE164, recaptchaToken }) => {
        dispatchedPhones.push(phoneNumberE164);
        assert.equal(recaptchaToken, 'valid-recaptcha-token');
        return { ok: true, sessionInfo: 'opaque-session-info-123' };
      },
      verifySuperAdminPhoneOtp: async ({ sessionInfo, code }) => {
        assert.equal(sessionInfo, 'opaque-session-info-123');
        if (code === '000000') {
          return {
            ok: false,
            statusCode: 401,
            code: 'INVALID_VERIFICATION_CODE',
            error: 'The OTP code you entered is incorrect.',
          };
        }
        if (code === '999999') {
          return {
            ok: true,
            idToken: signFirebaseJwt({
              sub: 'fb-wrong-phone-uid',
              phone_number: '+919999999999',
            }),
          };
        }
        return {
          ok: true,
          idToken: signFirebaseJwt({
            sub: 'fb-fixed-admin-uid-001',
            phone_number: '+918287395294',
          }),
        };
      },
    });

    try {
      // 1. Missing reCAPTCHA token rejected
      const missingCaptcha = await fetch(`${srv.baseUrl}/api/auth/admin/send-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(missingCaptcha.status, 400);
      assert.equal(
        ((await missingCaptcha.json()) as { code: string }).code,
        'CAPTCHA_CHECK_FAILED'
      );

      // 2. Spoofed client phone/uid/role are completely ignored on send-otp
      const sendRes = await fetch(`${srv.baseUrl}/api/auth/admin/send-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recaptchaToken: 'valid-recaptcha-token',
          phone: '+911111111111',
          phoneNumber: '+911111111111',
          uid: 'attacker-uid',
          role: 'SUPER_ADMIN',
        }),
      });
      assert.equal(sendRes.status, 200);
      const sendRaw = await sendRes.text();
      assert.ok(!/82873|95294|5294|\+91/.test(sendRaw));
      assert.deepEqual(dispatchedPhones, ['+918287395294']);
      const sendBody = JSON.parse(sendRaw) as { ok: boolean; sessionInfo: string };
      assert.equal(sendBody.ok, true);
      assert.equal(sendBody.sessionInfo, 'opaque-session-info-123');

      // 3. Wrong OTP rejected cleanly with no session cookie
      const wrongOtpRes = await fetch(`${srv.baseUrl}/api/auth/admin/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionInfo: sendBody.sessionInfo,
          otp: '000000',
        }),
      });
      assert.equal(wrongOtpRes.status, 401);
      assert.equal(
        ((await wrongOtpRes.json()) as { code: string }).code,
        'INVALID_VERIFICATION_CODE'
      );
      assert.equal(wrongOtpRes.headers.get('set-cookie'), null);

      // 4. Unauthorized Firebase phone account rejected even with valid OTP confirmation
      const wrongPhoneRes = await fetch(`${srv.baseUrl}/api/auth/admin/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionInfo: sendBody.sessionInfo,
          otp: '999999',
        }),
      });
      assert.equal(wrongPhoneRes.status, 403);
      assert.equal(
        ((await wrongPhoneRes.json()) as { code: string }).code,
        'UNAUTHORIZED_ADMIN_PHONE'
      );

      // 5. Correct OTP succeeds, links UID once, sets HttpOnly cookie, omits phone from response & /auth/me
      const okRes = await fetch(`${srv.baseUrl}/api/auth/admin/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionInfo: sendBody.sessionInfo,
          otp: '123456',
          phone: '+911111111111',
          role: 'GYM_MEMBER',
          uid: 'spoofed-uid',
        }),
      });
      assert.equal(okRes.status, 200);
      const okRaw = await okRes.text();
      assert.ok(!/82873|95294|5294|\+91/.test(okRaw), 'verify-otp response must not expose phone');
      const okBody = JSON.parse(okRaw) as {
        token: string;
        firstLoginLinked: boolean;
        user: { role: string; id: string; phone?: string };
      };
      assert.equal(okBody.user.id, AUTHORIZED_SUPER_ADMIN_USER_ID);
      assert.equal(okBody.user.role, 'SUPER_ADMIN');
      assert.equal(okBody.user.phone, undefined);
      assert.equal(okBody.firstLoginLinked, true);
      assert.ok(okRes.headers.get('set-cookie')?.includes('HttpOnly'));

      const meRes = await fetch(`${srv.baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${okBody.token}` },
      });
      assert.equal(meRes.status, 200);
      const meRaw = await meRes.text();
      assert.ok(!/82873|95294|5294|\+91/.test(meRaw), '/api/auth/me must not expose admin phone');

      // 6. Audit logs must never emit raw or masked phone digits
      const allLogs = loggedLines.join('\n');
      assert.ok(!/82873|95294|5294|\+91/.test(allLogs), 'audit logs must not contain phone digits');
    } finally {
      console.info = origInfo;
      console.warn = origWarn;
      await srv.close();
    }
  });

  it('retires obsolete Super Admin password/setup/check-phone endpoints with 410 ADMIN_PASSWORD_AUTH_RETIRED', async () => {
    const srv = await startTestServer();
    try {
      for (const route of [
        '/api/auth/admin/setup-password',
        '/api/auth/admin/password-login',
        '/api/auth/admin/rotate-password',
        '/api/auth/admin/check-phone',
      ]) {
        const res = await fetch(`${srv.baseUrl}${route}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: '+918287395294', password: 'ignored' }),
        });
        assert.equal(res.status, 410, `Expected 410 for ${route}`);
        const body = (await res.json()) as { code?: string };
        assert.equal(body.code, 'ADMIN_PASSWORD_AUTH_RETIRED');
      }
    } finally {
      await srv.close();
    }
  });

  it('authenticates authorized phone + valid Phone OTP token, migrates placeholder UID once in Firestore, sets cookie, allows repeat login, and supports logout', async () => {
    const srv = await startTestServer({ withFirestore: true });
    const realUid = 'fb-super-admin-real-uid-001';
    try {
      const idToken = signFirebaseJwt({ sub: realUid });
      const firstRes = await fetch(`${srv.baseUrl}/api/auth/admin/firebase-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      });
      assert.equal(firstRes.status, 200);
      const setCookie = firstRes.headers.get('set-cookie') ?? '';
      assert.match(setCookie, /__session=/);
      assert.match(setCookie, /HttpOnly/i);
      const firstBody = (await firstRes.json()) as {
        token: string;
        user: { id: string; role: string };
        firstLoginLinked: boolean;
      };
      assert.equal(firstBody.user.id, AUTHORIZED_SUPER_ADMIN_USER_ID);
      assert.equal(firstBody.user.role, 'SUPER_ADMIN');
      assert.equal(firstBody.firstLoginLinked, true);

      // Verify Firestore doc was atomically migrated from placeholder to real UID
      const fsAdmin = srv.fsMem!.data.get(`users/${AUTHORIZED_SUPER_ADMIN_USER_ID}`);
      assert.equal(fsAdmin?.firebaseUid, realUid);
      assert.ok(typeof fsAdmin?.firebaseLinkedAt === 'string');

      // Audit log captured UID linking and sign-in
      assert.ok(srv.store.auditLogs.some((a) => a.action === 'ADMIN_FIREBASE_UID_LINKED'));
      assert.ok(srv.store.auditLogs.some((a) => a.action === 'ADMIN_SIGN_IN'));

      // Config now reports uidLinked: true (still never leaking UID)
      const cfgAfter = (await (
        await fetch(`${srv.baseUrl}/api/auth/admin/config`)
      ).json()) as Record<string, unknown>;
      assert.equal(cfgAfter.uidLinked, true);
      assert.equal('firebaseUid' in cfgAfter, false);

      // Protected route works with session cookie and Bearer Firebase ID token
      const meCookie = await fetch(`${srv.baseUrl}/api/auth/me`, {
        headers: { Cookie: setCookie.split(';')[0] },
      });
      assert.equal(meCookie.status, 200);
      const meBearer = await fetch(`${srv.baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      assert.equal(meBearer.status, 200);

      // Platform status reports FIREBASE_PHONE_OTP mode
      const statusRes = await fetch(`${srv.baseUrl}/api/platform/firebase-status`, {
        headers: { Authorization: `Bearer ${firstBody.token}` },
      });
      assert.equal(statusRes.status, 200);
      const statusBody = (await statusRes.json()) as {
        superAdminAuth: { mode: string; otpEnabled: boolean; uidLinked: boolean };
      };
      assert.equal(statusBody.superAdminAuth.mode, 'FIREBASE_PHONE_OTP');
      assert.equal(statusBody.superAdminAuth.otpEnabled, true);
      assert.equal(statusBody.superAdminAuth.uidLinked, true);

      // Repeat login with same linked UID succeeds with firstLoginLinked === false
      const repeatRes = await fetch(`${srv.baseUrl}/api/auth/admin/firebase-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      });
      assert.equal(repeatRes.status, 200);
      const repeatBody = (await repeatRes.json()) as { firstLoginLinked: boolean };
      assert.equal(repeatBody.firstLoginLinked, false);

      // Different UID trying to claim the already-linked Super Admin account is rejected (403 UID_CONFLICT)
      const competitorToken = signFirebaseJwt({ sub: 'fb-competing-uid-999' });
      const competitorRes = await fetch(
        `${srv.baseUrl}/api/auth/admin/firebase-session`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: competitorToken }),
        }
      );
      assert.equal(competitorRes.status, 403);
      assert.equal(((await competitorRes.json()) as { code: string }).code, 'UID_CONFLICT');
      // Linked UID must remain unchanged
      assert.equal(
        srv.fsMem!.data.get(`users/${AUTHORIZED_SUPER_ADMIN_USER_ID}`)?.firebaseUid,
        realUid
      );

      // Logout clears cookie, revokes session token, and revokes Firebase refresh tokens
      const logoutRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${firstBody.token}` },
      });
      assert.equal(logoutRes.status, 200);
      assert.ok(srv.revokedUids.includes(realUid));

      const afterLogoutMe = await fetch(`${srv.baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${firstBody.token}` },
      });
      assert.equal(afterLogoutMe.status, 401);
    } finally {
      await srv.close();
    }
  });

  it('rejects wrong phone, unsupported providers (custom/anonymous/password), and invalid/expired ID tokens', async () => {
    const srv = await startTestServer({ withFirestore: true });
    try {
      // Wrong phone
      const wrongPhone = signFirebaseJwt({ phone_number: '+919999999999' });
      const wrongPhoneRes = await fetch(`${srv.baseUrl}/api/auth/admin/firebase-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: wrongPhone }),
      });
      assert.equal(wrongPhoneRes.status, 403);
      assert.equal(
        ((await wrongPhoneRes.json()) as { code: string }).code,
        'UNAUTHORIZED_ADMIN_PHONE'
      );

      // Unsupported providers
      for (const provider of ['custom', 'anonymous', 'password']) {
        const badProvToken = signFirebaseJwt({
          firebase: { sign_in_provider: provider },
        });
        const badProvRes = await fetch(`${srv.baseUrl}/api/auth/admin/firebase-session`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: badProvToken }),
        });
        assert.equal(badProvRes.status, 403, `Expected 403 for provider ${provider}`);
        assert.equal(
          ((await badProvRes.json()) as { code: string }).code,
          'UNSUPPORTED_AUTH_PROVIDER'
        );
      }

      // Expired token
      const past = Math.floor(Date.now() / 1000) - 3600;
      const expiredToken = signFirebaseJwt({ iat: past - 60, auth_time: past - 60, exp: past });
      const expiredRes = await fetch(`${srv.baseUrl}/api/auth/admin/firebase-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: expiredToken }),
      });
      assert.equal(expiredRes.status, 401);

      // Malformed / invalid token
      const invalidRes = await fetch(`${srv.baseUrl}/api/auth/admin/firebase-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'not-a-valid-jwt' }),
      });
      assert.equal(invalidRes.status, 401);

      // Custom token rejected on restore and protected Bearer routes too
      const customToken = signFirebaseJwt({ firebase: { sign_in_provider: 'custom' } });
      const restoreCustom = await fetch(`${srv.baseUrl}/api/auth/firebase-session/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: customToken }),
      });
      assert.equal(restoreCustom.status, 403);
      assert.equal(
        ((await restoreCustom.json()) as { code: string }).code,
        'UNSUPPORTED_AUTH_PROVIDER'
      );
    } finally {
      await srv.close();
    }
  });

  it('rejects inactive Super Admin, missing canonical account, and UIDs already linked to another user', async () => {
    // 1. Inactive Super Admin
    const inactiveStore = new GymFlowStore();
    const inactiveAdmin = inactiveStore.users.find(
      (u) => u.id === AUTHORIZED_SUPER_ADMIN_USER_ID
    )!;
    inactiveAdmin.active = false;
    const srvInactive = await startTestServer({ store: inactiveStore, withFirestore: true });
    try {
      const res = await fetch(`${srvInactive.baseUrl}/api/auth/admin/firebase-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: signFirebaseJwt() }),
      });
      assert.equal(res.status, 403);
      assert.equal(((await res.json()) as { code: string }).code, 'ACCOUNT_INACTIVE');
    } finally {
      await srvInactive.close();
    }

    // 2. Missing canonical Super Admin account
    const missingStore = new GymFlowStore();
    missingStore.users = missingStore.users.filter(
      (u) => u.id !== AUTHORIZED_SUPER_ADMIN_USER_ID
    );
    const srvMissing = await startTestServer({ store: missingStore, withFirestore: true });
    try {
      const res = await fetch(`${srvMissing.baseUrl}/api/auth/admin/firebase-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: signFirebaseJwt() }),
      });
      assert.equal(res.status, 403);
      assert.equal(
        ((await res.json()) as { code: string }).code,
        'SUPER_ADMIN_ACCOUNT_NOT_FOUND'
      );
    } finally {
      await srvMissing.close();
    }

    // 3. UID already linked to another user account (409 UID_ALREADY_LINKED)
    const conflictStore = new GymFlowStore();
    const takenUid = 'fb-uid-owned-by-other-user';
    const nonAdmin = conflictStore.users.find(
      (u) => u.id !== AUTHORIZED_SUPER_ADMIN_USER_ID
    )!;
    nonAdmin.firebaseUid = takenUid;
    const srvConflict = await startTestServer({
      store: conflictStore,
      withFirestore: true,
      seedUsers: [
        {
          id: AUTHORIZED_SUPER_ADMIN_USER_ID,
          data: structuredClone(
            conflictStore.users.find((u) => u.id === AUTHORIZED_SUPER_ADMIN_USER_ID)!
          ) as unknown as Record<string, unknown>,
        },
        {
          id: nonAdmin.id,
          data: structuredClone(nonAdmin) as unknown as Record<string, unknown>,
        },
      ],
    });
    try {
      const res = await fetch(`${srvConflict.baseUrl}/api/auth/admin/firebase-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: signFirebaseJwt({ sub: takenUid }) }),
      });
      assert.equal(res.status, 409);
      assert.equal(((await res.json()) as { code: string }).code, 'UID_ALREADY_LINKED');
    } finally {
      await srvConflict.close();
    }
  });
});
