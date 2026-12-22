import {
  AlertCircle,
  CheckCircle2,
  Clock,
  CreditCard,
  Eye,
  PauseCircle,
} from 'lucide-react';
import type { GymMemberRecord, MembershipRecord } from '../../types/saas';
import type { MemberDisplayStatus } from '../../services/calculations/ownerDashboardCalculations';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import { formatDisplayDate } from '../../services/calculations/dateCalculations';

export interface MemberCardOpenInvoiceSummary {
  id: string;
  invoiceNumber: string;
  dueDate: string;
  totalMinor: number;
  amountPaidMinor: number;
  balanceDueMinor: number;
  status: string;
}

export interface MemberDirectoryCardData extends GymMemberRecord {
  currentMembership: MembershipRecord | null;
  effectiveMembershipStatus: string;
  displayStatus: MemberDisplayStatus;
  statusLabel: string;
  daysRemaining?: number;
  totalPaidMinor: number;
  lastPaymentAmountMinor: number | null;
  lastPaymentDateIso: string | null;
  nextPaymentDueIso: string | null;
  outstandingMinor: number;
  openInvoiceCount: number;
  openInvoices: MemberCardOpenInvoiceSummary[];
}

export type MemberCardStatusKind =
  | 'ACTIVE'
  | 'TRIAL'
  | 'PENDING_PAYMENT'
  | 'EXPIRED'
  | 'SUSPENDED'
  | 'FROZEN'
  | 'DELETED'
  | 'PENDING';

export type MemberCardPaymentStatusKind =
  | 'FULLY_PAID'
  | 'PARTIALLY_PAID'
  | 'UNPAID'
  | 'TRIAL'
  | 'COMPLIMENTARY';

export interface ResolvedMemberCardStatus {
  kind: MemberCardStatusKind;
  label: string;
  trialRemainingLabel?: string | null;
}

export interface ResolvedMemberCardPaymentStatus {
  kind: MemberCardPaymentStatusKind;
  label: string;
}

/**
 * Formats the remaining trial days text strictly from actual member daysRemaining
 * or authoritative statusLabel (never invents days when unavailable).
 */
export function resolveTrialRemainingLabel(
  member: Pick<MemberDirectoryCardData, 'daysRemaining' | 'statusLabel'>
): string | null {
  if (
    typeof member.daysRemaining === 'number' &&
    Number.isFinite(member.daysRemaining)
  ) {
    const days = Math.max(0, Math.round(member.daysRemaining));
    if (days === 0) return 'Ends today';
    return `${days} day${days === 1 ? '' : 's'} left`;
  }
  const raw = (member.statusLabel ?? '').trim();
  const match = raw.match(/(\d+)\s*d(?:ay(?:s)?)?\s*left/i);
  if (match) {
    const days = Number(match[1]);
    return `${days} day${days === 1 ? '' : 's'} left`;
  }
  if (/ends today/i.test(raw)) {
    return 'Ends today';
  }
  return null;
}

/**
 * Resolves the concise membership status for a member card:
 * Active / Trial (with remaining trial days) / Expired / Suspended / Frozen (plus Deleted/Pending fallbacks).
 */
export function resolveMemberCardStatus(
  member: Pick<
    MemberDirectoryCardData,
    | 'accountStatus'
    | 'displayStatus'
    | 'effectiveMembershipStatus'
    | 'currentMembership'
    | 'daysRemaining'
    | 'statusLabel'
  >
): ResolvedMemberCardStatus {
  if (member.accountStatus === 'ARCHIVED' || member.displayStatus === 'DELETED') {
    return { kind: 'DELETED', label: 'Deleted' };
  }
  if (
    member.currentMembership?.suspended ||
    member.effectiveMembershipStatus === 'SUSPENDED'
  ) {
    return { kind: 'SUSPENDED', label: 'Suspended' };
  }
  if (
    member.displayStatus === 'PENDING_PAYMENT' ||
    member.effectiveMembershipStatus === 'PENDING_PAYMENT'
  ) {
    return { kind: 'PENDING_PAYMENT', label: 'Pending Payment' };
  }
  if (
    member.currentMembership?.isTrial &&
    (member.effectiveMembershipStatus === 'EXPIRED' ||
      member.displayStatus === 'FROZEN_PAYMENT_REQUIRED')
  ) {
    return { kind: 'EXPIRED', label: 'Expired' };
  }
  if (
    member.displayStatus === 'FROZEN' ||
    member.displayStatus === 'FROZEN_PAYMENT_REQUIRED' ||
    member.effectiveMembershipStatus === 'FROZEN'
  ) {
    return { kind: 'FROZEN', label: 'Frozen' };
  }
  if (
    member.displayStatus === 'EXPIRED_GRACE' ||
    member.effectiveMembershipStatus === 'EXPIRED'
  ) {
    return { kind: 'EXPIRED', label: 'Expired' };
  }
  if (member.displayStatus === 'TRIAL' || member.currentMembership?.isTrial) {
    return {
      kind: 'TRIAL',
      label: 'Trial',
      trialRemainingLabel: resolveTrialRemainingLabel(member),
    };
  }
  if (
    member.displayStatus === 'ACTIVE' ||
    member.displayStatus === 'EXPIRING_SOON'
  ) {
    return { kind: 'ACTIVE', label: 'Active' };
  }
  return { kind: 'PENDING', label: 'Pending' };
}

/**
 * Active, Trial (including expired trials awaiting paid activation), and Pending Payment
 * members are eligible for Record Payment directly from the member card.
 */
export function isMemberCardEligibleForRecordPayment(
  member: Pick<
    MemberDirectoryCardData,
    | 'accountStatus'
    | 'displayStatus'
    | 'effectiveMembershipStatus'
    | 'currentMembership'
    | 'daysRemaining'
    | 'statusLabel'
  >
): boolean {
  if (member.accountStatus === 'ARCHIVED') return false;
  const status = resolveMemberCardStatus(member);
  if (
    status.kind === 'ACTIVE' ||
    status.kind === 'TRIAL' ||
    status.kind === 'PENDING_PAYMENT'
  ) {
    return true;
  }
  if (status.kind === 'EXPIRED' && member.currentMembership?.isTrial) {
    return true;
  }
  return false;
}

/**
 * Resolves accurate payment status strictly from verified payment records & non-voided open invoices:
 * - Fully Paid: no outstanding balance and verified payment(s) recorded.
 * - Partially Paid: verified payment received against an open balance with remaining balance > 0.
 * - Unpaid: outstanding balance with zero verified payment received against it (never mislabeled Partially Paid),
 *   or non-trial member with no verified payment recorded yet.
 * - Trial: ₹0 trial membership with zero outstanding balance and zero payments.
 * - Complimentary: explicitly authorized complimentary membership with zero balance due.
 */
export function resolveMemberCardPaymentStatus(
  member: Pick<
    MemberDirectoryCardData,
    'totalPaidMinor' | 'outstandingMinor' | 'openInvoices' | 'currentMembership'
  >
): ResolvedMemberCardPaymentStatus {
  const outstandingMinor = Math.max(0, Math.round(member.outstandingMinor || 0));
  const totalPaidMinor = Math.max(0, Math.round(member.totalPaidMinor || 0));
  const openInvoices = Array.isArray(member.openInvoices)
    ? member.openInvoices
    : [];

  if (outstandingMinor > 0) {
    const openInvoicesPaidMinor =
      openInvoices.length > 0
        ? openInvoices.reduce(
            (sum, inv) => sum + Math.max(0, Math.round(inv.amountPaidMinor || 0)),
            0
          )
        : totalPaidMinor;

    if (openInvoicesPaidMinor > 0 && totalPaidMinor > 0) {
      return { kind: 'PARTIALLY_PAID', label: 'Partially Paid' };
    }
    return { kind: 'UNPAID', label: 'Unpaid' };
  }

  if (member.currentMembership?.isTrial && totalPaidMinor === 0) {
    return { kind: 'TRIAL', label: 'Trial' };
  }

  if (member.currentMembership?.isComplimentary && totalPaidMinor === 0) {
    return { kind: 'COMPLIMENTARY', label: 'Complimentary' };
  }

  if (totalPaidMinor > 0) {
    return { kind: 'FULLY_PAID', label: 'Fully Paid' };
  }

  return { kind: 'UNPAID', label: 'Unpaid' };
}

/**
 * Returns the actual membership billing/due date (open invoice due date or active/trial membership
 * cycle end date). Never invents a date when none exists.
 */
export function resolveMemberCardNextBillingDate(
  member: Pick<
    MemberDirectoryCardData,
    'accountStatus' | 'nextPaymentDueIso' | 'currentMembership'
  >
): string | null {
  if (member.accountStatus === 'ARCHIVED') return null;
  if (member.nextPaymentDueIso && member.nextPaymentDueIso.trim()) {
    return member.nextPaymentDueIso.trim();
  }
  if (member.currentMembership?.endDate && member.currentMembership.endDate.trim()) {
    return member.currentMembership.endDate.trim();
  }
  return null;
}

function renderCardMembershipStatus(status: ResolvedMemberCardStatus) {
  switch (status.kind) {
    case 'ACTIVE':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{status.label}</span>
        </span>
      );
    case 'TRIAL':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-400 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span className="tabular-nums">
            {status.trialRemainingLabel
              ? `${status.label} · ${status.trialRemainingLabel}`
              : status.label}
          </span>
        </span>
      );
    case 'PENDING_PAYMENT':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{status.label}</span>
        </span>
      );
    case 'FROZEN':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300 whitespace-nowrap">
          <PauseCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{status.label}</span>
        </span>
      );
    case 'SUSPENDED':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400 whitespace-nowrap">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{status.label}</span>
        </span>
      );
    case 'EXPIRED':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 whitespace-nowrap">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{status.label}</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#8C949C] whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{status.label}</span>
        </span>
      );
  }
}

function renderCardPaymentStatus(paymentStatus: ResolvedMemberCardPaymentStatus) {
  switch (paymentStatus.kind) {
    case 'FULLY_PAID':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{paymentStatus.label}</span>
        </span>
      );
    case 'COMPLIMENTARY':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{paymentStatus.label}</span>
        </span>
      );
    case 'PARTIALLY_PAID':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300">
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{paymentStatus.label}</span>
        </span>
      );
    case 'TRIAL':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-400">
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{paymentStatus.label}</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{paymentStatus.label}</span>
        </span>
      );
  }
}

interface MemberDirectoryCardProps {
  member: MemberDirectoryCardData;
  currency: string;
  onViewDetails: (memberId: string) => void;
  onRecordPayment?: (member: MemberDirectoryCardData) => void;
  showRecordPayment?: boolean;
}

export function MemberDirectoryCard({
  member,
  currency,
  onViewDetails,
  onRecordPayment,
  showRecordPayment = true,
}: MemberDirectoryCardProps) {
  const membershipStatus = resolveMemberCardStatus(member);
  const paymentStatus = resolveMemberCardPaymentStatus(member);
  const nextBillingIso = resolveMemberCardNextBillingDate(member);
  const hasOutstandingDue = Math.max(0, Math.round(member.outstandingMinor || 0)) > 0;
  const planName = member.currentMembership?.planName ?? 'No active plan';
  const canShowRecordPayment = Boolean(
    showRecordPayment &&
      onRecordPayment &&
      isMemberCardEligibleForRecordPayment(member)
  );

  return (
    <article
      data-testid={`member-card-${member.id}`}
      className="rounded-2xl bg-[#111315] border border-[#22272B] hover:border-[#2C333A] p-4 flex flex-col justify-between gap-3.5 transition-colors"
    >
      <div className="space-y-3.5">
        {/* Header: Member Name, Member ID, Membership Plan & Status (with remaining trial days for Trial) */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-base font-semibold text-[#F5F7F6] truncate">
              {member.name}
            </p>
            <p
              data-testid={`member-card-code-${member.id}`}
              className="text-[11px] font-mono text-emerald-400/90 mt-0.5 truncate"
            >
              {member.memberCode}
            </p>
            <p
              data-testid={`member-card-plan-${member.id}`}
              className="text-xs text-[#8C949C] truncate mt-0.5"
            >
              {planName}
            </p>
          </div>
          <div
            data-testid={`member-card-status-${member.id}`}
            className="shrink-0 pt-0.5"
          >
            {renderCardMembershipStatus(membershipStatus)}
          </div>
        </div>

        {/* Uniform left-aligned 2-column billing grid (matching Registered Gym Tenants cards) */}
        <div className="grid grid-cols-2 gap-x-4 gap-y-3 pt-3 border-t border-[#1D2227] text-xs">
          <div
            className="min-w-0"
            data-testid={`member-card-payment-status-${member.id}`}
          >
            <p className="text-[#7E8790]">Payment Status</p>
            <div className="mt-1">{renderCardPaymentStatus(paymentStatus)}</div>
          </div>

          {hasOutstandingDue && (
            <div className="min-w-0">
              <p className="text-[#7E8790]">Amount Due</p>
              <p
                data-testid={`member-card-amount-due-${member.id}`}
                className="font-mono tabular-nums font-semibold text-amber-300 mt-1"
              >
                {formatCurrencyMinor(member.outstandingMinor, currency)}
              </p>
            </div>
          )}

          <div
            className="min-w-0"
            data-testid={`member-card-next-billing-${member.id}`}
          >
            <p className="text-[#7E8790]">
              {hasOutstandingDue ? 'Payment Due' : 'Next Billing'}
            </p>
            <p className="font-medium text-[#E5EAE8] tabular-nums mt-0.5">
              {nextBillingIso ? formatDisplayDate(nextBillingIso) : '—'}
            </p>
          </div>

          {member.lastPaymentDateIso && (
            <div
              className="min-w-0"
              data-testid={`member-card-last-payment-${member.id}`}
            >
              <p className="text-[#7E8790]">Last Payment</p>
              <p className="font-medium text-[#D6DCE2] tabular-nums mt-0.5">
                {formatDisplayDate(member.lastPaymentDateIso)}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Footer: View Details + Record Payment (for both Active and Trial members; never Inspect/Edit/Delete) */}
      <div
        className={`pt-3 border-t border-[#1D2227] ${
          canShowRecordPayment ? 'grid grid-cols-2 gap-2' : ''
        }`}
      >
        <button
          type="button"
          data-testid={`view-member-details-${member.id}`}
          onClick={() => onViewDetails(member.id)}
          className="w-full min-h-[40px] px-3 rounded-xl bg-[#181D22] hover:bg-[#222A31] border border-[#283038] text-xs font-semibold text-[#F5F7F6] inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
        >
          <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>View Details</span>
        </button>

        {canShowRecordPayment && (
          <button
            type="button"
            data-testid={`record-payment-card-${member.id}`}
            onClick={() => onRecordPayment?.(member)}
            className="w-full min-h-[40px] px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-semibold text-emerald-300 inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <CreditCard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Record Payment</span>
          </button>
        )}
      </div>
    </article>
  );
}
