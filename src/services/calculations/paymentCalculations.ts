import type {
  DiscountType,
  InvoiceLineItem,
  InvoiceRecord,
  InvoiceStatus,
  PaymentRecord,
} from '../../types/saas';

/**
 * Formats integer minor units (e.g., paise for INR: 500000 -> "₹5,000") cleanly.
 */
export function formatCurrencyMinor(
  minorUnits: number,
  currency = 'INR',
  showDecimals = false
): string {
  const safeMinor = Number.isFinite(minorUnits) ? Math.round(minorUnits) : 0;
  const major = safeMinor / 100;
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: showDecimals ? 2 : major % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(major);
}

export interface DiscountCalculationResult {
  valid: boolean;
  error?: string;
  discountMinor: number;
  finalMinor: number;
}

/**
 * Calculates fixed or percentage discount in integer minor units with strict bounds validation.
 */
export function calculateDiscountMinor(params: {
  subtotalMinor: number;
  discountType: DiscountType;
  discountValue: number; // integer minor units for FIXED, or 0..100 for PERCENTAGE
  maxAllowedPercent?: number;
  staffMaxDiscountPercent?: number;
}): DiscountCalculationResult {
  const {
    subtotalMinor,
    discountType,
    discountValue,
    maxAllowedPercent = 100,
    staffMaxDiscountPercent = 100,
  } = params;

  const safeSubtotal = Math.max(0, Math.round(subtotalMinor));
  if (discountType === 'NONE' || discountValue === 0) {
    return { valid: true, discountMinor: 0, finalMinor: safeSubtotal };
  }

  if (!Number.isFinite(discountValue) || discountValue < 0) {
    return {
      valid: false,
      error: 'Discount value cannot be negative.',
      discountMinor: 0,
      finalMinor: safeSubtotal,
    };
  }

  const effectivePercentCap = Math.min(maxAllowedPercent, staffMaxDiscountPercent);

  if (discountType === 'PERCENTAGE') {
    if (discountValue > effectivePercentCap) {
      return {
        valid: false,
        error: `Discount percentage cannot exceed ${effectivePercentCap}%.`,
        discountMinor: 0,
        finalMinor: safeSubtotal,
      };
    }
    const discountMinor = Math.round((safeSubtotal * discountValue) / 100);
    return {
      valid: true,
      discountMinor,
      finalMinor: Math.max(0, safeSubtotal - discountMinor),
    };
  }

  // FIXED discount (in minor units)
  const fixedMinor = Math.round(discountValue);
  if (fixedMinor > safeSubtotal) {
    return {
      valid: false,
      error: 'Fixed discount cannot exceed the subtotal amount.',
      discountMinor: 0,
      finalMinor: safeSubtotal,
    };
  }

  const impliedPercent =
    safeSubtotal > 0 ? (fixedMinor / safeSubtotal) * 100 : 0;
  if (impliedPercent > effectivePercentCap + 0.0001) {
    return {
      valid: false,
      error: `Discount exceeds your authorized limit of ${effectivePercentCap}%.`,
      discountMinor: 0,
      finalMinor: safeSubtotal,
    };
  }

  return {
    valid: true,
    discountMinor: fixedMinor,
    finalMinor: Math.max(0, safeSubtotal - fixedMinor),
  };
}

/**
 * Determines invoice status using consistent priority:
 * VOID > PAID > OVERDUE > PARTIALLY_PAID > UNPAID
 */
export function determineInvoiceStatus(params: {
  voided: boolean;
  totalMinor: number;
  amountPaidMinor: number;
  dueDateIso: string;
  gymLocalTodayIso: string;
}): InvoiceStatus {
  if (params.voided) return 'VOID';

  const balanceDueMinor = Math.max(0, params.totalMinor - params.amountPaidMinor);
  if (balanceDueMinor === 0) {
    return 'PAID';
  }
  if (params.dueDateIso < params.gymLocalTodayIso) {
    return 'OVERDUE';
  }
  if (params.amountPaidMinor > 0) {
    return 'PARTIALLY_PAID';
  }
  return 'UNPAID';
}

/**
 * Computes exact integer invoice totals from line items, discount, tax rate, and valid payment allocations.
 * Never allows balanceDueMinor < 0.
 */
export function calculateInvoiceFinancials(params: {
  items: InvoiceLineItem[];
  discountMinor: number;
  taxRatePercent: number;
  amountPaidMinor: number;
  voided: boolean;
  dueDateIso: string;
  gymLocalTodayIso: string;
}): {
  subtotalMinor: number;
  discountMinor: number;
  taxableMinor: number;
  taxMinor: number;
  totalMinor: number;
  amountPaidMinor: number;
  balanceDueMinor: number;
  status: InvoiceStatus;
} {
  const subtotalMinor = params.items.reduce(
    (sum, item) => sum + Math.max(0, Math.round(item.amountMinor)),
    0
  );
  const clampedDiscount = Math.min(
    subtotalMinor,
    Math.max(0, Math.round(params.discountMinor))
  );
  const taxableMinor = Math.max(0, subtotalMinor - clampedDiscount);
  const safeTaxRate = Math.max(0, params.taxRatePercent);
  const taxMinor = Math.round((taxableMinor * safeTaxRate) / 100);
  const totalMinor = taxableMinor + taxMinor;
  const clampedPaid = Math.min(
    totalMinor,
    Math.max(0, Math.round(params.amountPaidMinor))
  );
  const balanceDueMinor = Math.max(0, totalMinor - clampedPaid);

  const status = determineInvoiceStatus({
    voided: params.voided,
    totalMinor,
    amountPaidMinor: clampedPaid,
    dueDateIso: params.dueDateIso,
    gymLocalTodayIso: params.gymLocalTodayIso,
  });

  return {
    subtotalMinor,
    discountMinor: clampedDiscount,
    taxableMinor,
    taxMinor,
    totalMinor,
    amountPaidMinor: clampedPaid,
    balanceDueMinor,
    status,
  };
}

/**
 * Validates payment before recording and allocating to an invoice.
 */
export function validatePaymentAllocation(params: {
  invoice: InvoiceRecord;
  amountMinor: number;
  gymId: string;
  memberId: string;
  idempotencyKey: string;
  existingPayments: PaymentRecord[];
}): { valid: boolean; error?: string } {
  const { invoice, amountMinor, gymId, memberId, idempotencyKey, existingPayments } =
    params;

  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    return { valid: false, error: 'Payment amount must be greater than zero.' };
  }
  if (invoice.gymId !== gymId) {
    return { valid: false, error: 'Invoice does not belong to this gym.' };
  }
  if (invoice.memberId !== memberId) {
    return { valid: false, error: 'Invoice does not belong to this member.' };
  }
  if (invoice.voided || invoice.status === 'VOID') {
    return { valid: false, error: 'Cannot record payment against a void invoice.' };
  }
  if (amountMinor > invoice.balanceDueMinor) {
    return {
      valid: false,
      error: 'Payment amount cannot exceed the remaining invoice balance.',
    };
  }
  if (
    idempotencyKey &&
    existingPayments.some(
      (p) => p.gymId === gymId && p.idempotencyKey === idempotencyKey
    )
  ) {
    return {
      valid: false,
      error: 'Duplicate transaction detected (idempotency key already used).',
    };
  }

  return { valid: true };
}

/**
 * Computes net collected amount contributed by a single payment record.
 * Failed, Pending, and Cancelled payments contribute 0.
 */
export function getNetPaymentContributionMinor(payment: PaymentRecord): {
  grossMinor: number;
  refundMinor: number;
  netMinor: number;
} {
  if (
    payment.status === 'FAILED' ||
    payment.status === 'PENDING' ||
    payment.status === 'CANCELLED'
  ) {
    return { grossMinor: 0, refundMinor: 0, netMinor: 0 };
  }
  const grossMinor = Math.max(0, Math.round(payment.amountMinor));
  const refundMinor = Math.min(
    grossMinor,
    Math.max(0, Math.round(payment.refundAmountMinor))
  );
  return {
    grossMinor,
    refundMinor,
    netMinor: Math.max(0, grossMinor - refundMinor),
  };
}
