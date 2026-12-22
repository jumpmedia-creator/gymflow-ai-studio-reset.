import { useEffect, useState } from 'react';
import type { AuthSessionUser, UserRole } from '../types/saas';
import { getStaffDefaultRoute, isOnlyCheckInStaff } from './staffPermissions';

const ROUTE_EVENT = 'gymflow:navigate';

export interface RouterLocation {
  pathname: string;
  search: string;
}

export function navigate(
  path: string,
  replace = false,
  state?: unknown
): void {
  if (typeof window === 'undefined') return;
  const currentFull = `${window.location.pathname}${window.location.search}`;
  if (currentFull === path) return;
  const nextState = state !== undefined ? state : {};
  if (replace) {
    window.history.replaceState(nextState, '', path);
  } else {
    window.history.pushState(nextState, '', path);
  }
  window.dispatchEvent(new Event(ROUTE_EVENT));
}

export function useLocation(): RouterLocation {
  const [loc, setLoc] = useState<RouterLocation>(() =>
    typeof window !== 'undefined'
      ? { pathname: window.location.pathname, search: window.location.search }
      : { pathname: '/auth/login', search: '' }
  );

  useEffect(() => {
    const sync = () =>
      setLoc({
        pathname: window.location.pathname,
        search: window.location.search,
      });
    window.addEventListener('popstate', sync);
    window.addEventListener(ROUTE_EVENT, sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener(ROUTE_EVENT, sync);
    };
  }, []);

  return loc;
}

export function usePathname(): string {
  return useLocation().pathname;
}

export function isCheckInOnlyStaff(user: Pick<AuthSessionUser, 'role' | 'permissions'>): boolean {
  return isOnlyCheckInStaff(user);
}

export function getDefaultRouteForRole(
  role: UserRole,
  permissions?: AuthSessionUser['permissions']
): string {
  switch (role) {
    case 'SUPER_ADMIN':
      return '/platform/dashboard';
    case 'GYM_OWNER':
      return '/gym/dashboard';
    case 'GYM_STAFF':
      return getStaffDefaultRoute(permissions);
    case 'GYM_MEMBER':
      return '/member/home';
  }
}
