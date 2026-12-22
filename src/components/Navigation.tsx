import { CalendarCheck2, CreditCard, Home, ScanLine, User } from 'lucide-react';
import type { TabId } from '../types/gymflow';
import { GymFlowLogo } from './GymFlowLogo';

interface NavigationProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  onOpenScanner: () => void;
  canCheckIn?: boolean;
}

const NAV_ITEMS: Array<{
  id: TabId;
  label: string;
  icon: typeof Home;
}> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'attendance', label: 'Attendance', icon: CalendarCheck2 },
  { id: 'membership', label: 'Membership', icon: CreditCard },
  { id: 'profile', label: 'Profile', icon: User },
];

export function DesktopTopBar({
  activeTab,
  onSelectTab,
  onOpenScanner,
  canCheckIn = true,
}: NavigationProps) {
  return (
    <header className="hidden md:block sticky top-0 z-30 bg-[#090A0B]/90 backdrop-blur-md border-b border-[#1E2226]">
      <div className="max-w-6xl mx-auto px-8 h-16 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => onSelectTab('home')}
          className="flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg"
          aria-label="GymFlow Home"
        >
          <GymFlowLogo />
        </button>

        <nav aria-label="Primary navigation" className="flex items-center gap-7">
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded ${
                  isActive
                    ? 'text-[#F5F7F6]'
                    : 'text-[#8C949C] hover:text-[#DCE1E5]'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 right-0 -bottom-[17px] h-[2px] bg-emerald-500 rounded-full"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          {canCheckIn ? (
            <button
              type="button"
              onClick={onOpenScanner}
              data-testid="topbar-scan-qr-btn"
              className={`inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-xl text-sm font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#090A0B] active:scale-[0.98] ${
                activeTab === 'home'
                  ? 'bg-[#14171A] border border-[#2A3137] text-[#E5EAE8] hover:border-emerald-500/45 hover:text-emerald-400'
                  : 'bg-emerald-500 hover:bg-emerald-400 text-[#05140B]'
              }`}
            >
              <ScanLine className="w-4 h-4" aria-hidden="true" />
              <span>Scan QR Code</span>
            </button>
          ) : (
            <span
              data-testid="topbar-checkin-blocked"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs font-semibold text-rose-300 whitespace-nowrap"
            >
              Check-In Restricted
            </span>
          )}
        </div>
      </div>
    </header>
  );
}

export function MobileBottomNav({
  activeTab,
  onSelectTab,
}: Pick<NavigationProps, 'activeTab' | 'onSelectTab'>) {
  return (
    <nav
      aria-label="Mobile navigation"
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0E1012]/95 backdrop-blur-md border-t border-[#1E2226] pb-safe"
    >
      <div className="grid grid-cols-4 items-center h-16 max-w-lg mx-auto px-2">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex flex-col items-center justify-center min-h-[44px] min-w-[44px] rounded-xl transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                isActive
                  ? 'text-emerald-400'
                  : 'text-[#848D95] hover:text-[#D5DBE0]'
              }`}
            >
              <Icon
                className="w-[21px] h-[21px]"
                strokeWidth={isActive ? 2.2 : 1.75}
                aria-hidden="true"
              />
              <span className="text-[11px] font-medium tracking-tight mt-1 whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
