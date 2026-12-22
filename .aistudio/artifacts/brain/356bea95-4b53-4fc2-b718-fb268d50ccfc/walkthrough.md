# Security Summary

## Reviewed & Updated Files

- `firestore.rules` — Implemented all four approved security hardenings (local repository file only; NOT deployed pending explicit approval)
- `server/firebaseAdmin.ts` — Persists `role: 'SUPER_ADMIN'` and `authMethod: 'password'` custom claims via `setCustomUserClaims()` alongside `createCustomToken()` so `request.auth.token.role == 'SUPER_ADMIN'` holds across initial sign-in and all token refreshes
- `server/firebaseIdToken.ts` — Extracts and strictly enforces `role === 'SUPER_ADMIN'` on custom-provider tokens in both Firebase Admin SDK verification and RS256 certificate verification
- `server.ts` — Enabled `app.set('trust proxy', 1)` for Cloud Run load balancer IP/HTTPS forwarding and added production startup warnings when `SESSION_SECRET` or `KIOSK_TOKEN_SECRET` is missing
- `.env.example` — Documented `SESSION_SECRET` and `KIOSK_TOKEN_SECRET` for multi-instance Cloud Run Secret Manager binding
- `server/phase3Readiness.test.ts`, `server/firebaseSuperAdminAuth.test.ts`, `server/security.test.ts` — Added automated verification for all four Firestore rule hardenings, zero direct frontend Firestore writes, custom-token role claims, and owner profile update isolation

## Issues Resolved

| Issue | Severity | Where | Status | What Changed |
| --- | --- | --- | --- | --- |
| Direct client creation of `gyms/{gymId}` allowed for Gym Owners | High | `firestore.rules` (`match /gyms/{gymId}`) | Resolved (local, awaiting deploy approval) | Restricted `allow create` strictly to `isSuperAdmin()`. Multi-gym creation from Owner Settings runs exclusively via authenticated backend endpoint `POST /api/owner/gyms` (Admin SDK). |
| Gym Owners could modify billing, status, trial, or subscription fields via client SDK | Medium | `firestore.rules` (`isAllowedGymOwnerProfileUpdate`) | Resolved (local, awaiting deploy approval) | Restricted owner updates to an explicit allowlist of profile fields (`name`, `phone`, `helpDeskPhone`, `email`, `address`, `city`, `state`, `country`, `timezone`, `currency`, `operatingHours`, `logoUrl`, `settings`, `updatedAt`) with allowlisted `settings` keys and explicit equality locks on `ownerUserId`, `status`, `entitlements`, `planId`, `subscriptionId`, `subscriptionStatus`, `billingInterval`, `trialStartedAt`, `trialEndsAt`, `activatedAt`, `cancelledAtIso`, `gymCode`, `deletionState`, and `createdAtIso`. |
| `isSuperAdmin()` relied only on `users/{uid}.role` | Medium | `firestore.rules`, `server/firebaseAdmin.ts`, `server/firebaseIdToken.ts` | Resolved | Strengthened `isSuperAdmin()` to require `isActiveUser() && userData().role == 'SUPER_ADMIN' && request.auth.token.role == 'SUPER_ADMIN' && request.auth.token.firebase.sign_in_provider == 'custom'`, and enforced the exact same claim on backend token verification and token minting. |
| `systemConfig` relied on default-deny catch-all rather than an explicit rule | Low | `firestore.rules` (`match /systemConfig/{docId}`) | Resolved (local, awaiting deploy approval) | Added explicit `match /systemConfig/{docId} { allow read, write: if false; }` before the catch-all rule. |
| Cloud Run proxy headers and multi-instance signing secrets | Medium | `server.ts`, `.env.example` | Resolved | Enabled `app.set('trust proxy', 1)` for Cloud Run load balancer headers and documented/checked Secret Manager `SESSION_SECRET` and `KIOSK_TOKEN_SECRET`. |

## Safeguards Verified

| Area | Verification Result |
| --- | --- |
| Frontend Direct Firestore Writes | Audited all files in `src/` — **0** direct Firestore or Storage writes exist. All mutations flow through authenticated `/api/*` backend endpoints. |
| Role & Tenant Isolation | Staff permissions (exact 7 custom keys), Member self-isolation, Owner multi-gym isolation, and Super Admin-only user role management remain intact and unweakened. |
| Demo & Legacy Auth Gating | `/api/auth/demo-session` and legacy `/api/auth/login` remain disabled in `NODE_ENV=production`. |
| Multi-Instance Lockout & Revocation | Verified across two simulated Cloud Run instances sharing `systemConfig` Firestore documents. |

---

## PoC Verification

### 1. Custom-Token Missing Role Claim Rejected
- **Test**: Send a cryptographically valid Firebase Custom Auth JWT (`sign_in_provider: "custom"`) for the Super Admin UID **without** `role: "SUPER_ADMIN"` to `POST /api/auth/admin/firebase-session` and directly as a Bearer token to `GET /api/platform/dashboard`.
- **Result**: Both requests return `403 { code: "ADMIN_CLAIM_REQUIRED" }`. Adding `role: "SUPER_ADMIN"` (matching `adminAuth.createCustomToken` + `setCustomUserClaims`) returns `200`.

### 2. Owner Gym Profile Update Cannot Tamper with Billing or Status
- **Test**: Authenticated `GYM_OWNER` sends `PATCH /api/gym/:gymId/settings` with valid profile edits (`gymName`, `address`, `operatingHours`) alongside tampered `status: "SUSPENDED"`, `planId: "plan-enterprise"`, `entitlements`, `trialEndsAt`, `gymCode`, and `ownerUserId`.
- **Result**: Profile fields update (`200`), while `status`, `ownerUserId`, `gymCode`, `planId`, and `subscriptionStatus` remain 100% unchanged; attempting to patch another owner's gym returns `403`.

### 3. Firestore Rules Hardening Static & Structural Audit
- **Test**: Automated suite `server/phase3Readiness.test.ts` asserts every required clause in `firestore.rules` (`isSuperAdmin()`, `match /systemConfig/{docId}`, `allow create: if isSuperAdmin()`, `isAllowedGymOwnerProfileUpdate()` with all 13 frozen fields, and intact catch-all deny & append-only `auditLogs`).
- **Result**: All assertions pass with zero weakened rules.
