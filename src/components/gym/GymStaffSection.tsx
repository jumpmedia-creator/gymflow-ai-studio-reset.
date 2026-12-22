import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  Edit3,
  KeyRound,
  Phone,
  Plus,
  Power,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import type {
  CustomStaffPermission,
  StaffAccountRecord,
  StaffPermission,
} from '../../types/saas';
import { apiFetch, ApiError } from '../../utils/apiClient';
import {
  formatPhoneDisplay,
  normalizeIndianMobileNumber,
} from '../../utils/phoneUtils';
import {
  CUSTOM_STAFF_PERMISSIONS,
  extractCustomStaffPermissions,
  summarizeStaffPermissions,
} from '../../utils/staffPermissions';

interface StaffListItem extends StaffAccountRecord {
  firebaseLinked?: boolean;
  todayCheckIns?: number;
  totalCheckIns?: number;
  lastCheckInAt?: string | null;
}

interface GymStaffSectionProps {
  gymId: string;
  permissions: StaffPermission[];
  currentUserId: string;
  onDataChanged?: () => void;
}

export function GymStaffSection({
  gymId,
  permissions,
  currentUserId,
  onDataChanged,
}: GymStaffSectionProps) {
  const canCreate = permissions.includes('staff.create');
  const canManage =
    permissions.includes('staff.edit') || permissions.includes('staff.permissions');

  const [staff, setStaff] = useState<StaffListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Add Staff modal — strictly Name, Mobile Number, and the exact 7 Access Permissions
  const [showAddModal, setShowAddModal] = useState(false);
  const [addName, setAddName] = useState('');
  const [addPhone, setAddPhone] = useState('');
  const [addPermissions, setAddPermissions] = useState<CustomStaffPermission[]>([]);
  const [addError, setAddError] = useState<string | null>(null);
  const [submittingAdd, setSubmittingAdd] = useState(false);

  // Edit Staff & Change Permissions modal
  const [editTarget, setEditTarget] = useState<StaffListItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editStatus, setEditStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [editPermissions, setEditPermissions] = useState<CustomStaffPermission[]>([]);
  const [editError, setEditError] = useState<string | null>(null);
  const [submittingEdit, setSubmittingEdit] = useState(false);

  // Status toggle & Remove Staff Access confirmation modal
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<StaffListItem | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ staff: StaffListItem[] }>(
        `/api/gym/${gymId}/staff`
      );
      setStaff(res.staff);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to load staff list.'
      );
    } finally {
      setLoading(false);
    }
  }, [gymId]);

  useEffect(() => {
    void loadStaff();
  }, [loadStaff]);

  const nonOwnerStaff = useMemo(
    () => staff.filter((s) => !s.isOwner),
    [staff]
  );

  const activeStaffCount = useMemo(
    () => nonOwnerStaff.filter((s) => s.status === 'ACTIVE').length,
    [nonOwnerStaff]
  );

  const inactiveStaffCount = useMemo(
    () => nonOwnerStaff.filter((s) => s.status === 'INACTIVE').length,
    [nonOwnerStaff]
  );

  const filteredStaff = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    return nonOwnerStaff.filter((s) => {
      if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
      if (!q) return true;
      const phoneDigits = s.phone.replace(/\D/g, '');
      const summary = summarizeStaffPermissions(s.permissions);
      return (
        s.name.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        summary.labels.some((l) => l.toLowerCase().includes(q)) ||
        (qDigits.length >= 3 && phoneDigits.includes(qDigits))
      );
    });
  }, [nonOwnerStaff, searchQuery, statusFilter]);

  const openAddModal = () => {
    setAddName('');
    setAddPhone('');
    setAddPermissions([]); // Never pre-select all permissions
    setAddError(null);
    setShowAddModal(true);
  };

  const toggleAddPermission = (perm: CustomStaffPermission) => {
    setAddPermissions((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]
    );
  };

  const toggleEditPermission = (perm: CustomStaffPermission) => {
    setEditPermissions((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]
    );
  };

  const handleAddStaff = async (e: FormEvent) => {
    e.preventDefault();
    setAddError(null);

    const trimmedName = addName.trim();
    if (trimmedName.length < 2) {
      setAddError('Enter the staff member’s name (at least 2 characters).');
      return;
    }

    const phoneCheck = normalizeIndianMobileNumber(addPhone);
    if (!phoneCheck.valid) {
      setAddError(
        phoneCheck.error ?? 'Enter a valid 10-digit Indian mobile number (+91).'
      );
      return;
    }

    if (addPermissions.length === 0) {
      setAddError('Select at least one access permission.');
      return;
    }

    setSubmittingAdd(true);
    try {
      const res = await apiFetch<{ staff: StaffListItem }>(
        `/api/gym/${gymId}/staff`,
        {
          method: 'POST',
          body: {
            name: trimmedName,
            phone: phoneCheck.e164,
            permissions: addPermissions,
            status: 'ACTIVE',
          },
        }
      );
      setShowAddModal(false);
      setNotice(
        `Added ${res.staff.name} (${res.staff.phone}) with ${addPermissions.length} access ${
          addPermissions.length === 1 ? 'permission' : 'permissions'
        }.`
      );
      await loadStaff();
      onDataChanged?.();
    } catch (err) {
      setAddError(
        err instanceof ApiError ? err.message : 'Unable to add staff member.'
      );
    } finally {
      setSubmittingAdd(false);
    }
  };

  const openEditModal = (member: StaffListItem) => {
    setEditTarget(member);
    setEditName(member.name);
    setEditPhone(member.phone);
    setEditStatus(member.status);
    // Preserve only the currently granted subset of the 7 custom permissions — never escalate
    setEditPermissions(extractCustomStaffPermissions(member.permissions));
    setEditError(null);
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditError(null);

    const trimmedName = editName.trim();
    if (trimmedName.length < 2) {
      setEditError('Enter the staff member’s name (at least 2 characters).');
      return;
    }

    const phoneCheck = normalizeIndianMobileNumber(editPhone);
    if (!phoneCheck.valid) {
      setEditError(
        phoneCheck.error ?? 'Enter a valid 10-digit Indian mobile number (+91).'
      );
      return;
    }

    setSubmittingEdit(true);
    try {
      const res = await apiFetch<{ staff: StaffListItem }>(
        `/api/gym/${gymId}/staff/${editTarget.id}`,
        {
          method: 'PATCH',
          body: {
            name: trimmedName,
            phone: phoneCheck.e164,
            status: editStatus,
            permissions: editPermissions,
          },
        }
      );
      setEditTarget(null);
      setNotice(
        `Updated ${res.staff.name}. Access changes take effect immediately.`
      );
      await loadStaff();
      onDataChanged?.();
    } catch (err) {
      setEditError(
        err instanceof ApiError
          ? err.message
          : 'Unable to save staff changes.'
      );
    } finally {
      setSubmittingEdit(false);
    }
  };

  const handleToggleStatus = async (member: StaffListItem) => {
    if (member.isOwner || member.userId === currentUserId) return;
    const nextStatus = member.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    setTogglingId(member.id);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/gym/${gymId}/staff/${member.id}`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      setNotice(
        nextStatus === 'ACTIVE'
          ? `${member.name} has been activated and can sign in again.`
          : `${member.name} has been deactivated. Active sessions are revoked immediately.`
      );
      await loadStaff();
      onDataChanged?.();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to update staff status.'
      );
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget) return;
    setRemovingId(removeTarget.id);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/gym/${gymId}/staff/${removeTarget.id}`, {
        method: 'DELETE',
      });
      const removedName = removeTarget.name;
      setRemoveTarget(null);
      setNotice(
        `Removed staff access for ${removedName}. Historical attendance and payment records remain preserved.`
      );
      await loadStaff();
      onDataChanged?.();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to remove staff access.'
      );
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div className="space-y-6" data-testid="staff-management-section">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-emerald-400 uppercase tracking-wider">
            Team Access
          </p>
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[#F5F7F6] mt-1">
            Staff Management
          </h1>
          <p className="text-sm text-[#8F98A0] mt-1">
            Grant each staff member only the specific actions they need. Permission changes apply immediately.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadStaff()}
            aria-label="Refresh staff list"
            className="min-h-[40px] px-3 rounded-xl bg-[#111315] hover:bg-[#191D21] border border-[#23282E] text-xs font-semibold text-[#CFD5DB] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-emerald-400' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
          {canCreate && (
            <button
              type="button"
              data-testid="add-staff-open-btn"
              onClick={openAddModal}
              className="min-h-[40px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#05120C] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add Staff</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-2xl bg-[#111315] border border-[#1E2328] p-4">
          <p className="text-[11px] font-mono uppercase text-[#7E8790]">
            Total Staff
          </p>
          <p className="text-2xl font-bold font-mono text-[#F5F7F6] mt-1">
            {nonOwnerStaff.length}
          </p>
        </div>
        <div className="rounded-2xl bg-[#111315] border border-[#1E2328] p-4">
          <p className="text-[11px] font-mono uppercase text-[#7E8790]">
            Active Accounts
          </p>
          <p className="text-2xl font-bold font-mono text-emerald-400 mt-1">
            {activeStaffCount}
          </p>
        </div>
        <div className="rounded-2xl bg-[#111315] border border-[#1E2328] p-4">
          <p className="text-[11px] font-mono uppercase text-[#7E8790]">
            Inactive Accounts
          </p>
          <p className="text-2xl font-bold font-mono text-[#A3ABB3] mt-1">
            {inactiveStaffCount}
          </p>
        </div>
      </div>

      {/* Feedback banners */}
      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-500/10 border border-red-500/25 px-4 py-3 text-xs text-red-200 flex items-center justify-between gap-2"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="text-red-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {notice && (
        <div
          role="status"
          data-testid="staff-notice"
          className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-4 py-3 text-xs text-emerald-200 flex items-center justify-between gap-2"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notice"
            className="text-emerald-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search & Status Filter */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <div className="relative flex-1">
          <Search
            className="w-4 h-4 text-[#6F7880] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by staff name, mobile number, or permission..."
            aria-label="Search staff"
            className="w-full min-h-[42px] pl-10 pr-4 rounded-xl bg-[#111315] border border-[#23282E] text-sm text-[#F5F7F6] placeholder:text-[#636C75] focus:outline-none focus:border-emerald-500/50"
          />
        </div>
        <div className="inline-flex rounded-xl bg-[#111315] border border-[#23282E] p-1 self-start sm:self-auto">
          {(['ALL', 'ACTIVE', 'INACTIVE'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                statusFilter === st
                  ? 'bg-[#1D2228] text-[#F5F7F6]'
                  : 'text-[#848E96] hover:text-[#CFD5DB]'
              }`}
            >
              {st === 'ALL' ? 'All' : st === 'ACTIVE' ? 'Active' : 'Inactive'}
            </button>
          ))}
        </div>
      </div>

      {/* Staff List — Name, Mobile Number, Access Summary, Account Status */}
      <div className="rounded-2xl bg-[#111315] border border-[#1E2328] overflow-hidden">
        {loading && staff.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#7E8790]">
            Loading staff accounts...
          </div>
        ) : filteredStaff.length === 0 ? (
          <div className="p-10 text-center">
            <ShieldCheck
              className="w-8 h-8 text-[#4F5861] mx-auto mb-2.5"
              aria-hidden="true"
            />
            <p className="text-sm font-semibold text-[#D6DCE2]">
              {nonOwnerStaff.length === 0
                ? 'No staff members added yet'
                : 'No staff members match your filter'}
            </p>
            <p className="text-xs text-[#7E8790] mt-1 max-w-md mx-auto">
              {nonOwnerStaff.length === 0
                ? 'Add a staff member with their mobile number and select the exact permissions they should have.'
                : 'Try clearing the search query or switching the status filter.'}
            </p>
            {nonOwnerStaff.length === 0 && canCreate && (
              <button
                type="button"
                onClick={openAddModal}
                className="mt-4 min-h-[38px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#05120C] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Add First Staff Member</span>
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[#1A1F24]" data-testid="staff-list">
            {/* Desktop Table Header */}
            <div className="hidden lg:grid lg:grid-cols-12 gap-4 px-5 py-3 bg-[#0D0F12] text-[11px] font-mono uppercase tracking-wider text-[#737D86]">
              <div className="col-span-2">Staff Name</div>
              <div className="col-span-2">Mobile Number</div>
              <div className="col-span-4">Access Summary</div>
              <div className="col-span-1">Status</div>
              <div className="col-span-3 text-right">Actions</div>
            </div>

            {filteredStaff.map((member) => {
              const summary = summarizeStaffPermissions(member.permissions);
              const isSelf = member.userId === currentUserId;
              const isActive = member.status === 'ACTIVE';

              return (
                <div
                  key={member.id}
                  data-testid={`staff-row-${member.id}`}
                  className="px-5 py-4 flex flex-col lg:grid lg:grid-cols-12 lg:items-center gap-3.5 lg:gap-4 hover:bg-[#14181C]/60 transition-colors"
                >
                  {/* Staff Name */}
                  <div className="lg:col-span-2 min-w-0">
                    <div className="flex items-center justify-between gap-2 lg:block">
                      <p className="text-sm font-semibold text-[#F5F7F6] truncate">
                        {member.name}
                      </p>
                      {/* Mobile Status Badge */}
                      <span
                        className={`lg:hidden inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold shrink-0 ${
                          isActive
                            ? 'bg-emerald-500/12 text-emerald-300 border border-emerald-500/25'
                            : 'bg-[#1D2227] text-[#9AA3AC] border border-[#2B323A]'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isActive ? 'bg-emerald-400' : 'bg-[#6F7880]'
                          }`}
                        />
                        {isActive ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                  </div>

                  {/* Mobile Number */}
                  <div className="lg:col-span-2 min-w-0">
                    <p className="text-xs font-mono text-[#CFD5DB] inline-flex items-center gap-1.5 whitespace-nowrap">
                      <Phone
                        className="w-3.5 h-3.5 text-[#68727B] shrink-0"
                        aria-hidden="true"
                      />
                      <span>{formatPhoneDisplay(member.phone)}</span>
                    </p>
                  </div>

                  {/* Access Summary */}
                  <div className="lg:col-span-4 min-w-0">
                    {summary.count === 0 ? (
                      <span className="text-xs text-amber-300/90">
                        No permissions assigned
                      </span>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {summary.labels.map((label) => (
                          <span
                            key={label}
                            className="px-2 py-0.5 rounded-md bg-[#181C21] border border-[#252B33] text-[11px] font-medium text-[#CFD5DB]"
                          >
                            {label}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Desktop Account Status */}
                  <div className="hidden lg:block lg:col-span-1">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                        isActive
                          ? 'bg-emerald-500/12 text-emerald-300 border border-emerald-500/25'
                          : 'bg-[#1D2227] text-[#9AA3AC] border border-[#2B323A]'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isActive ? 'bg-emerald-400' : 'bg-[#6F7880]'
                        }`}
                      />
                      {isActive ? 'Active' : 'Inactive'}
                    </span>
                  </div>

                  {/* Owner Actions */}
                  <div className="lg:col-span-3 flex flex-wrap lg:flex-nowrap items-center lg:justify-end gap-1.5 pt-1 lg:pt-0 border-t border-[#1A1F24] lg:border-t-0">
                    {canManage && !isSelf && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditModal(member)}
                          aria-label={`Edit ${member.name}`}
                          className="min-h-[34px] px-2.5 rounded-lg bg-[#171B20] hover:bg-[#1F252B] border border-[#262D35] text-xs font-semibold text-[#DCE2E8] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          disabled={togglingId === member.id}
                          onClick={() => void handleToggleStatus(member)}
                          aria-label={
                            isActive
                              ? `Deactivate ${member.name}`
                              : `Activate ${member.name}`
                          }
                          title={isActive ? 'Deactivate staff' : 'Activate staff'}
                          className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50 ${
                            isActive
                              ? 'bg-[#171B20] hover:bg-amber-500/10 border-[#262D35] hover:border-amber-500/30 text-[#B8C0C8] hover:text-amber-300'
                              : 'bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                          }`}
                        >
                          {isActive ? (
                            <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>{isActive ? 'Deactivate' : 'Activate'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setRemoveTarget(member)}
                          aria-label={`Remove access for ${member.name}`}
                          title="Remove staff access"
                          className="min-h-[34px] px-2.5 rounded-lg bg-[#171B20] hover:bg-red-500/12 border border-[#262D35] hover:border-red-500/30 text-xs font-semibold text-[#9AA3AC] hover:text-red-300 inline-flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span className="sr-only sm:not-sr-only">Remove</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add Staff Modal — ONLY Staff name, Mobile number, and exact 7 Access permissions */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-staff-title"
        >
          <div className="w-full max-w-lg rounded-2xl bg-[#111315] border border-[#242A30] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-[#1E2328] flex items-center justify-between gap-3 shrink-0">
              <div>
                <h2
                  id="add-staff-title"
                  className="text-base font-bold text-[#F5F7F6]"
                >
                  Add Staff Member
                </h2>
                <p className="text-xs text-[#848E96] mt-0.5">
                  Enter their name, mobile number, and choose their exact access permissions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="Close Add Staff modal"
                className="p-1.5 rounded-lg text-[#848E96] hover:text-[#F5F7F6] hover:bg-[#1B2026] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleAddStaff}
              className="flex flex-col min-h-0 flex-1"
              data-testid="add-staff-form"
            >
              <div className="p-5 space-y-4 overflow-y-auto flex-1">
                {addError && (
                  <div
                    role="alert"
                    className="rounded-xl bg-red-500/10 border border-red-500/25 px-3.5 py-2.5 text-xs text-red-200"
                  >
                    {addError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="add-staff-name"
                      className="block text-xs font-semibold text-[#CFD5DB] mb-1.5"
                    >
                      Staff name
                    </label>
                    <input
                      id="add-staff-name"
                      type="text"
                      required
                      value={addName}
                      onChange={(e) => setAddName(e.target.value)}
                      placeholder="e.g. Priya Nair"
                      className="w-full min-h-[40px] px-3.5 rounded-xl bg-[#0B0D0F] border border-[#252B33] text-sm text-[#F5F7F6] placeholder:text-[#5B646D] focus:outline-none focus:border-emerald-500/60"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="add-staff-phone"
                      className="block text-xs font-semibold text-[#CFD5DB] mb-1.5"
                    >
                      Mobile number
                    </label>
                    <input
                      id="add-staff-phone"
                      type="tel"
                      required
                      value={addPhone}
                      onChange={(e) => setAddPhone(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="w-full min-h-[40px] px-3.5 rounded-xl bg-[#0B0D0F] border border-[#252B33] text-sm font-mono text-[#F5F7F6] placeholder:text-[#5B646D] focus:outline-none focus:border-emerald-500/60"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-xs font-semibold text-[#CFD5DB] inline-flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                      Access permissions
                    </span>
                    <span className="text-[11px] font-mono text-[#848E96]">
                      {addPermissions.length} of {CUSTOM_STAFF_PERMISSIONS.length} selected
                    </span>
                  </div>

                  <div
                    className="space-y-1.5"
                    data-testid="add-staff-permissions-list"
                  >
                    {CUSTOM_STAFF_PERMISSIONS.map((perm) => {
                      const checked = addPermissions.includes(perm.key);
                      return (
                        <label
                          key={perm.key}
                          className={`flex items-start gap-3 px-3 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                            checked
                              ? 'bg-emerald-500/8 border-emerald-500/35'
                              : 'bg-[#0B0D0F] border-[#1F252B] hover:border-[#2C343D]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleAddPermission(perm.key)}
                            className="sr-only"
                          />
                          <span
                            aria-hidden="true"
                            className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border transition-colors ${
                              checked
                                ? 'bg-emerald-500 border-emerald-500 text-[#05120C]'
                                : 'bg-[#13171B] border-[#303841]'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3 stroke-[3]" />}
                          </span>
                          <div className="min-w-0">
                            <span className="block text-xs font-semibold text-[#F5F7F6]">
                              {perm.label}
                            </span>
                            <span className="block text-[11px] text-[#848E96] mt-0.5">
                              {perm.description}
                            </span>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="px-5 py-3.5 flex items-center justify-end gap-2 border-t border-[#1E2328] bg-[#111315] shrink-0">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="min-h-[40px] px-4 rounded-xl bg-[#161A1E] hover:bg-[#1E2329] border border-[#262D35] text-xs font-semibold text-[#CFD5DB] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingAdd}
                  data-testid="add-staff-submit-btn"
                  className="min-h-[40px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#05120C] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                >
                  <Check className="w-4 h-4" aria-hidden="true" />
                  <span>{submittingAdd ? 'Adding...' : 'Add Staff'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Staff & Change Permissions Modal */}
      {editTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-staff-title"
        >
          <div className="w-full max-w-lg rounded-2xl bg-[#111315] border border-[#242A30] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-[#1E2328] flex items-center justify-between gap-3 shrink-0">
              <div>
                <h2
                  id="edit-staff-title"
                  className="text-base font-bold text-[#F5F7F6]"
                >
                  Edit Staff Access
                </h2>
                <p className="text-xs text-[#848E96] mt-0.5">
                  Update details or change permissions for {editTarget.name}. Changes take effect immediately.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                aria-label="Close Edit Staff modal"
                className="p-1.5 rounded-lg text-[#848E96] hover:text-[#F5F7F6] hover:bg-[#1B2026] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveEdit}
              className="flex flex-col min-h-0 flex-1"
              data-testid="edit-staff-form"
            >
              <div className="p-5 space-y-4 overflow-y-auto flex-1">
                {editError && (
                  <div
                    role="alert"
                    className="rounded-xl bg-red-500/10 border border-red-500/25 px-3.5 py-2.5 text-xs text-red-200"
                  >
                    {editError}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="edit-staff-name"
                    className="block text-xs font-semibold text-[#CFD5DB] mb-1.5"
                  >
                    Staff name
                  </label>
                  <input
                    id="edit-staff-name"
                    type="text"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full min-h-[40px] px-3.5 rounded-xl bg-[#0B0D0F] border border-[#252B33] text-sm text-[#F5F7F6] focus:outline-none focus:border-emerald-500/60"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="edit-staff-phone"
                      className="block text-xs font-semibold text-[#CFD5DB] mb-1.5"
                    >
                      Mobile number
                    </label>
                    <input
                      id="edit-staff-phone"
                      type="tel"
                      required
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      className="w-full min-h-[40px] px-3.5 rounded-xl bg-[#0B0D0F] border border-[#252B33] text-sm font-mono text-[#F5F7F6] focus:outline-none focus:border-emerald-500/60"
                    />
                  </div>

                  <div>
                    <span className="block text-xs font-semibold text-[#CFD5DB] mb-1.5">
                      Account status
                    </span>
                    <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0B0D0F] border border-[#252B33] min-h-[40px]">
                      <button
                        type="button"
                        onClick={() => setEditStatus('ACTIVE')}
                        className={`rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                          editStatus === 'ACTIVE'
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : 'text-[#848E96] hover:text-[#CFD5DB]'
                        }`}
                      >
                        <Power className="w-3 h-3" aria-hidden="true" />
                        Active
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditStatus('INACTIVE')}
                        className={`rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                          editStatus === 'INACTIVE'
                            ? 'bg-[#222830] text-[#F5F7F6] border border-[#343C46]'
                            : 'text-[#848E96] hover:text-[#CFD5DB]'
                        }`}
                      >
                        Inactive
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-xs font-semibold text-[#CFD5DB] inline-flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                      Access permissions
                    </span>
                    <span className="text-[11px] font-mono text-[#848E96]">
                      {editPermissions.length} of {CUSTOM_STAFF_PERMISSIONS.length} selected
                    </span>
                  </div>

                  <div
                    className="space-y-1.5"
                    data-testid="edit-staff-permissions-list"
                  >
                    {CUSTOM_STAFF_PERMISSIONS.map((perm) => {
                      const checked = editPermissions.includes(perm.key);
                      return (
                        <label
                          key={perm.key}
                          className={`flex items-start gap-3 px-3 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                            checked
                              ? 'bg-emerald-500/8 border-emerald-500/35'
                              : 'bg-[#0B0D0F] border-[#1F252B] hover:border-[#2C343D]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleEditPermission(perm.key)}
                            className="sr-only"
                          />
                          <span
                            aria-hidden="true"
                            className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border transition-colors ${
                              checked
                                ? 'bg-emerald-500 border-emerald-500 text-[#05120C]'
                                : 'bg-[#13171B] border-[#303841]'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3 stroke-[3]" />}
                          </span>
                          <div className="min-w-0">
                            <span className="block text-xs font-semibold text-[#F5F7F6]">
                              {perm.label}
                            </span>
                            <span className="block text-[11px] text-[#848E96] mt-0.5">
                              {perm.description}
                            </span>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="px-5 py-3.5 flex items-center justify-end gap-2 border-t border-[#1E2328] bg-[#111315] shrink-0">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="min-h-[40px] px-4 rounded-xl bg-[#161A1E] hover:bg-[#1E2329] border border-[#262D35] text-xs font-semibold text-[#CFD5DB] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingEdit}
                  data-testid="edit-staff-submit-btn"
                  className="min-h-[40px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#05120C] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                >
                  <Check className="w-4 h-4" aria-hidden="true" />
                  <span>{submittingEdit ? 'Saving...' : 'Save Changes'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Remove Staff Access Confirmation Modal */}
      {removeTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="remove-staff-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#111315] border border-[#242A30] shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-500/12 border border-red-500/25 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-red-400" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2
                  id="remove-staff-title"
                  className="text-base font-bold text-[#F5F7F6]"
                >
                  Remove staff access?
                </h2>
                <p className="text-xs text-[#9AA3AC] mt-1 leading-relaxed">
                  Removing <span className="font-semibold text-[#F5F7F6]">{removeTarget.name}</span>{' '}
                  ({formatPhoneDisplay(removeTarget.phone)}) revokes their login and active sessions immediately. Past check-in, payment, and audit records will remain preserved.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#1E2328]">
              <button
                type="button"
                onClick={() => setRemoveTarget(null)}
                className="min-h-[38px] px-4 rounded-xl bg-[#161A1E] hover:bg-[#1E2329] border border-[#262D35] text-xs font-semibold text-[#CFD5DB] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={removingId === removeTarget.id}
                onClick={() => void handleConfirmRemove()}
                data-testid="confirm-remove-staff-btn"
                className="min-h-[38px] px-4 rounded-xl bg-red-500 hover:bg-red-400 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {removingId === removeTarget.id ? 'Removing...' : 'Remove Access'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
