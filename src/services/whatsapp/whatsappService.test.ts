import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  buildDirectWhatsAppLinks,
  buildWhatsAppChatUrl,
  buildWhatsAppIdempotencyKey,
  buildWhatsAppWebUrl,
  calculateWhatsAppCreditsRequired,
  createDefaultWhatsAppConfig,
  DEFAULT_BIRTHDAY_WISH_TEMPLATE,
  DIRECT_WHATSAPP_TEMPLATES,
  dispatchWhatsAppTemplateMessage,
  evaluateWebhookStatusTransition,
  extractWhatsAppWebhookStatuses,
  getWhatsAppProviderStatus,
  isValidWhatsAppPhone,
  normalizeWhatsAppPhone,
  reconcileWhatsAppWalletFromLedger,
  renderBirthdayWishMessage,
  renderDirectWhatsAppMessage,
  renderWhatsAppTemplatePreview,
  resolveManualRecipientGroupMembers,
  selectBirthdayWishCandidates,
  selectEligibleActiveWhatsAppMembers,
  selectExpiryReminderCandidates,
  selectPaymentDueReminderCandidates,
  selectTodayBirthdayMembers,
  verifyWhatsAppWebhookSignature,
  WHATSAPP_CREDITS_PER_MESSAGE,
} from './whatsappService';
import type {
  GymMemberRecord,
  InvoiceRecord,
  MembershipRecord,
  WhatsAppCreditTransaction,
  WhatsAppMessageLog,
  WhatsAppWalletRecord,
} from '../../types/saas';

test('reports NOT_CONFIGURED honestly and deducts zero credits when server env vars are missing', async () => {
  const status = getWhatsAppProviderStatus({});
  assert.equal(status.configured, false);
  assert.equal(status.phoneNumberId, null);

  const result = await dispatchWhatsAppTemplateMessage({
    recipientPhone: '+91 98450 11223',
    templateName: 'gymflow_membership_expiry_7d',
    languageCode: 'en',
    bodyParameters: ['Aarav', 'Iron Pulse', '2026-04-22'],
    walletBalanceCredits: 500,
    env: {},
  });

  assert.equal(result.status, 'NOT_CONFIGURED');
  assert.equal(result.creditsToDeduct, 0);
  assert.equal(result.providerMessageId, null);
});

test('blocks dispatch with INSUFFICIENT_CREDITS when wallet balance is below 5 credits even if configured', async () => {
  for (const balance of [0, 4]) {
    let called = false;
    const result = await dispatchWhatsAppTemplateMessage({
      recipientPhone: '+91 98450 11223',
      templateName: 'gymflow_membership_expiry_3d',
      languageCode: 'en',
      bodyParameters: ['Aarav'],
      walletBalanceCredits: balance,
      env: {
        WHATSAPP_ACCESS_TOKEN: 'test-token-never-exposed',
        WHATSAPP_PHONE_NUMBER_ID: '1234567890',
      },
      fetchImpl: async () => {
        called = true;
        return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.1' }] }) };
      },
    });

    assert.equal(called, false);
    assert.equal(result.status, 'FAILED');
    assert.equal(result.errorCode, 'INSUFFICIENT_CREDITS');
    assert.equal(result.creditsToDeduct, 0);
  }
});

test('dispatches official Meta Cloud API template and deducts exactly 5 credits only on provider acceptance', async () => {
  assert.equal(WHATSAPP_CREDITS_PER_MESSAGE, 5);
  assert.equal(calculateWhatsAppCreditsRequired(0), 0);
  assert.equal(calculateWhatsAppCreditsRequired(1), 5);
  assert.equal(calculateWhatsAppCreditsRequired(5), 25);
  assert.equal(calculateWhatsAppCreditsRequired(8), 40);

  let capturedUrl = '';
  let capturedAuth = '';

  const result = await dispatchWhatsAppTemplateMessage({
    recipientPhone: '9845011223',
    templateName: 'gymflow_membership_expiry_1d',
    languageCode: 'en',
    bodyParameters: ['Priya', 'Iron Pulse', '2026-04-16'],
    walletBalanceCredits: 10,
    env: {
      WHATSAPP_ACCESS_TOKEN: 'secret-wa-token',
      WHATSAPP_PHONE_NUMBER_ID: '9988776655',
      WHATSAPP_GRAPH_API_VERSION: 'v21.0',
    },
    fetchImpl: async (url, init) => {
      capturedUrl = url;
      capturedAuth = init?.headers?.Authorization ?? '';
      return {
        ok: true,
        status: 200,
        json: async () => ({ messages: [{ id: 'wamid.HBgMOTE5ODQ1MDExMjIz' }] }),
      };
    },
  });

  assert.equal(capturedUrl, 'https://graph.facebook.com/v21.0/9988776655/messages');
  assert.equal(capturedAuth, 'Bearer secret-wa-token');
  assert.equal(result.status, 'SENT');
  assert.equal(result.providerMessageId, 'wamid.HBgMOTE5ODQ1MDExMjIz');
  assert.equal(result.creditsToDeduct, 5);

  // Invalid phone and provider errors deduct 0 credits
  const invalidRes = await dispatchWhatsAppTemplateMessage({
    recipientPhone: '123',
    templateName: 'gymflow_membership_expiry_1d',
    languageCode: 'en',
    bodyParameters: ['Priya'],
    walletBalanceCredits: 50,
    env: {
      WHATSAPP_ACCESS_TOKEN: 'secret-wa-token',
      WHATSAPP_PHONE_NUMBER_ID: '9988776655',
    },
  });
  assert.equal(invalidRes.status, 'FAILED');
  assert.equal(invalidRes.errorCode, 'INVALID_PHONE');
  assert.equal(invalidRes.creditsToDeduct, 0);

  const failedRes = await dispatchWhatsAppTemplateMessage({
    recipientPhone: '9845011223',
    templateName: 'gymflow_membership_expiry_1d',
    languageCode: 'en',
    bodyParameters: ['Priya'],
    walletBalanceCredits: 50,
    env: {
      WHATSAPP_ACCESS_TOKEN: 'secret-wa-token',
      WHATSAPP_PHONE_NUMBER_ID: '9988776655',
    },
    fetchImpl: async () => ({
      ok: false,
      status: 500,
      json: async () => ({ error: { code: 500, message: 'Provider outage' } }),
    }),
  });
  assert.equal(failedRes.status, 'FAILED');
  assert.equal(failedRes.creditsToDeduct, 0);
});

test('selects 7d/3d/1d/0d/expired candidates while respecting member opt-out and idempotency', () => {
  const config = createDefaultWhatsAppConfig('gym-1', 'Iron Pulse');
  const todayIso = '2026-04-15';

  const makeMember = (
    id: string,
    memberCode: string,
    name: string,
    phone: string,
    currentMembershipId: string,
    whatsappOptIn: boolean
  ): GymMemberRecord => ({
    id,
    gymId: 'gym-1',
    userId: `u-${id}`,
    memberCode,
    name,
    email: `${id}@example.com`,
    phone,
    avatarUrl: '',
    gender: 'Other',
    dateOfBirth: '1995-01-01',
    emergencyContact: '',
    dateOfJoining: '2026-03-01',
    accountStatus: 'ACTIVE',
    currentMembershipId,
    whatsappOptIn,
    notes: '',
  });

  const makeMembership = (
    id: string,
    memberId: string,
    startDate: string,
    endDate: string
  ): MembershipRecord => ({
    id,
    gymId: 'gym-1',
    memberId,
    planId: 'p1',
    planName: 'Monthly',
    startDate,
    originalEndDate: endDate,
    endDate,
    activationDate: startDate,
    createdDate: startDate,
    renewalOfMembershipId: null,
    cancelledAt: null,
    suspended: false,
    freezes: [],
    statusEvents: [],
  });

  const members: GymMemberRecord[] = [
    makeMember('mem-7d', 'M01', 'Seven Days', '+91 9800000001', 'ms-7d', true),
    makeMember('mem-optout', 'M02', 'Opted Out', '+91 9800000002', 'ms-optout', false),
    makeMember('mem-dup', 'M03', 'Already Sent', '+91 9800000003', 'ms-dup', true),
    makeMember('mem-expired', 'M04', 'Just Expired', '+91 9800000004', 'ms-expired', true),
  ];

  const memberships: MembershipRecord[] = [
    makeMembership('ms-7d', 'mem-7d', '2026-03-22', '2026-04-22'),
    makeMembership('ms-optout', 'mem-optout', '2026-03-18', '2026-04-18'),
    makeMembership('ms-dup', 'mem-dup', '2026-03-16', '2026-04-16'),
    makeMembership('ms-expired', 'mem-expired', '2026-03-14', '2026-04-14'),
  ];

  const existingLogs: WhatsAppMessageLog[] = [
    {
      id: 'wa-log-existing',
      gymId: 'gym-1',
      memberId: 'mem-dup',
      memberName: 'Already Sent',
      recipientPhone: '+91 9800000003',
      membershipId: 'ms-dup',
      notificationType: 'EXPIRY_REMINDER_1D',
      templateName: 'gymflow_membership_expiry_1d',
      status: 'SENT',
      providerMessageId: 'wamid.existing',
      idempotencyKey: buildWhatsAppIdempotencyKey({
        gymId: 'gym-1',
        memberId: 'mem-dup',
        membershipId: 'ms-dup',
        notificationType: 'EXPIRY_REMINDER_1D',
        targetDateIso: todayIso,
      }),
      creditsDeducted: 1,
      attempts: 1,
      errorCode: null,
      errorMessage: null,
      scheduledForDateIso: todayIso,
      createdAt: '2026-04-15T06:00:00.000Z',
      updatedAt: '2026-04-15T06:00:00.000Z',
    },
  ];

  const candidates = selectExpiryReminderCandidates({
    gymId: 'gym-1',
    todayIso,
    config,
    members,
    memberships,
    existingLogs,
  });

  assert.deepEqual(
    candidates.map((c) => [c.member.id, c.notificationType]),
    [
      ['mem-7d', 'EXPIRY_REMINDER_7D'],
      ['mem-expired', 'MEMBERSHIP_EXPIRED'],
    ]
  );
});

test('verifies HMAC-SHA256 webhook signatures and extracts Meta delivery status updates', () => {
  const secret = 'meta-app-secret-2026';
  const payload = {
    entry: [
      {
        changes: [
          {
            value: {
              statuses: [
                { id: 'wamid.123', status: 'delivered' },
                {
                  id: 'wamid.456',
                  status: 'failed',
                  errors: [{ code: 131047, title: 'Re-engagement message' }],
                },
              ],
            },
          },
        ],
      },
    ],
  };
  const rawBody = JSON.stringify(payload);
  const validSig =
    'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

  assert.equal(
    verifyWhatsAppWebhookSignature({ rawBody, signatureHeader: validSig, appSecret: secret }),
    true
  );
  assert.equal(
    verifyWhatsAppWebhookSignature({
      rawBody,
      signatureHeader: 'sha256=deadbeef',
      appSecret: secret,
    }),
    false
  );

  const updates = extractWhatsAppWebhookStatuses(payload);
  assert.equal(updates.length, 2);
  assert.equal(updates[0].providerMessageId, 'wamid.123');
  assert.equal(updates[0].status, 'DELIVERED');
  assert.equal(updates[1].status, 'FAILED');
  assert.equal(updates[1].errorCode, '131047');
});

test('selects payment due and birthday wish candidates accurately while skipping paid, missing DOB, and yearly duplicates', () => {
  const config = createDefaultWhatsAppConfig('gym-1', 'Iron Pulse');
  config.schedules.paymentDueReminder = true;
  config.schedules.birthdayWishes = true;
  const todayIso = '2026-04-15';

  const makeMember = (
    id: string,
    name: string,
    dob: string,
    currentMembershipId: string
  ): GymMemberRecord => ({
    id,
    gymId: 'gym-1',
    userId: `u-${id}`,
    memberCode: id.toUpperCase(),
    name,
    email: `${id}@example.com`,
    phone: '+91 9845011223',
    avatarUrl: '',
    gender: 'Other',
    dateOfBirth: dob,
    emergencyContact: '',
    dateOfJoining: '2026-01-01',
    accountStatus: 'ACTIVE',
    currentMembershipId,
    whatsappOptIn: true,
    notes: '',
  });

  const members: GymMemberRecord[] = [
    makeMember('m-due', 'Due Member', '1994-04-15', 'ms-active-1'),
    makeMember('m-paid', 'Paid Member', '', 'ms-active-2'),
    makeMember('m-bday-dup', 'Already Wished', '1990-04-15', 'ms-active-3'),
    makeMember('m-bday-exp', 'Expired Birthday', '1992-04-15', 'ms-expired'),
  ];

  const memberships: MembershipRecord[] = [
    {
      id: 'ms-active-1',
      gymId: 'gym-1',
      memberId: 'm-due',
      planId: 'p1',
      planName: 'Monthly',
      startDate: '2026-04-01',
      originalEndDate: '2026-05-01',
      endDate: '2026-05-01',
      activationDate: '2026-04-01',
      createdDate: '2026-04-01',
      renewalOfMembershipId: null,
      cancelledAt: null,
      suspended: false,
      freezes: [],
      statusEvents: [],
    },
    {
      id: 'ms-active-2',
      gymId: 'gym-1',
      memberId: 'm-paid',
      planId: 'p1',
      planName: 'Monthly',
      startDate: '2026-04-01',
      originalEndDate: '2026-05-01',
      endDate: '2026-05-01',
      activationDate: '2026-04-01',
      createdDate: '2026-04-01',
      renewalOfMembershipId: null,
      cancelledAt: null,
      suspended: false,
      freezes: [],
      statusEvents: [],
    },
    {
      id: 'ms-active-3',
      gymId: 'gym-1',
      memberId: 'm-bday-dup',
      planId: 'p1',
      planName: 'Monthly',
      startDate: '2026-04-01',
      originalEndDate: '2026-05-01',
      endDate: '2026-05-01',
      activationDate: '2026-04-01',
      createdDate: '2026-04-01',
      renewalOfMembershipId: null,
      cancelledAt: null,
      suspended: false,
      freezes: [],
      statusEvents: [],
    },
    {
      id: 'ms-expired',
      gymId: 'gym-1',
      memberId: 'm-bday-exp',
      planId: 'p1',
      planName: 'Monthly',
      startDate: '2026-02-01',
      originalEndDate: '2026-03-01',
      endDate: '2026-03-01',
      activationDate: '2026-02-01',
      createdDate: '2026-02-01',
      renewalOfMembershipId: null,
      cancelledAt: null,
      suspended: false,
      freezes: [],
      statusEvents: [],
    },
  ];

  const invoices: InvoiceRecord[] = [
    {
      id: 'inv-unpaid',
      invoiceNumber: 'INV-1',
      gymId: 'gym-1',
      memberId: 'm-due',
      membershipId: 'ms-active-1',
      saleCategory: 'NEW_MEMBERSHIP',
      invoiceDate: '2026-04-01',
      dueDate: '2026-04-10',
      items: [],
      subtotalMinor: 150000,
      discountType: 'NONE',
      discountValue: 0,
      discountMinor: 0,
      discountReason: '',
      taxRatePercent: 0,
      taxMinor: 0,
      totalMinor: 150000,
      amountPaidMinor: 50000,
      balanceDueMinor: 100000,
      status: 'PARTIALLY_PAID',
      voided: false,
    },
    {
      id: 'inv-paid',
      invoiceNumber: 'INV-2',
      gymId: 'gym-1',
      memberId: 'm-paid',
      membershipId: 'ms-active-2',
      saleCategory: 'NEW_MEMBERSHIP',
      invoiceDate: '2026-04-01',
      dueDate: '2026-04-10',
      items: [],
      subtotalMinor: 150000,
      discountType: 'NONE',
      discountValue: 0,
      discountMinor: 0,
      discountReason: '',
      taxRatePercent: 0,
      taxMinor: 0,
      totalMinor: 150000,
      amountPaidMinor: 150000,
      balanceDueMinor: 0,
      status: 'PAID',
      voided: false,
    },
  ];

  const existingLogs: WhatsAppMessageLog[] = [
    {
      id: 'wa-bday-sent',
      gymId: 'gym-1',
      memberId: 'm-bday-dup',
      memberName: 'Already Wished',
      recipientPhone: '+91 9845011223',
      membershipId: 'ms-active-3',
      notificationType: 'BIRTHDAY_WISH',
      templateName: 'gymflow_birthday_wish',
      status: 'SENT',
      providerMessageId: 'wamid.bday',
      idempotencyKey: 'wa:gym-1:m-bday-dup:BIRTHDAY_WISH:2026',
      creditsDeducted: 1,
      attempts: 1,
      errorCode: null,
      errorMessage: null,
      scheduledForDateIso: todayIso,
      createdAt: '2026-04-15T04:00:00.000Z',
      updatedAt: '2026-04-15T04:00:00.000Z',
    },
  ];

  const dueCandidates = selectPaymentDueReminderCandidates({
    gymId: 'gym-1',
    todayIso,
    config,
    members,
    invoices,
    existingLogs,
  });
  assert.deepEqual(
    dueCandidates.map((c) => [c.member.id, c.dueAmountMinor]),
    [['m-due', 100000]]
  );

  const bdayCandidates = selectBirthdayWishCandidates({
    gymId: 'gym-1',
    todayIso,
    config,
    members,
    memberships,
    existingLogs,
  });
  assert.deepEqual(
    bdayCandidates.map((c) => c.member.id),
    ['m-due']
  );

  // Manual 6-group filtering + template preview
  const dueGroup = resolveManualRecipientGroupMembers({
    gymId: 'gym-1',
    groups: ['DUE'],
    todayIso,
    members,
    memberships,
    invoices,
  });
  assert.deepEqual(dueGroup.map((m) => m.id), ['m-due']);

  const expiredGroup = resolveManualRecipientGroupMembers({
    gymId: 'gym-1',
    groups: ['EXPIRED'],
    todayIso,
    members,
    memberships,
    invoices,
  });
  assert.deepEqual(expiredGroup.map((m) => m.id), ['m-bday-exp']);

  const rendered = renderWhatsAppTemplatePreview('BIRTHDAY_WISH', {
    memberName: 'Due Member',
    gymName: 'Iron Pulse',
  });
  assert.equal(
    rendered.bodyText.includes('Due Member') && rendered.bodyText.includes('Iron Pulse'),
    true
  );
});

test('reconciles wallet ledger and enforces monotonic webhook transitions', () => {
  const wallet: WhatsAppWalletRecord = {
    gymId: 'gym-1',
    balanceCredits: 499,
    totalPurchasedCredits: 500,
    totalConsumedCredits: 1,
    lowCreditAlertActive: false,
    updatedAt: '2026-04-15T00:00:00.000Z',
  };
  const txns: WhatsAppCreditTransaction[] = [
    {
      id: 't1',
      gymId: 'gym-1',
      type: 'CREDITS_ADDED',
      creditsDelta: 500,
      balanceAfter: 500,
      packId: 'wa-pack-500',
      amountMinor: 34900,
      note: 'Verified',
      createdBy: 'Admin',
      createdAt: '2026-04-15T00:00:00.000Z',
    },
    {
      id: 't2',
      gymId: 'gym-1',
      type: 'CONSUMPTION',
      creditsDelta: -1,
      balanceAfter: 499,
      packId: null,
      amountMinor: 0,
      note: 'Sent',
      createdBy: 'System',
      createdAt: '2026-04-15T01:00:00.000Z',
    },
  ];
  const rec = reconcileWhatsAppWalletFromLedger(wallet, txns);
  assert.equal(rec.isReconciled, true);
  assert.equal(rec.ledgerComputedBalance, 499);
  assert.equal(rec.recordedBalance, 499);

  // Monotonic transitions
  assert.equal(evaluateWebhookStatusTransition('SENT', 'DELIVERED'), 'APPLY');
  assert.equal(evaluateWebhookStatusTransition('DELIVERED', 'READ'), 'APPLY');
  assert.equal(evaluateWebhookStatusTransition('DELIVERED', 'DELIVERED'), 'DUPLICATE');
  assert.equal(evaluateWebhookStatusTransition('READ', 'DELIVERED'), 'IGNORE');
  assert.equal(evaluateWebhookStatusTransition('SENT', 'FAILED'), 'APPLY');
});

test('selectEligibleActiveWhatsAppMembers & selectTodayBirthdayMembers enforce active-only, opt-in, tenant isolation, and non-auto defaults', () => {
  const defaultCfg = createDefaultWhatsAppConfig('gym-1', 'Iron Pulse');
  assert.equal(
    defaultCfg.schedules.birthdayWishes,
    false,
    'Birthday wishes must default to OFF so messages are never auto-sent without owner action'
  );

  const todayIso = '2026-06-18';
  const mkMember = (
    id: string,
    overrides: Partial<GymMemberRecord> = {}
  ): GymMemberRecord => ({
    id,
    gymId: 'gym-1',
    userId: `u-${id}`,
    memberCode: `IP-${id.toUpperCase()}`,
    name: `Member ${id}`,
    email: `${id}@example.com`,
    phone: '+91 98450 11223',
    avatarUrl: '',
    gender: 'Other',
    dateOfBirth: '',
    emergencyContact: '',
    dateOfJoining: '2026-01-01',
    accountStatus: 'ACTIVE',
    currentMembershipId: `ms-${id}`,
    whatsappOptIn: true,
    notes: '',
    ...overrides,
  });

  const mkMs = (
    id: string,
    memberId: string,
    overrides: Partial<MembershipRecord> = {}
  ): MembershipRecord => ({
    id,
    gymId: 'gym-1',
    memberId,
    planId: 'p-annual',
    planName: 'Annual Pro',
    startDate: '2026-01-01',
    originalEndDate: '2026-12-31',
    endDate: '2026-12-31',
    activationDate: '2026-01-01',
    createdDate: '2026-01-01',
    renewalOfMembershipId: null,
    cancelledAt: null,
    suspended: false,
    freezes: [],
    statusEvents: [],
    ...overrides,
  });

  const members: GymMemberRecord[] = [
    mkMember('active-non-expiring', { name: 'Riya Sharma', dateOfBirth: '1996-06-18' }),
    mkMember('active-no-dob', { name: 'Kabir Verma', dateOfBirth: '' }),
    mkMember('active-sent-bday', { name: 'Vikram Nair', dateOfBirth: '1992-06-18' }),
    mkMember('active-opted-out', { name: 'Opted Out', dateOfBirth: '1995-06-18', whatsappOptIn: false }),
    mkMember('expired-bday', { name: 'Expired Member', dateOfBirth: '1990-06-18' }),
    mkMember('frozen-bday', { name: 'Frozen Member', dateOfBirth: '1991-06-18' }),
    mkMember('suspended-bday', { name: 'Suspended Member', dateOfBirth: '1993-06-18' }),
    mkMember('archived-bday', { name: 'Archived Member', dateOfBirth: '1994-06-18', accountStatus: 'ARCHIVED' }),
    mkMember('other-gym-bday', { gymId: 'gym-2', name: 'Other Gym', dateOfBirth: '1996-06-18' }),
  ];

  const memberships: MembershipRecord[] = [
    mkMs('ms-active-non-expiring', 'active-non-expiring'),
    mkMs('ms-active-no-dob', 'active-no-dob'),
    mkMs('ms-active-sent-bday', 'active-sent-bday'),
    mkMs('ms-active-opted-out', 'active-opted-out'),
    mkMs('ms-expired-bday', 'expired-bday', { endDate: '2026-05-01', originalEndDate: '2026-05-01' }),
    mkMs('ms-frozen-bday', 'frozen-bday', {
      freezes: [
        {
          id: 'frz-1',
          freezeStartDate: '2026-06-10',
          freezeEndDate: '2026-06-25',
          freezeDays: 16,
          reason: 'Travel',
          approvedBy: 'Owner',
          status: 'ACTIVE',
          createdAt: '2026-06-10',
        },
      ],
    }),
    mkMs('ms-suspended-bday', 'suspended-bday', { suspended: true }),
    mkMs('ms-archived-bday', 'archived-bday'),
    mkMs('ms-other-gym-bday', 'other-gym-bday', { gymId: 'gym-2' }),
  ];

  const logs: WhatsAppMessageLog[] = [
    {
      id: 'log-sent-vikram',
      gymId: 'gym-1',
      memberId: 'active-sent-bday',
      memberName: 'Vikram Nair',
      recipientPhone: '+919845011223',
      membershipId: 'ms-active-sent-bday',
      notificationType: 'BIRTHDAY_WISH',
      templateName: 'gymflow_birthday_wish',
      idempotencyKey: 'wa:gym-1:active-sent-bday:BIRTHDAY_WISH:2026',
      status: 'SENT',
      providerMessageId: 'wamid.vikram',
      creditsDeducted: 1,
      attempts: 1,
      errorCode: null,
      errorMessage: null,
      scheduledForDateIso: todayIso,
      createdAt: '2026-06-18T05:00:00.000Z',
      updatedAt: '2026-06-18T05:00:00.000Z',
    },
  ];

  // Auto scheduler returns 0 candidates when birthdayWishes is default (false)
  assert.equal(
    selectBirthdayWishCandidates({
      gymId: 'gym-1',
      todayIso,
      config: defaultCfg,
      members,
      memberships,
      existingLogs: logs,
    }).length,
    0
  );

  // Eligible active members include active non-expiring members (even without DOB) and exclude expired/frozen/suspended/archived/opted-out/other-gym
  const activeOptions = selectEligibleActiveWhatsAppMembers({
    gymId: 'gym-1',
    todayIso,
    members,
    memberships,
    existingLogs: logs,
  });
  assert.deepEqual(
    activeOptions.map((o) => o.memberId).sort(),
    ['active-no-dob', 'active-non-expiring', 'active-sent-bday']
  );

  // Today's birthdays only include active gym-1 members with matching DOB
  const bdayItems = selectTodayBirthdayMembers({
    gymId: 'gym-1',
    todayIso,
    members,
    memberships,
    existingLogs: logs,
  });
  assert.deepEqual(
    bdayItems.map((b) => b.memberId).sort(),
    ['active-non-expiring', 'active-opted-out', 'active-sent-bday']
  );
  const riya = bdayItems.find((b) => b.memberId === 'active-non-expiring')!;
  assert.equal(riya.birthdayWishStatus, 'PENDING');
  assert.equal(riya.messagingEligible, true);
  const vikram = bdayItems.find((b) => b.memberId === 'active-sent-bday')!;
  assert.equal(vikram.birthdayWishStatus, 'SENT');
  const optedOut = bdayItems.find((b) => b.memberId === 'active-opted-out')!;
  assert.equal(optedOut.messagingEligible, false);

  // BIRTHDAY_MEMBERS manual group resolves matching active members cleanly
  const bdayGroup = resolveManualRecipientGroupMembers({
    gymId: 'gym-1',
    todayIso,
    groups: ['BIRTHDAY_MEMBERS'],
    members,
    memberships,
    invoices: [],
  });
  assert.deepEqual(
    bdayGroup.map((m) => m.id).sort(),
    ['active-non-expiring', 'active-opted-out', 'active-sent-bday']
  );

  // Birthday template personalisation + WhatsApp wa.me link
  const personalised = renderBirthdayWishMessage(DEFAULT_BIRTHDAY_WISH_TEMPLATE, {
    memberName: 'Riya Sharma',
    gymName: 'Iron Pulse',
  });
  assert.ok(personalised.includes('Happy Birthday, Riya Sharma!'));
  assert.ok(personalised.includes('Iron Pulse'));
  const waUrl = buildWhatsAppChatUrl('+91 98450 11223', personalised);
  assert.ok(waUrl && waUrl.startsWith('https://wa.me/919845011223?text='));
});

test('Direct WhatsApp: normalizes Indian numbers, blocks invalid/owner phones, builds wa.me + Web fallback, and isolates OWNER_CONFIRMED_SENT from webhooks', () => {
  // Indian number normalization variants
  assert.equal(normalizeWhatsAppPhone('9876543210'), '919876543210');
  assert.equal(normalizeWhatsAppPhone('09876543210'), '919876543210');
  assert.equal(normalizeWhatsAppPhone('+91 98765-43210'), '919876543210');
  assert.equal(normalizeWhatsAppPhone('0091 98765 43210'), '919876543210');

  assert.equal(isValidWhatsAppPhone('9876543210'), true);
  assert.equal(isValidWhatsAppPhone('09876543210'), true);
  assert.equal(isValidWhatsAppPhone('+91 98765 43210'), true);
  assert.equal(isValidWhatsAppPhone(''), false);
  assert.equal(isValidWhatsAppPhone('12345'), false);
  assert.equal(isValidWhatsAppPhone('0000000000'), false);
  assert.equal(isValidWhatsAppPhone('5123456789'), false); // Invalid Indian mobile starting digit

  // Templates & placeholder substitution
  assert.equal(DIRECT_WHATSAPP_TEMPLATES.length, 4);
  const rendered = renderDirectWhatsAppMessage(
    'Hi {member_name}, reminder from {gym_name} for {plan_name} ({amount_due}) due on {expiry_date}.',
    {
      memberName: 'Aarav Sharma',
      gymName: 'GymRox',
      planName: 'Quarterly Pro',
      expiryDate: '2026-08-01',
      amountDueFormatted: '₹1,500',
    }
  );
  assert.equal(
    rendered,
    'Hi Aarav Sharma, reminder from GymRox for Quarterly Pro (₹1,500) due on 2026-08-01.'
  );

  // Valid wa.me + WhatsApp Web fallback links
  const okLinks = buildDirectWhatsAppLinks({
    recipientPhone: '09876543210',
    messageText: rendered,
    disallowedOwnerPhones: ['+91 90000 11111'],
  });
  assert.equal(okLinks.ok, true);
  if (okLinks.ok) {
    assert.equal(okLinks.normalizedPhone, '919876543210');
    assert.ok(okLinks.waMeUrl.startsWith('https://wa.me/919876543210?text='));
    assert.ok(
      okLinks.whatsappWebUrl.startsWith(
        'https://web.whatsapp.com/send?phone=919876543210&text='
      )
    );
    assert.equal(
      buildWhatsAppWebUrl('9876543210', rendered),
      okLinks.whatsappWebUrl
    );
  }

  // Must NEVER allow opening WhatsApp to the gym owner's own phone number
  const ownerSelfBlock = buildDirectWhatsAppLinks({
    recipientPhone: '9876543210',
    messageText: 'Test',
    disallowedOwnerPhones: ['+91 98765-43210'],
  });
  assert.equal(ownerSelfBlock.ok, false);

  // Missing or invalid phone blocked cleanly
  assert.equal(
    buildDirectWhatsAppLinks({ recipientPhone: '', messageText: 'Hi' }).ok,
    false
  );
  assert.equal(
    buildDirectWhatsAppLinks({ recipientPhone: '1234', messageText: 'Hi' }).ok,
    false
  );

  // Manual OWNER_CONFIRMED_SENT messages must NEVER be mutated by Business API webhooks
  assert.equal(evaluateWebhookStatusTransition('OWNER_CONFIRMED_SENT', 'DELIVERED'), 'IGNORE');
  assert.equal(evaluateWebhookStatusTransition('OWNER_CONFIRMED_SENT', 'READ'), 'IGNORE');
  assert.equal(evaluateWebhookStatusTransition('OWNER_CONFIRMED_SENT', 'FAILED'), 'IGNORE');
});



