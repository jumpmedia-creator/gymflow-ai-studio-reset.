import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Check,
  Download,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  DirectWhatsAppMessageType,
  GymMemberRecord,
  MembershipPlan,
  MembershipRecord,
  PaymentMethod,
  PlanDurationType,
  StaffPermission,
  UserRole,
} from '../../types/saas';
import type { MemberDisplayStatus } from '../../services/calculations/ownerDashboardCalculations';
import {
  calculateInvoiceFinancials,
  formatCurrencyMinor,
} from '../../services/calculations/paymentCalculations';
import { calculateMembershipEndDate } from '../../services/calculations/membershipCalculations';
import {
  addCalendarDays,
  formatDisplayDate,
} from '../../services/calculations/dateCalculations';
import { apiDownloadCsv, apiFetch, ApiError } from '../../utils/apiClient';
import { AddMemberWizardModal } from './AddMemberWizardModal';
import {
  MemberDirectoryCard,
  type MemberDirectoryCardData,
} from './MemberDirectoryCard';
import {
  MemberDetailsView,
  type MemberDetailsResponse,
} from './MemberDetailsView';
import { DirectWhatsAppModal } from './DirectWhatsAppModal';

interface OpenInvoiceSummary {
  id: string;
  invoiceNumber: string;
  dueDate: string;
  totalMinor: number;
  amountPaidMinor: number;
  balanceDueMinor: number;
  status: string;
}

interface EnrichedMemberRow extends GymMemberRecord {
  currentMembership: MembershipRecord | null;
  effectiveMembershipStatus: string;
  displayStatus: MemberDisplayStatus;
  statusLabel: string;
  daysRemaining: number;
  daysOverdue: number;
  inGracePeriod: boolean;
  graceDaysRemaining: number;
  isAutoFrozen: boolean;
  canCheckIn: boolean;
  canManualFreeze: boolean;
  canManualUnfreeze: boolean;
  requiresPaymentToReactivate: boolean;
  totalPaidMinor: number;
  lastPaymentAmountMinor: number | null;
  lastPaymentDateIso: string | null;
  nextPaymentDueIso: string | null;
  outstandingMinor: number;
  openInvoiceCount: number;
  openInvoices: OpenInvoiceSummary[];
  visitCount: number;
}

interface MembersResponse {
  items: EnrichedMemberRow[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface PaymentTarget {
  memberId: string;
  memberName: string;
  memberCode: string;
  displayStatus: MemberDisplayStatus;
  statusLabel: string;
  isTrial: boolean;
  trialDaysRemaining: number | null;
  trialEndDateIso: string | null;
  requiresPaymentToReactivate: boolean;
  currentPlanId: string | null;
  currentPlanName: string | null;
  outstandingMinor: number;
  openInvoices: OpenInvoiceSummary[];
}

type PaidBillingDurationType = Exclude<PlanDurationType, 'TRIAL'>;

function computePlanDefaultTotalMinor(
  plan: MembershipPlan | null,
  taxRatePercent: number,
  todayIso: string
): number {
  if (!plan) return 0;
  const taxRate = plan.taxable ? taxRatePercent : 0;
  const fin = calculateInvoiceFinancials({
    items: [
      {
        description: `${plan.name} Membership`,
        quantity: 1,
        unitPriceMinor: plan.priceMinor,
        amountMinor: plan.priceMinor,
      },
    ],
    discountMinor: 0,
    taxRatePercent: taxRate,
    amountPaidMinor: 0,
    voided: false,
    dueDateIso: addCalendarDays(todayIso, 7),
    gymLocalTodayIso: todayIso,
  });
  return fin.totalMinor;
}

interface FreezeTarget {
  memberName: string;
  membershipId: string;
}

interface DeleteTarget {
  memberId: string;
  memberName: string;
  isDeleted: boolean;
}

interface GymMembersSectionProps {
  gymId: string;
  gymName?: string;
  currency: string;
  taxRatePercent?: number;
  todayIso: string;
  permissions: StaffPermission[];
  actorRole: UserRole;
  routeMemberId?: string | null;
  onRouteMemberChange?: (memberId: string | null) => void;
  initialFocusMemberId?: string | null;
  initialFocusAction?: 'DETAILS' | 'PAYMENT' | null;
  onClearInitialFocus?: () => void;
  onDataChanged?: () => void;
}

export function GymMembersSection({
  gymId,
  gymName,
  currency,
  taxRatePercent = 0,
  todayIso,
  permissions,
  actorRole,
  routeMemberId = null,
  onRouteMemberChange,
  initialFocusMemberId = null,
  initialFocusAction = null,
  onClearInitialFocus,
  onDataChanged,
}: GymMembersSectionProps) {
  const hasPerm = (p: StaffPermission) => permissions.includes(p);
  const canViewMembers = hasPerm('members.view');
  const canProvisionMembers = hasPerm('members.create');
  const canRecordPayment = hasPerm('payments.create');
  const canRenew = hasPerm('membership.renew');
  const canEditMember = hasPerm('members.edit');
  const canFreeze = hasPerm('membership.freeze');
  const canDelete = hasPerm('members.archive');
  const canSendDirectWhatsApp =
    actorRole === 'GYM_OWNER' || actorRole === 'SUPER_ADMIN';

  const [rows, setRows] = useState<EnrichedMemberRow[]>([]);
  const [plans, setPlans] = useState<MembershipPlan[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [directWhatsAppTarget, setDirectWhatsAppTarget] = useState<{
    memberId: string;
    initialMessageType: DirectWhatsAppMessageType;
  } | null>(null);

  // Dedicated Member Details view (preserves directory search/filter/page state on Back)
  const [detailsMemberId, setDetailsMemberId] = useState<string | null>(
    routeMemberId
  );
  const [detailsRefreshKey, setDetailsRefreshKey] = useState(0);

  const openMemberDetails = useCallback(
    (memberId: string) => {
      setDetailsMemberId(memberId);
      onRouteMemberChange?.(memberId);
    },
    [onRouteMemberChange]
  );

  const closeMemberDetails = useCallback(() => {
    setDetailsMemberId(null);
    onRouteMemberChange?.(null);
  }, [onRouteMemberChange]);

  useEffect(() => {
    setDetailsMemberId(routeMemberId ?? null);
  }, [routeMemberId]);

  // Three-step Add Member wizard modal
  const [showAdd, setShowAdd] = useState(false);

  // Edit Member modal
  const [editTarget, setEditTarget] = useState<GymMemberRecord | null>(null);
  const [eName, setEName] = useState('');
  const [ePhone, setEPhone] = useState('');
  const [eEmail, setEEmail] = useState('');
  const [eDob, setEDob] = useState('');
  const [eGender, setEGender] = useState('Unspecified');
  const [eAddress, setEAddress] = useState('');
  const [eEmergency, setEEmergency] = useState('');
  const [eNotes, setENotes] = useState('');
  const [submittingEdit, setSubmittingEdit] = useState(false);

  // Unified Record Payment / Trial-to-Paid / Renew modal
  const [payTarget, setPayTarget] = useState<PaymentTarget | null>(null);
  const [payMode, setPayMode] = useState<'INVOICE' | 'RENEW'>('RENEW');
  const [payInvoiceId, setPayInvoiceId] = useState('');
  const [payPlanId, setPayPlanId] = useState('');
  const [payDurationType, setPayDurationType] =
    useState<PaidBillingDurationType>('MONTHLY');
  const [payDurationValue, setPayDurationValue] = useState('1');
  const [payTotalFeeInr, setPayTotalFeeInr] = useState('');
  const [payAmountInr, setPayAmountInr] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('UPI');
  const [payVerificationStatus, setPayVerificationStatus] = useState<
    'SUCCESS' | 'PENDING'
  >('SUCCESS');
  const [payDate, setPayDate] = useState(todayIso);
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payIdempotencyKey, setPayIdempotencyKey] = useState('');
  const [payModalError, setPayModalError] = useState<string | null>(null);
  const [submittingPay, setSubmittingPay] = useState(false);

  // Freeze / Unfreeze / Delete confirmation modals
  const [freezeTarget, setFreezeTarget] = useState<FreezeTarget | null>(null);
  const [fStart, setFStart] = useState(todayIso);
  const [fEnd, setFEnd] = useState(todayIso);
  const [fReason, setFReason] = useState('Travel');
  const [submittingFreeze, setSubmittingFreeze] = useState(false);

  const [unfreezeTarget, setUnfreezeTarget] = useState<FreezeTarget | null>(null);
  const [submittingUnfreeze, setSubmittingUnfreeze] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [submittingDelete, setSubmittingDelete] = useState(false);

  const [showFilterMenu, setShowFilterMenu] = useState(false);
  const filterMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showFilterMenu) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        filterMenuRef.current &&
        !filterMenuRef.current.contains(event.target as Node)
      ) {
        setShowFilterMenu(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowFilterMenu(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showFilterMenu]);

  const memberFilterOptions: Array<{ value: string; label: string }> = [
    { value: 'ALL', label: 'All Members' },
    { value: 'ACTIVE', label: 'Active' },
    { value: 'TRIAL', label: 'Trial' },
    { value: 'PENDING_PAYMENT', label: 'Pending Payment' },
    { value: 'EXPIRING_SOON', label: 'Expiring Soon' },
    { value: 'EXPIRED', label: 'Expired' },
    { value: 'FROZEN', label: 'Frozen' },
    { value: 'DELETED', label: 'Deleted' },
  ];
  const activeMemberFilterLabel =
    memberFilterOptions.find((opt) => opt.value === statusFilter)?.label ??
    'All Members';

  const loadMembers = useCallback(async () => {
    if (!canViewMembers) {
      setLoading(false);
      setRows([]);
      setTotal(0);
      setTotalPages(1);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: '12',
        status: statusFilter,
        q: search,
      });
      const data = await apiFetch<MembersResponse>(
        `/api/gym/${gymId}/members?${qs.toString()}`
      );
      setRows(data.items);
      setTotal(data.total);
      setTotalPages(data.totalPages);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load members.');
    } finally {
      setLoading(false);
    }
  }, [canViewMembers, gymId, page, statusFilter, search]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  useEffect(() => {
    if (!hasPerm('membership.view') && !hasPerm('members.create')) return;
    void apiFetch<{ plans: MembershipPlan[] }>(`/api/gym/${gymId}/plans`)
      .then((res) => {
        const activePlans = res.plans.filter((p) => p.status === 'ACTIVE');
        setPlans(activePlans);
        if (activePlans[0]) {
          setPayPlanId((prev) => prev || activePlans[0].id);
        }
      })
      .catch(() => {});
  }, [gymId]);

  const paidPlans = plans.filter((p) => p.durationType !== 'TRIAL');
  const selectablePaidPlans = paidPlans.length > 0 ? paidPlans : plans;

  const openPaymentModal = useCallback(
    (target: PaymentTarget) => {
      const planPool = plans.filter((p) => p.durationType !== 'TRIAL');
      const effectivePool = planPool.length > 0 ? planPool : plans;

      const defaultPlanId =
        (target.currentPlanId && effectivePool.some((p) => p.id === target.currentPlanId)
          ? target.currentPlanId
          : effectivePool[0]?.id) ?? '';
      const defaultPlan = effectivePool.find((p) => p.id === defaultPlanId) ?? null;

      // If a Pending Payment member already has an open invoice, default to paying that open
      // invoice so verified payment activates the membership without generating a duplicate invoice.
      const isPendingPaymentWithOpenInvoice =
        target.displayStatus === 'PENDING_PAYMENT' &&
        target.openInvoices.length > 0 &&
        canRecordPayment;

      const shouldDefaultRenew =
        !isPendingPaymentWithOpenInvoice &&
        (target.requiresPaymentToReactivate ||
          target.openInvoices.length === 0 ||
          !canRecordPayment);

      const mode: 'INVOICE' | 'RENEW' =
        shouldDefaultRenew && canRenew ? 'RENEW' : 'INVOICE';

      const firstInv = target.openInvoices[0];
      const defaultTotalMinor = computePlanDefaultTotalMinor(
        defaultPlan,
        taxRatePercent,
        todayIso
      );
      const defaultAmountMinor =
        mode === 'INVOICE'
          ? firstInv?.balanceDueMinor ?? target.outstandingMinor
          : defaultTotalMinor;
      const defaultDurType: PaidBillingDurationType =
        defaultPlan && defaultPlan.durationType !== 'TRIAL'
          ? defaultPlan.durationType
          : 'MONTHLY';
      const defaultDurVal =
        defaultPlan && defaultPlan.durationType !== 'TRIAL'
          ? Math.max(1, defaultPlan.durationValue || 1)
          : 1;

      setPayTarget(target);
      setPayMode(mode);
      setPayInvoiceId(firstInv?.id ?? '');
      setPayPlanId(defaultPlanId);
      setPayDurationType(defaultDurType);
      setPayDurationValue(String(defaultDurVal));
      setPayTotalFeeInr(
        defaultTotalMinor > 0
          ? String(Number((defaultTotalMinor / 100).toFixed(2)))
          : ''
      );
      setPayAmountInr(
        defaultAmountMinor > 0
          ? String(Number((defaultAmountMinor / 100).toFixed(2)))
          : ''
      );
      setPayMethod('UPI');
      setPayVerificationStatus('SUCCESS');
      setPayDate(todayIso);
      setPayRef('');
      setPayNotes('');
      setPayModalError(null);
      setPayIdempotencyKey(`member-pay-${target.memberId}-${Date.now()}`);
    },
    [canRecordPayment, canRenew, plans, taxRatePercent, todayIso]
  );

  const openPaymentForRow = useCallback(
    (member: MemberDirectoryCardData) => {
      const enriched = rows.find((r) => r.id === member.id);
      const isTrial =
        member.displayStatus === 'TRIAL' ||
        Boolean(member.currentMembership?.isTrial);
      openPaymentModal({
        memberId: member.id,
        memberName: member.name,
        memberCode: member.memberCode,
        displayStatus: member.displayStatus,
        statusLabel: member.statusLabel,
        isTrial,
        trialDaysRemaining: isTrial
          ? (enriched?.daysRemaining ?? member.daysRemaining ?? null)
          : null,
        trialEndDateIso: isTrial
          ? (member.currentMembership?.endDate ?? null)
          : null,
        requiresPaymentToReactivate:
          enriched?.requiresPaymentToReactivate ?? false,
        currentPlanId: member.currentMembership?.planId ?? null,
        currentPlanName: member.currentMembership?.planName ?? null,
        outstandingMinor: member.outstandingMinor,
        openInvoices: member.openInvoices,
      });
    },
    [openPaymentModal, rows]
  );

  // Handle deep-link from Dashboard "Expiring Soon" quick action
  useEffect(() => {
    if (!initialFocusMemberId) return;
    if (initialFocusAction === 'PAYMENT') {
      void apiFetch<MemberDetailsResponse>(
        `/api/gym/${gymId}/members/${initialFocusMemberId}/details`
      )
        .then((det) => {
          openMemberDetails(det.member.id);
          const isTrial =
            det.statusSummary.status === 'TRIAL' ||
            Boolean(det.currentMembership?.isTrial);
          openPaymentModal({
            memberId: det.member.id,
            memberName: det.member.name,
            memberCode: det.member.memberCode,
            displayStatus: det.statusSummary.status,
            statusLabel: det.statusSummary.label,
            isTrial,
            trialDaysRemaining: isTrial ? det.statusSummary.daysRemaining : null,
            trialEndDateIso: isTrial
              ? (det.currentMembership?.endDate ?? null)
              : null,
            requiresPaymentToReactivate:
              det.statusSummary.requiresPaymentToReactivate,
            currentPlanId: det.currentMembership?.planId ?? null,
            currentPlanName: det.currentMembership?.planName ?? null,
            outstandingMinor: det.financialSummary.outstandingMinor,
            openInvoices: det.openInvoices.map((i) => ({
              id: i.id,
              invoiceNumber: i.invoiceNumber,
              dueDate: i.dueDate,
              totalMinor: i.totalMinor,
              amountPaidMinor: i.amountPaidMinor,
              balanceDueMinor: i.balanceDueMinor,
              status: i.status,
            })),
          });
        })
        .catch(() => {
          openMemberDetails(initialFocusMemberId);
        })
        .finally(() => {
          onClearInitialFocus?.();
        });
    } else {
      openMemberDetails(initialFocusMemberId);
      onClearInitialFocus?.();
    }
  }, [
    gymId,
    initialFocusAction,
    initialFocusMemberId,
    onClearInitialFocus,
    openMemberDetails,
    openPaymentModal,
  ]);

  const refreshAll = async () => {
    await loadMembers();
    setDetailsRefreshKey((k) => k + 1);
    onDataChanged?.();
  };

  const openEditModal = (member: GymMemberRecord) => {
    setEditTarget(member);
    setEName(member.name);
    setEPhone(member.phone);
    setEEmail(member.email ?? '');
    setEDob(member.dateOfBirth ?? '');
    setEGender(member.gender ?? 'Unspecified');
    setEAddress(member.address ?? '');
    setEEmergency(member.emergencyContact ?? '');
    setENotes(member.notes ?? '');
  };

  const openPaymentForDetails = (det: MemberDetailsResponse) => {
    const isTrial =
      det.statusSummary.status === 'TRIAL' ||
      Boolean(det.currentMembership?.isTrial);
    openPaymentModal({
      memberId: det.member.id,
      memberName: det.member.name,
      memberCode: det.member.memberCode,
      displayStatus: det.statusSummary.status,
      statusLabel: det.statusSummary.label,
      isTrial,
      trialDaysRemaining: isTrial ? det.statusSummary.daysRemaining : null,
      trialEndDateIso: isTrial
        ? (det.currentMembership?.endDate ?? null)
        : null,
      requiresPaymentToReactivate: det.statusSummary.requiresPaymentToReactivate,
      currentPlanId: det.currentMembership?.planId ?? null,
      currentPlanName: det.currentMembership?.planName ?? null,
      outstandingMinor: det.financialSummary.outstandingMinor,
      openInvoices: det.openInvoices.map((i) => ({
        id: i.id,
        invoiceNumber: i.invoiceNumber,
        dueDate: i.dueDate,
        totalMinor: i.totalMinor,
        amountPaidMinor: i.amountPaidMinor,
        balanceDueMinor: i.balanceDueMinor,
        status: i.status,
      })),
    });
  };

  const handleEditMemberSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editTarget || submittingEdit) return;
    if (eDob.trim() && eDob.trim() > todayIso) {
      setError('Date of birth cannot be in the future.');
      return;
    }
    setError(null);
    setNotice(null);
    setSubmittingEdit(true);
    try {
      await apiFetch(`/api/gym/${gymId}/members/${editTarget.id}`, {
        method: 'PATCH',
        body: {
          name: eName.trim(),
          phone: ePhone.trim(),
          email: eEmail.trim(),
          dateOfBirth: eDob.trim(),
          gender: eGender,
          address: eAddress.trim(),
          emergencyContact: eEmergency.trim(),
          notes: eNotes.trim(),
        },
      });
      setNotice(`Updated member profile for ${eName.trim()}.`);
      setEditTarget(null);
      await refreshAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update member.');
    } finally {
      setSubmittingEdit(false);
    }
  };

  const handlePaymentSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!payTarget || submittingPay) return;
    const amountMinor = Math.round(Number(payAmountInr) * 100);
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
      setPayModalError('Enter a valid payment amount greater than 0.');
      return;
    }

    setError(null);
    setPayModalError(null);
    setNotice(null);

    if (payMode === 'RENEW') {
      if (!payPlanId) {
        setPayModalError('Select a paid membership plan.');
        return;
      }
      const totalFeeMinor = Math.round(Number(payTotalFeeInr) * 100);
      if (!Number.isFinite(totalFeeMinor) || totalFeeMinor <= 0) {
        setPayModalError('Enter a valid total fee greater than 0.');
        return;
      }
      if (amountMinor > totalFeeMinor) {
        setPayModalError('Amount received cannot exceed the total fee.');
        return;
      }
      const parsedDurationVal =
        payDurationType === 'CUSTOM_DAYS'
          ? Math.round(Number(payDurationValue))
          : Math.max(1, Math.round(Number(payDurationValue) || 1));
      if (
        payDurationType === 'CUSTOM_DAYS' &&
        (!Number.isInteger(parsedDurationVal) ||
          parsedDurationVal < 1 ||
          parsedDurationVal > 365)
      ) {
        setPayModalError('Custom billing duration must be between 1 and 365 days.');
        return;
      }

      setSubmittingPay(true);
      try {
        const res = await apiFetch<{
          ok: boolean;
          trialConverted?: boolean;
          invoice?: { balanceDueMinor: number; invoiceNumber: string };
        }>(`/api/gym/${gymId}/memberships/renew`, {
          method: 'POST',
          body: {
            memberId: payTarget.memberId,
            planId: payPlanId,
            billingDurationType: payDurationType,
            billingDurationValue: parsedDurationVal,
            customTotalFeeMinor: totalFeeMinor,
            immediateRenewal: payTarget.requiresPaymentToReactivate,
            initialPaymentMinor: amountMinor,
            paymentMethod: payMethod,
            paymentDate: payDate || todayIso,
            paymentStatus: payVerificationStatus,
            transactionReference:
              payRef.trim() || `PAY-${Date.now().toString().slice(-5)}`,
            notes: payNotes.trim() || undefined,
            idempotencyKey: payIdempotencyKey,
          },
        });
        if (payTarget.isTrial) {
          if (res.trialConverted) {
            setNotice(
              `Verified payment of ${formatCurrencyMinor(amountMinor, currency)} recorded and ${payTarget.memberName} transitioned to Paid membership.`
            );
          } else if (payVerificationStatus === 'PENDING') {
            setNotice(
              `Pending payment of ${formatCurrencyMinor(amountMinor, currency)} logged for ${payTarget.memberName}. Trial status and expiry date remain preserved until verified payment settles the invoice.`
            );
          } else {
            const rem = res.invoice?.balanceDueMinor ?? 0;
            setNotice(
              `Partial payment of ${formatCurrencyMinor(amountMinor, currency)} recorded for ${payTarget.memberName} (${formatCurrencyMinor(rem, currency)} remaining). Trial expiry date remains preserved until full payment is verified.`
            );
          }
        } else {
          setNotice(
            payTarget.requiresPaymentToReactivate
              ? `Payment of ${formatCurrencyMinor(amountMinor, currency)} recorded and ${payTarget.memberName} reactivated.`
              : `Recorded ${formatCurrencyMinor(amountMinor, currency)} renewal payment for ${payTarget.memberName}.`
          );
        }
        setPayTarget(null);
        await refreshAll();
      } catch (err) {
        setPayModalError(
          err instanceof ApiError ? err.message : 'Payment failed.'
        );
      } finally {
        setSubmittingPay(false);
      }
      return;
    }

    // Pay against existing open invoice
    const selectedInv =
      payTarget.openInvoices.find((inv) => inv.id === payInvoiceId) ??
      payTarget.openInvoices[0] ??
      null;
    if (selectedInv && amountMinor > selectedInv.balanceDueMinor) {
      setPayModalError('Amount received cannot exceed the remaining invoice balance.');
      return;
    }

    setSubmittingPay(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        convertedMembership?: { planName: string } | null;
        invoice?: { balanceDueMinor: number };
      }>(`/api/gym/${gymId}/payments`, {
        method: 'POST',
        body: {
          invoiceId: payInvoiceId || undefined,
          memberId: payTarget.memberId,
          amountMinor,
          paymentMethod: payMethod,
          paymentDate: payDate || todayIso,
          status: payVerificationStatus,
          transactionReference:
            payRef.trim() || `TXN-${Date.now().toString().slice(-5)}`,
          notes: payNotes.trim() || undefined,
          idempotencyKey: payIdempotencyKey,
        },
      });
      if (res.convertedMembership) {
        setNotice(
          `Verified payment of ${formatCurrencyMinor(amountMinor, currency)} settled the balance and transitioned ${payTarget.memberName} to ${res.convertedMembership.planName}.`
        );
      } else if (payTarget.isTrial && payVerificationStatus === 'PENDING') {
        setNotice(
          `Pending payment of ${formatCurrencyMinor(amountMinor, currency)} logged for ${payTarget.memberName}. Trial status and expiry date remain preserved until verified.`
        );
      } else if (payTarget.isTrial && (res.invoice?.balanceDueMinor ?? 0) > 0) {
        setNotice(
          `Partial payment of ${formatCurrencyMinor(amountMinor, currency)} recorded for ${payTarget.memberName} (${formatCurrencyMinor(res.invoice!.balanceDueMinor, currency)} remaining). Trial expiry date remains preserved until settled.`
        );
      } else {
        setNotice(
          `Recorded ${formatCurrencyMinor(amountMinor, currency)} payment for ${payTarget.memberName}.`
        );
      }
      setPayTarget(null);
      await refreshAll();
    } catch (err) {
      setPayModalError(
        err instanceof ApiError ? err.message : 'Payment failed.'
      );
    } finally {
      setSubmittingPay(false);
    }
  };

  const handleFreezeSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!freezeTarget || submittingFreeze) return;
    setError(null);
    setNotice(null);
    setSubmittingFreeze(true);
    try {
      await apiFetch(
        `/api/gym/${gymId}/memberships/${freezeTarget.membershipId}/freeze`,
        {
          method: 'POST',
          body: {
            freezeStartDate: fStart,
            freezeEndDate: fEnd,
            reason: fReason,
          },
        }
      );
      setNotice(
        `Froze membership for ${freezeTarget.memberName} and extended expiry.`
      );
      setFreezeTarget(null);
      await refreshAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Freeze failed.');
    } finally {
      setSubmittingFreeze(false);
    }
  };

  const handleConfirmUnfreeze = async () => {
    if (!unfreezeTarget || submittingUnfreeze) return;
    setError(null);
    setNotice(null);
    setSubmittingUnfreeze(true);
    try {
      await apiFetch(
        `/api/gym/${gymId}/memberships/${unfreezeTarget.membershipId}/unfreeze`,
        { method: 'POST' }
      );
      setNotice(
        `Unfroze membership for ${unfreezeTarget.memberName} and restored check-in access.`
      );
      setUnfreezeTarget(null);
      await refreshAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unfreeze failed.');
    } finally {
      setSubmittingUnfreeze(false);
    }
  };

  const handleConfirmDeleteOrRestore = async () => {
    if (!deleteTarget || submittingDelete) return;
    setError(null);
    setNotice(null);
    setSubmittingDelete(true);
    try {
      const restore = deleteTarget.isDeleted;
      await apiFetch(`/api/gym/${gymId}/members/${deleteTarget.memberId}/archive`, {
        method: 'POST',
        body: { restore },
      });
      setNotice(
        restore
          ? `Restored ${deleteTarget.memberName} to the active directory.`
          : `Removed ${deleteTarget.memberName} from active directory (payment & attendance history preserved).`
      );
      const wasDeleted = !restore;
      setDeleteTarget(null);
      if (wasDeleted && detailsMemberId === deleteTarget.memberId) {
        closeMemberDetails();
      }
      await refreshAll();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to update member status.'
      );
    } finally {
      setSubmittingDelete(false);
    }
  };

  const handleExportCsv = async () => {
    try {
      await apiDownloadCsv(
        `/api/gym/${gymId}/members/export.csv`,
        `gymflow-members-${gymId}.csv`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Export failed.');
    }
  };

  const selectedPayPlan =
    selectablePaidPlans.find((p) => p.id === payPlanId) ??
    selectablePaidPlans[0] ??
    null;
  const selectedPayInvoice =
    payTarget?.openInvoices.find((inv) => inv.id === payInvoiceId) ??
    payTarget?.openInvoices[0] ??
    null;
  const modalTotalFeeMinor = Math.max(
    0,
    Math.round((Number(payTotalFeeInr) || 0) * 100)
  );
  const modalDueMinor =
    payMode === 'INVOICE'
      ? selectedPayInvoice?.balanceDueMinor ?? payTarget?.outstandingMinor ?? 0
      : modalTotalFeeMinor;
  const modalReceivedMinor = Math.max(
    0,
    Math.round((Number(payAmountInr) || 0) * 100)
  );
  const modalRemainingMinor = Math.max(0, modalDueMinor - modalReceivedMinor);
  const modalPreviewEndIso = (() => {
    if (payMode !== 'RENEW') return null;
    const durVal = Math.max(1, Math.round(Number(payDurationValue) || 1));
    try {
      return calculateMembershipEndDate(
        payDate || todayIso,
        payDurationType,
        durVal
      );
    } catch {
      return null;
    }
  })();

  return (
    <div className="space-y-4">
      {error && (
        <p
          role="alert"
          className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-4 py-3"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          data-testid="member-created-notice"
          className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-4 py-3"
        >
          {notice}
        </p>
      )}

      {/* Dedicated Member Details Screen (preserves directory search/filter/page when clicking Back) */}
      {detailsMemberId ? (
        <MemberDetailsView
          gymId={gymId}
          memberId={detailsMemberId}
          refreshKey={detailsRefreshKey}
          canEdit={canEditMember}
          canRecordPayment={canRecordPayment}
          canRenew={canRenew}
          canFreeze={canFreeze}
          canDelete={canDelete}
          onBack={closeMemberDetails}
          onRequestEdit={(member) => openEditModal(member)}
          onRequestPayment={(det) => openPaymentForDetails(det)}
          onRequestFreeze={(det) => {
            if (!det.currentMembership) return;
            setFreezeTarget({
              memberName: det.member.name,
              membershipId: det.currentMembership.id,
            });
            setFStart(todayIso);
            setFEnd(todayIso);
            setFReason('Travel');
          }}
          onRequestUnfreeze={(det) => {
            if (!det.currentMembership) return;
            setUnfreezeTarget({
              memberName: det.member.name,
              membershipId: det.currentMembership.id,
            });
          }}
          onRequestDeleteOrRestore={(det) => {
            setDeleteTarget({
              memberId: det.member.id,
              memberName: det.member.name,
              isDeleted: det.member.accountStatus === 'ARCHIVED',
            });
          }}
          onRequestDirectWhatsApp={
            canSendDirectWhatsApp
              ? (det) => {
                  const defaultType: DirectWhatsAppMessageType =
                    det.financialSummary.outstandingMinor > 0 ||
                    det.statusSummary.status === 'PENDING_PAYMENT'
                      ? 'PAYMENT_REMINDER'
                      : det.statusSummary.status === 'EXPIRING_SOON' ||
                          det.statusSummary.status === 'EXPIRED_GRACE' ||
                          det.statusSummary.status === 'FROZEN_PAYMENT_REQUIRED'
                        ? 'MEMBERSHIP_EXPIRY'
                        : 'GENERAL';
                  setDirectWhatsAppTarget({
                    memberId: det.member.id,
                    initialMessageType: defaultType,
                  });
                }
              : undefined
          }
        />
      ) : !canViewMembers ? (
        <section className="rounded-2xl bg-[#111315] border border-[#22272B] p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#F5F7F6]">
                Member Registration
              </h2>
              <p className="text-xs text-[#8C949C] mt-1">
                {canProvisionMembers
                  ? 'You have permission to add new members. Member directory browsing requires the View members permission.'
                  : 'Member directory browsing requires the View members permission.'}
              </p>
            </div>
            {canProvisionMembers && (
              <button
                type="button"
                onClick={() => setShowAdd(true)}
                data-testid="add-member-button"
                className="min-h-[42px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Add Member</span>
              </button>
            )}
          </div>
        </section>
      ) : (
        <>
          {/* Compact Search, Filter Icon & Actions Toolbar */}
          <div className="space-y-2.5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
              <div className="flex flex-row flex-1 items-center gap-2 min-w-0">
                <div className="relative flex-1 md:max-w-sm min-w-0">
                  <Search
                    className="w-4 h-4 text-[#737C85] absolute left-3.5 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    data-testid="members-search-input"
                    value={search}
                    onChange={(e) => {
                      setPage(1);
                      setSearch(e.target.value);
                    }}
                    placeholder="Search name, member ID, phone..."
                    className="w-full min-h-[42px] pl-10 pr-3.5 rounded-xl bg-[#111315] border border-[#22272B] text-sm text-[#F5F7F6] placeholder:text-[#636C75] focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div ref={filterMenuRef} className="relative shrink-0">
                  <button
                    type="button"
                    data-testid="members-filter-btn"
                    aria-label={`Filter members (${activeMemberFilterLabel})`}
                    aria-haspopup="menu"
                    aria-expanded={showFilterMenu}
                    title={`Filter: ${activeMemberFilterLabel}`}
                    onClick={() => setShowFilterMenu((prev) => !prev)}
                    className={`relative min-h-[42px] w-[42px] rounded-xl border inline-flex items-center justify-center cursor-pointer transition-colors ${
                      statusFilter !== 'ALL' || showFilterMenu
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                        : 'bg-[#111315] hover:bg-[#181C20] border-[#22272B] text-[#D6DCE2]'
                    }`}
                  >
                    <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
                    {statusFilter !== 'ALL' && (
                      <span
                        aria-hidden="true"
                        className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-emerald-400"
                      />
                    )}
                  </button>

                  {showFilterMenu && (
                    <div
                      role="menu"
                      aria-label="Member status filters"
                      data-testid="members-filter-popover"
                      className="absolute right-0 mt-2 w-48 rounded-2xl bg-[#13171B] border border-[#262D34] shadow-xl p-1.5 z-30"
                    >
                      {memberFilterOptions.map((opt) => {
                        const selected = statusFilter === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            role="menuitemradio"
                            aria-checked={selected}
                            data-testid={`members-filter-option-${opt.value.toLowerCase()}`}
                            onClick={() => {
                              setPage(1);
                              setStatusFilter(opt.value);
                              setShowFilterMenu(false);
                            }}
                            className={`w-full min-h-[38px] px-3 rounded-xl text-left text-xs font-medium flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                              selected
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'text-[#D6DCE2] hover:bg-[#1B2127]'
                            }`}
                          >
                            <span>{opt.label}</span>
                            {selected && (
                              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {hasPerm('members.export') && (
                  <button
                    type="button"
                    onClick={() => void handleExportCsv()}
                    className="flex-1 sm:flex-initial min-h-[42px] px-3.5 rounded-xl bg-[#14181C] hover:bg-[#1C2127] border border-[#242A30] text-xs font-semibold text-[#D6DCE2] inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Export CSV</span>
                  </button>
                )}
                {canProvisionMembers && (
                  <button
                    type="button"
                    onClick={() => setShowAdd(true)}
                    data-testid="add-member-button"
                    className="flex-1 sm:flex-initial min-h-[42px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    <span>Add Member</span>
                  </button>
                )}
              </div>
            </div>

            {statusFilter !== 'ALL' && (
              <div className="flex items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 font-medium">
                  <span>Filter: {activeMemberFilterLabel}</span>
                  <button
                    type="button"
                    aria-label="Clear member filter"
                    onClick={() => {
                      setPage(1);
                      setStatusFilter('ALL');
                    }}
                    className="hover:text-white cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              </div>
            )}
          </div>

          {/* Clean, Compact Members Cards Grid */}
          <section data-testid="members-directory-list" className="space-y-4">
            {loading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 space-y-3.5 animate-pulse"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-2 flex-1">
                        <div className="h-4 w-36 rounded bg-[#1B2026]" />
                        <div className="h-3 w-24 rounded bg-[#181D22]" />
                        <div className="h-3 w-28 rounded bg-[#181D22]" />
                      </div>
                      <div className="h-4 w-14 rounded bg-[#1B2026]" />
                    </div>
                    <div className="grid grid-cols-2 gap-3 pt-3 border-t border-[#1D2227]">
                      <div className="h-8 rounded bg-[#181D22]" />
                      <div className="h-8 rounded bg-[#181D22]" />
                    </div>
                    <div className="pt-3 border-t border-[#1D2227]">
                      <div className="h-10 rounded-xl bg-[#181D22]" />
                    </div>
                  </div>
                ))}
              </div>
            ) : rows.length === 0 ? (
              <div className="rounded-2xl bg-[#111315] border border-[#22272B] py-12 px-4 text-center">
                <p
                  data-testid="members-empty-state"
                  className="text-sm text-[#848D95]"
                >
                  {statusFilter === 'DELETED'
                    ? 'No deleted members.'
                    : 'No members match this search or filter.'}
                </p>
              </div>
            ) : (
              <div
                data-testid="members-cards-grid"
                className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5"
              >
                {rows.map((m) => (
                  <MemberDirectoryCard
                    key={m.id}
                    member={m}
                    currency={currency}
                    onViewDetails={openMemberDetails}
                    onRecordPayment={openPaymentForRow}
                    showRecordPayment={canRenew || canRecordPayment}
                  />
                ))}
              </div>
            )}

            {/* Pagination Footer */}
            <div className="rounded-2xl bg-[#111315] border border-[#22272B] px-4 sm:px-5 py-3 flex flex-col sm:flex-row items-center justify-between gap-2.5 text-xs text-[#848D95]">
              <span className="font-mono tabular-nums">
                Showing {rows.length} of {total} members
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="min-h-[34px] px-3 rounded-lg bg-[#161A1E] disabled:opacity-40 text-[#E5EAE8] cursor-pointer"
                >
                  Previous
                </button>
                <span className="font-mono tabular-nums">
                  {page} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="min-h-[34px] px-3 rounded-lg bg-[#161A1E] disabled:opacity-40 text-[#E5EAE8] cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          </section>
        </>
      )}

      {/* Three-Step Add Member Onboarding Wizard */}
      {showAdd && canProvisionMembers && (
        <AddMemberWizardModal
          gymId={gymId}
          gymName={gymName}
          currency={currency}
          taxRatePercent={taxRatePercent}
          todayIso={todayIso}
          plans={plans}
          canRecordPayment={canRecordPayment}
          onClose={() => setShowAdd(false)}
          onViewMember={(memberId) => openMemberDetails(memberId)}
          onCreated={async (res) => {
            setNotice(
              `Registered ${res.member.name} (${res.member.memberCode}). They can now sign in via Member Login using Phone + OTP.`
            );
            await refreshAll();
          }}
        />
      )}

      {/* Edit Member Modal */}
      {editTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit member details"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl bg-[#121518] border border-[#262C32] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#F5F7F6]">Edit Member</h2>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="p-2 text-[#8C949C] hover:text-white cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleEditMemberSubmit} className="space-y-3.5">
              <div>
                <label className="text-xs text-[#A9B2BA]">Full Name</label>
                <input
                  required
                  value={eName}
                  onChange={(e) => setEName(e.target.value)}
                  className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
              <div>
                <label className="text-xs text-[#A9B2BA]">Mobile Number</label>
                <input
                  required
                  type="tel"
                  value={ePhone}
                  onChange={(e) => setEPhone(e.target.value)}
                  className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-[#A9B2BA]">Email (Optional)</label>
                  <input
                    type="email"
                    value={eEmail}
                    onChange={(e) => setEEmail(e.target.value)}
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                  />
                </div>
                <div>
                  <label className="text-xs text-[#A9B2BA]">
                    Date of Birth (Optional)
                  </label>
                  <input
                    type="date"
                    value={eDob}
                    max={todayIso}
                    onChange={(e) => setEDob(e.target.value)}
                    data-testid="edit-member-dob"
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6] [color-scheme:dark]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-[#A9B2BA]">Gender</label>
                  <select
                    value={eGender}
                    onChange={(e) => setEGender(e.target.value)}
                    className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                  >
                    <option value="Unspecified">Unspecified</option>
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Non-binary">Non-binary</option>
                    <option value="Prefer not to say">Prefer not to say</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs text-[#A9B2BA]">Emergency Contact</label>
                  <input
                    value={eEmergency}
                    onChange={(e) => setEEmergency(e.target.value)}
                    placeholder="Name & phone"
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs text-[#A9B2BA]">Address</label>
                <input
                  value={eAddress}
                  onChange={(e) => setEAddress(e.target.value)}
                  placeholder="Residential address"
                  className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
              <div>
                <label className="text-xs text-[#A9B2BA]">Notes</label>
                <textarea
                  rows={2}
                  value={eNotes}
                  onChange={(e) => setENotes(e.target.value)}
                  className="w-full mt-1 px-3.5 py-2.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="min-h-[42px] px-4 rounded-xl bg-[#181C20] border border-[#262D34] text-xs font-semibold text-[#CFD5DB] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingEdit}
                  className="min-h-[42px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#04140A] text-xs font-bold cursor-pointer"
                >
                  {submittingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Unified Record Payment / Trial Conversion / Renew Modal */}
      {payTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Record member payment"
          data-testid="record-payment-modal"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl bg-[#121518] border border-[#262C32] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-[#F5F7F6]">
                  {payTarget.requiresPaymentToReactivate && payMode === 'RENEW'
                    ? 'Record Payment & Reactivate'
                    : 'Record Payment'}
                </h2>
                <p className="text-xs text-[#7E8790] truncate mt-0.5">
                  {payTarget.memberName} ({payTarget.memberCode}) · {payTarget.statusLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPayModalError(null);
                  setPayTarget(null);
                }}
                className="p-2 text-[#8C949C] hover:text-white cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {payModalError && (
              <p
                role="alert"
                data-testid="record-payment-error"
                className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5"
              >
                {payModalError}
              </p>
            )}

            {payTarget.isTrial && (
              <div
                data-testid="trial-payment-notice"
                className="text-xs text-sky-200 bg-sky-500/10 border border-sky-500/25 rounded-xl px-3.5 py-2.5 space-y-1"
              >
                <p className="font-semibold text-sky-300">
                  Trial Member Payment Collection
                  {payTarget.trialEndDateIso
                    ? ` · Trial ends ${formatDisplayDate(payTarget.trialEndDateIso)}`
                    : ''}
                </p>
                <p className="text-sky-200/85 leading-relaxed">
                  The trial status and trial expiry date remain preserved until
                  verified payment completes the paid membership transition.
                </p>
              </div>
            )}

            {payTarget.requiresPaymentToReactivate && (
              <p className="text-xs text-emerald-200 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-3.5 py-2.5">
                Recording this renewal payment will update the membership period,
                automatically unfreeze/reactivate {payTarget.memberName}, and restore
                check-in access.
              </p>
            )}

            {/* Allow switching mode if member has open invoices AND can select a paid plan / renew */}
            {payTarget.openInvoices.length > 0 && canRenew && canRecordPayment && (
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0B0D0F] border border-[#22272B] text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setPayModalError(null);
                    setPayMode('INVOICE');
                    const inv =
                      payTarget.openInvoices.find((i) => i.id === payInvoiceId) ??
                      payTarget.openInvoices[0];
                    if (inv) {
                      setPayInvoiceId(inv.id);
                      setPayAmountInr(
                        String(Number((inv.balanceDueMinor / 100).toFixed(2)))
                      );
                    }
                  }}
                  className={`py-2 rounded-lg font-semibold cursor-pointer ${
                    payMode === 'INVOICE'
                      ? 'bg-emerald-500 text-[#04140A]'
                      : 'text-[#9AA3AC] hover:text-white'
                  }`}
                >
                  Pay Open Dues
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPayModalError(null);
                    setPayMode('RENEW');
                    const plan =
                      selectablePaidPlans.find((p) => p.id === payPlanId) ??
                      selectablePaidPlans[0] ??
                      null;
                    if (plan) {
                      const totalMinor = computePlanDefaultTotalMinor(
                        plan,
                        taxRatePercent,
                        todayIso
                      );
                      const totalStr = String(
                        Number((totalMinor / 100).toFixed(2))
                      );
                      setPayPlanId(plan.id);
                      setPayDurationType(
                        plan.durationType !== 'TRIAL'
                          ? plan.durationType
                          : 'MONTHLY'
                      );
                      setPayDurationValue(
                        String(Math.max(1, plan.durationValue || 1))
                      );
                      setPayTotalFeeInr(totalStr);
                      setPayAmountInr(totalStr);
                    }
                  }}
                  className={`py-2 rounded-lg font-semibold cursor-pointer ${
                    payMode === 'RENEW'
                      ? 'bg-emerald-500 text-[#04140A]'
                      : 'text-[#9AA3AC] hover:text-white'
                  }`}
                >
                  {payTarget.isTrial ? 'Select Paid Plan' : 'Renew & Pay'}
                </button>
              </div>
            )}

            <form onSubmit={handlePaymentSubmit} className="space-y-3.5">
              {payMode === 'RENEW' ? (
                <>
                  <div>
                    <label className="text-xs text-[#A9B2BA]">
                      Paid Membership Plan
                    </label>
                    <select
                      data-testid="payment-plan-select"
                      value={payPlanId}
                      onChange={(e) => {
                        setPayPlanId(e.target.value);
                        const matched = selectablePaidPlans.find(
                          (p) => p.id === e.target.value
                        );
                        if (matched) {
                          const totalMinor = computePlanDefaultTotalMinor(
                            matched,
                            taxRatePercent,
                            todayIso
                          );
                          const totalStr = String(
                            Number((totalMinor / 100).toFixed(2))
                          );
                          setPayDurationType(
                            matched.durationType !== 'TRIAL'
                              ? matched.durationType
                              : 'MONTHLY'
                          );
                          setPayDurationValue(
                            String(Math.max(1, matched.durationValue || 1))
                          );
                          setPayTotalFeeInr(totalStr);
                          setPayAmountInr(totalStr);
                        }
                      }}
                      className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                    >
                      {selectablePaidPlans.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} — {formatCurrencyMinor(p.priceMinor, currency)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs text-[#A9B2BA]">
                        Billing Duration
                      </label>
                      <select
                        data-testid="payment-billing-duration-select"
                        value={payDurationType}
                        onChange={(e) => {
                          const next = e.target.value as PaidBillingDurationType;
                          setPayDurationType(next);
                          if (next === 'CUSTOM_DAYS') {
                            setPayDurationValue('30');
                          } else {
                            setPayDurationValue('1');
                          }
                        }}
                        className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                      >
                        <option value="MONTHLY">1 Month (Monthly)</option>
                        <option value="QUARTERLY">3 Months (Quarterly)</option>
                        <option value="HALF_YEARLY">6 Months (Half-Yearly)</option>
                        <option value="YEARLY">12 Months (Yearly)</option>
                        <option value="CUSTOM_DAYS">Custom Days</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-xs text-[#A9B2BA]">
                        Total Fee ({currency})
                      </label>
                      <input
                        required
                        type="number"
                        min={1}
                        step="0.01"
                        data-testid="payment-total-fee-input"
                        value={payTotalFeeInr}
                        onChange={(e) => {
                          const prevTotal = payTotalFeeInr;
                          const nextTotal = e.target.value;
                          setPayTotalFeeInr(nextTotal);
                          if (payAmountInr === prevTotal) {
                            setPayAmountInr(nextTotal);
                          }
                        }}
                        className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                      />
                    </div>
                  </div>

                  {payDurationType === 'CUSTOM_DAYS' && (
                    <div>
                      <label className="text-xs text-[#A9B2BA]">
                        Duration in Days (1–365)
                      </label>
                      <input
                        required
                        type="number"
                        min={1}
                        max={365}
                        step={1}
                        data-testid="payment-custom-days-input"
                        value={payDurationValue}
                        onChange={(e) => setPayDurationValue(e.target.value)}
                        className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                      />
                    </div>
                  )}

                  {modalPreviewEndIso && (
                    <p className="text-[11px] text-[#8C949C] tabular-nums">
                      Paid cycle preview: {formatDisplayDate(payDate || todayIso)} →{' '}
                      <span className="text-[#E5EAE8] font-medium">
                        {formatDisplayDate(modalPreviewEndIso)}
                      </span>
                      {selectedPayPlan?.taxable && taxRatePercent > 0
                        ? ` · Includes ${taxRatePercent}% GST`
                        : ''}
                    </p>
                  )}
                </>
              ) : (
                payTarget.openInvoices.length > 0 && (
                  <div>
                    <label className="text-xs text-[#A9B2BA]">Open Invoice</label>
                    <select
                      data-testid="payment-invoice-select"
                      value={payInvoiceId}
                      onChange={(e) => {
                        setPayInvoiceId(e.target.value);
                        const inv = payTarget.openInvoices.find(
                          (i) => i.id === e.target.value
                        );
                        if (inv) {
                          setPayAmountInr(
                            String(Number((inv.balanceDueMinor / 100).toFixed(2)))
                          );
                        }
                      }}
                      className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                    >
                      {payTarget.openInvoices.map((inv) => (
                        <option key={inv.id} value={inv.id}>
                          {inv.invoiceNumber} — Due{' '}
                          {formatCurrencyMinor(inv.balanceDueMinor, currency)}
                        </option>
                      ))}
                    </select>
                  </div>
                )
              )}

              <div className="rounded-xl bg-[#0B0D0F] border border-[#1E2226] p-3 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <p className="text-[#7E8790]">
                    {payMode === 'RENEW' ? 'Total Fee' : 'Amount Due'}
                  </p>
                  <p className="font-mono tabular-nums font-semibold text-[#F5F7F6] mt-0.5">
                    {formatCurrencyMinor(modalDueMinor, currency)}
                  </p>
                </div>
                <div>
                  <p className="text-[#7E8790]">Receiving</p>
                  <p className="font-mono tabular-nums font-semibold text-emerald-400 mt-0.5">
                    {formatCurrencyMinor(modalReceivedMinor, currency)}
                  </p>
                </div>
                <div>
                  <p className="text-[#7E8790]">Remaining</p>
                  <p className="font-mono tabular-nums font-semibold text-amber-400 mt-0.5">
                    {formatCurrencyMinor(modalRemainingMinor, currency)}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-[#A9B2BA]">
                    Amount Received ({currency})
                  </label>
                  <input
                    required
                    type="number"
                    min={1}
                    step="0.01"
                    data-testid="payment-amount-input"
                    value={payAmountInr}
                    onChange={(e) => setPayAmountInr(e.target.value)}
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                  />
                </div>
                <div>
                  <label className="text-xs text-[#A9B2BA]">Payment Method</label>
                  <select
                    data-testid="payment-method-select"
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                    className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                  >
                    <option value="UPI">UPI</option>
                    <option value="CASH">Cash</option>
                    <option value="CARD">Card</option>
                    <option value="BANK_TRANSFER">Bank Transfer</option>
                    <option value="ONLINE">Online</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs text-[#A9B2BA]">
                  Payment Verification
                </label>
                <select
                  data-testid="payment-verification-select"
                  value={payVerificationStatus}
                  onChange={(e) =>
                    setPayVerificationStatus(
                      e.target.value === 'PENDING' ? 'PENDING' : 'SUCCESS'
                    )
                  }
                  className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                >
                  <option value="SUCCESS">Verified & Received</option>
                  <option value="PENDING">
                    Pending Verification (Keep current status until verified)
                  </option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-[#A9B2BA]">Payment Date</label>
                  <input
                    type="date"
                    value={payDate}
                    max={todayIso}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6] [color-scheme:dark]"
                  />
                </div>
                <div>
                  <label className="text-xs text-[#A9B2BA]">Reference / UTR</label>
                  <input
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder="Optional ref ID"
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs text-[#A9B2BA]">Notes (Optional)</label>
                <input
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="Front-desk collection"
                  className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>

              <button
                type="submit"
                disabled={submittingPay}
                data-testid="submit-record-payment-btn"
                className="w-full min-h-[46px] rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#04140A] text-sm font-bold cursor-pointer"
              >
                {submittingPay
                  ? 'Recording Payment...'
                  : payVerificationStatus === 'PENDING'
                    ? 'Log Pending Payment'
                    : payTarget.requiresPaymentToReactivate && payMode === 'RENEW'
                      ? 'Confirm Payment & Reactivate'
                      : 'Confirm Payment'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Freeze Confirmation Modal */}
      {freezeTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Freeze membership"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-3xl bg-[#121518] border border-[#262C32] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#F5F7F6]">
                Freeze Membership — {freezeTarget.memberName}
              </h2>
              <button
                type="button"
                onClick={() => setFreezeTarget(null)}
                className="p-2 text-[#8C949C] hover:text-white cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#9AA3AC] leading-relaxed">
              Freezing pauses gym check-in access during the selected dates while
              extending the membership expiry date and preserving all history.
            </p>
            <form onSubmit={handleFreezeSubmit} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-[#A9B2BA]">Freeze Start</label>
                  <input
                    type="date"
                    required
                    value={fStart}
                    onChange={(e) => setFStart(e.target.value)}
                    className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6] [color-scheme:dark]"
                  />
                </div>
                <div>
                  <label className="text-xs text-[#A9B2BA]">Freeze End</label>
                  <input
                    type="date"
                    required
                    value={fEnd}
                    onChange={(e) => setFEnd(e.target.value)}
                    className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6] [color-scheme:dark]"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs text-[#A9B2BA]">Reason</label>
                <input
                  required
                  value={fReason}
                  onChange={(e) => setFReason(e.target.value)}
                  className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setFreezeTarget(null)}
                  className="min-h-[42px] px-4 rounded-xl bg-[#181C20] border border-[#262D34] text-xs font-semibold text-[#CFD5DB] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingFreeze}
                  className="min-h-[42px] px-5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-[#04141F] text-xs font-bold cursor-pointer"
                >
                  {submittingFreeze ? 'Freezing...' : 'Confirm Freeze'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Unfreeze Confirmation Modal */}
      {unfreezeTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm unfreeze membership"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-3xl bg-[#121518] border border-[#262C32] p-5 sm:p-6 space-y-4">
            <h2 className="text-lg font-bold text-[#F5F7F6]">
              Unfreeze Membership?
            </h2>
            <p className="text-sm text-[#9AA3AC] leading-relaxed">
              This will end the manual freeze for{' '}
              <span className="text-[#F5F7F6] font-semibold">
                {unfreezeTarget.memberName}
              </span>
              , recalculate their remaining validity, and restore check-in access.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setUnfreezeTarget(null)}
                className="min-h-[42px] px-4 rounded-xl bg-[#181C20] border border-[#262D34] text-xs font-semibold text-[#CFD5DB] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingUnfreeze}
                onClick={() => void handleConfirmUnfreeze()}
                className="min-h-[42px] px-5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-[#04141F] text-xs font-bold cursor-pointer"
              >
                {submittingUnfreeze ? 'Unfreezing...' : 'Confirm Unfreeze'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete / Restore Confirmation Modal */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={
            deleteTarget.isDeleted ? 'Confirm restore member' : 'Confirm delete member'
          }
          data-testid="delete-member-modal"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-3xl bg-[#121518] border border-[#262C32] p-5 sm:p-6 space-y-4">
            <h2 className="text-lg font-bold text-[#F5F7F6]">
              {deleteTarget.isDeleted ? 'Restore Member?' : 'Delete Member?'}
            </h2>
            <p className="text-sm text-[#9AA3AC] leading-relaxed">
              {deleteTarget.isDeleted ? (
                <>
                  Restore{' '}
                  <span className="text-[#F5F7F6] font-semibold">
                    {deleteTarget.memberName}
                  </span>{' '}
                  back to the active Members Directory and re-enable their account.
                </>
              ) : (
                <>
                  Remove{' '}
                  <span className="text-[#F5F7F6] font-semibold">
                    {deleteTarget.memberName}
                  </span>{' '}
                  from normal member lists and disable check-in access. All payment
                  and attendance history is preserved safely for audit, and you can
                  restore them anytime from the <strong className="text-[#E5EAE8]">Deleted</strong> filter.
                </>
              )}
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[42px] px-4 rounded-xl bg-[#181C20] border border-[#262D34] text-xs font-semibold text-[#CFD5DB] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingDelete}
                data-testid="confirm-delete-restore-btn"
                onClick={() => void handleConfirmDeleteOrRestore()}
                className={`min-h-[42px] px-5 rounded-xl disabled:opacity-50 text-xs font-bold cursor-pointer ${
                  deleteTarget.isDeleted
                    ? 'bg-emerald-500 hover:bg-emerald-400 text-[#04140A]'
                    : 'bg-rose-500 hover:bg-rose-400 text-white'
                }`}
              >
                {submittingDelete
                  ? 'Updating...'
                  : deleteTarget.isDeleted
                    ? 'Confirm Restore'
                    : 'Delete Member'}
              </button>
            </div>
          </div>
        </div>
      )}

      {directWhatsAppTarget && (
        <DirectWhatsAppModal
          gymId={gymId}
          memberId={directWhatsAppTarget.memberId}
          initialMessageType={directWhatsAppTarget.initialMessageType}
          onClose={() => setDirectWhatsAppTarget(null)}
          onConfirmed={({ creditsDeducted, balanceCredits }) => {
            setNotice(
              `Direct WhatsApp message recorded as Owner Confirmed Sent (${creditsDeducted} credits deducted · ${balanceCredits} credits remaining).`
            );
            setDetailsRefreshKey((k) => k + 1);
            onDataChanged?.();
          }}
        />
      )}
    </div>
  );
}
