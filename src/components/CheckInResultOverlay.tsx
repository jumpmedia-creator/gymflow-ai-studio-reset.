import {
  AlertTriangle,
  Ban,
  Building2,
  CalendarX2,
  CameraOff,
  Check,
  CheckCircle2,
  Clock,
  PauseCircle,
  PowerOff,
  RefreshCw,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import type { CheckInErrorCode, CheckInVerificationResult } from '../types/gymflow';

interface CheckInResultOverlayProps {
  result: CheckInVerificationResult;
  onDone: () => void;
  onRetryScan: () => void;
}

function ErrorIcon({ code }: { code: CheckInErrorCode }) {
  switch (code) {
    case 'invalid_qr':
      return <ShieldAlert className="w-8 h-8 text-rose-400" aria-hidden="true" />;
    case 'expired_qr':
    case 'revoked_qr':
      return <Clock className="w-8 h-8 text-amber-400" aria-hidden="true" />;
    case 'already_checked_in':
      return <CheckCircle2 className="w-8 h-8 text-emerald-400" aria-hidden="true" />;
    case 'wrong_gym':
      return <Building2 className="w-8 h-8 text-rose-400" aria-hidden="true" />;
    case 'inactive_kiosk':
      return <PowerOff className="w-8 h-8 text-amber-400" aria-hidden="true" />;
    case 'membership_frozen':
      return <PauseCircle className="w-8 h-8 text-sky-400" aria-hidden="true" />;
    case 'membership_expired':
      return <CalendarX2 className="w-8 h-8 text-amber-400" aria-hidden="true" />;
    case 'membership_suspended':
      return <Ban className="w-8 h-8 text-rose-400" aria-hidden="true" />;
    case 'camera_permission_denied':
      return <CameraOff className="w-8 h-8 text-amber-400" aria-hidden="true" />;
    case 'network_error':
    default:
      return <WifiOff className="w-8 h-8 text-amber-400" aria-hidden="true" />;
  }
}

export function CheckInResultOverlay({
  result,
  onDone,
  onRetryScan,
}: CheckInResultOverlayProps) {
  if (result.ok) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkin-success-heading"
        data-testid="checkin-result-success"
        className="fixed inset-0 z-50 bg-[#090A0B] flex flex-col items-center justify-center px-6 py-10"
      >
        <div className="w-full max-w-md flex flex-col items-center text-center">
          {/* Rewarding Check-In Success Animation */}
          <div className="relative flex items-center justify-center mb-8">
            <span
              aria-hidden="true"
              className="absolute w-24 h-24 rounded-full border border-emerald-500/40 animate-ring-expand"
            />
            <div className="w-24 h-24 rounded-full bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center animate-check-pop">
              <div className="w-16 h-16 rounded-full bg-emerald-500 flex items-center justify-center text-[#05140B]">
                <Check className="w-9 h-9" strokeWidth={3} aria-hidden="true" />
              </div>
            </div>
          </div>

          <h2
            id="checkin-success-heading"
            className="text-3xl font-bold tracking-[-0.025em] text-[#F5F7F6]"
          >
            Check-in successful
          </h2>
          <p className="text-sm text-emerald-400 font-medium mt-2">
            Today’s attendance has been confirmed
          </p>

          {/* Clean Visit Confirmation Details */}
          <div className="w-full mt-8 rounded-3xl bg-[#121517] border border-[#22272B] divide-y divide-[#1E2226] text-left">
            <div className="px-5 py-4 flex items-center justify-between gap-4">
              <span className="text-xs text-[#848D95]">Gym</span>
              <span className="text-sm font-semibold text-[#F5F7F6] text-right">
                {result.gymName}
              </span>
            </div>
            <div className="px-5 py-4 flex items-center justify-between gap-4">
              <span className="text-xs text-[#848D95]">Check-in time</span>
              <span className="text-sm font-semibold font-mono tabular-nums text-[#F5F7F6]">
                {result.checkInTime}
              </span>
            </div>
            <div className="px-5 py-4 flex items-center justify-between gap-4">
              <span className="text-xs text-[#848D95]">Attendance confirmation</span>
              <span className="text-sm font-medium text-emerald-400">
                Verified · {result.newStreak}-day streak
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onDone}
            data-testid="checkin-result-done-btn"
            className="w-full mt-8 min-h-[52px] rounded-2xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.99] text-[#05140B] text-[15px] font-bold transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#090A0B]"
          >
            Done
          </button>
        </div>
      </div>
    );
  }

  const isAlreadyCheckedIn = result.code === 'already_checked_in';
  const isAmberCode =
    result.code === 'expired_qr' ||
    result.code === 'revoked_qr' ||
    result.code === 'inactive_kiosk' ||
    result.code === 'membership_expired' ||
    result.code === 'camera_permission_denied' ||
    result.code === 'network_error';
  const isSkyCode = result.code === 'membership_frozen';
  const showDistinctMessage =
    result.message.trim().toLowerCase() !== result.title.trim().toLowerCase();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkin-error-heading"
      data-testid={`checkin-result-${result.code}`}
      className="fixed inset-0 z-50 bg-[#090A0B]/98 backdrop-blur-md flex flex-col items-center justify-center px-6 py-10"
    >
      <div className="w-full max-w-md rounded-3xl bg-[#121517] border border-[#242A2E] p-7 text-center">
        <div
          className={`w-16 h-16 mx-auto rounded-2xl flex items-center justify-center mb-5 ${
            isAlreadyCheckedIn
              ? 'bg-emerald-500/12 border border-emerald-500/25'
              : isSkyCode
                ? 'bg-sky-500/12 border border-sky-500/25'
                : isAmberCode
                  ? 'bg-amber-500/12 border border-amber-500/25'
                  : 'bg-rose-500/12 border border-rose-500/25'
          }`}
        >
          <ErrorIcon code={result.code} />
        </div>

        <h2
          id="checkin-error-heading"
          className="text-2xl font-bold tracking-[-0.02em] text-[#F5F7F6]"
        >
          {result.title}
        </h2>

        {showDistinctMessage && (
          <p
            data-testid="checkin-error-message"
            className="text-[15px] text-[#B3BBC3] leading-relaxed mt-3"
          >
            {result.message}
          </p>
        )}

        {result.code === 'membership_expired' ||
        result.code === 'membership_suspended' ||
        result.code === 'membership_frozen' ? (
          <div className="mt-5 px-4 py-3 rounded-2xl bg-[#181C20] border border-[#262C31] flex items-center justify-center gap-2 text-xs text-[#9AA3AC]">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            <span>Front desk support is available at your club entrance.</span>
          </div>
        ) : null}

        <div className="mt-7 flex flex-col gap-3">
          {!isAlreadyCheckedIn && (
            <button
              type="button"
              onClick={onRetryScan}
              data-testid="checkin-result-retry-btn"
              className="w-full min-h-[48px] rounded-2xl bg-[#F5F7F6] hover:bg-white active:scale-[0.99] text-[#090A0B] text-sm font-bold flex items-center justify-center gap-2 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>Scan Again</span>
            </button>
          )}
          <button
            type="button"
            onClick={onDone}
            data-testid="checkin-result-done-btn"
            className={`w-full min-h-[48px] rounded-2xl text-sm font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
              isAlreadyCheckedIn
                ? 'bg-emerald-500 hover:bg-emerald-400 text-[#05140B] font-bold'
                : 'bg-[#1B1F23] hover:bg-[#23282D] text-[#E5EAE8]'
            }`}
          >
            {isAlreadyCheckedIn ? 'Done' : 'Back to Home'}
          </button>
        </div>
      </div>
    </div>
  );
}
