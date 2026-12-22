import {
  AlertTriangle,
  Ban,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  PauseCircle,
  ScanLine,
} from 'lucide-react';
import type { MembershipCardDisplayStatus } from '../services/calculations/membershipCalculations';
import type {
  GymFrontDeskContactSummary,
  MemberPortalAccessSummary,
} from '../services/member/memberAccessService';
import type { MemberProfile } from '../types/gymflow';
import { MemberRestrictedAccessCard } from './member/MemberRestrictedAccessCard';

interface MembershipViewProps {
  member: MemberProfile;
  access?: MemberPortalAccessSummary;
  frontDeskContacts?: GymFrontDeskContactSummary;
  onOpenScanner: () => void;
}

function resolveDisplayStatus(
  membership: MemberProfile['membership']
): MembershipCardDisplayStatus {
  if (membership.cardStatus) return membership.cardStatus;
  if (membership.status === 'active') return 'ACTIVE';
  if (membership.status === 'frozen') return 'FROZEN';
  if (membership.status === 'expired') return 'EXPIRED';
  return 'SUSPENDED';
}

function StatusLabel({
  membership,
}: {
  membership: MemberProfile['membership'];
}) {
  const status = resolveDisplayStatus(membership);
  const label = membership.cardStatusLabel ?? status.replace(/_/g, ' ');

  if (status === 'ACTIVE') {
    return (
      <span
        data-testid="membership-card-status"
        className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-[0.08em] text-emerald-400 shrink-0"
      >
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>ACTIVE</span>
      </span>
    );
  }
  if (status === 'ABOUT_TO_EXPIRE') {
    return (
      <span
        data-testid="membership-card-status"
        className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-[0.08em] text-amber-400 shrink-0"
      >
        <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>ABOUT TO EXPIRE</span>
      </span>
    );
  }
  if (status === 'EXPIRED') {
    return (
      <span
        data-testid="membership-card-status"
        className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-[0.08em] text-rose-400 shrink-0"
      >
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>EXPIRED</span>
      </span>
    );
  }
  if (status === 'FROZEN') {
    return (
      <span
        data-testid="membership-card-status"
        className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-[0.08em] text-sky-400 shrink-0"
      >
        <PauseCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>FROZEN</span>
      </span>
    );
  }
  if (status === 'PENDING_PAYMENT') {
    return (
      <span
        data-testid="membership-card-status"
        className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-[0.08em] text-amber-400 shrink-0"
      >
        <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>PENDING PAYMENT</span>
      </span>
    );
  }
  if (status === 'PENDING') {
    return (
      <span
        data-testid="membership-card-status"
        className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-[0.08em] text-sky-300 shrink-0"
      >
        <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>PENDING</span>
      </span>
    );
  }
  return (
    <span
      data-testid="membership-card-status"
      className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-[0.08em] text-rose-400 shrink-0"
    >
      <Ban className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function MembershipView({
  member,
  access,
  frontDeskContacts,
  onOpenScanner,
}: MembershipViewProps) {
  const includedAccess = member.membership.includedAccess ?? [];
  const canCheckIn = access ? access.canCheckIn : member.membership.status === 'active';

  return (
    <div className="space-y-6 md:space-y-8">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-[-0.025em] text-[#F5F7F6]">
          Membership
        </h1>
        <p className="text-sm text-[#8C949C] mt-1">
          Your digital club credentials, active plan details, and included access.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Digital Membership Card (Strictly Credential-Only, Zero QR Codes) */}
        <div className="lg:col-span-6 space-y-5">
          <section
            aria-label="Digital membership card"
            data-testid="digital-membership-card"
            className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#181C20] via-[#121518] to-[#0B0D0F] border border-[#2B3238] p-6 sm:p-7"
          >
            {/* Architectural hairline grid accent */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-12 -top-12 w-48 h-48 rounded-full border border-emerald-500/12"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-4 -top-4 w-32 h-32 rounded-full border border-white/[0.04]"
            />

            {/* Top Card Header: Actual Gym / Tenant Identity + Live Status */}
            <div className="relative flex items-center justify-between gap-4 pb-6 border-b border-white/[0.07]">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  aria-hidden="true"
                  className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0"
                >
                  <Building2 className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p
                    data-testid="membership-card-gym-name"
                    className="text-sm font-bold tracking-[-0.01em] text-[#F5F7F6] truncate"
                  >
                    {member.homeGym.name}
                  </p>
                  <p className="text-[11px] text-[#7E8790] tracking-wide uppercase">
                    Member Pass
                  </p>
                </div>
              </div>
              <StatusLabel membership={member.membership} />
            </div>

            {/* Primary Member & Plan Identity */}
            <div className="relative py-7 space-y-1.5">
              <p className="text-xs text-[#8C949C]">Member</p>
              <h2 className="text-2xl sm:text-[26px] font-bold tracking-[-0.02em] text-[#F5F7F6]">
                {member.fullName}
              </h2>
              <p className="text-sm font-medium text-emerald-400 pt-0.5">
                {member.membership.planName}
              </p>
            </div>

            {/* Bottom Credentials Grid */}
            <div className="relative pt-5 border-t border-white/[0.07] space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-[11px] text-[#7E8790]">Member ID</p>
                  <p className="text-sm font-mono font-semibold tabular-nums text-[#F5F7F6] mt-1">
                    {member.memberId}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#7E8790]">Expiry date</p>
                  <p className="text-sm font-mono font-semibold tabular-nums text-[#F5F7F6] mt-1">
                    {member.membership.expiryDate}
                  </p>
                </div>
              </div>
              <div>
                <p className="text-[11px] text-[#7E8790]">Home gym</p>
                <p className="text-sm font-medium text-[#E5EAE8] mt-1">
                  {member.homeGym.name}
                </p>
              </div>
            </div>
          </section>

          {/* Kiosk Check-In Callout (or Restricted Access + Front Desk Contact Card) */}
          {!canCheckIn && access && frontDeskContacts ? (
            <MemberRestrictedAccessCard
              access={access}
              frontDeskContacts={frontDeskContacts}
              gymName={member.homeGym.name}
              expiryDate={member.membership.expiryDate}
              compact
            />
          ) : (
            <div className="rounded-3xl bg-[#111315] border border-[#22272B] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[#F5F7F6]">
                  Arriving at the club?
                </p>
                <p className="text-xs text-[#8C949C] leading-relaxed">
                  Check in by scanning the QR code displayed on the entrance kiosk.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenScanner}
                data-testid="membership-scan-qr-btn"
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#05140B] text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                <ScanLine className="w-4 h-4" aria-hidden="true" />
                <span>Scan QR Code</span>
              </button>
            </div>
          )}
        </div>

        {/* Plan Details & Dynamic Included Access */}
        <div className="lg:col-span-6 space-y-5">
          <section
            aria-labelledby="plan-details-heading"
            className="rounded-3xl bg-[#111315] border border-[#22272B] divide-y divide-[#1E2226]"
          >
            <div className="px-6 py-4">
              <h2
                id="plan-details-heading"
                className="text-base font-semibold text-[#F5F7F6]"
              >
                Plan Information
              </h2>
            </div>
            <div className="px-6 py-4 flex items-center justify-between gap-4">
              <span className="text-xs text-[#848D95]">Membership plan</span>
              <span className="text-sm font-medium text-[#F5F7F6] text-right">
                {member.membership.planName}
              </span>
            </div>
            <div className="px-6 py-4 flex items-center justify-between gap-4">
              <span className="text-xs text-[#848D95]">Gym location</span>
              <span className="text-sm font-medium text-[#F5F7F6] text-right">
                {member.homeGym.name}
              </span>
            </div>
            <div className="px-6 py-4 flex items-center justify-between gap-4">
              <span className="text-xs text-[#848D95]">Club address</span>
              <span className="text-sm text-[#C9D1D7] text-right">
                {member.homeGym.address}
              </span>
            </div>
            <div className="px-6 py-4 flex items-center justify-between gap-4">
              <span className="text-xs text-[#848D95]">Billing cycle</span>
              <span className="text-sm text-[#C9D1D7] text-right">
                {member.membership.billingCycle}
              </span>
            </div>
            <div className="px-6 py-4 flex items-center justify-between gap-4">
              <span className="text-xs text-[#848D95]">Valid through</span>
              <span className="text-sm font-mono tabular-nums text-[#F5F7F6] text-right">
                {member.membership.expiryDate}
              </span>
            </div>
          </section>

          <section
            aria-labelledby="included-access-heading"
            data-testid="included-access-section"
            className="rounded-3xl bg-[#111315] border border-[#22272B] p-6"
          >
            <h2
              id="included-access-heading"
              className="text-base font-semibold text-[#F5F7F6] mb-4"
            >
              Included Access
            </h2>
            {includedAccess.length === 0 ? (
              <p
                data-testid="included-access-empty"
                className="text-sm text-[#7E8790]"
              >
                No facility access features are currently listed for this plan.
              </p>
            ) : (
              <ul className="space-y-3" data-testid="included-access-list">
                {includedAccess.map((perk) => (
                  <li
                    key={perk}
                    className="flex items-start gap-3 text-sm text-[#C9D1D7]"
                  >
                    <Check
                      className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span>{perk}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
