import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInspectionUrl,
  getPlatformSectionFromPath,
  getPlatformSectionLabel,
  isValidGymId,
  parseInspectionLocation,
  resolveInspectionReturnTarget,
  sanitizeInspectableGymSection,
  sanitizePlatformReturnPath,
  type TenantInspectionContext,
} from './tenantInspection';

describe('tenantInspection navigation safety and context restoration', () => {
  it('allowlists only valid Super Admin platform routes for returnTo', () => {
    assert.equal(sanitizePlatformReturnPath('/platform/dashboard'), '/platform/dashboard');
    assert.equal(sanitizePlatformReturnPath('/platform/gyms'), '/platform/gyms');
    assert.equal(sanitizePlatformReturnPath('/platform/revenue'), '/platform/revenue');
    assert.equal(sanitizePlatformReturnPath('/platform/audit'), '/platform/audit');
    assert.equal(sanitizePlatformReturnPath('/platform/gyms/'), '/platform/gyms');
  });

  it('rejects open redirects, auth routes, gym routes, and recursive inspection routes', () => {
    assert.equal(sanitizePlatformReturnPath('https://evil.example/phish'), '/platform/gyms');
    assert.equal(sanitizePlatformReturnPath('//evil.example/phish'), '/platform/gyms');
    assert.equal(sanitizePlatformReturnPath('/auth/login'), '/platform/gyms');
    assert.equal(sanitizePlatformReturnPath('/gym/dashboard'), '/platform/gyms');
    assert.equal(
      sanitizePlatformReturnPath('/platform/inspect/gym-meridian/dashboard'),
      '/platform/gyms'
    );
    assert.equal(sanitizePlatformReturnPath('javascript:alert(1)'), '/platform/gyms');
    assert.equal(sanitizePlatformReturnPath('', '/platform/revenue'), '/platform/revenue');
  });

  it('validates gym IDs strictly', () => {
    assert.equal(isValidGymId('gym-meridian'), true);
    assert.equal(isValidGymId('gym_apex_01'), true);
    assert.equal(isValidGymId('../etc/passwd'), false);
    assert.equal(isValidGymId('gym/meridian'), false);
    assert.equal(isValidGymId(''), false);
    assert.equal(isValidGymId(null), false);
  });

  it('builds and parses inspection URLs cleanly across all gym sections', () => {
    const url = buildInspectionUrl(
      'gym-meridian',
      'reports',
      '/platform/revenue',
      'gym-meridian'
    );
    assert.equal(
      url,
      '/platform/inspect/gym-meridian/reports?returnTo=%2Fplatform%2Frevenue&selectedTenant=gym-meridian'
    );

    const [pathname, search] = url.split('?');
    const parsed = parseInspectionLocation(pathname, `?${search}`);
    assert.deepEqual(parsed, {
      gymId: 'gym-meridian',
      gymSection: 'reports',
      returnPath: '/platform/revenue',
      selectedTenantId: 'gym-meridian',
    });
  });

  it('defaults invalid gym sections cleanly to dashboard without failing', () => {
    assert.equal(sanitizeInspectableGymSection('members'), 'members');
    assert.equal(sanitizeInspectableGymSection('staff'), 'staff');
    assert.equal(sanitizeInspectableGymSection('unknown'), 'dashboard');

    const parsed = parseInspectionLocation(
      '/platform/inspect/gym-iron/unknown-section',
      '?returnTo=%2Fplatform%2Fgyms'
    );
    assert.deepEqual(parsed, {
      gymId: 'gym-iron',
      gymSection: 'dashboard',
      returnPath: '/platform/gyms',
      selectedTenantId: 'gym-iron',
    });
  });

  it('returns null for non-inspection or malformed inspection paths', () => {
    assert.equal(parseInspectionLocation('/platform/gyms', ''), null);
    assert.equal(parseInspectionLocation('/gym/dashboard', ''), null);
    assert.equal(parseInspectionLocation('/platform/inspect/', ''), null);
    assert.equal(parseInspectionLocation('/platform/inspect/%2e%2e/dashboard', ''), null);
  });

  it('resolves exact return path, selected tenant, and preserved UI state on exit', () => {
    const savedContext: TenantInspectionContext = {
      gymId: 'gym-meridian',
      gymName: 'GymFlow Meridian Club',
      returnPath: '/platform/gyms',
      originSection: 'gyms',
      selectedTenantId: 'gym-meridian',
      reopenDetailsModal: true,
      preservedUiState: {
        gymSearch: 'Meridian',
        gymStatusFilter: 'ACTIVE',
        gymSort: 'mrr',
      },
    };

    const parsed = parseInspectionLocation(
      '/platform/inspect/gym-meridian/payments',
      '?returnTo=%2Fplatform%2Fgyms&selectedTenant=gym-meridian'
    );

    const resolved = resolveInspectionReturnTarget(savedContext, parsed);
    assert.deepEqual(resolved, {
      returnPath: '/platform/gyms',
      originSection: 'gyms',
      selectedTenantId: 'gym-meridian',
      reopenDetailsModal: true,
      preservedUiState: {
        gymSearch: 'Meridian',
        gymStatusFilter: 'ACTIVE',
        gymSort: 'mrr',
      },
    });
  });

  it('falls back safely to URL returnTo and selectedTenant when saved context is absent', () => {
    const parsed = parseInspectionLocation(
      '/platform/inspect/gym-apex/dashboard',
      '?returnTo=%2Fplatform%2Faudit&selectedTenant=gym-apex'
    );

    const resolved = resolveInspectionReturnTarget(null, parsed);
    assert.deepEqual(resolved, {
      returnPath: '/platform/audit',
      originSection: 'audit',
      selectedTenantId: 'gym-apex',
      reopenDetailsModal: false,
      preservedUiState: undefined,
    });
  });

  it('maps platform paths to exact sections and human-readable labels', () => {
    assert.equal(getPlatformSectionFromPath('/platform/gyms'), 'gyms');
    assert.equal(getPlatformSectionLabel('/platform/gyms'), 'Gym Tenants');
    assert.equal(getPlatformSectionLabel('/platform/revenue'), 'Billing & Revenue');
    assert.equal(getPlatformSectionLabel('/platform/dashboard'), 'Platform Overview');
    assert.equal(getPlatformSectionLabel('/platform/audit'), 'Activity & System');
  });
});
