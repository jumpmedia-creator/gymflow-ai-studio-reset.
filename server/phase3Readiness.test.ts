import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { createApiRouter } from './routes.ts';
import { GymFlowStore } from './store.ts';
import { hashSuperAdminPassword } from './demoAdminAuth.ts';
import { verifyFirebaseIdToken } from './firebaseIdToken.ts';
import {
  GymFlowFirestoreRepository,
  type FirestoreCollectionDriver,
} from './firestoreRepository.ts';
import { syncFullStoreToFirestore } from './firestorePersistence.ts';

const TEST_PROJECT_ID = 'gymflow-saas-prod';
const TEST_KID = 'phase3-test-kid';
const INITIAL_PASSWORD = 'Phase3!Strong#Password99';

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
      sub: 'usr-platform-admin',
      phone_number: '+918287395294',
      role: 'SUPER_ADMIN',
      authMethod: 'password',
      firebase: { sign_in_provider: 'custom' },
      ...overrides,
    })
  );
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), testPrivateKeyPem);
  return `${signingInput}.${base64Url(sig)}`;
}

function createInMemoryDriver(): FirestoreCollectionDriver {
  const data = new Map<string, Record<string, unknown>>();
  return {
    listDocuments: async (col) => {
      const prefix = `${col}/`;
      const results: Array<{ id: string; data: Record<string, unknown> }> = [];
      for (const [k, v] of data.entries()) {
        if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
          results.push({ id: k.slice(prefix.length), data: { ...v } });
        }
      }
      return results;
    },
    getDocument: async (col, id) => {
      const found = data.get(`${col}/${id}`);
      return found ? { ...found } : null;
    },
    setDocument: async (col, id, payload, options = { merge: true }) => {
      const key = `${col}/${id}`;
      if (options.merge !== false && data.has(key)) {
        data.set(key, { ...data.get(key)!, ...payload });
      } else {
        data.set(key, { ...payload });
      }
    },
    deleteDocument: async (col, id) => {
      data.delete(`${col}/${id}`);
    },
  };
}

function walkTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe('Phase 3 — Firestore Rules Hardening, Custom Claims & Backend Regression Suite', () => {
  let server: Server;
  let baseUrl: string;
  let store: GymFlowStore;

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

  before(async () => {
    store = new GymFlowStore();
    store.superAdminClaimedPasswordHash = hashSuperAdminPassword(INITIAL_PASSWORD);
    const repo = new GymFlowFirestoreRepository(createInMemoryDriver());
    await syncFullStoreToFirestore(store, repo);

    const app = express();
    app.use(express.json());
    app.use(
      '/api',
      createApiRouter(store, {
        firestoreRepo: repo,
        verifyFirebaseIdToken: (idToken, opts) =>
          verifyFirebaseIdToken(idToken, {
            ...opts,
            projectId: TEST_PROJECT_ID,
            publicKeysByKid: { [TEST_KID]: testPublicKeyPem },
            allowEmulator: false,
          }),
        createSuperAdminCustomToken: async ({ uid }) => ({
          ok: true,
          customToken: `custom-${uid}`,
          uid,
        }),
      })
    );

    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('verifies all hardened backend-mediated Firestore security rules and zero weakened rules', () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');

    // 1. Strengthened isSuperAdmin(): requires users/{uid} role AND custom token claim + custom provider
    const superAdminFnMatch = rules.match(/function isSuperAdmin\(\)\s*\{([\s\S]*?)\}/);
    assert.ok(superAdminFnMatch, 'isSuperAdmin() function must exist');
    const superAdminBody = superAdminFnMatch[1];
    assert.ok(superAdminBody.includes('isActiveUser()'));
    assert.ok(superAdminBody.includes("userData().role == 'SUPER_ADMIN'"));
    assert.ok(
      superAdminBody.includes("request.auth.token.get('role', '') == 'SUPER_ADMIN'") ||
        superAdminBody.includes("request.auth.token.role == 'SUPER_ADMIN'")
    );
    assert.ok(superAdminBody.includes("request.auth.token.firebase.sign_in_provider == 'custom'"));

    // 2. Active tenant operational guard (blocks SUSPENDED and CANCELLED tenants)
    const gymOpMatch = rules.match(/function isGymOperational\(gymId\)\s*\{([\s\S]*?)\}/);
    assert.ok(gymOpMatch, 'isGymOperational(gymId) function must exist');
    assert.ok(gymOpMatch[1].includes("in ['ACTIVE', 'TRIAL']"));

    // 3. Explicit client read/write denial for systemConfig
    assert.match(
      rules,
      /match\s+\/systemConfig\/\{docId\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/
    );

    // 4. Backend-mediated write denial across ALL root & gym business/financial/audit collections
    for (const blockRegex of [
      /match\s+\/saasPlans\/\{planId\}[\s\S]*?allow\s+create,\s*update,\s*delete:\s*if\s+false;/,
      /match\s+\/users\/\{uid\}[\s\S]*?allow\s+create,\s*update,\s*delete:\s*if\s+false;/,
      /match\s+\/gyms\/\{gymId\}[\s\S]*?allow\s+create,\s*update,\s*delete:\s*if\s+false;/,
      /match\s+\/staff\/\{staffId\}[\s\S]*?allow\s+create,\s*update,\s*delete:\s*if\s+false;/,
      /match\s+\/members\/\{memberId\}[\s\S]*?allow\s+create,\s*update,\s*delete:\s*if\s+false;/,
      /match\s+\/plans\/\{planId\}[\s\S]*?allow\s+create,\s*update,\s*delete:\s*if\s+false;/,
      /match\s+\/attendance\/\{attendanceId\}[\s\S]*?allow\s+create,\s*update,\s*delete:\s*if\s+false;/,
      /match\s+\/payments\/\{paymentId\}[\s\S]*?allow\s+create,\s*update,\s*delete:\s*if\s+false;/,
      /match\s+\/invoices\/\{invoiceId\}[\s\S]*?allow\s+create,\s*update,\s*delete:\s*if\s+false;/,
      /match\s+\/whatsappWallet\/\{docId\}[\s\S]*?allow\s+create,\s*update,\s*delete:\s*if\s+false;/,
      /match\s+\/auditLogs\/\{logId\}[\s\S]*?allow\s+create,\s*update,\s*delete:\s*if\s+false;/,
    ]) {
      assert.match(rules, blockRegex, `Expected backend-mediated write denial for ${blockRegex}`);
    }

    // Ensure no direct client write rule exists anywhere in firestore.rules
    assert.ok(
      !/allow\s+(write|create|update|delete)\s*:\s*if\s+(?!false\b)/.test(rules),
      'No direct client write rule may be allowed in backend-mediated firestore.rules'
    );

    // Ensure default-deny catch-all remains intact
    assert.match(rules, /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/);
  });

  it('audits all frontend source files and confirms zero direct client Firestore or Storage writes', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const files = walkTsFiles(srcDir);
    const directWritePattern =
      /\b(setDoc|addDoc|updateDoc|deleteDoc|writeBatch|runTransaction|uploadBytes|uploadString)\s*\(/;
    const offending: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (directWritePattern.test(content)) {
        offending.push(path.relative(process.cwd(), file));
      }
    }

    assert.deepEqual(
      offending,
      [],
      `Found unexpected direct frontend Firestore/Storage writes: ${offending.join(', ')}`
    );
  });

  it('rejects custom-provider tokens on /api/auth/admin/firebase-session after Phone OTP migration', async () => {
    const missingClaimToken = signFirebaseJwt({
      role: undefined,
      authMethod: 'password',
      firebase: { sign_in_provider: 'custom' },
    });
    const missingRes = await req('/api/auth/admin/firebase-session', {
      method: 'POST',
      body: { idToken: missingClaimToken },
    });
    assert.equal(missingRes.status, 403);
    assert.equal(missingRes.data.code, 'UNSUPPORTED_AUTH_PROVIDER');

    const wrongRoleToken = signFirebaseJwt({
      role: 'GYM_OWNER',
      firebase: { sign_in_provider: 'custom' },
    });
    const wrongRoleRes = await req('/api/auth/admin/firebase-session', {
      method: 'POST',
      body: { idToken: wrongRoleToken },
    });
    assert.equal(wrongRoleRes.status, 403);
    assert.equal(wrongRoleRes.data.code, 'UNSUPPORTED_AUTH_PROVIDER');

    // Direct Bearer API call with custom token MUST also be rejected
    const directMissingRes = await req('/api/platform/dashboard', {
      token: missingClaimToken,
    });
    assert.equal(directMissingRes.status, 403);
    assert.equal(directMissingRes.data.code, 'PROVIDER_NOT_PHONE');

    // Valid Firebase Phone OTP token for authorized Super Admin phone succeeds cleanly
    const validAdminToken = signFirebaseJwt({
      sub: 'fb-p3-readiness-admin-1',
      phone_number: '+918287395294',
      firebase: { sign_in_provider: 'phone' },
    });
    const okRes = await req('/api/auth/admin/firebase-session', {
      method: 'POST',
      body: { idToken: validAdminToken },
    });
    assert.equal(okRes.status, 200);
    assert.equal((okRes.data.user as { role: string }).role, 'SUPER_ADMIN');
  });

  it('allows Gym Owner profile updates via PATCH /api/gym/:gymId/settings while freezing billing, subscription, entitlement, trial, and activation fields', async () => {
    // Authenticate real Gym Owner via Phone OTP Firebase ID token
    const owner = store.users.find((u) => u.role === 'GYM_OWNER' && u.active);
    assert.ok(owner, 'Seeded active Gym Owner must exist');
    const gym = store.gyms.find((g) => g.ownerUserId === owner.id);
    assert.ok(gym, 'Owner gym must exist');

    const ownerPhoneToken = signFirebaseJwt({
      sub: `fb-owner-${owner.id}`,
      phone_number: owner.phone,
      role: undefined,
      firebase: { sign_in_provider: 'phone' },
    });
    const ownerSession = await req('/api/auth/owner/firebase-session', {
      method: 'POST',
      body: { idToken: ownerPhoneToken },
    });
    assert.equal(ownerSession.status, 200);
    const ownerToken = String(ownerSession.data.token);

    const originalStatus = gym.status;
    const originalOwnerId = gym.ownerUserId;
    const originalGymCode = gym.gymCode;
    const subBefore = store.saasSubscriptions.find((s) => s.gymId === gym.id);
    const originalPlanId = subBefore?.planId;
    const originalSubStatus = subBefore?.status;

    // Attempt legitimate profile edits alongside forbidden billing/status/entitlement tamper fields
    const patchRes = await req(`/api/gym/${gym.id}/settings`, {
      method: 'PATCH',
      token: ownerToken,
      body: {
        gymName: 'IronPulse Flagship Updated',
        address: '42 MG Road, Indiranagar',
        city: 'Bengaluru',
        state: 'Karnataka',
        operatingHours: '5:00 AM - 11:00 PM',
        // Forbidden fields that MUST be ignored/frozen:
        status: 'SUSPENDED',
        ownerUserId: 'attacker-uid',
        gymCode: 'GF-HACK-999',
        planId: 'plan-enterprise',
        subscriptionStatus: 'ACTIVE',
        trialEndsAt: '2099-12-31',
        entitlements: { multi_branch: true, consolidated_analytics: true },
      },
    });
    assert.equal(patchRes.status, 200);

    // Allowed profile fields updated
    assert.equal(gym.name, 'IronPulse Flagship Updated');
    assert.equal(gym.settings.address, '42 MG Road, Indiranagar');
    assert.equal(gym.settings.operatingHours, '5:00 AM - 11:00 PM');

    // Billing, status, ownership, gymCode, and subscription fields remain completely frozen
    assert.equal(gym.status, originalStatus);
    assert.equal(gym.ownerUserId, originalOwnerId);
    assert.equal(gym.gymCode, originalGymCode);
    const subAfter = store.saasSubscriptions.find((s) => s.gymId === gym.id);
    assert.equal(subAfter?.planId, originalPlanId);
    assert.equal(subAfter?.status, originalSubStatus);

    // Cross-gym isolation: owner cannot edit settings of a gym owned by another owner
    const otherGym = store.gyms.find((g) => g.ownerUserId !== owner.id);
    assert.ok(otherGym, 'Another gym owned by a different owner must exist');
    const crossGymRes = await req(`/api/gym/${otherGym.id}/settings`, {
      method: 'PATCH',
      token: ownerToken,
      body: { gymName: 'Unauthorized Tamper' },
    });
    assert.equal(crossGymRes.status, 403);
  });
});
