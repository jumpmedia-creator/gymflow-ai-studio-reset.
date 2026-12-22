import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getThemeStorageKey,
  readThemePreference,
  resolveEffectiveTheme,
  writeThemePreference,
} from './themeManager';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

test('persists theme preference independently per user account', () => {
  const storage = createMemoryStorage();
  assert.equal(readThemePreference('usr-owner-a', storage), 'system');

  writeThemePreference('usr-owner-a', 'light', storage);
  writeThemePreference('usr-owner-b', 'dark', storage);

  assert.equal(readThemePreference('usr-owner-a', storage), 'light');
  assert.equal(readThemePreference('usr-owner-b', storage), 'dark');
  assert.equal(readThemePreference('usr-owner-c', storage), 'system');
  assert.notEqual(getThemeStorageKey('usr-owner-a'), getThemeStorageKey('usr-owner-b'));
});

test('resolves Light, Dark, and System Default against OS preference', () => {
  assert.equal(resolveEffectiveTheme('light', true), 'light');
  assert.equal(resolveEffectiveTheme('dark', false), 'dark');
  assert.equal(resolveEffectiveTheme('system', true), 'dark');
  assert.equal(resolveEffectiveTheme('system', false), 'light');
});
