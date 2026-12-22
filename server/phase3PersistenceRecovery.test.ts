import assert from 'node:assert/strict';
import http from 'node:http';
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
  GymFlowFirestoreRepository,
  PERSIST_VERSION_FIELD,
  RUNTIME_META_CONFIG_DOC_ID,
  buildRecoverableOpDocId,
  getGymSubcollectionPath,
  type FirestoreCollectionDriver,
  type FirestoreTransactionContext,
  type FirestoreWriteOp,
  type RecoverableOperationRecord,
} from './firestoreRepository.ts';
import {
  FirestorePersistenceCoordinator,
  hydrateStoreFromFirestore,
  syncFullStoreToFirestore,
  wrapAsyncMutationHandler,
} from './firestorePersistence.ts';
import { createApiRouter } from './routes.ts';
import { startServerScheduler } from './scheduler.ts';
import { GymFlowStore } from './store.ts';

/**
 * Phase 3A — Persistence Recovery Fail-Closed Regression Suite.
 *
 * Uses an isolated in-memory transactional `FirestoreCollectionDriver` (never connects to
 * live/production Firestore) to verify CB-3 fail-closed reconciliation, startup hydration,
 * partial-commit recovery, lock release, retryability, and preservation of Phase 2 behavior.
 */

interface ControlledDriverOptions {
  failPredicate?: (ctx: {
    op: 'list' | 'get' | 'set' | 'delete' | 'tx';
    collectionPath?: string;
    docId?: string;
    txCallNumber?: number;
  }) => Error | null;
}

function createControlledTransactionalDriver(initial?: ControlledDriverOptions) {
  const db = new Map<string, Map<string, Record<string, unknown>>>();
  let failPredicate = initial?.failPredicate ?? null;
  let txCallCount = 0;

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

  const makeUnavailable = (msg: string) => {
    const err = new Error(msg) as Error & { code?: string };
    err.code = 'unavailable';
    return err;
  };

  const driver: FirestoreCollectionDriver = {
    async listDocuments(colPath) {
      const maybeErr = failPredicate?.({ op: 'list', collectionPath: colPath });
      if (maybeErr) throw maybeErr;
      const col = db.get(colPath);
      if (!col) return [];
      return Array.from(col.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([id, data]) => ({ id, data: structuredClone(data) }));
    },
    async getDocument(colPath, docId) {
      const maybeErr = failPredicate?.({ op: 'get', collectionPath: colPath, docId });
      if (maybeErr) throw maybeErr;
      const raw = db.get(colPath)?.get(docId);
      return raw ? structuredClone(raw) : null;
    },
    async setDocument(colPath, docId, data, options) {
      const maybeErr = failPredicate?.({ op: 'set', collectionPath: colPath, docId });
      if (maybeErr) throw maybeErr;
      const col = getCol(colPath);
      if (options?.merge && col.has(docId)) {
        col.set(docId, { ...col.get(docId)!, ...structuredClone(data) });
      } else {
        col.set(docId, structuredClone(data));
      }
    },
    async deleteDocument(colPath, docId) {
      const maybeErr = failPredicate?.({ op: 'delete', collectionPath: colPath, docId });
      if (maybeErr) throw maybeErr;
      db.get(colPath)?.delete(docId);
    },
    async runTransaction<T>(fn: (tx: FirestoreTransactionContext) => Promise<T>): Promise<T> {
      txCallCount += 1;
      const currentTxCall = txCallCount;
      const maybeErr = failPredicate?.({ op: 'tx', txCallNumber: currentTxCall });
      if (maybeErr) throw maybeErr;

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
          const docErr = failPredicate?.({
            op: 'get',
            collectionPath: colPath,
            docId,
            txCallNumber: currentTxCall,
          });
          if (docErr) throw docErr;
          const raw = db.get(colPath)?.get(docId);
          return raw ? structuredClone(raw) : null;
        },
        setDocument(colPath, docId, data, options) {
          hasWritten = true;
          const writeErr = failPredicate?.({
            op: 'set',
            collectionPath: colPath,
            docId,
            txCallNumber: currentTxCall,
          });
          if (writeErr) throw writeErr;
          const payload = structuredClone(data);
          pendingWrites.push(() => {
            const col = getCol(colPath);
            if (options?.merge && col.has(docId)) {
              col.set(docId, { ...col.get(docId)!, ...payload });
            } else {
              col.set(docId, payload);
            }
          });
        },
        deleteDocument(colPath, docId) {
          hasWritten = true;
          const delErr = failPredicate?.({
            op: 'delete',
            collectionPath: colPath,
            docId,
            txCallNumber: currentTxCall,
          });
          if (delErr) throw delErr;
          pendingWrites.push(() => {
            db.get(colPath)?.delete(docId);
          });
        },
      };

      try {
        const result = await fn(tx);
        for (const apply of pendingWrites) apply();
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
    makeUnavailable,
    getTxCallCount: () => txCallCount,
    resetTxCallCount: () => {
      txCallCount = 0;
    },
    setFailPredicate: (fn: ControlledDriverOptions['failPredicate'] | null) => {
      failPredicate = fn ?? null;
    },
  };
}

const SUPER_ADMIN_TOKEN = 'p3sa.jwt.token';
const OWNER_TOKEN = 'p3owner.jwt.token';

const P3_SUPER_ADMIN_LINKED_UID = 'fb-p3-super-admin-1';

const mockVerifier: FirebaseIdTokenVerifier = async (token) => {
  const nowSec = Math.floor(Date.now() / 1000);
  if (token === SUPER_ADMIN_TOKEN) {
    return {
      ok: true,
      claims: {
        uid: P3_SUPER_ADMIN_LINKED_UID,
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
  if (token === OWNER_TOKEN) {
    return {
      ok: true,
      claims: {
        uid: 'fb-p3-owner-1',
        phoneNumber: '+919855550001',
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

async function mountTestServer(opts: {
  store: GymFlowStore;
  repo: GymFlowFirestoreRepository;
  singleTxMaxOps?: number;
  maxOpsPerChunk?: number;
}) {
  const adminAccount = opts.store.users.find(
    (u) => u.id === AUTHORIZED_SUPER_ADMIN_FIREBASE_UID && u.role === 'SUPER_ADMIN'
  );
  if (
    adminAccount &&
    (!adminAccount.firebaseUid ||
      adminAccount.firebaseUid === AUTHORIZED_SUPER_ADMIN_FIREBASE_UID)
  ) {
    const linkedAtIso = adminAccount.firebaseLinkedAt ?? new Date().toISOString();
    adminAccount.firebaseUid = P3_SUPER_ADMIN_LINKED_UID;
    adminAccount.firebaseLinkedAt = linkedAtIso;
    if (opts.repo.isConnected()) {
      await opts.repo.linkSuperAdminFirebaseUidOnce({
        userId: AUTHORIZED_SUPER_ADMIN_FIREBASE_UID,
        legacyPlaceholderUid: AUTHORIZED_SUPER_ADMIN_FIREBASE_UID,
        firebaseUid: P3_SUPER_ADMIN_LINKED_UID,
        phoneE164: getAuthorizedSuperAdminPhone(),
        linkedAtIso,
      });
    }
  }

  const coordinator = new FirestorePersistenceCoordinator(opts.store, opts.repo, {
    requireFirestorePersistence: true,
    requireStartupHydration: true,
    singleTxMaxOps: opts.singleTxMaxOps,
    maxOpsPerChunk: opts.maxOpsPerChunk,
  });

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(
    '/api',
    createApiRouter(opts.store, {
      verifyFirebaseIdToken: mockVerifier,
      firestoreRepo: opts.repo,
      persistenceCoordinator: coordinator,
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    coordinator,
    req: async (
      urlPath: string,
      init: {
        method?: string;
        token?: string;
        body?: unknown;
        headers?: Record<string, string>;
      } = {}
    ) => {
      const headers: Record<string, string> = { ...(init.headers ?? {}) };
      if (init.token) headers.Authorization = `Bearer ${init.token}`;
      if (init.body !== undefined) headers['Content-Type'] = 'application/json';
      const response = await fetch(`${baseUrl}${urlPath}`, {
        method: init.method ?? 'GET',
        headers,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      });
      const text = await response.text();
      let data: Record<string, unknown> = {};
      try {
        data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        data = { raw: text };
      }
      return { status: response.status, data };
    },
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/**
 * Helper to create a realistic pending multi-chunk operation in Firestore
 * by interrupting chunk 2 of a 2-chunk recoverable operation.
 */
async function seedPendingTwoChunkOp(params: {
  ctrl: ReturnType<typeof createControlledTransactionalDriver>;
  repo: GymFlowFirestoreRepository;
  operationId: string;
  idempotencyKey: string;
  ops: FirestoreWriteOp[];
  maxOpsPerChunk?: number;
}) {
  const { ctrl, repo, operationId, idempotencyKey, ops, maxOpsPerChunk = 2 } = params;
  const startTx = ctrl.getTxCallCount();
  // Tx sequence inside commitRecoverableOperation:
  //   startTx + 1 -> ledger registration
  //   startTx + 2 -> chunk 0 (succeeds)
  //   startTx + 3 -> chunk 1 (fail transiently -> leaves ledger PENDING with completedChunks = 1)
  ctrl.setFailPredicate(({ op, txCallNumber }) => {
    if (op === 'tx' && txCallNumber === startTx + 3) {
      return ctrl.makeUnavailable(`Simulated transient outage on ${operationId} chunk 1`);
    }
    return null;
  });

  const res = await repo.commitRecoverableOperation(ops, {
    operationId,
    idempotencyKey,
    maxOpsPerChunk,
  });
  ctrl.setFailPredicate(null);

  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.partialCommit, true);
    assert.equal(res.completedChunks, 1);
    assert.equal(res.totalChunks, 2);
  }
  const opDocId = buildRecoverableOpDocId(idempotencyKey);
  const ledger = ctrl.db
    .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
    ?.get(opDocId) as unknown as RecoverableOperationRecord;
  assert.equal(ledger.state, 'PENDING');
  assert.equal(ledger.completedChunks, 1);
  return { opDocId, ledger };
}

describe('Phase 3A — Persistence Recovery Fail-Closed Remediation (CB-3)', () => {
  it('Test A: Successful reconciliation returns ok: true with zero failures and marks all pending ops COMPLETED', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);

    const op1 = await seedPendingTwoChunkOp({
      ctrl,
      repo,
      operationId: 'op-rec-ok-1',
      idempotencyKey: 'idem-rec-ok-1',
      ops: [1, 2, 3, 4].map((n) => ({
        type: 'set',
        collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
        docId: `ok1-doc-${n}`,
        data: { id: `ok1-doc-${n}`, seq: n },
        createOnly: true,
      })),
    });

    const op2 = await seedPendingTwoChunkOp({
      ctrl,
      repo,
      operationId: 'op-rec-ok-2',
      idempotencyKey: 'idem-rec-ok-2',
      ops: [1, 2, 3, 4].map((n) => ({
        type: 'set',
        collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
        docId: `ok2-doc-${n}`,
        data: { id: `ok2-doc-${n}`, seq: n },
        createOnly: true,
      })),
    });

    const rec = await repo.reconcilePendingOperations();
    assert.equal(rec.ok, true);
    if (rec.ok) {
      assert.equal(rec.data.scanned, 2);
      assert.equal(rec.data.completed, 2);
      assert.equal(rec.data.failed, 0);
      assert.equal(rec.data.failedOperationIds.length, 0);
      assert.deepEqual(
        [...rec.data.operationIds].sort(),
        ['op-rec-ok-1', 'op-rec-ok-2']
      );
    }

    const ledger1 = ctrl.db
      .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
      ?.get(op1.opDocId) as unknown as RecoverableOperationRecord;
    const ledger2 = ctrl.db
      .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
      ?.get(op2.opDocId) as unknown as RecoverableOperationRecord;
    assert.equal(ledger1.state, 'COMPLETED');
    assert.equal(ledger1.completedChunks, 2);
    assert.equal(ledger2.state, 'COMPLETED');
    assert.equal(ledger2.completedChunks, 2);

    for (const prefix of ['ok1', 'ok2']) {
      for (let n = 1; n <= 4; n += 1) {
        assert.ok(
          ctrl.db
            .get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)
            ?.has(`${prefix}-doc-${n}`),
          `Expected reconciled doc ${prefix}-doc-${n} to exist`
        );
      }
    }
  });

  it('Test B: One failed pending operation causes reconcilePendingOperations() to fail closed without marking it COMPLETED or leaking sensitive payloads', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);

    const opOk1 = await seedPendingTwoChunkOp({
      ctrl,
      repo,
      operationId: 'op-mixed-ok-1',
      idempotencyKey: 'idem-mixed-ok-1',
      ops: [1, 2, 3, 4].map((n) => ({
        type: 'set',
        collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
        docId: `mixed-ok1-${n}`,
        data: { id: `mixed-ok1-${n}` },
        createOnly: true,
      })),
    });

    const opFail = await seedPendingTwoChunkOp({
      ctrl,
      repo,
      operationId: 'op-mixed-fail-2',
      idempotencyKey: 'idem-mixed-fail-2',
      ops: [1, 2, 3, 4].map((n) => ({
        type: 'set',
        collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
        docId: `mixed-fail2-${n}`,
        data: {
          id: `mixed-fail2-${n}`,
          sensitivePayload: 'SENSITIVE-PRIVATE-FIELD-DO-NOT-LEAK-777',
        },
        createOnly: true,
      })),
    });

    const opOk3 = await seedPendingTwoChunkOp({
      ctrl,
      repo,
      operationId: 'op-mixed-ok-3',
      idempotencyKey: 'idem-mixed-ok-3',
      ops: [1, 2, 3, 4].map((n) => ({
        type: 'set',
        collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
        docId: `mixed-ok3-${n}`,
        data: { id: `mixed-ok3-${n}` },
        createOnly: true,
      })),
    });

    // Fail specifically when writing docs belonging to op-mixed-fail-2 chunk 1
    ctrl.setFailPredicate(({ op, docId }) => {
      if (op === 'set' && docId && docId.startsWith('mixed-fail2-')) {
        return ctrl.makeUnavailable('Transient write failure for op-mixed-fail-2');
      }
      return null;
    });

    const rec = await repo.reconcilePendingOperations();
    ctrl.setFailPredicate(null);

    assert.equal(rec.ok, false, 'reconcilePendingOperations MUST fail closed when failed > 0');
    if (!rec.ok) {
      assert.equal(rec.code, 'FIRESTORE_UNAVAILABLE');
      assert.equal(rec.statusCode, 503);
      assert.ok(rec.data, 'diagnostic summary must be preserved on failure');
      assert.equal(rec.data?.scanned, 3);
      assert.equal(rec.data?.completed, 2);
      assert.equal(rec.data?.failed, 1);
      assert.deepEqual(rec.data?.failedOperationIds, ['op-mixed-fail-2']);
      assert.equal(
        rec.error.includes('SENSITIVE-PRIVATE-FIELD-DO-NOT-LEAK-777'),
        false,
        'error message must never expose sensitive document contents'
      );
    }

    // Successful pending ops remain completed
    const ledger1 = ctrl.db
      .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
      ?.get(opOk1.opDocId) as unknown as RecoverableOperationRecord;
    const ledger3 = ctrl.db
      .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
      ?.get(opOk3.opDocId) as unknown as RecoverableOperationRecord;
    assert.equal(ledger1.state, 'COMPLETED');
    assert.equal(ledger3.state, 'COMPLETED');

    // Failed pending op MUST NOT be marked COMPLETED (remains PENDING for safe retry)
    const failedLedger = ctrl.db
      .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
      ?.get(opFail.opDocId) as unknown as RecoverableOperationRecord;
    assert.equal(failedLedger.state, 'PENDING');
    assert.equal(failedLedger.completedChunks, 1);
    assert.equal(
      ctrl.db
        .get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)
        ?.has('mixed-fail2-3'),
      false
    );

    // Also verify a malformed PENDING ledger with missing chunks fails closed (never silently skipped)
    const malformedDocId = buildRecoverableOpDocId('idem-malformed-pending');
    await ctrl.driver.setDocument(
      FIRESTORE_ROOT_COLLECTIONS.systemConfig,
      malformedDocId,
      {
        operationId: 'op-malformed-pending',
        idempotencyKey: 'idem-malformed-pending',
        state: 'PENDING',
        totalChunks: 0,
        completedChunks: 0,
        totalOps: 2,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastError: null,
      },
      { merge: false }
    );

    // Clear the transient failure on op-mixed-fail-2 so only the malformed op fails now
    const recWithMalformed = await repo.reconcilePendingOperations();
    assert.equal(recWithMalformed.ok, false);
    if (!recWithMalformed.ok) {
      assert.equal(recWithMalformed.data?.failed, 1);
      assert.deepEqual(recWithMalformed.data?.failedOperationIds, ['op-malformed-pending']);
    }
    const malformedLedgerAfter = ctrl.db
      .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
      ?.get(malformedDocId) as unknown as RecoverableOperationRecord;
    assert.equal(malformedLedgerAfter.state, 'PENDING');
  });

  it('Test C: Startup hydration fails closed on failed pending-op reconciliation and blocks reads/writes until recovered', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);

    // Seed baseline production store in Firestore
    const prodStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    prodStore.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(prodStore, repo);

    const hSeed = await mountTestServer({ store: prodStore, repo });
    let prodGymId = '';
    try {
      const gymRes = await hSeed.req('/api/platform/gyms', {
        method: 'POST',
        token: SUPER_ADMIN_TOKEN,
        body: {
          name: 'Phase3 Recovery Gym',
          ownerName: 'Owner P3',
          ownerEmail: 'owner-p3@example.com',
          ownerPhone: '+919855550001',
          address: '100 Main St',
          state: 'Maharashtra',
          city: 'Mumbai',
          planId: prodStore.saasPlans[0].id,
          billingInterval: 'MONTHLY',
          onboardingMode: 'FREE_TRIAL',
          idempotencyKey: 'p3-seed-gym',
        },
      });
      assert.equal(gymRes.status, 201, JSON.stringify(gymRes.data));
      prodGymId = (gymRes.data.gym as { id: string }).id;
      const linkRes = await hSeed.req('/api/auth/owner/firebase-session', {
        method: 'POST',
        body: { idToken: OWNER_TOKEN },
      });
      assert.equal(linkRes.status, 200, JSON.stringify(linkRes.data));
    } finally {
      await hSeed.close();
    }

    // Plant an unfinished PENDING multi-chunk op in Firestore
    const pendingOp = await seedPendingTwoChunkOp({
      ctrl,
      repo,
      operationId: 'op-startup-pending-1',
      idempotencyKey: 'idem-startup-pending-1',
      ops: [1, 2, 3, 4].map((n) => ({
        type: 'set',
        collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
        docId: `startup-op-${n}`,
        data: { id: `startup-op-${n}` },
        createOnly: true,
      })),
    });

    const metaBefore = structuredClone(
      ctrl.db
        .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
        ?.get(RUNTIME_META_CONFIG_DOC_ID)
    );

    // Inject failure whenever reconciliation attempts chunk 1 of op-startup-pending-1
    ctrl.setFailPredicate(({ op, docId }) => {
      if (op === 'set' && docId && docId.startsWith('startup-op-')) {
        return ctrl.makeUnavailable('Firestore chunk commit failure during startup reconciliation');
      }
      return null;
    });

    const coldStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    const hyd = await hydrateStoreFromFirestore(coldStore, repo);

    assert.equal(hyd.ok, false);
    assert.equal(hyd.hydrated, false);
    assert.equal(hyd.reconciledOperations?.failed, 1);
    assert.deepEqual(hyd.reconciledOperations?.failedOperationIds, ['op-startup-pending-1']);
    assert.equal(coldStore.startupHydrationState, 'FAILED');
    assert.equal(coldStore.gyms.length, 0, 'store must not load partially recovered data');

    // Verify HTTP layer stays fail-closed for both reads and writes
    const hCold = await mountTestServer({ store: coldStore, repo });
    try {
      assert.equal(hCold.coordinator.isRecoveryRequired(), true);

      const readRes = await hCold.req(`/api/gym/${prodGymId}/members`, {
        method: 'GET',
        token: OWNER_TOKEN,
      });
      assert.equal(readRes.status, 503);
      assert.equal(readRes.data.code, 'FIRESTORE_STARTUP_HYDRATION_REQUIRED');
      assert.equal(coldStore.startupHydrationState, 'FAILED');

      const writeRes = await hCold.req('/api/platform/gyms', {
        method: 'POST',
        token: SUPER_ADMIN_TOKEN,
        body: { name: 'Blocked While Unreconciled' },
      });
      assert.equal(writeRes.status, 503);
      assert.equal(writeRes.data.code, 'FIRESTORE_STARTUP_HYDRATION_REQUIRED');
      assert.equal(coldStore.startupHydrationState, 'FAILED');

      // Existing production metadata and pending op ledger must remain protected
      assert.deepEqual(
        ctrl.db
          .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
          ?.get(RUNTIME_META_CONFIG_DOC_ID),
        metaBefore
      );
      const ledgerStillPending = ctrl.db
        .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
        ?.get(pendingOp.opDocId) as unknown as RecoverableOperationRecord;
      assert.equal(ledgerStillPending.state, 'PENDING');
    } finally {
      ctrl.setFailPredicate(null);
      await hCold.close();
    }

    // Defense-in-depth check: even if a custom/stub repo returned { ok: true, data: { failed: 1 } },
    // hydrateStoreFromFirestore() MUST still fail closed and mark startupHydrationState = 'FAILED'.
    const defenseStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    const fakeRepo = {
      reconcilePendingOperations: async () => ({
        ok: true as const,
        data: {
          scanned: 1,
          completed: 0,
          failed: 1,
          operationIds: ['stub-failed-op'],
          failedOperationIds: ['stub-failed-op'],
          quarantinedOperationIds: [],
        },
      }),
      loadExistingSnapshot: async () => {
        throw new Error('loadExistingSnapshot must NOT be called after failed reconciliation');
      },
      loadSuperAdminCredential: async () => {
        throw new Error('loadSuperAdminCredential must NOT be called after failed reconciliation');
      },
    } as unknown as GymFlowFirestoreRepository;

    const defenseHyd = await hydrateStoreFromFirestore(defenseStore, fakeRepo);
    assert.equal(defenseHyd.ok, false);
    assert.equal(defenseHyd.hydrated, false);
    assert.equal(defenseStore.startupHydrationState, 'FAILED');
    assert.equal(defenseHyd.reconciledOperations?.failed, 1);
  });

  it('Test D & Test E: Partial-commit recovery fails closed, releases mutex lock, preserves committed chunks, and succeeds cleanly on subsequent retry', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    // Mount with small singleTxMaxOps/maxOpsPerChunk to deterministically trigger multi-chunk writes
    const h = await mountTestServer({
      store,
      repo,
      singleTxMaxOps: 2,
      maxOpsPerChunk: 2,
    });

    try {
      // Create a gym & plan cleanly first (no injected failures)
      const gymRes = await h.req('/api/platform/gyms', {
        method: 'POST',
        token: SUPER_ADMIN_TOKEN,
        body: {
          name: 'Partial Recovery Gym',
          ownerName: 'Owner Partial',
          ownerEmail: 'partial-owner@example.com',
          ownerPhone: '+919855550001',
          address: '200 Park Rd',
          state: 'Maharashtra',
          city: 'Pune',
          planId: store.saasPlans[0].id,
          billingInterval: 'MONTHLY',
          onboardingMode: 'FREE_TRIAL',
          idempotencyKey: 'p3-partial-gym',
        },
      });
      assert.equal(gymRes.status, 201, JSON.stringify(gymRes.data));
      const gymId = (gymRes.data.gym as { id: string }).id;

      const linkRes = await h.req('/api/auth/owner/firebase-session', {
        method: 'POST',
        body: { idToken: OWNER_TOKEN },
      });
      assert.equal(linkRes.status, 200, JSON.stringify(linkRes.data));

      const planRes = await h.req(`/api/gym/${gymId}/plans`, {
        method: 'POST',
        token: OWNER_TOKEN,
        body: {
          name: 'Quarterly Pro',
          durationType: 'QUARTERLY',
          durationValue: 1,
          priceMinor: 450000,
        },
      });
      assert.equal(planRes.status, 201, JSON.stringify(planRes.data));
      const planId = (planRes.data.plan as { id: string }).id;

      // Trigger a multi-chunk member creation where chunk 0 commits and chunk 1 + immediate recovery fail!
      const txBeforeMember = ctrl.getTxCallCount();
      // txBeforeMember + 1 = ledger register
      // txBeforeMember + 2 = chunk 0 commits durably
      // txBeforeMember + 3 and onward = transient Firestore outage persists through immediate recovery
      ctrl.setFailPredicate(({ op, txCallNumber }) => {
        if (op === 'tx' && txCallNumber !== undefined && txCallNumber >= txBeforeMember + 3) {
          return ctrl.makeUnavailable('Simulated persistent Firestore outage after chunk 0');
        }
        return null;
      });

      const partialMemberRes = await h.req(`/api/gym/${gymId}/members`, {
        method: 'POST',
        token: OWNER_TOKEN,
        headers: { 'Idempotency-Key': 'p3-member-partial-1' },
        body: {
          name: 'Aarav Partial',
          phone: '+919866660001',
          email: 'aarav.partial@example.com',
          planId,
          paymentStatus: 'SUCCESS',
          paymentMethod: 'UPI',
          amountPaid: 4500,
        },
      });

      // 1. Recovery MUST NOT report success
      assert.equal(partialMemberRes.status, 503);
      assert.equal(partialMemberRes.data.code, 'FIRESTORE_PARTIAL_COMMIT_PENDING_RECOVERY');
      assert.equal(partialMemberRes.data.partialCommit, true);
      assert.ok(
        Number(partialMemberRes.data.completedChunks) >= 1,
        'earlier chunk must have been committed before failure'
      );

      // 2. Coordinator MUST remain in recovery-required state (flags NOT cleared, store NOT HYDRATED)
      assert.equal(h.coordinator.isNeedsRehydration(), true);
      assert.equal(h.coordinator.isRecoveryRequired(), true);
      assert.equal(store.startupHydrationState, 'FAILED');

      // 3. Pending ledger MUST still be PENDING in Firestore (earlier chunks NOT rolled back)
      const pendingLedgers = Array.from(
        ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.entries() ?? []
      ).filter(
        ([id, doc]) =>
          id.startsWith('op_') && !/_c\d+$/.test(id) && doc.state === 'PENDING'
      );
      assert.equal(pendingLedgers.length, 1, 'unfinished operation must remain PENDING in ledger');

      // 4. Mutex lock MUST be released: next request does NOT deadlock, retries recovery, and
      //    fails closed with 503 FIRESTORE_RECOVERY_REQUIRED while outage still persists.
      const readWhileOutage = await h.req(`/api/gym/${gymId}/members`, {
        method: 'GET',
        token: OWNER_TOKEN,
      });
      assert.equal(readWhileOutage.status, 503);
      assert.equal(readWhileOutage.data.code, 'FIRESTORE_RECOVERY_REQUIRED');
      assert.equal(h.coordinator.isNeedsRehydration(), true);
      assert.equal(store.startupHydrationState, 'FAILED');

      // Also verify background/scheduler runSerializedMutation respects recovery-required state & releases lock
      const bgWhileOutage = await h.coordinator.runSerializedMutation('test-bg-blocked', () => {
        throw new Error('Background callback must NOT execute while recovery is pending');
      });
      assert.equal(bgWhileOutage.ok, false);
      assert.equal(bgWhileOutage.code, 'FIRESTORE_RECOVERY_REQUIRED');
      assert.equal(h.coordinator.isNeedsRehydration(), true);

      // 5. Test E — Clear outage -> subsequent retry reconciles remaining chunks and reaches HYDRATED
      ctrl.setFailPredicate(null);

      const readAfterHeal = await h.req(`/api/gym/${gymId}/members`, {
        method: 'GET',
        token: OWNER_TOKEN,
      });
      assert.equal(readAfterHeal.status, 200);
      assert.equal(store.startupHydrationState, 'HYDRATED');
      assert.equal(h.coordinator.isNeedsRehydration(), false);
      assert.equal(h.coordinator.isRecoveryRequired(), false);

      // Pending ledger MUST now be COMPLETED and the member + membership + invoice MUST exist!
      const pendingAfterHeal = Array.from(
        ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.entries() ?? []
      ).filter(
        ([id, doc]) =>
          id.startsWith('op_') && !/_c\d+$/.test(id) && doc.state === 'PENDING'
      );
      assert.equal(pendingAfterHeal.length, 0);

      const membersAfterHeal = (readAfterHeal.data.items as Array<{ name: string }>) ?? [];
      assert.ok(
        membersAfterHeal.some((m) => m.name === 'Aarav Partial'),
        'reconciled member must appear after successful recovery retry'
      );
      assert.equal(
        ctrl.db.get(getGymSubcollectionPath(gymId, 'members'))?.size,
        1
      );
      assert.equal(
        ctrl.db.get(getGymSubcollectionPath(gymId, 'memberships'))?.size,
        1
      );
      assert.equal(
        ctrl.db.get(getGymSubcollectionPath(gymId, 'invoices'))?.size,
        1
      );
    } finally {
      ctrl.setFailPredicate(null);
      await h.close();
    }
  });

  it('Test D2: runSerializedMutation partial-commit failure fails closed, releases lock, and recovers on retry', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    const coordinator = new FirestorePersistenceCoordinator(store, repo, {
      requireFirestorePersistence: true,
      requireStartupHydration: true,
      singleTxMaxOps: 1,
      maxOpsPerChunk: 1,
    });

    // Seed two platform audit/notification mutations in a single serialized job -> 2 chunks
    const txStart = ctrl.getTxCallCount();
    ctrl.setFailPredicate(({ op, txCallNumber }) => {
      // txStart + 1 = ledger register, txStart + 2 = chunk 0 succeeds, txStart + 3+ = fails
      if (op === 'tx' && txCallNumber !== undefined && txCallNumber >= txStart + 3) {
        return ctrl.makeUnavailable('Outage during scheduler partial commit');
      }
      return null;
    });

    const partialBg = await coordinator.runSerializedMutation('multi-chunk-bg', () => {
      store.addNotification({
        dedupeKey: 'p3-bg-alert-1',
        gymId: 'platform',
        recipientRole: 'OWNER',
        recipientUserId: null,
        memberId: null,
        category: 'SYSTEM',
        title: 'BG Alert 1',
        message: 'First notification',
      });
      store.addNotification({
        dedupeKey: 'p3-bg-alert-2',
        gymId: 'platform',
        recipientRole: 'OWNER',
        recipientUserId: null,
        memberId: null,
        category: 'SYSTEM',
        title: 'BG Alert 2',
        message: 'Second notification',
      });
      return 'done';
    });

    assert.equal(partialBg.ok, false);
    assert.equal(partialBg.partialCommit, true);
    assert.equal(partialBg.code, 'FIRESTORE_PARTIAL_COMMIT_PENDING_RECOVERY');
    assert.equal(coordinator.isNeedsRehydration(), true);
    assert.equal(store.startupHydrationState, 'FAILED');

    // Clear outage -> next serialized job reconciles pending op and succeeds cleanly (lock released!)
    ctrl.setFailPredicate(null);
    const retryBg = await coordinator.runSerializedMutation('post-heal-bg', () => 'recovered');
    assert.equal(retryBg.ok, true);
    assert.equal(retryBg.value, 'recovered');
    assert.equal(store.startupHydrationState, 'HYDRATED');
    assert.equal(coordinator.isNeedsRehydration(), false);
  });

  it('Test F: Preserves idempotent multi-chunk replay, _persistVersion 409 conflicts, single-tx rollback, notifications & scheduler persistence', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    // 1. Multi-chunk recovery + idempotent replay produces zero duplicate writes
    const replayOps: FirestoreWriteOp[] = [1, 2, 3, 4].map((n) => ({
      type: 'set',
      collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
      docId: `f-replay-${n}`,
      data: { id: `f-replay-${n}`, seq: n },
      createOnly: true,
    }));
    await seedPendingTwoChunkOp({
      ctrl,
      repo,
      operationId: 'op-f-replay',
      idempotencyKey: 'idem-f-replay',
      ops: replayOps,
    });
    const recOk = await repo.reconcilePendingOperations();
    assert.equal(recOk.ok, true);

    const txBeforeReplay = ctrl.getTxCallCount();
    const replayRes = await repo.commitRecoverableOperation(replayOps, {
      operationId: 'op-f-replay',
      idempotencyKey: 'idem-f-replay',
      maxOpsPerChunk: 2,
    });
    assert.equal(replayRes.ok, true);
    if (replayRes.ok) {
      assert.equal(replayRes.data.idempotentReplay, true);
    }
    assert.equal(
      ctrl.getTxCallCount(),
      txBeforeReplay + 1,
      'idempotent replay must only check ledger and perform zero duplicate chunk writes'
    );

    // 2. Optimistic concurrency (_persistVersion) conflict returns 409 FIRESTORE_CONFLICT_STALE_WRITE
    const h = await mountTestServer({ store, repo });
    try {
      const gymRes = await h.req('/api/platform/gyms', {
        method: 'POST',
        token: SUPER_ADMIN_TOKEN,
        body: {
          name: 'Preserve Behavior Gym',
          ownerName: 'Owner Preserve',
          ownerEmail: 'preserve@example.com',
          ownerPhone: '+919855550001',
          address: '300 Civic Ave',
          state: 'Maharashtra',
          city: 'Nagpur',
          planId: store.saasPlans[0].id,
          billingInterval: 'MONTHLY',
          onboardingMode: 'FREE_TRIAL',
          idempotencyKey: 'p3-f-gym',
        },
      });
      assert.equal(gymRes.status, 201, JSON.stringify(gymRes.data));
      const gymId = (gymRes.data.gym as { id: string }).id;

      const linkRes = await h.req('/api/auth/owner/firebase-session', {
        method: 'POST',
        body: { idToken: OWNER_TOKEN },
      });
      assert.equal(linkRes.status, 200, JSON.stringify(linkRes.data));

      // Simulate external bump to _persistVersion on gyms/{gymId}
      const gymDoc = ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.gyms)?.get(gymId);
      assert.ok(gymDoc);
      gymDoc[PERSIST_VERSION_FIELD] = Number(gymDoc[PERSIST_VERSION_FIELD] ?? 0) + 5;

      const stalePatch = await h.req(`/api/platform/gyms/${gymId}`, {
        method: 'PATCH',
        token: SUPER_ADMIN_TOKEN,
        body: { name: 'Stale Overwrite Attempt' },
      });
      assert.equal(stalePatch.status, 409);
      assert.equal(stalePatch.data.code, 'FIRESTORE_CONFLICT_STALE_WRITE');
      assert.equal(store.startupHydrationState, 'HYDRATED');
      assert.equal(h.coordinator.isNeedsRehydration(), false);

      // 3. Single-tx write failure rolls back in-memory state cleanly without corrupting Firestore
      const plansBefore = store.plans.length;
      const plansInDbBefore =
        ctrl.db.get(getGymSubcollectionPath(gymId, 'plans'))?.size ?? 0;
      ctrl.setFailPredicate(({ op }) =>
        op === 'tx' ? ctrl.makeUnavailable('Transient single-tx failure') : null
      );
      const failedPlanRes = await h.req(`/api/gym/${gymId}/plans`, {
        method: 'POST',
        token: OWNER_TOKEN,
        body: {
          name: 'Should Roll Back',
          durationType: 'MONTHLY',
          durationValue: 1,
          priceMinor: 150000,
        },
      });
      ctrl.setFailPredicate(null);
      assert.equal(failedPlanRes.status, 503);
      assert.equal(store.plans.length, plansBefore, 'in-memory store must roll back on single-tx failure');
      assert.equal(
        ctrl.db.get(getGymSubcollectionPath(gymId, 'plans'))?.size ?? 0,
        plansInDbBefore,
        'Firestore plans collection must remain unchanged after single-tx rollback'
      );

      // 4. Notifications & scheduler persistence remain fully functional
      const notifRes = await h.coordinator.runSerializedMutation('notif-persist-check', () => {
        return store.addNotification({
          dedupeKey: `p3-notif-${gymId}`,
          gymId,
          recipientRole: 'OWNER',
          recipientUserId: null,
          memberId: null,
          category: 'MEMBERSHIP_RENEWED',
          title: 'Membership Alert',
          message: 'Persisted gym notification',
        });
      });
      assert.equal(notifRes.ok, true);
      assert.ok(notifRes.value?.id, 'created notification must return an id');
      assert.ok(
        ctrl.db
          .get(getGymSubcollectionPath(gymId, 'notifications'))
          ?.has(notifRes.value!.id),
        'gym notification must persist to Firestore'
      );

      const schedulerHandle = startServerScheduler(store, {
        persistenceCoordinator: h.coordinator,
        whatsappIntervalMs: 60 * 60 * 1000,
        backupIntervalMs: 60 * 60 * 1000,
      });
      try {
        await schedulerHandle.runWhatsAppTick();
      } finally {
        schedulerHandle.stop();
      }
      assert.equal(store.startupHydrationState, 'HYDRATED');
    } finally {
      ctrl.setFailPredicate(null);
      await h.close();
    }
  });

  it('Adversarial Test 1 (H-1): Unexpected exception during mutating middleware hydration/setup and GET recovery releases mutex cleanly and subsequent mutation succeeds', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    const h = await mountTestServer({ store, repo });
    try {
      // Force startupHydrationState = FAILED so ensureHydratedUnderLock() invokes repo.reconcilePendingOperations()
      store.startupHydrationState = 'FAILED';

      const originalReconcile = repo.reconcilePendingOperations.bind(repo);
      let shouldThrowUnexpected = true;
      repo.reconcilePendingOperations = async () => {
        if (shouldThrowUnexpected) {
          throw new Error('Unexpected synchronous/async crash inside reconciliation');
        }
        return originalReconcile();
      };

      // 1. Mutating POST hits unexpected throw inside ensureHydratedUnderLock() -> MUST return 503 and release mutex
      const crashedPost = await h.req('/api/platform/gyms', {
        method: 'POST',
        token: SUPER_ADMIN_TOKEN,
        body: {
          name: 'Should Fail Safely',
          ownerName: 'Crash Test',
          ownerEmail: 'crash@example.com',
          ownerPhone: '+919855550001',
          address: '10 Test Way',
          state: 'Maharashtra',
          city: 'Mumbai',
          planId: store.saasPlans[0].id,
          billingInterval: 'MONTHLY',
          onboardingMode: 'FREE_TRIAL',
          idempotencyKey: 'p3-adv1-crash',
        },
      });
      assert.equal(crashedPost.status, 503);
      assert.equal(crashedPost.data.code, 'FIRESTORE_STARTUP_HYDRATION_REQUIRED');
      assert.equal(store.startupHydrationState, 'FAILED');
      assert.equal(h.coordinator.isRecoveryRequired(), true);

      // 2. Non-mutating GET also hits unexpected throw -> MUST return 503 and release mutex (no hang)
      const crashedGet = await h.req('/api/platform/dashboard', {
        method: 'GET',
        token: SUPER_ADMIN_TOKEN,
      });
      assert.equal(crashedGet.status, 503);
      assert.equal(store.startupHydrationState, 'FAILED');

      // 3. Also simulate unexpected throw during pre-route snapshot capture AFTER hydration passes
      shouldThrowUnexpected = false;
      const originalCapture = store.captureRollbackSnapshot.bind(store);
      let throwOnRollbackCapture = true;
      store.captureRollbackSnapshot = () => {
        if (throwOnRollbackCapture) {
          throwOnRollbackCapture = false;
          throw new Error('Unexpected snapshot capture crash');
        }
        return originalCapture();
      };

      const crashedSetupPost = await h.req('/api/platform/gyms', {
        method: 'POST',
        token: SUPER_ADMIN_TOKEN,
        body: {
          name: 'Setup Crash Gym',
          ownerName: 'Crash Setup',
          ownerEmail: 'crash-setup@example.com',
          ownerPhone: '+919855550001',
          address: '11 Test Way',
          state: 'Maharashtra',
          city: 'Mumbai',
          planId: store.saasPlans[0].id,
          billingInterval: 'MONTHLY',
          onboardingMode: 'FREE_TRIAL',
          idempotencyKey: 'p3-adv1-setup-crash',
        },
      });
      assert.equal(crashedSetupPost.status, 503);
      assert.equal(crashedSetupPost.data.code, 'FIRESTORE_UNAVAILABLE');

      // 4. Subsequent mutation MUST NOT deadlock and MUST succeed cleanly (201)!
      const nextPost = await h.req('/api/platform/gyms', {
        method: 'POST',
        token: SUPER_ADMIN_TOKEN,
        body: {
          name: 'Post-Crash Recovered Gym',
          ownerName: 'Recovered Owner',
          ownerEmail: 'recovered-owner@example.com',
          ownerPhone: '+919855550001',
          address: '12 Recovery Ave',
          state: 'Maharashtra',
          city: 'Mumbai',
          planId: store.saasPlans[0].id,
          billingInterval: 'MONTHLY',
          onboardingMode: 'FREE_TRIAL',
          idempotencyKey: 'p3-adv1-recovered',
        },
      });
      assert.equal(nextPost.status, 201, JSON.stringify(nextPost.data));
      assert.equal(store.startupHydrationState, 'HYDRATED');
      assert.equal(h.coordinator.isRecoveryRequired(), false);
    } finally {
      await h.close();
    }
  });

  it('Adversarial Test 2 (H-2a): Malformed, empty, non-numeric, or out-of-range completedChunks on PENDING ledgers cannot return success', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);

    const invalidCases: Array<{ id: string; completedChunks: unknown }> = [
      { id: 'op-corrupt-str', completedChunks: 'corrupt' }, // NaN zero-iteration trap
      { id: 'op-corrupt-empty', completedChunks: '' },
      { id: 'op-corrupt-missing', completedChunks: undefined },
      { id: 'op-corrupt-eq-total', completedChunks: 2 }, // >= totalChunks zero-iteration trap
      { id: 'op-corrupt-gt-total', completedChunks: 5 },
      { id: 'op-corrupt-neg', completedChunks: -1 },
      { id: 'op-corrupt-float', completedChunks: 0.5 },
    ];

    for (const c of invalidCases) {
      const docId = buildRecoverableOpDocId(`idem-${c.id}`);
      const c0 = `${docId}_c0`;
      const c1 = `${docId}_c1`;
      await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, c0, {
        ops: [
          {
            type: 'set',
            collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
            docId: `${c.id}-doc-0`,
            data: { id: `${c.id}-doc-0` },
            createOnly: true,
          },
        ],
      });
      await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, c1, {
        ops: [
          {
            type: 'set',
            collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
            docId: `${c.id}-doc-1`,
            data: { id: `${c.id}-doc-1` },
            createOnly: true,
          },
        ],
      });
      const ledgerPayload: Record<string, unknown> = {
        operationId: c.id,
        idempotencyKey: `idem-${c.id}`,
        state: 'PENDING',
        totalChunks: 2,
        totalOps: 2,
        chunkDocIds: [c0, c1],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastError: null,
      };
      if (c.completedChunks !== undefined) {
        ledgerPayload.completedChunks = c.completedChunks;
      }
      await ctrl.driver.setDocument(
        FIRESTORE_ROOT_COLLECTIONS.systemConfig,
        docId,
        ledgerPayload,
        { merge: false }
      );
    }

    const rec = await repo.reconcilePendingOperations();
    assert.equal(rec.ok, false, 'malformed completedChunks MUST fail closed');
    if (!rec.ok) {
      assert.equal(rec.data?.scanned, invalidCases.length);
      assert.equal(rec.data?.completed, 0);
      assert.equal(rec.data?.failed, invalidCases.length);
      assert.equal(rec.data?.failedOperationIds.length, invalidCases.length);
    }

    // Verify NONE of the malformed ledgers were marked COMPLETED
    for (const c of invalidCases) {
      const docId = buildRecoverableOpDocId(`idem-${c.id}`);
      const ledger = ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.get(docId);
      assert.equal(ledger?.state, 'PENDING', `${c.id} must remain PENDING, never COMPLETED`);
    }

    // Verify startup hydration fails closed and preserves recovery-required state
    const coldStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    const hyd = await hydrateStoreFromFirestore(coldStore, repo);
    assert.equal(hyd.ok, false);
    assert.equal(hyd.hydrated, false);
    assert.equal(coldStore.startupHydrationState, 'FAILED');
  });

  it('Adversarial Test 3 (H-2b): Inconsistent chunk metadata (totalChunks mismatch, empty chunkDocIds entry, malformed inline chunks) cannot return success', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);

    // Case 1: totalChunks: 3 while chunkDocIds has only 2 entries
    const docMismatch = buildRecoverableOpDocId('idem-meta-mismatch');
    await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, docMismatch, {
      operationId: 'op-meta-mismatch',
      idempotencyKey: 'idem-meta-mismatch',
      state: 'PENDING',
      totalChunks: 3,
      completedChunks: 0,
      totalOps: 2,
      chunkDocIds: [`${docMismatch}_c0`, `${docMismatch}_c1`],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastError: null,
    });

    // Case 2: chunkDocIds contains an empty string entry
    const docBadId = buildRecoverableOpDocId('idem-meta-empty-chunk-id');
    await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, docBadId, {
      operationId: 'op-meta-empty-chunk-id',
      idempotencyKey: 'idem-meta-empty-chunk-id',
      state: 'PENDING',
      totalChunks: 2,
      completedChunks: 0,
      totalOps: 2,
      chunkDocIds: [`${docBadId}_c0`, '   '],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastError: null,
    });

    // Case 3: legacy inline chunks entry missing ops array
    const docBadInline = buildRecoverableOpDocId('idem-meta-bad-inline');
    await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, docBadInline, {
      operationId: 'op-meta-bad-inline',
      idempotencyKey: 'idem-meta-bad-inline',
      state: 'PENDING',
      totalChunks: 1,
      completedChunks: 0,
      totalOps: 1,
      chunks: [{ index: 0 }],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastError: null,
    });

    const rec = await repo.reconcilePendingOperations();
    assert.equal(rec.ok, false, 'inconsistent chunk metadata MUST fail closed');
    if (!rec.ok) {
      assert.equal(rec.data?.scanned, 3);
      assert.equal(rec.data?.completed, 0);
      assert.equal(rec.data?.failed, 3);
      assert.deepEqual(
        [...(rec.data?.failedOperationIds ?? [])].sort(),
        ['op-meta-bad-inline', 'op-meta-empty-chunk-id', 'op-meta-mismatch']
      );
    }

    for (const id of [docMismatch, docBadId, docBadInline]) {
      const ledger = ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.get(id);
      assert.equal(ledger?.state, 'PENDING', 'inconsistent ledger must never become COMPLETED');
    }

    const coldStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    const hyd = await hydrateStoreFromFirestore(coldStore, repo);
    assert.equal(hyd.ok, false);
    assert.equal(coldStore.startupHydrationState, 'FAILED');
  });

  it('Adversarial Test 4 (H-3): Partially committed FAILED ledger is detected on immediate recovery AND remains fail-closed/quarantined on subsequent startup & requests (while clean 0-chunk FAILED ledger does not wedge hydration)', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    // 1. First verify a cleanly rejected, structurally complete 0-chunk FAILED ledger does NOT wedge hydration
    const zeroFailDocId = buildRecoverableOpDocId('idem-clean-zero-fail');
    const zfC0 = `${zeroFailDocId}_c0`;
    const zfC1 = `${zeroFailDocId}_c1`;
    await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, zfC0, {
      operationId: 'op-clean-zero-fail',
      idempotencyKey: 'idem-clean-zero-fail',
      chunkIndex: 0,
      ops: [
        {
          type: 'set',
          collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
          docId: 'zf-doc-0',
          data: { id: 'zf-doc-0' },
          createOnly: true,
        },
      ],
    });
    await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, zfC1, {
      operationId: 'op-clean-zero-fail',
      idempotencyKey: 'idem-clean-zero-fail',
      chunkIndex: 1,
      ops: [
        {
          type: 'set',
          collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
          docId: 'zf-doc-1',
          data: { id: 'zf-doc-1' },
          createOnly: true,
        },
      ],
    });
    await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, zeroFailDocId, {
      operationId: 'op-clean-zero-fail',
      idempotencyKey: 'idem-clean-zero-fail',
      state: 'FAILED',
      totalChunks: 2,
      completedChunks: 0,
      totalOps: 2,
      chunkDocIds: [zfC0, zfC1],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastError: 'Pre-commit conflict on chunk 0 (0 chunks committed)',
      zeroCommitVerified: true,
      partialWriteSuspected: false,
    });

    const cleanRec = await repo.reconcilePendingOperations();
    assert.equal(cleanRec.ok, true, 'valid structurally complete 0-chunk FAILED ledger must not wedge recovery');

    // 2. Now trigger an HTTP multi-chunk mutation where chunk 0 commits and chunk 1 hits a terminal already-exists conflict!
    const h = await mountTestServer({
      store,
      repo,
      singleTxMaxOps: 2,
      maxOpsPerChunk: 2,
    });
    try {
      const gymRes = await h.req('/api/platform/gyms', {
        method: 'POST',
        token: SUPER_ADMIN_TOKEN,
        body: {
          name: 'Quarantine Test Gym',
          ownerName: 'Owner Q',
          ownerEmail: 'owner-q@example.com',
          ownerPhone: '+919855550001',
          address: '400 Quarantine Rd',
          state: 'Maharashtra',
          city: 'Mumbai',
          planId: store.saasPlans[0].id,
          billingInterval: 'MONTHLY',
          onboardingMode: 'FREE_TRIAL',
          idempotencyKey: 'p3-adv4-gym',
        },
      });
      assert.equal(gymRes.status, 201, JSON.stringify(gymRes.data));
      const gymId = (gymRes.data.gym as { id: string }).id;

      const linkRes = await h.req('/api/auth/owner/firebase-session', {
        method: 'POST',
        body: { idToken: OWNER_TOKEN },
      });
      assert.equal(linkRes.status, 200);

      const planRes = await h.req(`/api/gym/${gymId}/plans`, {
        method: 'POST',
        token: OWNER_TOKEN,
        body: {
          name: 'Monthly Plan Q',
          durationType: 'MONTHLY',
          durationValue: 1,
          priceMinor: 250000,
        },
      });
      assert.equal(planRes.status, 201);
      const planId = (planRes.data.plan as { id: string }).id;

      // Inject a terminal `already-exists` error on chunk 1 (txStart + 3) so chunk 0 commits
      // and executePendingRecoverableRecord marks the ledger `state: 'FAILED'` with `completedChunks: 1`.
      const txStart = ctrl.getTxCallCount();
      ctrl.setFailPredicate(({ op, txCallNumber }) => {
        if (op === 'tx' && txCallNumber === txStart + 3) {
          const conflictErr = new Error(
            'Simulated terminal conflict on chunk 1 after chunk 0 committed'
          ) as Error & { code?: string };
          conflictErr.code = 'already-exists';
          return conflictErr;
        }
        return null;
      });

      const memberRes = await h.req(`/api/gym/${gymId}/members`, {
        method: 'POST',
        token: OWNER_TOKEN,
        headers: { 'Idempotency-Key': 'p3-adv4-partial-terminal' },
        body: {
          name: 'Partial Terminal Member',
          phone: '+919877770001',
          email: 'partial.terminal@example.com',
          planId,
          paymentStatus: 'SUCCESS',
          paymentMethod: 'UPI',
          amountPaid: 2500,
        },
      });
      ctrl.setFailPredicate(null);

      // Immediate recovery MUST detect the partially-committed FAILED ledger and stay fail-closed!
      assert.equal(memberRes.data.code, 'FIRESTORE_PARTIAL_COMMIT_PENDING_RECOVERY');
      assert.equal(memberRes.data.partialCommit, true);
      assert.equal(h.coordinator.isNeedsRehydration(), true);
      assert.equal(h.coordinator.isRecoveryRequired(), true);
      assert.equal(store.startupHydrationState, 'FAILED');

      const quarantinedOpId = String(memberRes.data.operationId);

      // Verify the header ledger is FAILED with completedChunks >= 1 (never COMPLETED)
      const failedLedgers = Array.from(
        ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.entries() ?? []
      )
        .filter(
          ([docId, doc]) =>
            docId.startsWith('op_') &&
            !/_c\d+$/.test(docId) &&
            doc.operationId === quarantinedOpId
        )
        .map(([, doc]) => doc);
      assert.equal(failedLedgers.length, 1);
      assert.equal(failedLedgers[0].state, 'FAILED');
      assert.ok(Number(failedLedgers[0].completedChunks) >= 1);

      // Subsequent HTTP GET & POST MUST STILL fail closed (cannot clear recovery flags!)
      const nextGet = await h.req(`/api/gym/${gymId}/members`, {
        method: 'GET',
        token: OWNER_TOKEN,
      });
      assert.equal(nextGet.status, 503);
      assert.equal(nextGet.data.code, 'FIRESTORE_RECOVERY_REQUIRED');
      assert.equal(h.coordinator.isNeedsRehydration(), true);
      assert.equal(store.startupHydrationState, 'FAILED');

      const nextPost = await h.req(`/api/gym/${gymId}/plans`, {
        method: 'POST',
        token: OWNER_TOKEN,
        body: {
          name: 'Blocked Plan',
          durationType: 'MONTHLY',
          durationValue: 1,
          priceMinor: 100000,
        },
      });
      assert.equal(nextPost.status, 503);
      assert.equal(nextPost.data.code, 'FIRESTORE_RECOVERY_REQUIRED');

      // Subsequent cold-start hydration MUST ALSO detect & quarantine the same FAILED ledger!
      const coldStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
      const coldHyd = await hydrateStoreFromFirestore(coldStore, repo);
      assert.equal(coldHyd.ok, false);
      assert.equal(coldHyd.hydrated, false);
      assert.equal(coldStore.startupHydrationState, 'FAILED');
      assert.equal(coldHyd.reconciledOperations?.failed, 1);
      assert.deepEqual(coldHyd.reconciledOperations?.quarantinedOperationIds, [
        quarantinedOpId,
      ]);
    } finally {
      ctrl.setFailPredicate(null);
      await h.close();
    }
  });

  it('Adversarial Test 5: Concurrent GET, POST, and scheduler calls while recovery is required fail closed without deadlock and recover once cleanly on heal', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    const h = await mountTestServer({ store, repo });
    try {
      const gymRes = await h.req('/api/platform/gyms', {
        method: 'POST',
        token: SUPER_ADMIN_TOKEN,
        body: {
          name: 'Concurrent Recovery Gym',
          ownerName: 'Owner Conc',
          ownerEmail: 'conc@example.com',
          ownerPhone: '+919855550001',
          address: '500 Concurrency Ln',
          state: 'Maharashtra',
          city: 'Pune',
          planId: store.saasPlans[0].id,
          billingInterval: 'MONTHLY',
          onboardingMode: 'FREE_TRIAL',
          idempotencyKey: 'p3-adv5-gym',
        },
      });
      assert.equal(gymRes.status, 201);
      const gymId = (gymRes.data.gym as { id: string }).id;

      const linkRes = await h.req('/api/auth/owner/firebase-session', {
        method: 'POST',
        body: { idToken: OWNER_TOKEN },
      });
      assert.equal(linkRes.status, 200);

      // Seed a pending 2-chunk op and put server into FAILED startup hydration state with outage active
      await seedPendingTwoChunkOp({
        ctrl,
        repo,
        operationId: 'op-conc-pending',
        idempotencyKey: 'idem-conc-pending',
        ops: [1, 2, 3, 4].map((n) => ({
          type: 'set',
          collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
          docId: `conc-doc-${n}`,
          data: { id: `conc-doc-${n}` },
          createOnly: true,
        })),
      });

      ctrl.setFailPredicate(({ op, docId }) => {
        if (op === 'set' && docId && docId.startsWith('conc-doc-')) {
          return ctrl.makeUnavailable('Outage during concurrent recovery');
        }
        return null;
      });
      store.startupHydrationState = 'FAILED';

      // Fire concurrent GET + GET + POST + background scheduler mutation while outage persists
      const [g1, g2, p1, bg1] = await Promise.all([
        h.req(`/api/gym/${gymId}/members`, { method: 'GET', token: OWNER_TOKEN }),
        h.req(`/api/gym/${gymId}/members`, { method: 'GET', token: OWNER_TOKEN }),
        h.req(`/api/gym/${gymId}/plans`, {
          method: 'POST',
          token: OWNER_TOKEN,
          body: {
            name: 'Blocked Concurrent Plan',
            durationType: 'MONTHLY',
            durationValue: 1,
            priceMinor: 120000,
          },
        }),
        h.coordinator.runSerializedMutation('conc-bg-blocked', () => 'should-not-run'),
      ]);

      assert.equal(g1.status, 503);
      assert.equal(g2.status, 503);
      assert.equal(p1.status, 503);
      assert.equal(bg1.ok, false);
      assert.equal(store.startupHydrationState, 'FAILED');

      // Clear outage and fire concurrent GET + GET + POST simultaneously -> reconcile once cleanly
      ctrl.setFailPredicate(null);
      let reconcileCalls = 0;
      const origReconcile = repo.reconcilePendingOperations.bind(repo);
      repo.reconcilePendingOperations = async () => {
        reconcileCalls += 1;
        return origReconcile();
      };

      const [hg1, hg2, hp1] = await Promise.all([
        h.req(`/api/gym/${gymId}/members`, { method: 'GET', token: OWNER_TOKEN }),
        h.req(`/api/gym/${gymId}/members`, { method: 'GET', token: OWNER_TOKEN }),
        h.req(`/api/gym/${gymId}/plans`, {
          method: 'POST',
          token: OWNER_TOKEN,
          body: {
            name: 'Post-Heal Concurrent Plan',
            durationType: 'MONTHLY',
            durationValue: 1,
            priceMinor: 180000,
          },
        }),
      ]);

      assert.equal(hg1.status, 200);
      assert.equal(hg2.status, 200);
      assert.equal(hp1.status, 201);
      assert.equal(reconcileCalls, 1, 'concurrent queued requests must reconcile only once under mutex');
      assert.equal(store.startupHydrationState, 'HYDRATED');
      assert.equal(h.coordinator.isRecoveryRequired(), false);
      for (let n = 1; n <= 4; n += 1) {
        assert.ok(
          ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.has(`conc-doc-${n}`)
        );
      }
    } finally {
      ctrl.setFailPredicate(null);
      await h.close();
    }
  });

  it('Adversarial Test 6: Stale-write 409 whose rehydration fails preserves recovery flags across repeated failed retries and heals cleanly', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    const h = await mountTestServer({ store, repo });
    try {
      const gymRes = await h.req('/api/platform/gyms', {
        method: 'POST',
        token: SUPER_ADMIN_TOKEN,
        body: {
          name: 'Stale Rehydrate Gym',
          ownerName: 'Owner Stale',
          ownerEmail: 'stale-rehyd@example.com',
          ownerPhone: '+919855550001',
          address: '600 Version St',
          state: 'Maharashtra',
          city: 'Mumbai',
          planId: store.saasPlans[0].id,
          billingInterval: 'MONTHLY',
          onboardingMode: 'FREE_TRIAL',
          idempotencyKey: 'p3-adv6-gym',
        },
      });
      assert.equal(gymRes.status, 201);
      const gymId = (gymRes.data.gym as { id: string }).id;

      // Externally bump _persistVersion on gyms/{gymId} AND fail listDocuments so rehydration after 409 fails!
      const gymDoc = ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.gyms)?.get(gymId);
      assert.ok(gymDoc);
      gymDoc[PERSIST_VERSION_FIELD] = Number(gymDoc[PERSIST_VERSION_FIELD] ?? 0) + 3;
      gymDoc.name = 'Authoritative Newer Name';

      ctrl.setFailPredicate(({ op }) =>
        op === 'list' ? ctrl.makeUnavailable('Outage during post-409 rehydration') : null
      );

      const stalePatch = await h.req(`/api/platform/gyms/${gymId}`, {
        method: 'PATCH',
        token: SUPER_ADMIN_TOKEN,
        body: { name: 'Stale Write Should Roll Back' },
      });
      assert.equal(stalePatch.status, 409);
      assert.equal(stalePatch.data.code, 'FIRESTORE_CONFLICT_STALE_WRITE');
      assert.equal(h.coordinator.isNeedsRehydration(), true);
      assert.equal(h.coordinator.isRecoveryRequired(), true);
      assert.equal(store.startupHydrationState, 'FAILED');
      assert.equal(
        store.gyms.find((g) => g.id === gymId)?.name,
        'Stale Rehydrate Gym',
        'failed stale write must have rolled back in memory'
      );

      // Two back-to-back failed recovery attempts MUST stay fail-closed
      const retry1 = await h.req('/api/platform/dashboard', {
        method: 'GET',
        token: SUPER_ADMIN_TOKEN,
      });
      assert.equal(retry1.status, 503);
      assert.equal(retry1.data.code, 'FIRESTORE_RECOVERY_REQUIRED');
      assert.equal(h.coordinator.isNeedsRehydration(), true);
      assert.equal(store.startupHydrationState, 'FAILED');

      const retry2 = await h.req('/api/platform/dashboard', {
        method: 'GET',
        token: SUPER_ADMIN_TOKEN,
      });
      assert.equal(retry2.status, 503);
      assert.equal(retry2.data.code, 'FIRESTORE_RECOVERY_REQUIRED');
      assert.equal(h.coordinator.isNeedsRehydration(), true);
      assert.equal(store.startupHydrationState, 'FAILED');

      // Clear outage -> recovery succeeds, loads authoritative newer name, clears recovery flags
      ctrl.setFailPredicate(null);
      const healed = await h.req('/api/platform/dashboard', {
        method: 'GET',
        token: SUPER_ADMIN_TOKEN,
      });
      assert.equal(healed.status, 200);
      assert.equal(store.startupHydrationState, 'HYDRATED');
      assert.equal(h.coordinator.isNeedsRehydration(), false);
      assert.equal(h.coordinator.isRecoveryRequired(), false);
      assert.equal(
        store.gyms.find((g) => g.id === gymId)?.name,
        'Authoritative Newer Name'
      );
    } finally {
      ctrl.setFailPredicate(null);
      await h.close();
    }
  });
});

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createNonTransactionalDriver(initial?: {
  failPredicate?: (ctx: {
    op: 'list' | 'get' | 'set' | 'delete' | 'batch';
    collectionPath?: string;
    docId?: string;
    data?: Record<string, unknown>;
  }) => Error | null;
}) {
  const db = new Map<string, Map<string, Record<string, unknown>>>();
  let failPredicate = initial?.failPredicate ?? null;

  const getCol = (colPath: string) => {
    let col = db.get(colPath);
    if (!col) {
      col = new Map();
      db.set(colPath, col);
    }
    return col;
  };

  const driver: FirestoreCollectionDriver = {
    async listDocuments(colPath) {
      const err = failPredicate?.({ op: 'list', collectionPath: colPath });
      if (err) throw err;
      const col = db.get(colPath);
      if (!col) return [];
      return Array.from(col.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([id, data]) => ({ id, data: structuredClone(data) }));
    },
    async getDocument(colPath, docId) {
      const err = failPredicate?.({ op: 'get', collectionPath: colPath, docId });
      if (err) throw err;
      const raw = db.get(colPath)?.get(docId);
      return raw ? structuredClone(raw) : null;
    },
    async setDocument(colPath, docId, data, options) {
      const err = failPredicate?.({
        op: 'set',
        collectionPath: colPath,
        docId,
        data: structuredClone(data),
      });
      if (err) throw err;
      const col = getCol(colPath);
      if (options?.merge && col.has(docId)) {
        col.set(docId, { ...col.get(docId)!, ...structuredClone(data) });
      } else {
        col.set(docId, structuredClone(data));
      }
    },
    async deleteDocument(colPath, docId) {
      const err = failPredicate?.({ op: 'delete', collectionPath: colPath, docId });
      if (err) throw err;
      db.get(colPath)?.delete(docId);
    },
    async commitBatch(ops) {
      const err = failPredicate?.({ op: 'batch' });
      if (err) throw err;
      // Atomic pre-check for createOnly ops (mirrors Firestore WriteBatch.create)
      for (const op of ops) {
        if (op.type === 'set' && op.createOnly) {
          if (db.get(op.collectionPath)?.has(op.docId)) {
            const existsErr = new Error(
              `Document already exists at ${op.collectionPath}/${op.docId}.`
            ) as Error & { code?: string };
            existsErr.code = 'already-exists';
            throw existsErr;
          }
        }
      }
      for (const op of ops) {
        if (op.type === 'delete') {
          db.get(op.collectionPath)?.delete(op.docId);
        } else {
          const col = getCol(op.collectionPath);
          if (op.merge && col.has(op.docId)) {
            col.set(op.docId, { ...col.get(op.docId)!, ...structuredClone(op.data) });
          } else {
            col.set(op.docId, structuredClone(op.data));
          }
        }
      }
    },
  };

  return {
    db,
    driver,
    setFailPredicate: (
      fn:
        | ((ctx: {
            op: 'list' | 'get' | 'set' | 'delete' | 'batch';
            collectionPath?: string;
            docId?: string;
            data?: Record<string, unknown>;
          }) => Error | null)
        | null
    ) => {
      failPredicate = fn ?? null;
    },
  };
}

describe('Phase 3A Final Remediation — Adversarial Regression Suite (H-1, H-2, M-1..M-6, L-1..L-3)', () => {
  it('Mutex Test 1 & 2 (H-2): Synchronous route throw + rollback throw AND throwing next(err) release mutex cleanly and never re-enter patched res.json', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    const coordinator = new FirestorePersistenceCoordinator(store, repo, {
      requireFirestorePersistence: true,
      requireStartupHydration: true,
    });
    const mw = coordinator.middleware();

    // Test Case 1: Synchronous next() throw followed by rollback throw
    const origRestore = store.restoreRollbackSnapshot.bind(store);
    let throwRollback = true;
    store.restoreRollbackSnapshot = (snap) => {
      if (throwRollback) {
        throwRollback = false;
        throw new Error('Simulated rollback explosion after sync route throw');
      }
      return origRestore(snap);
    };

    const originalJsonCalls: Array<{ status: number; body: unknown }> = [];
    const forwardedErrors: unknown[] = [];
    let statusVal = 200;

    const makeMockReqRes = () => {
      const listeners = new Map<string, Set<(...a: unknown[]) => void>>();
      const req = {
        method: 'POST',
        path: '/test-sync-throw',
        body: {},
        header: () => undefined,
      } as unknown as express.Request;
      const resObj = {
        statusCode: 200,
        writableEnded: false,
        destroyed: false,
        locals: {} as Record<string, unknown>,
        status(code: number) {
          statusVal = code;
          resObj.statusCode = code;
          return resObj;
        },
        json(body: unknown) {
          originalJsonCalls.push({ status: statusVal, body });
          resObj.writableEnded = true;
          return resObj;
        },
        end() {
          resObj.writableEnded = true;
          return resObj;
        },
        on(ev: string, fn: (...a: unknown[]) => void) {
          if (!listeners.has(ev)) listeners.set(ev, new Set());
          listeners.get(ev)!.add(fn);
          return resObj;
        },
        off(ev: string, fn: (...a: unknown[]) => void) {
          listeners.get(ev)?.delete(fn);
          return resObj;
        },
      };
      const res = resObj as unknown as express.Response;
      return { req, res };
    };

    const { req: req1, res: res1 } = makeMockReqRes();
    const done1 = createDeferred<void>();
    mw(req1, res1, ((err?: unknown) => {
      if (err === undefined) {
        // First call: route handler throws synchronously
        throw new Error('Sync route handler failure');
      }
      // Second call: next(err) receives the error; respond via res.json (must use originalJson, no re-entry!)
      forwardedErrors.push(err);
      res1.status(500).json({ error: 'handled via next(err)' });
      done1.resolve();
    }) as express.NextFunction);
    await done1.promise;

    assert.equal(forwardedErrors.length, 1);
    assert.equal(originalJsonCalls.length, 1);
    assert.equal(originalJsonCalls[0].status, 500);

    // Mutex MUST be released: verify runSerializedMutation acquires immediately (no deadlock)
    const afterCase1 = await coordinator.runSerializedMutation('post-case1-check', () => 'unlocked-1');
    assert.equal(afterCase1.ok, true);
    assert.equal(afterCase1.value, 'unlocked-1');

    // Test Case 2: next(err) itself throws synchronously -> responds via originalJson, zero re-entry, mutex released
    originalJsonCalls.length = 0;
    let commitAtomicCalls = 0;
    const origCommit = repo.commitAtomicOperations.bind(repo);
    repo.commitAtomicOperations = async (...args) => {
      commitAtomicCalls += 1;
      return origCommit(...args);
    };

    const { req: req2, res: res2 } = makeMockReqRes();
    const done2 = createDeferred<void>();
    const origRes2Json = res2.json.bind(res2);
    res2.json = ((body: unknown) => {
      const out = origRes2Json(body);
      done2.resolve();
      return out;
    }) as express.Response['json'];

    mw(req2, res2, ((err?: unknown) => {
      if (err === undefined) {
        // Mutate store then throw synchronously
        store.addNotification({
          dedupeKey: 'throw-next-err-notif',
          gymId: 'platform',
          recipientRole: 'OWNER',
          recipientUserId: null,
          memberId: null,
          category: 'SYSTEM',
          title: 'Should Rollback',
          message: 'Should Rollback',
        });
        throw new Error('Sync route throw before throwing next(err)');
      }
      // next(err) itself throws!
      throw new Error('Express error middleware threw synchronously');
    }) as express.NextFunction);
    await done2.promise;

    assert.equal(originalJsonCalls.length, 1, 'must respond once via originalJson');
    assert.equal(originalJsonCalls[0].status, 500);
    assert.equal(commitAtomicCalls, 0, 'throwing next(err) must NEVER re-enter persistAndRespond/commit');

    const afterCase2 = await coordinator.runSerializedMutation('post-case2-check', () => 'unlocked-2');
    assert.equal(afterCase2.ok, true);
    assert.equal(afterCase2.value, 'unlocked-2');
  });

  it('Mutex Test 3 & 7 (M-5): Preparation failure plus rollback failure AND commit failure plus rollback failure release coordinator cleanly', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    const coordinator = new FirestorePersistenceCoordinator(store, repo, {
      requireFirestorePersistence: true,
      requireStartupHydration: true,
    });

    const app = express();
    app.use(express.json());
    app.use('/api', coordinator.middleware());
    app.post('/api/test-prep-fail', (_req, res) => {
      // Corrupt store.gyms with an un-snapshottable getter to force captureStorePersistenceSnapshot()
      // inside persistAndRespond() preparation to throw!
      Object.defineProperty(store, 'gyms', {
        configurable: true,
        get() {
          throw new Error('Simulated persistence preparation snapshot crash');
        },
      });
      res.status(200).json({ ok: true });
    });
    app.post('/api/test-commit-fail', (_req, res) => {
      store.addNotification({
        dedupeKey: 'commit-fail-rollback-throw',
        gymId: 'platform',
        recipientRole: 'OWNER',
        recipientUserId: null,
        memberId: null,
        category: 'SYSTEM',
        title: 'Commit Fail',
        message: 'Commit Fail',
      });
      res.status(201).json({ ok: true });
    });
    app.post('/api/test-ok', (_req, res) => {
      store.addNotification({
        dedupeKey: 'after-double-fault-ok',
        gymId: 'platform',
        recipientRole: 'OWNER',
        recipientUserId: null,
        memberId: null,
        category: 'SYSTEM',
        title: 'Post-Fault OK',
        message: 'Post-Fault OK',
      });
      res.status(201).json({ ok: true });
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Save real gyms array and restoreRollbackSnapshot
      const realGyms = store.gyms;
      const origRestore = store.restoreRollbackSnapshot.bind(store);
      let failRestore = true;
      store.restoreRollbackSnapshot = (snap) => {
        // Restore gyms property so subsequent tests work, then throw to simulate rollback failure
        Object.defineProperty(store, 'gyms', {
          configurable: true,
          writable: true,
          value: realGyms,
        });
        if (failRestore) {
          failRestore = false;
          throw new Error('Simulated rollback throw during prepErr');
        }
        return origRestore(snap);
      };

      // Case 3: Preparation throws AND rollback throws -> MUST return 503 and release mutex
      const prepRes = await fetch(`${baseUrl}/api/test-prep-fail`, { method: 'POST' });
      const prepBody = (await prepRes.json()) as Record<string, unknown>;
      assert.equal(prepRes.status, 503);
      assert.equal(prepBody.code, 'FIRESTORE_UNAVAILABLE');

      // Coordinator MUST NOT be locked -> next request succeeds cleanly
      const okAfterPrep = await fetch(`${baseUrl}/api/test-ok`, { method: 'POST' });
      assert.equal(okAfterPrep.status, 201);

      // Case 7: Commit failure (repo throws unexpectedly) + rollback throw -> MUST return 503 and release mutex
      failRestore = true;
      const origCommit = repo.commitAtomicOperations.bind(repo);
      let throwCommit = true;
      repo.commitAtomicOperations = async (...args) => {
        if (throwCommit) {
          throwCommit = false;
          throw new Error('Unexpected commitAtomicOperations crash');
        }
        return origCommit(...args);
      };

      const commitFailRes = await fetch(`${baseUrl}/api/test-commit-fail`, { method: 'POST' });
      const commitFailBody = (await commitFailRes.json()) as Record<string, unknown>;
      assert.equal(commitFailRes.status, 503);
      assert.equal(commitFailBody.code, 'FIRESTORE_UNAVAILABLE');

      // Coordinator MUST NOT be locked -> runSerializedMutation succeeds immediately
      const unlocked = await coordinator.runSerializedMutation('verify-unlocked', () => 'free');
      assert.equal(unlocked.ok, true);
      assert.equal(unlocked.value, 'free');
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('Mutex Test 4 (H-2): Two overlapping POST requests with async first commit enforce strict mutual exclusion with deterministic barrier', async () => {
    const ctrl = createControlledTransactionalDriver();
    const firstCommitEntered = createDeferred<void>();
    const allowFirstCommitFinish = createDeferred<void>();
    const req2ReachedMiddleware = createDeferred<void>();

    const events: string[] = [];
    const baseDriver = ctrl.driver;
    let interceptNextTx = false;
    const gatedDriver: FirestoreCollectionDriver = {
      ...baseDriver,
      async runTransaction<T>(fn: (tx: FirestoreTransactionContext) => Promise<T>): Promise<T> {
        if (interceptNextTx) {
          interceptNextTx = false;
          events.push('req1:tx-enter');
          firstCommitEntered.resolve();
          await allowFirstCommitFinish.promise;
          const res = await baseDriver.runTransaction!(fn);
          events.push('req1:tx-exit');
          return res;
        }
        return baseDriver.runTransaction!(fn);
      },
    };

    const repo = new GymFlowFirestoreRepository(gatedDriver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    const coordinator = new FirestorePersistenceCoordinator(store, repo, {
      requireFirestorePersistence: true,
      requireStartupHydration: true,
    });

    const app = express();
    app.use(express.json());
    app.use('/api', (req, _res, next) => {
      if (req.path === '/mutate/req2') {
        req2ReachedMiddleware.resolve();
      }
      next();
    });
    app.use('/api', coordinator.middleware());
    app.post('/api/mutate/:tag', (req, res) => {
      const tag = req.params.tag;
      events.push(`${tag}:route-enter`);
      store.addNotification({
        dedupeKey: `overlap-${tag}`,
        gymId: 'platform',
        recipientRole: 'OWNER',
        recipientUserId: null,
        memberId: null,
        category: 'SYSTEM',
        title: `Title ${tag}`,
        message: `Msg ${tag}`,
      });
      res.status(201).json({ tag });
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Arm barrier for Request 1's Firestore commit transaction
      interceptNextTx = true;
      const p1 = fetch(`${baseUrl}/api/mutate/req1`, { method: 'POST' });

      // Deterministically wait until Request 1 is inside its Firestore commit tx
      await firstCommitEntered.promise;

      // Fire Request 2 while Request 1 is still committing and wait deterministically until
      // Request 2 has arrived at the Express server and entered coordinator.middleware()
      const p2 = fetch(`${baseUrl}/api/mutate/req2`, { method: 'POST' });
      await req2ReachedMiddleware.promise;
      await new Promise<void>((r) => setImmediate(r));
      await new Promise<void>((r) => setImmediate(r));
      assert.equal(
        events.includes('req2:route-enter'),
        false,
        `Request 2 must stay blocked until Request 1 finishes committing; saw: ${events.join(', ')}`
      );

      // Release Request 1's commit -> Request 1 completes, then Request 2 enters and completes
      allowFirstCommitFinish.resolve();
      const [r1, r2] = await Promise.all([p1, p2]);
      assert.equal(r1.status, 201);
      assert.equal(r2.status, 201);

      assert.deepEqual(events, [
        'req1:route-enter',
        'req1:tx-enter',
        'req1:tx-exit',
        'req2:route-enter',
      ]);
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('Mutex Test 5 (M-6): Client disconnect during an async route handler keeps coordinator locked until handler completes, rolls back stale mutations, and serializes Request 2 cleanly', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    const coordinator = new FirestorePersistenceCoordinator(store, repo, {
      requireFirestorePersistence: true,
      requireStartupHydration: true,
    });

    const route1Entered = createDeferred<void>();
    const route1DisconnectSeen = createDeferred<void>();
    const allowRoute1Resume = createDeferred<void>();
    const req2ReachedMiddleware = createDeferred<void>();
    const events: string[] = [];

    const app = express();
    app.use(express.json());
    app.use('/api', (req, _res, next) => {
      if (req.path === '/second-mutate') {
        req2ReachedMiddleware.resolve();
      }
      next();
    });
    app.use('/api', coordinator.middleware());
    app.post('/api/async-mutate', async (_req, res) => {
      events.push('req1:async-enter');
      res.on('close', () => {
        if (!res.writableEnded) {
          events.push('req1:socket-closed');
          route1DisconnectSeen.resolve();
        }
      });
      route1Entered.resolve();

      // Suspend mid-handler while client disconnects
      await allowRoute1Resume.promise;

      // Handler resumes after disconnect and mutates shared store before calling res.json
      events.push('req1:post-await-mutate');
      store.addNotification({
        dedupeKey: 'aborted-req1-stale-notif',
        gymId: 'platform',
        recipientRole: 'OWNER',
        recipientUserId: null,
        memberId: null,
        category: 'SYSTEM',
        title: 'Stale Aborted Mutation',
        message: 'Must be rolled back and never persisted',
      });
      res.status(201).json({ ok: true });
      events.push('req1:res-json-called');
    });

    app.post('/api/second-mutate', (_req, res) => {
      events.push('req2:route-enter');
      // At the moment Request 2 enters, Request 1's stale mutation MUST already be rolled back!
      const staleExistsInMemory = store.notifications.some(
        (n) => n.dedupeKey === 'aborted-req1-stale-notif'
      );
      store.addNotification({
        dedupeKey: 'clean-req2-notif',
        gymId: 'platform',
        recipientRole: 'OWNER',
        recipientUserId: null,
        memberId: null,
        category: 'SYSTEM',
        title: 'Clean Request 2',
        message: 'Must persist cleanly',
      });
      res.status(201).json({ ok: true, staleExistsInMemory });
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const abortCtrl = new AbortController();
      const p1 = fetch(`${baseUrl}/api/async-mutate`, {
        method: 'POST',
        signal: abortCtrl.signal,
      }).catch(() => null);

      await route1Entered.promise;

      // Disconnect client while async route handler is still executing
      abortCtrl.abort();
      await route1DisconnectSeen.promise;

      // Immediately send Request 2 while Request 1's async handler is STILL suspended,
      // and wait deterministically until Request 2 arrives at coordinator.middleware()
      const p2 = fetch(`${baseUrl}/api/second-mutate`, { method: 'POST' });
      await req2ReachedMiddleware.promise;
      await new Promise<void>((r) => setImmediate(r));
      await new Promise<void>((r) => setImmediate(r));
      assert.equal(
        events.includes('req2:route-enter'),
        false,
        `Request 2 MUST stay blocked while disconnected async Request 1 is still executing; events=${events.join(', ')}`
      );

      // Now allow Request 1's async handler to resume, mutate, and call res.json()
      allowRoute1Resume.resolve();
      await p1;
      const r2 = await p2;
      const r2Body = (await r2.json()) as Record<string, unknown>;

      assert.equal(r2.status, 201);
      assert.equal(
        r2Body.staleExistsInMemory,
        false,
        'aborted Request 1 mutations must roll back before Request 2 enters'
      );

      // Verify strict ordering: Request 2 entered ONLY AFTER Request 1 finished & rolled back
      const idxReq1Finished = events.indexOf('req1:res-json-called');
      const idxReq2Entered = events.indexOf('req2:route-enter');
      assert.ok(idxReq1Finished >= 0 && idxReq2Entered > idxReq1Finished);

      // Verify stale Request 1 mutation was NOT committed to Firestore, while Request 2 WAS committed
      const persistedNotifs = Array.from(
        ctrl.db.get(getGymSubcollectionPath('platform', 'notifications'))?.values() ?? []
      ) as Array<{ dedupeKey?: string }>;
      const persistedKeys = persistedNotifs.map((n) => n.dedupeKey);
      assert.equal(
        persistedKeys.includes('aborted-req1-stale-notif'),
        false,
        'disconnected Request 1 must NEVER commit stale changes to Firestore'
      );
      assert.equal(
        persistedKeys.includes('clean-req2-notif'),
        true,
        'Request 2 must persist cleanly to Firestore'
      );
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('Mutex Test 6 (L-1): UNINITIALIZED GET hydrates cleanly on Firestore availability and fails closed on Firestore outage', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);

    // Seed an existing gym in Firestore using a seed store
    const seedStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    seedStore.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(seedStore, repo);
    const hSeed = await mountTestServer({ store: seedStore, repo });
    try {
      const gymRes = await hSeed.req('/api/platform/gyms', {
        method: 'POST',
        token: SUPER_ADMIN_TOKEN,
        body: {
          name: 'Uninitialized GET Hydration Gym',
          ownerName: 'Owner U',
          ownerEmail: 'owner-u@example.com',
          ownerPhone: '+919855550001',
          address: '1 Hydration Pl',
          state: 'Maharashtra',
          city: 'Mumbai',
          planId: seedStore.saasPlans[0].id,
          billingInterval: 'MONTHLY',
          onboardingMode: 'FREE_TRIAL',
          idempotencyKey: 'p3-l1-seed-gym',
        },
      });
      assert.equal(gymRes.status, 201);
    } finally {
      await hSeed.close();
    }

    // 1. Cold UNINITIALIZED store while Firestore is unavailable -> GET MUST fail closed (503), never serve empty data
    const failedColdStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    assert.equal(failedColdStore.startupHydrationState, 'UNINITIALIZED');
    const hFail = await mountTestServer({ store: failedColdStore, repo });
    try {
      ctrl.setFailPredicate(({ op }) =>
        op === 'list' ? ctrl.makeUnavailable('Outage on cold UNINITIALIZED GET') : null
      );
      const getFail = await hFail.req('/api/platform/dashboard', {
        method: 'GET',
        token: SUPER_ADMIN_TOKEN,
      });
      assert.equal(getFail.status, 503);
      assert.equal(getFail.data.code, 'FIRESTORE_STARTUP_HYDRATION_REQUIRED');
      assert.equal(failedColdStore.startupHydrationState, 'FAILED');
    } finally {
      ctrl.setFailPredicate(null);
      await hFail.close();
    }

    // 2. Cold UNINITIALIZED store while Firestore is healthy -> GET MUST hydrate and serve real Firestore data!
    const healthyColdStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    assert.equal(healthyColdStore.startupHydrationState, 'UNINITIALIZED');
    const hOk = await mountTestServer({ store: healthyColdStore, repo });
    try {
      const getOk = await hOk.req('/api/platform/dashboard', {
        method: 'GET',
        token: SUPER_ADMIN_TOKEN,
      });
      assert.equal(getOk.status, 200, JSON.stringify(getOk.data));
      assert.equal(healthyColdStore.startupHydrationState, 'HYDRATED');
      assert.ok(
        healthyColdStore.gyms.some((g) => g.name === 'Uninitialized GET Hydration Gym'),
        'GET on UNINITIALIZED store must hydrate authoritative Firestore state'
      );
    } finally {
      await hOk.close();
    }
  });

  it('Chunk Validation Tests 8-15 (M-1 & L-3): Duplicate/untrimmed/slash chunkDocIds, empty ops, conflicting metadata, null/NaN completedChunks, bad totalChunks, and invalid chunk ownership/index all fail with ZERO target writes', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);

    const makeValidOp = (docId: string): FirestoreWriteOp => ({
      type: 'set',
      collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
      docId,
      data: { id: docId },
      createOnly: true,
    });

    const cases: Array<{ name: string; setup: () => Promise<string> }> = [
      {
        // Case 8: Duplicate chunkDocIds
        name: 'op-dup-chunk-ids',
        setup: async () => {
          const docId = buildRecoverableOpDocId('idem-dup-chunk-ids');
          const c0 = `${docId}_c0`;
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, c0, {
            operationId: 'op-dup-chunk-ids',
            chunkIndex: 0,
            ops: [makeValidOp('dup-target-0')],
          });
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, docId, {
            operationId: 'op-dup-chunk-ids',
            idempotencyKey: 'idem-dup-chunk-ids',
            state: 'PENDING',
            totalChunks: 2,
            completedChunks: 0,
            totalOps: 2,
            chunkDocIds: [c0, c0],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            lastError: null,
          });
          return docId;
        },
      },
      {
        // Case 9a: Empty referenced ops array on chunk 1 (chunk 0 valid -> STILL zero writes to chunk 0!)
        name: 'op-empty-ref-ops',
        setup: async () => {
          const docId = buildRecoverableOpDocId('idem-empty-ref-ops');
          const c0 = `${docId}_c0`;
          const c1 = `${docId}_c1`;
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, c0, {
            operationId: 'op-empty-ref-ops',
            chunkIndex: 0,
            ops: [makeValidOp('empty-ref-target-0')],
          });
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, c1, {
            operationId: 'op-empty-ref-ops',
            chunkIndex: 1,
            ops: [],
          });
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, docId, {
            operationId: 'op-empty-ref-ops',
            idempotencyKey: 'idem-empty-ref-ops',
            state: 'PENDING',
            totalChunks: 2,
            completedChunks: 0,
            totalOps: 2,
            chunkDocIds: [c0, c1],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            lastError: null,
          });
          return docId;
        },
      },
      {
        // Case 9b: Empty inline ops array
        name: 'op-empty-inline-ops',
        setup: async () => {
          const docId = buildRecoverableOpDocId('idem-empty-inline-ops');
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, docId, {
            operationId: 'op-empty-inline-ops',
            idempotencyKey: 'idem-empty-inline-ops',
            state: 'PENDING',
            totalChunks: 2,
            completedChunks: 0,
            totalOps: 1,
            chunks: [{ index: 0, ops: [makeValidOp('empty-inline-target-0')] }, { index: 1, ops: [] }],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            lastError: null,
          });
          return docId;
        },
      },
      {
        // Case 10a: Untrimmed chunkDocId
        name: 'op-untrimmed-chunk-id',
        setup: async () => {
          const docId = buildRecoverableOpDocId('idem-untrimmed-chunk-id');
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, docId, {
            operationId: 'op-untrimmed-chunk-id',
            idempotencyKey: 'idem-untrimmed-chunk-id',
            state: 'PENDING',
            totalChunks: 1,
            completedChunks: 0,
            totalOps: 1,
            chunkDocIds: [` ${docId}_c0 `],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            lastError: null,
          });
          return docId;
        },
      },
      {
        // Case 10b: Slash-containing chunkDocId
        name: 'op-slash-chunk-id',
        setup: async () => {
          const docId = buildRecoverableOpDocId('idem-slash-chunk-id');
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, docId, {
            operationId: 'op-slash-chunk-id',
            idempotencyKey: 'idem-slash-chunk-id',
            state: 'PENDING',
            totalChunks: 1,
            completedChunks: 0,
            totalOps: 1,
            chunkDocIds: [`nested/${docId}_c0`],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            lastError: null,
          });
          return docId;
        },
      },
      {
        // Case 11: Conflicting chunkDocIds and inline chunks metadata
        name: 'op-conflicting-meta',
        setup: async () => {
          const docId = buildRecoverableOpDocId('idem-conflicting-meta');
          const c0 = `${docId}_c0`;
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, c0, {
            operationId: 'op-conflicting-meta',
            chunkIndex: 0,
            ops: [makeValidOp('conflict-meta-target-0')],
          });
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, docId, {
            operationId: 'op-conflicting-meta',
            idempotencyKey: 'idem-conflicting-meta',
            state: 'PENDING',
            totalChunks: 1,
            completedChunks: 0,
            totalOps: 1,
            chunkDocIds: [c0],
            chunks: [{ index: 0, ops: [makeValidOp('conflict-meta-inline-0')] }],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            lastError: null,
          });
          return docId;
        },
      },
      {
        // Case 12a: completedChunks null
        name: 'op-completed-null',
        setup: async () => {
          const docId = buildRecoverableOpDocId('idem-completed-null');
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, docId, {
            operationId: 'op-completed-null',
            idempotencyKey: 'idem-completed-null',
            state: 'PENDING',
            totalChunks: 1,
            completedChunks: null,
            totalOps: 1,
            chunks: [{ index: 0, ops: [makeValidOp('null-completed-target')] }],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            lastError: null,
          });
          return docId;
        },
      },
      {
        // Case 12b: completedChunks NaN
        name: 'op-completed-nan',
        setup: async () => {
          const docId = buildRecoverableOpDocId('idem-completed-nan');
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, docId, {
            operationId: 'op-completed-nan',
            idempotencyKey: 'idem-completed-nan',
            state: 'PENDING',
            totalChunks: 1,
            completedChunks: Number.NaN,
            totalOps: 1,
            chunks: [{ index: 0, ops: [makeValidOp('nan-completed-target')] }],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            lastError: null,
          });
          return docId;
        },
      },
      ...([
        { suffix: 'zero', totalChunks: 0 },
        { suffix: 'neg', totalChunks: -1 },
        { suffix: 'float', totalChunks: 1.5 },
        { suffix: 'str', totalChunks: '2' },
      ] as Array<{ suffix: string; totalChunks: unknown }>).map((tc) => ({
        // Case 13: Invalid totalChunks (0, -1, 1.5, '2')
        name: `op-total-${tc.suffix}`,
        setup: async () => {
          const docId = buildRecoverableOpDocId(`idem-total-${tc.suffix}`);
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, docId, {
            operationId: `op-total-${tc.suffix}`,
            idempotencyKey: `idem-total-${tc.suffix}`,
            state: 'PENDING',
            totalChunks: tc.totalChunks,
            completedChunks: 0,
            totalOps: 1,
            chunks: [{ index: 0, ops: [makeValidOp(`total-${tc.suffix}-target`)] }],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            lastError: null,
          });
          return docId;
        },
      })),
      {
        // Case 14a: Referenced chunk operationId ownership mismatch on chunk 1 -> ZERO writes (not even chunk 0!)
        name: 'op-bad-owner-chunk',
        setup: async () => {
          const docId = buildRecoverableOpDocId('idem-bad-owner-chunk');
          const c0 = `${docId}_c0`;
          const c1 = `${docId}_c1`;
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, c0, {
            operationId: 'op-bad-owner-chunk',
            chunkIndex: 0,
            ops: [makeValidOp('bad-owner-target-0')],
          });
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, c1, {
            operationId: 'some-other-operation-id',
            chunkIndex: 1,
            ops: [makeValidOp('bad-owner-target-1')],
          });
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, docId, {
            operationId: 'op-bad-owner-chunk',
            idempotencyKey: 'idem-bad-owner-chunk',
            state: 'PENDING',
            totalChunks: 2,
            completedChunks: 0,
            totalOps: 2,
            chunkDocIds: [c0, c1],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            lastError: null,
          });
          return docId;
        },
      },
      {
        // Case 14b: Referenced chunk chunkIndex mismatch
        name: 'op-bad-index-chunk',
        setup: async () => {
          const docId = buildRecoverableOpDocId('idem-bad-index-chunk');
          const c0 = `${docId}_c0`;
          const c1 = `${docId}_c1`;
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, c0, {
            operationId: 'op-bad-index-chunk',
            chunkIndex: 0,
            ops: [makeValidOp('bad-index-target-0')],
          });
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, c1, {
            operationId: 'op-bad-index-chunk',
            chunkIndex: 99,
            ops: [makeValidOp('bad-index-target-1')],
          });
          await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, docId, {
            operationId: 'op-bad-index-chunk',
            idempotencyKey: 'idem-bad-index-chunk',
            state: 'PENDING',
            totalChunks: 2,
            completedChunks: 0,
            totalOps: 2,
            chunkDocIds: [c0, c1],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            lastError: null,
          });
          return docId;
        },
      },
    ];

    const docIds: string[] = [];
    for (const c of cases) {
      docIds.push(await c.setup());
    }

    const rec = await repo.reconcilePendingOperations();
    assert.equal(rec.ok, false, 'all invalid chunk validation cases must fail closed');
    if (!rec.ok) {
      const expectedIds = cases.map((c) => c.name).sort();
      assert.equal(rec.data?.scanned, cases.length);
      assert.equal(rec.data?.completed, 0);
      assert.equal(rec.data?.failed, cases.length);
      assert.deepEqual(
        [...(rec.data?.failedOperationIds ?? [])].sort(),
        expectedIds,
        'every malformed ledger case must appear in failedOperationIds'
      );
      assert.deepEqual(
        [...(rec.data?.quarantinedOperationIds ?? [])].sort(),
        expectedIds,
        'every malformed ledger case must appear in quarantinedOperationIds'
      );
    }

    // Case 15: Assert ZERO target-collection and platformAuditLogs writes across ALL validation failures!
    assert.equal(
      ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.size ?? 0,
      0,
      'validation failures MUST perform zero writes to target/platformAuditLogs collections'
    );
    for (const docId of docIds) {
      const ledger = ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.get(docId);
      assert.equal(ledger?.state, 'PENDING', 'invalid ledger must never become COMPLETED');
    }
  });

  it('Alternate-Path & Live-Transaction Tests 16-21 (M-2 & M-3): Reject corrupted COMPLETED/FAILED/unknown ledgers on commitRecoverableOperation and reject invalid/oversized/unknown live states in chunk transactions', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);

    const sampleOps: FirestoreWriteOp[] = [
      {
        type: 'set',
        collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
        docId: 'alt-target-1',
        data: { id: 'alt-target-1' },
        createOnly: true,
      },
    ];

    // Case 16: Corrupted COMPLETED ledger (completedChunks: 1 < totalChunks: 2) cannot return idempotent success
    const corruptCompKey = 'idem-alt-corrupt-completed';
    const corruptCompDocId = buildRecoverableOpDocId(corruptCompKey);
    await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, corruptCompDocId, {
      operationId: 'op-alt-corrupt-completed',
      idempotencyKey: corruptCompKey,
      state: 'COMPLETED',
      totalChunks: 2,
      completedChunks: 1,
      totalOps: 2,
      chunkDocIds: [`${corruptCompDocId}_c0`, `${corruptCompDocId}_c1`],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastError: null,
    });
    const compRes = await repo.commitRecoverableOperation(sampleOps, {
      operationId: 'op-alt-corrupt-completed',
      idempotencyKey: corruptCompKey,
    });
    assert.equal(compRes.ok, false, 'corrupted COMPLETED ledger must NOT return idempotent success');
    if (!compRes.ok) {
      assert.equal(compRes.partialCommit, true);
    }

    // Case 17: Corrupted FAILED ledger (malformed completedChunks) requires recovery (partialCommit: true)
    const corruptFailKey = 'idem-alt-corrupt-failed';
    const corruptFailDocId = buildRecoverableOpDocId(corruptFailKey);
    await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, corruptFailDocId, {
      operationId: 'op-alt-corrupt-failed',
      idempotencyKey: corruptFailKey,
      state: 'FAILED',
      totalChunks: 2,
      completedChunks: 'corrupt',
      totalOps: 2,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastError: 'corrupt failure',
    });
    const failRes = await repo.commitRecoverableOperation(sampleOps, {
      operationId: 'op-alt-corrupt-failed',
      idempotencyKey: corruptFailKey,
    });
    assert.equal(failRes.ok, false);
    if (!failRes.ok) {
      assert.equal(failRes.partialCommit, true, 'corrupted FAILED ledger MUST require recovery');
    }

    // Case 18: Unknown-state ledger cannot enter execution
    const unknownKey = 'idem-alt-unknown-state';
    const unknownDocId = buildRecoverableOpDocId(unknownKey);
    await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, unknownDocId, {
      operationId: 'op-alt-unknown-state',
      idempotencyKey: unknownKey,
      state: 'BOGUS_STATE',
      totalChunks: 1,
      completedChunks: 0,
      totalOps: 1,
      chunks: [{ index: 0, ops: sampleOps }],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastError: null,
    });
    const unknownRes = await repo.commitRecoverableOperation(sampleOps, {
      operationId: 'op-alt-unknown-state',
      idempotencyKey: unknownKey,
    });
    assert.equal(unknownRes.ok, false, 'unknown-state ledger must never enter execution');
    if (!unknownRes.ok) {
      assert.equal(unknownRes.partialCommit, true);
    }
    assert.equal(
      ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.get(unknownDocId)?.state,
      'BOGUS_STATE',
      'unknown-state ledger must remain untouched'
    );
    assert.equal(ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.size ?? 0, 0);

    // Cases 19, 20, 21: Live transaction mutations between initial scan and chunk tx execution
    const runLiveMutationCase = async (
      caseId: string,
      mutateLiveBeforeTx: (live: Record<string, unknown>) => void
    ) => {
      const localCtrl = createControlledTransactionalDriver();
      const docId = buildRecoverableOpDocId(`idem-${caseId}`);
      const c0 = `${docId}_c0`;
      const c1 = `${docId}_c1`;
      await localCtrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, c0, {
        operationId: caseId,
        chunkIndex: 0,
        ops: [
          {
            type: 'set',
            collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
            docId: `${caseId}-doc-0`,
            data: { id: `${caseId}-doc-0` },
            createOnly: true,
          },
        ],
      });
      await localCtrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, c1, {
        operationId: caseId,
        chunkIndex: 1,
        ops: [
          {
            type: 'set',
            collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
            docId: `${caseId}-doc-1`,
            data: { id: `${caseId}-doc-1` },
            createOnly: true,
          },
        ],
      });
      await localCtrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, docId, {
        operationId: caseId,
        idempotencyKey: `idem-${caseId}`,
        state: 'PENDING',
        totalChunks: 2,
        completedChunks: 1, // Scanning sees valid PENDING at final chunk (index 1)
        totalOps: 2,
        chunkDocIds: [c0, c1],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastError: null,
      });

      let mutatedOnce = false;
      const baseDriver = localCtrl.driver;
      const liveMutatingDriver: FirestoreCollectionDriver = {
        ...baseDriver,
        async runTransaction<T>(fn: (tx: FirestoreTransactionContext) => Promise<T>): Promise<T> {
          if (!mutatedOnce) {
            mutatedOnce = true;
            const liveDoc = localCtrl.db
              .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
              ?.get(docId);
            if (liveDoc) mutateLiveBeforeTx(liveDoc);
          }
          return baseDriver.runTransaction!(fn);
        },
      };

      const localRepo = new GymFlowFirestoreRepository(liveMutatingDriver);
      const rec = await localRepo.reconcilePendingOperations();
      return { rec, localCtrl, docId };
    };

    // Case 19: Live PENDING ledger with oversized completedChunks (5 > 2) cannot skip & succeed
    const case19a = await runLiveMutationCase('op-live-oversized', (live) => {
      live.completedChunks = 5;
    });
    assert.equal(case19a.rec.ok, false, 'oversized live completedChunks must fail closed');
    assert.equal(
      case19a.localCtrl.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.size ?? 0,
      0
    );

    // Case 19b: Live PENDING ledger with malformed string completedChunks cannot skip & succeed
    const case19b = await runLiveMutationCase('op-live-malformed-progress', (live) => {
      live.completedChunks = 'corrupt';
    });
    assert.equal(case19b.rec.ok, false, 'malformed live completedChunks must fail closed');
    assert.equal(
      case19b.localCtrl.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.size ?? 0,
      0
    );

    // Case 20: Unknown live state cannot be written through and marked COMPLETED
    const case20 = await runLiveMutationCase('op-live-unknown-state', (live) => {
      live.state = 'CORRUPT_LIVE_STATE';
    });
    assert.equal(case20.rec.ok, false, 'unknown live state must fail closed');
    assert.equal(
      case20.localCtrl.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.size ?? 0,
      0,
      'unknown live state must perform zero target writes'
    );
    assert.equal(
      case20.localCtrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.get(case20.docId)?.state,
      'CORRUPT_LIVE_STATE',
      'unknown live state must NOT be overwritten to COMPLETED'
    );

    // Case 21: Final chunk with live state PENDING and completedChunks === totalChunks (no write, still PENDING)
    // cannot report success without persisted valid COMPLETED state!
    const case21 = await runLiveMutationCase('op-live-final-not-completed', (live) => {
      live.state = 'PENDING';
      live.completedChunks = 2; // === totalChunks while state is STILL PENDING!
    });
    assert.equal(
      case21.rec.ok,
      false,
      'final chunk cannot report success when live ledger stays PENDING without persisted COMPLETED state'
    );
    assert.equal(
      case21.localCtrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.get(case21.docId)?.state,
      'PENDING'
    );
  });

  it('Quarantine Tests 22-28 (H-1 & M-4): Quarantine malformed 0-commit FAILED, invalid-progress FAILED, corrupted COMPLETED, and unknown-state ledgers; preserve evidence across retries; block hydration & HTTP; allow valid complete 0-commit FAILED', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    // Case 23: Valid structurally complete zero-commit FAILED ledger MUST NOT block hydration
    const validZeroDocId = buildRecoverableOpDocId('idem-q-valid-zero');
    const vzC0 = `${validZeroDocId}_c0`;
    await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, vzC0, {
      operationId: 'op-q-valid-zero',
      idempotencyKey: 'idem-q-valid-zero',
      chunkIndex: 0,
      ops: [
        {
          type: 'set',
          collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
          docId: 'vz-doc-0',
          data: { id: 'vz-doc-0' },
          createOnly: true,
        },
      ],
    });
    await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, validZeroDocId, {
      operationId: 'op-q-valid-zero',
      idempotencyKey: 'idem-q-valid-zero',
      state: 'FAILED',
      totalChunks: 1,
      completedChunks: 0,
      totalOps: 1,
      chunkDocIds: [vzC0],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastError: 'Clean pre-commit conflict on chunk 0',
      zeroCommitVerified: true,
      partialWriteSuspected: false,
    });

    const cleanHydStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    const cleanHyd = await hydrateStoreFromFirestore(cleanHydStore, repo);
    assert.equal(cleanHyd.ok, true, 'valid structurally complete 0-commit FAILED ledger must not block hydration');
    assert.equal(cleanHydStore.startupHydrationState, 'HYDRATED');

    // Now plant quarantined ledgers for Cases 22, 24, 25, 26:
    const quarantinedFixtures: Array<{ docId: string; opId: string; payload: Record<string, unknown> }> = [
      // Case 22a: Malformed/truncated FAILED with completedChunks: 0 (missing chunkDocIds/chunks!)
      {
        docId: buildRecoverableOpDocId('idem-q22-no-chunks'),
        opId: 'op-q22-no-chunks',
        payload: {
          operationId: 'op-q22-no-chunks',
          idempotencyKey: 'idem-q22-no-chunks',
          state: 'FAILED',
          totalChunks: 2,
          completedChunks: 0,
          totalOps: 2,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastError: 'Missing chunk definitions',
        },
      },
      // Case 22b: FAILED with completedChunks: 0 and empty lastError
      {
        docId: buildRecoverableOpDocId('idem-q22-empty-err'),
        opId: 'op-q22-empty-err',
        payload: {
          operationId: 'op-q22-empty-err',
          idempotencyKey: 'idem-q22-empty-err',
          state: 'FAILED',
          totalChunks: 1,
          completedChunks: 0,
          totalOps: 1,
          chunks: [
            {
              index: 0,
              ops: [
                {
                  type: 'set',
                  collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
                  docId: 'q22-doc',
                  data: { id: 'q22-doc' },
                },
              ],
            },
          ],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastError: '   ',
        },
      },
      // Case 24: FAILED with null, string, NaN, negative completedChunks
      ...([
        { tag: 'null', val: null },
        { tag: 'str', val: 'bad' },
        { tag: 'nan', val: Number.NaN },
        { tag: 'neg', val: -1 },
      ] as Array<{ tag: string; val: unknown }>).map((p) => ({
        docId: buildRecoverableOpDocId(`idem-q24-${p.tag}`),
        opId: `op-q24-${p.tag}`,
        payload: {
          operationId: `op-q24-${p.tag}`,
          idempotencyKey: `idem-q24-${p.tag}`,
          state: 'FAILED',
          totalChunks: 1,
          completedChunks: p.val,
          totalOps: 1,
          chunks: [
            {
              index: 0,
              ops: [
                {
                  type: 'set',
                  collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
                  docId: `q24-${p.tag}-doc`,
                  data: { id: `q24-${p.tag}-doc` },
                },
              ],
            },
          ],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastError: 'Malformed progress failure',
        },
      })),
      // Case 25: Corrupted COMPLETED ledger (completedChunks < totalChunks)
      {
        docId: buildRecoverableOpDocId('idem-q25-corrupt-completed'),
        opId: 'op-q25-corrupt-completed',
        payload: {
          operationId: 'op-q25-corrupt-completed',
          idempotencyKey: 'idem-q25-corrupt-completed',
          state: 'COMPLETED',
          totalChunks: 3,
          completedChunks: 1,
          totalOps: 3,
          chunkDocIds: ['op_q25_c0', 'op_q25_c1', 'op_q25_c2'],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastError: null,
        },
      },
      // Case 26: Unknown-state ledger
      {
        docId: buildRecoverableOpDocId('idem-q26-unknown-state'),
        opId: 'op-q26-unknown-state',
        payload: {
          operationId: 'op-q26-unknown-state',
          idempotencyKey: 'idem-q26-unknown-state',
          state: 'UNKNOWN_MYSTERY',
          totalChunks: 1,
          completedChunks: 0,
          totalOps: 1,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastError: 'Unexpected state',
        },
      },
    ];

    const snapshotsBefore = new Map<string, Record<string, unknown>>();
    for (const f of quarantinedFixtures) {
      await ctrl.driver.setDocument(
        FIRESTORE_ROOT_COLLECTIONS.systemConfig,
        f.docId,
        f.payload,
        { merge: false }
      );
      snapshotsBefore.set(
        f.docId,
        structuredClone(ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)!.get(f.docId)!)
      );
    }

    // Run reconciliation twice (Case 27: repeated reconciliation preserves quarantined records unmodified!)
    const rec1 = await repo.reconcilePendingOperations();
    const rec2 = await repo.reconcilePendingOperations();
    for (const r of [rec1, rec2]) {
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.data?.failed, quarantinedFixtures.length);
        assert.deepEqual(
          [...(r.data?.quarantinedOperationIds ?? [])].sort(),
          quarantinedFixtures.map((f) => f.opId).sort()
        );
      }
    }

    // Verify every quarantined ledger is deeply unmodified (including validZeroDocId untouched)
    for (const f of quarantinedFixtures) {
      const afterDoc = ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.get(f.docId);
      assert.deepEqual(
        afterDoc,
        snapshotsBefore.get(f.docId),
        `quarantined ledger ${f.opId} must remain unmodified across repeated reconciliation`
      );
    }

    // Case 28: Quarantine blocks startup hydration AND HTTP reads & writes
    const blockedStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    const blockedHyd = await hydrateStoreFromFirestore(blockedStore, repo);
    assert.equal(blockedHyd.ok, false);
    assert.equal(blockedHyd.hydrated, false);
    assert.equal(blockedStore.startupHydrationState, 'FAILED');

    const hBlocked = await mountTestServer({ store: blockedStore, repo });
    try {
      const blockedGet = await hBlocked.req('/api/platform/dashboard', {
        method: 'GET',
        token: SUPER_ADMIN_TOKEN,
      });
      assert.equal(blockedGet.status, 503);

      const blockedPost = await hBlocked.req('/api/platform/gyms', {
        method: 'POST',
        token: SUPER_ADMIN_TOKEN,
        body: { name: 'Must Be Blocked By Quarantine' },
      });
      assert.equal(blockedPost.status, 503);
    } finally {
      await hBlocked.close();
    }
  });

  it('Quarantine Test 29 (H-1): Non-transactional chunk write followed by progress-update failure is NEVER classified as a clean zero-commit failure', async () => {
    const nonTx = createNonTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(nonTx.driver);

    const ops: FirestoreWriteOp[] = [1, 2, 3, 4].map((n) => ({
      type: 'set',
      collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
      docId: `nontx-doc-${n}`,
      data: { id: `nontx-doc-${n}` },
    }));

    const idemKey = 'idem-nontx-partial-progress-fail';
    const opDocId = buildRecoverableOpDocId(idemKey);

    // Allow Phase 1 registration, M-NEW-2 pre-write intent marker, and chunk 0 commitBatch
    // to succeed, then fail ONLY the chunk 0 progress update (completedChunks === 1) with
    // terminal permission-denied so the failure-ledger write runs AFTER chunk 0 already wrote!
    let progressFailInjected = false;
    nonTx.setFailPredicate(({ op, collectionPath, docId, data }) => {
      if (
        !progressFailInjected &&
        op === 'set' &&
        collectionPath === FIRESTORE_ROOT_COLLECTIONS.systemConfig &&
        docId === opDocId &&
        data?.completedChunks === 1
      ) {
        progressFailInjected = true;
        const err = new Error('Simulated permission-denied updating ledger progress after chunk 0 batch wrote') as Error & {
          code?: string;
        };
        err.code = 'permission-denied';
        return err;
      }
      return null;
    });

    const commitRes = await repo.commitRecoverableOperation(ops, {
      operationId: 'op-nontx-chunk0-progress-fail',
      idempotencyKey: idemKey,
      maxOpsPerChunk: 2,
    });
    nonTx.setFailPredicate(null);

    assert.equal(progressFailInjected, true, 'progress update fault must have been injected');
    assert.equal(commitRes.ok, false);
    if (!commitRes.ok) {
      assert.equal(
        commitRes.partialCommit,
        true,
        'non-transactional chunk 0 write + progress failure MUST report partialCommit: true'
      );
    }

    // Verify chunk 0 docs WERE written to target collection
    assert.ok(nonTx.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.has('nontx-doc-1'));
    assert.ok(nonTx.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.has('nontx-doc-2'));

    // Verify the persisted ledger recorded partialWriteSuspected: true, zeroCommitVerified: false, chunkWriteAttempted: true
    const ledgerAfter = nonTx.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.get(opDocId);
    assert.equal(ledgerAfter?.state, 'FAILED');
    assert.equal(ledgerAfter?.partialWriteSuspected, true);
    assert.equal(ledgerAfter?.zeroCommitVerified, false);
    assert.equal(ledgerAfter?.chunkWriteAttempted, true);
    assert.ok(Number(ledgerAfter?.unverifiedChunkWrites) >= 1);

    // Reconciliation MUST quarantine it and NEVER treat completedChunks: 0 as a clean zero-commit failure!
    const rec = await repo.reconcilePendingOperations();
    assert.equal(rec.ok, false, 'non-transactional suspected partial write MUST be quarantined');
    if (!rec.ok) {
      assert.deepEqual(rec.data?.quarantinedOperationIds, ['op-nontx-chunk0-progress-fail']);
      assert.deepEqual(rec.data?.failedOperationIds, ['op-nontx-chunk0-progress-fail']);
    }
  });

  it('Quarantine Test 30 (L-2): Stale failure-ledger write cannot overwrite a concurrently COMPLETED ledger or regress completedChunks', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);

    // Seed a pending 2-chunk op at completedChunks = 1
    const seeded = await seedPendingTwoChunkOp({
      ctrl,
      repo,
      operationId: 'op-l2-race',
      idempotencyKey: 'idem-l2-race',
      ops: [1, 2, 3, 4].map((n) => ({
        type: 'set',
        collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
        docId: `l2-doc-${n}`,
        data: { id: `l2-doc-${n}` },
        createOnly: true,
      })),
    });

    // Deterministic barrier: Worker A starts chunk 1 transaction, hits a terminal failure,
    // AND before Worker A executes its failure-ledger update, Worker B completes the ledger
    // to state: 'COMPLETED', completedChunks: 2!
    const workerAChunkTxFailed = createDeferred<void>();
    const allowWorkerAFailureWrite = createDeferred<void>();

    const baseDriver = ctrl.driver;
    let workerATxSeq = 0;
    const workerADriver: FirestoreCollectionDriver = {
      ...baseDriver,
      async runTransaction<T>(fn: (tx: FirestoreTransactionContext) => Promise<T>): Promise<T> {
        workerATxSeq += 1;
        if (workerATxSeq === 1) {
          // Worker A's chunk 1 execution fails terminally
          const err = new Error('Simulated Worker A terminal conflict') as Error & { code?: string };
          err.code = 'permission-denied';
          workerAChunkTxFailed.resolve();
          throw err;
        }
        // Worker A's conditional failure-ledger write waits until Worker B has completed the ledger
        await allowWorkerAFailureWrite.promise;
        return baseDriver.runTransaction!(fn);
      },
    };

    const workerARepo = new GymFlowFirestoreRepository(workerADriver);
    const workerBRepo = new GymFlowFirestoreRepository(baseDriver);

    // Launch Worker A reconciliation
    const workerAPromise = workerARepo.reconcilePendingOperations();
    await workerAChunkTxFailed.promise;

    // While Worker A is paused before writing its failure ledger, Worker B reconciles & completes the op!
    const workerBRes = await workerBRepo.reconcilePendingOperations();
    assert.equal(workerBRes.ok, true, 'Worker B must complete the pending operation cleanly');

    const ledgerAfterB = ctrl.db
      .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
      ?.get(seeded.opDocId);
    assert.equal(ledgerAfterB?.state, 'COMPLETED');
    assert.equal(ledgerAfterB?.completedChunks, 2);

    // Now unblock Worker A's conditional failure-ledger write -> MUST NOT overwrite COMPLETED or regress completedChunks!
    allowWorkerAFailureWrite.resolve();
    const workerARes = await workerAPromise;
    assert.equal(workerARes.ok, false);

    const ledgerFinal = ctrl.db
      .get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)
      ?.get(seeded.opDocId);
    assert.equal(
      ledgerFinal?.state,
      'COMPLETED',
      'stale failure-ledger write MUST NEVER overwrite a concurrently COMPLETED ledger'
    );
    assert.equal(
      ledgerFinal?.completedChunks,
      2,
      'stale failure-ledger write MUST NEVER regress completedChunks'
    );
  });
});

describe('Phase 3A Micro-Remediation — Additional Adversarial Regression Suite (M-NEW-1..3, L-NEW-1)', () => {
  it('Test A (M-NEW-1): Non-transactional transient progress failure keeps PENDING quarantined across repeated reconciliation and cold-start hydration without auto-replay or COMPLETED transition', async () => {
    const nonTx = createNonTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(nonTx.driver);
    const seedStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    seedStore.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(seedStore, repo);

    const ops: FirestoreWriteOp[] = [1, 2, 3, 4].map((n) => ({
      type: 'set',
      collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
      docId: `mnew1-doc-${n}`,
      data: { id: `mnew1-doc-${n}` },
    }));

    const idemKey = 'idem-mnew1-transient-progress';
    const opDocId = buildRecoverableOpDocId(idemKey);

    // Fail ONLY the chunk 0 progress update (completedChunks === 1) transiently ('unavailable')
    // AFTER the pre-write intent marker and chunk 0 commitBatch have succeeded.
    let progressTransientInjected = false;
    nonTx.setFailPredicate(({ op, collectionPath, docId, data }) => {
      if (
        !progressTransientInjected &&
        op === 'set' &&
        collectionPath === FIRESTORE_ROOT_COLLECTIONS.systemConfig &&
        docId === opDocId &&
        data?.completedChunks === 1
      ) {
        progressTransientInjected = true;
        const err = new Error('Simulated transient unavailable on chunk 0 progress write') as Error & {
          code?: string;
        };
        err.code = 'unavailable';
        return err;
      }
      return null;
    });

    const firstAttempt = await repo.commitRecoverableOperation(ops, {
      operationId: 'op-mnew1-transient',
      idempotencyKey: idemKey,
      maxOpsPerChunk: 2,
    });
    nonTx.setFailPredicate(null);

    assert.equal(progressTransientInjected, true);
    assert.equal(firstAttempt.ok, false);
    if (!firstAttempt.ok) {
      assert.equal(firstAttempt.partialCommit, true);
    }

    // Chunk 0 docs were written; chunk 1 docs were NOT written
    assert.equal(
      nonTx.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.has('mnew1-doc-1'),
      true
    );
    assert.equal(
      nonTx.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.has('mnew1-doc-2'),
      true
    );
    assert.equal(
      nonTx.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.has('mnew1-doc-3'),
      false
    );
    assert.equal(
      nonTx.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.has('mnew1-doc-4'),
      false
    );

    // Ledger remains PENDING with durable uncertainty evidence
    const ledgerSnapshot = structuredClone(
      nonTx.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.get(opDocId)
    );
    assert.equal(ledgerSnapshot?.state, 'PENDING');
    assert.equal(ledgerSnapshot?.completedChunks, 0);
    assert.equal(ledgerSnapshot?.partialWriteSuspected, true);
    assert.equal(ledgerSnapshot?.zeroCommitVerified, false);
    assert.equal(ledgerSnapshot?.chunkWriteAttempted, true);
    assert.ok(Number(ledgerSnapshot?.unverifiedChunkWrites) >= 1);

    // Immediate reconciliation AND subsequent reconciliation MUST both quarantine it,
    // preserve the ledger deeply unmodified, execute ZERO further chunks, and NEVER mark COMPLETED!
    const rec1 = await repo.reconcilePendingOperations();
    const rec2 = await repo.reconcilePendingOperations();
    for (const r of [rec1, rec2]) {
      assert.equal(r.ok, false, 'uncertain PENDING ledger must be quarantined');
      if (!r.ok) {
        assert.equal(r.data?.completed, 0);
        assert.equal(r.data?.failed, 1);
        assert.deepEqual(r.data?.failedOperationIds, ['op-mnew1-transient']);
        assert.deepEqual(r.data?.quarantinedOperationIds, ['op-mnew1-transient']);
      }
    }

    // Direct retry via commitRecoverableOperation -> executePendingRecoverableRecord MUST independently reject!
    const directRetry = await repo.commitRecoverableOperation(ops, {
      operationId: 'op-mnew1-transient',
      idempotencyKey: idemKey,
      maxOpsPerChunk: 2,
    });
    assert.equal(directRetry.ok, false);
    if (!directRetry.ok) {
      assert.equal(directRetry.partialCommit, true);
    }

    // Original ledger evidence preserved unmodified; chunk 1 never executed; never transitioned to COMPLETED
    assert.deepEqual(
      nonTx.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.get(opDocId),
      ledgerSnapshot,
      'quarantined PENDING ledger evidence must remain unmodified'
    );
    assert.equal(
      nonTx.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.has('mnew1-doc-3'),
      false,
      'chunk 1 must NEVER be automatically replayed for quarantined PENDING operation'
    );
    assert.equal(
      nonTx.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.has('mnew1-doc-4'),
      false
    );

    // Cold-start hydration MUST fail closed and block HTTP traffic while unresolved
    const coldStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    const coldHyd = await hydrateStoreFromFirestore(coldStore, repo);
    assert.equal(coldHyd.ok, false);
    assert.equal(coldHyd.hydrated, false);
    assert.equal(coldStore.startupHydrationState, 'FAILED');
    assert.deepEqual(coldHyd.reconciledOperations?.quarantinedOperationIds, [
      'op-mnew1-transient',
    ]);

    const hBlocked = await mountTestServer({ store: coldStore, repo });
    try {
      const getRes = await hBlocked.req('/api/platform/dashboard', {
        method: 'GET',
        token: SUPER_ADMIN_TOKEN,
      });
      assert.equal(getRes.status, 503);
    } finally {
      await hBlocked.close();
    }
  });

  it('Test B (M-NEW-2): Non-transactional pre-write intent marker makes pre-write failure safe, crash-after-marker quarantined, and crash-after-createOnly-write never misclassified as clean zero-commit', async () => {
    // Subcase B1: If persisting the pre-write intent marker fails, NO target-collection write executes
    const nonTx1 = createNonTransactionalDriver();
    const repo1 = new GymFlowFirestoreRepository(nonTx1.driver);
    const key1 = 'idem-mnew2-marker-fail';
    const docId1 = buildRecoverableOpDocId(key1);

    let markerBlocked = false;
    nonTx1.setFailPredicate(({ op, collectionPath, docId, data }) => {
      if (
        !markerBlocked &&
        op === 'set' &&
        collectionPath === FIRESTORE_ROOT_COLLECTIONS.systemConfig &&
        docId === docId1 &&
        data?.chunkWriteAttempted === true
      ) {
        markerBlocked = true;
        const err = new Error('Simulated unavailable persisting pre-write intent marker') as Error & {
          code?: string;
        };
        err.code = 'unavailable';
        return err;
      }
      return null;
    });

    const b1Res = await repo1.commitRecoverableOperation(
      [
        {
          type: 'set',
          collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
          docId: 'b1-must-not-exist',
          data: { id: 'b1-must-not-exist' },
          createOnly: true,
        },
      ],
      { operationId: 'op-mnew2-b1', idempotencyKey: key1, maxOpsPerChunk: 1 }
    );
    nonTx1.setFailPredicate(null);

    assert.equal(markerBlocked, true);
    assert.equal(b1Res.ok, false);
    assert.equal(
      nonTx1.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.size ?? 0,
      0,
      'if pre-write intent marker fails to persist, target write MUST NOT execute'
    );

    // Subcase B2: Crash right AFTER pre-write intent marker persists, BEFORE target write executes
    const nonTx2 = createNonTransactionalDriver();
    const repo2 = new GymFlowFirestoreRepository(nonTx2.driver);
    const key2 = 'idem-mnew2-crash-after-marker';
    const docId2 = buildRecoverableOpDocId(key2);

    // Simulate process crash right as commitBatch begins (and block any further writes)
    let crashedAfterMarker = false;
    nonTx2.setFailPredicate(({ op }) => {
      if (op === 'batch') {
        crashedAfterMarker = true;
        const err = new Error('Simulated abrupt crash after pre-write marker') as Error & {
          code?: string;
        };
        err.code = 'unavailable';
        return err;
      }
      if (crashedAfterMarker && op === 'set') {
        const err = new Error('Process already crashed; failure ledger cannot write') as Error & {
          code?: string;
        };
        err.code = 'unavailable';
        return err;
      }
      return null;
    });

    const b2Res = await repo2.commitRecoverableOperation(
      [
        {
          type: 'set',
          collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
          docId: 'b2-target',
          data: { id: 'b2-target' },
          createOnly: true,
        },
      ],
      { operationId: 'op-mnew2-b2', idempotencyKey: key2, maxOpsPerChunk: 1 }
    );
    nonTx2.setFailPredicate(null);

    assert.equal(crashedAfterMarker, true);
    assert.equal(b2Res.ok, false);
    if (!b2Res.ok) {
      assert.equal(b2Res.partialCommit, true);
    }

    const b2Ledger = nonTx2.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.get(docId2);
    assert.equal(b2Ledger?.state, 'PENDING');
    assert.equal(b2Ledger?.partialWriteSuspected, true);
    assert.equal(b2Ledger?.zeroCommitVerified, false);
    assert.equal(b2Ledger?.chunkWriteAttempted, true);
    assert.equal(b2Ledger?.unverifiedChunkWrites, 1);

    // On restart, reconciliation MUST quarantine rather than assume zero writes occurred
    const b2Rec = await repo2.reconcilePendingOperations();
    assert.equal(b2Rec.ok, false);
    if (!b2Rec.ok) {
      assert.deepEqual(b2Rec.data?.quarantinedOperationIds, ['op-mnew2-b2']);
      assert.deepEqual(b2Rec.data?.failedOperationIds, ['op-mnew2-b2']);
    }

    // Subcase B3: Target write succeeds (createOnly: true), then HARD PROCESS CRASH interrupts
    // BEFORE both progress update AND failure-ledger write! On restart, retry MUST quarantine
    // and NEVER misclassify an already-exists failure as a clean zero-commit FAILED ledger.
    const nonTx3 = createNonTransactionalDriver();
    const repo3 = new GymFlowFirestoreRepository(nonTx3.driver);
    const key3 = 'idem-mnew2-crash-after-createonly';
    const docId3 = buildRecoverableOpDocId(key3);

    const createOnlyOps: FirestoreWriteOp[] = [
      {
        type: 'set',
        collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
        docId: 'b3-createonly-0',
        data: { id: 'b3-createonly-0' },
        createOnly: true,
      },
      {
        type: 'set',
        collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
        docId: 'b3-createonly-1',
        data: { id: 'b3-createonly-1' },
        createOnly: true,
      },
    ];

    let crashAfterTargetWrite = false;
    nonTx3.setFailPredicate(({ op, collectionPath, docId, data }) => {
      if (
        op === 'set' &&
        collectionPath === FIRESTORE_ROOT_COLLECTIONS.systemConfig &&
        docId === docId3 &&
        (data?.completedChunks === 1 || crashAfterTargetWrite)
      ) {
        crashAfterTargetWrite = true;
        const err = new Error('Simulated hard process interruption before progress & failure write') as Error & {
          code?: string;
        };
        err.code = 'unavailable';
        return err;
      }
      return null;
    });

    const b3Commit = await repo3.commitRecoverableOperation(createOnlyOps, {
      operationId: 'op-mnew2-b3',
      idempotencyKey: key3,
      maxOpsPerChunk: 1,
    });
    nonTx3.setFailPredicate(null);

    assert.equal(crashAfterTargetWrite, true);
    assert.equal(b3Commit.ok, false);
    // Chunk 0 createOnly doc IS durably in Firestore, while chunk 1 is NOT
    assert.equal(
      nonTx3.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.has('b3-createonly-0'),
      true
    );
    assert.equal(
      nonTx3.db.get(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs)?.has('b3-createonly-1'),
      false
    );

    // Cold-start reconciliation MUST quarantine immediately (never re-running createOnly into clean FAILED!)
    const b3Rec = await repo3.reconcilePendingOperations();
    assert.equal(b3Rec.ok, false);
    if (!b3Rec.ok) {
      assert.deepEqual(b3Rec.data?.quarantinedOperationIds, ['op-mnew2-b3']);
      assert.deepEqual(b3Rec.data?.failedOperationIds, ['op-mnew2-b3']);
    }

    // Retry with same idempotency key MUST also fail closed with partialCommit: true
    const b3Retry = await repo3.commitRecoverableOperation(createOnlyOps, {
      operationId: 'op-mnew2-b3',
      idempotencyKey: key3,
      maxOpsPerChunk: 1,
    });
    assert.equal(b3Retry.ok, false);
    if (!b3Retry.ok) {
      assert.equal(b3Retry.partialCommit, true);
    }

    // Also verify zeroCommitVerified === undefined on a FAILED ledger is NEVER accepted as clean zero-commit
    const undefKey = 'idem-mnew2-undef-zero';
    const undefDocId = buildRecoverableOpDocId(undefKey);
    const undefC0 = `${undefDocId}_c0`;
    await nonTx3.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, undefC0, {
      operationId: 'op-mnew2-undef-zero',
      idempotencyKey: undefKey,
      chunkIndex: 0,
      ops: [createOnlyOps[0]],
    });
    await nonTx3.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, undefDocId, {
      operationId: 'op-mnew2-undef-zero',
      idempotencyKey: undefKey,
      state: 'FAILED',
      totalChunks: 1,
      completedChunks: 0,
      totalOps: 1,
      chunkDocIds: [undefC0],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastError: 'Non-transactional failure lacking zeroCommitVerified proof',
      // zeroCommitVerified intentionally omitted (undefined)
    });
    const undefReplay = await repo3.commitRecoverableOperation([createOnlyOps[0]], {
      operationId: 'op-mnew2-undef-zero',
      idempotencyKey: undefKey,
    });
    assert.equal(undefReplay.ok, false);
    if (!undefReplay.ok) {
      assert.equal(
        undefReplay.partialCommit,
        true,
        'zeroCommitVerified === undefined MUST NOT be accepted as clean zero-commit'
      );
    }
  });

  it('Test C (M-NEW-2): Uncertain FAILED zero-progress ledgers (missing zeroCommitVerified, zeroCommitVerified:false, malformed uncertainty metadata) are quarantined and block hydration while explicitly verified zeroCommitVerified:true remains non-blocking', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const seedStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    seedStore.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(seedStore, repo);

    const makeValidChunk = async (docId: string, opId: string, idemKey: string) => {
      const c0 = `${docId}_c0`;
      await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, c0, {
        operationId: opId,
        idempotencyKey: idemKey,
        chunkIndex: 0,
        ops: [
          {
            type: 'set',
            collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
            docId: `${opId}-doc`,
            data: { id: `${opId}-doc` },
            createOnly: true,
          },
        ],
      });
      return c0;
    };

    // 1. Structurally valid, EXPLICITLY verified zero-commit FAILED fixture -> MUST NOT block hydration
    const validKey = 'idem-testc-valid-verified';
    const validDocId = buildRecoverableOpDocId(validKey);
    const validC0 = await makeValidChunk(validDocId, 'op-testc-valid-verified', validKey);
    await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, validDocId, {
      operationId: 'op-testc-valid-verified',
      idempotencyKey: validKey,
      state: 'FAILED',
      totalChunks: 1,
      completedChunks: 0,
      totalOps: 1,
      chunkDocIds: [validC0],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastError: 'Clean transactional chunk-0 conflict',
      zeroCommitVerified: true,
      partialWriteSuspected: false,
    });

    const cleanStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    const cleanHyd = await hydrateStoreFromFirestore(cleanStore, repo);
    assert.equal(cleanHyd.ok, true, 'explicitly verified zeroCommitVerified:true FAILED ledger must not block hydration');
    assert.equal(cleanStore.startupHydrationState, 'HYDRATED');

    // 2. Uncertain / malformed FAILED zero-progress records -> ALL MUST be quarantined and block hydration
    const uncertainCases: Array<{
      opId: string;
      idemKey: string;
      extra: Record<string, unknown>;
    }> = [
      {
        opId: 'op-testc-missing-zero-verified',
        idemKey: 'idem-testc-missing-zero-verified',
        extra: {
          // zeroCommitVerified intentionally omitted
          partialWriteSuspected: false,
        },
      },
      {
        opId: 'op-testc-zero-false-partial-false',
        idemKey: 'idem-testc-zero-false-partial-false',
        extra: {
          zeroCommitVerified: false,
          partialWriteSuspected: false,
        },
      },
      {
        opId: 'op-testc-malformed-zero-str',
        idemKey: 'idem-testc-malformed-zero-str',
        extra: {
          zeroCommitVerified: 'true',
          partialWriteSuspected: false,
        },
      },
      {
        opId: 'op-testc-malformed-unverified-neg',
        idemKey: 'idem-testc-malformed-unverified-neg',
        extra: {
          zeroCommitVerified: true,
          partialWriteSuspected: false,
          unverifiedChunkWrites: -1,
        },
      },
      {
        opId: 'op-testc-malformed-attempted-num',
        idemKey: 'idem-testc-malformed-attempted-num',
        extra: {
          zeroCommitVerified: true,
          partialWriteSuspected: false,
          chunkWriteAttempted: 1,
        },
      },
    ];

    const snapshotsBefore = new Map<string, Record<string, unknown>>();
    for (const c of uncertainCases) {
      const docId = buildRecoverableOpDocId(c.idemKey);
      const c0 = await makeValidChunk(docId, c.opId, c.idemKey);
      await ctrl.driver.setDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, docId, {
        operationId: c.opId,
        idempotencyKey: c.idemKey,
        state: 'FAILED',
        totalChunks: 1,
        completedChunks: 0,
        totalOps: 1,
        chunkDocIds: [c0],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastError: 'Uncertain or malformed zero-commit record',
        ...c.extra,
      });
      snapshotsBefore.set(
        docId,
        structuredClone(ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)!.get(docId)!)
      );
    }

    const rec = await repo.reconcilePendingOperations();
    assert.equal(rec.ok, false);
    if (!rec.ok) {
      const expected = uncertainCases.map((c) => c.opId).sort();
      assert.equal(rec.data?.failed, uncertainCases.length);
      assert.deepEqual([...(rec.data?.failedOperationIds ?? [])].sort(), expected);
      assert.deepEqual([...(rec.data?.quarantinedOperationIds ?? [])].sort(), expected);
    }

    // Verify all quarantined ledgers remained untouched
    for (const [docId, before] of snapshotsBefore.entries()) {
      assert.deepEqual(
        ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.get(docId),
        before
      );
    }

    // Startup hydration MUST fail closed
    const blockedStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    const blockedHyd = await hydrateStoreFromFirestore(blockedStore, repo);
    assert.equal(blockedHyd.ok, false);
    assert.equal(blockedHyd.hydrated, false);
    assert.equal(blockedStore.startupHydrationState, 'FAILED');
  });

  it('Test D (M-NEW-1 & M-4): Corrupted COMPLETED ledgers with uncertainty flags, malformed uncertainty metadata, or duplicate chunkDocIds are rejected by BOTH reconcilePendingOperations and commitRecoverableOperation', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);

    const sampleOps: FirestoreWriteOp[] = [
      {
        type: 'set',
        collectionPath: FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs,
        docId: 'testd-target-1',
        data: { id: 'testd-target-1' },
        createOnly: true,
      },
    ];

    const corruptCompletedCases: Array<{
      opId: string;
      idemKey: string;
      payload: (docId: string) => Record<string, unknown>;
    }> = [
      {
        opId: 'op-testd-comp-suspected',
        idemKey: 'idem-testd-comp-suspected',
        payload: (docId) => ({
          operationId: 'op-testd-comp-suspected',
          idempotencyKey: 'idem-testd-comp-suspected',
          state: 'COMPLETED',
          totalChunks: 2,
          completedChunks: 2,
          totalOps: 2,
          chunkDocIds: [`${docId}_c0`, `${docId}_c1`],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastError: null,
          partialWriteSuspected: true,
        }),
      },
      {
        opId: 'op-testd-comp-zero-false',
        idemKey: 'idem-testd-comp-zero-false',
        payload: (docId) => ({
          operationId: 'op-testd-comp-zero-false',
          idempotencyKey: 'idem-testd-comp-zero-false',
          state: 'COMPLETED',
          totalChunks: 1,
          completedChunks: 1,
          totalOps: 1,
          chunkDocIds: [`${docId}_c0`],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastError: null,
          zeroCommitVerified: false,
          unverifiedChunkWrites: 1,
        }),
      },
      {
        opId: 'op-testd-comp-malformed-uncertainty',
        idemKey: 'idem-testd-comp-malformed-uncertainty',
        payload: (docId) => ({
          operationId: 'op-testd-comp-malformed-uncertainty',
          idempotencyKey: 'idem-testd-comp-malformed-uncertainty',
          state: 'COMPLETED',
          totalChunks: 1,
          completedChunks: 1,
          totalOps: 1,
          chunkDocIds: [`${docId}_c0`],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastError: null,
          partialWriteSuspected: 'invalid-string',
        }),
      },
      {
        opId: 'op-testd-comp-dup-chunks',
        idemKey: 'idem-testd-comp-dup-chunks',
        payload: (docId) => ({
          operationId: 'op-testd-comp-dup-chunks',
          idempotencyKey: 'idem-testd-comp-dup-chunks',
          state: 'COMPLETED',
          totalChunks: 2,
          completedChunks: 2,
          totalOps: 2,
          chunkDocIds: [`${docId}_c0`, `${docId}_c0`],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastError: null,
        }),
      },
    ];

    const snapshotsBefore = new Map<string, Record<string, unknown>>();
    for (const c of corruptCompletedCases) {
      const docId = buildRecoverableOpDocId(c.idemKey);
      await ctrl.driver.setDocument(
        FIRESTORE_ROOT_COLLECTIONS.systemConfig,
        docId,
        c.payload(docId),
        { merge: false }
      );
      snapshotsBefore.set(
        docId,
        structuredClone(ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)!.get(docId)!)
      );
    }

    // 1. reconcilePendingOperations() MUST quarantine EVERY corrupted COMPLETED ledger
    const rec = await repo.reconcilePendingOperations();
    assert.equal(rec.ok, false);
    if (!rec.ok) {
      const expected = corruptCompletedCases.map((c) => c.opId).sort();
      assert.equal(rec.data?.completed, 0);
      assert.equal(rec.data?.failed, corruptCompletedCases.length);
      assert.deepEqual([...(rec.data?.failedOperationIds ?? [])].sort(), expected);
      assert.deepEqual([...(rec.data?.quarantinedOperationIds ?? [])].sort(), expected);
    }

    // 2. commitRecoverableOperation() MUST reject idempotent replay for EVERY corrupted COMPLETED ledger
    for (const c of corruptCompletedCases) {
      const replayRes = await repo.commitRecoverableOperation(sampleOps, {
        operationId: c.opId,
        idempotencyKey: c.idemKey,
      });
      assert.equal(
        replayRes.ok,
        false,
        `corrupted COMPLETED ledger ${c.opId} must NOT return idempotent success`
      );
      if (!replayRes.ok) {
        assert.equal(replayRes.partialCommit, true);
      }
      const docId = buildRecoverableOpDocId(c.idemKey);
      assert.deepEqual(
        ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig)?.get(docId),
        snapshotsBefore.get(docId),
        `corrupted COMPLETED ledger ${c.opId} must remain unmodified`
      );
    }
  });

  it('Test E (L-NEW-1 & M-NEW-3): Synchronous route throw after res.json() preserves persistence ownership without premature unlock, rollback, or duplicate commit; wrapAsyncMutationHandler releases safely after settlement', async () => {
    const ctrl = createControlledTransactionalDriver();
    const txEntered = createDeferred<void>();
    const allowTxFinish = createDeferred<void>();
    const req2ReachedMiddleware = createDeferred<void>();

    const events: string[] = [];
    let interceptNextTx = false;
    const baseDriver = ctrl.driver;
    const gatedDriver: FirestoreCollectionDriver = {
      ...baseDriver,
      async runTransaction<T>(fn: (tx: FirestoreTransactionContext) => Promise<T>): Promise<T> {
        if (interceptNextTx) {
          interceptNextTx = false;
          events.push('req1:tx-enter');
          txEntered.resolve();
          await allowTxFinish.promise;
          const res = await baseDriver.runTransaction!(fn);
          events.push('req1:tx-exit');
          return res;
        }
        return baseDriver.runTransaction!(fn);
      },
    };

    const repo = new GymFlowFirestoreRepository(gatedDriver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    let commitCallsForReq1 = 0;
    const origCommit = repo.commitAtomicOperations.bind(repo);
    repo.commitAtomicOperations = async (ops, opts) => {
      if (ops.some((o) => o.type === 'set' && JSON.stringify(o.data).includes('req1-post-json-throw'))) {
        commitCallsForReq1 += 1;
      }
      return origCommit(ops, opts);
    };

    let rollbackCount = 0;
    const origRestore = store.restoreRollbackSnapshot.bind(store);
    store.restoreRollbackSnapshot = (snap) => {
      rollbackCount += 1;
      return origRestore(snap);
    };

    const coordinator = new FirestorePersistenceCoordinator(store, repo, {
      requireFirestorePersistence: true,
      requireStartupHydration: true,
    });

    const app = express();
    app.use(express.json());
    app.use('/api', (req, _res, next) => {
      if (req.path === '/second-after-throw') {
        req2ReachedMiddleware.resolve();
      }
      next();
    });
    app.use('/api', coordinator.middleware());

    app.post('/api/json-then-throw', (_req, res) => {
      events.push('req1:route-enter');
      store.addNotification({
        dedupeKey: 'req1-post-json-throw',
        gymId: 'platform',
        recipientRole: 'OWNER',
        recipientUserId: null,
        memberId: null,
        category: 'SYSTEM',
        title: 'Committed Before Throw',
        message: 'Must commit without premature unlock or rollback',
      });
      res.status(201).json({ ok: true, from: 'req1' });
      events.push('req1:throwing-after-json');
      throw new Error('Simulated synchronous throw AFTER res.json()');
    });

    app.post('/api/second-after-throw', (_req, res) => {
      events.push('req2:route-enter');
      const req1StillPresent = store.notifications.some(
        (n) => n.dedupeKey === 'req1-post-json-throw'
      );
      store.addNotification({
        dedupeKey: 'req2-serialized-ok',
        gymId: 'platform',
        recipientRole: 'OWNER',
        recipientUserId: null,
        memberId: null,
        category: 'SYSTEM',
        title: 'Second Request',
        message: 'Serialized after req1 commit',
      });
      res.status(201).json({ ok: true, req1StillPresent });
    });

    // Also test wrapAsyncMutationHandler (M-NEW-3): async rejection + silent early return
    app.post(
      '/api/wrapped-async-reject',
      wrapAsyncMutationHandler(async (_req, _res) => {
        store.addNotification({
          dedupeKey: 'wrapped-reject-must-rollback',
          gymId: 'platform',
          recipientRole: 'OWNER',
          recipientUserId: null,
          memberId: null,
          category: 'SYSTEM',
          title: 'Must Roll Back',
          message: 'Async rejection',
        });
        await Promise.resolve();
        throw new Error('Simulated async handler rejection');
      })
    );

    app.use(
      (
        err: unknown,
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction
      ) => {
        const rb = res.locals.__gymflowRollbackAndRelease as (() => void) | undefined;
        rb?.();
        if (!res.writableEnded) {
          res.status(500).json({
            error: err instanceof Error ? err.message : 'Server error',
          });
        }
      }
    );

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Arm barrier ONLY for Request 1's Firestore commit transaction
      interceptNextTx = true;
      const p1 = fetch(`${baseUrl}/api/json-then-throw`, { method: 'POST' });

      // Wait deterministically until Request 1's Firestore commit transaction is in flight
      await txEntered.promise;

      // Verify synchronous throw after res.json() did NOT trigger premature rollback!
      assert.equal(rollbackCount, 0, 'synchronous throw after res.json() must NOT roll back in-flight commit');
      assert.equal(
        store.notifications.some((n) => n.dedupeKey === 'req1-post-json-throw'),
        true,
        'store mutation must remain intact while commit is in flight'
      );

      // Fire Request 2 while Request 1's commit is STILL held at barrier
      const p2 = fetch(`${baseUrl}/api/second-after-throw`, { method: 'POST' });
      await req2ReachedMiddleware.promise;
      await new Promise<void>((r) => setImmediate(r));
      await new Promise<void>((r) => setImmediate(r));

      assert.equal(
        events.includes('req2:route-enter'),
        false,
        `Request 2 MUST remain blocked until Request 1 commit finishes; events=${events.join(', ')}`
      );

      // Unblock Request 1's commit -> Request 1 finishes cleanly with 201, then Request 2 enters & commits
      allowTxFinish.resolve();
      const [r1, r2] = await Promise.all([p1, p2]);
      const r1Body = (await r1.json()) as Record<string, unknown>;
      const r2Body = (await r2.json()) as Record<string, unknown>;

      assert.equal(r1.status, 201);
      assert.equal(r1Body.from, 'req1');
      assert.equal(r2.status, 201);
      assert.equal(r2Body.req1StillPresent, true);
      assert.equal(commitCallsForReq1, 1, 'persistence must be invoked exactly once for req1');
      assert.equal(rollbackCount, 0, 'no premature rollback must occur on successful commit');

      const idxTxExit = events.indexOf('req1:tx-exit');
      const idxReq2Enter = events.indexOf('req2:route-enter');
      assert.ok(idxTxExit >= 0 && idxReq2Enter > idxTxExit);

      // Verify both notifications durably persisted in Firestore
      const persistedNotifs = Array.from(
        ctrl.db.get(getGymSubcollectionPath('platform', 'notifications'))?.values() ?? []
      ) as Array<{ dedupeKey?: string }>;
      const keys = persistedNotifs.map((n) => n.dedupeKey);
      assert.ok(keys.includes('req1-post-json-throw'));
      assert.ok(keys.includes('req2-serialized-ok'));

      // Direct middleware unit verification of L-NEW-1 `catch (err) { if (handledCommit) return; }`:
      // When next() itself throws synchronously AFTER invoking res.json(), persistence retains mutex ownership!
      const directTxEntered = createDeferred<void>();
      const allowDirectTxFinish = createDeferred<void>();
      const directNextReturned = createDeferred<void>();
      const origTx = gatedDriver.runTransaction!;
      let interceptDirect = true;
      gatedDriver.runTransaction = async <T,>(
        fn: (tx: FirestoreTransactionContext) => Promise<T>
      ): Promise<T> => {
        if (interceptDirect) {
          interceptDirect = false;
          directTxEntered.resolve();
          await allowDirectTxFinish.promise;
        }
        return origTx(fn);
      };

      const mw = coordinator.middleware();
      const directResponses: Array<{ status: number; body: unknown }> = [];
      let directStatus = 200;
      const directReq = {
        method: 'POST',
        path: '/direct-throw-after-json',
        body: {},
        header: () => undefined,
      } as unknown as express.Request;
      const directResObj = {
        statusCode: 200,
        writableEnded: false,
        destroyed: false,
        locals: {} as Record<string, unknown>,
        status(code: number) {
          directStatus = code;
          directResObj.statusCode = code;
          return directResObj;
        },
        json(body: unknown) {
          directResponses.push({ status: directStatus, body });
          directResObj.writableEnded = true;
          return directResObj;
        },
        end() {
          directResObj.writableEnded = true;
          return directResObj;
        },
        on() {
          return directResObj;
        },
        off() {
          return directResObj;
        },
      };
      const directRes = directResObj as unknown as express.Response;
      const rollbackBeforeDirect = rollbackCount;

      mw(directReq, directRes, (() => {
        store.addNotification({
          dedupeKey: 'direct-next-throw-after-json',
          gymId: 'platform',
          recipientRole: 'OWNER',
          recipientUserId: null,
          memberId: null,
          category: 'SYSTEM',
          title: 'Direct Throw',
          message: 'Must commit without premature release',
        });
        directRes.status(201).json({ ok: true, direct: true });
        directNextReturned.resolve();
        throw new Error('Direct synchronous next() throw after res.json()');
      }) as express.NextFunction);

      await directNextReturned.promise;
      await directTxEntered.promise;
      assert.equal(rollbackCount, rollbackBeforeDirect, 'direct catch(err) must NOT roll back when handledCommit is true');

      // Verify mutex is STILL held while direct commit is in flight
      let concurrentEntered = false;
      const serializedPromise = coordinator.runSerializedMutation('blocked-during-direct', () => {
        concurrentEntered = true;
        return 'after-direct';
      });
      await new Promise<void>((r) => setImmediate(r));
      await new Promise<void>((r) => setImmediate(r));
      assert.equal(concurrentEntered, false, 'mutex MUST remain held while direct commit is in flight');

      allowDirectTxFinish.resolve();
      const afterDirect = await serializedPromise;
      assert.equal(afterDirect.ok, true);
      assert.equal(afterDirect.value, 'after-direct');
      assert.equal(directResponses.length, 1);
      assert.equal(directResponses[0].status, 201);
      assert.equal(rollbackCount, rollbackBeforeDirect);

      // Verify wrapAsyncMutationHandler rolls back & unlocks on async rejection
      const rejRes = await fetch(`${baseUrl}/api/wrapped-async-reject`, { method: 'POST' });
      assert.equal(rejRes.status, 500);
      assert.equal(
        store.notifications.some((n) => n.dedupeKey === 'wrapped-reject-must-rollback'),
        false,
        'wrapped async rejection must roll back mutation'
      );
      const afterReject = await coordinator.runSerializedMutation('after-wrapped-reject', () => 'unlocked');
      assert.equal(afterReject.ok, true);
      assert.equal(afterReject.value, 'unlocked');
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('Test F (Stale-Write 409 + Failed Rehydration): runSerializedMutation rolls back, preserves needsRehydrationFromFirestore and FAILED state, releases mutex safely, blocks fail-closed until Firestore recovers, and then recovers cleanly', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);
    assert.equal(store.startupHydrationState, 'HYDRATED');
    assert.ok(store.saasPlans.length > 0, 'store must have seeded SaaS plans');

    const targetPlanId = store.saasPlans[0].id;
    const originalPlanName = store.saasPlans[0].name;

    const coordinator = new FirestorePersistenceCoordinator(store, repo, {
      requireFirestorePersistence: true,
      requireStartupHydration: true,
    });

    // Externally bump `_persistVersion` on the root saasPlans doc in Firestore to force a 409 stale write
    const saasPlansCol = ctrl.db.get(FIRESTORE_ROOT_COLLECTIONS.saasPlans)!;
    const planDoc = saasPlansCol.get(targetPlanId);
    assert.ok(planDoc, 'seeded SaaS plan doc must exist in Firestore');
    planDoc[PERSIST_VERSION_FIELD] = Number(planDoc[PERSIST_VERSION_FIELD] ?? 0) + 5;
    planDoc.name = 'Authoritative External Plan Name';

    // While Firestore transactions still detect the 409 stale write, make authoritative `list` reads
    // fail during post-conflict rehydration!
    ctrl.setFailPredicate(({ op }) =>
      op === 'list' ? ctrl.makeUnavailable('Outage during post-409 rehydration') : null
    );

    const conflictRes = await coordinator.runSerializedMutation('testf-stale-update', () => {
      const p = store.saasPlans.find((item) => item.id === targetPlanId)!;
      p.name = 'Stale Local Plan Name';
      return 'mutated';
    });

    assert.equal(conflictRes.ok, false);
    assert.equal(conflictRes.statusCode, 409);
    assert.equal(conflictRes.code, 'FIRESTORE_CONFLICT_STALE_WRITE');
    assert.equal(conflictRes.partialCommit, false);

    // 1. In-memory rollback occurred
    assert.equal(
      store.saasPlans.find((item) => item.id === targetPlanId)?.name,
      originalPlanName,
      'stale local mutation must be rolled back in memory'
    );

    // 2. Recovery flags MUST remain armed and hydration state MUST be FAILED
    assert.equal(coordinator.isNeedsRehydration(), true);
    assert.equal(coordinator.isRecoveryRequired(), true);
    assert.equal(store.startupHydrationState, 'FAILED');

    // 3. Mutex MUST be released safely: subsequent operation does NOT deadlock, fails closed with 503
    const blockedNext = await coordinator.runSerializedMutation('testf-blocked-while-failed', () => {
      throw new Error('Callback MUST NOT execute while recovery is still failing');
    });
    assert.equal(blockedNext.ok, false);
    assert.equal(blockedNext.statusCode, 503);
    assert.equal(blockedNext.code, 'FIRESTORE_RECOVERY_REQUIRED');
    assert.equal(coordinator.isNeedsRehydration(), true);
    assert.equal(store.startupHydrationState, 'FAILED');

    // 4. Restore Firestore reads -> next operation reconciles, hydrates authoritative state, clears flags, and commits cleanly
    ctrl.setFailPredicate(null);
    const recoveredRes = await coordinator.runSerializedMutation('testf-post-recovery', () => {
      const authoritativeName = store.saasPlans.find((item) => item.id === targetPlanId)?.name;
      store.addNotification({
        dedupeKey: 'testf-post-recovery-notif',
        gymId: 'platform',
        recipientRole: 'OWNER',
        recipientUserId: null,
        memberId: null,
        category: 'SYSTEM',
        title: 'Recovered Commit',
        message: 'Committed after authoritative rehydration',
      });
      return authoritativeName;
    });

    assert.equal(recoveredRes.ok, true, JSON.stringify(recoveredRes));
    assert.equal(
      recoveredRes.value,
      'Authoritative External Plan Name',
      'recovery must hydrate authoritative Firestore state before executing next mutation'
    );
    assert.equal(coordinator.isNeedsRehydration(), false);
    assert.equal(coordinator.isRecoveryRequired(), false);
    assert.equal(store.startupHydrationState, 'HYDRATED');
  });
});

describe('Phase 3A.1 — Async Route Safety, Non-Transactional Completion & L-AUDIT-1 Regression Suite', () => {
  it('Test A (Healthy Two-Chunk Non-Transactional Completion): completes cleanly with COMPLETED ledger, zero uncertainty flags, idempotent reconciliation, and zero duplicate writes', async () => {
    const ntCtrl = createNonTransactionalDriver();
    const targetColPath = getGymSubcollectionPath('gym-p3a1-healthy', 'notifications');
    let targetDocWriteCount = 0;

    const countingDriver: FirestoreCollectionDriver = {
      listDocuments: (colPath) => ntCtrl.driver.listDocuments(colPath),
      getDocument: (colPath, docId) => ntCtrl.driver.getDocument(colPath, docId),
      setDocument: async (colPath, docId, data, options) => {
        if (colPath === targetColPath) targetDocWriteCount += 1;
        return ntCtrl.driver.setDocument(colPath, docId, data, options);
      },
      deleteDocument: (colPath, docId) => ntCtrl.driver.deleteDocument(colPath, docId),
      commitBatch: async (ops) => {
        for (const op of ops) {
          if (op.collectionPath === targetColPath) targetDocWriteCount += 1;
        }
        return ntCtrl.driver.commitBatch!(ops);
      },
    };

    const repo = new GymFlowFirestoreRepository(countingDriver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);
    assert.equal(store.startupHydrationState, 'HYDRATED');

    const idempotencyKey = 'phase3a1-healthy-nontx-two-chunk';
    const opId = buildRecoverableOpDocId(idempotencyKey);
    const ops: FirestoreWriteOp[] = [1, 2, 3, 4].map((idx) => ({
      type: 'set',
      collectionPath: targetColPath,
      docId: `notif-p3a1-${idx}`,
      data: {
        id: `notif-p3a1-${idx}`,
        gymId: 'gym-p3a1-healthy',
        title: `Healthy Chunk Doc ${idx}`,
        message: `Payload ${idx}`,
        [PERSIST_VERSION_FIELD]: 1,
      },
    }));

    const commitRes = await repo.commitAtomicOperations(ops, {
      idempotencyKey,
      singleTxMaxOps: 1,
      maxOpsPerChunk: 2,
    });

    assert.equal(commitRes.ok, true, JSON.stringify(commitRes));
    assert.equal(commitRes.data.mode, 'RECOVERABLE_MULTI_BATCH');
    assert.ok(commitRes.data.operationId, 'operationId must be populated');
    assert.equal(commitRes.data.committedCount, 4);
    assert.equal(targetDocWriteCount, 4, 'each of the 4 target docs must be written exactly once');

    // Inspect persisted recoverable ledger directly
    const opsCol = ntCtrl.db.get(FIRESTORE_ROOT_COLLECTIONS.systemConfig);
    assert.ok(opsCol, 'systemConfig collection must exist');
    const rawLedger = opsCol.get(opId) as Record<string, unknown> | undefined;
    assert.ok(rawLedger, 'completed ledger must exist');
    assert.equal(rawLedger.operationId, commitRes.data.operationId);
    assert.equal(rawLedger.state, 'COMPLETED');
    assert.equal(rawLedger.completedChunks, 2);
    assert.equal(rawLedger.totalChunks, 2);
    assert.equal(rawLedger.totalOps, 4);
    assert.equal(rawLedger.lastError, null);
    assert.equal(rawLedger.partialWriteSuspected, undefined);
    assert.equal(rawLedger.zeroCommitVerified, undefined);
    assert.equal(rawLedger.chunkWriteAttempted, undefined);
    assert.equal(rawLedger.unverifiedChunkWrites, undefined);

    // Verify all 4 target docs exist with committed _persistVersion === 1
    const targetCol = ntCtrl.db.get(targetColPath);
    assert.ok(targetCol, 'target notifications subcollection must exist');
    for (const idx of [1, 2, 3, 4]) {
      const persistedDoc = targetCol.get(`notif-p3a1-${idx}`) as
        | Record<string, unknown>
        | undefined;
      assert.ok(persistedDoc, `target doc notif-p3a1-${idx} must exist`);
      assert.equal(persistedDoc.title, `Healthy Chunk Doc ${idx}`);
      assert.equal(persistedDoc[PERSIST_VERSION_FIELD], 1);
    }

    // Subsequent reconciliation must be completely clean with zero duplicate writes
    const recon = await repo.reconcilePendingOperations();
    assert.equal(recon.ok, true, JSON.stringify(recon));
    assert.equal(recon.data.failed, 0);
    assert.equal(recon.data.scanned, 0);
    assert.equal(recon.data.completed, 0);
    assert.deepEqual(recon.data.failedOperationIds, []);
    assert.deepEqual(recon.data.quarantinedOperationIds, []);
    assert.equal(
      targetDocWriteCount,
      4,
      'reconciliation after healthy non-transactional completion must not rewrite target docs'
    );

    // Fresh startup hydration must reach HYDRATED cleanly
    const freshStore = new GymFlowStore(new Date(), { seedDemoTenants: false });
    const hydrate = await hydrateStoreFromFirestore(freshStore, repo);
    assert.equal(hydrate.ok, true, JSON.stringify(hydrate));
    assert.equal(freshStore.startupHydrationState, 'HYDRATED');
  });

  it('Test B (Wrapped Async Silent Return After Client Disconnect): keeps mutex locked while suspended, rolls back and unlocks deterministically once on silent return, and lets next request proceed cleanly', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    const coordinator = new FirestorePersistenceCoordinator(store, repo, {
      requireFirestorePersistence: true,
      requireStartupHydration: true,
    });

    let rollbackCount = 0;
    const origRestore = store.restoreRollbackSnapshot.bind(store);
    store.restoreRollbackSnapshot = ((snap) => {
      rollbackCount += 1;
      return origRestore(snap);
    }) as typeof store.restoreRollbackSnapshot;

    const handlerEntered = createDeferred<void>();
    const disconnectObserved = createDeferred<void>();
    const allowSilentReturn = createDeferred<void>();
    const req2ArrivedAtMiddleware = createDeferred<void>();

    let secondHandlerEntered = false;
    let secondSawStaleMutation = false;
    let errorMiddlewareCalled = 0;

    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      if (req.path === '/api/wrapped-silent-disconnect') {
        res.on('close', () => {
          if (!res.writableEnded) {
            disconnectObserved.resolve();
          }
        });
      }
      if (req.path === '/api/after-silent-disconnect') {
        req2ArrivedAtMiddleware.resolve();
      }
      next();
    });
    app.use('/api', coordinator.middleware());

    app.post(
      '/api/wrapped-silent-disconnect',
      wrapAsyncMutationHandler(async (_req, _res) => {
        store.addNotification({
          dedupeKey: 'phase3a1-silent-disconnect-must-rollback',
          gymId: 'platform',
          recipientRole: 'OWNER',
          recipientUserId: null,
          memberId: null,
          category: 'SYSTEM',
          title: 'Aborted Silent Mutation',
          message: 'Must be rolled back once wrapped async handler settles',
        });
        handlerEntered.resolve();
        await allowSilentReturn.promise;
        // Intentionally return silently without calling res.json / res.end / next
      })
    );

    app.post('/api/after-silent-disconnect', (_req, res) => {
      secondHandlerEntered = true;
      secondSawStaleMutation = store.notifications.some(
        (n) => n.dedupeKey === 'phase3a1-silent-disconnect-must-rollback'
      );
      store.addNotification({
        dedupeKey: 'phase3a1-after-silent-disconnect-committed',
        gymId: 'platform',
        recipientRole: 'OWNER',
        recipientUserId: null,
        memberId: null,
        category: 'SYSTEM',
        title: 'Clean Post-Disconnect Commit',
        message: 'Committed after deterministic silent-return unlock',
      });
      res.status(201).json({ ok: true });
    });

    app.use(
      (
        err: unknown,
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction
      ) => {
        errorMiddlewareCalled += 1;
        res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
      }
    );

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const abortController = new AbortController();
      const req1Promise = fetch(`${baseUrl}/api/wrapped-silent-disconnect`, {
        method: 'POST',
        signal: abortController.signal,
      }).catch(() => null);

      await handlerEntered.promise;
      abortController.abort();
      await Promise.all([disconnectObserved.promise, req1Promise]);

      // Start Request 2 while Request 1's wrapped async handler is still suspended
      const req2Promise = fetch(`${baseUrl}/api/after-silent-disconnect`, { method: 'POST' });
      await req2ArrivedAtMiddleware.promise;
      await new Promise<void>((resolve) => setImmediate(resolve));

      assert.equal(
        secondHandlerEntered,
        false,
        'Request 2 MUST remain blocked until Request 1 wrapped async Promise settles'
      );
      assert.equal(
        rollbackCount,
        0,
        'rollback MUST NOT run prematurely before Request 1 async handler finishes'
      );

      // Allow Request 1 to resolve silently -> wrapper must roll back & unlock deterministically
      allowSilentReturn.resolve();

      const req2Res = await req2Promise;
      assert.equal(req2Res.status, 201);
      assert.deepEqual(await req2Res.json(), { ok: true });
      assert.equal(secondHandlerEntered, true);
      assert.equal(
        secondSawStaleMutation,
        false,
        'Request 2 must observe rolled-back store with zero stale mutation from aborted Request 1'
      );
      assert.equal(rollbackCount, 1, 'silent return must roll back exactly once');
      assert.equal(errorMiddlewareCalled, 0, 'silent return must not invoke Express error middleware');
      assert.equal(
        store.notifications.some(
          (n) => n.dedupeKey === 'phase3a1-silent-disconnect-must-rollback'
        ),
        false
      );
      assert.equal(
        store.notifications.some(
          (n) => n.dedupeKey === 'phase3a1-after-silent-disconnect-committed'
        ),
        true
      );
      assert.equal(coordinator.isRecoveryRequired(), false);
      assert.equal(coordinator.isNeedsRehydration(), false);
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('Test C (Synchronous Throw After res.end() + L-AUDIT-1 External res.end() Guard): blocks external error handler res.end() during commitInFlight, prevents premature rollback/unlock or double commit, and preserves original 201 response', async () => {
    const ctrl = createControlledTransactionalDriver();
    const commitStarted = createDeferred<void>();
    const allowCommitFinish = createDeferred<void>();
    let interceptNextTx = false;

    const gatedDriver: FirestoreCollectionDriver = {
      listDocuments: (c) => ctrl.driver.listDocuments(c),
      getDocument: (c, id) => ctrl.driver.getDocument(c, id),
      setDocument: (c, id, d, o) => ctrl.driver.setDocument(c, id, d, o),
      deleteDocument: (c, id) => ctrl.driver.deleteDocument(c, id),
      runTransaction: async (fn) => {
        if (interceptNextTx) {
          interceptNextTx = false;
          commitStarted.resolve();
          await allowCommitFinish.promise;
        }
        return ctrl.driver.runTransaction!(fn);
      },
    };

    const repo = new GymFlowFirestoreRepository(gatedDriver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword('P3Test#2026!');
    await syncFullStoreToFirestore(store, repo);

    const coordinator = new FirestorePersistenceCoordinator(store, repo, {
      requireFirestorePersistence: true,
      requireStartupHydration: true,
    });

    let commitCalls = 0;
    const origCommit = repo.commitAtomicOperations.bind(repo);
    repo.commitAtomicOperations = (async (...args) => {
      commitCalls += 1;
      return origCommit(...args);
    }) as typeof repo.commitAtomicOperations;

    let rollbackCalls = 0;
    const origRestore = store.restoreRollbackSnapshot.bind(store);
    store.restoreRollbackSnapshot = ((snap) => {
      rollbackCalls += 1;
      return origRestore(snap);
    }) as typeof store.restoreRollbackSnapshot;

    const errorMiddlewareDone = createDeferred<void>();
    const req2Arrived = createDeferred<void>();
    let errorMiddlewareRan = false;
    let req2Entered = false;

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      if (req.path === '/api/after-end-throw') {
        req2Arrived.resolve();
      }
      next();
    });
    app.use('/api', coordinator.middleware());

    app.post('/api/sync-throw-after-end', (_req, res) => {
      store.addNotification({
        dedupeKey: 'phase3a1-sync-throw-after-end',
        gymId: 'platform',
        recipientRole: 'OWNER',
        recipientUserId: null,
        memberId: null,
        category: 'SYSTEM',
        title: 'Committed Via res.end',
        message: 'Must commit cleanly despite post-end throw',
      });
      res.status(201).end('created-via-end');
      throw new Error('synchronous route throw after res.end()');
    });

    app.post('/api/after-end-throw', (_req, res) => {
      req2Entered = true;
      store.addNotification({
        dedupeKey: 'phase3a1-after-end-throw-req2',
        gymId: 'platform',
        recipientRole: 'OWNER',
        recipientUserId: null,
        memberId: null,
        category: 'SYSTEM',
        title: 'Second Request After Commit',
        message: 'Entered only after first commit released mutex',
      });
      res.status(201).json({ ok: true });
    });

    // External Express 4 error middleware calling BOTH __gymflowRollbackAndRelease()
    // and res.status(500).end(...) directly (reproducing L-AUDIT-1 / finalhandler behavior)
    app.use(
      (
        _err: unknown,
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction
      ) => {
        errorMiddlewareRan = true;
        const cleanup = res.locals.__gymflowRollbackAndRelease as (() => void) | undefined;
        cleanup?.();
        res.status(500).end('premature-error-handler-end');
        errorMiddlewareDone.resolve();
      }
    );

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Arm transaction barrier AFTER setup hydration
      interceptNextTx = true;
      const req1Promise = fetch(`${baseUrl}/api/sync-throw-after-end`, { method: 'POST' });

      await Promise.all([commitStarted.promise, errorMiddlewareDone.promise]);

      // Fire Request 2 while Request 1's Firestore commit is still in flight
      const req2Promise = fetch(`${baseUrl}/api/after-end-throw`, { method: 'POST' });
      await req2Arrived.promise;
      await new Promise<void>((resolve) => setImmediate(resolve));

      assert.equal(errorMiddlewareRan, true);
      assert.equal(
        req2Entered,
        false,
        'mutex MUST remain locked while Request 1 Firestore commit is still in flight'
      );
      assert.equal(rollbackCalls, 0, 'in-flight commit MUST NOT be rolled back by post-end throw');
      assert.equal(commitCalls, 1, 'persistence MUST NOT be triggered twice');

      // Release Request 1's Firestore commit
      allowCommitFinish.resolve();

      const [req1Res, req2Res] = await Promise.all([req1Promise, req2Promise]);
      assert.equal(
        req1Res.status,
        201,
        'L-AUDIT-1: original 201 status must survive external error handler res.status(500).end()'
      );
      assert.equal(
        await req1Res.text(),
        'created-via-end',
        'L-AUDIT-1: original res.end payload must be delivered instead of error handler body'
      );
      assert.equal(req2Res.status, 201);
      assert.deepEqual(await req2Res.json(), { ok: true });
      assert.equal(commitCalls, 2);
      assert.equal(rollbackCalls, 0);
      assert.equal(
        store.notifications.some((n) => n.dedupeKey === 'phase3a1-sync-throw-after-end'),
        true
      );
      assert.equal(
        store.notifications.some((n) => n.dedupeKey === 'phase3a1-after-end-throw-req2'),
        true
      );

      // Direct middleware next() synchronous-throw-after-res.end() path check
      const directEndDone = createDeferred<{ status: number; body: string }>();
      const directCommitStarted = createDeferred<void>();
      const directAllowFinish = createDeferred<void>();

      // Intercept next commit via a one-shot hook on repo.commitAtomicOperations
      let gateDirectCommit = true;
      const prevCommit = repo.commitAtomicOperations.bind(repo);
      repo.commitAtomicOperations = (async (...args) => {
        if (gateDirectCommit) {
          gateDirectCommit = false;
          directCommitStarted.resolve();
          await directAllowFinish.promise;
        }
        return prevCommit(...args);
      }) as typeof repo.commitAtomicOperations;

      const fakeRes = Object.assign(new (await import('node:events')).EventEmitter(), {
        statusCode: 200,
        writableEnded: false,
        destroyed: false,
        locals: {} as Record<string, unknown>,
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json(payload: unknown) {
          this.writableEnded = true;
          directEndDone.resolve({ status: this.statusCode, body: JSON.stringify(payload) });
          return this;
        },
        end(chunk?: unknown) {
          this.writableEnded = true;
          directEndDone.resolve({ status: this.statusCode, body: String(chunk ?? '') });
          return this;
        },
      }) as unknown as express.Response;

      const fakeReq = {
        method: 'POST',
        path: '/direct-next-throw-after-end',
        headers: {},
        body: {},
        header: () => undefined,
      } as unknown as express.Request;

      const mw = coordinator.middleware();
      mw(fakeReq, fakeRes, () => {
        store.addNotification({
          dedupeKey: 'phase3a1-direct-next-throw-after-end',
          gymId: 'platform',
          recipientRole: 'OWNER',
          recipientUserId: null,
          memberId: null,
          category: 'SYSTEM',
          title: 'Direct Next Throw After End',
          message: 'Preserves persistence ownership in middleware catch block',
        });
        fakeRes.status(201).end('direct-end-ok');
        throw new Error('direct synchronous next() throw after res.end()');
      });

      await directCommitStarted.promise;
      // Attempt external res.end() while direct commit is still in flight (L-AUDIT-1)
      fakeRes.status(500).end('external-blocked-end');
      assert.equal(fakeRes.writableEnded, false, 'external res.end() must be blocked during commitInFlight');

      directAllowFinish.resolve();
      const directResult = await directEndDone.promise;
      assert.equal(directResult.status, 201);
      assert.equal(directResult.body, 'direct-end-ok');
      assert.equal(rollbackCalls, 0);

      const postDirect = await coordinator.runSerializedMutation('after-direct-end', () => 'ok');
      assert.equal(postDirect.ok, true);
      assert.equal(postDirect.value, 'ok');
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('Test D (Wrapped Real API Route Rejection): wrapped POST /auth/logout rolls back domain store snapshot, forwards error to Express error middleware, and unlocks coordinator mutex without deadlock', async () => {
    const ctrl = createControlledTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(ctrl.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    await syncFullStoreToFirestore(store, repo);

    const coordinator = new FirestorePersistenceCoordinator(store, repo, {
      requireFirestorePersistence: true,
      requireStartupHydration: true,
    });

    let rollbackCalls = 0;
    const origRestore = store.restoreRollbackSnapshot.bind(store);
    store.restoreRollbackSnapshot = ((snap) => {
      rollbackCalls += 1;
      return origRestore(snap);
    }) as typeof store.restoreRollbackSnapshot;

    let failRevoke = false;
    let expressErrorObserved = false;

    const app = express();
    app.use(express.json());
    app.use(
      '/api',
      createApiRouter(store, {
        verifyFirebaseIdToken: mockVerifier,
        firestoreRepo: repo,
        persistenceCoordinator: coordinator,
        revokeFirebaseTokens: async () => {
          if (failRevoke) {
            throw new Error('Simulated Firebase Admin revocation outage');
          }
        },
      })
    );
    app.use(
      (
        err: unknown,
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction
      ) => {
        expressErrorObserved = true;
        res.status(500).json({
          error: err instanceof Error ? err.message : String(err),
        });
      }
    );

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Authenticate via wrapped POST /api/auth/admin/firebase-session (Phone OTP + first-time UID link)
      const loginRes = await fetch(`${baseUrl}/api/auth/admin/firebase-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: SUPER_ADMIN_TOKEN }),
      });
      assert.equal(loginRes.status, 200);
      const loginData = (await loginRes.json()) as { token: string; user: { id: string } };
      assert.ok(loginData.token);

      // 2. Trigger async rejection inside wrapped POST /api/auth/logout
      failRevoke = true;
      const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${loginData.token}`,
          'Content-Type': 'application/json',
        },
      });
      assert.equal(logoutRes.status, 500);
      assert.equal(expressErrorObserved, true);
      assert.equal(
        rollbackCalls,
        1,
        'wrapped /auth/logout rejection must roll back store snapshot exactly once'
      );

      // 3. Coordinator mutex MUST be unlocked: subsequent mutation succeeds cleanly
      const nextMut = await coordinator.runSerializedMutation('post-logout-rejection', () => 'unlocked');
      assert.equal(nextMut.ok, true);
      assert.equal(nextMut.value, 'unlocked');
      assert.equal(coordinator.isRecoveryRequired(), false);
      assert.equal(coordinator.isNeedsRehydration(), false);
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});



