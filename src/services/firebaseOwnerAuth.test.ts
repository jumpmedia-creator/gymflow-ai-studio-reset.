import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { Auth } from 'firebase/auth';
import {
  clearSuperAdminRecaptcha,
  getSuperAdminRecaptchaStateForTests,
  mapFirebaseAuthError,
  sendSuperAdminOtp,
  setSuperAdminRecaptchaTestHooksForTests,
  type SuperAdminRecaptchaVerifierLike,
} from './firebaseOwnerAuth.ts';
import { ApiError } from '../utils/apiClient.ts';

interface MockElement {
  id: string;
  attributes: Record<string, string>;
  children: MockElement[];
  parentNode: MockElement | null;
  isConnected: boolean;
  innerHTML: string;
  setAttribute: (k: string, v: string) => void;
  appendChild: (child: MockElement) => MockElement;
  remove: () => void;
}

function createMockElement(id = ''): MockElement {
  const el: MockElement = {
    id,
    attributes: {},
    children: [],
    parentNode: null,
    isConnected: true,
    _html: '',
    get innerHTML() {
      return this._html;
    },
    set innerHTML(val: string) {
      this._html = val;
      if (val === '') {
        for (const child of this.children) {
          child.parentNode = null;
          child.isConnected = false;
        }
        this.children = [];
      }
    },
    setAttribute(k: string, v: string) {
      this.attributes[k] = v;
    },
    appendChild(child: MockElement) {
      child.parentNode = this;
      child.isConnected = this.isConnected;
      this.children.push(child);
      return child;
    },
    remove() {
      if (this.parentNode) {
        this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
        this.parentNode = null;
      }
      this.isConnected = false;
    },
  } as MockElement & { _html: string };
  return el;
}

function installMockDocument(containerId: string) {
  const container = createMockElement(containerId);
  const prevDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    getElementById: (id: string) => (id === containerId ? container : null),
    createElement: () => createMockElement(''),
  };
  return {
    container,
    restore: () => {
      if (prevDocument === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        (globalThis as { document?: unknown }).document = prevDocument;
      }
    },
  };
}

const CONTAINER_ID = 'super-admin-firebase-recaptcha';
const FAKE_AUTH = { name: 'gymflow-auth' } as unknown as Auth;

describe('Super Admin RecaptchaVerifier Singleton, Resend & Cleanup Suite', () => {
  let dom: ReturnType<typeof installMockDocument>;

  beforeEach(() => {
    dom = installMockDocument(CONTAINER_ID);
    clearSuperAdminRecaptcha();
    setSuperAdminRecaptchaTestHooksForTests(null);
  });

  afterEach(() => {
    clearSuperAdminRecaptcha();
    setSuperAdminRecaptchaTestHooksForTests(null);
    dom.restore();
  });

  it('creates one RecaptchaVerifier for initial OTP and reuses it across resend and repeated resends', async () => {
    let createCount = 0;
    let clearCount = 0;
    let renderCount = 0;
    let verifyCount = 0;
    let resetCount = 0;
    let sendCount = 0;
    const seenSlotElements: HTMLElement[] = [];

    setSuperAdminRecaptchaTestHooksForTests({
      getAuth: () => FAKE_AUTH,
      createVerifier: (_auth, slotEl) => {
        createCount += 1;
        seenSlotElements.push(slotEl);
        const verifier: SuperAdminRecaptchaVerifierLike = {
          render: async () => {
            renderCount += 1;
            return 0; // widgetId 0 must be handled safely
          },
          verify: async () => {
            verifyCount += 1;
            return `recaptcha-token-${verifyCount}`;
          },
          clear: () => {
            clearCount += 1;
          },
        };
        return verifier;
      },
      resetWidget: (widgetId) => {
        assert.equal(widgetId, 0);
        resetCount += 1;
      },
      sendOtpRequest: async (token) => {
        sendCount += 1;
        assert.equal(token, `recaptcha-token-${sendCount}`);
        return { ok: true, sessionInfo: `session-${sendCount}` };
      },
    });

    // Initial OTP
    const initial = await sendSuperAdminOtp(CONTAINER_ID);
    assert.equal(initial.sessionInfo, 'session-1');
    assert.equal(createCount, 1);
    assert.equal(renderCount, 1);
    assert.equal(verifyCount, 1);
    assert.equal(resetCount, 0);
    assert.equal(clearCount, 0);

    // First resend OTP -> must reuse exact same verifier and widget without clearing or re-rendering
    const resend1 = await sendSuperAdminOtp(CONTAINER_ID);
    assert.equal(resend1.sessionInfo, 'session-2');
    assert.equal(createCount, 1);
    assert.equal(renderCount, 1);
    assert.equal(verifyCount, 2);
    assert.equal(resetCount, 1);
    assert.equal(clearCount, 0);

    // Repeated resends (3rd and 4th sends) -> still only 1 verifier ever created
    const resend2 = await sendSuperAdminOtp(CONTAINER_ID);
    const resend3 = await sendSuperAdminOtp(CONTAINER_ID);
    assert.equal(resend2.sessionInfo, 'session-3');
    assert.equal(resend3.sessionInfo, 'session-4');
    assert.equal(createCount, 1);
    assert.equal(renderCount, 1);
    assert.equal(verifyCount, 4);
    assert.equal(resetCount, 3);
    assert.equal(clearCount, 0);
    assert.equal(seenSlotElements.length, 1);
    assert.equal(getSuperAdminRecaptchaStateForTests().hasActiveVerifier, true);
    assert.equal(getSuperAdminRecaptchaStateForTests().widgetId, 0);
  });

  it('prevents race conditions from rapid concurrent send or resend clicks', async () => {
    let createCount = 0;
    let sendCount = 0;
    let resolveSend!: () => void;

    setSuperAdminRecaptchaTestHooksForTests({
      getAuth: () => FAKE_AUTH,
      createVerifier: () => {
        createCount += 1;
        return {
          render: async () => 7,
          verify: async () => 'token-race',
          clear: () => {},
        };
      },
      sendOtpRequest: async () => {
        sendCount += 1;
        await new Promise<void>((resolve) => {
          resolveSend = resolve;
        });
        return { ok: true, sessionInfo: 'session-single' };
      },
    });

    const first = sendSuperAdminOtp(CONTAINER_ID);
    const second = sendSuperAdminOtp(CONTAINER_ID);
    const third = sendSuperAdminOtp(CONTAINER_ID);

    await assert.rejects(() => second, /OTP_REQUEST_IN_PROGRESS/);
    await assert.rejects(() => third, /OTP_REQUEST_IN_PROGRESS/);
    assert.match(
      mapFirebaseAuthError(new Error('OTP_REQUEST_IN_PROGRESS')),
      /already in progress/i
    );

    resolveSend();
    const res = await first;
    assert.equal(res.sessionInfo, 'session-single');
    assert.equal(createCount, 1);
    assert.equal(sendCount, 1);
    assert.equal(getSuperAdminRecaptchaStateForTests().inFlight, false);
  });

  it('cleans up verifier on leave/reset, mounts next verifier into a brand-new DOM slot, and ignores stale callbacks', async () => {
    const slotHistory: HTMLElement[] = [];
    const clearCalls: number[] = [];
    const expiredCallbacks: Array<() => void> = [];

    setSuperAdminRecaptchaTestHooksForTests({
      getAuth: () => FAKE_AUTH,
      createVerifier: (_auth, slotEl, params) => {
        const instanceIndex = slotHistory.length;
        slotHistory.push(slotEl);
        expiredCallbacks.push(params['expired-callback']);
        return {
          render: async () => instanceIndex + 10,
          verify: async () => `tok-${instanceIndex}`,
          clear: () => {
            clearCalls.push(instanceIndex);
          },
        };
      },
      sendOtpRequest: async (token) => ({
        ok: true,
        sessionInfo: `sess-${token}`,
      }),
    });

    // Open flow and send OTP #1
    await sendSuperAdminOtp(CONTAINER_ID);
    assert.equal(slotHistory.length, 1);
    assert.equal(dom.container.children.length, 1);

    // Leave Super Admin flow -> cleanup clears verifier and removes slot node
    clearSuperAdminRecaptcha();
    assert.deepEqual(clearCalls, [0]);
    assert.equal(dom.container.children.length, 0);
    assert.equal(getSuperAdminRecaptchaStateForTests().hasActiveVerifier, false);

    // Re-enter flow and send OTP #2 -> must use a brand-new DOM slot element (never reuse slot #0)
    await sendSuperAdminOtp(CONTAINER_ID);
    assert.equal(slotHistory.length, 2);
    assert.notEqual(slotHistory[0], slotHistory[1]);
    assert.equal(dom.container.children.length, 1);

    // Late expired-callback from OLD verifier #0 must NOT clear active verifier #1
    expiredCallbacks[0]();
    assert.equal(getSuperAdminRecaptchaStateForTests().hasActiveVerifier, true);
    assert.deepEqual(clearCalls, [0]);

    // Expired callback from CURRENT verifier #1 cleans it up properly
    expiredCallbacks[1]();
    assert.equal(getSuperAdminRecaptchaStateForTests().hasActiveVerifier, false);
    assert.deepEqual(clearCalls, [0, 1]);
  });

  it('recovers once into a brand-new slot on already-rendered error, keeps verifier on rate-limit, and clears on captcha failure', async () => {
    const slots: HTMLElement[] = [];
    let attempt = 0;
    let clearCount = 0;
    let sendAttempt = 0;

    setSuperAdminRecaptchaTestHooksForTests({
      getAuth: () => FAKE_AUTH,
      createVerifier: (_auth, slotEl) => {
        slots.push(slotEl);
        return {
          render: async () => slots.length,
          verify: async () => {
            attempt += 1;
            if (attempt === 1) {
              throw new Error('reCAPTCHA has already been rendered in this element');
            }
            return `fresh-token-${attempt}`;
          },
          clear: () => {
            clearCount += 1;
          },
        };
      },
      sendOtpRequest: async (token) => {
        sendAttempt += 1;
        if (sendAttempt === 2) {
          throw new ApiError('Too many requests', 429, null, 'TOO_MANY_REQUESTS');
        }
        if (sendAttempt === 3) {
          throw new ApiError('Captcha invalid', 400, null, 'CAPTCHA_CHECK_FAILED');
        }
        return { ok: true, sessionInfo: `ok-${token}` };
      },
    });

    // 1. First verify throws "already been rendered" -> recovers ONCE into a fresh slot
    const ok = await sendSuperAdminOtp(CONTAINER_ID);
    assert.equal(ok.sessionInfo, 'ok-fresh-token-2');
    assert.equal(slots.length, 2);
    assert.notEqual(slots[0], slots[1]);
    assert.equal(clearCount, 1);

    // 2. Transient backend 429 preserves healthy verifier
    await assert.rejects(() => sendSuperAdminOtp(CONTAINER_ID), /Too many requests/i);
    assert.equal(getSuperAdminRecaptchaStateForTests().hasActiveVerifier, true);
    assert.equal(clearCount, 1);

    // 3. Backend CAPTCHA_CHECK_FAILED clears invalid verifier so next retry starts fresh
    await assert.rejects(() => sendSuperAdminOtp(CONTAINER_ID), /Captcha invalid/i);
    assert.equal(getSuperAdminRecaptchaStateForTests().hasActiveVerifier, false);
    assert.equal(clearCount, 2);
  });
});
