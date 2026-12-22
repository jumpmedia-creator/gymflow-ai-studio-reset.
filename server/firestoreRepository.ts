import crypto from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  getFirebaseAdminFirestore,
  getFirebaseAdminStatus,
  mapFirestoreAdminError,
  type MappedFirestoreError,
} from './firebaseAdmin.ts';

/**
 * GymFlow Cloud Firestore Collection Registry & Persistence Repository.
 *
 * Reuses the EXACT existing collection names and document hierarchy defined in `firestore.rules`
 * without creating duplicate collections or overwriting live records with demo data.
 */

export const FIRESTORE_ROOT_COLLECTIONS = Object.freeze({
  users: 'users',
  saasPlans: 'saasPlans',
  gyms: 'gyms',
  saasSubscriptions: 'saasSubscriptions',
  saasInvoices: 'saasInvoices',
  saasPayments: 'saasPayments',
  supportTickets: 'supportTickets',
  platformAuditLogs: 'platformAuditLogs',
  systemConfig: 'systemConfig',
});

export const FIRESTORE_GYM_SUBCOLLECTIONS = Object.freeze({
  staff: 'staff',
  members: 'members',
  memberships: 'memberships',
  plans: 'plans',
  attendance: 'attendance',
  payments: 'payments',
  invoices: 'invoices',
  notifications: 'notifications',
  whatsappConfig: 'whatsappConfig',
  whatsappWallet: 'whatsappWallet',
  whatsappLogs: 'whatsappLogs',
  backups: 'backups',
  auditLogs: 'auditLogs',
});

export const SUPER_ADMIN_AUTH_CONFIG_DOC_ID = 'superAdminAuth';
export const RUNTIME_META_CONFIG_DOC_ID = 'runtimeMeta';
export const GYM_RUNTIME_META_DOC_PREFIX = 'gymRuntimeMeta_';
export const PLATFORM_NOTIFICATIONS_DOC_ID = 'platformNotifications';
export const RECOVERABLE_OP_DOC_PREFIX = 'op_';
export const PERSIST_VERSION_FIELD = '_persistVersion';
/** Conservative UTF-8 JSON ceiling below Firestore's hard 1 MiB (1,048,576 byte) document limit */
export const MAX_SAFE_FIRESTORE_DOC_BYTES = 900_000;

/**
 * Firestore enforces a hard 500-write limit per WriteBatch or Transaction.
 * We cap single-transaction commits at 400 ops to leave headroom for metadata/checks,
 * and route anything larger through the explicit Recoverable Multi-Step Operation Protocol
 * (`systemConfig/op_*`) rather than silently issuing uncoordinated batches.
 */
export const FIRESTORE_SINGLE_TX_MAX_OPS = 400;
export const FIRESTORE_SINGLE_BATCH_MAX_OPS = 500;
export const FIRESTORE_RECOVERABLE_CHUNK_SIZE = 350;

export interface SuperAdminCredentialRecord {
  phoneE164: string;
  /** Server-only scrypt hash stored exclusively in `systemConfig/superAdminAuth` (client access denied by firestore.rules). Never returned in API responses or written to `users/{uid}`. */
  passwordHash?: string;
  setupCompleted?: boolean;
  passwordUpdatedAt: string;
  sessionsRevokedAfterSec: number;
  updatedBy: string;
}

export type RecoverableOperationState = 'PENDING' | 'COMPLETED' | 'FAILED';

export interface RecoverableOperationChunk {
  index: number;
  ops: FirestoreWriteOp[];
}

export interface RecoverableOperationRecord {
  operationId: string;
  idempotencyKey: string;
  state: RecoverableOperationState;
  totalChunks: number;
  completedChunks: number;
  totalOps: number;
  createdAt: string;
  updatedAt: string;
  lastError: string | null;
  /**
   * Partitioned chunk doc IDs in systemConfig (`op_{hash}_c{index}`) to stay well below Firestore 1 MiB limit.
   *
   * Retention invariant (L-NEW-3): Completed chunk documents (`op_*_c*`) are currently retained without
   * automatic garbage collection. Because `COMPLETED` ledger validation and idempotent replay verify
   * immutable header evidence (`operationId`, `state === 'COMPLETED'`, `completedChunks === totalChunks`,
   * `totalOps`, syntactically valid/unique `chunkDocIds` matching `totalChunks`, and absence of
   * partial-write uncertainty flags) without re-reading `op_*_c*` documents, those validation rules remain
   * valid even if completed chunk documents are archived or deleted manually in the future.
   */
  chunkDocIds?: string[];
  /** Legacy inline chunks (kept optional for backward-compatible reconciliation of older ledger docs) */
  chunks?: RecoverableOperationChunk[];
  /** True ONLY when a transactional chunk-0 rejection proved zero target writes occurred */
  zeroCommitVerified?: boolean;
  /** True when a non-transactional chunk write was attempted or may have committed before ledger progress could be recorded */
  partialWriteSuspected?: boolean;
  /** Durable pre-write intent marker persisted BEFORE a non-transactional chunk write executes (M-NEW-2) */
  chunkWriteAttempted?: boolean;
  /** Highest chunk count attempted/written on a non-transactional fallback path prior to verified progress persistence */
  unverifiedChunkWrites?: number;
}

export type FirestoreWriteOp =
  | {
      type: 'set';
      collectionPath: string;
      docId: string;
      data: Record<string, unknown>;
      merge?: boolean;
      /** When true, transaction checks that the document does not already exist before creating */
      createOnly?: boolean;
      /** Optimistic concurrency check: expected `_persistVersion` in Firestore (0 = absent or unversioned legacy doc) */
      expectedVersion?: number;
    }
  | {
      type: 'delete';
      collectionPath: string;
      docId: string;
      /** Optimistic concurrency check: expected `_persistVersion` in Firestore prior to delete */
      expectedVersion?: number;
    };

export interface FirestoreTransactionContext {
  getDocument(collectionPath: string, docId: string): Promise<Record<string, unknown> | null>;
  setDocument(
    collectionPath: string,
    docId: string,
    data: Record<string, unknown>,
    options?: { merge?: boolean }
  ): void;
  deleteDocument(collectionPath: string, docId: string): void;
}

export interface FirestoreCollectionDriver {
  listDocuments(collectionPath: string): Promise<Array<{ id: string; data: Record<string, unknown> }>>;
  getDocument(collectionPath: string, docId: string): Promise<Record<string, unknown> | null>;
  setDocument(
    collectionPath: string,
    docId: string,
    data: Record<string, unknown>,
    options?: { merge?: boolean }
  ): Promise<void>;
  deleteDocument(collectionPath: string, docId: string): Promise<void>;
  commitBatch?(ops: FirestoreWriteOp[]): Promise<void>;
  runTransaction?<T>(fn: (tx: FirestoreTransactionContext) => Promise<T>): Promise<T>;
}

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export function assertValidFirestoreSegment(value: string, label: string): string {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean || !SAFE_SEGMENT_RE.test(clean)) {
    throw new Error(`Invalid Firestore ${label} identifier.`);
  }
  return clean;
}

export function getGymSubcollectionPath(
  gymId: string,
  subcollection: keyof typeof FIRESTORE_GYM_SUBCOLLECTIONS
): string {
  const safeGymId = assertValidFirestoreSegment(gymId, 'gymId');
  return `${FIRESTORE_ROOT_COLLECTIONS.gyms}/${safeGymId}/${FIRESTORE_GYM_SUBCOLLECTIONS[subcollection]}`;
}

export function buildRecoverableOpDocId(idempotencyKey: string): string {
  const digest = crypto.createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 32);
  return `${RECOVERABLE_OP_DOC_PREFIX}${digest}`;
}

/**
 * Recursively removes `undefined` properties so Cloud Firestore Admin SDK never
 * rejects valid JS objects with optional fields.
 */
export function sanitizeFirestorePayload<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => sanitizeFirestorePayload(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = sanitizeFirestorePayload(v);
      }
    }
    return out as T;
  }
  return value;
}

export function estimateFirestoreDocBytes(data: Record<string, unknown>): number {
  return Buffer.byteLength(JSON.stringify(data), 'utf8');
}

export function assertSafeFirestoreDocumentSize(
  collectionPath: string,
  docId: string,
  data: Record<string, unknown>
): void {
  const bytes = estimateFirestoreDocBytes(data);
  if (bytes > MAX_SAFE_FIRESTORE_DOC_BYTES) {
    const err = new Error(
      `Firestore document ${collectionPath}/${docId} is ${bytes} bytes, exceeding the safe ${MAX_SAFE_FIRESTORE_DOC_BYTES}-byte limit.`
    ) as Error & { code?: string };
    err.code = 'document-too-large';
    throw err;
  }
}

export function stripPersistVersion(
  raw: Record<string, unknown>
): { data: Record<string, unknown>; version: number } {
  const version =
    typeof raw[PERSIST_VERSION_FIELD] === 'number' &&
    Number.isFinite(raw[PERSIST_VERSION_FIELD])
      ? (raw[PERSIST_VERSION_FIELD] as number)
      : 0;
  if (!(PERSIST_VERSION_FIELD in raw)) {
    return { data: raw, version };
  }
  const rest = { ...raw };
  delete rest[PERSIST_VERSION_FIELD];
  return { data: rest, version };
}

function assertExpectedVersionInTx(
  op: FirestoreWriteOp,
  existing: Record<string, unknown> | null
): void {
  if (op.expectedVersion === undefined) return;
  const liveVersion =
    existing && typeof existing[PERSIST_VERSION_FIELD] === 'number'
      ? Number(existing[PERSIST_VERSION_FIELD])
      : 0;
  if (existing === null && op.expectedVersion > 0) {
    const conflictErr = new Error(
      `Stale write detected at ${op.collectionPath}/${op.docId}: expected version ${op.expectedVersion}, but document no longer exists in Firestore.`
    ) as Error & { code?: string };
    conflictErr.code = 'stale-write-conflict';
    throw conflictErr;
  }
  if (existing !== null && liveVersion !== op.expectedVersion) {
    const conflictErr = new Error(
      `Stale write detected at ${op.collectionPath}/${op.docId}: expected version ${op.expectedVersion}, live Firestore version is ${liveVersion}.`
    ) as Error & { code?: string };
    conflictErr.code = 'stale-write-conflict';
    throw conflictErr;
  }
}

export function createFirebaseAdminFirestoreDriver(
  db: Firestore
): FirestoreCollectionDriver {
  return {
    async listDocuments(collectionPath: string) {
      const snap = await db.collection(collectionPath).get();
      return snap.docs.map((doc) => ({
        id: doc.id,
        data: doc.data() as Record<string, unknown>,
      }));
    },
    async getDocument(collectionPath: string, docId: string) {
      const safeId = assertValidFirestoreSegment(docId, 'docId');
      const snap = await db.collection(collectionPath).doc(safeId).get();
      if (!snap.exists) return null;
      return (snap.data() as Record<string, unknown>) ?? null;
    },
    async setDocument(
      collectionPath: string,
      docId: string,
      data: Record<string, unknown>,
      options = { merge: true }
    ) {
      const safeId = assertValidFirestoreSegment(docId, 'docId');
      const cleanData = sanitizeFirestorePayload(data);
      await db.collection(collectionPath).doc(safeId).set(cleanData, {
        merge: options.merge !== false,
      });
    },
    async deleteDocument(collectionPath: string, docId: string) {
      const safeId = assertValidFirestoreSegment(docId, 'docId');
      await db.collection(collectionPath).doc(safeId).delete();
    },
    async commitBatch(ops: FirestoreWriteOp[]) {
      if (ops.length > FIRESTORE_SINGLE_BATCH_MAX_OPS) {
        throw new Error(
          `Firestore WriteBatch cannot exceed ${FIRESTORE_SINGLE_BATCH_MAX_OPS} operations atomically (received ${ops.length}). Use commitRecoverableOperation for multi-chunk workflows.`
        );
      }
      const batch = db.batch();
      for (const op of ops) {
        const safeId = assertValidFirestoreSegment(op.docId, 'docId');
        const ref = db.collection(op.collectionPath).doc(safeId);
        if (op.type === 'delete') {
          batch.delete(ref);
        } else {
          const cleanData = sanitizeFirestorePayload(op.data);
          batch.set(ref, cleanData, { merge: op.merge === true });
        }
      }
      await batch.commit();
    },
    async runTransaction<T>(fn: (tx: FirestoreTransactionContext) => Promise<T>): Promise<T> {
      return db.runTransaction(async (fsTx) => {
        const ctx: FirestoreTransactionContext = {
          async getDocument(collectionPath: string, docId: string) {
            const safeId = assertValidFirestoreSegment(docId, 'docId');
            const snap = await fsTx.get(db.collection(collectionPath).doc(safeId));
            if (!snap.exists) return null;
            return (snap.data() as Record<string, unknown>) ?? null;
          },
          setDocument(
            collectionPath: string,
            docId: string,
            data: Record<string, unknown>,
            options = { merge: false }
          ) {
            const safeId = assertValidFirestoreSegment(docId, 'docId');
            const cleanData = sanitizeFirestorePayload(data);
            fsTx.set(db.collection(collectionPath).doc(safeId), cleanData, {
              merge: options.merge === true,
            });
          },
          deleteDocument(collectionPath: string, docId: string) {
            const safeId = assertValidFirestoreSegment(docId, 'docId');
            fsTx.delete(db.collection(collectionPath).doc(safeId));
          },
        };
        return fn(ctx);
      });
    },
  };
}

export type FirestoreOperationResult<T> =
  | { ok: true; data: T }
  | ({ ok: false } & MappedFirestoreError);

export interface PendingOperationsReconciliationSummary {
  scanned: number;
  completed: number;
  failed: number;
  operationIds: string[];
  failedOperationIds: string[];
  quarantinedOperationIds: string[];
}

export type ReconcilePendingOperationsResult =
  | { ok: true; data: PendingOperationsReconciliationSummary }
  | ({
      ok: false;
      data?: PendingOperationsReconciliationSummary;
    } & MappedFirestoreError);

export interface GymFirestoreSnapshot {
  gyms: Record<string, unknown>[];
  users: Record<string, unknown>[];
  saasPlans: Record<string, unknown>[];
  saasSubscriptions: Record<string, unknown>[];
  saasInvoices: Record<string, unknown>[];
  saasPayments: Record<string, unknown>[];
  supportTickets: Record<string, unknown>[];
  platformAuditLogs: Record<string, unknown>[];
  runtimeMeta?: Record<string, unknown> | null;
  gymRuntimeMeta?: Record<string, Record<string, unknown>>;
  gymKiosks?: Record<string, Record<string, unknown>[]>;
  platformNotifications?: Record<string, unknown>[];
  /** Optimistic concurrency `_persistVersion` per `collectionPath/docId` loaded from Firestore */
  docVersions?: Record<string, number>;
  byGym: Record<
    string,
    {
      staff: Record<string, unknown>[];
      members: Record<string, unknown>[];
      memberships: Record<string, unknown>[];
      plans: Record<string, unknown>[];
      attendance: Record<string, unknown>[];
      payments: Record<string, unknown>[];
      invoices: Record<string, unknown>[];
      notifications?: Record<string, unknown>[];
      whatsappConfig?: Record<string, unknown>[];
      whatsappWallet: Record<string, unknown>[];
      whatsappLogs: Record<string, unknown>[];
      backups?: Record<string, unknown>[];
      auditLogs: Record<string, unknown>[];
    }
  >;
}

/**
 * High-level Firestore Repository wrapping either the real Firebase Admin Firestore
 * instance or an injected driver for deterministic unit/security tests.
 *
 * Strictly enforces:
 * - Existing GymFlow collection paths (`users`, `saasPlans`, `gyms/{gymId}/members`, etc.).
 * - Never writes demo seed data into Firestore.
 * - Never silently overwrites existing production documents when `createOnly` is specified.
 * - Surfaces Firestore permission-denied / unavailable errors clearly instead of swallowing them.
 */
export class GymFlowFirestoreRepository {
  private readonly injectedDriver: FirestoreCollectionDriver | null;
  private cachedFirestoreInstance: Firestore | null = null;
  private cachedFirestoreDriver: FirestoreCollectionDriver | null = null;

  constructor(driver: FirestoreCollectionDriver | null = null) {
    this.injectedDriver = driver;
  }

  private resolveDriver(): FirestoreCollectionDriver | null {
    if (this.injectedDriver) return this.injectedDriver;
    const db = getFirebaseAdminFirestore();
    if (!db) {
      this.cachedFirestoreInstance = null;
      this.cachedFirestoreDriver = null;
      return null;
    }
    if (this.cachedFirestoreInstance === db && this.cachedFirestoreDriver) {
      return this.cachedFirestoreDriver;
    }
    this.cachedFirestoreInstance = db;
    this.cachedFirestoreDriver = createFirebaseAdminFirestoreDriver(db);
    return this.cachedFirestoreDriver;
  }

  isConnected(): boolean {
    return this.resolveDriver() !== null;
  }

  /**
   * Returns true when Firestore is genuinely available for synchronous per-request
   * shared security state (either an injected test driver or a live-verified Firestore connection).
   */
  isSharedStateReady(): boolean {
    if (this.injectedDriver) return true;
    const status = getFirebaseAdminStatus();
    return Boolean(status.firestoreReady && this.resolveDriver() !== null);
  }

  /**
   * Returns safe, non-secret Firestore connectivity diagnostics for server logs and status checks.
   */
  getConnectionStatus(): {
    connected: boolean;
    sharedStateReady: boolean;
    projectId: string | null;
    environment: string;
    credentialMode: string;
    missingReason: string | null;
  } {
    if (this.injectedDriver) {
      return {
        connected: true,
        sharedStateReady: true,
        projectId: null,
        environment: 'injected-driver',
        credentialMode: 'injected-driver',
        missingReason: null,
      };
    }
    const status = getFirebaseAdminStatus();
    const connected = this.resolveDriver() !== null;
    return {
      connected,
      sharedStateReady: Boolean(status.firestoreReady && connected),
      projectId: status.projectId,
      environment: status.environment,
      credentialMode: status.credentialMode,
      missingReason: status.missingReason,
    };
  }

  async readRootDocument(
    key: keyof typeof FIRESTORE_ROOT_COLLECTIONS,
    docId: string
  ): Promise<FirestoreOperationResult<Record<string, unknown> | null>> {
    const driver = this.resolveDriver();
    if (!driver) {
      return {
        ok: false,
        statusCode: 503,
        code: 'FIRESTORE_NOT_CONFIGURED',
        error: 'Cloud Firestore Admin SDK is not configured on the server.',
      };
    }
    try {
      const doc = await driver.getDocument(FIRESTORE_ROOT_COLLECTIONS[key], docId);
      return { ok: true, data: doc };
    } catch (err) {
      return { ok: false, ...mapFirestoreAdminError(err) };
    }
  }

  async readRootCollection(
    key: keyof typeof FIRESTORE_ROOT_COLLECTIONS
  ): Promise<FirestoreOperationResult<Array<{ id: string; data: Record<string, unknown> }>>> {
    const driver = this.resolveDriver();
    if (!driver) {
      return {
        ok: false,
        statusCode: 503,
        code: 'FIRESTORE_NOT_CONFIGURED',
        error: 'Cloud Firestore Admin SDK is not configured on the server.',
      };
    }
    try {
      const docs = await driver.listDocuments(FIRESTORE_ROOT_COLLECTIONS[key]);
      return { ok: true, data: docs };
    } catch (err) {
      return { ok: false, ...mapFirestoreAdminError(err) };
    }
  }

  async writeRootDocument(
    key: keyof typeof FIRESTORE_ROOT_COLLECTIONS,
    docId: string,
    payload: Record<string, unknown>,
    merge = true
  ): Promise<FirestoreOperationResult<void>> {
    const driver = this.resolveDriver();
    if (!driver) {
      return {
        ok: false,
        statusCode: 503,
        code: 'FIRESTORE_NOT_CONFIGURED',
        error: 'Cloud Firestore Admin SDK is not configured on the server.',
      };
    }
    try {
      await driver.setDocument(
        FIRESTORE_ROOT_COLLECTIONS[key],
        docId,
        sanitizeFirestorePayload(payload),
        { merge }
      );
      return { ok: true, data: undefined };
    } catch (err) {
      return { ok: false, ...mapFirestoreAdminError(err) };
    }
  }

  async readGymSubcollection(
    gymId: string,
    subcollection: keyof typeof FIRESTORE_GYM_SUBCOLLECTIONS
  ): Promise<FirestoreOperationResult<Array<{ id: string; data: Record<string, unknown> }>>> {
    const driver = this.resolveDriver();
    if (!driver) {
      return {
        ok: false,
        statusCode: 503,
        code: 'FIRESTORE_NOT_CONFIGURED',
        error: 'Cloud Firestore Admin SDK is not configured on the server.',
      };
    }
    try {
      const path = getGymSubcollectionPath(gymId, subcollection);
      const docs = await driver.listDocuments(path);
      return { ok: true, data: docs };
    } catch (err) {
      return { ok: false, ...mapFirestoreAdminError(err) };
    }
  }

  async writeGymSubdocument(
    gymId: string,
    subcollection: keyof typeof FIRESTORE_GYM_SUBCOLLECTIONS,
    docId: string,
    payload: Record<string, unknown>
  ): Promise<FirestoreOperationResult<void>> {
    const driver = this.resolveDriver();
    if (!driver) {
      return {
        ok: false,
        statusCode: 503,
        code: 'FIRESTORE_NOT_CONFIGURED',
        error: 'Cloud Firestore Admin SDK is not configured on the server.',
      };
    }
    try {
      const path = getGymSubcollectionPath(gymId, subcollection);
      await driver.setDocument(
        path,
        docId,
        sanitizeFirestorePayload({ ...payload, gymId }),
        { merge: true }
      );
      return { ok: true, data: undefined };
    } catch (err) {
      return { ok: false, ...mapFirestoreAdminError(err) };
    }
  }

  /**
   * Commits a set of document creates, updates, and deletes to Cloud Firestore.
   *
   * - Single-transaction fast path (`ops.length <= FIRESTORE_SINGLE_TX_MAX_OPS`):
   *   Runs ALL reads (`createOnly` existence checks) and ALL writes inside ONE single
   *   Firestore `runTransaction`. Zero partial commit is possible.
   * - Multi-chunk path (`ops.length > FIRESTORE_SINGLE_TX_MAX_OPS`):
   *   NEVER masquerades as a single atomic batch. Automatically delegates to
   *   `commitRecoverableOperation`, which tracks explicit `PENDING -> COMPLETED | FAILED`
   *   progress in `systemConfig/op_*`, supports idempotent retries, and surfaces
   *   `partialCommit: true` honestly if an intermediate chunk fails.
   */
  async commitAtomicOperations(
    ops: FirestoreWriteOp[],
    options?: {
      operationId?: string;
      idempotencyKey?: string;
      singleTxMaxOps?: number;
      maxOpsPerChunk?: number;
    }
  ): Promise<
    | {
        ok: true;
        data: {
          committedCount: number;
          mode: 'SINGLE_TRANSACTION' | 'SINGLE_BATCH' | 'RECOVERABLE_MULTI_BATCH';
          operationId?: string;
          idempotentReplay?: boolean;
        };
      }
    | ({
        ok: false;
        partialCommit?: boolean;
        operationId?: string;
        completedChunks?: number;
        totalChunks?: number;
      } & MappedFirestoreError)
  > {
    if (ops.length === 0) {
      return {
        ok: true,
        data: { committedCount: 0, mode: 'SINGLE_TRANSACTION' },
      };
    }

    const driver = this.resolveDriver();
    if (!driver) {
      return {
        ok: false,
        statusCode: 503,
        code: 'FIRESTORE_NOT_CONFIGURED',
        error: 'Cloud Firestore Admin SDK is not configured on the server.',
        partialCommit: false,
      };
    }

    const sanitizedOps: FirestoreWriteOp[] = ops.map((op) =>
      op.type === 'set'
        ? { ...op, data: sanitizeFirestorePayload(op.data) }
        : op
    );

    // Fail closed BEFORE starting any transaction if any document approaches Firestore's 1 MiB limit
    try {
      for (const op of sanitizedOps) {
        if (op.type === 'set') {
          assertSafeFirestoreDocumentSize(op.collectionPath, op.docId, op.data);
        }
      }
    } catch (err) {
      return {
        ok: false,
        statusCode: 413,
        code: 'FIRESTORE_DOCUMENT_TOO_LARGE',
        error:
          err instanceof Error
            ? err.message
            : 'Firestore document payload exceeded safe size limit.',
        partialCommit: false,
      };
    }

    const singleTxLimit = Math.min(
      FIRESTORE_SINGLE_TX_MAX_OPS,
      Math.max(1, options?.singleTxMaxOps ?? FIRESTORE_SINGLE_TX_MAX_OPS)
    );

    if (sanitizedOps.length > singleTxLimit) {
      return this.commitRecoverableOperation(sanitizedOps, {
        operationId: options?.operationId,
        idempotencyKey: options?.idempotencyKey,
        maxOpsPerChunk: options?.maxOpsPerChunk ?? Math.min(FIRESTORE_RECOVERABLE_CHUNK_SIZE, singleTxLimit),
      });
    }

    const hasPrecondition = sanitizedOps.some(
      (op) =>
        (op.type === 'set' && op.createOnly) || op.expectedVersion !== undefined
    );

    try {
      if (driver.runTransaction) {
        await driver.runTransaction(async (tx) => {
          // Firestore requires ALL reads in a transaction before ANY writes
          for (const op of sanitizedOps) {
            if (op.type === 'set' && op.createOnly) {
              const existing = await tx.getDocument(op.collectionPath, op.docId);
              if (existing !== null) {
                const conflictErr = new Error(
                  `Document already exists at ${op.collectionPath}/${op.docId}; refusing to overwrite existing record.`
                ) as Error & { code?: string };
                conflictErr.code = 'already-exists';
                throw conflictErr;
              }
            } else if (op.expectedVersion !== undefined) {
              const existing = await tx.getDocument(op.collectionPath, op.docId);
              assertExpectedVersionInTx(op, existing);
            }
          }
          for (const op of sanitizedOps) {
            if (op.type === 'delete') {
              tx.deleteDocument(op.collectionPath, op.docId);
            } else {
              tx.setDocument(op.collectionPath, op.docId, op.data, {
                merge: op.merge === true,
              });
            }
          }
        });
        return {
          ok: true,
          data: { committedCount: sanitizedOps.length, mode: 'SINGLE_TRANSACTION' },
        };
      }

      if (hasPrecondition) {
        for (const op of sanitizedOps) {
          if (op.type === 'set' && op.createOnly) {
            const existing = await driver.getDocument(op.collectionPath, op.docId);
            if (existing !== null) {
              return {
                ok: false,
                statusCode: 409,
                code: 'FIRESTORE_ERROR',
                error: `Document already exists at ${op.collectionPath}/${op.docId}; refusing to overwrite existing record.`,
                partialCommit: false,
              };
            }
          } else if (op.expectedVersion !== undefined) {
            const existing = await driver.getDocument(op.collectionPath, op.docId);
            assertExpectedVersionInTx(op, existing);
          }
        }
      }

      if (driver.commitBatch && sanitizedOps.length <= FIRESTORE_SINGLE_BATCH_MAX_OPS) {
        await driver.commitBatch(sanitizedOps);
        return {
          ok: true,
          data: { committedCount: sanitizedOps.length, mode: 'SINGLE_BATCH' },
        };
      }

      for (const op of sanitizedOps) {
        if (op.type === 'delete') {
          await driver.deleteDocument(op.collectionPath, op.docId);
        } else {
          await driver.setDocument(op.collectionPath, op.docId, op.data, {
            merge: op.merge === true,
          });
        }
      }

      return {
        ok: true,
        data: { committedCount: sanitizedOps.length, mode: 'SINGLE_BATCH' },
      };
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      if (code === 'stale-write-conflict') {
        return {
          ok: false,
          statusCode: 409,
          code: 'FIRESTORE_CONFLICT_STALE_WRITE',
          error:
            err instanceof Error
              ? err.message
              : 'Concurrent Firestore update detected. Please retry your request.',
          partialCommit: false,
        };
      }
      if (code === 'document-too-large') {
        return {
          ok: false,
          statusCode: 413,
          code: 'FIRESTORE_DOCUMENT_TOO_LARGE',
          error:
            err instanceof Error
              ? err.message
              : 'Firestore document payload exceeded safe size limit.',
          partialCommit: false,
        };
      }
      if (code === 'already-exists' || code === '6') {
        return {
          ok: false,
          statusCode: 409,
          code: 'FIRESTORE_ERROR',
          error:
            err instanceof Error
              ? err.message
              : 'Conflicting record already exists in Cloud Firestore.',
          partialCommit: false,
        };
      }
      if (code === 'aborted' || code === '10') {
        return {
          ok: false,
          statusCode: 409,
          code: 'FIRESTORE_ERROR',
          error:
            err instanceof Error
              ? `Firestore transaction contention: ${err.message}`
              : 'Firestore transaction aborted due to concurrent contention.',
          partialCommit: false,
        };
      }
      return { ok: false, ...mapFirestoreAdminError(err), partialCommit: false };
    }
  }

  /**
   * Explicit Recoverable Multi-Step Operation Protocol for workflows exceeding Firestore's
   * single-transaction write limit.
   *
   * Guarantees:
   * - Persists an authoritative operation ledger at `systemConfig/op_{hash}` with unique
   *   `operationId`, `idempotencyKey`, and explicit `PENDING` / `COMPLETED` / `FAILED` states.
   * - Replays with the same `idempotencyKey` return `idempotentReplay: true` when `COMPLETED`,
   *   or safely resume from `completedChunks` when `PENDING` (zero duplicate payments/invoices/activations).
   * - Each chunk advances `completedChunks` and writes its documents in ONE Firestore transaction.
   * - If chunk `k` fails after chunks `0..k-1` committed, returns `partialCommit: true` so callers
   *   NEVER falsely claim earlier chunks were rolled back.
   */
  async commitRecoverableOperation(
    ops: FirestoreWriteOp[],
    options?: {
      operationId?: string;
      idempotencyKey?: string;
      maxOpsPerChunk?: number;
    }
  ): Promise<
    | {
        ok: true;
        data: {
          committedCount: number;
          mode: 'RECOVERABLE_MULTI_BATCH';
          operationId: string;
          idempotentReplay: boolean;
        };
      }
    | ({
        ok: false;
        partialCommit: boolean;
        operationId: string;
        completedChunks: number;
        totalChunks: number;
      } & MappedFirestoreError)
  > {
    const driver = this.resolveDriver();
    const operationId =
      options?.operationId?.trim() || `op-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    const idempotencyKey = options?.idempotencyKey?.trim() || operationId;
    const opDocId = buildRecoverableOpDocId(idempotencyKey);

    if (!driver) {
      return {
        ok: false,
        statusCode: 503,
        code: 'FIRESTORE_NOT_CONFIGURED',
        error: 'Cloud Firestore Admin SDK is not configured on the server.',
        partialCommit: false,
        operationId,
        completedChunks: 0,
        totalChunks: 0,
      };
    }

    const sanitizedOps: FirestoreWriteOp[] = ops.map((op) =>
      op.type === 'set'
        ? { ...op, data: sanitizeFirestorePayload(op.data) }
        : op
    );
    const chunkSize = Math.min(
      FIRESTORE_RECOVERABLE_CHUNK_SIZE,
      Math.max(1, options?.maxOpsPerChunk ?? FIRESTORE_RECOVERABLE_CHUNK_SIZE)
    );
    const chunks: RecoverableOperationChunk[] = [];
    for (let i = 0; i < sanitizedOps.length; i += chunkSize) {
      chunks.push({
        index: chunks.length,
        ops: sanitizedOps.slice(i, i + chunkSize),
      });
    }
    const totalChunks = chunks.length;
    const chunkDocIds = chunks.map((c) => `${opDocId}_c${c.index}`);
    const nowIso = new Date().toISOString();

    // Validate chunk payload document sizes BEFORE registering the ledger
    try {
      for (let i = 0; i < chunks.length; i += 1) {
        assertSafeFirestoreDocumentSize(
          FIRESTORE_ROOT_COLLECTIONS.systemConfig,
          chunkDocIds[i],
          {
            operationId,
            idempotencyKey,
            chunkIndex: chunks[i].index,
            ops: chunks[i].ops,
          }
        );
      }
    } catch (err) {
      return {
        ok: false,
        statusCode: 413,
        code: 'FIRESTORE_DOCUMENT_TOO_LARGE',
        error:
          err instanceof Error
            ? err.message
            : 'Recoverable chunk payload exceeded safe Firestore document size.',
        partialCommit: false,
        operationId,
        completedChunks: 0,
        totalChunks,
      };
    }

    let activeRecord: RecoverableOperationRecord;
    try {
      // Phase 1: Transactionally register lightweight PENDING ledger + partitioned chunk docs
      const fresh: RecoverableOperationRecord = {
        operationId,
        idempotencyKey,
        state: 'PENDING',
        totalChunks,
        completedChunks: 0,
        totalOps: sanitizedOps.length,
        createdAt: nowIso,
        updatedAt: nowIso,
        lastError: null,
        chunkDocIds,
      };

      const initResult = driver.runTransaction
        ? await driver.runTransaction(async (tx) => {
            const existingRaw = await tx.getDocument(
              FIRESTORE_ROOT_COLLECTIONS.systemConfig,
              opDocId
            );
            if (existingRaw) {
              const existing = existingRaw as unknown as RecoverableOperationRecord;
              return { kind: 'EXISTING' as const, record: existing };
            }
            for (let i = 0; i < chunks.length; i += 1) {
              tx.setDocument(
                FIRESTORE_ROOT_COLLECTIONS.systemConfig,
                chunkDocIds[i],
                sanitizeFirestorePayload({
                  operationId,
                  idempotencyKey,
                  chunkIndex: chunks[i].index,
                  ops: chunks[i].ops,
                }),
                { merge: false }
              );
            }
            tx.setDocument(
              FIRESTORE_ROOT_COLLECTIONS.systemConfig,
              opDocId,
              sanitizeFirestorePayload(fresh as unknown as Record<string, unknown>),
              { merge: false }
            );
            return { kind: 'CREATED' as const, record: fresh };
          })
        : await (async () => {
            const existingRaw = await driver.getDocument(
              FIRESTORE_ROOT_COLLECTIONS.systemConfig,
              opDocId
            );
            if (existingRaw) {
              return {
                kind: 'EXISTING' as const,
                record: existingRaw as unknown as RecoverableOperationRecord,
              };
            }
            for (let i = 0; i < chunks.length; i += 1) {
              await driver.setDocument(
                FIRESTORE_ROOT_COLLECTIONS.systemConfig,
                chunkDocIds[i],
                sanitizeFirestorePayload({
                  operationId,
                  idempotencyKey,
                  chunkIndex: chunks[i].index,
                  ops: chunks[i].ops,
                }),
                { merge: false }
              );
            }
            await driver.setDocument(
              FIRESTORE_ROOT_COLLECTIONS.systemConfig,
              opDocId,
              sanitizeFirestorePayload(fresh as unknown as Record<string, unknown>),
              { merge: false }
            );
            return { kind: 'CREATED' as const, record: fresh };
          })();

      activeRecord = initResult.record;
      const safeActiveOpId =
        activeRecord &&
        typeof activeRecord.operationId === 'string' &&
        activeRecord.operationId.trim().length > 0
          ? activeRecord.operationId.trim()
          : operationId;
      const safeCompleted =
        activeRecord &&
        typeof activeRecord.completedChunks === 'number' &&
        Number.isInteger(activeRecord.completedChunks) &&
        activeRecord.completedChunks >= 0
          ? activeRecord.completedChunks
          : 0;
      const safeTotal =
        activeRecord &&
        typeof activeRecord.totalChunks === 'number' &&
        Number.isInteger(activeRecord.totalChunks) &&
        activeRecord.totalChunks > 0
          ? activeRecord.totalChunks
          : totalChunks;

      if (activeRecord?.state === 'COMPLETED') {
        const completedValidation = this.validateRecoverableLedgerStructure(
          activeRecord,
          opDocId
        );
        if (!completedValidation.ok) {
          return {
            ok: false,
            statusCode: 409,
            code: 'FIRESTORE_ERROR',
            error: `Recoverable operation ${safeActiveOpId} has a corrupted COMPLETED ledger (${completedValidation.error}) and cannot return idempotent success.`,
            partialCommit: true,
            operationId: safeActiveOpId,
            completedChunks: safeCompleted,
            totalChunks: safeTotal,
          };
        }
        return {
          ok: true,
          data: {
            committedCount: activeRecord.totalOps,
            mode: 'RECOVERABLE_MULTI_BATCH',
            operationId: activeRecord.operationId,
            idempotentReplay: true,
          },
        };
      }

      if (activeRecord?.state === 'FAILED') {
        const cleanZeroCommit = await this.isCleanZeroCommitFailedLedgerAsync(
          driver,
          activeRecord,
          opDocId
        );
        return {
          ok: false,
          statusCode: 409,
          code: 'FIRESTORE_ERROR',
          error: `Recoverable operation ${safeActiveOpId} previously terminated in FAILED state: ${
            typeof activeRecord.lastError === 'string' && activeRecord.lastError.trim()
              ? activeRecord.lastError
              : 'unknown error'
          }.`,
          partialCommit: !cleanZeroCommit,
          operationId: safeActiveOpId,
          completedChunks: safeCompleted,
          totalChunks: safeTotal,
        };
      }

      if (activeRecord?.state !== 'PENDING') {
        return {
          ok: false,
          statusCode: 500,
          code: 'FIRESTORE_ERROR',
          error: `Recoverable operation ${safeActiveOpId} has unrecognized ledger state (${String(
            activeRecord?.state
          )}) and cannot be executed.`,
          partialCommit: true,
          operationId: safeActiveOpId,
          completedChunks: safeCompleted,
          totalChunks: safeTotal,
        };
      }
    } catch (err) {
      return {
        ok: false,
        ...mapFirestoreAdminError(err),
        partialCommit: false,
        operationId,
        completedChunks: 0,
        totalChunks,
      };
    }

    return this.executePendingRecoverableRecord(driver, opDocId, activeRecord);
  }

  private isValidFirestoreWriteOp(op: unknown): op is FirestoreWriteOp {
    if (!op || typeof op !== 'object' || Array.isArray(op)) {
      return false;
    }
    const candidate = op as Record<string, unknown>;
    if (
      typeof candidate.collectionPath !== 'string' ||
      candidate.collectionPath.length === 0 ||
      candidate.collectionPath !== candidate.collectionPath.trim()
    ) {
      return false;
    }
    if (
      typeof candidate.docId !== 'string' ||
      candidate.docId.length === 0 ||
      candidate.docId !== candidate.docId.trim() ||
      candidate.docId.includes('/') ||
      candidate.docId.includes('\\') ||
      candidate.docId === '.' ||
      candidate.docId === '..'
    ) {
      return false;
    }
    if (candidate.type === 'delete') {
      return true;
    }
    if (candidate.type === 'set') {
      return (
        candidate.data !== null &&
        typeof candidate.data === 'object' &&
        !Array.isArray(candidate.data)
      );
    }
    return false;
  }

  private isValidChunkDocId(id: unknown): id is string {
    return (
      typeof id === 'string' &&
      id.length > 0 &&
      id === id.trim() &&
      !id.includes('/') &&
      !id.includes('\\') &&
      id !== '.' &&
      id !== '..'
    );
  }

  private validateReferencedChunkPayload(
    chunkDoc: Record<string, unknown> | null,
    record: RecoverableOperationRecord,
    chunkIdx: number,
    chunkDocId: string
  ): { ok: true; ops: FirestoreWriteOp[] } | { ok: false; error: string } {
    if (!chunkDoc || typeof chunkDoc !== 'object' || Array.isArray(chunkDoc)) {
      return {
        ok: false,
        error: `Partitioned recoverable chunk document ${chunkDocId} is missing or malformed.`,
      };
    }
    if (!Array.isArray(chunkDoc.ops) || chunkDoc.ops.length === 0) {
      return {
        ok: false,
        error: `Partitioned recoverable chunk document ${chunkDocId} has missing or empty ops array.`,
      };
    }
    if (!chunkDoc.ops.every((op) => this.isValidFirestoreWriteOp(op))) {
      return {
        ok: false,
        error: `Partitioned recoverable chunk document ${chunkDocId} contains invalid write operations.`,
      };
    }
    if ('operationId' in chunkDoc) {
      if (
        typeof chunkDoc.operationId !== 'string' ||
        chunkDoc.operationId !== record.operationId
      ) {
        return {
          ok: false,
          error: `Partitioned recoverable chunk document ${chunkDocId} operationId does not match parent ledger ${record.operationId}.`,
        };
      }
    }
    if ('chunkIndex' in chunkDoc) {
      if (
        typeof chunkDoc.chunkIndex !== 'number' ||
        !Number.isInteger(chunkDoc.chunkIndex) ||
        chunkDoc.chunkIndex !== chunkIdx
      ) {
        return {
          ok: false,
          error: `Partitioned recoverable chunk document ${chunkDocId} chunkIndex does not match expected index ${chunkIdx}.`,
        };
      }
    }
    if (
      'idempotencyKey' in chunkDoc &&
      typeof record.idempotencyKey === 'string' &&
      record.idempotencyKey.length > 0
    ) {
      if (
        typeof chunkDoc.idempotencyKey !== 'string' ||
        chunkDoc.idempotencyKey !== record.idempotencyKey
      ) {
        return {
          ok: false,
          error: `Partitioned recoverable chunk document ${chunkDocId} idempotencyKey does not match parent ledger.`,
        };
      }
    }
    return { ok: true, ops: chunkDoc.ops as FirestoreWriteOp[] };
  }

  private validateInlineChunkEntry(
    entry: unknown,
    record: RecoverableOperationRecord,
    chunkIdx: number
  ): { ok: true; ops: FirestoreWriteOp[] } | { ok: false; error: string } {
    if (Array.isArray(entry)) {
      if (entry.length === 0 || !entry.every((op) => this.isValidFirestoreWriteOp(op))) {
        return {
          ok: false,
          error: `Inline recoverable chunk ${chunkIdx} for operation ${record.operationId} has empty or invalid ops.`,
        };
      }
      return { ok: true, ops: entry as FirestoreWriteOp[] };
    }
    if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>;
      if ('index' in obj) {
        if (
          typeof obj.index !== 'number' ||
          !Number.isInteger(obj.index) ||
          obj.index !== chunkIdx
        ) {
          return {
            ok: false,
            error: `Inline recoverable chunk ${chunkIdx} for operation ${record.operationId} has mismatched chunk index.`,
          };
        }
      }
      if (!Array.isArray(obj.ops) || obj.ops.length === 0) {
        return {
          ok: false,
          error: `Inline recoverable chunk ${chunkIdx} for operation ${record.operationId} has missing or empty ops array.`,
        };
      }
      if (!obj.ops.every((op) => this.isValidFirestoreWriteOp(op))) {
        return {
          ok: false,
          error: `Inline recoverable chunk ${chunkIdx} for operation ${record.operationId} contains invalid write operations.`,
        };
      }
      return { ok: true, ops: obj.ops as FirestoreWriteOp[] };
    }
    return {
      ok: false,
      error: `Inline recoverable chunk ${chunkIdx} for operation ${record.operationId} is malformed.`,
    };
  }

  private hasMalformedUncertaintyMetadata(obj: Record<string, unknown>): boolean {
    if (
      obj.zeroCommitVerified !== undefined &&
      typeof obj.zeroCommitVerified !== 'boolean'
    ) {
      return true;
    }
    if (
      obj.partialWriteSuspected !== undefined &&
      typeof obj.partialWriteSuspected !== 'boolean'
    ) {
      return true;
    }
    if (
      obj.chunkWriteAttempted !== undefined &&
      typeof obj.chunkWriteAttempted !== 'boolean'
    ) {
      return true;
    }
    if (
      obj.unverifiedChunkWrites !== undefined &&
      (typeof obj.unverifiedChunkWrites !== 'number' ||
        !Number.isInteger(obj.unverifiedChunkWrites) ||
        obj.unverifiedChunkWrites < 0)
    ) {
      return true;
    }
    return false;
  }

  private hasPartialWriteUncertainty(obj: Record<string, unknown>): boolean {
    if (this.hasMalformedUncertaintyMetadata(obj)) {
      return true;
    }
    if (obj.partialWriteSuspected === true) {
      return true;
    }
    if (obj.zeroCommitVerified === false) {
      return true;
    }
    if (obj.chunkWriteAttempted === true) {
      return true;
    }
    if (
      typeof obj.unverifiedChunkWrites === 'number' &&
      Number.isInteger(obj.unverifiedChunkWrites) &&
      obj.unverifiedChunkWrites > 0
    ) {
      return true;
    }
    return false;
  }

  private validateRecoverableLedgerStructure(
    raw: unknown,
    opDocId: string
  ):
    | {
        ok: true;
        record: RecoverableOperationRecord;
        chunkMode: 'PARTITIONED' | 'INLINE';
      }
    | {
        ok: false;
        error: string;
        safeOpId: string;
        completedChunks: number;
        totalChunks: number;
        partialCommit: boolean;
      } {
    const fallbackOpId =
      raw &&
      typeof raw === 'object' &&
      !Array.isArray(raw) &&
      typeof (raw as Record<string, unknown>).operationId === 'string' &&
      ((raw as Record<string, unknown>).operationId as string).trim().length > 0
        ? ((raw as Record<string, unknown>).operationId as string).trim()
        : opDocId;

    const extractSafeMeta = (obj: Record<string, unknown> | null) => {
      const rawDone = obj?.completedChunks;
      const doneValid =
        typeof rawDone === 'number' && Number.isInteger(rawDone) && rawDone >= 0;
      const rawTotal = obj?.totalChunks;
      const totalValid =
        typeof rawTotal === 'number' && Number.isInteger(rawTotal) && rawTotal > 0;
      const suspected = obj ? this.hasPartialWriteUncertainty(obj) : true;
      return {
        completedChunks: doneValid ? (rawDone as number) : 0,
        totalChunks: totalValid ? (rawTotal as number) : 0,
        partialCommit:
          suspected ||
          (typeof rawDone === 'number' && Number.isFinite(rawDone) && rawDone > 0) ||
          !doneValid,
      };
    };

    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return {
        ok: false,
        error: `Recoverable operation ${fallbackOpId} has a malformed ledger object.`,
        safeOpId: fallbackOpId,
        completedChunks: 0,
        totalChunks: 0,
        partialCommit: true,
      };
    }

    const rec = raw as Record<string, unknown>;
    const meta = extractSafeMeta(rec);

    if (this.hasMalformedUncertaintyMetadata(rec)) {
      return {
        ok: false,
        error: `Recoverable operation ${fallbackOpId} has malformed partial-write uncertainty metadata.`,
        safeOpId: fallbackOpId,
        ...meta,
        partialCommit: true,
      };
    }

    if (
      typeof rec.operationId !== 'string' ||
      rec.operationId.length === 0 ||
      rec.operationId !== rec.operationId.trim()
    ) {
      return {
        ok: false,
        error: `Recoverable operation ${fallbackOpId} has missing or invalid operationId.`,
        safeOpId: fallbackOpId,
        ...meta,
      };
    }

    const state = rec.state;
    if (state !== 'PENDING' && state !== 'COMPLETED' && state !== 'FAILED') {
      return {
        ok: false,
        error: `Recoverable operation ${fallbackOpId} has unrecognized ledger state.`,
        safeOpId: fallbackOpId,
        ...meta,
      };
    }

    if (
      typeof rec.totalChunks !== 'number' ||
      !Number.isInteger(rec.totalChunks) ||
      rec.totalChunks <= 0
    ) {
      return {
        ok: false,
        error: `Recoverable operation ${fallbackOpId} has invalid totalChunks metadata.`,
        safeOpId: fallbackOpId,
        ...meta,
      };
    }

    if (
      typeof rec.completedChunks !== 'number' ||
      !Number.isInteger(rec.completedChunks) ||
      rec.completedChunks < 0 ||
      rec.completedChunks > rec.totalChunks
    ) {
      return {
        ok: false,
        error: `Recoverable operation ${fallbackOpId} has invalid or out-of-range completedChunks metadata.`,
        safeOpId: fallbackOpId,
        ...meta,
      };
    }

    if (
      typeof rec.totalOps !== 'number' ||
      !Number.isInteger(rec.totalOps) ||
      rec.totalOps <= 0
    ) {
      return {
        ok: false,
        error: `Recoverable operation ${fallbackOpId} has invalid totalOps metadata.`,
        safeOpId: fallbackOpId,
        ...meta,
      };
    }

    if (state === 'PENDING' && rec.completedChunks >= rec.totalChunks) {
      return {
        ok: false,
        error: `Pending recoverable operation ${fallbackOpId} has completedChunks >= totalChunks.`,
        safeOpId: fallbackOpId,
        ...meta,
      };
    }

    // Completed-ledger invariant (M-4 / M-NEW-1 / L-NEW-3):
    // A COMPLETED ledger is valid ONLY when completedChunks === totalChunks and NO partial-write
    // uncertainty flags are present. Validation relies solely on immutable header evidence and
    // syntactically valid unique chunkDocIds (below), remaining valid even if completed chunk
    // documents are later archived/deleted manually.
    if (state === 'COMPLETED') {
      if (
        rec.completedChunks !== rec.totalChunks ||
        this.hasPartialWriteUncertainty(rec)
      ) {
        return {
          ok: false,
          error: `Completed recoverable operation ${fallbackOpId} has inconsistent progress or partial-write uncertainty metadata.`,
          safeOpId: fallbackOpId,
          ...meta,
          partialCommit: true,
        };
      }
    }

    const hasChunkDocIdsField =
      rec.chunkDocIds !== undefined && rec.chunkDocIds !== null;
    const hasInlineChunksField = rec.chunks !== undefined && rec.chunks !== null;

    if (hasChunkDocIdsField && hasInlineChunksField) {
      return {
        ok: false,
        error: `Recoverable operation ${fallbackOpId} has conflicting chunkDocIds and inline chunks metadata.`,
        safeOpId: fallbackOpId,
        ...meta,
      };
    }

    if (!hasChunkDocIdsField && !hasInlineChunksField) {
      return {
        ok: false,
        error: `Recoverable operation ${fallbackOpId} has no valid chunk definitions.`,
        safeOpId: fallbackOpId,
        ...meta,
      };
    }

    const typedRecord = rec as unknown as RecoverableOperationRecord;

    if (hasChunkDocIdsField) {
      if (!Array.isArray(rec.chunkDocIds) || rec.chunkDocIds.length === 0) {
        return {
          ok: false,
          error: `Recoverable operation ${fallbackOpId} has invalid chunkDocIds list.`,
          safeOpId: fallbackOpId,
          ...meta,
        };
      }
      if (rec.chunkDocIds.length !== rec.totalChunks) {
        return {
          ok: false,
          error: `Recoverable operation ${fallbackOpId} has totalChunks mismatch with chunkDocIds length.`,
          safeOpId: fallbackOpId,
          ...meta,
        };
      }
      const seen = new Set<string>();
      for (const id of rec.chunkDocIds) {
        if (!this.isValidChunkDocId(id)) {
          return {
            ok: false,
            error: `Recoverable operation ${fallbackOpId} has malformed, untrimmed, or slash-containing chunkDocIds entry.`,
            safeOpId: fallbackOpId,
            ...meta,
          };
        }
        if (seen.has(id)) {
          return {
            ok: false,
            error: `Recoverable operation ${fallbackOpId} contains duplicate chunkDocIds entry (${id}).`,
            safeOpId: fallbackOpId,
            ...meta,
          };
        }
        seen.add(id);
      }
      return { ok: true, record: typedRecord, chunkMode: 'PARTITIONED' };
    }

    // Inline chunks mode
    if (!Array.isArray(rec.chunks) || rec.chunks.length === 0) {
      return {
        ok: false,
        error: `Recoverable operation ${fallbackOpId} has invalid inline chunks list.`,
        safeOpId: fallbackOpId,
        ...meta,
      };
    }
    if (rec.chunks.length !== rec.totalChunks) {
      return {
        ok: false,
        error: `Recoverable operation ${fallbackOpId} has totalChunks mismatch with inline chunks length.`,
        safeOpId: fallbackOpId,
        ...meta,
      };
    }
    for (let idx = 0; idx < rec.chunks.length; idx += 1) {
      const check = this.validateInlineChunkEntry(rec.chunks[idx], typedRecord, idx);
      if (!check.ok) {
        return {
          ok: false,
          error: check.error,
          safeOpId: fallbackOpId,
          ...meta,
        };
      }
    }
    return { ok: true, record: typedRecord, chunkMode: 'INLINE' };
  }

  private isCleanZeroCommitFailedLedgerFromMap(
    raw: unknown,
    opDocId: string,
    configDocMap: Map<string, Record<string, unknown>>
  ): boolean {
    const validation = this.validateRecoverableLedgerStructure(raw, opDocId);
    if (!validation.ok) return false;
    const rec = validation.record;
    if (rec.state !== 'FAILED') return false;
    if (rec.completedChunks !== 0) return false;
    if (typeof rec.lastError !== 'string' || rec.lastError.trim().length === 0) {
      return false;
    }
    if (
      typeof rec.createdAt !== 'string' ||
      rec.createdAt.trim().length === 0 ||
      typeof rec.updatedAt !== 'string' ||
      rec.updatedAt.trim().length === 0
    ) {
      return false;
    }
    // M-NEW-2: Require explicit positive zero-commit verification (`zeroCommitVerified === true`).
    // Missing/undefined or false `zeroCommitVerified`, or any suspected/attempted/unverified write
    // evidence, MUST be quarantined and never treated as a clean zero-commit failure.
    if (rec.zeroCommitVerified !== true) return false;
    if (rec.partialWriteSuspected === true) return false;
    if (rec.chunkWriteAttempted === true) return false;
    if (
      rec.unverifiedChunkWrites !== undefined &&
      (typeof rec.unverifiedChunkWrites !== 'number' ||
        !Number.isInteger(rec.unverifiedChunkWrites) ||
        rec.unverifiedChunkWrites !== 0)
    ) {
      return false;
    }
    if (validation.chunkMode === 'PARTITIONED' && Array.isArray(rec.chunkDocIds)) {
      for (let idx = 0; idx < rec.chunkDocIds.length; idx += 1) {
        const chunkDocId = rec.chunkDocIds[idx];
        const chunkDoc = configDocMap.get(chunkDocId) ?? null;
        const check = this.validateReferencedChunkPayload(
          chunkDoc,
          rec,
          idx,
          chunkDocId
        );
        if (!check.ok) return false;
      }
    }
    return true;
  }

  private async isCleanZeroCommitFailedLedgerAsync(
    driver: FirestoreCollectionDriver,
    raw: unknown,
    opDocId: string
  ): Promise<boolean> {
    const validation = this.validateRecoverableLedgerStructure(raw, opDocId);
    if (!validation.ok) return false;
    const rec = validation.record;
    if (rec.state !== 'FAILED') return false;
    if (rec.completedChunks !== 0) return false;
    if (typeof rec.lastError !== 'string' || rec.lastError.trim().length === 0) {
      return false;
    }
    if (
      typeof rec.createdAt !== 'string' ||
      rec.createdAt.trim().length === 0 ||
      typeof rec.updatedAt !== 'string' ||
      rec.updatedAt.trim().length === 0
    ) {
      return false;
    }
    // M-NEW-2: Require explicit positive zero-commit verification (`zeroCommitVerified === true`).
    if (rec.zeroCommitVerified !== true) return false;
    if (rec.partialWriteSuspected === true) return false;
    if (rec.chunkWriteAttempted === true) return false;
    if (
      rec.unverifiedChunkWrites !== undefined &&
      (typeof rec.unverifiedChunkWrites !== 'number' ||
        !Number.isInteger(rec.unverifiedChunkWrites) ||
        rec.unverifiedChunkWrites !== 0)
    ) {
      return false;
    }
    if (validation.chunkMode === 'PARTITIONED' && Array.isArray(rec.chunkDocIds)) {
      for (let idx = 0; idx < rec.chunkDocIds.length; idx += 1) {
        const chunkDocId = rec.chunkDocIds[idx];
        const chunkDoc = await driver.getDocument(
          FIRESTORE_ROOT_COLLECTIONS.systemConfig,
          chunkDocId
        );
        const check = this.validateReferencedChunkPayload(
          chunkDoc,
          rec,
          idx,
          chunkDocId
        );
        if (!check.ok) return false;
      }
    }
    return true;
  }

  private isPendingLedgerQuarantinedFromMap(
    raw: unknown,
    opDocId: string,
    configDocMap: Map<string, Record<string, unknown>>
  ): boolean {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return true;
    }
    const rawObj = raw as Record<string, unknown>;
    if (this.hasPartialWriteUncertainty(rawObj)) {
      return true;
    }
    const validation = this.validateRecoverableLedgerStructure(raw, opDocId);
    if (!validation.ok) {
      return true;
    }
    const rec = validation.record;
    if (validation.chunkMode === 'PARTITIONED' && Array.isArray(rec.chunkDocIds)) {
      for (let idx = rec.completedChunks; idx < rec.totalChunks; idx += 1) {
        const chunkDocId = rec.chunkDocIds[idx];
        const chunkDoc = configDocMap.get(chunkDocId) ?? null;
        const check = this.validateReferencedChunkPayload(
          chunkDoc,
          rec,
          idx,
          chunkDocId
        );
        if (!check.ok) {
          return true;
        }
      }
    }
    return false;
  }

  private async loadRecoverableChunkOps(
    driver: FirestoreCollectionDriver,
    record: RecoverableOperationRecord,
    chunkIdx: number
  ): Promise<FirestoreWriteOp[]> {
    const hasPartitioned =
      record.chunkDocIds !== undefined && record.chunkDocIds !== null;
    const hasInline = record.chunks !== undefined && record.chunks !== null;
    if (hasPartitioned && hasInline) {
      throw new Error(
        `Recoverable operation ${record.operationId} has conflicting chunkDocIds and inline chunks metadata.`
      );
    }
    if (Array.isArray(record.chunkDocIds) && record.chunkDocIds[chunkIdx] !== undefined) {
      const chunkDocId = record.chunkDocIds[chunkIdx];
      if (!this.isValidChunkDocId(chunkDocId)) {
        throw new Error(
          `Recoverable operation ${record.operationId} has invalid chunkDocId at index ${chunkIdx}.`
        );
      }
      const chunkDoc = await driver.getDocument(
        FIRESTORE_ROOT_COLLECTIONS.systemConfig,
        chunkDocId
      );
      const check = this.validateReferencedChunkPayload(
        chunkDoc,
        record,
        chunkIdx,
        chunkDocId
      );
      if (!check.ok) {
        throw new Error(check.error);
      }
      return check.ops;
    }
    if (Array.isArray(record.chunks) && record.chunks[chunkIdx] !== undefined) {
      const check = this.validateInlineChunkEntry(
        record.chunks[chunkIdx],
        record,
        chunkIdx
      );
      if (!check.ok) {
        throw new Error(check.error);
      }
      return check.ops;
    }
    throw new Error(
      `Recoverable operation ${record.operationId} has no chunk definition for index ${chunkIdx}.`
    );
  }

  private async executePendingRecoverableRecord(
    driver: FirestoreCollectionDriver,
    opDocId: string,
    record: RecoverableOperationRecord
  ): Promise<
    | {
        ok: true;
        data: {
          committedCount: number;
          mode: 'RECOVERABLE_MULTI_BATCH';
          operationId: string;
          idempotentReplay: boolean;
        };
      }
    | ({
        ok: false;
        partialCommit: boolean;
        operationId: string;
        completedChunks: number;
        totalChunks: number;
      } & MappedFirestoreError)
  > {
    const structure = this.validateRecoverableLedgerStructure(record, opDocId);
    if (!structure.ok) {
      return {
        ok: false,
        statusCode: 500,
        code: 'FIRESTORE_ERROR',
        error: structure.error,
        partialCommit: structure.partialCommit,
        operationId: structure.safeOpId,
        completedChunks: structure.completedChunks,
        totalChunks: structure.totalChunks,
      };
    }

    const validatedRecord = structure.record;
    const safeOpId = validatedRecord.operationId;
    const totalChunks = validatedRecord.totalChunks;

    if (validatedRecord.state !== 'PENDING') {
      return {
        ok: false,
        statusCode: 500,
        code: 'FIRESTORE_ERROR',
        error: `Recoverable operation ${safeOpId} cannot be executed because its ledger state is ${validatedRecord.state}, expected PENDING.`,
        partialCommit:
          validatedRecord.completedChunks > 0 ||
          this.hasPartialWriteUncertainty(
            validatedRecord as unknown as Record<string, unknown>
          ),
        operationId: safeOpId,
        completedChunks: validatedRecord.completedChunks,
        totalChunks,
      };
    }

    // M-NEW-1: Independently reject any PENDING ledger carrying partial-write uncertainty
    // metadata so it is never automatically replayed or promoted into a self-quarantined COMPLETED ledger.
    if (
      this.hasPartialWriteUncertainty(
        validatedRecord as unknown as Record<string, unknown>
      )
    ) {
      return {
        ok: false,
        statusCode: 409,
        code: 'FIRESTORE_ERROR',
        error: `Pending recoverable operation ${safeOpId} carries partial-write uncertainty evidence and is quarantined for manual operator resolution.`,
        partialCommit: true,
        operationId: safeOpId,
        completedChunks: validatedRecord.completedChunks,
        totalChunks,
      };
    }

    let completedChunks = validatedRecord.completedChunks;

    // Pre-load and validate ALL remaining chunks BEFORE executing ANY target-collection write (M-1 / L-3)
    const preloadedChunkOps = new Map<number, FirestoreWriteOp[]>();
    for (let chunkIdx = completedChunks; chunkIdx < totalChunks; chunkIdx += 1) {
      try {
        const opsForChunk = await this.loadRecoverableChunkOps(
          driver,
          validatedRecord,
          chunkIdx
        );
        preloadedChunkOps.set(chunkIdx, opsForChunk);
      } catch (err) {
        return {
          ok: false,
          ...mapFirestoreAdminError(err),
          partialCommit:
            completedChunks > 0 ||
            this.hasPartialWriteUncertainty(
              validatedRecord as unknown as Record<string, unknown>
            ),
          operationId: safeOpId,
          completedChunks,
          totalChunks,
        };
      }
    }

    let executedIterations = 0;
    let finalPersistedCompleted = false;

    for (let chunkIdx = completedChunks; chunkIdx < totalChunks; chunkIdx += 1) {
      executedIterations += 1;
      const isFinalChunk = chunkIdx + 1 === totalChunks;
      const stepTime = new Date().toISOString();
      const chunkOps = preloadedChunkOps.get(chunkIdx)!;
      let nonTxIntentMarkerPersisted = false;
      let nonTxChunkOpsWritten = false;

      try {
        if (driver.runTransaction) {
          const txResult = await driver.runTransaction(async (tx) => {
            const liveRaw = await tx.getDocument(
              FIRESTORE_ROOT_COLLECTIONS.systemConfig,
              opDocId
            );
            if (!liveRaw || typeof liveRaw !== 'object' || Array.isArray(liveRaw)) {
              const err = new Error(
                `Recoverable operation ledger ${opDocId} missing or malformed during execution.`
              ) as Error & { code?: string };
              err.code = 'invalid-ledger-state';
              throw err;
            }
            const live = liveRaw as unknown as RecoverableOperationRecord;
            const liveState = live.state;
            if (
              liveState !== 'PENDING' &&
              liveState !== 'COMPLETED' &&
              liveState !== 'FAILED'
            ) {
              const err = new Error(
                `Recoverable operation ${safeOpId} has unrecognized live ledger state (${String(
                  liveState
                )}).`
              ) as Error & { code?: string };
              err.code = 'invalid-ledger-state';
              throw err;
            }

            if (
              typeof live.totalChunks !== 'number' ||
              !Number.isInteger(live.totalChunks) ||
              live.totalChunks !== totalChunks
            ) {
              const err = new Error(
                `Recoverable operation ${safeOpId} live totalChunks (${String(
                  live.totalChunks
                )}) is malformed or mismatched.`
              ) as Error & { code?: string };
              err.code = 'invalid-ledger-state';
              throw err;
            }

            if (
              typeof live.completedChunks !== 'number' ||
              !Number.isInteger(live.completedChunks) ||
              live.completedChunks < 0 ||
              live.completedChunks > totalChunks
            ) {
              const err = new Error(
                `Recoverable operation ${safeOpId} live completedChunks (${String(
                  live.completedChunks
                )}) is malformed or out of range.`
              ) as Error & { code?: string };
              err.code = 'invalid-ledger-state';
              throw err;
            }

            if (liveState === 'FAILED') {
              const err = new Error(
                `Recoverable operation ${safeOpId} is already in FAILED state.`
              ) as Error & { code?: string };
              err.code = 'already-exists';
              throw err;
            }

            if (liveState === 'COMPLETED') {
              if (
                live.completedChunks !== totalChunks ||
                this.hasPartialWriteUncertainty(
                  live as unknown as Record<string, unknown>
                )
              ) {
                const err = new Error(
                  `Recoverable operation ${safeOpId} live COMPLETED ledger has inconsistent completedChunks or partial-write uncertainty metadata (${live.completedChunks}/${totalChunks}).`
                ) as Error & { code?: string };
                err.code = 'invalid-ledger-state';
                throw err;
              }
              return {
                persistedCompleted: true,
                nextCompleted: totalChunks,
              };
            }

            // liveState === 'PENDING'
            if (
              live.completedChunks >= totalChunks ||
              this.hasPartialWriteUncertainty(
                live as unknown as Record<string, unknown>
              )
            ) {
              const err = new Error(
                `Recoverable operation ${safeOpId} live PENDING ledger is quarantined or has invalid progress (${live.completedChunks}/${totalChunks}).`
              ) as Error & { code?: string };
              err.code = 'invalid-ledger-state';
              throw err;
            }

            if (live.completedChunks > chunkIdx) {
              // Chunk was validly committed earlier by a concurrent recovery worker
              // (guaranteed strictly < totalChunks, so never skips final chunk without COMPLETED state)
              return {
                persistedCompleted: false,
                nextCompleted: chunkIdx + 1,
              };
            }

            // Read all createOnly & expectedVersion docs BEFORE writes
            for (const op of chunkOps) {
              if (op.type === 'set' && op.createOnly) {
                const existing = await tx.getDocument(op.collectionPath, op.docId);
                if (existing !== null) {
                  const conflictErr = new Error(
                    `Document already exists at ${op.collectionPath}/${op.docId}; refusing to overwrite existing record.`
                  ) as Error & { code?: string };
                  conflictErr.code = 'already-exists';
                  throw conflictErr;
                }
              } else if (op.expectedVersion !== undefined) {
                const existing = await tx.getDocument(op.collectionPath, op.docId);
                assertExpectedVersionInTx(op, existing);
              }
            }

            for (const op of chunkOps) {
              if (op.type === 'delete') {
                tx.deleteDocument(op.collectionPath, op.docId);
              } else {
                tx.setDocument(op.collectionPath, op.docId, op.data, {
                  merge: op.merge === true,
                });
              }
            }

            const updatedLedger: RecoverableOperationRecord = {
              ...live,
              completedChunks: chunkIdx + 1,
              state: isFinalChunk ? 'COMPLETED' : 'PENDING',
              updatedAt: stepTime,
              lastError: null,
            };
            tx.setDocument(
              FIRESTORE_ROOT_COLLECTIONS.systemConfig,
              opDocId,
              sanitizeFirestorePayload(
                updatedLedger as unknown as Record<string, unknown>
              ),
              { merge: false }
            );
            return {
              persistedCompleted:
                updatedLedger.state === 'COMPLETED' &&
                updatedLedger.completedChunks === totalChunks,
              nextCompleted: updatedLedger.completedChunks,
            };
          });

          completedChunks = txResult.nextCompleted;
          if (txResult.persistedCompleted) {
            finalPersistedCompleted = true;
            break;
          }
        } else {
          // Non-transactional fallback path: validate live ledger first and track chunk writes
          // independently of ledger progress updates (H-1).
          const liveRaw = await driver.getDocument(
            FIRESTORE_ROOT_COLLECTIONS.systemConfig,
            opDocId
          );
          if (!liveRaw || typeof liveRaw !== 'object' || Array.isArray(liveRaw)) {
            const err = new Error(
              `Recoverable operation ledger ${opDocId} missing or malformed during execution.`
            ) as Error & { code?: string };
            err.code = 'invalid-ledger-state';
            throw err;
          }
          const live = liveRaw as unknown as RecoverableOperationRecord;
          if (
            live.state !== 'PENDING' &&
            live.state !== 'COMPLETED' &&
            live.state !== 'FAILED'
          ) {
            const err = new Error(
              `Recoverable operation ${safeOpId} has unrecognized live ledger state (${String(
                live.state
              )}).`
            ) as Error & { code?: string };
            err.code = 'invalid-ledger-state';
            throw err;
          }
          if (
            typeof live.totalChunks !== 'number' ||
            !Number.isInteger(live.totalChunks) ||
            live.totalChunks !== totalChunks ||
            typeof live.completedChunks !== 'number' ||
            !Number.isInteger(live.completedChunks) ||
            live.completedChunks < 0 ||
            live.completedChunks > totalChunks
          ) {
            const err = new Error(
              `Recoverable operation ${safeOpId} live ledger progress metadata is malformed.`
            ) as Error & { code?: string };
            err.code = 'invalid-ledger-state';
            throw err;
          }
          if (live.state === 'FAILED') {
            const err = new Error(
              `Recoverable operation ${safeOpId} is already in FAILED state.`
            ) as Error & { code?: string };
            err.code = 'already-exists';
            throw err;
          }
          if (live.state === 'COMPLETED') {
            if (
              live.completedChunks !== totalChunks ||
              this.hasPartialWriteUncertainty(
                live as unknown as Record<string, unknown>
              )
            ) {
              const err = new Error(
                `Recoverable operation ${safeOpId} live COMPLETED ledger is inconsistent or carries uncertainty metadata.`
              ) as Error & { code?: string };
              err.code = 'invalid-ledger-state';
              throw err;
            }
            completedChunks = totalChunks;
            finalPersistedCompleted = true;
            break;
          }
          if (
            live.completedChunks >= totalChunks ||
            this.hasPartialWriteUncertainty(
              live as unknown as Record<string, unknown>
            )
          ) {
            const err = new Error(
              `Recoverable operation ${safeOpId} live PENDING ledger is quarantined or has invalid completedChunks.`
            ) as Error & { code?: string };
            err.code = 'invalid-ledger-state';
            throw err;
          }
          if (live.completedChunks > chunkIdx) {
            completedChunks = chunkIdx + 1;
            continue;
          }

          // M-NEW-2: Persist a durable pre-write intent marker BEFORE executing any
          // non-transactional target-collection write. If persisting this marker fails,
          // no target-collection write is executed. If the process crashes after this
          // marker (either before or after the target write), reconciliation quarantines
          // the operation rather than assuming zero writes occurred.
          const priorUnverified =
            typeof live.unverifiedChunkWrites === 'number' &&
            Number.isInteger(live.unverifiedChunkWrites) &&
            live.unverifiedChunkWrites >= 0
              ? live.unverifiedChunkWrites
              : 0;
          const preWriteIntentLedger: RecoverableOperationRecord = {
            ...live,
            state: 'PENDING',
            completedChunks: live.completedChunks,
            updatedAt: stepTime,
            partialWriteSuspected: true,
            zeroCommitVerified: false,
            chunkWriteAttempted: true,
            unverifiedChunkWrites: Math.max(priorUnverified, chunkIdx + 1),
          };
          await driver.setDocument(
            FIRESTORE_ROOT_COLLECTIONS.systemConfig,
            opDocId,
            sanitizeFirestorePayload(
              preWriteIntentLedger as unknown as Record<string, unknown>
            ),
            { merge: false }
          );
          nonTxIntentMarkerPersisted = true;

          if (driver.commitBatch && chunkOps.length <= FIRESTORE_SINGLE_BATCH_MAX_OPS) {
            await driver.commitBatch(chunkOps);
            nonTxChunkOpsWritten = true;
          } else {
            for (const op of chunkOps) {
              if (op.type === 'delete') {
                await driver.deleteDocument(op.collectionPath, op.docId);
              } else {
                await driver.setDocument(op.collectionPath, op.docId, op.data, {
                  merge: op.merge === true,
                });
              }
              nonTxChunkOpsWritten = true;
            }
          }

          // Chunk write succeeded cleanly within this uninterrupted non-transactional step:
          // persist verified progress without the in-flight pre-write intent markers so
          // a healthy uninterrupted operation never produces a COMPLETED ledger with
          // stale uncertainty flags (M-NEW-1).
          const {
            partialWriteSuspected: _dropSuspected,
            zeroCommitVerified: _dropZeroVerified,
            chunkWriteAttempted: _dropAttempted,
            unverifiedChunkWrites: _dropUnverified,
            ...cleanLiveBase
          } = live;
          const updatedLedger: RecoverableOperationRecord = {
            ...cleanLiveBase,
            completedChunks: chunkIdx + 1,
            state: isFinalChunk ? 'COMPLETED' : 'PENDING',
            updatedAt: stepTime,
            lastError: null,
          };
          await driver.setDocument(
            FIRESTORE_ROOT_COLLECTIONS.systemConfig,
            opDocId,
            sanitizeFirestorePayload(
              updatedLedger as unknown as Record<string, unknown>
            ),
            { merge: false }
          );
          completedChunks = chunkIdx + 1;
          if (isFinalChunk) {
            finalPersistedCompleted = true;
          }
        }
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code ?? '')
            : '';
        const isInvalidLiveLedger = code === 'invalid-ledger-state';
        const isTerminal =
          code === 'already-exists' ||
          code === 'stale-write-conflict' ||
          code === '6' ||
          code === 'permission-denied' ||
          code === '7';
        const errMsg =
          err instanceof Error ? err.message : 'Chunk persistence failed.';
        const effectivePartialCommit =
          completedChunks > 0 ||
          nonTxChunkOpsWritten ||
          nonTxIntentMarkerPersisted ||
          this.hasPartialWriteUncertainty(
            validatedRecord as unknown as Record<string, unknown>
          );

        // Concurrency-safe best-effort ledger update (L-2 / H-1 / M-NEW-2):
        // - Never overwrite a corrupt/invalid live ledger (preserve evidence untouched).
        // - Never overwrite a concurrently COMPLETED ledger or regress completedChunks.
        // - Preserve durable uncertainty metadata whenever a non-transactional pre-write
        //   intent marker or chunk write occurred, and write explicit uncertainty metadata
        //   on any non-transactional terminal failure transition where zero writes cannot
        //   be transactionally proven.
        if (!isInvalidLiveLedger) {
          const buildSafeFailureLedger = (
            live: RecoverableOperationRecord
          ): RecoverableOperationRecord | null => {
            if (live.state === 'COMPLETED') {
              return null;
            }
            if (live.state !== 'PENDING' && live.state !== 'FAILED') {
              return null;
            }
            const liveDone =
              typeof live.completedChunks === 'number' &&
              Number.isInteger(live.completedChunks) &&
              live.completedChunks >= 0
                ? live.completedChunks
                : -1;
            if (liveDone > completedChunks) {
              return null;
            }
            if (
              live.state === 'FAILED' &&
              !nonTxChunkOpsWritten &&
              !nonTxIntentMarkerPersisted
            ) {
              return null;
            }
            const nextCompleted = Math.max(liveDone >= 0 ? liveDone : 0, completedChunks);
            const hasUnverifiedWrites =
              nonTxChunkOpsWritten ||
              nonTxIntentMarkerPersisted ||
              this.hasPartialWriteUncertainty(
                live as unknown as Record<string, unknown>
              );
            const isCleanTransactionalZeroCommit =
              Boolean(driver.runTransaction) &&
              isTerminal &&
              nextCompleted === 0 &&
              !hasUnverifiedWrites;
            const isUncertainNonTransactionalFailure =
              !driver.runTransaction && isTerminal && !hasUnverifiedWrites;
            const prevUnverified =
              typeof live.unverifiedChunkWrites === 'number' &&
              Number.isInteger(live.unverifiedChunkWrites) &&
              live.unverifiedChunkWrites >= 0
                ? live.unverifiedChunkWrites
                : 0;
            return {
              ...live,
              completedChunks: nextCompleted,
              state: isTerminal ? 'FAILED' : 'PENDING',
              updatedAt: new Date().toISOString(),
              lastError: errMsg,
              ...(isCleanTransactionalZeroCommit
                ? {
                    zeroCommitVerified: true,
                    partialWriteSuspected: false,
                  }
                : {}),
              ...(hasUnverifiedWrites
                ? {
                    zeroCommitVerified: false,
                    partialWriteSuspected: true,
                    chunkWriteAttempted: true,
                    unverifiedChunkWrites: Math.max(
                      prevUnverified,
                      nextCompleted,
                      nonTxChunkOpsWritten || nonTxIntentMarkerPersisted
                        ? chunkIdx + 1
                        : 0
                    ),
                  }
                : isUncertainNonTransactionalFailure
                ? {
                    zeroCommitVerified: false,
                    partialWriteSuspected: true,
                    unverifiedChunkWrites: Math.max(prevUnverified, nextCompleted),
                  }
                : {}),
            };
          };

          try {
            if (driver.runTransaction) {
              await driver.runTransaction(async (tx) => {
                const liveRaw = await tx.getDocument(
                  FIRESTORE_ROOT_COLLECTIONS.systemConfig,
                  opDocId
                );
                if (!liveRaw || typeof liveRaw !== 'object' || Array.isArray(liveRaw)) {
                  return;
                }
                const nextLedger = buildSafeFailureLedger(
                  liveRaw as unknown as RecoverableOperationRecord
                );
                if (!nextLedger) return;
                tx.setDocument(
                  FIRESTORE_ROOT_COLLECTIONS.systemConfig,
                  opDocId,
                  sanitizeFirestorePayload(
                    nextLedger as unknown as Record<string, unknown>
                  ),
                  { merge: false }
                );
              });
            } else {
              // L-NEW-2 Single-Writer Limitation (Non-Transactional Fallback Only):
              // When `driver.runTransaction` is unavailable, `getDocument` followed by
              // `setDocument` is non-atomic and CANNOT guarantee mutual exclusion against
              // concurrent independent workers modifying the same ledger. Fail-closed
              // uncertainty evidence is preserved, but concurrent multi-worker reconciliation
              // requires a transactional driver. Production Firebase Admin SDK always provides
              // `runTransaction` and therefore executes the atomic transactional branch above.
              const liveRaw = await driver.getDocument(
                FIRESTORE_ROOT_COLLECTIONS.systemConfig,
                opDocId
              );
              if (liveRaw && typeof liveRaw === 'object' && !Array.isArray(liveRaw)) {
                const nextLedger = buildSafeFailureLedger(
                  liveRaw as unknown as RecoverableOperationRecord
                );
                if (nextLedger) {
                  await driver.setDocument(
                    FIRESTORE_ROOT_COLLECTIONS.systemConfig,
                    opDocId,
                    sanitizeFirestorePayload(
                      nextLedger as unknown as Record<string, unknown>
                    ),
                    { merge: false }
                  );
                }
              }
            }
          } catch {
            // Firestore itself may be unreachable; ledger retains last durably committed state
          }
        }

        if (isInvalidLiveLedger) {
          return {
            ok: false,
            statusCode: 500,
            code: 'FIRESTORE_ERROR',
            error: errMsg,
            partialCommit: true,
            operationId: safeOpId,
            completedChunks,
            totalChunks,
          };
        }

        if (code === 'stale-write-conflict') {
          return {
            ok: false,
            statusCode: 409,
            code: 'FIRESTORE_CONFLICT_STALE_WRITE',
            error: errMsg,
            partialCommit: effectivePartialCommit,
            operationId: safeOpId,
            completedChunks,
            totalChunks,
          };
        }

        if (code === 'already-exists' || code === '6') {
          return {
            ok: false,
            statusCode: 409,
            code: 'FIRESTORE_ERROR',
            error: errMsg,
            partialCommit: effectivePartialCommit,
            operationId: safeOpId,
            completedChunks,
            totalChunks,
          };
        }

        return {
          ok: false,
          ...mapFirestoreAdminError(err),
          partialCommit: effectivePartialCommit,
          operationId: safeOpId,
          completedChunks,
          totalChunks,
        };
      }
    }

    if (
      executedIterations === 0 ||
      completedChunks !== totalChunks ||
      !finalPersistedCompleted
    ) {
      return {
        ok: false,
        statusCode: 500,
        code: 'FIRESTORE_ERROR',
        error: `Pending recoverable operation ${safeOpId} did not persist a verified COMPLETED state (${completedChunks}/${totalChunks}).`,
        partialCommit: true,
        operationId: safeOpId,
        completedChunks,
        totalChunks,
      };
    }

    return {
      ok: true,
      data: {
        committedCount: validatedRecord.totalOps,
        mode: 'RECOVERABLE_MULTI_BATCH',
        operationId: safeOpId,
        idempotentReplay: false,
      },
    };
  }

  /**
   * Scans `systemConfig` for incomplete (`PENDING`) multi-chunk recoverable operations
   * and any unresolved partially-committed or malformed (`FAILED` / corrupted `COMPLETED` /
   * unknown-state) ledgers.
   *
   * Fails closed: returns `{ ok: false, ... }` whenever ANY pending operation fails
   * reconciliation OR any unresolved/corrupted ledger is quarantined, preserving summary
   * counts and operation IDs without exposing sensitive document payloads.
   */
  async reconcilePendingOperations(): Promise<ReconcilePendingOperationsResult> {
    const driver = this.resolveDriver();
    if (!driver) {
      return {
        ok: false,
        statusCode: 503,
        code: 'FIRESTORE_NOT_CONFIGURED',
        error: 'Cloud Firestore Admin SDK is not configured on the server.',
      };
    }

    try {
      const configDocs = await driver.listDocuments(FIRESTORE_ROOT_COLLECTIONS.systemConfig);
      const configDocMap = new Map<string, Record<string, unknown>>();
      for (const d of configDocs) {
        configDocMap.set(d.id, d.data);
      }

      const ledgerHeaderDocs = configDocs.filter(
        (doc) =>
          doc.id.startsWith(RECOVERABLE_OP_DOC_PREFIX) &&
          !/_c\d+$/.test(doc.id)
      );

      // Classify ledger headers strictly (M-NEW-1 / M-NEW-2 / M-4 / L-NEW-3):
      // - PENDING is eligible for automatic replay ONLY when structurally valid, all remaining
      //   referenced chunk payloads are valid, and NO partial-write uncertainty metadata is set.
      // - PENDING carrying `partialWriteSuspected === true`, `zeroCommitVerified === false`,
      //   `chunkWriteAttempted === true`, `unverifiedChunkWrites > 0`, or structural/chunk
      //   corruption is deterministically quarantined without executing any chunks or modifying
      //   the original ledger evidence.
      // - COMPLETED is valid ONLY when structurally valid with completedChunks === totalChunks
      //   and no partial-write uncertainty metadata (validates header invariants without requiring
      //   chunk-document reads; chunk documents remain retained without automatic GC).
      // - FAILED is clean ONLY when structurally valid with completedChunks === 0, explicit
      //   `zeroCommitVerified === true`, non-empty lastError, valid chunk definitions/docs,
      //   and no suspected/attempted/unverified partial writes.
      const pendingDocs = ledgerHeaderDocs.filter(
        (doc) =>
          doc.data?.state === 'PENDING' &&
          !this.isPendingLedgerQuarantinedFromMap(doc.data, doc.id, configDocMap)
      );

      const unresolvedFailedOrCorruptDocs = ledgerHeaderDocs.filter((doc) => {
        const state = doc.data?.state;
        if (state === 'PENDING') {
          return this.isPendingLedgerQuarantinedFromMap(
            doc.data,
            doc.id,
            configDocMap
          );
        }
        if (state === 'COMPLETED') {
          const completedValidation = this.validateRecoverableLedgerStructure(
            doc.data,
            doc.id
          );
          return !completedValidation.ok;
        }
        if (state === 'FAILED') {
          return !this.isCleanZeroCommitFailedLedgerFromMap(
            doc.data,
            doc.id,
            configDocMap
          );
        }
        return true;
      });

      let completed = 0;
      let failed = 0;
      const operationIds: string[] = [];
      const failedOperationIds: string[] = [];
      const quarantinedOperationIds: string[] = [];
      let firstFailure: MappedFirestoreError | null = null;

      for (const doc of pendingDocs) {
        const rec = doc.data as unknown as RecoverableOperationRecord;
        const opId =
          typeof rec?.operationId === 'string' && rec.operationId.trim()
            ? rec.operationId.trim()
            : doc.id;
        operationIds.push(opId);

        try {
          const res = await this.executePendingRecoverableRecord(driver, doc.id, rec);
          if (res.ok) {
            completed += 1;
          } else {
            failed += 1;
            failedOperationIds.push(opId);
            if (!firstFailure) {
              firstFailure = {
                statusCode: res.statusCode,
                code: res.code,
                error: res.error,
              };
            }
          }
        } catch (err) {
          failed += 1;
          failedOperationIds.push(opId);
          if (!firstFailure) {
            firstFailure = mapFirestoreAdminError(err);
          }
        }
      }

      for (const doc of unresolvedFailedOrCorruptDocs) {
        const rec = doc.data as unknown as RecoverableOperationRecord | undefined;
        const opId =
          typeof rec?.operationId === 'string' && rec.operationId.trim()
            ? rec.operationId.trim()
            : doc.id;
        operationIds.push(opId);
        failed += 1;
        failedOperationIds.push(opId);
        quarantinedOperationIds.push(opId);
        if (!firstFailure) {
          firstFailure = {
            statusCode: 409,
            code: 'FIRESTORE_ERROR',
            error: `Unresolved partially-committed or malformed operation ledger ${opId} is quarantined and requires operator intervention.`,
          };
        }
      }

      const scanned = pendingDocs.length + unresolvedFailedOrCorruptDocs.length;
      const summary: PendingOperationsReconciliationSummary = {
        scanned,
        completed,
        failed,
        operationIds,
        failedOperationIds,
        quarantinedOperationIds,
      };

      if (failed > 0) {
        const failureCode = firstFailure?.code ?? 'FIRESTORE_UNAVAILABLE';
        const failureStatus = firstFailure?.statusCode ?? 503;
        const quarantineNote =
          quarantinedOperationIds.length > 0
            ? ` (quarantined unresolved/corrupted ledger(s): ${quarantinedOperationIds.join(', ')})`
            : '';
        return {
          ok: false,
          statusCode: failureStatus,
          code: failureCode,
          error: `Failed to reconcile ${failed} of ${scanned} Firestore operation(s) [${failedOperationIds.join(', ')}] (${failureCode})${quarantineNote}.`,
          data: summary,
        };
      }

      return {
        ok: true,
        data: summary,
      };
    } catch (err) {
      return { ok: false, ...mapFirestoreAdminError(err) };
    }
  }

  async loadSuperAdminCredential(): Promise<
    FirestoreOperationResult<SuperAdminCredentialRecord | null>
  > {
    const driver = this.resolveDriver();
    if (!driver) {
      return {
        ok: false,
        statusCode: 503,
        code: 'FIRESTORE_NOT_CONFIGURED',
        error: 'Cloud Firestore Admin SDK is not configured on the server.',
      };
    }
    try {
      const doc = await driver.getDocument(
        FIRESTORE_ROOT_COLLECTIONS.systemConfig,
        SUPER_ADMIN_AUTH_CONFIG_DOC_ID
      );
      if (!doc) {
        return { ok: true, data: null };
      }
      return {
        ok: true,
        data: {
          phoneE164: typeof doc.phoneE164 === 'string' ? doc.phoneE164 : '',
          ...(typeof doc.passwordHash === 'string' && doc.passwordHash.trim()
            ? { passwordHash: doc.passwordHash.trim() }
            : {}),
          setupCompleted: doc.setupCompleted === true,
          passwordUpdatedAt:
            typeof doc.passwordUpdatedAt === 'string' ? doc.passwordUpdatedAt : '',
          sessionsRevokedAfterSec:
            typeof doc.sessionsRevokedAfterSec === 'number'
              ? doc.sessionsRevokedAfterSec
              : 0,
          updatedBy: typeof doc.updatedBy === 'string' ? doc.updatedBy : 'SUPER_ADMIN',
        },
      };
    } catch (err) {
      return { ok: false, ...mapFirestoreAdminError(err) };
    }
  }

  /**
   * Atomically initializes the Super Admin scrypt password hash in `systemConfig/superAdminAuth`
   * ONLY if setup has not already been completed. Uses a Firestore transaction when supported
   * so concurrent requests across Cloud Run instances cannot overwrite credentials.
   */
  async claimSuperAdminPasswordOnce(
    record: Required<
      Pick<
        SuperAdminCredentialRecord,
        'phoneE164' | 'passwordHash' | 'passwordUpdatedAt' | 'updatedBy'
      >
    > & { sessionsRevokedAfterSec?: number }
  ): Promise<
    | { ok: true; data: { alreadyConfigured: false } }
    | { ok: false; statusCode: number; code: string; error: string }
  > {
    const driver = this.resolveDriver();
    if (!driver) {
      return {
        ok: false,
        statusCode: 503,
        code: 'FIRESTORE_NOT_CONFIGURED',
        error: 'Cloud Firestore Admin SDK is not configured on the server.',
      };
    }
    const payload = sanitizeFirestorePayload({
      phoneE164: record.phoneE164,
      passwordHash: record.passwordHash,
      setupCompleted: true,
      passwordUpdatedAt: record.passwordUpdatedAt,
      sessionsRevokedAfterSec: record.sessionsRevokedAfterSec ?? 0,
      updatedBy: record.updatedBy,
    });
    const isAlreadyConfigured = (doc: Record<string, unknown> | null): boolean =>
      Boolean(
        doc &&
          (doc.setupCompleted === true ||
            (typeof doc.passwordHash === 'string' && doc.passwordHash.trim().length > 0))
      );
    try {
      if (typeof driver.runTransaction === 'function') {
        const claimed = await driver.runTransaction(async (tx) => {
          const existing = await tx.getDocument(
            FIRESTORE_ROOT_COLLECTIONS.systemConfig,
            SUPER_ADMIN_AUTH_CONFIG_DOC_ID
          );
          if (isAlreadyConfigured(existing)) {
            return false;
          }
          tx.setDocument(
            FIRESTORE_ROOT_COLLECTIONS.systemConfig,
            SUPER_ADMIN_AUTH_CONFIG_DOC_ID,
            payload,
            { merge: false }
          );
          return true;
        });
        if (!claimed) {
          return {
            ok: false,
            statusCode: 409,
            code: 'ADMIN_PASSWORD_ALREADY_CONFIGURED',
            error:
              'Super Admin initial setup has already been completed and is permanently disabled.',
          };
        }
        return { ok: true, data: { alreadyConfigured: false } };
      }

      const existing = await driver.getDocument(
        FIRESTORE_ROOT_COLLECTIONS.systemConfig,
        SUPER_ADMIN_AUTH_CONFIG_DOC_ID
      );
      if (isAlreadyConfigured(existing)) {
        return {
          ok: false,
          statusCode: 409,
          code: 'ADMIN_PASSWORD_ALREADY_CONFIGURED',
          error:
            'Super Admin initial setup has already been completed and is permanently disabled.',
        };
      }
      await driver.setDocument(
        FIRESTORE_ROOT_COLLECTIONS.systemConfig,
        SUPER_ADMIN_AUTH_CONFIG_DOC_ID,
        payload,
        { merge: false }
      );
      return { ok: true, data: { alreadyConfigured: false } };
    } catch (err) {
      return { ok: false, ...mapFirestoreAdminError(err) };
    }
  }

  async saveSuperAdminCredential(
    record: SuperAdminCredentialRecord
  ): Promise<FirestoreOperationResult<void>> {
    // Overwrite with merge=false so omitted passwordHash fields are always purged (e.g. env-managed mode).
    const payload: Record<string, unknown> = {
      phoneE164: record.phoneE164,
      passwordUpdatedAt: record.passwordUpdatedAt,
      sessionsRevokedAfterSec: record.sessionsRevokedAfterSec,
      updatedBy: record.updatedBy,
    };
    if (typeof record.passwordHash === 'string' && record.passwordHash.trim()) {
      payload.passwordHash = record.passwordHash.trim();
      payload.setupCompleted = true;
    } else if (typeof record.setupCompleted === 'boolean') {
      payload.setupCompleted = record.setupCompleted;
    }
    return this.writeRootDocument(
      'systemConfig',
      SUPER_ADMIN_AUTH_CONFIG_DOC_ID,
      payload,
      false
    );
  }

  /**
   * Atomically links a verified Firebase Phone Auth UID to the canonical Super Admin user document
   * (`users/usr-platform-admin`) using a Firestore transaction when supported.
   *
   * Security invariants:
   * - Requires the canonical document to exist, have `role === 'SUPER_ADMIN'`, and be active.
   * - Rejects any Firebase UID already assigned to another user document.
   * - Replaces `firebaseUid` ONLY when empty or equal to the known legacy placeholder
   *   (`usr-platform-admin`). Never overwrites a previously linked real Firebase UID.
   */
  async linkSuperAdminFirebaseUidOnce(params: {
    userId: string;
    legacyPlaceholderUid: string;
    firebaseUid: string;
    phoneE164: string;
    linkedAtIso: string;
  }): Promise<
    | { ok: true; data: { linkedNow: boolean; firebaseLinkedAt: string } }
    | { ok: false; statusCode: number; code: string; error: string }
  > {
    const driver = this.resolveDriver();
    if (!driver) {
      return {
        ok: false,
        statusCode: 503,
        code: 'FIRESTORE_NOT_CONFIGURED',
        error: 'Cloud Firestore Admin SDK is not configured on the server.',
      };
    }

    const evaluateAndPlan = (
      canonicalDoc: Record<string, unknown> | null,
      allUsers: Array<{ id: string; data: Record<string, unknown> }>
    ):
      | { ok: true; action: 'already-linked' | 'link'; firebaseLinkedAt: string }
      | { ok: false; statusCode: number; code: string; error: string } => {
      if (!canonicalDoc) {
        return {
          ok: false,
          statusCode: 403,
          code: 'SUPER_ADMIN_ACCOUNT_NOT_FOUND',
          error: 'Authorized Super Admin account was not found.',
        };
      }
      if (canonicalDoc.role !== 'SUPER_ADMIN') {
        return {
          ok: false,
          statusCode: 403,
          code: 'UNAUTHORIZED_ROLE',
          error: 'Canonical Super Admin account does not have SUPER_ADMIN role.',
        };
      }
      if (canonicalDoc.active === false) {
        return {
          ok: false,
          statusCode: 403,
          code: 'ACCOUNT_INACTIVE',
          error: 'This Super Admin account is inactive.',
        };
      }

      const conflictingUser = allUsers.find(
        (u) =>
          u.id !== params.userId &&
          typeof u.data.firebaseUid === 'string' &&
          u.data.firebaseUid.trim() === params.firebaseUid
      );
      if (conflictingUser) {
        return {
          ok: false,
          statusCode: 409,
          code: 'UID_ALREADY_LINKED',
          error:
            'This Firebase authentication identity is already linked to another user account.',
        };
      }

      const storedUid =
        typeof canonicalDoc.firebaseUid === 'string'
          ? canonicalDoc.firebaseUid.trim()
          : '';
      const isPlaceholder =
        storedUid.length === 0 || storedUid === params.legacyPlaceholderUid;

      if (!isPlaceholder) {
        if (storedUid !== params.firebaseUid) {
          return {
            ok: false,
            statusCode: 403,
            code: 'UID_CONFLICT',
            error:
              'This Super Admin account is already linked to a different Firebase authentication identity.',
          };
        }
        return {
          ok: true,
          action: 'already-linked',
          firebaseLinkedAt:
            typeof canonicalDoc.firebaseLinkedAt === 'string' &&
            canonicalDoc.firebaseLinkedAt.trim()
              ? canonicalDoc.firebaseLinkedAt.trim()
              : params.linkedAtIso,
        };
      }

      return {
        ok: true,
        action: 'link',
        firebaseLinkedAt: params.linkedAtIso,
      };
    };

    try {
      const usersSnapshot = await driver.listDocuments(FIRESTORE_ROOT_COLLECTIONS.users);
      if (typeof driver.runTransaction === 'function') {
        const txResult = await driver.runTransaction(async (tx) => {
          const canonicalDoc = await tx.getDocument(
            FIRESTORE_ROOT_COLLECTIONS.users,
            params.userId
          );
          const decision = evaluateAndPlan(canonicalDoc, usersSnapshot);
          if (!decision.ok) return decision;
          if (decision.action === 'link') {
            tx.setDocument(
              FIRESTORE_ROOT_COLLECTIONS.users,
              params.userId,
              sanitizeFirestorePayload({
                firebaseUid: params.firebaseUid,
                firebaseLinkedAt: decision.firebaseLinkedAt,
                phone: params.phoneE164,
              }),
              { merge: true }
            );
          }
          return decision;
        });
        if (!txResult.ok) return txResult;
        return {
          ok: true,
          data: {
            linkedNow: txResult.action === 'link',
            firebaseLinkedAt: txResult.firebaseLinkedAt,
          },
        };
      }

      const canonicalDoc = await driver.getDocument(
        FIRESTORE_ROOT_COLLECTIONS.users,
        params.userId
      );
      const decision = evaluateAndPlan(canonicalDoc, usersSnapshot);
      if (!decision.ok) return decision;
      if (decision.action === 'link') {
        await driver.setDocument(
          FIRESTORE_ROOT_COLLECTIONS.users,
          params.userId,
          sanitizeFirestorePayload({
            firebaseUid: params.firebaseUid,
            firebaseLinkedAt: decision.firebaseLinkedAt,
            phone: params.phoneE164,
          }),
          { merge: true }
        );
      }
      return {
        ok: true,
        data: {
          linkedNow: decision.action === 'link',
          firebaseLinkedAt: decision.firebaseLinkedAt,
        },
      };
    } catch (err) {
      return { ok: false, ...mapFirestoreAdminError(err) };
    }
  }

  /**
   * Non-destructively reads all existing GymFlow collections from Firestore.
   * Never creates duplicate collections and never writes demo data.
   */
  async loadExistingSnapshot(): Promise<FirestoreOperationResult<GymFirestoreSnapshot>> {
    const driver = this.resolveDriver();
    if (!driver) {
      return {
        ok: false,
        statusCode: 503,
        code: 'FIRESTORE_NOT_CONFIGURED',
        error: 'Cloud Firestore Admin SDK is not configured on the server.',
      };
    }

    try {
      const docVersions: Record<string, number> = {};
      const recordAndClean = (
        collectionPath: string,
        docId: string,
        raw: Record<string, unknown>
      ): Record<string, unknown> => {
        const { data, version } = stripPersistVersion(raw);
        docVersions[`${collectionPath}/${docId}`] = version;
        return { id: docId, ...data };
      };

      const [
        gymsDocs,
        usersDocs,
        saasPlansDocs,
        saasSubsDocs,
        saasInvoicesDocs,
        saasPaymentsDocs,
        supportTicketsDocs,
        platformAuditDocs,
        runtimeMetaRaw,
        platformNotificationsRaw,
      ] = await Promise.all([
        driver.listDocuments(FIRESTORE_ROOT_COLLECTIONS.gyms),
        driver.listDocuments(FIRESTORE_ROOT_COLLECTIONS.users),
        driver.listDocuments(FIRESTORE_ROOT_COLLECTIONS.saasPlans),
        driver.listDocuments(FIRESTORE_ROOT_COLLECTIONS.saasSubscriptions),
        driver.listDocuments(FIRESTORE_ROOT_COLLECTIONS.saasInvoices),
        driver.listDocuments(FIRESTORE_ROOT_COLLECTIONS.saasPayments),
        driver.listDocuments(FIRESTORE_ROOT_COLLECTIONS.supportTickets),
        driver.listDocuments(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs),
        driver.getDocument(
          FIRESTORE_ROOT_COLLECTIONS.systemConfig,
          RUNTIME_META_CONFIG_DOC_ID
        ),
        driver.getDocument(
          FIRESTORE_ROOT_COLLECTIONS.systemConfig,
          PLATFORM_NOTIFICATIONS_DOC_ID
        ),
      ]);

      let runtimeMetaDoc: Record<string, unknown> | null = null;
      if (runtimeMetaRaw) {
        const stripped = stripPersistVersion(runtimeMetaRaw);
        docVersions[
          `${FIRESTORE_ROOT_COLLECTIONS.systemConfig}/${RUNTIME_META_CONFIG_DOC_ID}`
        ] = stripped.version;
        runtimeMetaDoc = stripped.data;
      }

      let platformNotifications: Record<string, unknown>[] = [];
      if (platformNotificationsRaw) {
        const stripped = stripPersistVersion(platformNotificationsRaw);
        docVersions[
          `${FIRESTORE_ROOT_COLLECTIONS.systemConfig}/${PLATFORM_NOTIFICATIONS_DOC_ID}`
        ] = stripped.version;
        if (Array.isArray(stripped.data.items)) {
          platformNotifications = stripped.data.items as Record<string, unknown>[];
        }
      }

      const byGym: GymFirestoreSnapshot['byGym'] = {};
      const gymKiosks: Record<string, Record<string, unknown>[]> = {};
      const gymRuntimeMeta: Record<string, Record<string, unknown>> = {};

      for (const gymDoc of gymsDocs) {
        const gymId = gymDoc.id;
        if (!SAFE_SEGMENT_RE.test(gymId)) continue;
        const staffPath = getGymSubcollectionPath(gymId, 'staff');
        const membersPath = getGymSubcollectionPath(gymId, 'members');
        const membershipsPath = getGymSubcollectionPath(gymId, 'memberships');
        const plansPath = getGymSubcollectionPath(gymId, 'plans');
        const attendancePath = getGymSubcollectionPath(gymId, 'attendance');
        const paymentsPath = getGymSubcollectionPath(gymId, 'payments');
        const invoicesPath = getGymSubcollectionPath(gymId, 'invoices');
        const notificationsPath = getGymSubcollectionPath(gymId, 'notifications');
        const waConfigPath = getGymSubcollectionPath(gymId, 'whatsappConfig');
        const waWalletPath = getGymSubcollectionPath(gymId, 'whatsappWallet');
        const waLogsPath = getGymSubcollectionPath(gymId, 'whatsappLogs');
        const backupsPath = getGymSubcollectionPath(gymId, 'backups');
        const auditLogsPath = getGymSubcollectionPath(gymId, 'auditLogs');
        const kiosksDocId = `gymKiosks_${gymId}`;
        const gymMetaDocId = `${GYM_RUNTIME_META_DOC_PREFIX}${gymId}`;

        const [
          staffDocs,
          memberDocs,
          membershipDocs,
          planDocs,
          attendanceDocs,
          paymentDocs,
          invoiceDocs,
          notificationDocs,
          waConfigDocs,
          walletDocs,
          waLogDocs,
          backupDocs,
          auditDocs,
          kiosksRaw,
          gymMetaRaw,
        ] = await Promise.all([
          driver.listDocuments(staffPath),
          driver.listDocuments(membersPath),
          driver.listDocuments(membershipsPath),
          driver.listDocuments(plansPath),
          driver.listDocuments(attendancePath),
          driver.listDocuments(paymentsPath),
          driver.listDocuments(invoicesPath),
          driver.listDocuments(notificationsPath),
          driver.listDocuments(waConfigPath),
          driver.listDocuments(waWalletPath),
          driver.listDocuments(waLogsPath),
          driver.listDocuments(backupsPath),
          driver.listDocuments(auditLogsPath),
          driver.getDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, kiosksDocId),
          driver.getDocument(FIRESTORE_ROOT_COLLECTIONS.systemConfig, gymMetaDocId),
        ]);

        byGym[gymId] = {
          staff: staffDocs.map((d) => recordAndClean(staffPath, d.id, d.data)),
          members: memberDocs.map((d) => recordAndClean(membersPath, d.id, d.data)),
          memberships: membershipDocs.map((d) =>
            recordAndClean(membershipsPath, d.id, d.data)
          ),
          plans: planDocs.map((d) => recordAndClean(plansPath, d.id, d.data)),
          attendance: attendanceDocs.map((d) =>
            recordAndClean(attendancePath, d.id, d.data)
          ),
          payments: paymentDocs.map((d) => recordAndClean(paymentsPath, d.id, d.data)),
          invoices: invoiceDocs.map((d) => recordAndClean(invoicesPath, d.id, d.data)),
          notifications: notificationDocs.map((d) =>
            recordAndClean(notificationsPath, d.id, d.data)
          ),
          whatsappConfig: waConfigDocs.map((d) =>
            recordAndClean(waConfigPath, d.id, d.data)
          ),
          whatsappWallet: walletDocs.map((d) =>
            recordAndClean(waWalletPath, d.id, d.data)
          ),
          whatsappLogs: waLogDocs.map((d) => recordAndClean(waLogsPath, d.id, d.data)),
          backups: backupDocs.map((d) => recordAndClean(backupsPath, d.id, d.data)),
          auditLogs: auditDocs.map((d) => recordAndClean(auditLogsPath, d.id, d.data)),
        };

        if (kiosksRaw) {
          const strippedKiosks = stripPersistVersion(kiosksRaw);
          docVersions[`${FIRESTORE_ROOT_COLLECTIONS.systemConfig}/${kiosksDocId}`] =
            strippedKiosks.version;
          if (Array.isArray(strippedKiosks.data.kiosks)) {
            gymKiosks[gymId] = strippedKiosks.data.kiosks as Record<string, unknown>[];
          }
        }

        if (gymMetaRaw) {
          const strippedMeta = stripPersistVersion(gymMetaRaw);
          docVersions[`${FIRESTORE_ROOT_COLLECTIONS.systemConfig}/${gymMetaDocId}`] =
            strippedMeta.version;
          gymRuntimeMeta[gymId] = strippedMeta.data;
        }
      }

      return {
        ok: true,
        data: {
          gyms: gymsDocs.map((d) =>
            recordAndClean(FIRESTORE_ROOT_COLLECTIONS.gyms, d.id, d.data)
          ),
          users: usersDocs.map((d) =>
            recordAndClean(FIRESTORE_ROOT_COLLECTIONS.users, d.id, d.data)
          ),
          saasPlans: saasPlansDocs.map((d) =>
            recordAndClean(FIRESTORE_ROOT_COLLECTIONS.saasPlans, d.id, d.data)
          ),
          saasSubscriptions: saasSubsDocs.map((d) =>
            recordAndClean(FIRESTORE_ROOT_COLLECTIONS.saasSubscriptions, d.id, d.data)
          ),
          saasInvoices: saasInvoicesDocs.map((d) =>
            recordAndClean(FIRESTORE_ROOT_COLLECTIONS.saasInvoices, d.id, d.data)
          ),
          saasPayments: saasPaymentsDocs.map((d) =>
            recordAndClean(FIRESTORE_ROOT_COLLECTIONS.saasPayments, d.id, d.data)
          ),
          supportTickets: supportTicketsDocs.map((d) =>
            recordAndClean(FIRESTORE_ROOT_COLLECTIONS.supportTickets, d.id, d.data)
          ),
          platformAuditLogs: platformAuditDocs.map((d) =>
            recordAndClean(FIRESTORE_ROOT_COLLECTIONS.platformAuditLogs, d.id, d.data)
          ),
          runtimeMeta: runtimeMetaDoc,
          gymRuntimeMeta,
          gymKiosks,
          platformNotifications,
          docVersions,
          byGym,
        },
      };
    } catch (err) {
      return { ok: false, ...mapFirestoreAdminError(err) };
    }
  }
}

export const firestoreRepository = new GymFlowFirestoreRepository();
