import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type {
  GymRecord,
  SaasPaymentRecord,
  SaasSubscription,
} from '../../types/saas.ts';
import { createDefaultSaasPlans } from '../../services/entitlements/entitlementService.ts';
import { buildPlatformAnalytics } from '../../services/calculations/platformAnalyticsCalculations.ts';
import { PlatformAnalyticsCharts } from './PlatformAnalyticsCharts.tsx';

function makeTestGym(
  id: string,
  name: string,
  status: GymRecord['status'],
  createdAtIso: string,
  state?: string
): GymRecord {
  return {
    id,
    name,
    slug: id,
    ownerUserId: `owner-${id}`,
    status,
    createdAtIso,
    cancelledAtIso: status === 'CANCELLED' ? createdAtIso : null,
    settings: {
      gymName: name,
      logoText: name.slice(0, 2).toUpperCase(),
      phone: '+91 98000 00000',
      email: `${id}@gymflow.test`,
      address: '100ft Road',
      city: 'Bengaluru',
      state,
      country: 'India',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      taxRatePercent: 0,
      operatingHours: '05:00 - 22:00',
      maxStaffDiscountPercent: 10,
      freezeRequiresApproval: false,
      allowMultipleCheckInsPerDay: false,
      minCheckInIntervalMinutes: 60,
      qrMode: 'ROTATING',
      qrTokenTtlSeconds: 60,
      memberIdPrefix: 'GF',
      paymentMethods: ['UPI', 'CASH', 'CARD'],
      notificationsEnabled: true,
    },
    branches: [],
  };
}

describe('PlatformAnalyticsCharts UI — Admin Dashboard 7 Charts (5 Existing + State & Payment Mode)', () => {
  const plans = createDefaultSaasPlans('2026-12-05T00:00:00.000Z');

  const gyms: GymRecord[] = [
    makeTestGym('g1', 'Meridian', 'ACTIVE', '2026-11-10', 'Maharashtra'),
    makeTestGym('g2', 'Foundry', 'TRIAL', '2026-11-20', 'Maharashtra'),
    makeTestGym('g3', 'Apex', 'SUSPENDED', '2026-12-01', 'Karnataka'),
    makeTestGym('g4', 'Pulse', 'CANCELLED', '2026-12-02', ''), // Unknown state
  ];

  const subscriptions: SaasSubscription[] = gyms.map((g, idx) => ({
    id: `sub-${idx}`,
    gymId: g.id,
    planId: 'plan-growth',
    planName: 'Growth (Monthly)',
    billingInterval: 'MONTHLY',
    priceMinor: 149_900,
    status: g.status === 'ACTIVE' ? 'ACTIVE' : g.status === 'TRIAL' ? 'TRIAL' : 'CANCELLED',
    startDateIso: '2026-11-10',
    endDateIso: '2026-12-10',
  }));

  const payments: SaasPaymentRecord[] = [
    {
      id: 'p1',
      gymId: 'g1',
      subscriptionId: 'sub-0',
      category: 'RECURRING',
      amountMinor: 88_500,
      refundAmountMinor: 0,
      paymentDateIso: '2026-12-01',
      paymentMethod: 'UPI',
      status: 'SUCCESS',
      verificationStatus: 'VERIFIED',
    },
    {
      id: 'p2',
      gymId: 'g1',
      subscriptionId: 'sub-0',
      category: 'RECURRING',
      amountMinor: 61_400,
      refundAmountMinor: 0,
      paymentDateIso: '2026-12-02',
      paymentMethod: 'BANK_TRANSFER',
      status: 'SUCCESS',
      verificationStatus: 'VERIFIED',
    },
    {
      id: 'p3',
      gymId: 'g3',
      subscriptionId: 'sub-2',
      category: 'RECURRING',
      amountMinor: 50_000,
      refundAmountMinor: 10_000,
      paymentDateIso: '2026-12-02',
      refundDateIso: '2026-12-03',
      paymentMethod: 'CASH',
      status: 'PARTIALLY_REFUNDED',
      verificationStatus: 'VERIFIED',
    },
  ];

  it('preserves all 5 existing Admin Dashboard charts and renders Gym Tenants by State + Payments by Mode with tooltips, Unknown handling, responsive layout, and zero new dropdown filters', () => {
    const payload = buildPlatformAnalytics({
      gyms,
      subscriptions,
      plans,
      invoices: [],
      payments,
      todayIso: '2026-12-05',
      range: '6m',
    });

    const html = renderToStaticMarkup(
      <PlatformAnalyticsCharts mode="full" initialData={payload} />
    );

    // All 5 existing Admin Dashboard charts preserved
    assert.match(html, /data-testid="admin-chart-tenant-growth"/);
    assert.match(html, /data-testid="admin-chart-subscription-distribution"/);
    assert.match(html, /data-testid="admin-chart-verified-revenue-trend"/);
    assert.match(html, /data-testid="admin-chart-payment-overview"/);
    assert.match(html, /data-testid="admin-chart-outstanding-revenue"/);

    // Both new charts present
    assert.match(html, /data-testid="admin-chart-tenants-by-state"/);
    assert.match(html, /Gym Tenants by State/);
    assert.match(html, /data-testid="admin-chart-payments-by-mode"/);
    assert.match(html, /Payments by Mode/);

    // State chart shows states sorted highest first + Unknown separately + tooltip title
    const mhPos = html.indexOf('data-testid="state-chart-row-maharashtra"');
    const kaPos = html.indexOf('data-testid="state-chart-row-karnataka"');
    const unkPos = html.indexOf('data-testid="state-chart-row-UNKNOWN"');
    assert.ok(mhPos > -1 && kaPos > -1 && unkPos > -1);
    assert.ok(mhPos < kaPos, 'Maharashtra (2) must render before Karnataka (1)');
    assert.ok(kaPos < unkPos, 'Named states tie-break before Unknown');
    assert.match(html, /Unknown/);
    assert.match(html, /Maharashtra: 2 gyms/);

    // Payment mode chart renders SVG donut + all supported methods + INR amounts + refund note
    assert.match(html, /aria-label="Payments by mode donut chart"/);
    for (const method of ['UPI', 'BANK_TRANSFER', 'CASH', 'CARD', 'OTHER']) {
      assert.match(html, new RegExp(`data-testid="payment-mode-row-${method}"`));
    }
    assert.match(html, /₹1,899/); // Net verified: 885 + 614 + (500 - 100) = 1899
    assert.match(html, /₹885/);
    assert.match(html, /₹614/);
    assert.match(html, /₹400/);

    // Responsive mobile & desktop grid classes present; zero dropdown <select> filters added
    assert.match(html, /grid-cols-1 lg:grid-cols-12/);
    assert.match(html, /lg:col-span-6/);
    assert.match(html, /flex-col sm:flex-row/);
    assert.doesNotMatch(html, /<select[\s>]/);
  });

  it('renders clean loading, empty, and error states for both new charts', () => {
    // Loading state
    const loadingHtml = renderToStaticMarkup(
      <PlatformAnalyticsCharts mode="full" />
    );
    assert.match(loadingHtml, /data-testid="admin-charts-loading"/);

    // Error state
    const errorHtml = renderToStaticMarkup(
      <PlatformAnalyticsCharts
        mode="full"
        initialError="Unable to load platform analytics."
      />
    );
    assert.match(errorHtml, /Unable to load platform analytics\./);
    assert.match(errorHtml, /Retry/);

    // Empty state (0 gyms & 0 payments in narrow range)
    const emptyPayload = buildPlatformAnalytics({
      gyms: [],
      subscriptions: [],
      plans,
      invoices: [],
      payments: [],
      todayIso: '2026-12-05',
      range: '7d',
    });
    const emptyHtml = renderToStaticMarkup(
      <PlatformAnalyticsCharts mode="full" initialData={emptyPayload} />
    );
    assert.match(emptyHtml, /data-testid="tenants-by-state-empty"/);
    assert.match(emptyHtml, /data-testid="payments-by-mode-empty"/);
  });
});
