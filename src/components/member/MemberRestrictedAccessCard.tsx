import {
  AlertTriangle,
  Ban,
  Clock,
  MessageCircle,
  PauseCircle,
  Phone,
} from 'lucide-react';
import type {
  GymFrontDeskContactSummary,
  MemberPortalAccessSummary,
} from '../../services/member/memberAccessService';

interface MemberRestrictedAccessCardProps {
  access: MemberPortalAccessSummary;
  frontDeskContacts: GymFrontDeskContactSummary;
  gymName: string;
  expiryDate?: string;
  compact?: boolean;
}

export function MemberRestrictedAccessCard({
  access,
  frontDeskContacts,
  gymName,
  expiryDate,
  compact = false,
}: MemberRestrictedAccessCardProps) {
  const isSuspended = access.accessStatus === 'SUSPENDED';
  const isFrozen = access.accessStatus === 'FROZEN';
  const isPending =
    access.accessStatus === 'PENDING' ||
    access.accessStatus === 'PENDING_PAYMENT';

  const Icon = isSuspended
    ? Ban
    : isFrozen
      ? PauseCircle
      : isPending
        ? Clock
        : AlertTriangle;

  const tone = isFrozen
    ? {
        border: 'border-sky-500/30',
        hairline: 'via-sky-500/45',
        iconBg: 'bg-sky-500/12 border-sky-500/25 text-sky-400',
        eyebrow: 'text-sky-400',
      }
    : isPending
      ? {
          border: 'border-amber-500/30',
          hairline: 'via-amber-500/45',
          iconBg: 'bg-amber-500/12 border-amber-500/25 text-amber-400',
          eyebrow: 'text-amber-400',
        }
      : {
          border: 'border-rose-500/30',
          hairline: 'via-rose-500/45',
          iconBg: 'bg-rose-500/12 border-rose-500/25 text-rose-400',
          eyebrow: 'text-rose-400',
        };

  return (
    <section
      aria-labelledby="restricted-access-title"
      data-testid="member-restricted-access-card"
      className={`relative overflow-hidden rounded-3xl bg-[#131618] border ${tone.border} ${
        compact ? 'p-5 space-y-4' : 'p-6 sm:p-7 flex flex-col justify-between space-y-5'
      }`}
    >
      <div
        aria-hidden="true"
        className={`absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent ${tone.hairline} to-transparent`}
      />

      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <p className={`text-xs font-semibold tracking-wide uppercase ${tone.eyebrow}`}>
            Check-In Restricted
          </p>
          <h2
            id="restricted-access-title"
            className={`${
              compact ? 'text-lg' : 'text-xl sm:text-2xl'
            } font-bold tracking-[-0.02em] text-[#F5F7F6] leading-tight`}
          >
            {access.title}
          </h2>
          <p
            data-testid="member-restricted-message"
            className="text-sm text-[#C9D1D7] leading-relaxed"
          >
            {access.message}
          </p>
          {expiryDate && expiryDate !== '—' && access.accessStatus === 'EXPIRED' && (
            <p className="text-xs font-mono text-[#8C949C] pt-0.5">
              Expired on {expiryDate}
            </p>
          )}
        </div>

        <div
          aria-hidden="true"
          className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${tone.iconBg}`}
        >
          <Icon className="w-5 h-5" />
        </div>
      </div>

      {/* Front Desk Contact Options (Staff preferred -> Owner fallback -> Helpful no-contact message) */}
      <div
        data-testid="member-front-desk-contacts"
        className="rounded-2xl bg-[#0D1013] border border-[#1E2328] p-4 space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-[#E5EAE8]">
            {frontDeskContacts.source === 'STAFF'
              ? 'Contact Gym Front Desk'
              : frontDeskContacts.source === 'OWNER'
                ? 'Contact Gym Owner'
                : 'Front Desk Support'}
          </p>
          <span className="text-[11px] text-[#7E8790] truncate">{gymName}</span>
        </div>

        {frontDeskContacts.contacts.length > 0 ? (
          <div className="divide-y divide-[#1A1F24]">
            {frontDeskContacts.contacts.map((contact) => (
              <div
                key={contact.id}
                data-testid={`front-desk-contact-${contact.id}`}
                className="py-2.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#F5F7F6] truncate">
                    {contact.name}
                  </p>
                  <p className="text-xs text-[#8C949C] truncate">
                    {contact.roleLabel} ·{' '}
                    <span className="font-mono text-[#C9D1D7]">
                      {contact.phoneDisplay}
                    </span>
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={contact.telHref}
                    data-testid={`contact-call-${contact.id}`}
                    className="min-h-[38px] px-3.5 rounded-xl bg-[#181D22] hover:bg-[#222930] border border-[#2A323A] text-xs font-semibold text-[#F5F7F6] inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Phone className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    <span>Call</span>
                  </a>
                  <a
                    href={contact.whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid={`contact-whatsapp-${contact.id}`}
                    className="min-h-[38px] px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>WhatsApp</span>
                  </a>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p
            data-testid="front-desk-no-contact-fallback"
            className="text-xs text-[#9AA3AC] leading-relaxed"
          >
            {frontDeskContacts.fallbackMessage ??
              `Please visit or contact ${gymName} directly to renew or restore your membership.`}
          </p>
        )}
      </div>
    </section>
  );
}
