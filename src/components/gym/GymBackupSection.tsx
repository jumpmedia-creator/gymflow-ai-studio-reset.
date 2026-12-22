import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  DatabaseBackup,
  Download,
  History,
  RotateCcw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import type {
  AuditLogEntry,
  BackupRestorePlanPreview,
  GymBackupPolicy,
  GymBackupRecord,
} from '../../types/saas';
import {
  apiFetch,
  ApiError,
  getAuthToken,
  getRequestCredentials,
  resolveApiUrl,
} from '../../utils/apiClient';

interface BackupsOverviewResponse {
  policy: GymBackupPolicy;
  backups: GymBackupRecord[];
  auditTrail: AuditLogEntry[];
}

interface GymBackupSectionProps {
  gymId: string;
  onDataRestored?: () => void;
}

export function GymBackupSection({ gymId, onDataRestored }: GymBackupSectionProps) {
  const [data, setData] = useState<BackupsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [policyDraft, setPolicyDraft] = useState<GymBackupPolicy | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [runningBackup, setRunningBackup] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  const [restorePreview, setRestorePreview] = useState<BackupRestorePlanPreview | null>(
    null
  );
  const [restoreConfirmText, setRestoreConfirmText] = useState('');
  const [restoring, setRestoring] = useState(false);

  const loadBackups = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<BackupsOverviewResponse>(`/api/gym/${gymId}/backups`);
      setData(res);
      setPolicyDraft(res.policy);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to load backup history.'
      );
    } finally {
      setLoading(false);
    }
  }, [gymId]);

  useEffect(() => {
    void loadBackups();
  }, [loadBackups]);

  const handleRunBackup = async () => {
    if (runningBackup) return;
    setRunningBackup(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ record: GymBackupRecord }>(
        `/api/gym/${gymId}/backups/run`,
        { method: 'POST' }
      );
      setNotice(
        `Verified backup ${res.record.id} created in isolated backup storage (${res.record.sizeBytes.toLocaleString('en-IN')} bytes, SHA-256 verified).`
      );
      await loadBackups();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Backup failed.');
    } finally {
      setRunningBackup(false);
    }
  };

  const handleSavePolicy = async () => {
    if (!policyDraft || savingPolicy) return;
    setSavingPolicy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/gym/${gymId}/backups/policy`, {
        method: 'PATCH',
        body: {
          autoBackupEnabled: policyDraft.autoBackupEnabled,
          frequency: policyDraft.frequency,
          retentionCount: policyDraft.retentionCount,
          retentionDays: policyDraft.retentionDays,
        },
      });
      setNotice('Backup schedule and retention policy updated.');
      await loadBackups();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save policy.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleVerifyBackup = async (backupId: string) => {
    setVerifyingId(backupId);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ valid: boolean; reason: string | null }>(
        `/api/gym/${gymId}/backups/${backupId}/verify`
      );
      if (res.valid) {
        setNotice(`Integrity verified: SHA-256 checksum matches for ${backupId}.`);
      } else {
        setError(`Integrity check FAILED for ${backupId}: ${res.reason ?? 'Checksum mismatch'}`);
      }
      await loadBackups();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Verification failed.');
    } finally {
      setVerifyingId(null);
    }
  };

  const handleDownloadExport = async (backupId: string) => {
    try {
      const token = getAuthToken();
      const exportUrl = resolveApiUrl(`/api/gym/${gymId}/backups/${backupId}/export`);
      const response = await fetch(exportUrl, {
        credentials: getRequestCredentials(exportUrl),
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!response.ok) {
        throw new Error('Failed to export backup archive.');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `gymflow-backup-${gymId}-${backupId}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleOpenRestorePreview = async (backupId: string) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ preview: BackupRestorePlanPreview }>(
        `/api/gym/${gymId}/backups/${backupId}/restore-preview`,
        { method: 'POST' }
      );
      setRestorePreview(res.preview);
      setRestoreConfirmText('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to generate recovery preview.');
    }
  };

  const handleExecuteRestore = async () => {
    if (!restorePreview || restoring) return;
    setRestoring(true);
    setError(null);
    try {
      const res = await apiFetch<{ safetyBackupId: string }>(
        `/api/gym/${gymId}/backups/${restorePreview.backupId}/restore`,
        {
          method: 'POST',
          body: { confirmationText: restoreConfirmText },
        }
      );
      setRestorePreview(null);
      setRestoreConfirmText('');
      setNotice(
        `Controlled restore completed. A pre-restore safety backup (${res.safetyBackupId}) was saved automatically.`
      );
      await loadBackups();
      onDataRestored?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Restore failed.');
    } finally {
      setRestoring(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-28 rounded-2xl bg-[#111315] border border-[#1E2328]" />
        <div className="h-64 rounded-2xl bg-[#111315] border border-[#1E2328]" />
      </div>
    );
  }

  if (!data || !policyDraft) {
    return (
      <div className="rounded-2xl bg-[#111315] border border-[#1E2328] p-6 text-sm text-rose-300">
        {error ?? 'Unable to load backup management.'}
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="gym-backup-section">
      {notice && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      {data.policy.lastFailureReason && (
        <div className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0" />
          <div className="text-xs">
            <p className="font-bold text-rose-300">Last Backup Alert</p>
            <p className="text-[#CFD5DB] mt-0.5">{data.policy.lastFailureReason}</p>
          </div>
        </div>
      )}

      {/* Status & Policy */}
      <section className="rounded-2xl bg-[#111315] border border-[#1E2328] p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#F5F7F6] flex items-center gap-2">
              <DatabaseBackup className="w-4 h-4 text-emerald-400" />
              <span>Automatic Backups & Isolated Storage</span>
            </h2>
            <p className="text-xs text-[#8C949C] mt-0.5">
              Snapshots are checksummed with SHA-256 and stored separately from the live operational store. Restorations require explicit dry-run review and confirmation.
            </p>
          </div>
          <button
            type="button"
            disabled={runningBackup}
            onClick={() => void handleRunBackup()}
            data-testid="run-backup-now-btn"
            className="min-h-[38px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <DatabaseBackup className="w-3.5 h-3.5" />
            <span>{runningBackup ? 'Creating Snapshot...' : 'Run Backup Now'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-xl bg-[#0D1013] border border-[#1E2328] p-3.5">
            <p className="text-[11px] text-[#7E8790]">Last Successful Backup</p>
            <p className="text-xs font-mono font-semibold text-[#F5F7F6] mt-1">
              {data.policy.lastSuccessfulBackupAt
                ? new Date(data.policy.lastSuccessfulBackupAt).toLocaleString()
                : 'No backup yet'}
            </p>
          </div>
          <div className="rounded-xl bg-[#0D1013] border border-[#1E2328] p-3.5">
            <p className="text-[11px] text-[#7E8790]">Next Scheduled Backup</p>
            <p className="text-xs font-mono font-semibold text-emerald-400 mt-1">
              {data.policy.autoBackupEnabled && data.policy.nextScheduledBackupAt
                ? new Date(data.policy.nextScheduledBackupAt).toLocaleString()
                : 'Manual only'}
            </p>
          </div>
          <div className="rounded-xl bg-[#0D1013] border border-[#1E2328] p-3.5">
            <p className="text-[11px] text-[#7E8790]">Stored Verified Snapshots</p>
            <p className="text-base font-mono font-bold text-[#F5F7F6] mt-0.5">
              {data.backups.length}{' '}
              <span className="text-[11px] font-normal text-[#7E8790]">
                / max {data.policy.retentionCount}
              </span>
            </p>
          </div>
        </div>

        {/* Retention Policy Form */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-3 border-t border-[#1E2328] items-end">
          <label className="flex items-center justify-between gap-2 rounded-xl bg-[#0D1013] border border-[#1E2328] px-3 py-2.5 cursor-pointer">
            <span className="text-xs text-[#E5EAE8]">Auto Schedule</span>
            <input
              type="checkbox"
              checked={policyDraft.autoBackupEnabled}
              onChange={(e) =>
                setPolicyDraft({ ...policyDraft, autoBackupEnabled: e.target.checked })
              }
              className="accent-emerald-500 w-4 h-4"
            />
          </label>
          <div>
            <label className="block text-[11px] text-[#7E8790] mb-1">Frequency</label>
            <select
              value={policyDraft.frequency}
              onChange={(e) =>
                setPolicyDraft({
                  ...policyDraft,
                  frequency: e.target.value === 'WEEKLY' ? 'WEEKLY' : 'DAILY',
                })
              }
              className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-xs text-[#F5F7F6]"
            >
              <option value="DAILY">Daily</option>
              <option value="WEEKLY">Weekly</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#7E8790] mb-1">Retain Snapshots</label>
            <input
              type="number"
              min={1}
              max={90}
              value={policyDraft.retentionCount}
              onChange={(e) =>
                setPolicyDraft({
                  ...policyDraft,
                  retentionCount: Math.max(1, Number(e.target.value) || 7),
                })
              }
              className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-xs font-mono text-[#F5F7F6]"
            />
          </div>
          <button
            type="button"
            disabled={savingPolicy}
            onClick={() => void handleSavePolicy()}
            className="min-h-[38px] px-3.5 rounded-xl bg-[#181C21] hover:bg-[#222830] border border-[#2A3139] text-xs font-semibold text-[#F5F7F6] inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5 text-emerald-400" />
            <span>{savingPolicy ? 'Saving...' : 'Save Policy'}</span>
          </button>
        </div>
      </section>

      {/* Backup Snapshots Table */}
      <section className="rounded-2xl bg-[#111315] border border-[#1E2328] p-5 space-y-3">
        <h3 className="text-sm font-bold text-[#F5F7F6]">Backup Snapshots & Controlled Recovery</h3>
        {data.backups.length === 0 ? (
          <p className="text-xs text-[#7E8790]">
            No backup snapshots exist yet. Click “Run Backup Now” to create your first verified snapshot.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#1E2328] text-[11px] text-[#7E8790]">
                  <th className="py-2 pr-3 font-medium">Snapshot</th>
                  <th className="py-2 pr-3 font-medium">Trigger</th>
                  <th className="py-2 pr-3 font-medium">Records</th>
                  <th className="py-2 pr-3 font-medium">Integrity</th>
                  <th className="py-2 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A1F24]">
                {data.backups.map((b) => (
                  <tr key={b.id}>
                    <td className="py-2.5 pr-3">
                      <p className="font-mono font-semibold text-[#F5F7F6]">{b.id}</p>
                      <p className="text-[10px] text-[#7E8790]">
                        {new Date(b.createdAt).toLocaleString()} · {(b.sizeBytes / 1024).toFixed(1)} KB
                      </p>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-[#CFD5DB]">
                      {b.trigger}
                    </td>
                    <td className="py-2.5 pr-3 text-[11px] text-[#9AA3AC]">
                      {b.recordCounts.members} members · {b.recordCounts.payments} payments ·{' '}
                      {b.recordCounts.attendance} check-ins
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                          b.integrityValid === false
                            ? 'bg-rose-500/15 text-rose-300'
                            : 'bg-emerald-500/15 text-emerald-400'
                        }`}
                      >
                        {b.integrityValid === false ? 'FAILED' : 'SHA-256 OK'}
                      </span>
                    </td>
                    <td className="py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={verifyingId === b.id}
                          onClick={() => void handleVerifyBackup(b.id)}
                          className="px-2.5 py-1 rounded-lg bg-[#181C21] hover:bg-[#222830] border border-[#283038] text-[11px] font-semibold text-[#CFD5DB] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <ShieldCheck className="w-3 h-3 text-emerald-400" />
                          <span>Verify</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDownloadExport(b.id)}
                          className="px-2.5 py-1 rounded-lg bg-[#181C21] hover:bg-[#222830] border border-[#283038] text-[11px] font-semibold text-[#CFD5DB] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          <span>Export</span>
                        </button>
                        <button
                          type="button"
                          data-testid={`restore-preview-btn-${b.id}`}
                          onClick={() => void handleOpenRestorePreview(b.id)}
                          className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-[11px] font-semibold text-amber-300 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Restore</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Audit Trail */}
      <section className="rounded-2xl bg-[#111315] border border-[#1E2328] p-5 space-y-3">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-emerald-400" />
          <h3 className="text-sm font-bold text-[#F5F7F6]">Backup & Recovery Audit Log</h3>
        </div>
        {data.auditTrail.length === 0 ? (
          <p className="text-xs text-[#7E8790]">No backup audit entries yet.</p>
        ) : (
          <div className="space-y-2">
            {data.auditTrail.map((entry) => (
              <div
                key={entry.id}
                className="rounded-xl bg-[#0D1013] border border-[#1E2328] px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-mono text-[10px] font-bold text-emerald-400 mr-2">
                    {entry.action}
                  </span>
                  <span className="text-[#CFD5DB]">{entry.details}</span>
                </div>
                <span className="text-[10px] font-mono text-[#7E8790] shrink-0">
                  {entry.actorName} · {new Date(entry.timestamp).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Controlled Restore Dry-Run & Confirmation Modal */}
      {restorePreview && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="restore-preview-modal"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg rounded-2xl bg-[#111315] border border-[#252C33] p-5 space-y-4">
            <div className="flex items-center gap-2 text-amber-400">
              <RotateCcw className="w-4 h-4" />
              <h3 className="text-sm font-bold text-[#F5F7F6]">
                Controlled Recovery Dry-Run Preview
              </h3>
            </div>

            <div className="rounded-xl bg-[#0D1013] border border-[#1E2328] p-3 text-xs space-y-2">
              <p className="text-[#9AA3AC]">
                Snapshot: <span className="font-mono text-[#F5F7F6]">{restorePreview.backupId}</span>
              </p>
              <div className="grid grid-cols-3 gap-2 pt-1 text-[11px]">
                <div className="font-semibold text-[#7E8790]">Collection</div>
                <div className="font-semibold text-[#7E8790]">Current Live</div>
                <div className="font-semibold text-[#7E8790]">Snapshot</div>
                {(['members', 'memberships', 'payments', 'attendance', 'staff'] as const).map(
                  (col) => (
                    <div key={col} className="contents">
                      <div className="capitalize text-[#CFD5DB]">{col}</div>
                      <div className="font-mono text-[#F5F7F6]">
                        {restorePreview.currentCounts[col]}
                      </div>
                      <div className="font-mono text-emerald-400">
                        {restorePreview.backupCounts[col]}
                      </div>
                    </div>
                  )
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              {restorePreview.warnings.map((w, idx) => (
                <p key={idx} className="text-[11px] text-amber-300 flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </p>
              ))}
            </div>

            <div>
              <label className="block text-xs font-medium text-[#CFD5DB] mb-1">
                Type{' '}
                <span className="font-mono text-amber-300">
                  {restorePreview.requiredConfirmationPhrase}
                </span>{' '}
                to execute controlled restore:
              </label>
              <input
                type="text"
                data-testid="restore-confirm-input"
                value={restoreConfirmText}
                onChange={(e) => setRestoreConfirmText(e.target.value)}
                placeholder={restorePreview.requiredConfirmationPhrase}
                className="w-full px-3 py-2 rounded-xl bg-[#0B0D0F] border border-[#232A31] text-xs font-mono text-[#F5F7F6]"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRestorePreview(null)}
                className="min-h-[38px] px-4 rounded-xl bg-[#181C21] border border-[#2A3139] text-xs font-semibold text-[#CFD5DB] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  restoring ||
                  !restorePreview.integrityValid ||
                  restoreConfirmText.trim() !== restorePreview.requiredConfirmationPhrase
                }
                onClick={() => void handleExecuteRestore()}
                data-testid="confirm-restore-btn"
                className="min-h-[38px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#120D02] text-xs font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {restoring ? 'Restoring...' : 'Create Safety Backup & Restore'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
