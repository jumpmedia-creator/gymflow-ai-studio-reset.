import { ShieldCheck, Smartphone } from 'lucide-react';

interface SuperAdminSecurityCardProps {
  /** Retained for compatibility with SuperAdminPortal */
  onRotatedSignOut?: () => void;
}

export function SuperAdminSecurityCard(
  _props: SuperAdminSecurityCardProps
) {
  return (
    <section
      aria-labelledby="super-admin-security-heading"
      data-testid="super-admin-security-card"
      className="rounded-3xl bg-[#111315] border border-[#22272B] p-5 sm:p-6 space-y-4"
    >
      <div className="space-y-1">
        <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-400">
          <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Super Admin Account Security</span>
        </div>
        <h2
          id="super-admin-security-heading"
          className="text-base font-semibold text-[#F5F7F6]"
        >
          Firebase Phone OTP Authentication
        </h2>
        <p className="text-xs text-[#8C949C]">
          Password-based Super Admin login has been retired. Access to the Super Admin Console requires a verified one-time SMS code sent via Firebase Phone Authentication.
        </p>
      </div>

      <div
        data-testid="super-admin-phone-otp-status"
        className="rounded-2xl bg-emerald-500/10 border border-emerald-500/25 p-4 flex items-start gap-3"
      >
        <Smartphone
          className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <div className="space-y-1 min-w-0">
          <p className="text-xs font-semibold text-emerald-300">
            Active Method: Firebase Phone OTP (6-digit SMS)
          </p>
          <p className="text-xs text-[#A9B2BA]">
            Destination: Privately configured authorized Super Admin account (never exposed to browsers)
          </p>
          <p className="text-[11px] text-[#8C949C]">
            Every sign-in is cryptographically verified on the server and restricted exclusively to the authorized Super Admin phone number and linked Firebase identity.
          </p>
        </div>
      </div>
    </section>
  );
}
