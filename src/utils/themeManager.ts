import { useCallback, useEffect, useState } from 'react';
import type { ThemePreference } from '../types/saas';
import { apiFetch } from './apiClient';

export type EffectiveTheme = 'light' | 'dark';

const THEME_STORAGE_PREFIX = 'gymflow_theme_v1';
const THEME_CHANGE_EVENT = 'gymflow:theme-change';

export function getThemeStorageKey(userId?: string | null): string {
  const clean = typeof userId === 'string' && userId.trim() ? userId.trim() : 'guest';
  return `${THEME_STORAGE_PREFIX}:${clean}`;
}

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function resolveEffectiveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean
): EffectiveTheme {
  if (preference === 'system') {
    return systemPrefersDark ? 'dark' : 'light';
  }
  return preference;
}

export function readThemePreference(
  userId?: string | null,
  storage?: Pick<Storage, 'getItem'> | null
): ThemePreference {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!store) return 'system';
  try {
    const raw = store.getItem(getThemeStorageKey(userId));
    return isThemePreference(raw) ? raw : 'system';
  } catch {
    return 'system';
  }
}

export function writeThemePreference(
  userId: string | null | undefined,
  preference: ThemePreference,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!store) return;
  try {
    store.setItem(getThemeStorageKey(userId), preference);
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function applyThemeToDocument(effectiveTheme: EffectiveTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('light', effectiveTheme === 'light');
  root.classList.toggle('dark', effectiveTheme === 'dark');
  root.setAttribute('data-theme', effectiveTheme);
  root.style.colorScheme = effectiveTheme;
}

export function useThemePreference(
  userId?: string | null,
  serverPreference?: ThemePreference | null
) {
  const [preference, setPreferenceState] = useState<ThemePreference>(() =>
    isThemePreference(serverPreference) ? serverPreference : readThemePreference(userId)
  );
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    getSystemPrefersDark()
  );

  // Sync from server-persisted user preference when signed-in user changes or refreshes
  useEffect(() => {
    if (isThemePreference(serverPreference)) {
      setPreferenceState(serverPreference);
      writeThemePreference(userId, serverPreference);
      return;
    }
    setPreferenceState(readThemePreference(userId));
  }, [userId, serverPreference]);

  // Listen for OS theme changes when System Default is active
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (e: MediaQueryListEvent) => {
      setSystemPrefersDark(e.matches);
    };
    setSystemPrefersDark(mq.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  // Synchronize across components in the same tab (e.g., Settings -> App root)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const key = getThemeStorageKey(userId);
    const handleCustom = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string; preference: ThemePreference }>).detail;
      if (detail && detail.key === key && isThemePreference(detail.preference)) {
        setPreferenceState(detail.preference);
      }
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === key && isThemePreference(event.newValue)) {
        setPreferenceState(event.newValue);
      }
    };
    window.addEventListener(THEME_CHANGE_EVENT, handleCustom);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, handleCustom);
      window.removeEventListener('storage', handleStorage);
    };
  }, [userId]);

  const effectiveTheme = resolveEffectiveTheme(preference, systemPrefersDark);

  useEffect(() => {
    applyThemeToDocument(effectiveTheme);
  }, [effectiveTheme]);

  const setPreference = useCallback(
    (next: ThemePreference) => {
      setPreferenceState(next);
      writeThemePreference(userId, next);
      applyThemeToDocument(resolveEffectiveTheme(next, getSystemPrefersDark()));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(THEME_CHANGE_EVENT, {
            detail: { key: getThemeStorageKey(userId), preference: next },
          })
        );
      }
      if (userId) {
        void apiFetch('/api/auth/preferences', {
          method: 'PATCH',
          body: { themePreference: next },
        }).catch(() => {
          // Local storage remains updated; next authenticated session retries sync
        });
      }
    },
    [userId]
  );

  return {
    preference,
    effectiveTheme,
    setPreference,
  };
}
