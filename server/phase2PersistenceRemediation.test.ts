import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, it } from 'node:test';
import express from 'express';
import {
  AUTHORIZED_SUPER_ADMIN_FIREBASE_UID,
  getAuthorizedSuperAdminPhone,
  hashSuperAdminPassword,
} from './demoAdminAuth.ts';
import type { FirebaseIdTokenVerifier } from './firebaseIdToken.ts';
import {
  FIRESTORE_ROOT_COLLECTIONS,
  GYM_RUNTIME_META_DOC_PREFIX,
  GymFlowFirestoreRepository,
  RUNTIME_META_CONFIG_DOC_ID,
  buildRecoverableOpDocId,
  type FirestoreCollectionDriver,
  type FirestoreTransactionContext,
} from './firestoreRepository.ts';
import {
  FirestorePersistenceCoordinator,
  hydrateStoreFromFirestore,
  syncFullStoreToFirestore,
} from './firestorePersistence.ts';
import { createApiRouter } from './routes.ts';
import { startServerScheduler } from './scheduler.ts';
import { GymFlowStore, MAX_MEMBER_IDEMPOTENCY_PER_GYM } from './store.ts';

/**
 * Phase 2 Controlled Firestore Persistence Remediation — Local Transactional-Driver Test Suite.
 *
 * IMPORTANT: These tests use an in-memory transactional `FirestoreCollectionDriver` that enforces
 * real Firestore transaction semantics (reads-before-writes, rollback on throw, lexicographical
 * collection listing, optimistic concurrency `_persistVersion` verification). They validate
 * application logic and middleware invariants locally, and do NOT substitute for running
 * `npm run test:firestore-emulator-integration` against a live Firestore Emulator (Java 17+).
 */

function createStrictTransactionalDriver() {
  const db = new Map<string, Map<string, Record<string, unknown>>>();
  let failReads = false;
  let failWrites = false;
  let listOrderMode: 'LEXICOGRAPHICAL' | 'REVERSE' = 'LEXICOGRAPHICAL';

  const getCol = (colPath: string) => {
    let col = db.get(colPath);
    if (!col) {
      col = new Map();
      db.set(colPath, col);
    }
    return col;
  };

  const cloneDb = () => {
    const snap = new Map<string, Map<string, Record<string, unknown>>>();
    for (const [colPath, col] of db.entries()) {
      const colCopy = new Map<string, Record<string, unknown>>();
      for (const [id, data] of col.entries()) {
        colCopy.set(id, structuredClone(data));
      }
      snap.set(colPath, colCopy);
    }
    return snap;
  };

  const restoreDb = (snap: Map<string, Map<string, Record<string, unknown>>>) => {
    db.clear();
    for (const [colPath, col] of snap.entries()) {
      db.set(colPath, col);
    }
  };

  const driver: FirestoreCollectionDriver = {
    async listDocuments(colPath) {
      if (failReads) {
        const err = new Error('Simulated Firestore read outage') as Error & { code?: string };
        err.code = 'unavailable';
        throw err;
      }
      const col = db.get(colPath);
      if (!col) return [];
      const entries = Array.from(col.entries()).sort(([a], [b]) =>
        listOrderMode === 'LEXICOGRAPHICAL' ? a.localeCompare(b) : b.localeCompare(a)
      );
      return entries.map(([id, data]) => ({ id, data: structuredClone(data) }));
    },
    async getDocument(colPath, docId) {
      if (failReads) {
        const err = new Error('Simulated Firestore read outage') as Error & { code?: string };
        err.code = 'unavailable';
        throw err;
      }
      const raw = db.get(colPath)?.get(docId);
      return raw ? structuredClone(raw) : null;
    },
    async setDocument(colPath, docId, data, options) {
      if (failWrites) {
        const err = new Error('Simulated Firestore write outage') as Error & { code?: string };
        err.code = 'unavailable';
        throw err;
      }
      const col = getCol(colPath);
      if (options?.merge && col.has(docId)) {
        col.set(docId, { ...col.get(docId)!, ...structuredClone(data) });
      } else {
        col.set(docId, structuredClone(data));
      }
    },
    async deleteDocument(colPath, docId) {
      if (failWrites) {
        const err = new Error('Simulated Firestore write outage') as Error & { code?: string };
        err.code = 'unavailable';
        throw err;
      }
      db.get(colPath)?.delete(docId);
    },
    async runTransaction<T>(fn: (tx: FirestoreTransactionContext) => Promise<T>): Promise<T> {
      if (failWrites) {
        const err = new Error('Simulated Firestore tx outage') as Error & { code?: string };
        err.code = 'unavailable';
        throw err;
      }
      const backup = cloneDb();
      let hasWritten = false;
      const pendingWrites: Array<() => void> = [];

      const tx: FirestoreTransactionContext = {
        async getDocument(colPath, docId) {
          if (hasWritten) {
            throw new Error(
              'Firestore transaction violation: all reads must execute before any writes.'
            );
          }
          const raw = db.get(colPath)?.get(docId);
          return raw ? structuredClone(raw) : null;
        },
        setDocument(colPath, docId, data, options) {
          hasWritten = true;
          pendingWrites.push(() => {
            const col = getCol(colPath);
            if (options?.merge && col.has(docId)) {
              col.set(docId, { ...col.get(docId)!, ...structuredClone(data) });
            } else {
              col.set(docId, structuredClone(data));
            }
          });
        },
        deleteDocument(colPath, docId) {
          hasWritten = true;
          pendingWrites.push(() => {
            db.get(colPath)?.delete(docId);
          });
        },
      };

      try {
        const result = await fn(tx);
        for (const w of pendingWrites) w();
        return result;
      } catch (err) {
        restoreDb(backup);
        throw err;
      }
    },
  };

  return {
    db,
    driver,
    setFailReads: (v: boolean) => {
      failReads = v;
    },
    setFailWrites: (v: boolean) => {
      failWrites = v;
    },
    setListOrderMode: (m: 'LEXICOGRAPHICAL' | 'REVERSE') => {
      listOrderMode = m;
    },
  };
}

const SUPER_ADMIN_TOKEN = 'sa.jwt.token';
const OWNER_A_TOKEN = 'ownera.jwt.token';
const OWNER_B_TOKEN = 'ownerb.jwt.token';

function buildTokenVerifier(
  delayMsByToken?: Record<string, number>
): FirebaseIdTokenVerifier {
  return async (token: string) => {
    const delay = delayMsByToken?.[token] ?? 0;
    if (delay > 0) {
      await new Promise((r) => setTimeout(r, delay));
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (token === SUPER_ADMIN_TOKEN) {
      return {
        ok: true,
        claims: {
          uid: 'fb-p2-admin-1',
          phoneNumber: getAuthorizedSuperAdminPhone(),
          signInProvider: 'phone',
          role: 'SUPER_ADMIN',
          superAdmin: true,
          authTime: nowSec,
          issuedAt: nowSec,
          expiresAt: nowSec + 3600,
        },
      };
    }
    if (token === OWNER_A_TOKEN) {
      return {
        ok: true,
        claims: {
          uid: 'fb-owner-a-p2',
          phoneNumber: '+919844440001',
          signInProvider: 'phone',
          authTime: nowSec,
          issuedAt: nowSec,
          expiresAt: nowSec + 3600,
        },
      };
    }
    if (token === OWNER_B_TOKEN) {
      return {
        ok: true,
        claims: {
          uid: 'fb-owner-b-p2',
          phoneNumber: '+919844440002',
          signInProvider: 'phone',
          authTime: nowSec,
          issuedAt: nowSec,
          expiresAt: nowSec + 3600,
        },
      };
    }
    return {
      ok: false,
      statusCode: 401,
      code: 'TOKEN_INVALID',
      error: 'Invalid test token.',
    };
  };
}

async function mountServer(params: {
  store: GymFlowStore;
  repo: GymFlowFirestoreRepository;
  coordinator?: FirestorePersistenceCoordinator;
  delayMsByToken?: Record<string, number>;
  requireFirestorePersistence?: boolean;
  requireStartupHydration?: boolean;
  singleTxMaxOps?: number;
  maxOpsPerChunk?: number;
}) {
  const adminUser = params.store.users.find((u) => u.id === 'usr-platform-admin');
  if (adminUser && adminUser.firebaseUid === AUTHORIZED_SUPER_ADMIN_FIREBASE_UID) {
    adminUser.firebaseUid = 'fb-p2-admin-1';
  }
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(
    '/api',
    createApiRouter(params.store, {
      firestoreRepo: params.repo,
      persistenceCoordinator: params.coordinator,
      requireFirestorePersistence: params.requireFirestorePersistence ?? true,
      requireStartupHydration: params.requireStartupHydration,
      singleTxMaxOps: params.singleTxMaxOps,
      maxOpsPerChunk: params.maxOpsPerChunk,
      verifyFirebaseIdToken: buildTokenVerifier(params.delayMsByToken),
    })
  );
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const req = async (
    urlPath: string,
    opts?: {
      method?: string;
      token?: string;
      headers?: Record<string, string>;
      body?: Record<string, unknown>;
      signal?: AbortSignal;
    }
  ) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(opts?.headers ?? {}),
    };
    if (opts?.token) {
      headers.Authorization = `Bearer ${opts.token}`;
    }
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: opts?.method ?? 'GET',
      headers,
      body: opts?.body ? JSON.stringify(opts.body) : undefined,
      signal: opts?.signal,
    });
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      data = { raw: text };
    }
    return { status: res.status, data };
  };

  return {
    baseUrl,
    req,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function seedGymAndPlan(
  h: Awaited<ReturnType<typeof mountServer>>,
  store: GymFlowStore,
  cfg: { name: string; ownerPhone: string; ownerEmail: string; ownerToken: string; idem: string }
) {
  const gymRes = await h.req('/api/platform/gyms', {
    method: 'POST',
    token: SUPER_ADMIN_TOKEN,
    body: {
      name: cfg.name,
      ownerName: `${cfg.name} Owner`,
      ownerPhone: cfg.ownerPhone,
      ownerEmail: cfg.ownerEmail,
      address: '100 Main St',
      city: 'Bengaluru',
      state: 'Karnataka',
      planId: store.saasPlans[0].id,
      billingInterval: 'MONTHLY',
      onboardingMode: 'FREE_TRIAL',
      idempotencyKey: cfg.idem,
    },
  });
  assert.equal(gymRes.status, 201, JSON.stringify(gymRes.data));
  const gym = gymRes.data.gym as { id: string };

  const linkRes = await h.req('/api/auth/owner/firebase-session', {
    method: 'POST',
    body: { idToken: cfg.ownerToken },
  });
  assert.equal(linkRes.status, 200, JSON.stringify(linkRes.data));

  const planRes = await h.req(`/api/gym/${gym.id}/plans`, {
    method: 'POST',
    token: cfg.ownerToken,
    body: {
      name: 'Standard Monthly',
      durationType: 'MONTHLY',
      durationValue: 1,
      priceMinor: 200000,
    },
  });
  assert.equal(planRes.status, 201, JSON.stringify(planRes.data));
  const plan = planRes.data.plan as { id: string };

  return { gym, plan };
}

describe('Phase 2 Firestore Persistence Remediation (F1–F12 + 14 End-to-End Scenarios)', () => {
  it('F4: strips plaintext passwords from Firestore metadata, returns redacted replay, partitions per-gym runtimeMeta, and enforces bounded capacity', async () => {
    const ctrl = createStrictTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store1 = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store1.superAdminClaimedPasswordHash = hashSuperAdminPassword('P2Test#2026!');
    await syncFullStoreToFirestore(store1, repo);

    const h1 = await mountServer({ store: store1, repo });
    try {
      const { gym, plan } = await seedGymAndPlan(h1, store1, {
        name: 'Alpha Privacy Gym',
        ownerPhone: '+919844440001',
        ownerEmail: 'alpha-owner@example.com',
        ownerToken: OWNER_A_TOKEN,
        idem: 'p2-f4-gym',
      });

      const secretPass = 'SuperSecretMember#99!';
      const createRes = await h1.req(`/api/gym/${gym.id}/members`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        body: {
          name: 'Neha Secure',
          phone: '+919844441001',
          email: 'neha.secure@example.com',
          password: secretPass,
          planId: plan.id,
          onboardingMode: 'PAID',
          initialPaymentMinor: 200000,
          paymentMethod: 'UPI',
          paymentStatus: 'SUCCESS',
          idempotencyKey: 'f4-idem-neha',
        },
      });
      assert.equal(createRes.status, 201);
      assert.equal(
        (createRes.data.credentials as { password: string }).password,
        secretPass,
        'Initial member creation returns the assigned password once'
      );

      // Inspect raw Firestore docs: ZERO plaintext password anywhere in systemConfig
      const globalMeta = ctrl.db
        .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
        ?.get(RUNTIME_META_CONFIG_DOC_ID);
      const gymMeta = ctrl.db
        .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
        ?.get(`${GYM_RUNTIME_META_DOC_PREFIX}${gym.id}`);
      assert.ok(globalMeta, 'Platform runtimeMeta must exist');
      assert.ok(gymMeta, 'Partitioned per-gym runtimeMeta must exist');
      assert.ok(
        !JSON.stringify(globalMeta).includes(secretPass),
        'Global runtimeMeta MUST NEVER contain plaintext member password'
      );
      assert.ok(
        !JSON.stringify(gymMeta).includes(secretPass),
        'Per-gym runtimeMeta MUST NEVER contain plaintext member password'
      );
      assert.equal(
        globalMeta.memberCreationIdempotency,
        undefined,
        'Per-gym memberCreationIdempotency must be partitioned OUT of global runtimeMeta'
      );

      // Simulate restart + idempotent replay -> returns redacted credentials without duplicate member
      const store2 = new GymFlowStore(new Date(), { seedDemoTenants: false });
      const hyd = await hydrateStoreFromFirestore(store2, repo);
      assert.equal(hyd.ok, true);
      const h2 = await mountServer({ store: store2, repo });
      try {
        const replayRes = await h2.req(`/api/gym/${gym.id}/members`, {
          method: 'POST',
          token: OWNER_A_TOKEN,
          body: {
            name: 'Neha Secure',
            phone: '+919844441001',
            email: 'neha.secure@example.com',
            planId: plan.id,
            onboardingMode: 'PAID',
            initialPaymentMinor: 200000,
            paymentMethod: 'UPI',
            paymentStatus: 'SUCCESS',
            idempotencyKey: 'f4-idem-neha',
          },
        });
        assert.equal(replayRes.status, 200);
        assert.equal(replayRes.data.idempotentReplay, true);
        const replayCreds = replayRes.data.credentials as {
          email: string;
          password: string | null;
          passwordRedacted?: boolean;
        };
        assert.equal(replayCreds.password, null);
        assert.equal(replayCreds.passwordRedacted, true);
        assert.equal(store2.members.length, 1);

        // Verify per-gym idempotency map stays bounded at MAX_MEMBER_IDEMPOTENCY_PER_GYM
        for (let i = 0; i < MAX_MEMBER_IDEMPOTENCY_PER_GYM + 25; i += 1) {
          (
            store2 as unknown as {
              setMemberCreationIdempotency: (
                g: string,
                k: string,
                e: Record<string, unknown>
              ) => void;
            }
          ).setMemberCreationIdempotency(gym.id, `bulk-key-${i}`, {
            memberId: `mem-bulk-${i}`,
            membershipId: null,
            invoiceId: null,
            paymentId: null,
            email: '',
            createdAt: new Date().toISOString(),
          });
        }
        const exported = store2.exportGymRuntimeMeta(gym.id);
        const keys = Object.keys(
          exported.memberCreationIdempotency as Record<string, unknown>
        );
        assert.equal(keys.length, MAX_MEMBER_IDEMPOTENCY_PER_GYM);
      } finally {
        await h2.close();
      }
    } finally {
      await h1.close();
    }
  });

  it('F6 & F11: startup hydration failure fails closed (503) for both writes and reads, preserves existing production metadata, and recovers cleanly once Firestore returns', async () => {
    const ctrl = createStrictTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);

    // Seed existing production data in Firestore
    const prodStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    prodStore.superAdminClaimedPasswordHash = hashSuperAdminPassword('P2Test#2026!');
    await syncFullStoreToFirestore(prodStore, repo);
    const hProd = await mountServer({ store: prodStore, repo });
    let prodGymId = '';
    try {
      const { gym } = await seedGymAndPlan(hProd, prodStore, {
        name: 'Existing Prod Gym',
        ownerPhone: '+919844440001',
        ownerEmail: 'prod-owner@example.com',
        ownerToken: OWNER_A_TOKEN,
        idem: 'p2-f6-prod-gym',
      });
      prodGymId = gym.id;
    } finally {
      await hProd.close();
    }
    const metaBeforeOutage = structuredClone(
      ctrl.db
        .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
        ?.get(RUNTIME_META_CONFIG_DOC_ID)
    );

    // Boot a brand-new cold-start store while Firestore reads are failing!
    ctrl.setFailReads(true);
    const coldStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    const failedHyd = await hydrateStoreFromFirestore(coldStore, repo);
    assert.equal(failedHyd.ok, false);
    assert.equal(coldStore.startupHydrationState, 'FAILED');

    const hCold = await mountServer({ store: coldStore, repo });
    try {
      // Mutating request MUST fail closed (503) and NEVER overwrite production runtimeMeta
      const writeWhileFailed = await hCold.req('/api/platform/gyms', {
        method: 'POST',
        token: SUPER_ADMIN_TOKEN,
        body: { name: 'Should Not Overwrite' },
      });
      assert.equal(writeWhileFailed.status, 503);
      assert.equal(writeWhileFailed.data.code, 'FIRESTORE_STARTUP_HYDRATION_REQUIRED');

      // Non-mutating business GET MUST also fail closed (503) instead of serving empty state (F11)
      const readWhileFailed = await hCold.req(`/api/gym/${prodGymId}/members`, {
        method: 'GET',
        token: OWNER_A_TOKEN,
      });
      assert.equal(readWhileFailed.status, 503);
      assert.equal(readWhileFailed.data.code, 'FIRESTORE_STARTUP_HYDRATION_REQUIRED');

      // Health/config probe still responds so Cloud Run health checks stay observable
      const cfgProbe = await hCold.req('/api/auth/admin/config', { method: 'GET' });
      assert.equal(cfgProbe.status, 200);

      // Verify existing production metadata was completely untouched!
      assert.deepEqual(
        ctrl.db
          .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
          ?.get(RUNTIME_META_CONFIG_DOC_ID),
        metaBeforeOutage
      );

      // Restore Firestore connectivity -> next request automatically hydrates and succeeds!
      ctrl.setFailReads(false);
      const readAfterRecovery = await hCold.req(`/api/gym/${prodGymId}/members`, {
        method: 'GET',
        token: OWNER_A_TOKEN,
      });
      assert.equal(readAfterRecovery.status, 200);
      assert.equal(coldStore.startupHydrationState, 'HYDRATED');
      assert.ok(coldStore.gyms.some((g) => g.id === prodGymId));
    } finally {
      await hCold.close();
    }
  });

  it('F3 & F2: rejects invalid paymentStatus (HTTP 400), keeps PENDING/FAILED non-activating, and atomically rolls back member/membership/invoice when initial payment fails', async () => {
    const ctrl = createStrictTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P2Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    const h = await mountServer({ store, repo });
    try {
      const { gym, plan } = await seedGymAndPlan(h, store, {
        name: 'Strict Validation Gym',
        ownerPhone: '+919844440001',
        ownerEmail: 'strict@example.com',
        ownerToken: OWNER_A_TOKEN,
        idem: 'p2-f3-gym',
      });

      // 1. Invalid paymentStatus on member creation -> MUST return 400 (never coerced to SUCCESS)
      const badCreate = await h.req(`/api/gym/${gym.id}/members`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        body: {
          name: 'Invalid Status Member',
          phone: '+919844442001',
          email: 'badstatus@example.com',
          planId: plan.id,
          onboardingMode: 'PAID',
          initialPaymentMinor: 200000,
          paymentMethod: 'UPI',
          paymentStatus: 'COMPLETED',
        },
      });
      assert.equal(badCreate.status, 400);
      assert.equal(store.members.length, 0);
      assert.equal(store.memberships.length, 0);
      assert.equal(store.invoices.length, 0);

      // 2. Future paymentDate during member creation -> MUST fail AND roll back member/membership/invoice completely (F2)
      const seqBeforeFail = Number(store.exportRuntimeMeta().idSeq);
      const futurePayRes = await h.req(`/api/gym/${gym.id}/members`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        body: {
          name: 'Rollback Member',
          phone: '+919844442002',
          email: 'rollback@example.com',
          planId: plan.id,
          onboardingMode: 'PAID',
          initialPaymentMinor: 200000,
          paymentMethod: 'UPI',
          paymentStatus: 'SUCCESS',
          paymentDate: '2099-12-31',
        },
      });
      assert.equal(futurePayRes.status, 400);
      assert.equal(store.members.length, 0, 'Member must be rolled back on initial payment failure');
      assert.equal(store.memberships.length, 0, 'Membership must be rolled back');
      assert.equal(store.invoices.length, 0, 'Invoice must be rolled back');
      assert.equal(store.payments.length, 0, 'Payment must not exist');
      assert.equal(
        Number(store.exportRuntimeMeta().idSeq),
        seqBeforeFail,
        'Counters must not burn when payment fails'
      );

      // 3. PENDING and FAILED initial payments must NOT activate membership or reduce balance
      const pendingMemberRes = await h.req(`/api/gym/${gym.id}/members`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        body: {
          name: 'Pending Member',
          phone: '+919844442003',
          email: 'pending@example.com',
          planId: plan.id,
          onboardingMode: 'PAID',
          initialPaymentMinor: 200000,
          paymentMethod: 'UPI',
          paymentStatus: 'PENDING',
        },
      });
      assert.equal(pendingMemberRes.status, 201);
      assert.equal(
        (pendingMemberRes.data.membership as { paymentActivationStatus: string })
          .paymentActivationStatus,
        'PENDING_PAYMENT'
      );
      assert.equal(
        (pendingMemberRes.data.invoice as { balanceDueMinor: number }).balanceDueMinor,
        (pendingMemberRes.data.invoice as { totalMinor: number }).totalMinor
      );

      const failedMemberRes = await h.req(`/api/gym/${gym.id}/members`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        body: {
          name: 'Failed Pay Member',
          phone: '+919844442004',
          email: 'failedpay@example.com',
          planId: plan.id,
          onboardingMode: 'PAID',
          initialPaymentMinor: 200000,
          paymentMethod: 'UPI',
          paymentStatus: 'FAILED',
        },
      });
      assert.equal(failedMemberRes.status, 201);
      const failedMember = failedMemberRes.data.member as { id: string };
      const failedInvoice = failedMemberRes.data.invoice as { id: string; totalMinor: number; balanceDueMinor: number };
      assert.equal(
        (failedMemberRes.data.membership as { paymentActivationStatus: string })
          .paymentActivationStatus,
        'PENDING_PAYMENT'
      );
      assert.equal(failedInvoice.balanceDueMinor, failedInvoice.totalMinor);

      // 4. Invalid status on POST /payments and POST /memberships/renew -> HTTP 400
      const badPay = await h.req(`/api/gym/${gym.id}/payments`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        body: {
          invoiceId: failedInvoice.id,
          amountMinor: failedInvoice.totalMinor,
          paymentMethod: 'UPI',
          status: 'PAID_OK',
        },
      });
      assert.equal(badPay.status, 400);

      const badRenew = await h.req(`/api/gym/${gym.id}/memberships/renew`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        body: {
          memberId: failedMember.id,
          planId: plan.id,
          initialPaymentMinor: 200000,
          paymentStatus: 'COMPLETED',
        },
      });
      assert.equal(badRenew.status, 400);

      // 5. Renewal with failing payment (future paymentDate) -> rolls back membership & invoice cleanly (F2)
      const msCountBefore = store.memberships.length;
      const invCountBefore = store.invoices.length;
      const failRenew = await h.req(`/api/gym/${gym.id}/memberships/renew`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        body: {
          memberId: failedMember.id,
          planId: plan.id,
          initialPaymentMinor: 200000,
          paymentMethod: 'UPI',
          paymentDate: '2099-05-01',
        },
      });
      assert.equal(failRenew.status, 400);
      assert.equal(store.memberships.length, msCountBefore);
      assert.equal(store.invoices.length, invCountBefore);
    } finally {
      await h.close();
    }
  });

  it('F5 & F10: deterministic membership selection across lexicographical/reversed hydration, trial conversion history preserved, and unpaid immediate renewal does NOT shadow active paid membership', async () => {
    const ctrl = createStrictTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store1 = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store1.superAdminClaimedPasswordHash = hashSuperAdminPassword('P2Test#2026!');
    await syncFullStoreToFirestore(store1, repo);

    const h1 = await mountServer({ store: store1, repo });
    let gymId = '';
    let planId = '';
    let trialMemberId = '';
    let paidMemberId = '';
    let paidActiveMsId = '';
    let paidRenewalMsId = '';
    try {
      const { gym, plan } = await seedGymAndPlan(h1, store1, {
        name: 'Order Determinism Gym',
        ownerPhone: '+919844440001',
        ownerEmail: 'det@example.com',
        ownerToken: OWNER_A_TOKEN,
        idem: 'p2-f5-gym',
      });
      gymId = gym.id;
      planId = plan.id;

      // 1. Trial member -> full paid conversion (trial record preserved alongside new paid membership)
      const trialRes = await h1.req(`/api/gym/${gymId}/members`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        body: {
          name: 'Trial To Paid',
          phone: '+919844443001',
          email: 'trial2paid@example.com',
          onboardingMode: 'TRIAL',
          trialDays: 7,
        },
      });
      assert.equal(trialRes.status, 201);
      trialMemberId = (trialRes.data.member as { id: string }).id;
      const trialMsId = (trialRes.data.membership as { id: string }).id;

      const convRes = await h1.req(`/api/gym/${gymId}/memberships/renew`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        body: {
          memberId: trialMemberId,
          planId,
          initialPaymentMinor: 236000,
          paymentMethod: 'UPI',
          paymentStatus: 'SUCCESS',
        },
      });
      assert.equal(convRes.status, 201);
      assert.equal(convRes.data.trialConverted, true);
      const convertedMsId = (convRes.data.membership as { id: string }).id;
      assert.notEqual(convertedMsId, trialMsId);

      // 2. Active paid member -> unpaid immediate renewal (PENDING_PAYMENT) MUST NOT shadow active membership (F10)
      const paidRes = await h1.req(`/api/gym/${gymId}/members`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        body: {
          name: 'Active Paid Member',
          phone: '+919844443002',
          email: 'activepaid@example.com',
          planId,
          onboardingMode: 'PAID',
          initialPaymentMinor: 236000,
          paymentMethod: 'UPI',
          paymentStatus: 'SUCCESS',
        },
      });
      assert.equal(paidRes.status, 201);
      paidMemberId = (paidRes.data.member as { id: string }).id;
      paidActiveMsId = (paidRes.data.membership as { id: string }).id;

      const unpaidImmediate = await h1.req(`/api/gym/${gymId}/memberships/renew`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        body: {
          memberId: paidMemberId,
          planId,
          immediateRenewal: true,
          initialPaymentMinor: 0,
        },
      });
      assert.equal(unpaidImmediate.status, 201);
      paidRenewalMsId = (unpaidImmediate.data.membership as { id: string }).id;
      const unpaidRenewInvId = (unpaidImmediate.data.invoice as { id: string }).id;
      const unpaidRenewTotal = (unpaidImmediate.data.invoice as { totalMinor: number }).totalMinor;

      const todayIso = new Date().toISOString().slice(0, 10);
      assert.equal(
        store1.getMemberCurrentMembership(paidMemberId, todayIso)?.id,
        paidActiveMsId,
        'Unpaid PENDING_PAYMENT immediate renewal MUST NOT shadow existing active paid membership (F10)'
      );
      assert.equal(
        store1.members.find((m) => m.id === paidMemberId)?.currentMembershipId,
        paidActiveMsId
      );

      // Now verify restart in BOTH lexicographical AND reversed Firestore list orders!
      for (const orderMode of ['LEXICOGRAPHICAL', 'REVERSE'] as const) {
        ctrl.setListOrderMode(orderMode);
        const restarted = new GymFlowStore(new Date(), { seedDemoTenants: false });
        const hyd = await hydrateStoreFromFirestore(restarted, repo);
        assert.equal(hyd.ok, true);

        // Trial history preserved & converted paid membership selected deterministically
        const trialShips = restarted.memberships.filter((m) => m.memberId === trialMemberId);
        assert.equal(trialShips.length, 2, 'Trial membership history must survive restart');
        assert.equal(
          restarted.getMemberCurrentMembership(trialMemberId, todayIso)?.id,
          convertedMsId,
          `Converted paid membership must be selected regardless of Firestore ${orderMode} order (F5)`
        );

        // Active paid membership still not shadowed by unpaid renewal after restart
        assert.equal(
          restarted.getMemberCurrentMembership(paidMemberId, todayIso)?.id,
          paidActiveMsId,
          `Active paid membership must remain selected after ${orderMode} hydration`
        );
      }

      // Settle the unpaid immediate renewal invoice -> now the newer activated renewal becomes current!
      const settleRes = await h1.req(`/api/gym/${gymId}/payments`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        body: {
          invoiceId: unpaidRenewInvId,
          amountMinor: unpaidRenewTotal,
          paymentMethod: 'UPI',
          status: 'SUCCESS',
        },
      });
      assert.equal(settleRes.status, 201);
      assert.equal(
        store1.getMemberCurrentMembership(paidMemberId, todayIso)?.id,
        paidRenewalMsId
      );
      assert.equal(
        store1.members.find((m) => m.id === paidMemberId)?.currentMembershipId,
        paidRenewalMsId
      );

      // Restart again in lexicographical order (ms-10xx < ms-10yy) -> newest activated renewal STILL wins!
      ctrl.setListOrderMode('LEXICOGRAPHICAL');
      const restarted2 = new GymFlowStore(new Date(), { seedDemoTenants: false });
      await hydrateStoreFromFirestore(restarted2, repo);
      assert.equal(
        restarted2.getMemberCurrentMembership(paidMemberId, todayIso)?.id,
        paidRenewalMsId,
        'Newest activated membership MUST win deterministically after lexicographical hydration (F5)'
      );
    } finally {
      await h1.close();
    }
  });

  it('F1 & F12: client disconnect during slow async requireAuth does NOT corrupt concurrent Request B, and async next(err) rolls back and releases mutex', async () => {
    const ctrl = createStrictTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P2Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    // Owner A token has 120ms async auth verification delay; Owner B is immediate
    const h = await mountServer({
      store,
      repo,
      delayMsByToken: { [OWNER_A_TOKEN]: 120 },
    });
    try {
      const { gym: gymA, plan: planA } = await seedGymAndPlan(h, store, {
        name: 'Slow Auth Gym A',
        ownerPhone: '+919844440001',
        ownerEmail: 'slowa@example.com',
        ownerToken: OWNER_A_TOKEN,
        idem: 'p2-f1-gyma',
      });

      // Fire Request A (slow async requireAuth), abort it at 25ms mid-auth, then immediately fire Request B!
      const abortCtrl = new AbortController();
      const reqAPromise = h
        .req(`/api/gym/${gymA.id}/members`, {
          method: 'POST',
          token: OWNER_A_TOKEN,
          signal: abortCtrl.signal,
          body: {
            name: 'Aborted During Auth',
            phone: '+919844444001',
            email: 'aborted@example.com',
            planId: planA.id,
            onboardingMode: 'TRIAL',
            trialDays: 7,
          },
        })
        .catch(() => null);

      await new Promise((r) => setTimeout(r, 25));
      abortCtrl.abort();

      // Request B arrives immediately while Request A's auth promise is still resolving
      const reqBRes = await h.req(`/api/gym/${gymA.id}/plans`, {
        method: 'POST',
        token: SUPER_ADMIN_TOKEN,
        body: {
          name: 'Quarterly Surviving Plan',
          durationType: 'QUARTERLY',
          durationValue: 1,
          priceMinor: 500000,
        },
      });
      await reqAPromise;
      // Wait for Request A's delayed promise to fully finish
      await new Promise((r) => setTimeout(r, 140));

      assert.equal(reqBRes.status, 201);
      assert.ok(
        store.plans.some((p) => p.name === 'Quarterly Surviving Plan'),
        'Request B MUST survive without being clobbered by aborted Request A (F1)'
      );
      assert.ok(
        !store.members.some((m) => m.name === 'Aborted During Auth'),
        'Aborted Request A MUST NOT execute route handler or create member after disconnect (F1)'
      );
    } finally {
      await h.close();
    }

    // F12: Async next(err) rolls back uncommitted mutation and releases mutex cleanly
    const app = express();
    app.use(express.json());
    const coord = new FirestorePersistenceCoordinator(store, repo, {
      requireFirestorePersistence: true,
    });
    app.use(coord.middleware());
    app.post('/async-err', (_req, _res, next) => {
      store.addAuditLog({
        scope: 'PLATFORM',
        gymId: null,
        actorUserId: 'u-err',
        actorName: 'Err',
        actorRole: 'SUPER_ADMIN',
        action: 'ASYNC_ERR_SHOULD_ROLLBACK',
        targetType: 'SYSTEM',
        targetId: 'x',
        details: 'dirty',
      });
      setTimeout(() => next(new Error('Simulated async error')), 10);
    });
    app.post('/after-err', (_req, res) => {
      res.status(200).json({ ok: true });
    });
    app.use(
      (
        err: unknown,
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction
      ) => {
        const cleanup = res.locals.__gymflowRollbackAndRelease as (() => void) | undefined;
        cleanup?.();
        res.status(500).json({ error: err instanceof Error ? err.message : 'err' });
      }
    );
    const srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const port = (srv.address() as { port: number }).port;
    try {
      const errRes = await fetch(`http://127.0.0.1:${port}/async-err`, { method: 'POST' });
      assert.equal(errRes.status, 500);
      assert.ok(
        !store.auditLogs.some((a) => a.action === 'ASYNC_ERR_SHOULD_ROLLBACK'),
        'Async next(err) MUST roll back uncommitted store mutations (F12)'
      );
      const okRes = await fetch(`http://127.0.0.1:${port}/after-err`, { method: 'POST' });
      assert.equal(okRes.status, 200, 'Mutex MUST be released after async next(err) (F12)');
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it('F7: optimistic concurrency rejects stale-snapshot updates with HTTP 409 FIRESTORE_CONFLICT_STALE_WRITE and preserves newer Firestore state + runbook removes split-traffic overlap', async () => {
    const ctrl = createStrictTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);

    // Instance 1 creates gym + plan + member
    const store1 = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store1.superAdminClaimedPasswordHash = hashSuperAdminPassword('P2Test#2026!');
    await syncFullStoreToFirestore(store1, repo);
    const h1 = await mountServer({ store: store1, repo });

    // Instance 2 hydrates the SAME snapshot (simulating a stale warm container!)
    const store2 = new GymFlowStore(new Date(), { seedDemoTenants: false });
    let gymId = '';
    let memberId = '';
    try {
      const { gym, plan } = await seedGymAndPlan(h1, store1, {
        name: 'OCC Conflict Gym',
        ownerPhone: '+919844440001',
        ownerEmail: 'occ@example.com',
        ownerToken: OWNER_A_TOKEN,
        idem: 'p2-f7-gym',
      });
      gymId = gym.id;

      const memRes = await h1.req(`/api/gym/${gymId}/members`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        body: {
          name: 'Original Name',
          phone: '+919844445001',
          email: 'occ.member@example.com',
          planId: plan.id,
          onboardingMode: 'TRIAL',
          trialDays: 7,
        },
      });
      assert.equal(memRes.status, 201);
      memberId = (memRes.data.member as { id: string }).id;

      // Hydrate Instance 2 at version V1
      const hyd2 = await hydrateStoreFromFirestore(store2, repo);
      assert.equal(hyd2.ok, true);

      // Instance 1 updates the member name -> advances Firestore doc to V2
      const upd1 = await h1.req(`/api/gym/${gymId}/members/${memberId}`, {
        method: 'PATCH',
        token: OWNER_A_TOKEN,
        body: { name: 'Newer Instance 1 Name' },
      });
      assert.equal(upd1.status, 200);

      // Stale Instance 2 (still holding V1) tries to overwrite the same member!
      const h2 = await mountServer({ store: store2, repo });
      try {
        const staleUpd = await h2.req(`/api/gym/${gymId}/members/${memberId}`, {
          method: 'PATCH',
          token: OWNER_A_TOKEN,
          body: { name: 'Stale Instance 2 Overwrite' },
        });
        assert.equal(staleUpd.status, 409);
        assert.equal(staleUpd.data.code, 'FIRESTORE_CONFLICT_STALE_WRITE');

        // Firestore MUST still contain Instance 1's newer value!
        const liveDoc = await repo.readGymSubcollection(gymId, 'members');
        assert.equal(liveDoc.ok, true);
        const liveMember = liveDoc.data.find((d) => d.id === memberId);
        assert.equal(liveMember?.data.name, 'Newer Instance 1 Name');

        // Instance 2 auto-rehydrated on 409 -> now sees newer name and can succeed on retry
        assert.equal(
          store2.members.find((m) => m.id === memberId)?.name,
          'Newer Instance 1 Name'
        );
      } finally {
        await h2.close();
      }
    } finally {
      await h1.close();
    }

    // Verify deploy/PRODUCTION_ROLLOUT_RUNBOOK.md eliminates split-traffic writes and enforces cold-start rollback
    const runbookPath = path.resolve(process.cwd(), 'deploy/PRODUCTION_ROLLOUT_RUNBOOK.md');
    const runbook = fs.readFileSync(runbookPath, 'utf8');
    assert.ok(
      !runbook.includes('=10,${PREVIOUS_REVISION}=90') &&
        !runbook.includes('=50,${PREVIOUS_REVISION}=50'),
      'Runbook Case A MUST NOT split live write traffic across two revisions'
    );
    assert.ok(
      runbook.includes('PREVIOUS_IMAGE_DIGEST') && runbook.includes('ROLLBACK_COLD_START_AT'),
      'Runbook Rollback B MUST deploy a fresh cold-start revision from PREVIOUS_IMAGE_DIGEST'
    );
  });

  it('F8: persists notifications across restarts and commits scheduler mutations through the shared persistence coordinator', async () => {
    const ctrl = createStrictTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store1 = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store1.superAdminClaimedPasswordHash = hashSuperAdminPassword('P2Test#2026!');
    await syncFullStoreToFirestore(store1, repo);

    const coordinator = new FirestorePersistenceCoordinator(store1, repo, {
      requireFirestorePersistence: true,
    });
    const h1 = await mountServer({ store: store1, repo, coordinator });
    const scheduler = startServerScheduler(store1, {
      whatsappIntervalMs: 60_000_000,
      backupIntervalMs: 60_000_000,
      persistenceCoordinator: coordinator,
    });

    try {
      const { gym, plan } = await seedGymAndPlan(h1, store1, {
        name: 'Scheduler & Notif Gym',
        ownerPhone: '+919844440001',
        ownerEmail: 'sched@example.com',
        ownerToken: OWNER_A_TOKEN,
        idem: 'p2-f8-gym',
      });

      // Creating a member creates an OWNER notification -> must persist to gyms/{gymId}/notifications
      const memRes = await h1.req(`/api/gym/${gym.id}/members`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        body: {
          name: 'Notif Member',
          phone: '+919844446001',
          email: 'notif@example.com',
          planId: plan.id,
          onboardingMode: 'TRIAL',
          trialDays: 7,
        },
      });
      assert.equal(memRes.status, 201);
      const notifCountBefore = store1.notifications.length;
      assert.ok(notifCountBefore >= 1);

      // Run a scheduler-serialized mutation via the shared coordinator
      const jobRes = await coordinator.runSerializedMutation('test-scheduler-notif', () => {
        store1.addNotification({
          dedupeKey: `sched-check:${gym.id}`,
          gymId: gym.id,
          recipientRole: 'OWNER',
          recipientUserId: store1.gyms.find((g) => g.id === gym.id)!.ownerUserId,
          memberId: null,
          category: 'SYSTEM',
          title: 'Scheduled Verification',
          message: 'Persisted atomically via shared persistence coordinator.',
        });
      });
      assert.equal(jobRes.ok, true);
      assert.ok((jobRes.committedCount ?? 0) >= 1);

      // Also verify scheduler handle ticks run cleanly through coordinator without throwing
      await scheduler.runWhatsAppTick();
      await scheduler.runBackupTick();

      // Restart into fresh store -> ALL notifications MUST survive restart!
      const store2 = new GymFlowStore(new Date(), { seedDemoTenants: false });
      const hyd = await hydrateStoreFromFirestore(store2, repo);
      assert.equal(hyd.ok, true);
      assert.ok(
        store2.notifications.some((n) => n.dedupeKey === `sched-check:${gym.id}`),
        'Scheduler-created notification must persist to Firestore and survive restart (F8)'
      );
      assert.ok(
        store2.notifications.some((n) => n.title === 'New Member Joined'),
        'Member-created notification must persist to Firestore and survive restart (F8)'
      );
    } finally {
      scheduler.stop();
      await h1.close();
    }
  });

  it('F9 & Concurrency: gym-scoped idempotency across Gym A & Gym B, Idempotency-Key header support, cross-gym tenant isolation, and concurrent member creation zero duplicate IDs across restart', async () => {
    const ctrl = createStrictTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store1 = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store1.superAdminClaimedPasswordHash = hashSuperAdminPassword('P2Test#2026!');
    await syncFullStoreToFirestore(store1, repo);

    const h1 = await mountServer({ store: store1, repo });
    try {
      const { gym: gymA, plan: planA } = await seedGymAndPlan(h1, store1, {
        name: 'Tenant Gym A',
        ownerPhone: '+919844440001',
        ownerEmail: 'tga@example.com',
        ownerToken: OWNER_A_TOKEN,
        idem: 'p2-f9-gyma',
      });
      const { gym: gymB, plan: planB } = await seedGymAndPlan(h1, store1, {
        name: 'Tenant Gym B',
        ownerPhone: '+919844440002',
        ownerEmail: 'tgb@example.com',
        ownerToken: OWNER_B_TOKEN,
        idem: 'p2-f9-gymb',
      });

      // 1. Concurrent member creation on Gym A + Idempotency-Key header support
      const [c1, c2, c3] = await Promise.all([
        h1.req(`/api/gym/${gymA.id}/members`, {
          method: 'POST',
          token: OWNER_A_TOKEN,
          headers: { 'Idempotency-Key': 'shared-client-key-1' },
          body: {
            name: 'Concurrent A1',
            phone: '+919844447001',
            email: 'ca1@example.com',
            planId: planA.id,
            onboardingMode: 'PAID',
            initialPaymentMinor: 200000,
            paymentMethod: 'UPI',
            paymentStatus: 'SUCCESS',
          },
        }),
        h1.req(`/api/gym/${gymA.id}/members`, {
          method: 'POST',
          token: OWNER_A_TOKEN,
          headers: { 'Idempotency-Key': 'shared-client-key-2' },
          body: {
            name: 'Concurrent A2',
            phone: '+919844447002',
            email: 'ca2@example.com',
            planId: planA.id,
            onboardingMode: 'PAID',
            initialPaymentMinor: 200000,
            paymentMethod: 'UPI',
            paymentStatus: 'SUCCESS',
          },
        }),
        h1.req(`/api/gym/${gymB.id}/members`, {
          method: 'POST',
          token: OWNER_B_TOKEN,
          headers: { 'Idempotency-Key': 'shared-client-key-1' }, // SAME key on Gym B MUST succeed!
          body: {
            name: 'Gym B Same Key',
            phone: '+919844447003',
            email: 'gb1@example.com',
            planId: planB.id,
            onboardingMode: 'PAID',
            initialPaymentMinor: 200000,
            paymentMethod: 'UPI',
            paymentStatus: 'SUCCESS',
          },
        }),
      ]);
      assert.equal(c1.status, 201);
      assert.equal(c2.status, 201);
      assert.equal(c3.status, 201);

      const mA1 = c1.data.member as { id: string; memberCode: string };
      const mA2 = c2.data.member as { id: string; memberCode: string };
      const mB1 = c3.data.member as { id: string; memberCode: string };
      assert.notEqual(mA1.id, mA2.id);
      assert.notEqual(mA1.memberCode, mA2.memberCode);

      // Replaying Idempotency-Key header on Gym A replays c1 without creating a duplicate
      const headerReplay = await h1.req(`/api/gym/${gymA.id}/members`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        headers: { 'X-Idempotency-Key': 'shared-client-key-1' },
        body: {
          name: 'Concurrent A1',
          phone: '+919844447001',
          email: 'ca1@example.com',
          planId: planA.id,
          onboardingMode: 'PAID',
          initialPaymentMinor: 200000,
          paymentMethod: 'UPI',
          paymentStatus: 'SUCCESS',
        },
      });
      assert.equal(headerReplay.status, 200);
      assert.equal(headerReplay.data.idempotentReplay, true);

      // 2. SAME renewal idempotencyKey works independently on Gym A and Gym B (F9)
      const renA = await h1.req(`/api/gym/${gymA.id}/memberships/renew`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        headers: { 'Idempotency-Key': 'cross-gym-renew-key-99' },
        body: {
          memberId: mA1.id,
          planId: planA.id,
          initialPaymentMinor: 200000,
          paymentMethod: 'UPI',
          paymentStatus: 'SUCCESS',
        },
      });
      assert.equal(renA.status, 201);

      const renB = await h1.req(`/api/gym/${gymB.id}/memberships/renew`, {
        method: 'POST',
        token: OWNER_B_TOKEN,
        headers: { 'Idempotency-Key': 'cross-gym-renew-key-99' },
        body: {
          memberId: mB1.id,
          planId: planB.id,
          initialPaymentMinor: 200000,
          paymentMethod: 'UPI',
          paymentStatus: 'SUCCESS',
        },
      });
      assert.equal(
        renB.status,
        201,
        'Same renewal idempotencyKey on Gym B MUST NOT collide with Gym A (F9)'
      );

      // Duplicate on SAME gym IS still blocked
      const renADup = await h1.req(`/api/gym/${gymA.id}/memberships/renew`, {
        method: 'POST',
        token: OWNER_A_TOKEN,
        headers: { 'Idempotency-Key': 'cross-gym-renew-key-99' },
        body: {
          memberId: mA1.id,
          planId: planA.id,
          initialPaymentMinor: 200000,
          paymentMethod: 'UPI',
          paymentStatus: 'SUCCESS',
        },
      });
      assert.equal(renADup.status, 400);

      // 3. Cross-gym tenant isolation: Owner B cannot access or mutate Gym A
      const crossGymRead = await h1.req(`/api/gym/${gymA.id}/members`, {
        method: 'GET',
        token: OWNER_B_TOKEN,
      });
      assert.equal(crossGymRead.status, 403);

      // 4. Restart and create another member on Gym A -> zero duplicate memberId or memberCode!
      const store2 = new GymFlowStore(new Date(), { seedDemoTenants: false });
      await hydrateStoreFromFirestore(store2, repo);
      const h2 = await mountServer({ store: store2, repo });
      try {
        const postRestart = await h2.req(`/api/gym/${gymA.id}/members`, {
          method: 'POST',
          token: OWNER_A_TOKEN,
          body: {
            name: 'Post Restart Member',
            phone: '+919844447099',
            email: 'postrestart@example.com',
            planId: planA.id,
            onboardingMode: 'TRIAL',
            trialDays: 5,
          },
        });
        assert.equal(postRestart.status, 201);
        const mAfter = postRestart.data.member as { id: string; memberCode: string };
        assert.notEqual(mAfter.id, mA1.id);
        assert.notEqual(mAfter.id, mA2.id);
        assert.notEqual(mAfter.memberCode, mA1.memberCode);
        assert.notEqual(mAfter.memberCode, mA2.memberCode);
      } finally {
        await h2.close();
      }
    } finally {
      await h1.close();
    }
  });

  it('F11: partitions multi-chunk recoverable operation payloads into separate systemConfig/op_*_c{i} docs so header ledger stays small', async () => {
    const ctrl = createStrictTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);

    const ops = Array.from({ length: 12 }, (_, i) => ({
      type: 'set' as const,
      collectionPath: 'gyms/gym-chunk/auditLogs',
      docId: `aud-part-${i}`,
      data: { id: `aud-part-${i}`, details: 'x'.repeat(200) },
      createOnly: true,
    }));

    const idemKey = 'p2-f11-partitioned-chunks';
    const res = await repo.commitAtomicOperations(ops, {
      idempotencyKey: idemKey,
      singleTxMaxOps: 4,
      maxOpsPerChunk: 4,
    });
    assert.equal(res.ok, true);
    assert.equal(res.data.mode, 'RECOVERABLE_MULTI_BATCH');

    const opDocId = buildRecoverableOpDocId(idemKey);
    const headerDoc = ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.get(opDocId);
    assert.ok(headerDoc, 'Header ledger doc must exist');
    assert.equal(headerDoc.state, 'COMPLETED');
    assert.equal(headerDoc.chunks, undefined, 'Header doc MUST NOT inline all chunk payloads');
    assert.deepEqual(headerDoc.chunkDocIds, [
      `${opDocId}_c0`,
      `${opDocId}_c1`,
      `${opDocId}_c2`,
    ]);
    for (const cId of headerDoc.chunkDocIds as string[]) {
      assert.ok(
        ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.has(cId),
        `Partitioned chunk doc ${cId} must exist`
      );
    }
  });
});
