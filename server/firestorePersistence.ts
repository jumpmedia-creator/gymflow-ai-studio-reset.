import type { NextFunction, Request, Response } from 'express';
import {
  FIRESTORE_ROOT_COLLECTIONS,
  GYM_RUNTIME_META_DOC_PREFIX,
  PERSIST_VERSION_FIELD,
  PLATFORM_NOTIFICATIONS_DOC_ID,
  RUNTIME_META_CONFIG_DOC_ID,
  getGymSubcollectionPath,
  sanitizeFirestorePayload,
  type FirestoreWriteOp,
  type GymFlowFirestoreRepository,
  type PendingOperationsReconciliationSummary,
} from './firestoreRepository.ts';
import { AUTHORIZED_SUPER_ADMIN_USER_ID } from './demoAdminAuth.ts';
import { MAX_RUNTIME_META_LIST_ITEMS, type GymFlowStore } from './store.ts';

/**
 * Atomic, Fail-Closed Cloud Firestore Persistence Coordinator for GymFlow.
 *
 * Guarantees:
 * - Persists ALL 15 business domains (gyms, users, staff, members, memberships, plans,
 *   attendance, payments, invoices, notifications, subscriptions, WhatsApp config/wallet/logs,
 *   audit logs, support tickets, backups) + kiosks & partitioned per-gym runtime metadata using
 *   the exact existing Firestore root and gym subcollection hierarchy.
 * - Serializes ALL concurrent mutations (both HTTP routes and background scheduler jobs) via
 *   ONE shared async mutex and monotonic `mutationEpoch`.
 * - Enforces fail-closed startup hydration so an empty/unhydrated store can NEVER overwrite
 *   existing production metadata after a startup hydration failure.
 * - Uses Firestore transactions with `createOnly: true` for new records AND optimistic
 *   concurrency (`_persistVersion` / `expectedVersion`) for updates and deletes so stale
 *   snapshots fail cleanly with HTTP 409 (`FIRESTORE_CONFLICT_STALE_WRITE`) instead of silently
 *   overwriting newer Firestore data.
 * - Never releases the mutex prematurely on client disconnect during async auth or in-flight
 *   commits, and cleanly rolls back via error-handler & `res.end` backstops.
 */

export interface PersistedDocEntry {
  collectionPath: string;
  docId: string;
  data: Record<string, unknown>;
  serialized: string;
  /** Singleton config/meta documents that may legitimately be upserted without createOnly conflict */
  allowUpsert?: boolean;
}

export type PersistedDocMap = Map<string, PersistedDocEntry>;

const SAFE_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return String(value);
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  }
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`)
    .join(',')}}`;
}

function addEntry(
  map: PersistedDocMap,
  collectionPath: string,
  docId: string,
  rawData: unknown,
  allowUpsert = false
): void {
  const safeId = typeof docId === 'string' ? docId.trim() : '';
  if (!safeId || !SAFE_DOC_ID_RE.test(safeId)) return;
  const clean = sanitizeFirestorePayload(
    structuredClone(rawData) as Record<string, unknown>
  );
  const key = `${collectionPath}/${safeId}`;
  map.set(key, {
    collectionPath,
    docId: safeId,
    data: clean,
    serialized: stableStringify(clean),
    allowUpsert,
  });
}

/**
 * Projects the complete durable state of `GymFlowStore` onto the exact existing
 * Cloud Firestore collection & gym-subcollection hierarchy.
 */
export function captureStorePersistenceSnapshot(store: GymFlowStore): PersistedDocMap {
  const map: PersistedDocMap = new Map();

  // 1. Gym tenants -> gyms/{gymId}
  for (const gym of store.gyms) {
    addEntry(map, FIRESTORE_ROOT_COLLECTIONS.gyms, gym.id, gym);
  }

  // 2. Users and roles -> users/{userId}
  // Never persist Super Admin password hashes in Firestore (managed via Secret Manager).
  for (const user of store.users) {
    if (user.role === 'SUPER_ADMIN' || user.id === AUTHORIZED_SUPER_ADMIN_USER_ID) {
      const { passwordHash: _omittedPasswordHash, ...safeAdminUser } = user;
      addEntry(map, FIRESTORE_ROOT_COLLECTIONS.users, user.id, safeAdminUser);
    } else {
      addEntry(map, FIRESTORE_ROOT_COLLECTIONS.users, user.id, user);
    }
  }

  // 3. Platform SaaS Plans -> saasPlans/{planId}
  for (const plan of store.saasPlans) {
    addEntry(map, FIRESTORE_ROOT_COLLECTIONS.saasPlans, plan.id, plan);
  }

  // 4. SaaS Subscriptions -> saasSubscriptions/{subId}
  for (const sub of store.saasSubscriptions) {
    addEntry(map, FIRESTORE_ROOT_COLLECTIONS.saasSubscriptions, sub.id, sub);
  }

  // 5. SaaS Invoices -> saasInvoices/{invoiceId}
  for (const inv of store.saasInvoices) {
    addEntry(map, FIRESTORE_ROOT_COLLECTIONS.saasInvoices, inv.id, inv);
  }

  // 6. SaaS Payments -> saasPayments/{paymentId}
  for (const pay of store.saasPayments) {
    addEntry(map, FIRESTORE_ROOT_COLLECTIONS.saasPayments, pay.id, pay);
  }

  // 7. Support Tickets -> supportTickets/{ticketId}
  for (const ticket of store.supportTickets) {
    addEntry(map, FIRESTORE_ROOT_COLLECTIONS.supportTickets, ticket.id, ticket);
  }

  // 8. Gym Staff -> gyms/{gymId}/staff/{staffId}
  for (const st of store.staff) {
    if (!SAFE_DOC_ID_RE.test(st.gymId)) continue;
    addEntry(map, getGymSubcollectionPath(st.gymId, 'staff'), st.id, st);
  }

  // 9. Gym Members -> gyms/{gymId}/members/{memberId}
  for (const member of store.members) {
    if (!SAFE_DOC_ID_RE.test(member.gymId)) continue;
    addEntry(map, getGymSubcollectionPath(member.gymId, 'members'), member.id, member);
  }

  // 10. Gym Memberships -> gyms/{gymId}/memberships/{membershipId}
  for (const ms of store.memberships) {
    if (!SAFE_DOC_ID_RE.test(ms.gymId)) continue;
    addEntry(map, getGymSubcollectionPath(ms.gymId, 'memberships'), ms.id, ms);
  }

  // 11. Gym Plans -> gyms/{gymId}/plans/{planId}
  for (const plan of store.plans) {
    if (!SAFE_DOC_ID_RE.test(plan.gymId)) continue;
    addEntry(map, getGymSubcollectionPath(plan.gymId, 'plans'), plan.id, plan);
  }

  // 12. Gym Attendance -> gyms/{gymId}/attendance/{attendanceId}
  for (const att of store.attendance) {
    if (!SAFE_DOC_ID_RE.test(att.gymId)) continue;
    addEntry(map, getGymSubcollectionPath(att.gymId, 'attendance'), att.id, att);
  }

  // 13. Gym Payments -> gyms/{gymId}/payments/{paymentId}
  for (const pay of store.payments) {
    if (!SAFE_DOC_ID_RE.test(pay.gymId)) continue;
    addEntry(map, getGymSubcollectionPath(pay.gymId, 'payments'), pay.id, pay);
  }

  // 14. Gym Invoices -> gyms/{gymId}/invoices/{invoiceId}
  for (const inv of store.invoices) {
    if (!SAFE_DOC_ID_RE.test(inv.gymId)) continue;
    addEntry(map, getGymSubcollectionPath(inv.gymId, 'invoices'), inv.id, inv);
  }

  // 15. WhatsApp Config -> gyms/{gymId}/whatsappConfig/default
  for (const cfg of store.whatsappConfigs) {
    if (!SAFE_DOC_ID_RE.test(cfg.gymId)) continue;
    addEntry(
      map,
      getGymSubcollectionPath(cfg.gymId, 'whatsappConfig'),
      'default',
      cfg,
      true
    );
  }

  // 16. WhatsApp Wallet, Credit Purchases & Transactions -> gyms/{gymId}/whatsappWallet/*
  for (const wallet of store.whatsappWallets) {
    if (!SAFE_DOC_ID_RE.test(wallet.gymId)) continue;
    addEntry(
      map,
      getGymSubcollectionPath(wallet.gymId, 'whatsappWallet'),
      'wallet',
      { ...wallet, recordType: 'WALLET' },
      true
    );
  }
  for (const purchase of store.whatsappCreditPurchases) {
    if (!SAFE_DOC_ID_RE.test(purchase.gymId)) continue;
    addEntry(
      map,
      getGymSubcollectionPath(purchase.gymId, 'whatsappWallet'),
      `purchase_${purchase.id}`,
      { ...purchase, recordType: 'CREDIT_PURCHASE' }
    );
  }
  for (const tx of store.whatsappTransactions) {
    if (!SAFE_DOC_ID_RE.test(tx.gymId)) continue;
    addEntry(
      map,
      getGymSubcollectionPath(tx.gymId, 'whatsappWallet'),
      `tx_${tx.id}`,
      { ...tx, recordType: 'CREDIT_TRANSACTION' }
    );
  }

  // 17. WhatsApp Message Logs -> gyms/{gymId}/whatsappLogs/{logId}
  for (const log of store.whatsappMessageLogs) {
    if (!SAFE_DOC_ID_RE.test(log.gymId)) continue;
    addEntry(map, getGymSubcollectionPath(log.gymId, 'whatsappLogs'), log.id, log);
  }

  // 18. Backups & Backup Policies -> gyms/{gymId}/backups/*
  for (const policy of store.backupPolicies) {
    if (!SAFE_DOC_ID_RE.test(policy.gymId)) continue;
    addEntry(
      map,
      getGymSubcollectionPath(policy.gymId, 'backups'),
      'policy',
      { ...policy, recordType: 'BACKUP_POLICY' },
      true
    );
  }
  for (const rec of store.backupRecords) {
    if (!SAFE_DOC_ID_RE.test(rec.gymId)) continue;
    addEntry(
      map,
      getGymSubcollectionPath(rec.gymId, 'backups'),
      rec.id,
      { ...rec, recordType: 'BACKUP_RECORD' }
    );
  }

  // 19. Audit Logs -> platformAuditLogs/{logId} OR gyms/{gymId}/auditLogs/{logId}
  for (const log of store.auditLogs) {
    if (log.scope === 'GYM' && log.gymId && SAFE_DOC_ID_RE.test(log.gymId)) {
      addEntry(map, getGymSubcollectionPath(log.gymId, 'auditLogs'), log.id, log);
    } else {
      addEntry(map, FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs, log.id, log);
    }
  }

  // 19b. Notifications -> gyms/{gymId}/notifications/{notifId} (F8)
  const platformNotifs: unknown[] = [];
  for (const notif of store.notifications) {
    if (notif.gymId && SAFE_DOC_ID_RE.test(notif.gymId)) {
      addEntry(
        map,
        getGymSubcollectionPath(notif.gymId, 'notifications'),
        notif.id,
        notif
      );
    } else {
      platformNotifs.push(notif);
    }
  }
  if (platformNotifs.length > 0) {
    addEntry(
      map,
      FIRESTORE_ROOT_COLLECTIONS.systemConfig,
      PLATFORM_NOTIFICATIONS_DOC_ID,
      { items: platformNotifs.slice(0, MAX_RUNTIME_META_LIST_ITEMS) },
      true
    );
  }

  // 20. Per-gym kiosks -> systemConfig/gymKiosks_{gymId}
  const kiosksByGym = new Map<string, unknown[]>();
  for (const kiosk of store.kiosks) {
    if (!SAFE_DOC_ID_RE.test(kiosk.gymId)) continue;
    const list = kiosksByGym.get(kiosk.gymId) ?? [];
    list.push(kiosk);
    kiosksByGym.set(kiosk.gymId, list);
  }
  for (const [gymId, list] of kiosksByGym.entries()) {
    addEntry(
      map,
      FIRESTORE_ROOT_COLLECTIONS.systemConfig,
      `gymKiosks_${gymId}`,
      { gymId, kiosks: list },
      true
    );
  }

  // 20b. Partitioned per-gym runtime metadata -> systemConfig/gymRuntimeMeta_{gymId} (F4)
  const perGymMeta = store.exportAllGymRuntimeMeta();
  for (const [gymId, meta] of Object.entries(perGymMeta)) {
    if (!SAFE_DOC_ID_RE.test(gymId)) continue;
    addEntry(
      map,
      FIRESTORE_ROOT_COLLECTIONS.systemConfig,
      `${GYM_RUNTIME_META_DOC_PREFIX}${gymId}`,
      meta,
      true
    );
  }

  // 21. Platform runtime sequences & metadata -> systemConfig/runtimeMeta (bounded, password-free)
  addEntry(
    map,
    FIRESTORE_ROOT_COLLECTIONS.systemConfig,
    RUNTIME_META_CONFIG_DOC_ID,
    store.exportRuntimeMeta(),
    true
  );

  return map;
}

/**
 * Computes the minimal set of atomic Firestore write operations between two store snapshots.
 * - Newly created domain records are marked `createOnly: true` to prevent silent overwrites.
 * - When `docVersions` is provided, every created/updated/deleted record stamps and verifies
 *   `_persistVersion` (`expectedVersion`) so stale snapshots fail closed with HTTP 409 (F7).
 */
export function computeStorePersistenceDiff(
  before: PersistedDocMap,
  after: PersistedDocMap,
  docVersions?: Map<string, number>
): FirestoreWriteOp[] {
  const ops: FirestoreWriteOp[] = [];

  for (const [key, entry] of after.entries()) {
    const prev = before.get(key);
    if (!prev) {
      if (docVersions) {
        if (!entry.allowUpsert) {
          ops.push({
            type: 'set',
            collectionPath: entry.collectionPath,
            docId: entry.docId,
            data: { ...entry.data, [PERSIST_VERSION_FIELD]: 1 },
            merge: false,
            createOnly: true,
          });
        } else {
          const expected = docVersions.get(key) ?? 0;
          ops.push({
            type: 'set',
            collectionPath: entry.collectionPath,
            docId: entry.docId,
            data: { ...entry.data, [PERSIST_VERSION_FIELD]: expected + 1 },
            merge: false,
            createOnly: false,
            expectedVersion: expected,
          });
        }
      } else {
        ops.push({
          type: 'set',
          collectionPath: entry.collectionPath,
          docId: entry.docId,
          data: entry.data,
          merge: false,
          createOnly: !entry.allowUpsert,
        });
      }
    } else if (prev.serialized !== entry.serialized) {
      if (docVersions) {
        const expected = docVersions.get(key) ?? 0;
        ops.push({
          type: 'set',
          collectionPath: entry.collectionPath,
          docId: entry.docId,
          data: { ...entry.data, [PERSIST_VERSION_FIELD]: expected + 1 },
          merge: false,
          createOnly: false,
          expectedVersion: expected,
        });
      } else {
        ops.push({
          type: 'set',
          collectionPath: entry.collectionPath,
          docId: entry.docId,
          data: entry.data,
          merge: false,
          createOnly: false,
        });
      }
    }
  }

  for (const [key, prev] of before.entries()) {
    if (!after.has(key)) {
      if (docVersions) {
        const expected = docVersions.get(key) ?? 0;
        ops.push({
          type: 'delete',
          collectionPath: prev.collectionPath,
          docId: prev.docId,
          expectedVersion: expected,
        });
      } else {
        ops.push({
          type: 'delete',
          collectionPath: prev.collectionPath,
          docId: prev.docId,
        });
      }
    }
  }

  return ops;
}

export function applyCommittedDocVersions(
  store: GymFlowStore,
  ops: FirestoreWriteOp[]
): void {
  for (const op of ops) {
    const key = `${op.collectionPath}/${op.docId}`;
    if (op.type === 'delete') {
      store.docVersions.delete(key);
    } else {
      const nextVer = op.data[PERSIST_VERSION_FIELD];
      if (typeof nextVer === 'number' && Number.isFinite(nextVer)) {
        store.docVersions.set(key, nextVer);
      }
    }
  }
}

/**
 * Writes the full current state of a store to Firestore (used by migration/test bootstrap
 * helpers — NEVER called automatically with demo data in production).
 */
export async function syncFullStoreToFirestore(
  store: GymFlowStore,
  repo: GymFlowFirestoreRepository
) {
  const snapshot = captureStorePersistenceSnapshot(store);
  const ops: FirestoreWriteOp[] = Array.from(snapshot.entries()).map(([key, entry]) => {
    const nextVersion = (store.docVersions.get(key) ?? 0) + 1;
    return {
      type: 'set',
      collectionPath: entry.collectionPath,
      docId: entry.docId,
      data: { ...entry.data, [PERSIST_VERSION_FIELD]: nextVersion },
      merge: false,
      createOnly: false,
    };
  });
  const res = await repo.commitAtomicOperations(ops);
  if (res.ok) {
    applyCommittedDocVersions(store, ops);
    store.startupHydrationState = 'HYDRATED';
    store.startupHydrationError = null;
  }
  return res;
}

/**
 * Hydrates `GymFlowStore` from Firestore (all 15 domains + Super Admin rotated credential +
 * kiosks + partitioned sequences + optimistic concurrency versions).
 * Automatically reconciles any `PENDING` multi-chunk recoverable operations left behind by a
 * prior crash BEFORE reading the authoritative snapshot.
 * Marks `store.startupHydrationState = 'FAILED'` on any error so callers fail closed (F6).
 */
export async function hydrateStoreFromFirestore(
  store: GymFlowStore,
  repo: GymFlowFirestoreRepository
): Promise<{
  ok: boolean;
  hydrated: boolean;
  counts: Record<string, number>;
  reconciledOperations?: PendingOperationsReconciliationSummary;
  error?: string;
  code?: string;
}> {
  const reconcileResult = await repo.reconcilePendingOperations();
  const reconcileSummary = reconcileResult.data;
  const failedReconciliations = reconcileSummary?.failed ?? 0;
  const quarantinedCount = reconcileSummary?.quarantinedOperationIds?.length ?? 0;

  if (!reconcileResult.ok || failedReconciliations > 0 || quarantinedCount > 0) {
    const errorMessage = !reconcileResult.ok
      ? reconcileResult.error
      : `Failed to reconcile ${Math.max(failedReconciliations, quarantinedCount)} Firestore operation(s).`;
    const errorCode = !reconcileResult.ok
      ? reconcileResult.code
      : 'FIRESTORE_UNAVAILABLE';
    store.startupHydrationState = 'FAILED';
    store.startupHydrationError = errorMessage;
    return {
      ok: false,
      hydrated: false,
      counts: {},
      ...(reconcileSummary ? { reconciledOperations: reconcileSummary } : {}),
      error: errorMessage,
      code: errorCode,
    };
  }

  const [snapshotResult, adminCredResult] = await Promise.all([
    repo.loadExistingSnapshot(),
    repo.loadSuperAdminCredential(),
  ]);

  if (!snapshotResult.ok) {
    store.startupHydrationState = 'FAILED';
    store.startupHydrationError = snapshotResult.error;
    return {
      ok: false,
      hydrated: false,
      counts: {},
      reconciledOperations: reconcileResult.data,
      error: snapshotResult.error,
      code: snapshotResult.code,
    };
  }

  const hydrated = store.hydrateFromFirestoreSnapshot(snapshotResult.data);

  if (adminCredResult.ok && adminCredResult.data) {
    if (
      adminCredResult.data.setupCompleted === true &&
      adminCredResult.data.passwordHash &&
      !process.env.SUPER_ADMIN_PASSWORD_HASH?.trim() &&
      !process.env.SUPER_ADMIN_PASSWORD?.trim()
    ) {
      store.superAdminClaimedPasswordHash = adminCredResult.data.passwordHash;
    }
    if (adminCredResult.data.passwordUpdatedAt) {
      store.superAdminPasswordUpdatedAt = adminCredResult.data.passwordUpdatedAt;
    }
    if (
      typeof adminCredResult.data.sessionsRevokedAfterSec === 'number' &&
      adminCredResult.data.sessionsRevokedAfterSec > 0
    ) {
      store.revokeUserSessions(AUTHORIZED_SUPER_ADMIN_USER_ID, {
        nowMs: adminCredResult.data.sessionsRevokedAfterSec * 1000,
      });
    }
  }

  return {
    ok: true,
    hydrated: hydrated.hydrated,
    counts: hydrated.counts,
    reconciledOperations: reconcileResult.data,
  };
}

class AsyncMutex {
  private queue: Promise<void> = Promise.resolve();

  async acquire(): Promise<() => void> {
    let releaseFn: () => void = () => {};
    const next = new Promise<void>((resolve) => {
      releaseFn = resolve;
    });
    const prev = this.queue;
    this.queue = this.queue.then(() => next);
    await prev;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        releaseFn();
      }
    };
  }
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const READ_HEALTH_BYPASS_PATHS = new Set([
  '/auth/admin/config',
  '/platform/firebase-status',
  '/health',
]);
const PERMANENTLY_DISABLED_POST_PATHS = new Set([
  '/auth/register',
]);
const PROD_DISABLED_POST_PATHS = new Set([
  '/auth/demo-session',
  '/auth/login',
]);

export interface PersistenceMiddlewareOptions {
  /**
   * When true, all domain mutations MUST durably commit to Firestore or fail closed (HTTP 503)
   * with full in-memory rollback. Defaults to `process.env.NODE_ENV === 'production'`.
   */
  requireFirestorePersistence?: boolean;
  /**
   * When true (default when persistence is required/active), fails closed if startup hydration
   * failed or has not yet verified Firestore state, preventing empty-store overwrites (F6).
   */
  requireStartupHydration?: boolean;
  /** Optional test override for single-transaction op limit to exercise recoverable multi-chunk protocol */
  singleTxMaxOps?: number;
  /** Optional test override for recoverable chunk size */
  maxOpsPerChunk?: number;
}

function extractRequestIdempotencyKey(req: Request): string | undefined {
  const headerVal = req.header('idempotency-key') || req.header('x-idempotency-key');
  if (typeof headerVal === 'string' && headerVal.trim()) {
    return `${req.method.toUpperCase()}:${req.path}:${headerVal.trim()}`;
  }
  const body = req.body as Record<string, unknown> | undefined;
  if (body && typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()) {
    return `${req.method.toUpperCase()}:${req.path}:${body.idempotencyKey.trim()}`;
  }
  return undefined;
}

export interface SerializedMutationResult<T> {
  ok: boolean;
  value?: T;
  committedCount?: number;
  error?: string;
  code?: string;
  statusCode?: number;
  partialCommit?: boolean;
}

/**
 * Shared Persistence Coordinator owning ONE mutex, ONE mutationEpoch, and ONE re-hydration
 * state machine across BOTH Express HTTP routes and background scheduler jobs (`server/scheduler.ts`).
 */
export class FirestorePersistenceCoordinator {
  private readonly store: GymFlowStore;
  private readonly repo: GymFlowFirestoreRepository;
  private readonly options: PersistenceMiddlewareOptions;
  private readonly mutex = new AsyncMutex();
  private mutationEpoch = 0;
  private needsRehydrationFromFirestore = false;

  constructor(
    store: GymFlowStore,
    repo: GymFlowFirestoreRepository,
    options: PersistenceMiddlewareOptions = {}
  ) {
    this.store = store;
    this.repo = repo;
    this.options = options;
  }

  private isPersistenceRequired(): boolean {
    return (
      this.options.requireFirestorePersistence ??
      process.env.NODE_ENV === 'production'
    );
  }

  private isPersistenceActive(): boolean {
    return this.isPersistenceRequired() || this.repo.isConnected();
  }

  isRecoveryRequired(): boolean {
    return (
      this.needsRehydrationFromFirestore ||
      this.store.startupHydrationState === 'FAILED'
    );
  }

  isNeedsRehydration(): boolean {
    return this.needsRehydrationFromFirestore;
  }

  private static isRehydrationClean(
    res: Awaited<ReturnType<typeof hydrateStoreFromFirestore>> | null
  ): boolean {
    if (!res || !res.ok) return false;
    if ((res.reconciledOperations?.failed ?? 0) > 0) return false;
    if ((res.reconciledOperations?.quarantinedOperationIds?.length ?? 0) > 0) {
      return false;
    }
    return true;
  }

  /**
   * Ensures startup hydration (F6) and post-partial-commit recovery (F11) have succeeded
   * before allowing a read or write to proceed. Must be called while holding `this.mutex`.
   */
  private async ensureHydratedUnderLock(): Promise<
    | { ok: true }
    | { ok: false; statusCode: number; code: string; error: string }
  > {
    if (this.needsRehydrationFromFirestore) {
      let rehydrateRes: Awaited<ReturnType<typeof hydrateStoreFromFirestore>> | null =
        null;
      let unexpectedErrMsg: string | null = null;
      try {
        rehydrateRes = await hydrateStoreFromFirestore(this.store, this.repo);
      } catch (err) {
        unexpectedErrMsg =
          err instanceof Error
            ? err.message
            : 'Unexpected error during Firestore recovery reconciliation.';
      }
      if (!FirestorePersistenceCoordinator.isRehydrationClean(rehydrateRes)) {
        this.store.startupHydrationState = 'FAILED';
        this.store.startupHydrationError =
          unexpectedErrMsg ||
          rehydrateRes?.error ||
          'Cloud Firestore recovery reconciliation failed.';
        return {
          ok: false,
          statusCode: 503,
          code: 'FIRESTORE_RECOVERY_REQUIRED',
          error:
            rehydrateRes?.error ||
            'Cloud Firestore recovery reconciliation is still pending. Please retry once Firestore connectivity is restored.',
        };
      }
      this.needsRehydrationFromFirestore = false;
    }

    const enforceStartup =
      this.options.requireStartupHydration ?? this.isPersistenceActive();
    if (
      enforceStartup &&
      (this.store.startupHydrationState === 'FAILED' ||
        this.store.startupHydrationState === 'UNINITIALIZED')
    ) {
      let hydrated: Awaited<ReturnType<typeof hydrateStoreFromFirestore>> | null = null;
      let unexpectedErrMsg: string | null = null;
      try {
        hydrated = await hydrateStoreFromFirestore(this.store, this.repo);
      } catch (err) {
        unexpectedErrMsg =
          err instanceof Error
            ? err.message
            : 'Unexpected error during Firestore startup hydration.';
      }
      if (!FirestorePersistenceCoordinator.isRehydrationClean(hydrated)) {
        this.store.startupHydrationState = 'FAILED';
        this.store.startupHydrationError =
          unexpectedErrMsg ||
          hydrated?.error ||
          'Cloud Firestore startup hydration failed.';
        return {
          ok: false,
          statusCode: 503,
          code: 'FIRESTORE_STARTUP_HYDRATION_REQUIRED',
          error:
            hydrated?.error ||
            'Cloud Firestore startup hydration has not completed. Mutations and reads are blocked fail-closed to protect existing production data.',
        };
      }
    }

    return { ok: true };
  }

  /**
   * Runs a background/scheduler mutation (e.g. WhatsApp reminders, scheduled backups) through
   * the EXACT same mutex, snapshot diff, optimistic concurrency check, and Firestore commit
   * path as HTTP API routes (F8).
   */
  async runSerializedMutation<T>(
    label: string,
    fn: () => Promise<T> | T
  ): Promise<SerializedMutationResult<T>> {
    const persistenceActive = this.isPersistenceActive();
    const release = await this.mutex.acquire();
    try {
      if (persistenceActive) {
        const ready = await this.ensureHydratedUnderLock();
        if (!ready.ok) {
          return {
            ok: false,
            statusCode: ready.statusCode,
            code: ready.code,
            error: ready.error,
          };
        }
      }

      const opEpoch = ++this.mutationEpoch;
      const beforeDocs = persistenceActive
        ? captureStorePersistenceSnapshot(this.store)
        : null;
      const rollbackSnap = this.store.captureRollbackSnapshot();

      const rollbackIfEpochMatches = () => {
        if (this.mutationEpoch === opEpoch) {
          this.store.restoreRollbackSnapshot(rollbackSnap);
        }
      };

      let value: T;
      try {
        value = await fn();
      } catch (err) {
        rollbackIfEpochMatches();
        return {
          ok: false,
          statusCode: 500,
          code: 'SCHEDULER_MUTATION_ERROR',
          error:
            err instanceof Error
              ? err.message
              : `Background job "${label}" threw an error.`,
        };
      }

      if (!persistenceActive || !beforeDocs) {
        return { ok: true, value, committedCount: 0 };
      }

      const afterDocs = captureStorePersistenceSnapshot(this.store);
      const diffOps = computeStorePersistenceDiff(
        beforeDocs,
        afterDocs,
        this.store.docVersions
      );
      if (diffOps.length === 0) {
        return { ok: true, value, committedCount: 0 };
      }

      if (!this.repo.isConnected()) {
        rollbackIfEpochMatches();
        return {
          ok: false,
          statusCode: 503,
          code: 'FIRESTORE_UNAVAILABLE',
          error: `Cloud Firestore unavailable during background job "${label}". Changes rolled back.`,
        };
      }

      const commitResult = await this.repo.commitAtomicOperations(diffOps, {
        idempotencyKey: `scheduler:${label}:${opEpoch}:${Date.now()}`,
        singleTxMaxOps: this.options.singleTxMaxOps,
        maxOpsPerChunk: this.options.maxOpsPerChunk,
      });

      if (!commitResult.ok) {
        if (commitResult.partialCommit) {
          this.needsRehydrationFromFirestore = true;
          let rehydrateRes: Awaited<ReturnType<typeof hydrateStoreFromFirestore>> | null =
            null;
          try {
            rehydrateRes = await hydrateStoreFromFirestore(this.store, this.repo);
          } catch (rehydrateErr) {
            this.store.startupHydrationState = 'FAILED';
            this.store.startupHydrationError =
              rehydrateErr instanceof Error
                ? rehydrateErr.message
                : 'Firestore partial-commit recovery failed.';
          }
          if (FirestorePersistenceCoordinator.isRehydrationClean(rehydrateRes)) {
            this.needsRehydrationFromFirestore = false;
          }
          return {
            ok: false,
            statusCode: commitResult.statusCode || 503,
            code: 'FIRESTORE_PARTIAL_COMMIT_PENDING_RECOVERY',
            error: commitResult.error,
            partialCommit: true,
          };
        }

        rollbackIfEpochMatches();
        if (commitResult.code === 'FIRESTORE_CONFLICT_STALE_WRITE') {
          this.needsRehydrationFromFirestore = true;
          let rehydrateRes: Awaited<ReturnType<typeof hydrateStoreFromFirestore>> | null =
            null;
          try {
            rehydrateRes = await hydrateStoreFromFirestore(this.store, this.repo);
          } catch (rehydrateErr) {
            this.store.startupHydrationState = 'FAILED';
            this.store.startupHydrationError =
              rehydrateErr instanceof Error
                ? rehydrateErr.message
                : 'Firestore stale-write recovery failed.';
          }
          if (FirestorePersistenceCoordinator.isRehydrationClean(rehydrateRes)) {
            this.needsRehydrationFromFirestore = false;
          }
        }
        return {
          ok: false,
          statusCode: commitResult.statusCode || 503,
          code: commitResult.code || 'FIRESTORE_WRITE_FAILED',
          error: commitResult.error,
          partialCommit: false,
        };
      }

      applyCommittedDocVersions(this.store, diffOps);
      return {
        ok: true,
        value,
        committedCount: commitResult.data.committedCount,
      };
    } finally {
      release();
    }
  }

  /**
   * Express middleware enforcing serialized mutations, fail-closed startup hydration &
   * post-partial-commit recovery on both reads and writes, optimistic concurrency checks,
   * and safe mutex cleanup on disconnect or error (F1, F6, F7, F11, F12).
   */
  middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      const persistenceActive = this.isPersistenceActive();
      if (!persistenceActive) {
        next();
        return;
      }

      const method = req.method.toUpperCase();
      if (!MUTATING_METHODS.has(method)) {
        // Non-mutating reads MUST also hydrate or fail closed if startup hydration is
        // UNINITIALIZED or FAILED, or recovery re-hydration is pending (F11 / L-1),
        // except readiness/config status endpoints.
        const enforceStartup =
          this.options.requireStartupHydration ?? this.isPersistenceActive();
        if (
          !READ_HEALTH_BYPASS_PATHS.has(req.path) &&
          (this.needsRehydrationFromFirestore ||
            this.store.startupHydrationState === 'FAILED' ||
            (enforceStartup &&
              this.store.startupHydrationState === 'UNINITIALIZED'))
        ) {
          void (async () => {
            const release = await this.mutex.acquire();
            let readyOk = false;
            try {
              const ready = await this.ensureHydratedUnderLock();
              if (!ready.ok) {
                if (!res.writableEnded && !res.destroyed) {
                  res.status(ready.statusCode).json({
                    error: ready.error,
                    code: ready.code,
                  });
                }
                return;
              }
              readyOk = true;
            } catch (err) {
              this.needsRehydrationFromFirestore = true;
              this.store.startupHydrationState = 'FAILED';
              this.store.startupHydrationError =
                err instanceof Error
                  ? err.message
                  : 'Unexpected Firestore recovery error.';
              if (!res.writableEnded && !res.destroyed) {
                res.status(503).json({
                  error:
                    'Cloud Firestore recovery encountered an unexpected error. Requests are blocked fail-closed until recovery succeeds.',
                  code: 'FIRESTORE_RECOVERY_REQUIRED',
                });
              }
              return;
            } finally {
              release();
            }
            if (readyOk) {
              next();
            }
          })();
          return;
        }
        next();
        return;
      }

      if (
        method === 'POST' &&
        (PERMANENTLY_DISABLED_POST_PATHS.has(req.path) ||
          (process.env.NODE_ENV === 'production' &&
            PROD_DISABLED_POST_PATHS.has(req.path)))
      ) {
        next();
        return;
      }

      void (async () => {
        const release = await this.mutex.acquire();
        // Capture original response methods BEFORE any monkey-patching so unexpected
        // middleware errors never re-enter patched res.json / persistAndRespond() (H-2).
        const originalJson = res.json.bind(res);
        const originalEnd = res.end.bind(res);

        let released = false;
        let commitInFlight = false;
        let internalResponseActive = false;
        let routeInFlight = false;
        let handedOffToRoute = false;
        let handledCommit = false;
        let abortedByDisconnect = false;
        let opEpoch: number | null = null;
        let rollbackSnap: ReturnType<GymFlowStore['captureRollbackSnapshot']> | null =
          null;
        let listenersAttached = false;

        let onFinishRef: (() => void) | null = null;
        let onCloseRef: (() => void) | null = null;
        let onErrorRef: (() => void) | null = null;

        const detachListeners = () => {
          if (!listenersAttached) return;
          listenersAttached = false;
          if (onFinishRef) res.off('finish', onFinishRef);
          if (onCloseRef) res.off('close', onCloseRef);
          if (onErrorRef) res.off('error', onErrorRef);
        };

        const safeRelease = () => {
          if (!released) {
            released = true;
            routeInFlight = false;
            res.locals.__gymflowRouteInFlight = false;
            detachListeners();
            release();
          }
        };

        const rollbackIfEpochMatches = (): boolean => {
          if (opEpoch === null || rollbackSnap === null || this.mutationEpoch !== opEpoch) {
            return false;
          }
          this.store.restoreRollbackSnapshot(rollbackSnap);
          return true;
        };

        const sendSafeJson = (status: number | null, payload: unknown) => {
          if (res.writableEnded || res.destroyed) return;
          if (status !== null) {
            res.status(status);
          }
          internalResponseActive = true;
          try {
            originalJson(payload);
          } finally {
            internalResponseActive = false;
          }
        };

        try {
          const ready = await this.ensureHydratedUnderLock();
          if (!ready.ok) {
            sendSafeJson(ready.statusCode, {
              error: ready.error,
              code: ready.code,
            });
            return;
          }

          opEpoch = ++this.mutationEpoch;
          const beforeDocs = captureStorePersistenceSnapshot(this.store);
          rollbackSnap = this.store.captureRollbackSnapshot();

          // Shared cleanup hook invoked by async requireAuth (F1), async route abort paths,
          // wrapAsyncMutationHandler (M-NEW-3), or Express error handlers (F12).
          // Guarantees mutex release even if rollback throws, while refusing to interfere
          // once commitInFlight is true.
          res.locals.__gymflowRollbackAndRelease = () => {
            if (commitInFlight) return;
            try {
              if (!handledCommit) {
                handledCommit = true;
                try {
                  rollbackIfEpochMatches();
                } catch {
                  // Rollback errors must never prevent mutex release
                }
              }
            } finally {
              routeInFlight = false;
              res.locals.__gymflowRouteInFlight = false;
              safeRelease();
            }
          };

          const onFinish = () => {
            if (!commitInFlight && !res.locals.__gymflowAuthInFlight && !routeInFlight) {
              safeRelease();
            }
          };

          // On premature client disconnect (M-6):
          // - Never release the coordinator while Firestore commit, async requireAuth, OR an
          //   in-flight mutating route handler is still executing and could mutate `this.store`.
          // - Mark the request aborted so once the handler completes (via res.json/res.end or
          //   __gymflowRollbackAndRelease), uncommitted mutations roll back and cannot commit
          //   stale changes, and only then is the mutex released.
          const onClose = () => {
            if (res.writableEnded) {
              if (!commitInFlight && !res.locals.__gymflowAuthInFlight && !routeInFlight) {
                safeRelease();
              }
              return;
            }
            abortedByDisconnect = true;
            res.locals.__gymflowPersistenceAborted = true;
            if (commitInFlight || res.locals.__gymflowAuthInFlight || routeInFlight) {
              return;
            }
            try {
              if (!handledCommit) {
                handledCommit = true;
                try {
                  rollbackIfEpochMatches();
                } catch {
                  // Ensure disconnect cleanup still releases mutex
                }
              }
            } finally {
              safeRelease();
            }
          };

          const onError = () => {
            abortedByDisconnect = true;
            res.locals.__gymflowPersistenceAborted = true;
            if (commitInFlight || res.locals.__gymflowAuthInFlight || routeInFlight) {
              return;
            }
            try {
              if (!handledCommit) {
                handledCommit = true;
                try {
                  rollbackIfEpochMatches();
                } catch {
                  // Ensure error cleanup still releases mutex
                }
              }
            } finally {
              safeRelease();
            }
          };

          onFinishRef = onFinish;
          onCloseRef = onClose;
          onErrorRef = onError;
          listenersAttached = true;
          res.on('finish', onFinish);
          res.on('close', onClose);
          res.on('error', onError);

          const persistAndRespond = (onCommitSuccess: () => void) => {
            // If client disconnected/aborted BEFORE the route attempted to respond,
            // refuse to commit stale mutations to Firestore, roll back in-memory state,
            // and release the coordinator now that the route handler has completed (M-6).
            if (abortedByDisconnect || res.locals.__gymflowPersistenceAborted) {
              try {
                try {
                  rollbackIfEpochMatches();
                } catch {
                  // Rollback errors must never prevent mutex release
                }
              } finally {
                routeInFlight = false;
                res.locals.__gymflowRouteInFlight = false;
                safeRelease();
              }
              return;
            }

            let statusCode = 200;
            let diffOps: ReturnType<typeof computeStorePersistenceDiff>;
            try {
              statusCode = res.statusCode || 200;
              const afterDocs = captureStorePersistenceSnapshot(this.store);
              diffOps = computeStorePersistenceDiff(
                beforeDocs,
                afterDocs,
                this.store.docVersions
              );
            } catch (prepErr) {
              // M-5: Guarantee mutex release in finally even if rollback or response writing throws
              try {
                try {
                  rollbackIfEpochMatches();
                } catch {
                  // Rollback error must not block 503 response or mutex release
                }
                try {
                  sendSafeJson(503, {
                    error:
                      prepErr instanceof Error
                        ? `Firestore persistence preparation failed: ${prepErr.message}`
                        : 'Firestore persistence preparation failed. Operation rolled back.',
                    code: 'FIRESTORE_UNAVAILABLE',
                  });
                } catch {
                  // Response write error must not block mutex release
                }
              } finally {
                routeInFlight = false;
                res.locals.__gymflowRouteInFlight = false;
                safeRelease();
              }
              return;
            }

            // Roll back any partial in-memory mutation on 4xx/5xx responses
            if (statusCode >= 400) {
              try {
                if (diffOps.length > 0) {
                  try {
                    rollbackIfEpochMatches();
                  } catch {
                    // Rollback error must not block error response or mutex release
                  }
                }
                try {
                  onCommitSuccess();
                } catch {
                  // Response write error must not block mutex release
                }
              } finally {
                routeInFlight = false;
                res.locals.__gymflowRouteInFlight = false;
                safeRelease();
              }
              return;
            }

            // Zero domain mutations on 2xx response -> respond immediately
            if (diffOps.length === 0) {
              try {
                onCommitSuccess();
              } catch {
                // Response write error must not block mutex release
              } finally {
                routeInFlight = false;
                res.locals.__gymflowRouteInFlight = false;
                safeRelease();
              }
              return;
            }

            // Domain state changed on a 2xx response -> MUST persist to Firestore BEFORE releasing lock
            commitInFlight = true;
            res.locals.__gymflowCommitInFlight = true;
            const idempotencyKey = extractRequestIdempotencyKey(req);

            void (async () => {
              try {
                if (!this.repo.isConnected()) {
                  try {
                    rollbackIfEpochMatches();
                  } catch {
                    // Ensure 503 response still sends if rollback throws
                  }
                  try {
                    sendSafeJson(503, {
                      error:
                        'Cloud Firestore is currently unavailable. Your change was rolled back to prevent data loss.',
                      code: 'FIRESTORE_UNAVAILABLE',
                    });
                  } catch {
                    // Response write error must not prevent finally release
                  }
                  return;
                }

                const commitResult = await this.repo.commitAtomicOperations(diffOps, {
                  idempotencyKey,
                  singleTxMaxOps: this.options.singleTxMaxOps,
                  maxOpsPerChunk: this.options.maxOpsPerChunk,
                });

                if (!commitResult.ok) {
                  if (commitResult.partialCommit) {
                    this.needsRehydrationFromFirestore = true;
                    let rehydrateRes: Awaited<
                      ReturnType<typeof hydrateStoreFromFirestore>
                    > | null = null;
                    try {
                      rehydrateRes = await hydrateStoreFromFirestore(
                        this.store,
                        this.repo
                      );
                    } catch (rehydrateErr) {
                      this.store.startupHydrationState = 'FAILED';
                      this.store.startupHydrationError =
                        rehydrateErr instanceof Error
                          ? rehydrateErr.message
                          : 'Firestore partial-commit recovery failed.';
                    }
                    if (
                      FirestorePersistenceCoordinator.isRehydrationClean(rehydrateRes)
                    ) {
                      this.needsRehydrationFromFirestore = false;
                    }
                    try {
                      sendSafeJson(commitResult.statusCode || 503, {
                        error:
                          commitResult.error ||
                          'A multi-chunk Firestore operation committed earlier chunks before failing. Earlier chunks were NOT rolled back; retry with the same idempotency key or wait for automatic startup reconciliation.',
                        code: 'FIRESTORE_PARTIAL_COMMIT_PENDING_RECOVERY',
                        partialCommit: true,
                        operationId: commitResult.operationId,
                        completedChunks: commitResult.completedChunks,
                        totalChunks: commitResult.totalChunks,
                      });
                    } catch {
                      // Response write error must not prevent finally release
                    }
                    return;
                  }

                  try {
                    rollbackIfEpochMatches();
                  } catch {
                    // Rollback error must not block conflict/error handling
                  }
                  if (commitResult.code === 'FIRESTORE_CONFLICT_STALE_WRITE') {
                    this.needsRehydrationFromFirestore = true;
                    let rehydrateRes: Awaited<
                      ReturnType<typeof hydrateStoreFromFirestore>
                    > | null = null;
                    try {
                      rehydrateRes = await hydrateStoreFromFirestore(
                        this.store,
                        this.repo
                      );
                    } catch (rehydrateErr) {
                      this.store.startupHydrationState = 'FAILED';
                      this.store.startupHydrationError =
                        rehydrateErr instanceof Error
                          ? rehydrateErr.message
                          : 'Firestore stale-write recovery failed.';
                    }
                    if (
                      FirestorePersistenceCoordinator.isRehydrationClean(rehydrateRes)
                    ) {
                      this.needsRehydrationFromFirestore = false;
                    }
                  }
                  try {
                    sendSafeJson(commitResult.statusCode || 503, {
                      error:
                        commitResult.error ||
                        'Failed to persist changes to Cloud Firestore. Operation rolled back.',
                      code: commitResult.code || 'FIRESTORE_WRITE_FAILED',
                    });
                  } catch {
                    // Response write error must not prevent finally release
                  }
                  return;
                }

                applyCommittedDocVersions(this.store, diffOps);
                try {
                  res.statusCode = statusCode;
                  onCommitSuccess();
                } catch {
                  // Response write error must not trigger rollback after Firestore commit succeeded
                }
              } catch (err) {
                try {
                  rollbackIfEpochMatches();
                } catch {
                  // Rollback error must not block 503 response or mutex release
                }
                try {
                  sendSafeJson(503, {
                    error:
                      err instanceof Error
                        ? `Firestore persistence failed: ${err.message}`
                        : 'Firestore persistence failed. Operation rolled back.',
                    code: 'FIRESTORE_UNAVAILABLE',
                  });
                } catch {
                  // Response write error must not block mutex release
                }
              } finally {
                commitInFlight = false;
                res.locals.__gymflowCommitInFlight = false;
                routeInFlight = false;
                res.locals.__gymflowRouteInFlight = false;
                safeRelease();
              }
            })();
          };

          res.json = ((body?: unknown) => {
            if (commitInFlight) {
              // Persistence is already asynchronously in flight; never send a premature
              // response or start a duplicate commit.
              return res;
            }
            if (handledCommit) {
              return originalJson(body);
            }
            handledCommit = true;
            persistAndRespond(() => {
              if (!res.writableEnded && !res.destroyed) {
                internalResponseActive = true;
                try {
                  originalJson(body);
                } finally {
                  internalResponseActive = false;
                }
              }
            });
            return res;
          }) as Response['json'];

          // Backstop for routes using res.sendStatus / res.end instead of res.json (F12)
          res.end = ((...args: unknown[]) => {
            if (commitInFlight && !internalResponseActive) {
              // L-AUDIT-1: Persistence is already asynchronously in flight; block external
              // callers (e.g., Express 4 error handlers calling res.end directly) from
              // prematurely terminating the HTTP response before Firestore commit finishes.
              return res;
            }
            if (handledCommit) {
              return (originalEnd as (...a: unknown[]) => Response)(...args);
            }
            handledCommit = true;
            persistAndRespond(() => {
              if (!res.writableEnded && !res.destroyed) {
                internalResponseActive = true;
                try {
                  (originalEnd as (...a: unknown[]) => Response)(...args);
                } finally {
                  internalResponseActive = false;
                }
              }
            });
            return res;
          }) as Response['end'];

          // H-2, M-6, L-NEW-1 & M-NEW-3:
          // - Mark route execution before handoff so client disconnect cannot release the mutex
          //   while the handler may still mutate `this.store`.
          // - Express 4 Architectural Limitation (M-NEW-3): Express 4's `next()` returns void
          //   and does NOT observe Promises returned by unwrapped `async` route handlers. If an
          //   unguarded `async` route handler suffers an unhandled rejection or returns silently
          //   on disconnect without invoking `res.json()`, `res.end()`, `next(err)`, or
          //   `res.locals.__gymflowRollbackAndRelease()`, middleware cannot observe its Promise
          //   (and intentionally does NOT use an unsafe timeout that could release the mutex
          //   while the handler is still mutating `this.store`). Wrap async mutating routes with
          //   `wrapAsyncMutationHandler()` (exported below) to enforce deterministic settlement.
          routeInFlight = true;
          res.locals.__gymflowRouteInFlight = true;
          handedOffToRoute = true;
          try {
            next();
          } catch (err) {
            if (handledCommit) {
              // L-NEW-1: `res.json()` or `res.end()` already handed ownership of commit,
              // rollback, response writing, and mutex release to `persistAndRespond()`.
              // Do NOT roll back, release the mutex prematurely, invoke persistence twice,
              // or send a conflicting error response while persistence owns the lifecycle.
              console.error(
                '[FirestorePersistence] Route threw synchronously after response handoff; preserving persistence ownership:',
                err instanceof Error ? err.message : String(err)
              );
              return;
            }
            let rollbackErr: unknown = null;
            try {
              rollbackIfEpochMatches();
            } catch (rbErr) {
              rollbackErr = rbErr;
            } finally {
              routeInFlight = false;
              res.locals.__gymflowRouteInFlight = false;
              handledCommit = true;
              safeRelease();
            }
            try {
              next(rollbackErr ?? err);
            } catch (errHandlerThrow) {
              // next(err) threw synchronously: mutex is already safely released above and
              // handledCommit is true; respond via originalJson (never patched res.json).
              try {
                sendSafeJson(500, {
                  error:
                    errHandlerThrow instanceof Error
                      ? `Express error handler failure: ${errHandlerThrow.message}`
                      : 'Unexpected Express error handler failure.',
                  code: 'INTERNAL_SERVER_ERROR',
                });
              } catch {
                // Response write failed; mutex already released
              }
            }
          }
        } catch (unexpectedErr) {
          try {
            try {
              rollbackIfEpochMatches();
            } catch {
              // Rollback failure must not prevent 503 response or mutex release
            }
            handledCommit = true;
            try {
              sendSafeJson(503, {
                error:
                  unexpectedErr instanceof Error
                    ? `Firestore persistence middleware error: ${unexpectedErr.message}`
                    : 'Firestore persistence middleware encountered an unexpected error.',
                code: 'FIRESTORE_UNAVAILABLE',
              });
            } catch {
              // Response write failure must not prevent mutex release
            }
          } finally {
            routeInFlight = false;
            res.locals.__gymflowRouteInFlight = false;
            safeRelease();
          }
        } finally {
          if (!handedOffToRoute) {
            routeInFlight = false;
            res.locals.__gymflowRouteInFlight = false;
            safeRelease();
          }
        }
      })();
    };
  }
}

/**
 * Safe Express 4 async route lifecycle wrapper for mutating endpoints (M-NEW-3).
 *
 * Express 4 does not catch Promises returned from `async (req, res)` route handlers,
 * nor can persistence middleware observe when an unwrapped async handler returns silently
 * after a client disconnect (`res.destroyed` / `__gymflowPersistenceAborted`).
 *
 * Wrapping an async mutating handler with `wrapAsyncMutationHandler()` guarantees that:
 * 1. The coordinator mutex is NEVER released while the handler's Promise is still running
 *    (no unsafe timeout-based unlock).
 * 2. Rejected Promises invoke `__gymflowRollbackAndRelease()` (unless persistence is already
 *    in flight) and forward to `next(err)`.
 * 3. Silent early returns (handler resolves without calling `res.json`, `res.end`, or `next`)
 *    deterministically invoke `__gymflowRollbackAndRelease()` AFTER the handler settles.
 */
export function wrapAsyncMutationHandler<TReq extends Request = Request>(
  handler: (req: TReq, res: Response, next: NextFunction) => Promise<unknown> | unknown
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    let nextInvoked = false;
    const trackedNext: NextFunction = ((...args: unknown[]) => {
      nextInvoked = true;
      return (next as (...a: unknown[]) => void)(...args);
    }) as NextFunction;

    Promise.resolve()
      .then(() => handler(req as TReq, res, trackedNext))
      .then(
        () => {
          if (
            !nextInvoked &&
            !res.writableEnded &&
            !res.locals.__gymflowCommitInFlight &&
            res.locals.__gymflowRouteInFlight === true
          ) {
            const rollbackAndRelease = res.locals.__gymflowRollbackAndRelease as
              | (() => void)
              | undefined;
            rollbackAndRelease?.();
          }
        },
        (err) => {
          if (res.locals.__gymflowCommitInFlight) {
            console.error(
              '[FirestorePersistence] Async route rejected after response handoff; preserving persistence ownership:',
              err instanceof Error ? err.message : String(err)
            );
            return;
          }
          const rollbackAndRelease = res.locals.__gymflowRollbackAndRelease as
            | (() => void)
            | undefined;
          rollbackAndRelease?.();
          if (!res.writableEnded) {
            next(err);
          }
        }
      );
  };
}

export function createFirestorePersistenceMiddleware(
  store: GymFlowStore,
  repo: GymFlowFirestoreRepository,
  options: PersistenceMiddlewareOptions = {}
) {
  const coordinator = new FirestorePersistenceCoordinator(store, repo, options);
  return coordinator.middleware();
}
