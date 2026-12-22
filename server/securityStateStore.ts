import crypto from 'node:crypto';
import {
  FIRESTORE_ROOT_COLLECTIONS,
  type GymFlowFirestoreRepository,
} from './firestoreRepository.ts';

/**
 * Shared Multi-Instance Security State Store for Cloud Run.
 *
 * Persists security-critical authentication controls in Cloud Firestore (`systemConfig`
 * collection — completely denied to all client SDK reads/writes by `firestore.rules`)
 * whenever Firestore is live-connected, with an immediate local memory layer so single-
 * instance and offline unit tests behave identically.
 *
 * Security state synchronized across instances:
 * 1. Super Admin failed-login lockout records (`sec_lock_<hash>`)
 * 2. Auth rate-limit windows (`sec_rate_<hash>`)
 * 3. Per-user session revocation epochs & revoked JTIs (`sec_rev_<hash>`)
 *
 * All lookup keys (IPs, user IDs) are SHA-256 hashed before creating document IDs.
 */

export interface LockoutCheckResult {
  locked: boolean;
  retryAfterSec: number;
  failures?: number;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  retryAfterSec: number;
}

interface StoredLockoutDoc {
  failures: number;
  lockedUntilMs: number;
  updatedAtMs: number;
}

interface StoredRateLimitDoc {
  timestamps: number[];
  updatedAtMs: number;
}

interface StoredRevocationDoc {
  revokedAfterMs: number;
  revokedJtis: string[];
  updatedAtMs: number;
}

const MAX_STORED_JTIS_PER_USER = 50;

function hashKey(prefix: string, rawKey: string): string {
  const digest = crypto
    .createHash('sha256')
    .update(`${prefix}:${rawKey}`, 'utf8')
    .digest('hex')
    .slice(0, 32);
  return `${prefix}_${digest}`;
}

export class SharedSecurityStateStore {
  private readonly repo: GymFlowFirestoreRepository | null;
  private readonly maxFailures: number;
  private readonly lockoutMs: number;
  private readonly localLockouts = new Map<string, StoredLockoutDoc>();
  private readonly localRates = new Map<string, number[]>();
  private readonly localRevocations = new Map<
    string,
    { revokedAfterMs: number; revokedJtis: Set<string> }
  >();

  constructor(options: {
    firestoreRepo?: GymFlowFirestoreRepository | null;
    maxFailures?: number;
    lockoutMs?: number;
  } = {}) {
    this.repo = options.firestoreRepo ?? null;
    this.maxFailures = options.maxFailures ?? 5;
    this.lockoutMs = options.lockoutMs ?? 5 * 60 * 1000;
  }

  private isSharedBackendActive(): boolean {
    return Boolean(this.repo && this.repo.isSharedStateReady());
  }

  private async readSharedDoc<T>(docId: string): Promise<T | null> {
    if (!this.isSharedBackendActive() || !this.repo) return null;
    try {
      const res = await this.repo.readRootDocument(
        FIRESTORE_ROOT_COLLECTIONS.systemConfig as 'systemConfig',
        docId
      );
      if (!res.ok || !res.data) return null;
      return res.data as unknown as T;
    } catch {
      return null;
    }
  }

  private async writeSharedDoc(
    docId: string,
    payload: Record<string, unknown>
  ): Promise<void> {
    if (!this.isSharedBackendActive() || !this.repo) return;
    try {
      await this.repo.writeRootDocument(
        FIRESTORE_ROOT_COLLECTIONS.systemConfig as 'systemConfig',
        docId,
        payload,
        false
      );
    } catch {
      // Local memory layer remains updated; Firestore unavailability will be surfaced by health status
    }
  }

  // ==================== SHARED FAILED-LOGIN LOCKOUT ====================

  async checkLockout(
    key: string,
    nowMs = Date.now()
  ): Promise<LockoutCheckResult> {
    const docId = hashKey('sec_lock', key);
    const shared = await this.readSharedDoc<StoredLockoutDoc>(docId);
    const local = this.localLockouts.get(key);

    const record =
      shared && (!local || shared.updatedAtMs >= local.updatedAtMs)
        ? shared
        : local;

    if (!record) return { locked: false, retryAfterSec: 0 };
    if (record.lockedUntilMs > nowMs) {
      this.localLockouts.set(key, record);
      return {
        locked: true,
        retryAfterSec: Math.max(1, Math.ceil((record.lockedUntilMs - nowMs) / 1000)),
        failures: record.failures,
      };
    }
    if (record.lockedUntilMs > 0 && record.lockedUntilMs <= nowMs) {
      this.localLockouts.delete(key);
    }
    return { locked: false, retryAfterSec: 0 };
  }

  async recordLoginFailure(
    key: string,
    nowMs = Date.now()
  ): Promise<LockoutCheckResult> {
    const docId = hashKey('sec_lock', key);
    const shared = await this.readSharedDoc<StoredLockoutDoc>(docId);
    const local = this.localLockouts.get(key);

    const prev =
      shared && (!local || shared.updatedAtMs >= local.updatedAtMs)
        ? shared
        : local;

    const priorLockExpired = Boolean(
      prev && prev.lockedUntilMs > 0 && prev.lockedUntilMs <= nowMs
    );
    const failures = (priorLockExpired ? 0 : prev?.failures ?? 0) + 1;
    const locked = failures >= this.maxFailures;
    const lockedUntilMs = locked ? nowMs + this.lockoutMs : 0;

    const next: StoredLockoutDoc = {
      failures,
      lockedUntilMs,
      updatedAtMs: nowMs,
    };
    this.localLockouts.set(key, next);
    await this.writeSharedDoc(docId, next as unknown as Record<string, unknown>);

    return {
      locked,
      retryAfterSec: locked ? Math.max(1, Math.ceil(this.lockoutMs / 1000)) : 0,
      failures,
    };
  }

  async clearLoginFailures(key: string, nowMs = Date.now()): Promise<void> {
    this.localLockouts.delete(key);
    const docId = hashKey('sec_lock', key);
    await this.writeSharedDoc(docId, {
      failures: 0,
      lockedUntilMs: 0,
      updatedAtMs: nowMs,
    });
  }

  // ==================== SHARED RATE LIMITING ====================

  async consumeRateLimit(
    key: string,
    maxAttempts: number,
    windowMs: number,
    nowMs = Date.now()
  ): Promise<RateLimitCheckResult> {
    const docId = hashKey('sec_rate', key);
    const cutoff = nowMs - windowMs;

    const shared = await this.readSharedDoc<StoredRateLimitDoc>(docId);
    const localList = this.localRates.get(key) ?? [];
    const mergedSet = new Set<number>([
      ...localList.filter((t) => t > cutoff),
      ...((shared?.timestamps ?? []).filter((t) => typeof t === 'number' && t > cutoff)),
    ]);
    const active = Array.from(mergedSet).sort((a, b) => a - b);

    if (active.length >= maxAttempts) {
      const oldest = active[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
      this.localRates.set(key, active);
      return { allowed: false, retryAfterSec };
    }

    // Ensure unique timestamp entries even for rapid same-millisecond bursts
    let ts = nowMs;
    while (mergedSet.has(ts)) {
      ts += 1;
    }
    active.push(ts);
    this.localRates.set(key, active);

    await this.writeSharedDoc(docId, {
      timestamps: active.slice(-maxAttempts),
      updatedAtMs: nowMs,
    });

    return { allowed: true, retryAfterSec: 0 };
  }

  // ==================== SHARED SESSION & TOKEN REVOCATION ====================

  async recordSessionRevocation(
    userId: string,
    options?: { jti?: string; nowMs?: number }
  ): Promise<number> {
    const nowMs = options?.nowMs ?? Date.now();
    const docId = hashKey('sec_rev', userId);
    const shared = await this.readSharedDoc<StoredRevocationDoc>(docId);
    const local = this.localRevocations.get(userId);

    const revokedAfterMs = Math.max(
      nowMs,
      shared?.revokedAfterMs ?? 0,
      local?.revokedAfterMs ?? 0
    );
    const jtis = new Set<string>([
      ...(shared?.revokedJtis ?? []),
      ...(local ? Array.from(local.revokedJtis) : []),
    ]);
    if (options?.jti) {
      jtis.add(options.jti);
    }
    const trimmedJtis = Array.from(jtis).slice(-MAX_STORED_JTIS_PER_USER);
    this.localRevocations.set(userId, {
      revokedAfterMs,
      revokedJtis: new Set(trimmedJtis),
    });

    await this.writeSharedDoc(docId, {
      revokedAfterMs,
      revokedJtis: trimmedJtis,
      updatedAtMs: nowMs,
    });

    return Math.floor(revokedAfterMs / 1000);
  }

  hydrateLocalRevocationEpoch(userId: string, revokedAfterSec: number): void {
    if (!revokedAfterSec || revokedAfterSec <= 0) return;
    const ms = revokedAfterSec * 1000;
    const existing = this.localRevocations.get(userId);
    this.localRevocations.set(userId, {
      revokedAfterMs: Math.max(ms, existing?.revokedAfterMs ?? 0),
      revokedJtis: existing?.revokedJtis ?? new Set<string>(),
    });
  }

  async isSessionRevoked(
    userId: string,
    issuedAtMs: number,
    jti?: string,
    isFirebaseAuthTime = false
  ): Promise<boolean> {
    const docId = hashKey('sec_rev', userId);
    const shared = await this.readSharedDoc<StoredRevocationDoc>(docId);
    const local = this.localRevocations.get(userId);

    if (jti) {
      if (local?.revokedJtis.has(jti)) return true;
      if (shared?.revokedJtis?.includes(jti)) {
        const current = this.localRevocations.get(userId) ?? {
          revokedAfterMs: 0,
          revokedJtis: new Set<string>(),
        };
        current.revokedJtis.add(jti);
        this.localRevocations.set(userId, current);
        return true;
      }
    }

    const cutoffMs = Math.max(
      local?.revokedAfterMs ?? 0,
      shared?.revokedAfterMs ?? 0
    );
    if (!cutoffMs) return false;

    if (shared && shared.revokedAfterMs > (local?.revokedAfterMs ?? 0)) {
      this.localRevocations.set(userId, {
        revokedAfterMs: shared.revokedAfterMs,
        revokedJtis: new Set([
          ...(local ? Array.from(local.revokedJtis) : []),
          ...(shared.revokedJtis ?? []),
        ]),
      });
    }

    if (isFirebaseAuthTime) {
      return Math.floor(issuedAtMs / 1000) < Math.floor(cutoffMs / 1000);
    }
    return issuedAtMs < cutoffMs;
  }
}
