import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AnnouncementItem,
  BackupRestorePlanPreview,
  GymAttendanceRecord,
  GymBackupPolicy,
  GymBackupRecord,
  GymMemberRecord,
  GymRecord,
  InvoiceRecord,
  KioskDevice,
  MembershipPlan,
  MembershipRecord,
  NotificationItem,
  PaymentRecord,
  StaffAccountRecord,
  WhatsAppConfigRecord,
  WhatsAppWalletRecord,
} from '../../types/saas';

export interface GymBackupPayload {
  schemaVersion: 1;
  backupId: string;
  gymId: string;
  gymName: string;
  createdAt: string;
  createdBy: string;
  gym: GymRecord;
  members: GymMemberRecord[];
  memberships: MembershipRecord[];
  plans: MembershipPlan[];
  attendance: GymAttendanceRecord[];
  invoices: InvoiceRecord[];
  payments: PaymentRecord[];
  staff: StaffAccountRecord[];
  kiosks: KioskDevice[];
  announcements: AnnouncementItem[];
  notifications: NotificationItem[];
  whatsappConfig: WhatsAppConfigRecord | null;
  whatsappWallet: WhatsAppWalletRecord | null;
}

export interface StoredBackupEnvelope {
  schemaVersion: 1;
  backupId: string;
  gymId: string;
  sha256Checksum: string;
  createdAt: string;
  payload: GymBackupPayload;
}

export function resolveBackupBaseDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = (env.BACKUP_STORAGE_DIR ?? '').trim();
  if (configured) {
    return path.resolve(configured);
  }
  return path.resolve(process.cwd(), 'data', 'backups');
}

/**
 * Resolves a safe storage path strictly confined within the separate backup storage root.
 * Prevents path traversal via gymId or backupId.
 */
export function resolveConfinedBackupFilePath(
  baseDir: string,
  gymId: string,
  backupId: string
): { absolutePath: string; storageKey: string } {
  const safeGymId = gymId.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeBackupId = backupId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeGymId || !safeBackupId || safeGymId !== gymId || safeBackupId !== backupId) {
    throw new Error('Invalid gymId or backupId for backup storage path.');
  }
  const resolvedBase = path.resolve(baseDir);
  const storageKey = path.posix.join(safeGymId, `${safeBackupId}.json`);
  const absolutePath = path.resolve(resolvedBase, safeGymId, `${safeBackupId}.json`);
  if (!absolutePath.startsWith(resolvedBase + path.sep)) {
    throw new Error('Backup path traversal blocked.');
  }
  return { absolutePath, storageKey };
}

export function computePayloadSha256(payload: GymBackupPayload): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(payload), 'utf8')
    .digest('hex');
}

export function createDefaultBackupPolicy(
  gymId: string,
  nowIso = new Date().toISOString()
): GymBackupPolicy {
  const next = new Date(Date.parse(nowIso) + 24 * 60 * 60 * 1000).toISOString();
  return {
    gymId,
    autoBackupEnabled: true,
    frequency: 'DAILY',
    retentionCount: 14,
    retentionDays: 30,
    lastSuccessfulBackupAt: null,
    lastFailedBackupAt: null,
    lastFailureReason: null,
    nextScheduledBackupAt: next,
    updatedAt: nowIso,
  };
}

export function writeGymBackupToStorage(params: {
  baseDir?: string;
  payload: GymBackupPayload;
  trigger: GymBackupRecord['trigger'];
}): GymBackupRecord {
  const baseDir = params.baseDir ?? resolveBackupBaseDir();
  const { absolutePath, storageKey } = resolveConfinedBackupFilePath(
    baseDir,
    params.payload.gymId,
    params.payload.backupId
  );

  const sha256Checksum = computePayloadSha256(params.payload);
  const envelope: StoredBackupEnvelope = {
    schemaVersion: 1,
    backupId: params.payload.backupId,
    gymId: params.payload.gymId,
    sha256Checksum,
    createdAt: params.payload.createdAt,
    payload: params.payload,
  };

  const serialized = JSON.stringify(envelope, null, 2);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, serialized, { encoding: 'utf8', mode: 0o600 });

  const sizeBytes = Buffer.byteLength(serialized, 'utf8');

  return {
    id: params.payload.backupId,
    gymId: params.payload.gymId,
    trigger: params.trigger,
    status: 'COMPLETED',
    storageKey,
    sha256Checksum,
    sizeBytes,
    recordCounts: {
      members: params.payload.members.length,
      memberships: params.payload.memberships.length,
      plans: params.payload.plans.length,
      attendance: params.payload.attendance.length,
      invoices: params.payload.invoices.length,
      payments: params.payload.payments.length,
      staff: params.payload.staff.length,
      kiosks: params.payload.kiosks.length,
      announcements: params.payload.announcements.length,
      notifications: params.payload.notifications.length,
    },
    verifiedAt: params.payload.createdAt,
    integrityValid: true,
    errorMessage: null,
    createdAt: params.payload.createdAt,
    createdBy: params.payload.createdBy,
  };
}

export function readAndVerifyGymBackupFromStorage(params: {
  baseDir?: string;
  record: GymBackupRecord;
}): {
  valid: boolean;
  reason: string | null;
  envelope: StoredBackupEnvelope | null;
} {
  const baseDir = params.baseDir ?? resolveBackupBaseDir();
  let absolutePath: string;
  try {
    ({ absolutePath } = resolveConfinedBackupFilePath(
      baseDir,
      params.record.gymId,
      params.record.id
    ));
  } catch (err) {
    return {
      valid: false,
      reason: err instanceof Error ? err.message : 'Invalid backup path.',
      envelope: null,
    };
  }

  if (!fs.existsSync(absolutePath)) {
    return {
      valid: false,
      reason: 'Backup file missing from isolated backup storage.',
      envelope: null,
    };
  }

  try {
    const raw = fs.readFileSync(absolutePath, 'utf8');
    const envelope = JSON.parse(raw) as StoredBackupEnvelope;
    if (!envelope?.payload || envelope.gymId !== params.record.gymId) {
      return {
        valid: false,
        reason: 'Backup envelope gymId mismatch or corrupted structure.',
        envelope: null,
      };
    }

    const recomputed = computePayloadSha256(envelope.payload);
    if (
      recomputed !== params.record.sha256Checksum ||
      recomputed !== envelope.sha256Checksum
    ) {
      return {
        valid: false,
        reason: 'SHA-256 integrity checksum mismatch — backup payload may have been tampered with or corrupted.',
        envelope: null,
      };
    }

    return { valid: true, reason: null, envelope };
  } catch (err) {
    return {
      valid: false,
      reason: err instanceof Error ? err.message : 'Unable to parse backup snapshot.',
      envelope: null,
    };
  }
}

export function pruneExpiredBackupsFromStorage(params: {
  baseDir?: string;
  records: GymBackupRecord[];
  policy: GymBackupPolicy;
  nowMs?: number;
}): { kept: GymBackupRecord[]; prunedIds: string[] } {
  const baseDir = params.baseDir ?? resolveBackupBaseDir();
  const nowMs = params.nowMs ?? Date.now();
  const maxAgeMs = Math.max(1, params.policy.retentionDays) * 24 * 60 * 60 * 1000;
  const maxCount = Math.max(1, params.policy.retentionCount);

  const sorted = [...params.records].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );

  const kept: GymBackupRecord[] = [];
  const prunedIds: string[] = [];

  for (let idx = 0; idx < sorted.length; idx++) {
    const rec = sorted[idx];
    const ageMs = nowMs - Date.parse(rec.createdAt);
    const keep =
      idx === 0 || (idx < maxCount && (!Number.isFinite(ageMs) || ageMs <= maxAgeMs));
    if (keep) {
      kept.push(rec);
    } else {
      prunedIds.push(rec.id);
      try {
        const { absolutePath } = resolveConfinedBackupFilePath(baseDir, rec.gymId, rec.id);
        if (fs.existsSync(absolutePath)) {
          fs.unlinkSync(absolutePath);
        }
      } catch {
        // Ignore cleanup failure for missing file
      }
    }
  }

  return { kept, prunedIds };
}

export function buildRequiredRestorePhrase(gymId: string): string {
  return `RESTORE ${gymId}`;
}

export function buildRestorePlanPreview(params: {
  record: GymBackupRecord;
  integrityValid: boolean;
  currentCounts: GymBackupRecord['recordCounts'];
}): BackupRestorePlanPreview {
  const warnings: string[] = [];
  if (!params.integrityValid) {
    warnings.push(
      'Backup integrity check failed. Restoration is blocked until a verified backup is selected.'
    );
  }
  if (params.currentCounts.members > params.record.recordCounts.members) {
    warnings.push(
      `Current gym has ${params.currentCounts.members - params.record.recordCounts.members} more member(s) than this backup snapshot.`
    );
  }
  if (params.currentCounts.payments > params.record.recordCounts.payments) {
    warnings.push(
      `Current gym has ${params.currentCounts.payments - params.record.recordCounts.payments} more payment record(s) than this backup snapshot.`
    );
  }
  warnings.push(
    'A pre-restore safety backup of the current live gym state will be created automatically before restoring.'
  );

  return {
    backupId: params.record.id,
    gymId: params.record.gymId,
    backupCreatedAt: params.record.createdAt,
    integrityValid: params.integrityValid,
    requiredConfirmationPhrase: buildRequiredRestorePhrase(params.record.gymId),
    currentCounts: params.currentCounts,
    backupCounts: params.record.recordCounts,
    warnings,
  };
}

export function removeGymBackupsDirectory(gymId: string, baseDir = resolveBackupBaseDir()): void {
  const safeGymId = gymId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeGymId || safeGymId !== gymId) return;
  const resolvedBase = path.resolve(baseDir);
  const gymDir = path.resolve(resolvedBase, safeGymId);
  if (!gymDir.startsWith(resolvedBase + path.sep)) return;
  if (fs.existsSync(gymDir)) {
    fs.rmSync(gymDir, { recursive: true, force: true });
  }
}
