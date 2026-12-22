/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AuthSessionUser } from './types/saas';
import { apiFetch, setAuthToken } from './utils/apiClient';
import { useThemePreference } from './utils/themeManager';
import {
  restoreFirebasePhoneSession,
  signOutFirebaseOwner,
} from './services/firebaseOwnerAuth';
import {
  getDefaultRouteForRole,
  isCheckInOnlyStaff,
  navigate,
  useLocation,
} from './utils/router';
import {
  buildInspectionUrl,
  getPlatformSectionLabel,
  parseInspectionLocation,
  resolveInspectionReturnTarget,
  type TenantInspectionContext,
} from './utils/tenantInspection';
import { AuthView } from './components/auth/AuthView';
import {
  SuperAdminPortal,
  type RestoredSuperAdminContext,
} from './components/platform/SuperAdminPortal';
import { GymPortal } from './components/gym/GymPortal';
import { StaffCheckInPortal } from './components/gym/StaffCheckInPortal';
import { MemberPortal } from './components/member/MemberPortal';

export default function App() {
  const { pathname, search } = useLocation();
  const [user, setUser] = useState<AuthSessionUser | null>(null);
  useThemePreference(user?.id, user?.themePreference);
  const [restoringSession, setRestoringSession] = useState(true);
  const [activeInspection, setActiveInspection] =
    useState<TenantInspectionContext | null>(null);
  const [restoredAdminContext, setRestoredAdminContext] =
    useState<RestoredSuperAdminContext | null>(null);

  const lastInspectionRef = useRef<TenantInspectionContext | null>(null);
  const wasInspectingRef = useRef(false);

  // Restore valid returning session (HttpOnly cookie first, then valid persisted Firebase session)
  // so authenticated Members and Gym Owners are not repeatedly prompted for login/OTP.
  useEffect(() => {
    let cancelled = false;

    const restoreSession = async () => {
      try {
        const me = await apiFetch<{ user: AuthSessionUser }>('/api/auth/me');
        if (!cancelled && me?.user) {
          setUser(me.user);
          return;
        }
      } catch {
        // No active server cookie session — check if a returning Member or Gym Owner has a valid Firebase session
      }

      const firebaseSession = await restoreFirebasePhoneSession();
      if (!cancelled && firebaseSession?.user) {
        setAuthToken(firebaseSession.token);
        setUser(firebaseSession.user);
      }
    };

    void restoreSession().finally(() => {
      if (!cancelled) {
        setRestoringSession(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const parsedInspection = useMemo(
    () =>
      user?.role === 'SUPER_ADMIN'
        ? parseInspectionLocation(pathname, search)
        : null,
    [pathname, search, user?.role]
  );

  const handleAuthenticated = (token: string, sessionUser: AuthSessionUser) => {
    setAuthToken(token);
    setActiveInspection(null);
    setRestoredAdminContext(null);
    lastInspectionRef.current = null;
    wasInspectingRef.current = false;
    setUser(sessionUser);
    navigate(
      getDefaultRouteForRole(sessionUser.role, sessionUser.permissions),
      true
    );
  };

  const handleRefreshSession = useCallback(async () => {
    try {
      const me = await apiFetch<{ user: AuthSessionUser }>('/api/auth/me');
      if (me?.user) {
        setUser(me.user);
      }
    } catch {
      // Keep current state if session check fails transiently
    }
  }, []);

  const handleLogout = () => {
    const logoutPromise = apiFetch('/api/auth/logout', { method: 'POST' }).catch(
      () => {}
    );
    void logoutPromise.finally(() => {
      setAuthToken(null);
      void signOutFirebaseOwner();
    });
    setActiveInspection(null);
    setRestoredAdminContext(null);
    lastInspectionRef.current = null;
    wasInspectingRef.current = false;
    setUser(null);
    navigate('/auth/login', true);
  };

  const handleInspectTenant = useCallback((context: TenantInspectionContext) => {
    setActiveInspection(context);
    lastInspectionRef.current = context;
    const inspectionUrl = buildInspectionUrl(
      context.gymId,
      'dashboard',
      context.returnPath,
      context.selectedTenantId
    );
    navigate(inspectionUrl, false, { gymflowInspection: context });
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  }, []);

  const handleExitInspection = useCallback(() => {
    const saved =
      activeInspection ??
      lastInspectionRef.current ??
      ((typeof window !== 'undefined'
        ? (window.history.state as { gymflowInspection?: TenantInspectionContext } | null)
            ?.gymflowInspection
        : null) ??
        null);

    const target = resolveInspectionReturnTarget(saved, parsedInspection);
    setRestoredAdminContext({
      selectedTenantId: target.selectedTenantId,
      reopenDetailsModal: target.reopenDetailsModal,
      preservedUiState: target.preservedUiState,
      restoreNonce: Date.now(),
    });
    setActiveInspection(null);
    lastInspectionRef.current = null;
    wasInspectingRef.current = false;
    // Replace the inspection URL with the exact original Super Admin page so
    // session, section, and selected tenant are preserved without redirect loops.
    navigate(target.returnPath, true);
  }, [activeInspection, parsedInspection]);

  // Keep Super Admin restored context consistent when exiting inspection via browser Back
  useEffect(() => {
    if (user?.role !== 'SUPER_ADMIN') return;

    if (parsedInspection) {
      wasInspectingRef.current = true;
      if (!activeInspection || activeInspection.gymId !== parsedInspection.gymId) {
        const stateCtx =
          typeof window !== 'undefined'
            ? (
                window.history.state as {
                  gymflowInspection?: TenantInspectionContext;
                } | null
              )?.gymflowInspection ?? null
            : null;

        if (stateCtx && stateCtx.gymId === parsedInspection.gymId) {
          setActiveInspection(stateCtx);
          lastInspectionRef.current = stateCtx;
        }
      }
      return;
    }

    if (wasInspectingRef.current) {
      wasInspectingRef.current = false;
      const saved = lastInspectionRef.current;
      if (saved) {
        setRestoredAdminContext({
          selectedTenantId: saved.selectedTenantId,
          reopenDetailsModal: saved.reopenDetailsModal,
          preservedUiState: saved.preservedUiState,
          restoreNonce: Date.now(),
        });
        setActiveInspection(null);
        lastInspectionRef.current = null;
      }
    }
  }, [activeInspection, parsedInspection, user?.role]);

  // Enforce role-based route boundaries cleanly
  useEffect(() => {
    if (restoringSession) return;

    if (!user) {
      if (pathname !== '/auth/login' && pathname !== '/setup-super-admin') {
        navigate('/auth/login', true);
      }
      return;
    }

    if (user.role === 'SUPER_ADMIN') {
      if (pathname.startsWith('/platform/inspect') && !parsedInspection) {
        navigate('/platform/gyms', true);
      } else if (!pathname.startsWith('/platform/')) {
        navigate('/platform/dashboard', true);
      }
    } else if (isCheckInOnlyStaff(user)) {
      if (pathname !== '/gym/checkin') {
        navigate('/gym/checkin', true);
      }
    } else if (
      (user.role === 'GYM_OWNER' || user.role === 'GYM_STAFF') &&
      !pathname.startsWith('/gym/')
    ) {
      navigate(getDefaultRouteForRole(user.role, user.permissions), true);
    } else if (user.role === 'GYM_MEMBER' && !pathname.startsWith('/member/')) {
      navigate('/member/home', true);
    }
  }, [parsedInspection, pathname, restoringSession, user]);

  if (restoringSession) {
    return (
      <div className="min-h-screen bg-[#090A0B] text-[#F5F7F6] flex items-center justify-center">
        <div className="text-xs font-medium text-[#8C949C]">
          Restoring GymFlow session...
        </div>
      </div>
    );
  }

  if (!user) {
    const isSetupRoute = pathname === '/setup-super-admin';
    return (
      <AuthView
        onAuthenticated={handleAuthenticated}
        initialAdminFlow={isSetupRoute}
        initialSetupMode={isSetupRoute}
      />
    );
  }

  if (user.role === 'SUPER_ADMIN') {
    if (parsedInspection) {
      const returnPath =
        activeInspection?.returnPath ?? parsedInspection.returnPath;
      const selectedTenantId =
        activeInspection?.selectedTenantId ?? parsedInspection.selectedTenantId;
      return (
        <GymPortal
          user={user}
          pathname={pathname}
          onLogout={handleLogout}
          inspectionMode={{
            gymId: parsedInspection.gymId,
            gymName:
              activeInspection?.gymId === parsedInspection.gymId
                ? activeInspection.gymName
                : undefined,
            gymSection: parsedInspection.gymSection,
            returnPath,
            returnSectionLabel: getPlatformSectionLabel(returnPath),
            selectedTenantId,
            onExitInspection: handleExitInspection,
          }}
        />
      );
    }

    return (
      <SuperAdminPortal
        user={user}
        pathname={pathname}
        onLogout={handleLogout}
        onInspectTenant={handleInspectTenant}
        restoredContext={restoredAdminContext}
      />
    );
  }

  if (isCheckInOnlyStaff(user)) {
    return <StaffCheckInPortal user={user} onLogout={handleLogout} />;
  }

  if (user.role === 'GYM_OWNER' || user.role === 'GYM_STAFF') {
    return (
      <GymPortal
        user={user}
        pathname={pathname}
        onLogout={handleLogout}
        onRefreshSession={handleRefreshSession}
        onSessionUpdated={setUser}
      />
    );
  }

  return <MemberPortal pathname={pathname} onLogout={handleLogout} />;
}
