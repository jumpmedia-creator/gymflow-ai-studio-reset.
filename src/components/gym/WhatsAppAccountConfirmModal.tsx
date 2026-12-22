import React, { useEffect } from 'react';
import {
  AlertCircle,
  ExternalLink,
  Loader2,
  MessageCircle,
  Monitor,
  Smartphone,
  X,
} from 'lucide-react';

export interface WhatsAppAccountConfirmModalProps {
  open: boolean;
  recipientName?: string | null;
  recipientPhone?: string | null;
  continuing?: boolean;
  onCancel: () => void;
  onContinue: () => void;
}

/**
 * Confirmation popup shown before EVERY new manual WhatsApp messaging session.
 * Reminds the Gym Owner to verify that WhatsApp (Mobile app or PC/Laptop Web/Desktop)
 * is signed in with the gym's official WhatsApp number before opening the recipient's chat.
 *
 * Opening or cancelling this popup deducts 0 credits and never triggers WhatsApp automatically.
 */
export function WhatsAppAccountConfirmModal({
  open,
  recipientName,
  recipientPhone,
  continuing = false,
  onCancel,
  onContinue,
}: WhatsAppAccountConfirmModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !continuing) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, continuing, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="whatsapp-account-confirm-title"
      data-testid="whatsapp-account-confirm-modal"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#111315] border border-emerald-500/35 shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#1E2328] bg-[#0E1113] flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center shrink-0">
              <MessageCircle className="w-4.5 h-4.5 text-emerald-400" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3
                id="whatsapp-account-confirm-title"
                className="text-sm sm:text-base font-bold text-[#F5F7F6] tracking-tight"
              >
                Confirm Your Gym WhatsApp Account
              </h3>
              {(recipientName || recipientPhone) && (
                <p className="text-[11px] text-[#8C949C] mt-0.5 truncate">
                  Recipient:{' '}
                  <span className="text-[#D3DCD8] font-medium">
                    {recipientName || 'Member'}
                  </span>
                  {recipientPhone ? (
                    <span className="font-mono text-emerald-300/90 ml-1.5">
                      {recipientPhone}
                    </span>
                  ) : null}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={continuing}
            onClick={onCancel}
            aria-label="Cancel WhatsApp account confirmation"
            className="w-7 h-7 rounded-lg bg-[#171B1F] hover:bg-[#222830] border border-[#252C34] flex items-center justify-center text-[#9BA3AB] hover:text-[#F5F7F6] transition-colors cursor-pointer shrink-0 disabled:opacity-50"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-3.5 text-xs leading-relaxed text-[#D3DCD8]">
          <p className="text-[#F5F7F6] font-medium">
            Please make sure WhatsApp is signed in using your gym&rsquo;s official WhatsApp number
            before continuing.
          </p>

          <ul className="rounded-xl bg-[#0B0D0F] border border-[#20262C] p-3.5 space-y-2.5">
            <li className="flex items-start gap-2.5">
              <Smartphone
                className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>
                <strong className="text-[#F5F7F6]">On Mobile:</strong> Make sure the WhatsApp app is
                registered with your gym&rsquo;s official number.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Monitor
                className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>
                <strong className="text-[#F5F7F6]">On PC/Laptop:</strong> Make sure WhatsApp Web or
                WhatsApp Desktop is linked to your gym&rsquo;s official WhatsApp account.
              </span>
            </li>
          </ul>

          <div className="rounded-xl bg-amber-500/8 border border-amber-500/25 p-3 flex items-start gap-2.5 text-[11.5px] text-[#CFD5DB]">
            <AlertCircle
              className="w-4 h-4 text-amber-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <p>
              Messages will be opened using the WhatsApp account currently signed in on your device.
              GymFlow cannot automatically verify which WhatsApp number is logged in.
            </p>
          </div>

          <p className="text-[#E5EAE8] font-medium">
            Please verify your account before continuing.
          </p>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#1E2328] bg-[#0E1113] flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={continuing}
            onClick={onCancel}
            data-testid="whatsapp-account-confirm-cancel"
            className="min-h-[38px] px-4 rounded-xl bg-[#171B1F] hover:bg-[#222830] border border-[#262E36] text-xs font-semibold text-[#C6D0CC] transition-colors cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={continuing}
            onClick={onContinue}
            data-testid="whatsapp-account-confirm-continue"
            className="min-h-[38px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#04140A] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            {continuing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Opening WhatsApp...</span>
              </>
            ) : (
              <>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Continue to WhatsApp</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
