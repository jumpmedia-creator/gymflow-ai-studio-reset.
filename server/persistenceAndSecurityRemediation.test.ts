import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { after, describe, it } from 'node:test';
import express from 'express';
import { createApiRouter } from './routes.ts';
import { GymFlowStore } from './store.ts';
import { verifyFirebaseIdToken } from './firebaseIdToken.ts';
import {
  GymFlowFirestoreRepository,
  type FirestoreCollectionDriver,
  type FirestoreTransactionContext,
  type FirestoreWriteOp,
} from './firestoreRepository.ts';
import {
  hydrateStoreFromFirestore,
  syncFullStoreToFirestore,
} from './firestorePersistence.ts';

/**
 * Backend Persistence, Restart Durability, Fail-Closed Outage & Security Remediation Suite.
 *
 * Uses a transactional in-memory FirestoreCollectionDriver with fault injection (for
 * deterministic restart, rollback, conflict, and outage verification) alongside real
 * Express HTTP routes and cryptographic RS256 Firebase ID tokens.
 */

const TEST_PROJECT_ID = 'gymflow-saas-prod';
const TEST_KID = 'remediation-kid';

const { privateKey: testPrivateKeyPem, publicKey: testPublicKeyPem } =
  crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

function base64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function signFirebaseJwt(overrides: Record<string, unknown>): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: TEST_KID }));
  const payload = base64Url(
    JSON.stringify({
      aud: TEST_PROJECT_ID,
      iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
      iat: now - 5,
      auth_time: now - 5,
      exp: now + 3600,
      sub: 'fb-p1-admin-1',
      phone_number: '+918287395294',
      role: 'SUPER_ADMIN',
      firebase: { sign_in_provider: 'phone' },
      ...overrides,
    })
  );
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), testPrivateKeyPem);
  return `${signingInput}.${base64Url(sig)}`;
}

interface ControllableDriver {
  driver: FirestoreCollectionDriver;
  data: Map<string, Record<string, unknown>>;
  setUnavailable(down: boolean): void;
  failNextWrite(err?: Error): void;
}

function createTransactionalDriver(): ControllableDriver {
  const data = new Map<string, Record<string, unknown>>();
  let unavailable = false;
  let nextWriteError: Error | null = null;

  const assertAvailable = () => {
    if (unavailable) {
      const err = new Error('14 UNAVAILABLE: Cloud Firestore temporarily unreachable') as Error & {
        code?: string;
      };
      err.code = 'unavailable';
      throw err;
    }
  };

  const consumeWriteError = () => {
    if (nextWriteError) {
      const err = nextWriteError;
      nextWriteError = null;
      throw err;
    }
  };

  const driver: FirestoreCollectionDriver = {
    async listDocuments(col) {
      assertAvailable();
      const prefix = `${col}/`;
      const results: Array<{ id: string; data: Record<string, unknown> }> = [];
      for (const [k, v] of data.entries()) {
        if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
          results.push({ id: k.slice(prefix.length), data: structuredClone(v) });
        }
      }
      return results;
    },
    async getDocument(col, id) {
      assertAvailable();
      const found = data.get(`${col}/${id}`);
      return found ? structuredClone(found) : null;
    },
    async setDocument(col, id, payload, options = { merge: true }) {
      assertAvailable();
      consumeWriteError();
      const key = `${col}/${id}`;
      if (options.merge !== false && data.has(key)) {
        data.set(key, { ...structuredClone(data.get(key)!), ...structuredClone(payload) });
      } else {
        data.set(key, structuredClone(payload));
      }
    },
    async deleteDocument(col, id) {
      assertAvailable();
      consumeWriteError();
      data.delete(`${col}/${id}`);
    },
    async commitBatch(ops: FirestoreWriteOp[]) {
      assertAvailable();
      consumeWriteError();
      // Atomic staging map -> commit only if all ops succeed
      const staged = new Map(data);
      for (const op of ops) {
        const key = `${op.collectionPath}/${op.docId}`;
        if (op.type === 'delete') {
          staged.delete(key);
        } else if (op.merge && staged.has(key)) {
          staged.set(key, { ...structuredClone(staged.get(key)!), ...structuredClone(op.data) });
        } else {
          staged.set(key, structuredClone(op.data));
        }
      }
      data.clear();
      for (const [k, v] of staged.entries()) data.set(k, v);
    },
    async runTransaction<T>(fn: (tx: FirestoreTransactionContext) => Promise<T>): Promise<T> {
      assertAvailable();
      consumeWriteError();
      const staged = new Map(data);
      const pendingWrites: Array<() => void> = [];
      const ctx: FirestoreTransactionContext = {
        async getDocument(col, id) {
          const found = staged.get(`${col}/${id}`);
          return found ? structuredClone(found) : null;
        },
        setDocument(col, id, payload, options = { merge: false }) {
          pendingWrites.push(() => {
            const key = `${col}/${id}`;
            if (options.merge && staged.has(key)) {
              staged.set(key, {
                ...structuredClone(staged.get(key)!),
                ...structuredClone(payload),
              });
            } else {
              staged.set(key, structuredClone(payload));
            }
          });
        },
        deleteDocument(col, id) {
          pendingWrites.push(() => {
            staged.delete(`${col}/${id}`);
          });
        },
      };
      const result = await fn(ctx);
      for (const apply of pendingWrites) apply();
      data.clear();
      for (const [k, v] of staged.entries()) data.set(k, v);
      return result;
    },
  };

  return {
    driver,
    data,
    setUnavailable: (down: boolean) => {
      unavailable = down;
    },
    failNextWrite: (err?: Error) => {
      const e = (err ??
        new Error('14 UNAVAILABLE: Simulated mid-write Firestore failure')) as Error & {
        code?: string;
      };
      if (!e.code) e.code = 'unavailable';
      nextWriteError = e;
    },
  };
}

interface Harness {
  store: GymFlowStore;
  server: Server;
  baseUrl: string;
  req: (
    urlPath: string,
    opts?: { method?: string; token?: string; body?: unknown }
  ) => Promise<{ status: number; data: Record<string, unknown> }>;
  close: () => Promise<void>;
}

async function bootBackend(params: {
  store: GymFlowStore;
  repo: GymFlowFirestoreRepository;
  requireFirestorePersistence?: boolean;
}): Promise<Harness> {
  const adminUser = params.store.users.find((u) => u.id === 'usr-platform-admin');
  if (adminUser && adminUser.firebaseUid === 'usr-platform-admin') {
    adminUser.firebaseUid = 'fb-p1-admin-1';
  }
  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createApiRouter(params.store, {
      firestoreRepo: params.repo,
      requireFirestorePersistence: params.requireFirestorePersistence ?? true,
      verifyFirebaseIdToken: (idToken, opts) =>
        verifyFirebaseIdToken(idToken, {
          ...opts,
          projectId: TEST_PROJECT_ID,
          publicKeysByKid: { [TEST_KID]: testPublicKeyPem },
          allowEmulator: false,
        }),
    })
  );

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const req = async (
    urlPath: string,
    opts: { method?: string; token?: string; body?: unknown } = {}
  ) => {
    const headers: Record<string, string> = {};
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      data = { raw: text };
    }
    return { status: res.status, data };
  };

  return {
    store: params.store,
    server,
    baseUrl,
    req,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('Phase 1 Production Blocker Remediation — Persistence, Restart Durability & Security Fixes', () => {
  const openHarnesses: Harness[] = [];

  after(async () => {
    for (const h of openHarnesses) {
      await h.close().catch(() => {});
    }
  });

  it('prevents demo seeding when NODE_ENV=production', () => {
    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const prodStore = new GymFlowStore();
      assert.equal(prodStore.gyms.length, 0, 'Production store must have zero demo gyms');
      assert.equal(prodStore.members.length, 0, 'Production store must have zero demo members');
      assert.equal(prodStore.payments.length, 0, 'Production store must have zero demo payments');
      assert.equal(prodStore.invoices.length, 0, 'Production store must have zero demo invoices');
      assert.equal(prodStore.attendance.length, 0, 'Production store must have zero demo attendance');
      assert.equal(
        prodStore.users.some((u) => u.demoKey === 'super-admin'),
        false,
        'Legacy demo Super Admin account must not exist in production'
      );
      assert.equal(
        prodStore.users.some((u) => u.id === 'usr-platform-admin' && u.role === 'SUPER_ADMIN'),
        true,
        'Authorized Super Admin record must remain available'
      );
    } finally {
      if (prevEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevEnv;
      }
    }
  });

  it('persists member, invoice, payment, attendance, staff, plan, WhatsApp, backup, support ticket & audit logs across full backend restart and preserves cross-gym isolation & idempotency', async () => {
    const backend = createTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(backend.driver);

    // Boot Instance 1 with clean zero-demo store
    const store1 = new GymFlowStore(new Date(), { seedDemoTenants: false });
    const h1 = await bootBackend({ store: store1, repo, requireFirestorePersistence: true });
    openHarnesses.push(h1);

    const adminToken = signFirebaseJwt({
      sub: 'fb-p1-admin-1',
      role: 'SUPER_ADMIN',
      firebase: { sign_in_provider: 'phone' },
    });

    // 1. Create Gym A and Gym B via Super Admin API
    const createGymA = await h1.req('/api/platform/gyms', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Titan Fitness Bengaluru',
        ownerName: 'Aarav Owner',
        ownerPhone: '+919800001111',
        ownerEmail: 'aarav@titanfit.in',
        address: '100 Indiranagar Main Rd',
        city: 'Bengaluru',
        state: 'Karnataka',
        planId: 'plan-enterprise',
        billingInterval: 'MONTHLY',
        onboardingMode: 'FREE_TRIAL',
      },
    });
    assert.equal(createGymA.status, 201, `Create Gym A failed: ${JSON.stringify(createGymA.data)}`);
    const gymA = createGymA.data.gym as { id: string };

    const createGymB = await h1.req('/api/platform/gyms', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Apex Barbell Mumbai',
        ownerName: 'Rohan Owner',
        ownerPhone: '+919800002222',
        ownerEmail: 'rohan@apexbarbell.in',
        address: '22 Bandra West',
        city: 'Mumbai',
        state: 'Maharashtra',
        planId: 'plan-enterprise',
        billingInterval: 'MONTHLY',
        onboardingMode: 'FREE_TRIAL',
      },
    });
    assert.equal(createGymB.status, 201, `Create Gym B failed: ${JSON.stringify(createGymB.data)}`);
    const gymB = createGymB.data.gym as { id: string };

    // 2. Authenticate Owner A via Firebase Phone OTP token (verifies first-login firebaseUid persists!)
    const ownerAPhoneJwt = signFirebaseJwt({
      sub: 'fb-uid-owner-a',
      phone_number: '+919800001111',
      role: undefined,
      firebase: { sign_in_provider: 'phone' },
    });
    const ownerASess = await h1.req('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: ownerAPhoneJwt },
    });
    assert.equal(ownerASess.status, 200);
    const ownerAToken = String(ownerASess.data.token);

    // 3. Create Membership Plan in Gym A
    const planRes = await h1.req(`/api/gym/${gymA.id}/plans`, {
      method: 'POST',
      token: ownerAToken,
      body: {
        name: 'Quarterly Pro',
        durationType: 'QUARTERLY',
        durationValue: 3,
        priceMinor: 450000,
        features: ['Full Gym Access', 'Locker'],
      },
    });
    assert.equal(planRes.status, 201, `Create plan failed: ${JSON.stringify(planRes.data)}`);
    const planA = planRes.data.plan as { id: string };

    // 4. Create Staff in Gym A
    const staffRes = await h1.req(`/api/gym/${gymA.id}/staff`, {
      method: 'POST',
      token: ownerAToken,
      body: {
        name: 'Neha Desk',
        phone: '+919800003333',
        permissions: ['members.view', 'members.archive', 'attendance.manualCheckIn'],
      },
    });
    assert.equal(staffRes.status, 201, `Create staff failed: ${JSON.stringify(staffRes.data)}`);

    // 5. Create Member with initial partial payment + invoice + idempotencyKey
    const memberCreateRes = await h1.req(`/api/gym/${gymA.id}/members`, {
      method: 'POST',
      token: ownerAToken,
      body: {
        name: 'Vikram Persistent',
        phone: '+919800004444',
        email: 'vikram@example.com',
        planId: planA.id,
        onboardingMode: 'PAID',
        initialPaymentMinor: 200000,
        paymentMethod: 'UPI',
        paymentStatus: 'SUCCESS',
        idempotencyKey: 'idem-create-vikram-1',
      },
    });
    assert.equal(
      memberCreateRes.status,
      201,
      `Create member failed: ${JSON.stringify(memberCreateRes.data)}`
    );
    const createdMember = memberCreateRes.data.member as { id: string; memberCode: string };
    const createdInvoice = memberCreateRes.data.invoice as {
      id: string;
      totalAmountMinor?: number;
      paidAmountMinor?: number;
      balanceDueMinor?: number;
    };
    assert.ok(createdMember?.id, 'Member ID must be returned');
    assert.ok(createdInvoice?.id, 'Invoice ID must be returned');

    const remainingBalanceMinor =
      typeof createdInvoice.balanceDueMinor === 'number' && createdInvoice.balanceDueMinor > 0
        ? createdInvoice.balanceDueMinor
        : Math.max(
            250000,
            (createdInvoice.totalAmountMinor ?? 450000) - (createdInvoice.paidAmountMinor ?? 200000)
          );

    // 6. Record additional payment against invoice with idempotencyKey to settle full balance
    const payRes = await h1.req(`/api/gym/${gymA.id}/payments`, {
      method: 'POST',
      token: ownerAToken,
      body: {
        memberId: createdMember.id,
        invoiceId: createdInvoice.id,
        amountMinor: remainingBalanceMinor,
        paymentMethod: 'CASH',
        idempotencyKey: 'idem-pay-vikram-balance',
      },
    });
    assert.equal(payRes.status, 201, `Record payment failed: ${JSON.stringify(payRes.data)}`);
    const recordedPayment = payRes.data.payment as { id: string };
    assert.ok(recordedPayment?.id, 'Payment ID must be returned');

    // 7. Record Attendance check-in
    const attRes = await h1.req(`/api/gym/${gymA.id}/attendance/manual`, {
      method: 'POST',
      token: ownerAToken,
      body: { memberId: createdMember.id },
    });
    assert.equal(attRes.status, 201, `Attendance check-in failed: ${JSON.stringify(attRes.data)}`);
    const recordedAtt = attRes.data.record as { id: string };
    assert.ok(recordedAtt?.id, 'Attendance ID must be returned');

    // 8. Update WhatsApp settings & Create Support Ticket & Update Backup Policy
    const waCfgRes = await h1.req(`/api/gym/${gymA.id}/whatsapp/settings`, {
      method: 'PATCH',
      token: ownerAToken,
      body: { enabled: true, senderDisplayName: 'Titan Desk' },
    });
    assert.equal(waCfgRes.status, 200, `WhatsApp settings update failed: ${JSON.stringify(waCfgRes.data)}`);

    const ticketRes = await h1.req(`/api/gym/${gymA.id}/support/tickets`, {
      method: 'POST',
      token: ownerAToken,
      body: {
        category: 'TECHNICAL_ISSUE',
        subject: 'Printer setup question',
        description: 'Need help pairing receipt printer for front desk.',
      },
    });
    assert.equal(ticketRes.status, 201, `Create ticket failed: ${JSON.stringify(ticketRes.data)}`);
    const createdTicket = ticketRes.data.ticket as { id: string };

    const backupPolicyRes = await h1.req(`/api/gym/${gymA.id}/backups/policy`, {
      method: 'PATCH',
      token: ownerAToken,
      body: { autoBackupEnabled: true, frequency: 'DAILY', retentionCount: 14 },
    });
    assert.equal(
      backupPolicyRes.status,
      200,
      `Backup policy update failed: ${JSON.stringify(backupPolicyRes.data)}`
    );

    // Verify documents exist directly in Firestore backing map
    assert.ok(backend.data.has(`gyms/${gymA.id}`), 'Gym A persisted in Firestore');
    assert.ok(
      backend.data.has(`gyms/${gymA.id}/members/${createdMember.id}`),
      'Member persisted in Firestore'
    );
    assert.ok(
      backend.data.has(`gyms/${gymA.id}/invoices/${createdInvoice.id}`),
      'Invoice persisted in Firestore'
    );
    assert.ok(
      backend.data.has(`gyms/${gymA.id}/payments/${recordedPayment.id}`),
      'Payment persisted in Firestore'
    );
    assert.ok(
      backend.data.has(`gyms/${gymA.id}/attendance/${recordedAtt.id}`),
      'Attendance persisted in Firestore'
    );
    assert.ok(
      backend.data.has(`supportTickets/${createdTicket.id}`),
      'Support ticket persisted in Firestore'
    );
    assert.ok(
      backend.data.has(`gyms/${gymA.id}/whatsappConfig/default`),
      'WhatsApp config persisted in Firestore'
    );
    assert.ok(
      backend.data.has(`gyms/${gymA.id}/backups/policy`),
      'Backup policy persisted in Firestore'
    );

    // ==================== SIMULATE FULL BACKEND RESTART ====================
    await h1.close();

    const store2 = new GymFlowStore(new Date(), { seedDemoTenants: false });
    const hydration = await hydrateStoreFromFirestore(store2, repo);
    assert.equal(hydration.ok, true);
    assert.equal(hydration.hydrated, true);

    const h2 = await bootBackend({ store: store2, repo, requireFirestorePersistence: true });
    openHarnesses.push(h2);

    // Verify Owner A's Firebase UID link survived restart (direct Bearer Firebase JWT works without re-linking!)
    const membersAfterRestart = await h2.req(`/api/gym/${gymA.id}/members`, {
      token: ownerAPhoneJwt,
    });
    assert.equal(membersAfterRestart.status, 200);
    const hydratedMembers = membersAfterRestart.data.items as Array<{ id: string; name: string }>;
    assert.ok(
      hydratedMembers.some((m) => m.id === createdMember.id && m.name === 'Vikram Persistent'),
      'Created member MUST still exist after backend restart'
    );

    // Verify Payment & Invoice survived restart via /financials
    const financialsAfterRestart = await h2.req(`/api/gym/${gymA.id}/financials`, {
      token: ownerAPhoneJwt,
    });
    assert.equal(financialsAfterRestart.status, 200);
    const hydratedPayments = financialsAfterRestart.data.payments as Array<{ id: string }>;
    const hydratedInvoices = financialsAfterRestart.data.invoices as Array<{ id: string; status: string }>;
    assert.ok(
      hydratedPayments.some((p) => p.id === recordedPayment.id),
      'Recorded payment MUST still exist after backend restart'
    );
    assert.ok(
      hydratedInvoices.some((i) => i.id === createdInvoice.id && i.status === 'PAID'),
      'Created & settled invoice MUST still exist after backend restart'
    );

    // Verify Attendance survived restart
    const attAfterRestart = await h2.req(`/api/gym/${gymA.id}/attendance`, {
      token: ownerAPhoneJwt,
    });
    assert.equal(attAfterRestart.status, 200);
    const hydratedAtt = attAfterRestart.data.records as Array<{ id: string }>;
    assert.ok(
      hydratedAtt.some((a) => a.id === recordedAtt.id),
      'Attendance check-in MUST still exist after backend restart'
    );

    // Verify WhatsApp config, Support Ticket, Backup policy survived restart
    assert.equal(
      store2.whatsappConfigs.find((c) => c.gymId === gymA.id)?.senderDisplayName,
      'Titan Desk'
    );
    assert.ok(store2.supportTickets.some((t) => t.id === createdTicket.id));
    assert.equal(
      store2.backupPolicies.find((b) => b.gymId === gymA.id)?.retentionCount,
      14
    );

    // Verify Cross-Gym Isolation AFTER restart (Owner A cannot access Gym B)
    const crossGymMembers = await h2.req(`/api/gym/${gymB.id}/members`, {
      token: ownerAPhoneJwt,
    });
    assert.equal(crossGymMembers.status, 403, 'Cross-gym isolation MUST hold after restart');

    // Verify Duplicate Payment Idempotency AFTER restart
    assert.ok(
      store2.payments.some((p) => p.idempotencyKey === 'idem-pay-vikram-balance'),
      'Payment idempotencyKey MUST survive backend restart'
    );
    const paymentCountBefore = store2.payments.length;
    const dupPayRes = await h2.req(`/api/gym/${gymA.id}/payments`, {
      method: 'POST',
      token: ownerAPhoneJwt,
      body: {
        memberId: createdMember.id,
        invoiceId: createdInvoice.id,
        amountMinor: remainingBalanceMinor,
        paymentMethod: 'CASH',
        idempotencyKey: 'idem-pay-vikram-balance',
      },
    });
    assert.equal(dupPayRes.status, 400);
    assert.equal(
      store2.payments.length,
      paymentCountBefore,
      'Duplicate payment replay after restart MUST NOT create a second payment'
    );

    // Verify Duplicate Member Creation Idempotency AFTER restart
    const memberCountBefore = store2.members.length;
    const dupMemberRes = await h2.req(`/api/gym/${gymA.id}/members`, {
      method: 'POST',
      token: ownerAPhoneJwt,
      body: {
        name: 'Vikram Persistent',
        phone: '+919800004444',
        email: 'vikram@example.com',
        planId: planA.id,
        onboardingMode: 'PAID',
        initialPaymentMinor: 200000,
        paymentMethod: 'UPI',
        paymentStatus: 'SUCCESS',
        idempotencyKey: 'idem-create-vikram-1',
      },
    });
    assert.equal(dupMemberRes.status, 200);
    assert.equal(dupMemberRes.data.idempotentReplay, true);
    assert.equal(
      store2.members.length,
      memberCountBefore,
      'Duplicate member creation replay after restart MUST NOT create a second member'
    );

    // Verify Duplicate Same-Day Attendance Prevention AFTER restart
    const attCountBefore = store2.attendance.length;
    const dupAttRes = await h2.req(`/api/gym/${gymA.id}/attendance/manual`, {
      method: 'POST',
      token: ownerAPhoneJwt,
      body: { memberId: createdMember.id },
    });
    assert.equal(dupAttRes.status, 409);
    assert.equal(
      store2.attendance.length,
      attCountBefore,
      'Duplicate same-day attendance after restart MUST be rejected'
    );

    // Verify Staff with members.archive NEVER hard-deletes member document in Firestore
    const staffPhoneJwt = signFirebaseJwt({
      sub: 'fb-uid-staff-neha',
      phone_number: '+919800003333',
      role: undefined,
      firebase: { sign_in_provider: 'phone' },
    });
    const staffSess = await h2.req('/api/auth/staff/firebase-session', {
      method: 'POST',
      body: { idToken: staffPhoneJwt },
    });
    assert.equal(staffSess.status, 200);
    const staffToken = String(staffSess.data.token);

    const archiveRes = await h2.req(`/api/gym/${gymA.id}/members/${createdMember.id}`, {
      method: 'DELETE',
      token: staffToken,
    });
    assert.equal(archiveRes.status, 200);
    const firestoreMemberDoc = backend.data.get(`gyms/${gymA.id}/members/${createdMember.id}`);
    assert.ok(
      firestoreMemberDoc,
      'Member document MUST NOT be hard-deleted from Firestore by staff archive'
    );
    assert.equal(
      firestoreMemberDoc.accountStatus,
      'ARCHIVED',
      'Member document must be soft-archived (accountStatus === ARCHIVED)'
    );
  });

  it('fails closed (HTTP 503) and rolls back memory when Firestore is unavailable or fails mid-write', async () => {
    const backend = createTransactionalDriver();
    const repo = new GymFlowFirestoreRepository(backend.driver);
    const store = new GymFlowStore(new Date(), { seedDemoTenants: true });
    await syncFullStoreToFirestore(store, repo);

    const h = await bootBackend({ store, repo, requireFirestorePersistence: true });
    openHarnesses.push(h);

    const owner = store.users.find((u) => u.role === 'GYM_OWNER' && u.active)!;
    const gym = store.gyms.find((g) => g.ownerUserId === owner.id)!;
    const plan = store.plans.find((p) => p.gymId === gym.id)!;

    const ownerJwt = signFirebaseJwt({
      sub: `fb-owner-failtest-${owner.id}`,
      phone_number: owner.phone,
      role: undefined,
      firebase: { sign_in_provider: 'phone' },
    });
    const sess = await h.req('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: ownerJwt },
    });
    assert.equal(sess.status, 200);
    const token = String(sess.data.token);

    // 1. Mid-write Firestore UNAVAILABLE -> MUST return 503 and roll back volatile memory!
    const membersBefore = store.members.length;
    const invoicesBefore = store.invoices.length;
    backend.failNextWrite();

    const failedWriteRes = await h.req(`/api/gym/${gym.id}/members`, {
      method: 'POST',
      token,
      body: {
        name: 'Phantom Member Should Roll Back',
        phone: '+919811119999',
        email: 'phantom@example.com',
        planId: plan.id,
        onboardingMode: 'PAID',
        initialPaymentMinor: 100000,
        paymentMethod: 'CASH',
      },
    });
    assert.equal(failedWriteRes.status, 503);
    assert.equal(failedWriteRes.data.code, 'FIRESTORE_UNAVAILABLE');
    assert.equal(
      store.members.length,
      membersBefore,
      'Failed Firestore write MUST roll back member from memory'
    );
    assert.equal(
      store.invoices.length,
      invoicesBefore,
      'Failed Firestore write MUST roll back invoice from memory'
    );

    // 2. Disconnected repo when requireFirestorePersistence=true -> MUST fail closed with 503!
    const disconnectedRepo = new GymFlowFirestoreRepository(null);
    const hDown = await bootBackend({
      store,
      repo: disconnectedRepo,
      requireFirestorePersistence: true,
    });
    openHarnesses.push(hDown);

    const noConnRes = await hDown.req(`/api/gym/${gym.id}/members`, {
      method: 'POST',
      token,
      body: {
        name: 'Offline Should Fail Closed',
        phone: '+919822229999',
        email: 'offline@example.com',
        planId: plan.id,
        onboardingMode: 'TRIAL',
        trialDays: 7,
      },
    });
    assert.equal(noConnRes.status, 503);
    assert.equal(noConnRes.data.code, 'FIRESTORE_UNAVAILABLE');
    assert.equal(
      store.members.length,
      membersBefore,
      'Disconnected Firestore MUST NOT silently fall back to volatile memory'
    );

    // 3. Conflict / No Silent Overwrite: pre-existing doc at same Firestore path rejects createOnly transaction
    const nextExpectedId = `mem-${Number(store.exportRuntimeMeta().idSeq) + 1}`;
    // Pre-plant a production document directly in Firestore at a known path to test repository createOnly guard
    await repo.writeGymSubdocument(gym.id, 'members', nextExpectedId, {
      id: nextExpectedId,
      fullName: 'Existing Production Customer',
    });
    const overwriteAttempt = await repo.commitAtomicOperations([
      {
        type: 'set',
        collectionPath: `gyms/${gym.id}/members`,
        docId: nextExpectedId,
        data: { id: nextExpectedId, fullName: 'Accidental Overwrite' },
        merge: false,
        createOnly: true,
      },
    ]);
    assert.equal(overwriteAttempt.ok, false);
    if (!overwriteAttempt.ok) {
      assert.equal(overwriteAttempt.statusCode, 409);
    }
    assert.equal(
      (backend.data.get(`gyms/${gym.id}/members/${nextExpectedId}`) as { fullName: string })
        .fullName,
      'Existing Production Customer',
      'Existing production document MUST NEVER be silently overwritten'
    );
  });

  it('enforces all PART 2 security corrections (production simulator disable, staff members.view, suspended/cancelled tenant checks on /api/member/profile/:memberId)', async () => {
    const store = new GymFlowStore(new Date(), { seedDemoTenants: true });
    const repo = new GymFlowFirestoreRepository(createTransactionalDriver().driver);
    await syncFullStoreToFirestore(store, repo);

    const h = await bootBackend({ store, repo, requireFirestorePersistence: false });
    openHarnesses.push(h);

    const owner = store.users.find((u) => u.role === 'GYM_OWNER' && u.active)!;
    const gym = store.gyms.find((g) => g.ownerUserId === owner.id)!;
    const member = store.members.find((m) => m.gymId === gym.id && m.accountStatus === 'ACTIVE')!;
    const memberUser = store.users.find((u) => u.memberId === member.id)!;

    // Sign in Owner, Member, and create two Staff accounts (dashboard-only vs members.view)
    const ownerJwt = signFirebaseJwt({
      sub: `fb-sec-owner-${owner.id}`,
      phone_number: owner.phone,
      role: undefined,
      firebase: { sign_in_provider: 'phone' },
    });
    const ownerSess = await h.req('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: ownerJwt },
    });
    const ownerToken = String(ownerSess.data.token);

    const memberJwt = signFirebaseJwt({
      sub: `fb-sec-mem-${memberUser.id}`,
      phone_number: member.phone,
      role: undefined,
      firebase: { sign_in_provider: 'phone' },
    });
    const memberSess = await h.req('/api/auth/member/firebase-session', {
      method: 'POST',
      body: { idToken: memberJwt },
    });
    assert.equal(memberSess.status, 200);
    const memberToken = String(memberSess.data.token);

    // 1. POST /api/member/checkin/simulate-kiosk-scan MUST return 403 in NODE_ENV=production
    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const simProdRes = await h.req('/api/member/checkin/simulate-kiosk-scan', {
        method: 'POST',
        token: memberToken,
        body: { scenario: 'valid' },
      });
      assert.equal(simProdRes.status, 403);
      assert.equal(simProdRes.data.code, 'SIMULATOR_DISABLED_IN_PRODUCTION');
    } finally {
      if (prevEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevEnv;
    }

    // 2. GET /api/member/profile/:memberId MUST enforce members.view for GYM_STAFF
    const dashStaffRes = await h.req(`/api/gym/${gym.id}/staff`, {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Dashboard Only Staff',
        phone: '+919877700001',
        permissions: ['dashboard.view'],
      },
    });
    assert.equal(dashStaffRes.status, 201);

    const viewStaffRes = await h.req(`/api/gym/${gym.id}/staff`, {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Member Viewer Staff',
        phone: '+919877700002',
        permissions: ['members.view'],
      },
    });
    assert.equal(viewStaffRes.status, 201);

    const dashStaffSess = await h.req('/api/auth/staff/firebase-session', {
      method: 'POST',
      body: {
        idToken: signFirebaseJwt({
          sub: 'fb-dash-staff',
          phone_number: '+919877700001',
          role: undefined,
          firebase: { sign_in_provider: 'phone' },
        }),
      },
    });
    assert.equal(dashStaffSess.status, 200);

    const viewStaffSess = await h.req('/api/auth/staff/firebase-session', {
      method: 'POST',
      body: {
        idToken: signFirebaseJwt({
          sub: 'fb-view-staff',
          phone_number: '+919877700002',
          role: undefined,
          firebase: { sign_in_provider: 'phone' },
        }),
      },
    });
    assert.equal(viewStaffSess.status, 200);

    const deniedStaffProfile = await h.req(`/api/member/profile/${member.id}`, {
      token: String(dashStaffSess.data.token),
    });
    assert.equal(deniedStaffProfile.status, 403);
    assert.equal(deniedStaffProfile.data.code, 'MISSING_STAFF_PERMISSION');

    const allowedStaffProfile = await h.req(`/api/member/profile/${member.id}`, {
      token: String(viewStaffSess.data.token),
    });
    assert.equal(allowedStaffProfile.status, 200);

    // 3. GET /api/member/profile/:memberId MUST enforce SUSPENDED and CANCELLED tenant status
    const adminToken = signFirebaseJwt({
      sub: 'fb-p1-admin-1',
      role: 'SUPER_ADMIN',
      firebase: { sign_in_provider: 'phone' },
    });

    gym.status = 'SUSPENDED';
    const ownerSusp = await h.req(`/api/member/profile/${member.id}`, { token: ownerToken });
    const staffSusp = await h.req(`/api/member/profile/${member.id}`, {
      token: String(viewStaffSess.data.token),
    });
    const memberSusp = await h.req(`/api/member/profile/${member.id}`, { token: memberToken });
    const adminSusp = await h.req(`/api/member/profile/${member.id}`, { token: adminToken });

    assert.ok(
      ownerSusp.status === 401 || ownerSusp.status === 403,
      `Suspended gym owner must be denied (got ${ownerSusp.status})`
    );
    assert.ok(
      staffSusp.status === 401 || staffSusp.status === 403,
      `Suspended gym staff must be denied (got ${staffSusp.status})`
    );
    assert.ok(
      memberSusp.status === 401 || memberSusp.status === 403,
      `Suspended gym member must be denied (got ${memberSusp.status})`
    );
    assert.equal(adminSusp.status, 200, 'Super Admin retains read visibility on suspended tenant');

    gym.status = 'CANCELLED';
    const ownerCanc = await h.req(`/api/member/profile/${member.id}`, { token: ownerToken });
    assert.ok(
      ownerCanc.status === 401 || ownerCanc.status === 403,
      `Cancelled gym owner must be denied (got ${ownerCanc.status})`
    );

    // Multi-gym owner with an ACTIVE second gym still has a valid session, so /api/member/profile/:memberId
    // MUST explicitly block reading the suspended/cancelled gym's member with HTTP 403 TENANT_CANCELLED/TENANT_SUSPENDED
    const ownerOtherGym = store.gyms.find((g) => g.id !== gym.id);
    if (ownerOtherGym) {
      ownerOtherGym.ownerUserId = owner.id;
      ownerOtherGym.status = 'ACTIVE';
      const multiGymCancelledRes = await h.req(`/api/member/profile/${member.id}`, {
        token: ownerToken,
      });
      assert.equal(multiGymCancelledRes.status, 403);
      assert.equal(multiGymCancelledRes.data.code, 'TENANT_CANCELLED');

      gym.status = 'SUSPENDED';
      const multiGymSuspendedRes = await h.req(`/api/member/profile/${member.id}`, {
        token: ownerToken,
      });
      assert.equal(multiGymSuspendedRes.status, 403);
      assert.equal(multiGymSuspendedRes.data.code, 'TENANT_SUSPENDED');
    }
  });
});
