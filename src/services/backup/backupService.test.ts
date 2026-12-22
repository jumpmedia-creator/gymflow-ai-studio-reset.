import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildRequiredRestorePhrase,
  buildRestorePlanPreview,
  createDefaultBackupPolicy,
  pruneExpiredBackupsFromStorage,
  readAndVerifyGymBackupFromStorage,
  resolveConfinedBackupFilePath,
  writeGymBackupToStorage,
  type GymBackupPayload,
} from './backupService';

function createSamplePayload(gymId: string, backupId: string, createdAt: string): GymBackupPayload {
  return {
    schemaVersion: 1,
    backupId,
    gymId,
    gymName: 'Iron Pulse',
    createdAt,
    createdBy: 'Owner Test',
    gym: {
      id: gymId,
      name: 'Iron Pulse',
      slug: 'iron-pulse',
      ownerUserId: 'usr-1',
      status: 'ACTIVE',
      createdAtIso: createdAt.slice(0, 10),
      cancelledAtIso: null,
      settings: {
        gymName: 'Iron Pulse',
        logoText: 'IP',
        address: 'Bengaluru',
        phone: '+919800000001',
        email: 'desk@ironpulse.in',
        timezone: 'Asia/Kolkata',
        currency: 'INR',
        operatingHours: '05:00 - 22:00',
        taxRatePercent: 18,
        maxStaffDiscountPercent: 10,
        freezeRequiresApproval: false,
        allowMultipleCheckInsPerDay: false,
        minCheckInIntervalMinutes: 30,
        qrMode: 'ROTATING',
        qrTokenTtlSeconds: 60,
        memberIdPrefix: 'IP',
        paymentMethods: ['UPI', 'CASH'],
        notificationsEnabled: true,
      },
    },
    members: [
      {
        id: 'mem-1',
        gymId,
        userId: 'u-mem-1',
        memberCode: 'M001',
        name: 'Riya Sharma',
        email: 'riya@example.com',
        phone: '+919811111111',
        avatarUrl: '',
        gender: 'Female',
        dateOfBirth: '1994-05-10',
        emergencyContact: '',
        dateOfJoining: '2026-01-01',
        accountStatus: 'ACTIVE',
        currentMembershipId: null,
        notes: '',
      },
    ],
    memberships: [],
    plans: [],
    attendance: [],
    invoices: [],
    payments: [],
    staff: [],
    kiosks: [],
    announcements: [],
    notifications: [],
    whatsappConfig: null,
    whatsappWallet: null,
  };
}

test('writes backup to isolated storage, verifies SHA-256, and detects file tampering', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gymflow-backup-test-'));
  try {
    const payload = createSamplePayload('gym-iso-1', 'bkp-001', '2026-04-15T02:00:00.000Z');
    const record = writeGymBackupToStorage({
      baseDir: tmpDir,
      payload,
      trigger: 'MANUAL',
    });

    assert.equal(record.status, 'COMPLETED');
    assert.equal(record.integrityValid, true);
    assert.equal(record.recordCounts.members, 1);

    const verified = readAndVerifyGymBackupFromStorage({ baseDir: tmpDir, record });
    assert.equal(verified.valid, true);
    assert.equal(verified.envelope?.payload.members.length, 1);

    // Tamper with stored backup file and confirm SHA-256 verification fails
    const { absolutePath } = resolveConfinedBackupFilePath(tmpDir, 'gym-iso-1', 'bkp-001');
    const raw = fs.readFileSync(absolutePath, 'utf8');
    fs.writeFileSync(absolutePath, raw.replace('Riya Sharma', 'Tampered Name'), 'utf8');

    const tampered = readAndVerifyGymBackupFromStorage({ baseDir: tmpDir, record });
    assert.equal(tampered.valid, false);
    assert.match(tampered.reason ?? '', /SHA-256/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('blocks path traversal attempts in gymId and backupId', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gymflow-path-test-'));
  try {
    assert.throws(() => resolveConfinedBackupFilePath(tmpDir, '../etc', 'bkp-1'));
    assert.throws(() => resolveConfinedBackupFilePath(tmpDir, 'gym-1', '../../passwd'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('enforces retention count pruning and builds controlled restore dry-run preview', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gymflow-retention-test-'));
  try {
    const r1 = writeGymBackupToStorage({
      baseDir: tmpDir,
      payload: createSamplePayload('gym-ret', 'bkp-1', '2026-04-10T02:00:00.000Z'),
      trigger: 'SCHEDULED',
    });
    const r2 = writeGymBackupToStorage({
      baseDir: tmpDir,
      payload: createSamplePayload('gym-ret', 'bkp-2', '2026-04-11T02:00:00.000Z'),
      trigger: 'SCHEDULED',
    });
    const r3 = writeGymBackupToStorage({
      baseDir: tmpDir,
      payload: createSamplePayload('gym-ret', 'bkp-3', '2026-04-12T02:00:00.000Z'),
      trigger: 'SCHEDULED',
    });

    const policy = {
      ...createDefaultBackupPolicy('gym-ret'),
      retentionCount: 2,
      retentionDays: 30,
    };

    const pruned = pruneExpiredBackupsFromStorage({
      baseDir: tmpDir,
      records: [r1, r2, r3],
      policy,
      nowMs: Date.parse('2026-04-13T00:00:00.000Z'),
    });

    assert.deepEqual(
      pruned.kept.map((r) => r.id),
      ['bkp-3', 'bkp-2']
    );
    assert.deepEqual(pruned.prunedIds, ['bkp-1']);

    const preview = buildRestorePlanPreview({
      record: r3,
      integrityValid: true,
      currentCounts: { ...r3.recordCounts, members: 4 },
    });
    assert.equal(preview.requiredConfirmationPhrase, buildRequiredRestorePhrase('gym-ret'));
    assert.equal(preview.requiredConfirmationPhrase, 'RESTORE gym-ret');
    assert.ok(preview.warnings.some((w) => w.includes('pre-restore safety backup')));
    assert.ok(preview.warnings.some((w) => w.includes('3 more member')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
