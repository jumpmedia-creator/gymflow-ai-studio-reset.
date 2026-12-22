import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  GymWhatsAppManualSend,
  type WhatsAppRecipientsPayload,
} from './GymWhatsAppManualSend.tsx';
import type { WhatsAppManualSendPreview } from '../../types/saas.ts';

function makeRecipientsFixture(): WhatsAppRecipientsPayload {
  return {
    todayIso: '2026-12-08',
    gymName: 'Alpha Fitness Club',
    timezone: 'Asia/Kolkata',
    activeMembers: [
      {
        memberId: 'mem-riya',
        memberName: 'Riya Sharma',
        memberCode: 'AF-1001',
        phone: '+91 98450 11223',
        normalizedPhone: '+919845011223',
        planName: 'Annual Pro',
        membershipEndDate: '2027-08-15',
        dateOfBirth: '1996-12-08',
        isBirthdayToday: true,
        birthdayWishStatus: 'PENDING',
      },
      {
        memberId: 'mem-kabir',
        memberName: 'Kabir Verma',
        memberCode: 'AF-1002',
        phone: '+91 98450 22334',
        normalizedPhone: '+919845022334',
        planName: 'Annual Pro',
        membershipEndDate: '2027-10-01',
        dateOfBirth: null,
        isBirthdayToday: false,
        birthdayWishStatus: 'PENDING',
      },
    ],
    birthdayMembers: [
      {
        memberId: 'mem-riya',
        memberName: 'Riya Sharma',
        memberCode: 'AF-1001',
        phone: '+91 98450 11223',
        normalizedPhone: '+919845011223',
        dateOfBirth: '1996-12-08',
        membershipStatus: 'ACTIVE',
        membershipStatusLabel: 'Active',
        planName: 'Annual Pro',
        membershipEndDate: '2027-08-15',
        whatsappOptIn: true,
        messagingEligible: true,
        ineligibleReason: null,
        birthdayWishStatus: 'PENDING',
        deliveryStatus: null,
        sentAt: null,
        providerMessageId: null,
        lastError: null,
        birthdayYear: '2026',
      },
      {
        memberId: 'mem-vikram',
        memberName: 'Vikram Nair',
        memberCode: 'AF-1003',
        phone: '+91 98450 33445',
        normalizedPhone: '+919845033445',
        dateOfBirth: '1992-12-08',
        membershipStatus: 'ACTIVE',
        membershipStatusLabel: 'Active',
        planName: 'Quarterly Strength',
        membershipEndDate: '2027-02-01',
        whatsappOptIn: true,
        messagingEligible: true,
        ineligibleReason: null,
        birthdayWishStatus: 'SENT',
        deliveryStatus: 'SENT',
        sentAt: '2026-12-08T05:00:00.000Z',
        providerMessageId: 'wamid.vikram.2026',
        lastError: null,
        birthdayYear: '2026',
      },
    ],
    birthdayHistory: [],
  };
}

describe('GymWhatsAppManualSend — Active Members & Birthday Wishes UI', () => {
  it('renders all 6 existing groups, Birthday Members group, Select Active Members, and Birthday Wishes template', () => {
    const html = renderToStaticMarkup(
      <GymWhatsAppManualSend
        gymId="gym-alpha"
        availableCredits={100}
        providerConfigured={true}
        onSent={() => {}}
        initialRecipients={makeRecipientsFixture()}
      />
    );

    // Existing 6 groups preserved + Birthday Members added
    assert.ok(html.includes('data-testid="whatsapp-group-expired"'));
    assert.ok(html.includes('data-testid="whatsapp-group-due"'));
    assert.ok(html.includes('data-testid="whatsapp-group-expiring_today"'));
    assert.ok(html.includes('data-testid="whatsapp-group-expiring_1_3_days"'));
    assert.ok(html.includes('data-testid="whatsapp-group-expiring_4_7_days"'));
    assert.ok(html.includes('data-testid="whatsapp-group-expiring_8_15_days"'));
    assert.ok(html.includes('data-testid="whatsapp-group-birthday_members"'));
    assert.ok(html.includes('Birthday Members'));

    // Birthday members panel shows today's birthdays and Sent badge
    assert.ok(html.includes('data-testid="whatsapp-birthday-members-panel"'));
    assert.ok(html.includes('data-testid="whatsapp-birthday-row-mem-riya"'));
    assert.ok(html.includes('data-testid="whatsapp-birthday-row-mem-vikram"'));
    assert.ok(html.includes('Sent'));

    // Select Active Members shows search, Select All, Clear Selection, member code, phone, expiry
    assert.ok(html.includes('data-testid="whatsapp-select-active-members"'));
    assert.ok(html.includes('Select Active Members'));
    assert.ok(html.includes('data-testid="whatsapp-select-all-active"'));
    assert.ok(html.includes('data-testid="whatsapp-clear-active-selection"'));
    assert.ok(html.includes('AF-1001'));
    assert.ok(html.includes('AF-1002'));
    assert.ok(html.includes('Kabir Verma'));
    assert.ok(html.includes('+91 98450 22334'));

    // Birthday Wishes template added alongside existing templates
    assert.ok(html.includes('data-testid="whatsapp-template-expiry_reminder"'));
    assert.ok(html.includes('data-testid="whatsapp-template-payment_due_reminder"'));
    assert.ok(html.includes('data-testid="whatsapp-template-birthday_wish"'));
    assert.ok(html.includes('Birthday Wishes'));
  });

  it('renders 5-credit per message breakdown, remaining balance, zero-credit Open WhatsApp link, and duplicate exclusion disclosure', () => {
    const preview: WhatsAppManualSendPreview = {
      totalSelected: 9,
      validCount: 8,
      invalidOrOptedOutCount: 1,
      creditsPerMessage: 5,
      estimatedCredits: 40,
      availableCredits: 100,
      remainingCreditsAfter: 60,
      shortfallCredits: 0,
      hasSufficientCredits: true,
      providerConfigured: true,
      messageType: 'BIRTHDAY_WISH',
      templateName: 'gymflow_birthday_wish',
      previewText:
        'Happy Birthday, Riya Sharma! Wishing you a wonderful year from Alpha Fitness Club.',
      recipients: [
        {
          memberId: 'mem-riya',
          memberName: 'Riya Sharma',
          memberCode: 'AF-1001',
          rawPhone: '+91 98450 11223',
          normalizedPhone: '+919845011223',
          valid: true,
          exclusionReason: null,
          birthdayDate: '1996-12-08',
          birthdayWishAlreadySent: false,
          personalizedMessage:
            'Happy Birthday, Riya Sharma! Wishing you a wonderful year from Alpha Fitness Club.',
          waChatUrl:
            'https://wa.me/919845011223?text=Happy%20Birthday%2C%20Riya%20Sharma!',
        },
        {
          memberId: 'mem-vikram',
          memberName: 'Vikram Nair',
          memberCode: 'AF-1003',
          rawPhone: '+91 98450 33445',
          normalizedPhone: '+919845033445',
          valid: false,
          exclusionReason: 'Birthday wish already sent for 2026',
          birthdayDate: '1992-12-08',
          birthdayWishAlreadySent: true,
        },
      ],
    };

    const html = renderToStaticMarkup(
      <GymWhatsAppManualSend
        gymId="gym-alpha"
        availableCredits={100}
        providerConfigured={true}
        onSent={() => {}}
        initialRecipients={makeRecipientsFixture()}
        initialPreview={preview}
      />
    );

    assert.ok(html.includes('data-testid="whatsapp-cost-per-message"'));
    assert.ok(html.includes('data-testid="whatsapp-selected-recipients"'));
    assert.ok(html.includes('data-testid="whatsapp-total-credits-required"'));
    assert.ok(html.includes('data-testid="whatsapp-available-credits"'));
    assert.ok(html.includes('data-testid="whatsapp-remaining-credits-after"'));
    assert.ok(html.includes('8 × 5 credits'));
    assert.ok(html.includes('40'));
    assert.ok(html.includes('100'));
    assert.ok(html.includes('60'));
    assert.ok(html.includes('data-testid="whatsapp-recipient-previews"'));
    assert.ok(html.includes('Open WhatsApp'));
    assert.ok(html.includes('https://wa.me/919845011223?text='));
    assert.ok(html.includes('rel="noopener noreferrer"'));
    assert.ok(
      html.includes(
        'Opening WhatsApp chat deducts 0 credits and does not automatically mark the message as sent.'
      )
    );
    assert.ok(html.includes('Birthday wish already sent for 2026'));
  });

  it('explains insufficient balance and blocks confirmation when fewer than 5 credits remain', () => {
    const preview: WhatsAppManualSendPreview = {
      totalSelected: 1,
      validCount: 1,
      invalidOrOptedOutCount: 0,
      creditsPerMessage: 5,
      estimatedCredits: 5,
      availableCredits: 4,
      remainingCreditsAfter: 0,
      shortfallCredits: 1,
      hasSufficientCredits: false,
      providerConfigured: true,
      messageType: 'EXPIRY_REMINDER',
      templateName: 'gymflow_membership_expiry_7d',
      previewText: 'Hi Riya Sharma, your membership expires soon.',
      recipients: [
        {
          memberId: 'mem-riya',
          memberName: 'Riya Sharma',
          memberCode: 'AF-1001',
          rawPhone: '+91 98450 11223',
          normalizedPhone: '+919845011223',
          valid: true,
          exclusionReason: null,
        },
      ],
    };

    const html = renderToStaticMarkup(
      <GymWhatsAppManualSend
        gymId="gym-alpha"
        availableCredits={4}
        providerConfigured={true}
        onSent={() => {}}
        initialRecipients={makeRecipientsFixture()}
        initialPreview={preview}
      />
    );

    assert.ok(html.includes('data-testid="whatsapp-insufficient-balance-alert"'));
    assert.ok(html.includes('5 credits'));
    assert.ok(html.includes('Insufficient WhatsApp credits'));
  });
});
