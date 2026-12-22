import type { BillingInterval, SaaSPlanDefinition } from '../types/saas.ts';
import {
  findIndianStateByExactName,
  validateIndianStateAndCity,
} from '../data/indianLocations.ts';
import { normalizePhoneToE164 } from './phoneUtils.ts';

export type TenantOnboardingMode = 'TRIAL' | 'PAID';

export const DEFAULT_TRIAL_DURATION_DAYS = 7;

export interface TenantOnboardingPaymentInput {
  amountInr?: string;
  paymentMethod?: string;
  paymentDateIso?: string;
  transactionReference?: string;
  notes?: string;
}

export interface TenantCreateFormInput {
  name: string;
  ownerName: string;
  ownerPhone: string;
  helpDeskPhone?: string;
  ownerEmail: string;
  phone: string;
  city: string;
  state: string;
  country: string;
  address: string;
  planId: string;
  billingInterval: BillingInterval;
  subscriptionMode: TenantOnboardingMode;
  customEnterprisePriceInr?: string;
  payment?: TenantOnboardingPaymentInput;
  todayIso?: string;
}

export type TenantCreateFieldErrors = Partial<
  Record<
    | 'name'
    | 'ownerName'
    | 'ownerPhone'
    | 'helpDeskPhone'
    | 'ownerEmail'
    | 'city'
    | 'state'
    | 'country'
    | 'address'
    | 'planId'
    | 'billingInterval'
    | 'customEnterprisePriceInr'
    | 'customPriceMinor'
    | 'paymentAmountInr'
    | 'paymentMethod'
    | 'paymentDateIso'
    | 'transactionReference'
    | 'paymentNotes',
    string
  >
>;

export const ALLOWED_ONBOARDING_PAYMENT_METHODS = [
  'UPI',
  'BANK_TRANSFER',
  'CASH',
  'CARD',
  'OTHER',
] as const;

/**
 * Validates a required transaction reference / UTR for Paid Subscription onboarding.
 * Accepts real UTR, IMPS, NEFT, UPI, bank, card, or cash receipt references (3–100 chars)
 * while rejecting blank, too-short, or punctuation-only values.
 */
export function validatePaidOnboardingTransactionReference(
  rawRef: string | undefined | null
): { valid: boolean; normalized: string; error?: string } {
  const trimmed = typeof rawRef === 'string' ? rawRef.trim() : '';
  if (trimmed.length < 3 || trimmed.length > 100) {
    return {
      valid: false,
      normalized: '',
      error: 'Enter a verified transaction reference / UTR (3–100 characters).',
    };
  }
  const alnumMatches = trimmed.match(/[A-Za-z0-9]/g) ?? [];
  if (
    alnumMatches.length < 3 ||
    !/^[A-Za-z0-9][A-Za-z0-9._:/\-\s#]{1,98}[A-Za-z0-9]$/.test(trimmed)
  ) {
    return {
      valid: false,
      normalized: '',
      error:
        'Enter a valid transaction reference / UTR using letters, numbers, or separators (- / : . #).',
    };
  }
  return { valid: true, normalized: trimmed };
}

/**
 * Validates Indian mobile numbers strictly (10 digits starting with 6–9, with or
 * without +91 / 91 / 0 prefix) while also supporting valid international E.164 numbers
 * when an explicit non-+91 country code is entered.
 */
export function validateTenantOwnerPhone(
  rawPhone: string,
  country = 'India'
): { valid: boolean; e164: string; error?: string } {
  const trimmed = rawPhone.trim();
  if (!trimmed) {
    return {
      valid: false,
      e164: '',
      error: 'Owner mobile number is required.',
    };
  }

  const normalized = normalizePhoneToE164(trimmed, '+91');
  if (!normalized.valid) {
    return {
      valid: false,
      e164: '',
      error:
        normalized.error ??
        'Enter a valid 10-digit Indian mobile number (e.g. +91 98765 43210).',
    };
  }

  const isIndia = country.trim().toLowerCase() === 'india' || !country.trim();
  if (isIndia && normalized.e164.startsWith('+91')) {
    const localDigits = normalized.e164.slice(3);
    if (!/^[6-9]\d{9}$/.test(localDigits)) {
      return {
        valid: false,
        e164: '',
        error: 'Enter a valid 10-digit Indian mobile number starting with 6–9.',
      };
    }
  }

  return { valid: true, e164: normalized.e164 };
}

/**
 * Validates a gym's Help Desk phone number (Indian 10-digit mobile/STD number or
 * international E.164 format). Distinct from Owner OTP phone and staff phones.
 */
export function validateHelpDeskPhone(
  rawPhone: string | undefined | null,
  options?: { required?: boolean }
): { valid: boolean; e164: string; error?: string } {
  const trimmed = String(rawPhone ?? '').trim();
  if (!trimmed) {
    if (options?.required) {
      return {
        valid: false,
        e164: '',
        error: 'Help desk number is required.',
      };
    }
    return { valid: true, e164: '' };
  }

  const normalized = normalizePhoneToE164(trimmed, '+91');
  if (!normalized.valid) {
    return {
      valid: false,
      e164: '',
      error:
        'Enter a valid Help Desk number (10-digit Indian number or international format with country code).',
    };
  }

  return { valid: true, e164: normalized.e164 };
}

export function validateTenantCreateForm(
  input: TenantCreateFormInput,
  availablePlans: SaaSPlanDefinition[],
  extraCitiesByStateCode?: Record<string, readonly string[]>
): {
  valid: boolean;
  fieldErrors: TenantCreateFieldErrors;
  normalizedOwnerPhone: string;
  normalizedHelpDeskPhone: string;
  resolvedTrialDays: number;
  canonicalState: string;
  canonicalCity: string;
  stateCode: string | null;
} {
  const fieldErrors: TenantCreateFieldErrors = {};

  const name = input.name.trim();
  if (!name) {
    fieldErrors.name = 'Gym name is required.';
  } else if (name.length < 2 || name.length > 120) {
    fieldErrors.name = 'Gym name must be between 2 and 120 characters.';
  }

  const ownerName = input.ownerName.trim();
  if (!ownerName) {
    fieldErrors.ownerName = 'Owner name is required.';
  } else if (ownerName.length < 2) {
    fieldErrors.ownerName = 'Enter the full owner name.';
  }

  const phoneCheck = validateTenantOwnerPhone(input.ownerPhone, input.country);
  if (!phoneCheck.valid) {
    fieldErrors.ownerPhone =
      phoneCheck.error ?? 'Enter a valid mobile number.';
  }

  const helpDeskCheck = validateHelpDeskPhone(input.helpDeskPhone);
  if (!helpDeskCheck.valid) {
    fieldErrors.helpDeskPhone =
      helpDeskCheck.error ?? 'Enter a valid Help Desk number.';
  }

  const ownerEmail = input.ownerEmail.trim();
  if (ownerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) {
    fieldErrors.ownerEmail = 'Enter a valid email address.';
  }

  const locationCheck = validateIndianStateAndCity({
    state: input.state,
    city: input.city,
    extraCitiesByStateCode,
  });
  if (locationCheck.stateError) {
    fieldErrors.state = locationCheck.stateError;
  }
  if (locationCheck.cityError) {
    fieldErrors.city = locationCheck.cityError;
  }

  if (!input.address.trim()) {
    fieldErrors.address = 'Street / locality address is required.';
  }

  const selectedPlan = availablePlans.find(
    (p) => p.id === input.planId && p.isActive
  );
  if (!selectedPlan) {
    fieldErrors.planId = 'Select an active subscription plan.';
  }

  if (
    input.billingInterval !== 'MONTHLY' &&
    input.billingInterval !== 'YEARLY'
  ) {
    fieldErrors.billingInterval = 'Choose Monthly or Annual billing tenure.';
  }

  const resolvedTrialDays = DEFAULT_TRIAL_DURATION_DAYS;

  if (input.subscriptionMode === 'PAID') {
    let expectedPayableMinor = 0;
    if (selectedPlan) {
      if (selectedPlan.isCustomEnterprise) {
        const customVal = Number(input.customEnterprisePriceInr);
        if (!Number.isFinite(customVal) || customVal < 100) {
          fieldErrors.customEnterprisePriceInr =
            'Enter a custom Enterprise price of at least ₹100 for paid onboarding.';
        } else {
          expectedPayableMinor = Math.round(customVal * 100);
        }
      } else {
        expectedPayableMinor =
          input.billingInterval === 'YEARLY'
            ? selectedPlan.annualPriceMinor
            : selectedPlan.monthlyPriceMinor;
      }
    }

    if (input.payment?.amountInr !== undefined) {
      const trimmedAmount = input.payment.amountInr.trim();
      const parsedAmountInr = Number(trimmedAmount);
      const parsedAmountMinor = Math.round(parsedAmountInr * 100);
      if (
        !trimmedAmount ||
        !/^\d+(\.\d{1,2})?$/.test(trimmedAmount) ||
        !Number.isFinite(parsedAmountInr) ||
        parsedAmountMinor < 100
      ) {
        fieldErrors.paymentAmountInr =
          'Enter a valid payment amount of at least ₹1 (up to 2 decimal places).';
      } else if (expectedPayableMinor > 0 && parsedAmountMinor > expectedPayableMinor) {
        const expectedInr = Number((expectedPayableMinor / 100).toFixed(2));
        fieldErrors.paymentAmountInr = `Payment amount cannot exceed the total payable amount (₹${expectedInr.toLocaleString('en-IN')}).`;
      }
    }

    const paymentMethod = (input.payment?.paymentMethod ?? '').trim();
    if (
      !(ALLOWED_ONBOARDING_PAYMENT_METHODS as readonly string[]).includes(
        paymentMethod
      )
    ) {
      fieldErrors.paymentMethod =
        'Select a valid payment method (UPI, Bank Transfer, Cash, Card, or Other).';
    }

    const paymentDateIso = (input.payment?.paymentDateIso ?? '').trim();
    if (paymentDateIso) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDateIso)) {
        fieldErrors.paymentDateIso =
          'Enter a valid payment date in YYYY-MM-DD format.';
      } else if (input.todayIso && paymentDateIso > input.todayIso) {
        fieldErrors.paymentDateIso = 'Payment date cannot be in the future.';
      }
    }

    const txRefCheck = validatePaidOnboardingTransactionReference(
      input.payment?.transactionReference
    );
    if (!txRefCheck.valid) {
      fieldErrors.transactionReference =
        txRefCheck.error ??
        'Enter a verified transaction reference / UTR (3–100 characters).';
    }

    if ((input.payment?.notes ?? '').trim().length > 500) {
      fieldErrors.paymentNotes = 'Payment notes cannot exceed 500 characters.';
    }
  }

  return {
    valid: Object.keys(fieldErrors).length === 0,
    fieldErrors,
    normalizedOwnerPhone: phoneCheck.valid ? phoneCheck.e164 : '',
    normalizedHelpDeskPhone: helpDeskCheck.valid ? helpDeskCheck.e164 : '',
    resolvedTrialDays,
    canonicalState: locationCheck.canonicalState ?? '',
    canonicalCity: locationCheck.canonicalCity ?? '',
    stateCode: locationCheck.stateCode,
  };
}

/**
 * Shared Edit Gym Tenant location validator.
 * Enforces the same 28-state / 8-UT + state-scoped city rules as Add Gym Tenant,
 * while preserving backward compatibility when an existing historical tenant has
 * missing or legacy non-catalog state/city values that are left untouched.
 */
export function validateTenantEditLocation(params: {
  state?: string;
  city?: string;
  previousState?: string | null;
  previousCity?: string | null;
  extraCitiesByStateCode?: Record<string, readonly string[]>;
}): {
  valid: boolean;
  shouldUpdateState: boolean;
  shouldUpdateCity: boolean;
  canonicalState?: string;
  canonicalCity?: string;
  stateError?: string;
  cityError?: string;
} {
  const prevState = (params.previousState ?? '').trim();
  const prevCity = (params.previousCity ?? '').trim();
  const hasIncomingState = params.state !== undefined;
  const hasIncomingCity = params.city !== undefined;

  if (!hasIncomingState && !hasIncomingCity) {
    return {
      valid: true,
      shouldUpdateState: false,
      shouldUpdateCity: false,
    };
  }

  const nextState = hasIncomingState ? params.state!.trim() : prevState;
  const nextCity = hasIncomingCity ? params.city!.trim() : prevCity;

  const stateUnchanged = !hasIncomingState || nextState === prevState;
  const cityUnchanged = !hasIncomingCity || nextCity === prevCity;

  // Preserve historical records cleanly when the admin edits unrelated fields
  // (e.g. gym name, phone, billing) without modifying legacy/blank location fields.
  if (stateUnchanged && cityUnchanged) {
    return {
      valid: true,
      shouldUpdateState: false,
      shouldUpdateCity: false,
      canonicalState: prevState,
      canonicalCity: prevCity,
    };
  }

  // If the admin changes state or city, enforce strict official Indian State & City validation.
  // Special case: if previous state was a valid official state and only city changed, validate against it.
  // If state changed, city MUST belong to the newly selected state (cannot keep a city from another state).
  const check = validateIndianStateAndCity({
    state: nextState,
    city: nextCity,
    extraCitiesByStateCode: params.extraCitiesByStateCode,
  });

  if (!check.valid) {
    // Allow clearing both fields only if both were previously empty (handled above),
    // otherwise require a valid State + City pair whenever location is being updated.
    const stateRecord = findIndianStateByExactName(nextState);
    return {
      valid: false,
      shouldUpdateState: false,
      shouldUpdateCity: false,
      stateError:
        check.stateError ??
        (!stateRecord ? 'Select a valid Indian State or Union Territory.' : undefined),
      cityError: check.cityError,
    };
  }

  return {
    valid: true,
    shouldUpdateState: hasIncomingState || check.canonicalState !== prevState,
    shouldUpdateCity: hasIncomingCity || check.canonicalCity !== prevCity,
    canonicalState: check.canonicalState ?? nextState,
    canonicalCity: check.canonicalCity ?? nextCity,
  };
}

export function formatGymCityState(
  cityOrParams?:
    | string
    | null
    | {
        city?: string | null;
        state?: string | null;
        country?: string | null;
        address?: string | null;
      },
  stateArg?: string | null
): string {
  if (cityOrParams && typeof cityOrParams === 'object') {
    const city = (cityOrParams.city ?? '').trim();
    const state = (cityOrParams.state ?? '').trim();
    if (city && state) return `${city}, ${state}`;
    if (city) return city;
    if (state) return state;
    return (cityOrParams.address ?? '').trim();
  }
  const city = (cityOrParams ?? '').trim();
  const state = (stateArg ?? '').trim();
  if (city && state) return `${city}, ${state}`;
  if (city) return city;
  if (state) return state;
  return '';
}
