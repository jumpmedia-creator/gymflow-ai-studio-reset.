import type { DirectWhatsAppMessageType } from '../types/saas.ts';

export const WHATSAPP_CREDITS_PER_MESSAGE = 5;

export function calculateWhatsAppCreditsRequired(messageCount: number): number {
  if (!Number.isFinite(messageCount) || messageCount <= 0) return 0;
  return Math.floor(messageCount) * WHATSAPP_CREDITS_PER_MESSAGE;
}

export const DEFAULT_BIRTHDAY_WISH_TEMPLATE =
  'Happy Birthday, {member_name}! 🎂 Wishing you a wonderful year filled with happiness, good health and fitness. Keep achieving your goals! Best wishes from {gym_name}.';

export interface DirectWhatsAppTemplateDefinition {
  type: DirectWhatsAppMessageType;
  label: string;
  description: string;
  templateText: string;
}

export const DIRECT_WHATSAPP_TEMPLATES: readonly DirectWhatsAppTemplateDefinition[] = [
  {
    type: 'PAYMENT_REMINDER',
    label: 'Payment Reminder',
    description: 'Remind member about pending membership fees or due balance',
    templateText:
      'Hi {member_name}, this is a friendly reminder from {gym_name} regarding your pending membership payment ({amount_due}). Please complete your payment at the front desk or contact us if you need any help.',
  },
  {
    type: 'MEMBERSHIP_EXPIRY',
    label: 'Membership Expiry',
    description: 'Notify member before or after membership expiration',
    templateText:
      'Hi {member_name}, your {plan_name} membership at {gym_name} is due for renewal on {expiry_date}. Let us know if you would like to renew and continue your training uninterrupted.',
  },
  {
    type: 'ANNOUNCEMENT',
    label: 'Announcement',
    description: 'Share gym schedule changes, holidays, or club updates',
    templateText:
      'Hi {member_name}, quick update from {gym_name}: We wanted to keep you informed about our latest gym timings and upcoming club updates. See you at your next workout!',
  },
  {
    type: 'GENERAL',
    label: 'General Message',
    description: 'Personal check-in or general 1-to-1 communication',
    templateText:
      'Hi {member_name}, hope your workouts are going great! Reaching out from {gym_name} — please let us know if you need any support with your training or membership.',
  },
] as const;

export const DIRECT_WHATSAPP_MESSAGE_TYPES: readonly DirectWhatsAppMessageType[] = [
  'PAYMENT_REMINDER',
  'MEMBERSHIP_EXPIRY',
  'ANNOUNCEMENT',
  'GENERAL',
] as const;

/**
 * Normalizes Indian and E.164 phone numbers into digits-only format suitable for WhatsApp `wa.me` links:
 * - Strips spaces, dashes, brackets, and leading `+`
 * - Strips international dial prefix `00` (e.g. `0091 9876543210` -> `919876543210`)
 * - Converts 11-digit Indian trunk format `0XXXXXXXXXX` -> `91XXXXXXXXXX`
 * - Converts 10-digit Indian mobile numbers `XXXXXXXXXX` -> `91XXXXXXXXXX`
 * - Preserves valid `91XXXXXXXXXX` and other 10–15 digit international numbers
 */
export function normalizeWhatsAppPhone(rawPhone: string): string {
  let digits = (rawPhone ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00') && digits.length >= 12) {
    digits = digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return `91${digits.slice(1)}`;
  }
  if (digits.length === 10) {
    return `91${digits}`;
  }
  return digits;
}

/**
 * Validates whether a phone number can safely receive a WhatsApp message.
 * Rejects empty strings, all-identical/zero digit placeholders, non-10..15 digit lengths,
 * and malformed Indian 91-prefixed numbers (Indian mobile numbers must be 91 + 10 digits starting with 6–9).
 */
export function isValidWhatsAppPhone(rawPhone: string): boolean {
  const normalized = normalizeWhatsAppPhone(rawPhone);
  if (normalized.length < 10 || normalized.length > 15) return false;
  if (/^(\d)\1+$/.test(normalized)) return false;
  if (normalized.startsWith('91')) {
    if (normalized.length !== 12) return false;
    const national = normalized.slice(2);
    if (!/^[6-9]\d{9}$/.test(national)) return false;
    if (/^(\d)\1+$/.test(national)) return false;
  }
  return true;
}

/**
 * Renders an editable birthday wish message template supporting `{member_name}` and `{gym_name}` placeholders.
 */
export function renderBirthdayWishMessage(
  templateText: string | null | undefined,
  ctx: { memberName: string; gymName: string }
): string {
  const base = (templateText ?? '').trim() || DEFAULT_BIRTHDAY_WISH_TEMPLATE;
  const memberName = (ctx.memberName || 'Member').trim();
  const gymName = (ctx.gymName || 'Your Gym').trim();
  return base
    .replace(/\{member_name\}/gi, memberName)
    .replace(/\{gym_name\}/gi, gymName)
    .slice(0, 1000);
}

/**
 * Renders an editable direct WhatsApp message supporting `{member_name}`, `{gym_name}`,
 * `{plan_name}`, `{expiry_date}`, and `{amount_due}` placeholders.
 */
export function renderDirectWhatsAppMessage(
  templateText: string | null | undefined,
  ctx: {
    memberName: string;
    gymName: string;
    planName?: string | null;
    expiryDate?: string | null;
    amountDueFormatted?: string | null;
  }
): string {
  const base = (templateText ?? '').trim();
  if (!base) return '';
  const memberName = (ctx.memberName || 'Member').trim();
  const gymName = (ctx.gymName || 'Your Gym').trim();
  const planName = (ctx.planName || 'Membership').trim();
  const expiryDate = (ctx.expiryDate || 'your billing date').trim();
  const amountDue = (ctx.amountDueFormatted || 'pending balance').trim();

  return base
    .replace(/\{member_name\}/gi, memberName)
    .replace(/\{gym_name\}/gi, gymName)
    .replace(/\{plan_name\}/gi, planName)
    .replace(/\{expiry_date\}/gi, expiryDate)
    .replace(/\{amount_due\}/gi, amountDue)
    .slice(0, 1000);
}

/**
 * Builds a safe WhatsApp chat handoff URL (`https://wa.me/<digits>?text=...`)
 * strictly from a validated phone number. Opening this URL does NOT mark a message as sent.
 */
export function buildWhatsAppChatUrl(
  rawPhone: string,
  messageText: string
): string | null {
  if (!isValidWhatsAppPhone(rawPhone)) return null;
  const digits = normalizeWhatsAppPhone(rawPhone);
  if (!/^\d{10,15}$/.test(digits)) return null;
  const encoded = encodeURIComponent(messageText.trim());
  return `https://wa.me/${digits}?text=${encoded}`;
}

/**
 * Builds a safe WhatsApp Web fallback URL (`https://web.whatsapp.com/send?phone=<digits>&text=...`)
 * for desktop browsers or devices where the native WhatsApp app is unavailable.
 */
export function buildWhatsAppWebUrl(
  rawPhone: string,
  messageText: string
): string | null {
  if (!isValidWhatsAppPhone(rawPhone)) return null;
  const digits = normalizeWhatsAppPhone(rawPhone);
  if (!/^\d{10,15}$/.test(digits)) return null;
  const encoded = encodeURIComponent(messageText.trim());
  return `https://web.whatsapp.com/send?phone=${digits}&text=${encoded}`;
}

export type DirectWhatsAppLinkResult =
  | {
      ok: true;
      normalizedPhone: string;
      waMeUrl: string;
      whatsappWebUrl: string;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Validates recipient phone, prevents targeting the gym owner's own phone number,
 * and constructs both primary `https://wa.me/` and fallback `https://web.whatsapp.com/` deep links.
 */
export function buildDirectWhatsAppLinks(params: {
  recipientPhone: string | null | undefined;
  messageText: string;
  disallowedOwnerPhones?: Array<string | null | undefined>;
}): DirectWhatsAppLinkResult {
  const rawRecipient = (params.recipientPhone ?? '').trim();
  if (!rawRecipient) {
    return {
      ok: false,
      error: 'This member does not have a registered phone number. Please update their profile before sending WhatsApp.',
    };
  }
  if (!isValidWhatsAppPhone(rawRecipient)) {
    return {
      ok: false,
      error:
        'This member has an invalid phone number. Enter a valid 10-digit Indian mobile number (with or without +91) in their profile.',
    };
  }

  const normalizedRecipient = normalizeWhatsAppPhone(rawRecipient);
  const blockedOwnerNumbers = new Set(
    (params.disallowedOwnerPhones ?? [])
      .map((p) => normalizeWhatsAppPhone(p ?? ''))
      .filter((p) => p.length >= 10)
  );
  if (blockedOwnerNumbers.has(normalizedRecipient)) {
    return {
      ok: false,
      error:
        "Member phone number matches the gym owner's phone number. Update the member's phone number before opening WhatsApp.",
    };
  }

  const cleanMessage = (params.messageText ?? '').trim();
  if (!cleanMessage) {
    return {
      ok: false,
      error: 'Please enter a message before opening WhatsApp.',
    };
  }
  if (cleanMessage.length > 1000) {
    return {
      ok: false,
      error: 'Message must be 1,000 characters or fewer.',
    };
  }

  const waMeUrl = buildWhatsAppChatUrl(normalizedRecipient, cleanMessage);
  const whatsappWebUrl = buildWhatsAppWebUrl(normalizedRecipient, cleanMessage);
  if (!waMeUrl || !whatsappWebUrl) {
    return {
      ok: false,
      error: 'Unable to construct a valid WhatsApp link for this phone number.',
    };
  }

  return {
    ok: true,
    normalizedPhone: normalizedRecipient,
    waMeUrl,
    whatsappWebUrl,
  };
}
