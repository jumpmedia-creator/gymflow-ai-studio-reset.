import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, it } from 'node:test';
import express from 'express';
import {
  AUTHORIZED_SUPER_ADMIN_FIREBASE_UID,
  hashSuperAdminPassword,
} from './demoAdminAuth.ts';
import {
  createFirestorePersistenceMiddleware,
  hydrateStoreFromFirestore,
  syncFullStoreToFirestore,
} from './firestorePersistence.ts';
import {
  FIRESTORE_ROOT_COLLECTIONS,
  GymFlowFirestoreRepository,
  buildRecoverableOpDocId,
  type FirestoreCollectionDriver,
  type FirestoreTransactionContext,
  type FirestoreWriteOp,
} from './firestoreRepository.ts';
import { createApiRouter } from './routes.ts';
import { GymFlowStore } from './store.ts';
import type { FirebaseIdTokenVerifier } from './firebaseIdToken.ts';

/**
 * Local Regression Suite for Phase 1.1:
 * - Single-transaction atomicity vs. Recoverable Multi-Step Operation Protocol
 * - Snapshot rollback safety (client disconnect mid-commit, epoch protection, 4xx partial-mutation rollback, honest partialCommit re-hydration)
 * - Financial consistency (refund idempotency, membership activation reversion on full refund, unverified payment guard, WhatsApp audit logs & non-negative wallet)
 * - Temporary single-instance Cloud Run safety cap in deploy/PRODUCTION_ROLLOUT_RUNBOOK.md
 *
 * NOTE: These are local regression tests using an in-memory transactional driver.
 * They are NOT a substitute for running `npm run test:rules-emulator` and
 * `npm run test:firestore-emulator-integration` against the real Firebase Firestore Emulator.
 */

interface LocalTxDriverController {
  driver: FirestoreCollectionDriver;
  data: Map<string, Record<string, unknown>>;
  failOnTxCall: number | null;
  delayNextTxMs: number;
  txCallCount: number;
}

function createLocalTransactionalDriver(): LocalTxDriverController {
  const data = new Map<string, Record<string, unknown>>();
  const ctrl: LocalTxDriverController = {
    data,
    failOnTxCall: null,
    delayNextTxMs: 0,
    txCallCount: 0,
    driver: {
      async listDocuments(collectionPath) {
        const prefix = `${collectionPath}/`;
        const out: Array<{ id: string; data: Record<string, unknown> }> = [];
        for (const [k, v] of data.entries()) {
          if (k.startsWith(prefix)) {
            const rest = k.slice(prefix.length);
            if (!rest.includes('/')) {
              out.push({ id: rest, data: structuredClone(v) });
            }
          }
        }
        return out;
      },
      async getDocument(collectionPath, docId) {
        const v = data.get(`${collectionPath}/${docId}`);
        return v ? structuredClone(v) : null;
      },
      async setDocument(collectionPath, docId, payload, options = { merge: true }) {
        const key = `${collectionPath}/${docId}`;
        if (options.merge !== false && data.has(key)) {
          data.set(key, { ...data.get(key)!, ...structuredClone(payload) });
        } else {
          data.set(key, structuredClone(payload));
        }
      },
      async deleteDocument(collectionPath, docId) {
        data.delete(`${collectionPath}/${docId}`);
      },
      async commitBatch(ops) {
        if (ops.length > 500) {
          throw new Error('Batch exceeds 500 ops');
        }
        const staged = new Map(data);
        for (const op of ops) {
          const key = `${op.collectionPath}/${op.docId}`;
          if (op.type === 'delete') staged.delete(key);
          else staged.set(key, structuredClone(op.data));
        }
        data.clear();
        for (const [k, v] of staged.entries()) data.set(k, v);
      },
      async runTransaction<T>(fn: (tx: FirestoreTransactionContext) => Promise<T>): Promise<T> {
        ctrl.txCallCount += 1;
        if (ctrl.delayNextTxMs > 0) {
          const d = ctrl.delayNextTxMs;
          ctrl.delayNextTxMs = 0;
          await new Promise((r) => setTimeout(r, d));
        }
        if (ctrl.failOnTxCall !== null && ctrl.txCallCount === ctrl.failOnTxCall) {
          const err = new Error('Simulated Firestore UNAVAILABLE') as Error & { code?: string };
          err.code = 'unavailable';
          throw err;
        }
        const pendingWrites: FirestoreWriteOp[] = [];
        const tx: FirestoreTransactionContext = {
          async getDocument(collectionPath, docId) {
            const v = data.get(`${collectionPath}/${docId}`);
            return v ? structuredClone(v) : null;
          },
          setDocument(collectionPath, docId, payload, options = { merge: false }) {
            pendingWrites.push({
              type: 'set',
              collectionPath,
              docId,
              data: structuredClone(payload),
              merge: options.merge === true,
            });
          },
          deleteDocument(collectionPath, docId) {
            pendingWrites.push({ type: 'delete', collectionPath, docId });
          },
        };
        const result = await fn(tx);
        for (const op of pendingWrites) {
          const key = `${op.collectionPath}/${op.docId}`;
          if (op.type === 'delete') data.delete(key);
          else data.set(key, structuredClone(op.data));
        }
        return result;
      },
    },
  };
  return ctrl;
}

interface MockClaims {
  sub: string;
  phone_number?: string;
  role?: string;
  firebase: { sign_in_provider: 'phone' | 'custom' };
}

function signMockJwt(claims: MockClaims): string {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${h}.${p}.sig`;
}

function createVerifier(): FirebaseIdTokenVerifier {
  return async (idToken, opts) => {
    const parts = idToken.split('.');
    if (parts.length !== 3) {
      return { ok: false, statusCode: 401, code: 'INVALID_FIREBASE_TOKEN', error: 'Invalid token' };
    }
    const parsed = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as MockClaims;
    const provider = parsed.firebase.sign_in_provider;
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
        uid: parsed.sub,
        phoneNumber: parsed.phone_number ?? '',
        authTime: Math.floor(Date.now() / 1000) - 5,
        signInProvider: provider,
        ...(parsed.role ? { role: parsed.role } : {}),
      },
    };
  };
}

async function mountTestServer(
  store: GymFlowStore,
  repo: GymFlowFirestoreRepository,
  routerExtra?: { singleTxMaxOps?: number; maxOpsPerChunk?: number }
) {
  const adminUser = store.users.find((u) => u.id === 'usr-platform-admin');
  if (adminUser && adminUser.firebaseUid === AUTHORIZED_SUPER_ADMIN_FIREBASE_UID) {
    adminUser.firebaseUid = 'fb-p11-admin-1';
  }
  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createApiRouter(store, {
      firestoreRepo: repo,
      requireFirestorePersistence: true,
      verifyFirebaseIdToken: createVerifier(),
      createSuperAdminCustomToken: async ({ uid }) => ({
        ok: true,
        uid,
        customToken: `custom-${uid}`,
      }),
      ...routerExtra,
    })
  );
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Bind failed');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  async function req(
    pathname: string,
    opts?: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> }
  ) {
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
    return {
      status: res.status,
      data: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    };
  }

  return {
    baseUrl,
    req,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('Phase 1.1 — Persistence Atomicity, Rollback Safety, Multi-Instance Cap & Financial Consistency', () => {
  const superAdminToken = signMockJwt({
    sub: 'fb-p11-admin-1',
    phone_number: '+918287395294',
    role: 'SUPER_ADMIN',
    firebase: { sign_in_provider: 'phone' },
  });
  const ownerToken = signMockJwt({
    sub: 'owner-uid-p11',
    phone_number: '+919822220001',
    firebase: { sign_in_provider: 'phone' },
  });

  it('commits normal ops in ONE SINGLE_TRANSACTION and executes >limit ops via recoverable PENDING/COMPLETED/FAILED protocol with honest partialCommit reporting and startup reconciliation', async () => {
    const ctrl = createLocalTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);

    // 1. Small diff uses SINGLE_TRANSACTION
    const singleRes = await repo.commitAtomicOperations([
      {
        type: 'set',
        collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
        docId: 'single-1',
        data: { id: 'single-1' },
        createOnly: true,
      },
      {
        type: 'set',
        collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
        docId: 'single-2',
        data: { id: 'single-2' },
        createOnly: true,
      },
    ]);
    assert.equal(singleRes.ok, true);
    if (singleRes.ok) {
      assert.equal(singleRes.data.mode, 'SINGLE_TRANSACTION');
      assert.equal(singleRes.data.committedCount, 2);
    }

    // 2. Multi-chunk recoverable operation interrupted on chunk 2 (txCallCount: 1 already used;
    // next: call 2 = ledger register, call 3 = chunk 0 succeeds, call 4 = chunk 1 fails!)
    ctrl.failOnTxCall = 4;
    const bulkOps: FirestoreWriteOp[] = Array.from({ length: 6 }, (_, i) => ({
      type: 'set',
      collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
      docId: `bulk-${i + 1}`,
      data: { id: `bulk-${i + 1}`, seq: i + 1 },
      createOnly: true,
    }));

    const partialRes = await repo.commitRecoverableOperation(bulkOps, {
      operationId: 'op-bulk-test',
      idempotencyKey: 'idem-bulk-test',
      maxOpsPerChunk: 3,
    });
    assert.equal(partialRes.ok, false);
    if (!partialRes.ok) {
      assert.equal(partialRes.partialCommit, true);
      assert.equal(partialRes.completedChunks, 1);
      assert.equal(partialRes.totalChunks, 2);
      assert.equal(partialRes.operationId, 'op-bulk-test');
    }

    // Ledger must be persisted as PENDING with completedChunks === 1
    const ledgerKey = `${FIRESTORE_ROOT_COLLECTIONS.systemConfig}/${buildRecoverableOpDocId('idem-bulk-test')}`;
    const ledger = ctrl.data.get(ledgerKey) as { state: string; completedChunks: number };
    assert.equal(ledger.state, 'PENDING');
    assert.equal(ledger.completedChunks, 1);

    // 3. Clear outage and run startup reconciliation -> completes chunk 2 without re-running chunk 1
    ctrl.failOnTxCall = null;
    const recRes = await repo.reconcilePendingOperations();
    assert.equal(recRes.ok, true);
    if (recRes.ok) {
      assert.equal(recRes.data.scanned, 1);
      assert.equal(recRes.data.completed, 1);
      assert.equal(recRes.data.failed, 0);
    }

    const doneLedger = ctrl.data.get(ledgerKey) as { state: string; completedChunks: number };
    assert.equal(doneLedger.state, 'COMPLETED');
    assert.equal(doneLedger.completedChunks, 2);
    for (let i = 1; i <= 6; i += 1) {
      assert.ok(ctrl.data.has(`${FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs}/bulk-${i}`));
    }

    // 4. Replaying with same idempotencyKey returns idempotentReplay: true (zero duplicate writes)
    const txBeforeReplay = ctrl.txCallCount;
    const replayRes = await repo.commitRecoverableOperation(bulkOps, {
      operationId: 'op-bulk-test',
      idempotencyKey: 'idem-bulk-test',
      maxOpsPerChunk: 3,
    });
    assert.equal(replayRes.ok, true);
    if (replayRes.ok) {
      assert.equal(replayRes.data.idempotentReplay, true);
    }
    // Only the initial read-check tx ran, zero chunk write txs executed
    assert.equal(ctrl.txCallCount, txBeforeReplay + 1);

    // 5. Terminal already-exists conflict marks operation FAILED
    const conflictRes = await repo.commitRecoverableOperation(
      [
        {
          type: 'set',
          collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
          docId: 'bulk-1',
          data: { id: 'bulk-1', overwrite: true },
          createOnly: true,
        },
      ],
      { operationId: 'op-conflict', idempotencyKey: 'idem-conflict', maxOpsPerChunk: 1 }
    );
    assert.equal(conflictRes.ok, false);
    if (!conflictRes.ok) {
      assert.equal(conflictRes.statusCode, 409);
      assert.equal(conflictRes.partialCommit, false);
    }
    const failedLedger = ctrl.data.get(
      `${FIRESTORE_ROOT_COLLECTIONS.systemConfig}/${buildRecoverableOpDocId('idem-conflict')}`
    ) as { state: string };
    assert.equal(failedLedger.state, 'FAILED');
  });

  it('prevents premature mutex release on mid-commit client disconnect, rolls back 4xx partial mutations, and re-hydrates honestly on partial multi-chunk commit', async () => {
    const ctrl = createLocalTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    // Mount custom Express app with our hardened persistence middleware
    const app = express();
    app.use(express.json());
    app.use(createFirestorePersistenceMiddleware(store, repo, { requireFirestorePersistence: true }));
    app.post('/mutate-and-fail-400', (_req, res) => {
      store.addAuditLog({
        scope: 'PLATFORM',
        gymId: null,
        actorUserId: 'u1',
        actorName: 'Tester',
        actorRole: 'SUPER_ADMIN',
        action: 'DIRTY_SHOULD_ROLLBACK',
        targetType: 'SYSTEM',
        targetId: 't1',
        details: 'Must be rolled back on 400',
      });
      res.status(400).json({ error: 'Validation failed after mutation' });
    });
    app.post('/mutate-slow-commit', (req, res) => {
      const label = String(req.body?.label ?? 'A');
      store.addAuditLog({
        scope: 'PLATFORM',
        gymId: null,
        actorUserId: 'u1',
        actorName: 'Tester',
        actorRole: 'SUPER_ADMIN',
        action: `MUTATE_${label}`,
        targetType: 'SYSTEM',
        targetId: label,
        details: `Mutation ${label}`,
      });
      res.status(200).json({ ok: true, label });
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // 1. 4xx response after partial in-memory mutation MUST roll back store cleanly
      const auditCountBefore = store.auditLogs.length;
      const badRes = await fetch(`${baseUrl}/mutate-and-fail-400`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(badRes.status, 400);
      assert.equal(
        store.auditLogs.length,
        auditCountBefore,
        'Failed 4xx request MUST NOT leave dirty mutations in memory'
      );

      // 2. Client disconnects mid-commit on Request A while Request A's tx fails after a delay.
      // Request B arrives concurrently while A is committing.
      // Mutex MUST stay locked until A finishes rolling back, so B executes cleanly AFTER A
      // and A's rollback CANNOT clobber B!
      ctrl.delayNextTxMs = 80;
      ctrl.failOnTxCall = ctrl.txCallCount + 1; // Request A's tx will fail after 80ms

      const abortController = new AbortController();
      const reqAPromise = fetch(`${baseUrl}/mutate-slow-commit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'A_DISCONNECT_FAIL' }),
        signal: abortController.signal,
      }).catch(() => null);

      // Abort Request A after 20ms (while tx is still in-flight!) and immediately fire Request B
      await new Promise((r) => setTimeout(r, 20));
      abortController.abort();

      const reqBRes = await fetch(`${baseUrl}/mutate-slow-commit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'B_CONCURRENT_SUCCESS' }),
      });
      await reqAPromise;

      assert.equal(reqBRes.status, 200);
      assert.ok(
        store.auditLogs.some((a) => a.action === 'MUTATE_B_CONCURRENT_SUCCESS'),
        'Request B MUST survive and NOT be clobbered by Request A rollback'
      );
      assert.ok(
        !store.auditLogs.some((a) => a.action === 'MUTATE_A_DISCONNECT_FAIL'),
        'Request A failed mutation MUST be rolled back'
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // 3. Partial multi-chunk commit via HTTP middleware surfaces FIRESTORE_PARTIAL_COMMIT_PENDING_RECOVERY
    // and re-hydrates memory from Firestore truth (does NOT falsely claim earlier chunks rolled back!)
    const ctrl2 = createLocalTransactionalDriver();
    const repo2 = new GymFlowFirestoreRepository(ctrl2.driver);
    const store2 = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store2.superAdminClaimedPasswordHash = hashSuperAdminPassword('Test#2026!');
    await syncFullStoreToFirestore(store2, repo2);

    const hPartial = await mountTestServer(store2, repo2, {
      singleTxMaxOps: 2,
      maxOpsPerChunk: 2,
    });
    try {
      // Creating a gym writes > 4 docs (gym, user, sub, wallet, auditLogs, runtimeMeta).
      // Fail chunk 1 (txCallCount + 3: +1 ledger, +2 chunk 0, +3 chunk 1 fails).
      ctrl2.failOnTxCall = ctrl2.txCallCount + 3;
      const res = await hPartial.req('/api/platform/gyms', {
        method: 'POST',
        token: superAdminToken,
        body: {
          name: 'Partial Commit Gym',
          ownerName: 'Partial Owner',
          ownerPhone: '+919822220055',
          ownerEmail: 'partial@example.com',
          address: '10 MG Road',
          city: 'Pune',
          state: 'Maharashtra',
          planId: store2.saasPlans[0].id,
          billingInterval: 'MONTHLY',
          onboardingMode: 'FREE_TRIAL',
          idempotencyKey: 'idem-partial-gym',
        },
      });
      assert.equal(res.status, 503);
      assert.equal(res.data.code, 'FIRESTORE_PARTIAL_COMMIT_PENDING_RECOVERY');
      assert.equal(res.data.partialCommit, true);
      assert.ok(Number(res.data.completedChunks) >= 1);
      assert.ok(typeof res.data.operationId === 'string');
    } finally {
      await hPartial.close();
    }
  });

  it('enforces PART 5 financial consistency: refund idempotency, membership activation reversion on full refund, unverified payment guard, non-negative WhatsApp wallet, and complete audit logging', async () => {
    const ctrl = createLocalTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('FinTest#2026!');
    await syncFullStoreToFirestore(store, repo);

    const h = await mountTestServer(store, repo);
    try {
      const gymRes = await h.req('/api/platform/gyms', {
        method: 'POST',
        token: superAdminToken,
        body: {
          name: 'FinGuard Fitness',
          ownerName: 'Fin Owner',
          ownerPhone: '+919822220001',
          ownerEmail: 'fin@example.com',
          address: '20 FC Road',
          city: 'Pune',
          state: 'Maharashtra',
          planId: store.saasPlans[0].id,
          billingInterval: 'MONTHLY',
          onboardingMode: 'FREE_TRIAL',
          idempotencyKey: 'fin-gym-1',
        },
      });
      assert.equal(gymRes.status, 201);
      const gym = gymRes.data.gym as { id: string };

      const ownerSess = await h.req('/api/auth/owner/firebase-session', {
        method: 'POST',
        body: { idToken: ownerToken },
      });
      assert.equal(ownerSess.status, 200);

      const planRes = await h.req(`/api/gym/${gym.id}/plans`, {
        method: 'POST',
        token: ownerToken,
        body: {
          name: 'Monthly Gold',
          durationType: 'MONTHLY',
          durationValue: 1,
          priceMinor: 200000,
        },
      });
      assert.equal(planRes.status, 201);
      const plan = planRes.data.plan as { id: string };

      // Create member with PENDING initial payment (must NOT activate membership)
      const memRes = await h.req(`/api/gym/${gym.id}/members`, {
        method: 'POST',
        token: ownerToken,
        body: {
          name: 'Riya Finance',
          phone: '+919822220088',
          email: 'riya@example.com',
          planId: plan.id,
          onboardingMode: 'PAID',
          initialPaymentMinor: 200000,
          paymentMethod: 'UPI',
          paymentStatus: 'PENDING',
          idempotencyKey: 'fin-member-riya',
        },
      });
      assert.equal(memRes.status, 201);
      const member = memRes.data.member as { id: string };
      const invoice = memRes.data.invoice as { id: string; totalMinor: number; balanceDueMinor: number };
      const msBefore = store.memberships.find((m) => m.memberId === member.id)!;
      assert.equal(
        msBefore.paymentActivationStatus,
        'PENDING_PAYMENT',
        'Unverified PENDING payment MUST NOT activate membership'
      );
      assert.equal(invoice.balanceDueMinor, invoice.totalMinor);

      // Record verified full payment -> activates membership + produces audit log
      const payRes = await h.req(`/api/gym/${gym.id}/payments`, {
        method: 'POST',
        token: ownerToken,
        body: {
          memberId: member.id,
          invoiceId: invoice.id,
          amountMinor: invoice.totalMinor,
          paymentMethod: 'UPI',
          idempotencyKey: 'fin-pay-full',
        },
      });
      assert.equal(payRes.status, 201);
      const payment = payRes.data.payment as { id: string; receiptNumber: string };
      assert.equal(store.memberships.find((m) => m.id === msBefore.id)!.paymentActivationStatus, 'ACTIVATED');
      assert.ok(store.auditLogs.some((a) => a.action === 'PAYMENT_SUCCESS' && a.targetId === payment.id));

      // Partial refund with idempotencyKey: replaying exact same key MUST NOT refund twice!
      const ref1 = await h.req(`/api/gym/${gym.id}/payments/${payment.id}/refund`, {
        method: 'POST',
        token: ownerToken,
        body: {
          refundAmountMinor: 50000,
          reason: 'Partial discount',
          idempotencyKey: 'fin-refund-partial-1',
        },
      });
      assert.equal(ref1.status, 200);
      assert.equal((ref1.data.payment as { refundAmountMinor: number }).refundAmountMinor, 50000);
      assert.equal(
        ref1.data.membershipActivationReverted,
        true,
        'Partial refund reducing net paid below full-payment policy MUST immediately revert membershipActivationStatus'
      );

      const ref1Replay = await h.req(`/api/gym/${gym.id}/payments/${payment.id}/refund`, {
        method: 'POST',
        token: ownerToken,
        body: {
          refundAmountMinor: 50000,
          reason: 'Partial discount',
          idempotencyKey: 'fin-refund-partial-1',
        },
      });
      assert.equal(ref1Replay.status, 200);
      assert.equal(ref1Replay.data.idempotentReplay, true);
      assert.equal((ref1Replay.data.payment as { refundAmountMinor: number }).refundAmountMinor, 50000);

      // Refund the remaining balance -> invoice fully unpaid, payment REFUNDED, membership stays PENDING_PAYMENT
      const remaining = invoice.totalMinor - 50000;
      const ref2 = await h.req(`/api/gym/${gym.id}/payments/${payment.id}/refund`, {
        method: 'POST',
        token: ownerToken,
        body: {
          refundAmountMinor: remaining,
          reason: 'Full cancellation',
          idempotencyKey: 'fin-refund-full-2',
        },
      });
      assert.equal(ref2.status, 200);
      assert.equal((ref2.data.payment as { status: string }).status, 'REFUNDED');
      const updatedInv = store.invoices.find((i) => i.id === invoice.id)!;
      assert.equal(updatedInv.amountPaidMinor, 0);
      assert.equal(updatedInv.balanceDueMinor, updatedInv.totalMinor);
      assert.equal(
        store.memberships.find((m) => m.id === msBefore.id)!.paymentActivationStatus,
        'PENDING_PAYMENT',
        'Full refund MUST keep membership paymentActivationStatus at PENDING_PAYMENT so payment/invoice/membership never disagree'
      );
      assert.ok(
        store.auditLogs.some((a) => a.action === 'MEMBERSHIP_ACTIVATION_REVERTED_BY_REFUND')
      );

      // WhatsApp wallet cannot go negative and webhook credit reversal emits an audit record
      const wallet = store.getOrCreateWhatsAppWallet(gym.id);
      wallet.balanceCredits = 1; // less than 2 credits required per message
      const directDraft = await h.req(`/api/gym/${gym.id}/whatsapp/direct/prepare`, {
        method: 'POST',
        token: ownerToken,
        body: {
          memberId: member.id,
          messageType: 'PAYMENT_REMINDER',
          messageText: 'Friendly reminder regarding your membership payment.',
        },
      });
      assert.equal(directDraft.status, 400);
      assert.equal(wallet.balanceCredits, 1, 'Wallet balance MUST NEVER go negative');

      // Seed a sent WhatsApp log & trigger async FAILED webhook -> credits reversed + audit log emitted
      store.whatsappMessageLogs.unshift({
        id: 'walog-rev-1',
        gymId: gym.id,
        memberId: member.id,
        memberName: 'Riya Finance',
        recipientPhone: '+919822220088',
        membershipId: msBefore.id,
        notificationType: 'EXPIRY_REMINDER_0D',
        templateName: 'expiry_reminder',
        idempotencyKey: 'wa-idem-1',
        status: 'SENT',
        providerMessageId: 'wamid.test.reversal.1',
        creditsDeducted: 2,
        creditReversed: false,
        attempts: 1,
        errorCode: null,
        errorMessage: null,
        scheduledForDateIso: '2026-12-11',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      const whRes = store.applyWhatsAppWebhookPayload({
        entry: [
          {
            changes: [
              {
                value: {
                  statuses: [
                    {
                      id: 'wamid.test.reversal.1',
                      status: 'failed',
                      errors: [{ code: 131026, title: 'Undeliverable' }],
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
      assert.equal(whRes.creditsReversed, 2);
      assert.equal(store.getOrCreateWhatsAppWallet(gym.id).balanceCredits, 3);
      assert.ok(
        store.auditLogs.some(
          (a) => a.action === 'WHATSAPP_CREDIT_REVERSAL' && a.targetId === 'walog-rev-1'
        )
      );
    } finally {
      await h.close();
    }
  });

  it('enforces temporary Cloud Run --max-instances=1 safety cap in deploy/PRODUCTION_ROLLOUT_RUNBOOK.md', () => {
    const runbookPath = path.resolve(process.cwd(), 'deploy/PRODUCTION_ROLLOUT_RUNBOOK.md');
    const content = fs.readFileSync(runbookPath, 'utf8');
    assert.ok(
      !content.includes('--max-instances=3'),
      'Runbook MUST NOT configure --max-instances=3 while snapshot-based persistence is active'
    );
    const matches = content.match(/--max-instances=1/g) ?? [];
    assert.ok(
      matches.length >= 2,
      'Runbook MUST enforce --max-instances=1 on both Option 3A (EXISTING_SERVICE) and Option 3B (FIRST_DEPLOYMENT)'
    );
    assert.ok(
      content.includes('autoscaling.knative.dev/maxScale'),
      'Gate 3.1 MUST verify autoscaling.knative.dev/maxScale == 1 on the deployed revision'
    );
  });
});
