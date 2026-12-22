import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuthView } from './AuthView.tsx';
import { SuperAdminSecurityCard } from '../platform/SuperAdminSecurityCard.tsx';
import {
  formatIndianPhoneDisplay,
  normalizeAdminPhoneInput,
} from '../../services/demoAdminAuth.ts';
import {
  mapFirebaseAuthError,
  sendSuperAdminOtp,
  verifySuperAdminOtpAndCreateSession,
} from '../../services/firebaseOwnerAuth.ts';
import { ApiError } from '../../utils/apiClient.ts';

describe('AuthView, Super Admin Fixed-Destination Phone OTP & Zero-Exposure UI Suite', () => {
  it('renders Member, Staff, and Gym Owner OTP login tabs and Admin Login entry cleanly', () => {
    const html = renderToStaticMarkup(
      React.createElement(AuthView, { onAuthenticated: () => {} })
    );
    assert.ok(html.includes('data-testid="tab-member-login"'));
    assert.ok(html.includes('data-testid="tab-staff-otp-signin"'));
    assert.ok(html.includes('data-testid="tab-owner-otp-signin"'));
    assert.ok(html.includes('data-testid="admin-login-button"'));
    assert.ok(html.includes('Admin Login'));
  });

  it('renders SuperAdminSecurityCard as a read-only Firebase Phone OTP status card without phone or password exposure', () => {
    const html = renderToStaticMarkup(
      React.createElement(SuperAdminSecurityCard, {
        onRotatedSignOut: () => {},
      })
    );
    assert.ok(html.includes('Firebase Phone OTP Authentication'));
    assert.ok(html.includes('data-testid="super-admin-phone-otp-status"'));
    assert.ok(!html.includes('82873'));
    assert.ok(!html.includes('95294'));
    assert.ok(!html.includes('5294'));
    assert.ok(!html.includes('+91'));
    assert.ok(!html.includes('type="password"'));
    assert.ok(!html.includes('data-testid="rotate-password-submit"'));
    assert.ok(!html.includes('recommendedEnvHash'));
  });

  it('keeps generic phone formatting and normalization helpers without hardcoded numbers', () => {
    assert.equal(formatIndianPhoneDisplay('9876543210'), '+91 98765 43210');
    assert.equal(formatIndianPhoneDisplay('+919876543210'), '+91 98765 43210');

    const local = normalizeAdminPhoneInput('9876543210');
    assert.equal(local.valid, true);
    assert.equal(local.e164, '+919876543210');

    const bad = normalizeAdminPhoneInput('12345');
    assert.equal(bad.valid, false);
  });

  it('validates sessionInfo and 6-digit OTP inputs in Super Admin OTP client helpers without accepting a phone number', async () => {
    assert.equal(sendSuperAdminOtp.length, 1);
    await assert.rejects(
      () => verifySuperAdminOtpAndCreateSession('', '123456'),
      /OTP session expired/i
    );
    await assert.rejects(
      () => verifySuperAdminOtpAndCreateSession('opaque-session-info', '123'),
      /valid 6-digit verification code/i
    );
  });

  it('maps Firebase Phone OTP, UID conflict, retired password, and backend error states clearly', () => {
    assert.match(
      mapFirebaseAuthError(new ApiError('retired', 410, null, 'ADMIN_PASSWORD_AUTH_RETIRED')),
      /retired|Firebase Phone OTP/i
    );
    assert.match(
      mapFirebaseAuthError(new ApiError('wrong phone', 403, null, 'UNAUTHORIZED_ADMIN_PHONE')),
      /does not match the authorized Super Admin account/i
    );
    assert.match(
      mapFirebaseAuthError(new ApiError('missing', 403, null, 'SUPER_ADMIN_ACCOUNT_NOT_FOUND')),
      /Authorized Super Admin account was not found/i
    );
    assert.match(
      mapFirebaseAuthError(new ApiError('inactive', 403, null, 'ACCOUNT_INACTIVE')),
      /inactive/i
    );
    assert.match(
      mapFirebaseAuthError(new ApiError('linked', 409, null, 'UID_ALREADY_LINKED')),
      /already associated with another account/i
    );
    assert.match(
      mapFirebaseAuthError(new ApiError('conflict', 403, null, 'UID_CONFLICT')),
      /Unauthorized Firebase identity/i
    );
    assert.match(
      mapFirebaseAuthError(new ApiError('provider', 403, null, 'UNSUPPORTED_AUTH_PROVIDER')),
      /Unsupported authentication provider/i
    );
    assert.match(
      mapFirebaseAuthError(new ApiError('bad otp', 401, null, 'INVALID_VERIFICATION_CODE')),
      /incorrect/i
    );
    assert.match(
      mapFirebaseAuthError(new ApiError('expired', 401, null, 'OTP_SESSION_EXPIRED')),
      /expired/i
    );
    assert.match(
      mapFirebaseAuthError(new ApiError('captcha', 400, null, 'CAPTCHA_CHECK_FAILED')),
      /Verification check failed/i
    );
    assert.match(
      mapFirebaseAuthError(new ApiError('denied', 403, null, 'UNAUTHORIZED_ROLE')),
      /denied|permission/i
    );
    assert.match(
      mapFirebaseAuthError(new ApiError('revoked', 401, null, 'TOKEN_REVOKED')),
      /revoked|sign in again/i
    );
    assert.match(
      mapFirebaseAuthError(new ApiError('', 503, null, 'FIREBASE_ADMIN_NOT_CONFIGURED')),
      /Firebase Admin/i
    );
    assert.match(
      mapFirebaseAuthError({ code: 'permission-denied', message: 'Denied' }),
      /Firestore permission denied/i
    );
    assert.match(
      mapFirebaseAuthError(new ApiError('offline', 0, null, 'NETWORK_ERROR')),
      /backend server|internet connection/i
    );
  });

  it('initially displays only the Send OTP button with zero phone, password, or setup-token inputs', () => {
    const readyHtml = renderToStaticMarkup(
      React.createElement(AuthView, {
        onAuthenticated: () => {},
        initialAdminFlow: true,
        initialAdminConfig: {
          authMethod: 'FIREBASE_PHONE_OTP',
          otpEnabled: true,
          uidLinked: true,
          firebaseAdminConfigured: true,
          firebaseAdminInitialized: true,
          firebaseSdkInitialized: true,
          firebaseLiveVerified: true,
          firebaseAdminState: 'initialized',
          firebaseProjectId: 'gymflow-saas-prod',
          environment: 'cloud-run',
          readinessStatus: 'ready',
        },
      })
    );

    assert.ok(readyHtml.includes('data-testid="admin-login-panel"'));
    assert.ok(readyHtml.includes('data-testid="admin-send-otp-button"'));
    assert.ok(readyHtml.includes('Send OTP'));
    assert.ok(!readyHtml.includes('data-testid="admin-refresh-status-button"'));
    assert.ok(!readyHtml.includes('data-testid="admin-authorized-phone-display"'));
    assert.ok(!readyHtml.includes('82873'));
    assert.ok(!readyHtml.includes('95294'));
    assert.ok(!readyHtml.includes('5294'));
    assert.ok(!readyHtml.includes('+91'));
    assert.ok(!readyHtml.includes('type="tel"'));
    assert.ok(!readyHtml.includes('type="password"'));
    assert.ok(!readyHtml.includes('data-testid="admin-password-input"'));
    assert.ok(!readyHtml.includes('data-testid="admin-one-time-setup-form"'));
    assert.ok(!readyHtml.includes('data-testid="admin-setup-token-input"'));
    assert.ok(!readyHtml.includes('data-testid="admin-firebase-config-warning"'));
    assert.ok(readyHtml.includes('id="super-admin-firebase-recaptcha"'));
    assert.ok(readyHtml.includes('Firebase Phone OTP'));
    assert.ok(readyHtml.includes('Initialized'));
  });

  it('renders preview warning and migration notice when opened via /setup-super-admin', () => {
    const setupRouteHtml = renderToStaticMarkup(
      React.createElement(AuthView, {
        onAuthenticated: () => {},
        initialAdminFlow: true,
        initialSetupMode: true,
        initialAdminConfig: {
          authMethod: 'FIREBASE_PHONE_OTP',
          otpEnabled: true,
          uidLinked: false,
          firebaseAdminConfigured: false,
          firebaseAdminInitialized: false,
          firebaseSdkInitialized: false,
          firebaseLiveVerified: false,
          firebaseAdminState: 'not-initialized',
          firebaseProjectId: 'gymflow-saas-prod',
          environment: 'ai-studio-preview',
          readinessStatus: 'preview-not-ready',
        },
      })
    );

    assert.ok(!setupRouteHtml.includes('data-testid="admin-authorized-phone-display"'));
    assert.ok(!setupRouteHtml.includes('82873'));
    assert.ok(!setupRouteHtml.includes('5294'));
    assert.ok(setupRouteHtml.includes('data-testid="admin-send-otp-button"'));
    assert.ok(setupRouteHtml.includes('replaced by Firebase Phone OTP'));
    assert.ok(setupRouteHtml.includes('data-testid="admin-firebase-config-warning"'));
    assert.ok(!setupRouteHtml.includes('type="password"'));
    assert.ok(!setupRouteHtml.includes('SUPER_ADMIN_SETUP_TOKEN'));
  });
});
