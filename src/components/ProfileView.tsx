import { ArrowRight, LogOut } from 'lucide-react';
import type {
  AccountSettings,
  MemberProfile,
  TabId,
} from '../types/gymflow';
import { formatDisplayDate } from '../services/calculations/dateCalculations';
import { MemberAvatar } from './MemberAvatar';

interface ProfileViewProps {
  member: MemberProfile;
  settings: AccountSettings;
  onToggleSetting: (key: keyof AccountSettings) => void;
  onNavigate: (tab: TabId) => void;
  onLogout: () => void;
}

interface SettingRowProps {
  label: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
}

function SettingSwitchRow({
  label,
  description,
  checked,
  onToggle,
}: SettingRowProps) {
  return (
    <div className="px-6 py-4 flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm font-medium text-[#F5F7F6]">{label}</p>
        <p className="text-xs text-[#848D95] mt-0.5">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={onToggle}
        className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#111315] ${
          checked ? 'bg-emerald-500' : 'bg-[#262C31]'
        }`}
      >
        <span
          aria-hidden="true"
          className={`inline-block h-5 w-5 rounded-full bg-[#090A0B] transition-transform duration-150 ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
}

export function ProfileView({
  member,
  settings,
  onToggleSetting,
  onNavigate,
  onLogout,
}: ProfileViewProps) {
  return (
    <div className="space-y-6 md:space-y-8">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-[-0.025em] text-[#F5F7F6]">
          Profile
        </h1>
        <p className="text-sm text-[#8C949C] mt-1">
          Manage your member identity, club preferences, and account settings.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Member Identity & Membership Summary */}
        <div className="lg:col-span-5 space-y-5">
          <section
            aria-label="Member details"
            className="rounded-3xl bg-[#111315] border border-[#22272B] p-6"
          >
            <div className="flex items-center gap-4 pb-6 border-b border-[#1E2226]">
              <MemberAvatar
                src={member.avatarUrl}
                name={member.fullName}
                size="lg"
              />
              <div className="min-w-0">
                <h2 className="text-xl font-bold text-[#F5F7F6] truncate">
                  {member.fullName}
                </h2>
                <p className="text-xs font-mono tabular-nums text-emerald-400 mt-1">
                  {member.memberId}
                </p>
                <p className="text-xs text-[#848D95] mt-1 truncate">
                  {member.homeGym.name}
                </p>
              </div>
            </div>

            <dl className="divide-y divide-[#1E2226] pt-1">
              <div className="py-3.5 flex items-center justify-between gap-4">
                <dt className="text-xs text-[#848D95]">Phone number</dt>
                <dd className="text-sm font-mono tabular-nums text-[#E5EAE8]">
                  {member.phone}
                </dd>
              </div>
              <div className="py-3.5 flex items-center justify-between gap-4">
                <dt className="text-xs text-[#848D95]">Email</dt>
                <dd className="text-sm text-[#E5EAE8] truncate">
                  {member.email || '—'}
                </dd>
              </div>
              {member.dateOfBirth && (
                <div className="py-3.5 flex items-center justify-between gap-4">
                  <dt className="text-xs text-[#848D95]">Date of Birth</dt>
                  <dd className="text-sm font-mono tabular-nums text-[#E5EAE8]">
                    {formatDisplayDate(member.dateOfBirth)}
                  </dd>
                </div>
              )}
              <div className="py-3.5 flex items-center justify-between gap-4">
                <dt className="text-xs text-[#848D95]">Member ID</dt>
                <dd className="text-sm font-mono tabular-nums text-[#E5EAE8]">
                  {member.memberId}
                </dd>
              </div>
              <div className="py-3.5 flex items-center justify-between gap-4">
                <dt className="text-xs text-[#848D95]">Home gym</dt>
                <dd className="text-sm text-[#E5EAE8] text-right">
                  {member.homeGym.name}
                </dd>
              </div>
            </dl>
          </section>

          {/* Membership Summary Card */}
          <section
            aria-label="Membership summary"
            className="rounded-3xl bg-[#111315] border border-[#22272B] p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-[#F5F7F6]">
                Membership
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('membership')}
                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:text-emerald-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded px-1 py-0.5"
              >
                <span>Details</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[#F5F7F6]">
                {member.membership.planName}
              </p>
              <div className="flex items-center gap-2 text-xs text-[#848D95]">
                <span className="capitalize text-[#C9D1D7]">
                  {member.membership.status}
                </span>
                <span aria-hidden="true">·</span>
                <span>Expires {member.membership.expiryDate}</span>
              </div>
            </div>
          </section>
        </div>

        {/* Right Column: Account Settings, Prototype Status Controls, Logout */}
        <div className="lg:col-span-7 space-y-5">
          <section
            aria-labelledby="account-settings-heading"
            className="rounded-3xl bg-[#111315] border border-[#22272B] divide-y divide-[#1E2226]"
          >
            <div className="px-6 py-4">
              <h2
                id="account-settings-heading"
                className="text-base font-semibold text-[#F5F7F6]"
              >
                Account Settings
              </h2>
            </div>

            <SettingSwitchRow
              label="Check-in reminders"
              description="Receive a reminder when you arrive near your home club."
              checked={settings.checkInReminders}
              onToggle={() => onToggleSetting('checkInReminders')}
            />
            <SettingSwitchRow
              label="Weekly attendance summary"
              description="Get a Sunday digest of your weekly visits and streak."
              checked={settings.weeklySummary}
              onToggle={() => onToggleSetting('weeklySummary')}
            />
            <SettingSwitchRow
              label="Scanner haptic feedback"
              description="Subtle tactile confirmation when a kiosk QR is verified."
              checked={settings.scanHaptics}
              onToggle={() => onToggleSetting('scanHaptics')}
            />
            <SettingSwitchRow
              label="Biometric app lock"
              description="Require Face ID or Touch ID when opening GymFlow."
              checked={settings.biometricLock}
              onToggle={() => onToggleSetting('biometricLock')}
            />
          </section>

          {/* Logout Action */}
          <button
            type="button"
            onClick={onLogout}
            className="w-full min-h-[52px] rounded-2xl bg-[#14171A] hover:bg-[#1B1F24] border border-[#262C31] text-rose-400 text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            <span>Log Out</span>
          </button>
        </div>
      </div>
    </div>
  );
}
