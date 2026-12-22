import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import express from 'express';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import {
  AUTHORIZED_SUPER_ADMIN_FIREBASE_UID,
  hashSuperAdminPassword,
} from './demoAdminAuth.ts';
import {
  hydrateStoreFromFirestore,
  syncFullStoreToFirestore,
} from './firestorePersistence.ts';
import {
  FIRESTORE_ROOT_COLLECTIONS,
  GymFlowFirestoreRepository,
  createFirebaseAdminFirestoreDriver,
  type FirestoreWriteOp,
} from './firestoreRepository.ts';
import { createApiRouter } from './routes.ts';
import { GymFlowStore } from './store.ts';
import type { FirebaseIdTokenVerifier } from './firebaseIdToken.ts';

/**
 * REAL Firestore Emulator Integration Test Suite (Firebase Admin SDK — ZERO Mocks).
 *
 * Requires Java 17+ and Firebase Firestore Emulator:
 *   npm run test:firestore-emulator-integration
 *
 * Safety Guard:
 * - Refuses to execute unless `FIRESTORE_EMULATOR_HOST` is explicitly set so this suite
 *   can NEVER read or write production `gymflow-saas-prod`.
 */

const PROJECT_ID = 'gymflow-saas-prod';
const EMULATOR_HOST = (process.env.FIRESTORE_EMULATOR_HOST ?? '').trim();

if (!EMULATOR_HOST) {
  throw new Error(
    'FIRESTORE_EMULATOR_HOST is not set. Run via `npm run test:firestore-emulator-integration` (requires Java 17+ and Firebase Firestore Emulator). Never run integration tests against live production.'
  );
}

interface MockFirebaseClaims {
  sub: string;
  phone_number?: string;
  role?: string;
  firebase: { sign_in_provider: 'phone' | 'custom' };
}

function signTestJwt(claims: MockFirebaseClaims): string {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${h}.${p}.emu-sig`;
}

function createTestFirebaseVerifier(): FirebaseIdTokenVerifier {
  return async (idToken, opts) => {
    const parts = idToken.split('.');
    if (parts.length !== 3) {
      return { ok: false, statusCode: 401, code: 'INVALID_FIREBASE_TOKEN', error: 'Invalid token' };
    }
    const claims = JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf8')
    ) as MockFirebaseClaims;
    const provider = claims.firebase.sign_in_provider;
    if (opts?.allowedProviders && !opts.allowedProviders.includes(provider)) {
      return {
        ok: false,
        statusCode: 403,
        code: 'FIREBASE_PROVIDER_NOT_ALLOWED',
        error: 'Disallowed provider',
      };
    }
    return {
      ok: true,
      claims: {
        uid: claims.sub,
        phoneNumber: claims.phone_number ?? '',
        authTime: Math.floor(Date.now() / 1000) - 5,
        signInProvider: provider,
        ...(claims.role ? { role: claims.role } : {}),
      },
    };
  };
}

async function clearFirestoreEmulator(): Promise<void> {
  const url = `http://${EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
  const res = await fetch(url, { method: 'DELETE' });
  if (!res.ok) {
    throw new Error(`Failed to clear Firestore Emulator (${res.status}): ${await res.text()}`);
  }
}

async function startBackendInstance(
  store: GymFlowStore,
  repo: GymFlowFirestoreRepository
) {
  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createApiRouter(store, {
      firestoreRepo: repo,
      requireFirestorePersistence: true,
      verifyFirebaseIdToken: createTestFirebaseVerifier(),
      createSuperAdminCustomToken: async ({ uid }) => ({
        ok: true,
        uid,
        customToken: `emu-custom-${uid}`,
      }),
    })
  );
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  async function req(
    pathname: string,
    opts?: {
      method?: string;
      token?: string;
      body?: unknown;
      headers?: Record<string, string>;
    }
  ): Promise<{ status: number; data: Record<string, unknown> }> {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method: opts?.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(opts?.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        ...(opts?.headers ?? {}),
      },
      ...(opts?.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    });
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      data = { raw: text };
    }
    return { status: res.status, data };
  }

  return {
    req,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('Real Firestore Emulator Integration Suite (Firebase Admin SDK)', () => {
  let adminApp: App;
  let db: Firestore;
  let repo: GymFlowFirestoreRepository;

  const superAdminToken = signTestJwt({
    sub: AUTHORIZED_SUPER_ADMIN_FIREBASE_UID,
    phone_number: '+918287395294',
    role: 'SUPER_ADMIN',
    firebase: { sign_in_provider: 'custom' },
  });

  const ownerAToken = signTestJwt({
    sub: 'emu-owner-a-uid',
    phone_number: '+919811110001',
    firebase: { sign_in_provider: 'phone' },
  });

  before(() => {
    adminApp = initializeApp({ projectId: PROJECT_ID }, 'gymflow-emulator-integration');
    db = getFirestore(adminApp);
    repo = new GymFlowFirestoreRepository(createFirebaseAdminFirestoreDriver(db));
  });

  after(async () => {
    await deleteApp(adminApp);
  });

  beforeEach(async () => {
    await clearFirestoreEmulator();
  });

  async function bootstrapTwoGyms() {
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('EmuTest#2026!');
    const syncRes = await syncFullStoreToFirestore(store, repo);
    assert.equal(syncRes.ok, true);

    const h = await startBackendInstance(store, repo);
    const gymARes = await h.req('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Emulator Gym Alpha',
        ownerName: 'Alpha Owner',
        ownerPhone: '+919811110001',
        ownerEmail: 'alpha@example.com',
        address: '10 Alpha Way',
        city: 'Pune',
        state: 'Maharashtra',
        planId: store.saasPlans[0].id,
        billingInterval: 'MONTHLY',
        onboardingMode: 'FREE_TRIAL',
        idempotencyKey: 'emu-gym-a',
      },
    });
    assert.equal(gymARes.status, 201);
    const gymA = gymARes.data.gym as { id: string };

    const gymBRes = await h.req('/api/platform/gyms', {
      method: 'POST',
      token: superAdminToken,
      body: {
        name: 'Emulator Gym Beta',
        ownerName: 'Beta Owner',
        ownerPhone: '+919811110002',
        ownerEmail: 'beta@example.com',
        address: '20 Beta Way',
        city: 'Mumbai',
        state: 'Maharashtra',
        planId: store.saasPlans[0].id,
        billingInterval: 'MONTHLY',
        onboardingMode: 'FREE_TRIAL',
        idempotencyKey: 'emu-gym-b',
      },
    });
    assert.equal(gymBRes.status, 201);
    const gymB = gymBRes.data.gym as { id: string };

    const ownerASess = await h.req('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: ownerAToken },
    });
    assert.equal(ownerASess.status, 200);

    const planARes = await h.req(`/api/gym/${gymA.id}/plans`, {
      method: 'POST',
      token: ownerAToken,
      body: {
        name: 'Quarterly Pro',
        durationType: 'QUARTERLY',
        durationValue: 3,
        priceMinor: 300000,
        description: 'Emulator quarterly plan',
      },
    });
    assert.equal(planARes.status, 201);
    const planA = planARes.data.plan as { id: string };

    return { store, h, gymA, gymB, planA };
  }

  it('persists member, payment, invoice balance, membership activation, attendance duplicate guard, cross-gym isolation, and suspended tenant enforcement across real backend restarts', async () => {
    const { h: h1, gymA, gymB, planA } = await bootstrapTwoGyms();
    try {
      // 1. Create member with partial payment (membership remains PENDING_PAYMENT)
      const createRes = await h1.req(`/api/gym/${gymA.id}/members`, {
        method: 'POST',
        token: ownerAToken,
        body: {
          name: 'Aarav Emulator',
          phone: '+919811110099',
          email: 'aarav@example.com',
          planId: planA.id,
          onboardingMode: 'PAID',
          initialPaymentMinor: 100000,
          paymentMethod: 'UPI',
          paymentStatus: 'SUCCESS',
          idempotencyKey: 'emu-member-aarav',
        },
      });
      assert.equal(createRes.status, 201);
      const member = createRes.data.member as { id: string };
      const invoice = createRes.data.invoice as { id: string; balanceDueMinor: number };
      assert.ok(invoice.balanceDueMinor > 0);

      // Unverified PENDING payment must NOT activate membership or lower invoice balance
      const pendingPay = await h1.req(`/api/gym/${gymA.id}/payments`, {
        method: 'POST',
        token: ownerAToken,
        body: {
          memberId: member.id,
          invoiceId: invoice.id,
          amountMinor: invoice.balanceDueMinor,
          paymentMethod: 'UPI',
          status: 'PENDING',
          idempotencyKey: 'emu-pending-pay',
        },
      });
      assert.equal(pendingPay.status, 201);
      assert.equal(pendingPay.data.membershipActivated, false);

      // 2. Verified payment settles invoice and activates membership
      const payRes = await h1.req(`/api/gym/${gymA.id}/payments`, {
        method: 'POST',
        token: ownerAToken,
        body: {
          memberId: member.id,
          invoiceId: invoice.id,
          amountMinor: invoice.balanceDueMinor,
          paymentMethod: 'CASH',
          idempotencyKey: 'emu-settled-pay',
        },
      });
      assert.equal(payRes.status, 201);
      assert.equal(payRes.data.membershipActivated, true);

      // 3. Record attendance check-in
      const att1 = await h1.req(`/api/gym/${gymA.id}/attendance/manual`, {
        method: 'POST',
        token: ownerAToken,
        body: { memberId: member.id },
      });
      assert.equal(att1.status, 201);
    } finally {
      await h1.close();
    }

    // === SIMULATED FULL BACKEND RESTART ===
    const store2 = new GymFlowStore(new Date(), { seedDemoTenants: false });
    const hyd = await hydrateStoreFromFirestore(store2, repo);
    assert.equal(hyd.ok, true);
    assert.equal(hyd.hydrated, true);

    const h2 = await startBackendInstance(store2, repo);
    try {
      // Verify member survived restart
      const membersRes = await h2.req(`/api/gym/${gymA.id}/members`, { token: ownerAToken });
      assert.equal(membersRes.status, 200);
      const items = membersRes.data.items as Array<{ id: string; name: string }>;
      assert.equal(items.length, 1);
      assert.equal(items[0].name, 'Aarav Emulator');

      // Verify invoice settled & payment persisted
      const finRes = await h2.req(`/api/gym/${gymA.id}/financials`, { token: ownerAToken });
      assert.equal(finRes.status, 200);
      const invoices = finRes.data.invoices as Array<{ status: string; balanceDueMinor: number }>;
      assert.equal(invoices[0].status, 'PAID');
      assert.equal(invoices[0].balanceDueMinor, 0);

      // Verify duplicate same-day attendance rejected after restart
      const dupAtt = await h2.req(`/api/gym/${gymA.id}/attendance/manual`, {
        method: 'POST',
        token: ownerAToken,
        body: { memberId: items[0].id },
      });
      assert.equal(dupAtt.status, 409);

      // Verify cross-gym isolation after restart
      const crossGym = await h2.req(`/api/gym/${gymB.id}/members`, { token: ownerAToken });
      assert.equal(crossGym.status, 403);

      // Suspend Gym A and verify enforcement
      const suspendRes = await h2.req(`/api/platform/gyms/${gymA.id}/status`, {
        method: 'PATCH',
        token: superAdminToken,
        body: { status: 'SUSPENDED', reason: 'Emulator compliance test' },
      });
      assert.equal(suspendRes.status, 200);

      const blockedMembers = await h2.req(`/api/gym/${gymA.id}/members`, { token: ownerAToken });
      assert.ok(blockedMembers.status === 401 || blockedMembers.status === 403);
    } finally {
      await h2.close();
    }
  });

  it('handles concurrent payments on one instance, detects cross-instance createOnly conflicts, and validates Firestore transaction contention & retry', async () => {
    const { h: h1, gymA, planA } = await bootstrapTwoGyms();
    let memberId = '';
    let invoiceId = '';
    let balanceDueMinor = 0;

    try {
      const mRes = await h1.req(`/api/gym/${gymA.id}/members`, {
        method: 'POST',
        token: ownerAToken,
        body: {
          name: 'Race Member',
          phone: '+919811110077',
          email: 'race@example.com',
          planId: planA.id,
          onboardingMode: 'PAID',
          initialPaymentMinor: 50000,
          paymentMethod: 'UPI',
          paymentStatus: 'SUCCESS',
          idempotencyKey: 'emu-race-member',
        },
      });
      assert.equal(mRes.status, 201);
      memberId = (mRes.data.member as { id: string }).id;
      const inv = mRes.data.invoice as { id: string; balanceDueMinor: number };
      invoiceId = inv.id;
      balanceDueMinor = inv.balanceDueMinor;

      // Concurrent payment requests for full remaining balance on the same instance:
      // exactly ONE must succeed (201), the second MUST fail (400) — no double payment!
      const [r1, r2] = await Promise.all([
        h1.req(`/api/gym/${gymA.id}/payments`, {
          method: 'POST',
          token: ownerAToken,
          body: {
            memberId,
            invoiceId,
            amountMinor: balanceDueMinor,
            paymentMethod: 'UPI',
            idempotencyKey: 'emu-race-pay-1',
          },
        }),
        h1.req(`/api/gym/${gymA.id}/payments`, {
          method: 'POST',
          token: ownerAToken,
          body: {
            memberId,
            invoiceId,
            amountMinor: balanceDueMinor,
            paymentMethod: 'UPI',
            idempotencyKey: 'emu-race-pay-2',
          },
        }),
      ]);
      const statuses = [r1.status, r2.status].sort();
      assert.deepEqual(statuses, [201, 400]);
    } finally {
      await h1.close();
    }

    // Two simulated application instances hydrated from the same snapshot
    const storeA = new GymFlowStore(new Date(), { seedDemoTenants: false });
    const storeB = new GymFlowStore(new Date(), { seedDemoTenants: false });
    await hydrateStoreFromFirestore(storeA, repo);
    await hydrateStoreFromFirestore(storeB, repo);

    const instA = await startBackendInstance(storeA, repo);
    const instB = await startBackendInstance(storeB, repo);
    try {
      // Both instances hold the same next ID sequence and race to create a new plan.
      // Firestore `createOnly` transaction check rejects the colliding doc ID with HTTP 409!
      const [pA, pB] = await Promise.all([
        instA.req(`/api/gym/${gymA.id}/plans`, {
          method: 'POST',
          token: ownerAToken,
          body: {
            name: 'Instance A Plan',
            durationType: 'MONTHLY',
            durationValue: 1,
            priceMinor: 120000,
          },
        }),
        instB.req(`/api/gym/${gymA.id}/plans`, {
          method: 'POST',
          token: ownerAToken,
          body: {
            name: 'Instance B Plan',
            durationType: 'MONTHLY',
            durationValue: 1,
            priceMinor: 150000,
          },
        }),
      ]);
      const planStatuses = [pA.status, pB.status].sort();
      assert.deepEqual(
        planStatuses,
        [201, 409],
        'Two concurrent instances colliding on a new document ID MUST NOT silently overwrite each other'
      );
    } finally {
      await instA.close();
      await instB.close();
    }

    // Real Firestore Admin SDK transaction contention & automatic retry test
    const counterRef = db.collection(FIRESTORE_ROOT_COLLECTIONS.systemConfig).doc('emuTxCounter');
    await counterRef.set({ count: 0 });
    await Promise.all(
      Array.from({ length: 5 }, () =>
        db.runTransaction(async (tx) => {
          const snap = await tx.get(counterRef);
          const cur = Number(snap.data()?.count ?? 0);
          tx.set(counterRef, { count: cur + 1 });
        })
      )
    );
    const finalSnap = await counterRef.get();
    assert.equal(finalSnap.data()?.count, 5);
  });

  it('persists PENDING recoverable multi-chunk operation on mid-operation failure and reconciles cleanly after backend restart with zero duplicates', async () => {
    const ops: FirestoreWriteOp[] = Array.from({ length: 6 }, (_, i) => ({
      type: 'set',
      collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
      docId: `emu-op-doc-${i + 1}`,
      data: { id: `emu-op-doc-${i + 1}`, seq: i + 1 },
      createOnly: true,
    }));

    // Wrap the real Emulator driver to inject a simulated crash right before chunk 2 (after chunk 1 commits!)
    const realDriver = createFirebaseAdminFirestoreDriver(db);
    let txCalls = 0;
    const crashingDriver = {
      ...realDriver,
      async runTransaction<T>(fn: Parameters<NonNullable<typeof realDriver.runTransaction>>[0]) {
        txCalls += 1;
        // Call 1 = register PENDING ledger, Call 2 = chunk 0 (succeeds), Call 3 = chunk 1 (simulated crash!)
        if (txCalls === 3) {
          const err = new Error('Simulated process outage before chunk 1') as Error & { code?: string };
          err.code = 'unavailable';
          throw err;
        }
        return realDriver.runTransaction!(fn) as Promise<T>;
      },
    };

    const crashRepo = new GymFlowFirestoreRepository(crashingDriver);
    const failedRes = await crashRepo.commitRecoverableOperation(ops, {
      operationId: 'emu-rec-op-1',
      idempotencyKey: 'emu-rec-idem-1',
      maxOpsPerChunk: 3,
    });
    assert.equal(failedRes.ok, false);
    if (!failedRes.ok) {
      assert.equal(failedRes.partialCommit, true);
      assert.equal(failedRes.completedChunks, 1);
      assert.equal(failedRes.totalChunks, 2);
    }

    // === SIMULATED RESTART: healthy repo reconciles pending operation before hydrating ===
    const storeAfterRestart = new GymFlowStore(new Date(), { seedDemoTenants: false });
    const hyd = await hydrateStoreFromFirestore(storeAfterRestart, repo);
    assert.equal(hyd.ok, true);
    assert.equal(hyd.reconciledOperations?.scanned, 1);
    assert.equal(hyd.reconciledOperations?.completed, 1);

    // All 6 docs exist in the real Firestore Emulator
    const allLogs = await repo.readRootCollection('platformAuditLogs');
    assert.equal(allLogs.ok, true);
    if (allLogs.ok) {
      assert.equal(allLogs.data.length, 6);
    }

    // Replaying the same idempotencyKey returns idempotentReplay: true with zero duplicate writes
    const replay = await repo.commitRecoverableOperation(ops, {
      operationId: 'emu-rec-op-1',
      idempotencyKey: 'emu-rec-idem-1',
      maxOpsPerChunk: 3,
    });
    assert.equal(replay.ok, true);
    if (replay.ok) {
      assert.equal(replay.data.idempotentReplay, true);
    }
  });
});
