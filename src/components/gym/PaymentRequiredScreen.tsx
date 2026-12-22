import { CreditCard, Lock, LogOut, RefreshCw } from 'lucide-react';
import type { TenantPaymentRequiredInfo } from '../../types/saas';
import { formatDisplayDate } from '../../services/calculations/dateCalculations';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import { formatPlanWithCycle } from '../../services/calculations/saasBillingCalculations';
import { GymFlowLogo } from '../GymFlowLogo';

interface PaymentRequiredScreenProps {
  info: TenantPaymentRequiredInfo;
  checking?: boolean;
  onCheckStatus?: () => void;
  onSignOut: () => void;
  signOutLabel?: string;
}

export function PaymentRequiredScreen({
  info,
  checking = false,
  onCheckStatus,
  onSignOut,
  signOutLabel = 'Sign Out',
}: PaymentRequiredScreenProps) {
  return (
    <div
      data-testid="payment-required-screen"
      className="min-h-screen bg-[#090A0B] text-[#F5F7F6] flex flex-col"
    >
      <header className="w-full border-b border-[#1A1E22] bg-[#090A0B]/95">
        <div className="w-full max-w-5xl mx-auto px-4 sm:px-8 py-4 sm:py-5 flex items-center justify-between gap-3">
          <GymFlowLogo />
          <button
            type="button"
            onClick={onSignOut}
            data-testid="payment-required-signout-header-btn"
            className="min-h-[40px] px-3.5 rounded-xl bg-[#14181C] hover:bg-[#1C2127] border border-[#242A30] text-xs font-semibold text-[#CFD5DB] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{signOutLabel}</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-10 sm:py-16">
        <div className="w-full max-w-lg rounded-3xl bg-[#111315] border border-[#22272B] p-6 sm:p-8 space-y-6 shadow-[0_24px_60px_rgba(0,0,0,0.45)]">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
              <Lock className="w-6 h-6 text-rose-400" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-mono font-bold uppercase tracking-wider text-rose-400">
                Free Trial Ended · Payment Required
              </p>
              <h1 className="text-xl sm:text-2xl font-bold tracking-[-0.02em] text-[#F5F7F6] mt-1">
                {info.gymName}
              </h1>
              {info.gymCode && (
                <p className="text-xs font-mono text-emerald-400/90 mt-0.5">
                  {info.gymCode}
                </p>
              )}
              <p className="text-sm text-[#9BA3AC] mt-2 leading-relaxed">
                {info.message}
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-[#0B0D0F] border border-[#1E2328] p-4 space-y-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-[#7E8790]">Selected Plan</span>
              <span className="font-semibold text-[#E5EAE8] text-right">
                {formatPlanWithCycle(info.planName, info.billingInterval)}
              </span>
            </div>
            {info.trialEndDateIso && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-[#7E8790]">
                  {info.trialDurationDays && info.trialDurationDays > 0
                    ? `${info.trialDurationDays}-Day Trial Ended`
                    : 'Free Trial Ended'}
                </span>
                <span className="font-medium text-rose-300">
                  {formatDisplayDate(info.trialEndDateIso)}
                </span>
              </div>
            )}
            <div className="pt-2.5 border-t border-[#1A1F24] flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-[#A9B2BA] inline-flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                <span>Subscription Payment Due</span>
              </span>
              <span
                data-testid="payment-required-amount-due"
                className="text-lg font-mono font-bold tabular-nums text-amber-300"
              >
                {formatCurrencyMinor(info.amountDueMinor, 'INR')}
              </span>
            </div>
          </div>

          <p className="text-xs text-[#8C949C] leading-relaxed">
            Your workspace, member operations, and entrance check-ins are paused until your
            subscription payment is recorded by your GymFlow administrator. Once confirmed,
            access is restored automatically.
          </p>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            {onCheckStatus && (
              <button
                type="button"
                disabled={checking}
                onClick={onCheckStatus}
                data-testid="payment-required-check-status-btn"
                className="flex-1 min-h-[46px] px-4 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <RefreshCw
                  className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{checking ? 'Checking Status...' : 'Check Payment Status'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onSignOut}
              data-testid="payment-required-signout-btn"
              className={`${
                onCheckStatus ? 'sm:w-auto' : 'w-full'
              } min-h-[46px] px-5 rounded-2xl bg-[#181C20] hover:bg-[#21272D] border border-[#262C33] text-sm font-semibold text-[#D6DCE2] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer`}
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>{signOutLabel}</span>
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
