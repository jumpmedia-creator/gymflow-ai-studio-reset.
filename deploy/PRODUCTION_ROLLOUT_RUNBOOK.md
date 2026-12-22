# GymFlow Production Rollout & Rollback Runbook (`gymflow-saas-prod`)

> **AUTHORIZED EXECUTION ONLY — DO NOT EXECUTE FROM AI STUDIO PREVIEW**
> - Execute all commands from an authorized Google Cloud Shell or workstation authenticated to **`gymflow-saas-prod`**.
> - **Never** grant production IAM permissions to the AI Studio preview sandbox service account (`ais-sandbox@ais-asia-southeast1-b191b1067a.iam.gserviceaccount.com`).
> - **Never** create fake test payments, memberships, attendance records, or customer accounts in production.
> - **Never** deploy hardened Firestore rules while an older unverified Cloud Run revision is serving production traffic.
> - **Never** create a second Firestore database or duplicate Firebase Storage bucket.
> - **Fail-Closed Discipline:** No mandatory check, IAM inspection, log verification, or rollback verification uses `|| true`. Every `NOT_FOUND` branch explicitly distinguishes genuine `NOT_FOUND` from permission, API, or network errors and aborts immediately on unexpected failures.

---

## Verified Backend Route Contracts (Audited Against `server/routes.ts`, `server/auth.ts`, `server.ts`)

| HTTP Method & Exact Path | Auth & Role Middleware | Expected Success | Expected Denial | Strictly Read-Only? |
|---|---|---|---|---|
| `GET /` | Public (`server.ts:127-135`) | `200` (SPA `index.html`) | `404` only if `dist/` missing | **Yes** |
| `GET /api/auth/admin/config` | Public (`routes.ts:525-554`) | `200` JSON (`PASSWORD_CUSTOM_TOKEN`, `otpEnabled: false`, `passwordProvisioningStatus: "provisioned"`, `firebaseAdminInitialized: true`, `firebaseAdminState: "initialized"`, `customTokenSigningAvailable: true`, `readinessStatus: "ready"`, `firebaseLiveVerified: true`; zero secrets/hashes/raw IAM errors; ignores query params like `?obs=...`) | N/A | **Yes** |
| `POST /api/auth/admin/setup-password` | Public (`routes.ts:558-564`) | N/A (permanently disabled) | **`403`** (`ADMIN_BROWSER_SETUP_DISABLED`) | **Yes** (blocked immediately) |
| `POST /api/auth/demo-session` | Public (`routes.ts:849-867`) | N/A (blocked in prod) | **`403`** (`DEMO_AUTH_DISABLED`) | **Yes** (blocked immediately) |
| `POST /api/auth/login` | Public (`routes.ts:269-312`) | N/A (blocked in prod) | **`403`** (`LEGACY_PASSWORD_LOGIN_DISABLED` / `SUPER_ADMIN_EMAIL_LOGIN_DISABLED`) | **Yes** (blocked immediately) |
| `POST /api/auth/admin/check-phone` | Public (`routes.ts:698-704`) | N/A (permanently disabled) | **`410`** (`ADMIN_OTP_DISABLED`) | **Yes** |
| `POST /api/auth/register` | Public (`routes.ts:516-521`) | N/A (permanently disabled) | **`403`** | **Yes** |
| `GET /api/auth/me` | `requireAuth` (`routes.ts:922-924`) | `200` (`{ user, authMethod }`) | `401` unauth / expired / revoked | **Yes** |
| `GET /api/platform/firebase-status?probe=live` | `requireAuth`, `requireRoles('SUPER_ADMIN')` (`routes.ts:927-984`) | `200` (`firebaseAdminInitialized: true`, `firebaseProjectId: "gymflow-saas-prod"`, `credentialMode: "adc"`, `customTokenSigningAvailable: true`, `superAdminPasswordConfigured: true`, `environment: "cloud-run"`, `readinessStatus: "ready"`, `liveVerified: true`, `liveProbe.authCustomTokenOk: true`, `liveProbe.firestoreReadOk: true`, `demoAuthEnabled: false`, `sharedSecurityStateBackend: "firestore-systemConfig"`, `liveProbe.runtimeProjectMismatch: false`) | `401` unauth; `403` Owner / Staff / Member | **Yes** (strictly read-only: `adminAuth.listUsers(1)`, `saasPlans.limit(1).get()`, `bucket.exists()`; **never** mints a diagnostic custom token) |
| `GET /api/platform/plans` | `requireAuth`, `requireRoles('SUPER_ADMIN')` (`routes.ts:6494-6504`) | `200` (`{ plans, featureKeys }`) | `401` unauth; `403` Owner / Staff / Member | **Yes** (used instead of `/api/platform/dashboard`, which calls `ensureExpiredTrialFirstInvoice()`) |
| `GET /api/owner/gyms` | `requireAuth`, `requireRoles('GYM_OWNER')` (`routes.ts:6000-6012`) | `200` (`{ activeGymId, gyms }`) | `401` unauth; `403` Super Admin / Staff / Member | **Yes** |
| `GET /api/gym/:gymId/workspace-context` | `requireAuth`, `requireGymAccess()` (`routes.ts:2108-2148`) | `200` (own active gym / Super Admin) | `401` unauth; `403` Member / other-gym Owner / blocked gym (`402` expired trial) | **Yes** |
| `GET /api/gym/:gymId/settings` | `requireAuth`, `requireGymAccess('settings.view')` (`routes.ts:4982-4999`) | `200` (`{ settings, announcements }`) | `401` unauth; `403` Member / other-gym Owner / Staff lacking `settings.view` | **Yes** |
| `GET /api/gym/:gymId/members` | `requireAuth`, `requireGymAccess('members.view')` (`routes.ts:2544-2688`) | `200` (paginated members) | `401` unauth; `403` Member / other-gym Owner / Staff lacking `members.view` | **Yes** |
| `GET /api/gym/:gymId/financials` | `requireAuth`, `requireGymAccess('payments.view')` (`routes.ts:3622-3809`) | `200` (invoices & payments read) | `401` unauth; `403` Member / other-gym Owner / Staff lacking `payments.view` | **Yes** |
| `GET /api/gym/:gymId/attendance` | `requireAuth`, `requireGymAccess('attendance.view')` (`routes.ts:3938-4007`) | `200` (attendance read) | `401` unauth; `403` Member / other-gym Owner / Staff lacking `attendance.view` | **Yes** |
| `GET /api/member/dashboard` | `requireAuth`, `requireRoles('GYM_MEMBER')` (`routes.ts:5669-5834`) | `200` (member self-dashboard) | `401` unauth; `403` Super Admin / Owner / Staff; `404` missing profile | **Yes** |
| `POST /api/auth/logout` | Authenticated Bearer/Cookie (`routes.ts:898-948`) | `200` (`{ ok: true, revoked: true }`), then `GET /api/auth/me` -> `401` | N/A | **Auth-session lifecycle write only** (writes revocation epoch in `systemConfig` + revokes caller's Firebase refresh tokens; zero customer data touched; run ONLY at the end of Stage 6) |

---

## Shared Helpers (`gcloud_probe_exists`, `require_operator_approval`, `run_curl`)

Define these three helpers once before Stage 0 so every stage enforces fail-closed error handling, separate explicit approval gates, and dual public/private Cloud Run authentication:

- **CLI Probes Against Private Cloud Run (`run_curl`):** Per official Google Cloud Run documentation (*Authenticating service-to-service*), Cloud Run accepts a Google OIDC identity token in **`X-Serverless-Authorization: Bearer <ID_TOKEN>`** for IAM invoker verification (`roles/run.invoker`) while forwarding the standard **`Authorization: Bearer <GYMFLOW_TOKEN>`** header untouched to Express.
- **Interactive Browser Testing Against Private Cloud Run (`gcloud run services proxy`):** Web browsers **cannot** natively attach `X-Serverless-Authorization` headers to page loads or Firebase Auth requests. Whenever `SERVICE_ACCESS_MODE=PRIVATE`, perform interactive browser testing (Super Admin Password login, Gym Owner Phone OTP login, Gym Member Phone OTP login) through the local authenticated Cloud Run proxy in a second shell:
  ```bash
  gcloud run services proxy "${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${REGION}" --port=8080
  ```
  Then open `http://127.0.0.1:8080` (or Cloud Shell Web Preview on port `8080`). Never assume a browser will send `X-Serverless-Authorization`.

```bash
set -euo pipefail

# Fail-closed existence probe for gcloud commands.
# Sets global GCLOUD_PROBE_OUT on success and returns:
#   0 -> Resource exists (stdout stored in GCLOUD_PROBE_OUT)
#   3 -> Resource explicitly NOT_FOUND / 404 (safe to treat as absent)
#   exits non-zero immediately -> Permission denied (403), unauthenticated (401),
#                                 API disabled, quota, network, or any other unexpected error.
gcloud_probe_exists() {
  local ERR_FILE RC ERR_TEXT
  ERR_FILE="$(mktemp)"
  GCLOUD_PROBE_OUT=""

  set +e
  GCLOUD_PROBE_OUT="$("$@" 2>"${ERR_FILE}")"
  RC=$?
  set -e

  if [[ "${RC}" -eq 0 ]]; then
    rm -f "${ERR_FILE}"
    return 0
  fi

  ERR_TEXT="$(cat "${ERR_FILE}")"
  rm -f "${ERR_FILE}"

  # Explicitly reject auth/IAM/API/network/quota failures FIRST so they are NEVER misclassified as NOT_FOUND
  if echo "${ERR_TEXT}" | grep -qiE '(PERMISSION_DENIED|HTTP 403|status.*403|UNAUTHENTICATED|HTTP 401|status.*401|SERVICE_DISABLED|has not been used in project|API .* is not enabled|DEADLINE_EXCEEDED|UNAVAILABLE|RESOURCE_EXHAUSTED|connection refused|Could not resolve|Network is unreachable|Failed to connect|timed out)'; then
    echo "STOP: Non-NOT_FOUND gcloud error (exit=${RC}) while running: $*" >&2
    echo "${ERR_TEXT}" >&2
    exit "${RC}"
  fi

  # Treat as absent ONLY when stderr explicitly reports NOT_FOUND / 404
  if echo "${ERR_TEXT}" | grep -qiE '(NOT_FOUND|HTTP 404|status.*404|code.*404|does not exist|was not found|could not be found|BucketNotFoundException|Unknown service account|matched no objects)'; then
    GCLOUD_PROBE_OUT=""
    return 3
  fi

  echo "STOP: Unexpected gcloud error (exit=${RC}) while running: $*" >&2
  echo "${ERR_TEXT}" >&2
  exit "${RC}"
}

# Explicit interactive operator approval gate required before EVERY mutating category.
require_operator_approval() {
  local TOKEN="$1"
  local SUMMARY="$2"
  local INPUT
  echo ""
  echo "=================================================================="
  echo "OPERATOR APPROVAL REQUIRED: ${SUMMARY}"
  echo "=================================================================="
  read -rp "Type '${TOKEN}' to approve and proceed (anything else aborts): " INPUT
  [[ "${INPUT}" == "${TOKEN}" ]] || { echo "STOP: Operation '${TOKEN}' declined by operator." >&2; exit 1; }
}

# Sends HTTP requests to Cloud Run supporting BOTH:
#   - SERVICE_ACCESS_MODE=PUBLIC  -> sends request directly with app Authorization header only
#   - SERVICE_ACCESS_MODE=PRIVATE -> attaches fresh Google OIDC token in X-Serverless-Authorization
#                                    when targeting https://*.run.app (preserving app Authorization),
#                                    or sends directly to http://127.0.0.1:* / http://localhost:* when proxied.
run_curl() {
  local TARGET_IS_LOCAL="false"
  for ARG in "$@"; do
    if [[ "${ARG}" == http://127.0.0.1* || "${ARG}" == http://localhost* ]]; then
      TARGET_IS_LOCAL="true"
      break
    fi
  done

  if [[ "${SERVICE_ACCESS_MODE:-PUBLIC}" == "PRIVATE" && "${TARGET_IS_LOCAL}" == "false" ]]; then
    local ID_TOKEN
    ID_TOKEN="$(gcloud auth print-identity-token)"
    curl -sS -H "X-Serverless-Authorization: Bearer ${ID_TOKEN}" "$@"
  else
    curl -sS "$@"
  fi
}
```

---

## Stage 0 — Verify Active GCP Project & Authorized Account

```bash
export PROJECT_ID="gymflow-saas-prod"
export AR_REPO="gymflow"
export SERVICE_NAME="gymflow-api"
export SA_NAME="gymflow-api-runner"
export SA_EMAIL="${SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
export BACKUP_TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"

gcloud config set project "${PROJECT_ID}"
ACTIVE_PROJECT="$(gcloud config get-value project)"
ACTIVE_ACCOUNT="$(gcloud config get-value account)"
export PROJECT_NUMBER="$(gcloud projects describe "${PROJECT_ID}" --format='value(projectNumber)')"
echo "Active Project: ${ACTIVE_PROJECT} (Number: ${PROJECT_NUMBER})"
echo "Active Account: ${ACTIVE_ACCOUNT}"

[[ "${ACTIVE_PROJECT}" == "gymflow-saas-prod" ]] || { echo "STOP: Active project is '${ACTIVE_PROJECT}', expected 'gymflow-saas-prod'." >&2; exit 1; }
[[ -n "${PROJECT_NUMBER}" ]] || { echo "STOP: Unable to resolve PROJECT_NUMBER for ${PROJECT_ID}." >&2; exit 1; }
[[ "${ACTIVE_ACCOUNT}" != *"ais-sandbox@"* ]] || { echo "STOP: Preview sandbox SA is strictly forbidden." >&2; exit 1; }

firebase use "${PROJECT_ID}"
```

- **Expected output:** `Active Project: gymflow-saas-prod (Number: <numeric>)`, your authorized account, and `Now using project gymflow-saas-prod`.
- **Stop condition:** Abort immediately if active project `!= gymflow-saas-prod`, `PROJECT_NUMBER` is empty, active account matches `ais-sandbox@*`, or `firebase use` fails.

---

## Stage 1A — Strictly Read-Only Infrastructure Inspection & Explicit Region Selection (Zero Mutations)

```bash
echo "=== 1A.1 Inspect Required APIs First (Read-Only Gap Report) ==="
REQUIRED_APIS=(
  run.googleapis.com
  cloudbuild.googleapis.com
  artifactregistry.googleapis.com
  firestore.googleapis.com
  identitytoolkit.googleapis.com
  iamcredentials.googleapis.com
  secretmanager.googleapis.com
  firebaserules.googleapis.com
)
ENABLED_APIS="$(gcloud services list --enabled --project="${PROJECT_ID}" --format='value(config.name)')"
MISSING_APIS=()
for API in "${REQUIRED_APIS[@]}"; do
  if echo "${ENABLED_APIS}" | grep -qx "${API}"; then
    echo "  [OK]      API enabled: ${API}"
  else
    echo "  [MISSING] API needs enablement: ${API}"
    MISSING_APIS+=("${API}")
  fi
done

echo "=== 1A.2 Inspect Existing Firestore Databases (Read-Only; Never Assume Region) ==="
gcloud firestore databases list --project="${PROJECT_ID}" \
  --format="table(name,locationId,type,concurrencyMode)"

export FIRESTORE_LOCATION="$(gcloud firestore databases describe --database='(default)' \
  --project="${PROJECT_ID}" --format='value(locationId)')"
[[ -n "${FIRESTORE_LOCATION}" ]] || { echo "STOP: Existing (default) Firestore database not found in ${PROJECT_ID}. Do NOT create a duplicate." >&2; exit 1; }
echo "Discovered existing (default) Firestore database location: ${FIRESTORE_LOCATION}"

echo "=== 1A.3 Inspect Existing Firebase Storage Bucket (Read-Only; Fail-Closed on Auth/API Errors) ==="
set +e
gcloud_probe_exists gcloud storage buckets describe "gs://${PROJECT_ID}.firebasestorage.app" \
  --project="${PROJECT_ID}" --format="value(name,location)"
BUCKET_RC=$?
set -e
if [[ "${BUCKET_RC}" -eq 0 ]]; then
  echo "Verified existing Storage bucket: ${GCLOUD_PROBE_OUT}"
elif [[ "${BUCKET_RC}" -eq 3 ]]; then
  echo "NOTE: gs://${PROJECT_ID}.firebasestorage.app returned NOT_FOUND (stop ONLY if Storage uploads are required)."
else
  exit "${BUCKET_RC}"
fi

echo "=== 1A.4 Inspect Existing Cloud Run Services, Regions & IAM Policy (Read-Only; Fail-Closed) ==="
export EXISTING_RUN_REGION=""
if echo "${ENABLED_APIS}" | grep -qx "run.googleapis.com"; then
  gcloud run services list --project="${PROJECT_ID}" \
    --format="table(metadata.name,region,status.url)"

  EXISTING_RUN_REGION="$(gcloud run services list --project="${PROJECT_ID}" \
    --filter="metadata.name=${SERVICE_NAME}" --format='value(region)' | head -n 1)"

  if [[ -n "${EXISTING_RUN_REGION}" ]]; then
    echo "Existing Cloud Run service '${SERVICE_NAME}' found in region: ${EXISTING_RUN_REGION}"
    echo "Complete IAM policy of existing Cloud Run service '${SERVICE_NAME}':"
    gcloud run services get-iam-policy "${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${EXISTING_RUN_REGION}" --format=yaml
    echo "Action required: Export REGION=\"${EXISTING_RUN_REGION}\" to update the existing service in place."
  else
    echo "No existing Cloud Run service named '${SERVICE_NAME}' found."
    echo "Supported Cloud Run regions for ${PROJECT_ID}:"
    gcloud run regions list --project="${PROJECT_ID}" --format='value(locationId)'
    echo "Action required: Explicitly choose and export a supported Cloud Run REGION co-located with Firestore location '${FIRESTORE_LOCATION}'."
  fi
else
  echo "NOTE: run.googleapis.com is not enabled yet. Enable it via Stage 1B Gate 1 before selecting REGION and checking existing Cloud Run services."
fi

echo "=== 1A.5 Inspect Runtime Service Account & IAM Bindings (Read-Only; Fail-Closed) ==="
set +e
gcloud_probe_exists gcloud iam service-accounts describe "${SA_EMAIL}" --project="${PROJECT_ID}" --format='value(email)'
SA_RC=$?
set -e
if [[ "${SA_RC}" -eq 0 ]]; then
  echo "  [OK]      Runtime SA exists: ${SA_EMAIL}"
  CURRENT_ROLES="$(gcloud projects get-iam-policy "${PROJECT_ID}" \
    --flatten="bindings[].members" \
    --filter="bindings.members:serviceAccount:${SA_EMAIL}" \
    --format="value(bindings.role)")"
  echo "  Current project-level roles on ${SA_EMAIL}:"
  echo "${CURRENT_ROLES:-  (none)}"
  if echo "${CURRENT_ROLES}" | grep -qE '^roles/(owner|editor|iam\.securityAdmin)$'; then
    echo "STOP: Broad IAM role detected on ${SA_EMAIL}. Remove broad roles before continuing." >&2
    exit 1
  fi
  SELF_TOKEN_CREATOR="$(gcloud iam service-accounts get-iam-policy "${SA_EMAIL}" --project="${PROJECT_ID}" \
    --flatten="bindings[].members" \
    --filter="bindings.role=roles/iam.serviceAccountTokenCreator AND bindings.members=serviceAccount:${SA_EMAIL}" \
    --format="value(bindings.role)")"
  echo "  Self-scoped roles/iam.serviceAccountTokenCreator: ${SELF_TOKEN_CREATOR:-MISSING}"
elif [[ "${SA_RC}" -eq 3 ]]; then
  echo "  [MISSING] Runtime SA will be created in Stage 1B Gate 1B.2: ${SA_EMAIL}"
else
  exit "${SA_RC}"
fi

echo "=== 1A.6 Inspect Cloud Build Configuration (Read-Only; Actual Identity Verified in Stage 1B Gate 1B.3b) ==="
echo "  cloudbuild.yaml explicit serviceAccount field: $(grep -E '^[[:space:]]*serviceAccount:' cloudbuild.yaml || echo '(none — uses Cloud Build default service account)')"
if echo "${ENABLED_APIS}" | grep -qx "cloudbuild.googleapis.com"; then
  set +e
  CB_CFG_REGION="$(gcloud config get-value builds/region 2>/dev/null)"
  CB_CFG_RC=$?
  set -e
  [[ "${CB_CFG_RC}" -eq 0 ]] || { echo "STOP: Unable to read gcloud builds/region configuration (exit=${CB_CFG_RC})." >&2; exit "${CB_CFG_RC}"; }
  CB_INSPECT_REGION="${CB_CFG_REGION:-global}"
  echo "  Active gcloud builds/region setting: ${CB_INSPECT_REGION}"
  set +e
  CB_DEFAULT_OUT="$(gcloud builds get-default-service-account --project="${PROJECT_ID}" --region="${CB_INSPECT_REGION}" --format="value(serviceAccountEmail)" 2>&1)"
  CB_DEFAULT_RC=$?
  set -e
  if [[ "${CB_DEFAULT_RC}" -eq 0 && -n "${CB_DEFAULT_OUT}" ]]; then
    echo "  Reported Cloud Build default SA (${CB_INSPECT_REGION}): ${CB_DEFAULT_OUT}"
  else
    echo "  [UNVERIFIED] Unable to read Cloud Build default SA yet (exit=${CB_DEFAULT_RC}): ${CB_DEFAULT_OUT}"
  fi
else
  echo "  NOTE: cloudbuild.googleapis.com is not enabled yet. Actual Cloud Build execution identity will be resolved in Stage 1B Gate 1B.3b after Gate 1B.1."
fi

echo "=== 1A.7 Inspect Secret Manager Secrets, Versions & Access (Read-Only; Zero Secret Values Printed) ==="
if echo "${ENABLED_APIS}" | grep -qx "secretmanager.googleapis.com"; then
  for SECRET_NAME in SUPER_ADMIN_PASSWORD_HASH SESSION_SECRET KIOSK_TOKEN_SECRET; do
    set +e
    gcloud_probe_exists gcloud secrets describe "${SECRET_NAME}" --project="${PROJECT_ID}" --format='value(name)'
    SEC_RC=$?
    set -e
    if [[ "${SEC_RC}" -eq 0 ]]; then
      ENABLED_VER="$(gcloud secrets versions list "${SECRET_NAME}" --filter='state=ENABLED' --limit=1 --format='value(name)' --project="${PROJECT_ID}")"
      HAS_ACCESS="$(gcloud secrets get-iam-policy "${SECRET_NAME}" --project="${PROJECT_ID}" \
        --flatten="bindings[].members" \
        --filter="bindings.role=roles/secretmanager.secretAccessor AND bindings.members=serviceAccount:${SA_EMAIL}" \
        --format="value(bindings.role)")"
      echo "  [EXISTS]  ${SECRET_NAME}: enabledVersion=${ENABLED_VER:-MISSING}, secretAccessor=${HAS_ACCESS:-MISSING}"
    elif [[ "${SEC_RC}" -eq 3 ]]; then
      echo "  [MISSING] ${SECRET_NAME}: secret does not exist yet (will be created in Stage 1B Gate 1B.4)"
    else
      exit "${SEC_RC}"
    fi
  done
else
  echo "NOTE: secretmanager.googleapis.com is not enabled yet. Enable it in Stage 1B Gate 1B.1 before inspecting secrets."
fi
```

---

## Stage 1B — Confirmed Infrastructure Provisioning (Separate Confirmation Gates & Fail-Closed Discovery, Conditional IAM & Secret Generation)

> **Stage 1B Safety Invariants:**
> - **Explicit `NOT_FOUND` only:** Service accounts, Artifact Registry repositories, Cloud Storage buckets, and Secret Manager secrets are treated as absent **only** when `gcloud_probe_exists` returns exit code `3` (explicit `NOT_FOUND` / `404`). Permission denied, disabled API, quota, network, or unknown errors abort immediately.
> - **Conditional IAM safety (fail-closed):** Existing conditional IAM bindings are classified separately (`CONDITIONAL_ONLY`) from `MISSING` and `UNCONDITIONAL` across runtime SA roles, Cloud Build roles, and Secret Manager access. Stage 1B **never** silently adds an unconditional binding when a conditional binding already exists — it prints the exact condition and **stops for manual review**.
> - **Functional sufficiency vs. least-privilege compliance:** Broader existing IAM roles (such as `roles/cloudbuild.builds.builder`, `roles/artifactregistry.admin`, `roles/artifactregistry.repoAdmin`, `roles/logging.admin`, `roles/storage.admin`, `roles/storage.objectAdmin`, `roles/secretmanager.admin`) are reported separately as **functional only — NOT least-privilege compliant**. Stage 1B **never** automatically removes existing IAM bindings.
> - **Fail-closed secret version checks & trace-safe generation:** Every `gcloud secrets versions list` call captures exit status separately from stdout (`0` = existing `ENABLED` version preserved; `4` = confirmed empty successful list; non-zero = abort without creating a version). Secret generation disables shell tracing (`set +x +v`), reads the Super Admin password directly from `/dev/tty` inside Node (never via shell variables or child-process `env`), validates exact compatibility with `server/demoAdminAuth.ts` + `server/auth.ts`, protects mode-`0600` temp files in a mode-`0700` directory, and cleans up on `EXIT`, `ERR`, `INT`, `TERM`, and `HUP`.
> - **Separate operator confirmation gates:** API enablement (**1B.1**), runtime SA & IAM (**1B.2**), Artifact Registry creation (**1B.3**), Cloud Build identity & build IAM (**1B.3b**), secret creation & access grants (**1B.4**), and initial secret-version generation (**1B.5**) each print exact proposed changes before prompting and skip cleanly if already satisfied.

---

### Stage 1B Shared IAM Classification Helpers (Conditional-Aware, Broad-Role-Aware, Fail-Closed)
```bash
# Classifies a member's bindings for a comma-separated list of target roles within an IAM policy JSON.
# Prints JSON: { "state": "UNCONDITIONAL" | "CONDITIONAL_ONLY" | "MISSING", "unconditionalRoles": [...], "conditionalBindings": [...] }
# Fails closed (non-zero exit) if JSON is invalid.
classify_iam_roles() {
  local POLICY_JSON="$1"
  local MEMBER="$2"
  local TARGET_ROLES_CSV="$3"
  POLICY_JSON="${POLICY_JSON}" MEMBER="${MEMBER}" TARGET_ROLES_CSV="${TARGET_ROLES_CSV}" node -e '
    const policy = JSON.parse(process.env.POLICY_JSON);
    const wanted = new Set(process.env.TARGET_ROLES_CSV.split(",").filter(Boolean));
    const bindings = Array.isArray(policy.bindings) ? policy.bindings : [];

    const unconditionalRoles = [];
    const conditionalBindings = [];

    for (const b of bindings) {
      if (!wanted.has(b.role)) continue;
      if (!Array.isArray(b.members) || !b.members.includes(process.env.MEMBER)) continue;
      const hasCondition = Boolean(b.condition && b.condition.expression && String(b.condition.expression).trim().length > 0);
      if (hasCondition) {
        conditionalBindings.push({
          role: b.role,
          title: b.condition.title || "",
          description: b.condition.description || "",
          expression: b.condition.expression,
        });
      } else {
        unconditionalRoles.push(b.role);
      }
    }

    let state = "MISSING";
    if (unconditionalRoles.length > 0) {
      state = "UNCONDITIONAL";
    } else if (conditionalBindings.length > 0) {
      state = "CONDITIONAL_ONLY";
    }
    console.log(JSON.stringify({ state, unconditionalRoles, conditionalBindings }));
  '
}

json_field() {
  local JSON_STR="$1"
  local FIELD="$2"
  JSON_STR="${JSON_STR}" FIELD="${FIELD}" node -e '
    const obj = JSON.parse(process.env.JSON_STR);
    const val = obj[process.env.FIELD];
    if (Array.isArray(val)) {
      console.log(val.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join("; "));
    } else if (val === undefined || val === null) {
      console.log("");
    } else {
      console.log(String(val));
    }
  '
}
```

---

### Gate 1B.1 — API Enablement (Skips If All 8 Required APIs Are Already Enabled)
```bash
REQUIRED_APIS=(
  run.googleapis.com
  cloudbuild.googleapis.com
  artifactregistry.googleapis.com
  firestore.googleapis.com
  identitytoolkit.googleapis.com
  iamcredentials.googleapis.com
  secretmanager.googleapis.com
  firebaserules.googleapis.com
)

ENABLED_APIS="$(gcloud services list --enabled --project="${PROJECT_ID}" --format='value(config.name)')"
MISSING_APIS=()
for API in "${REQUIRED_APIS[@]}"; do
  if ! echo "${ENABLED_APIS}" | grep -qx "${API}"; then
    MISSING_APIS+=("${API}")
  fi
done

if [[ "${#MISSING_APIS[@]}" -gt 0 ]]; then
  echo "Exact proposed API enablement changes in ${PROJECT_ID}:"
  for API in "${MISSING_APIS[@]}"; do
    echo "  + Enable API: ${API}"
  done
  require_operator_approval "APPROVE_API_ENABLEMENT" "Enable ${#MISSING_APIS[@]} missing required API(s) in ${PROJECT_ID}"
  gcloud services enable "${MISSING_APIS[@]}" --project="${PROJECT_ID}"
else
  echo "SKIP [Gate 1B.1]: All 8 required APIs are already enabled in ${PROJECT_ID}."
fi

ENABLED_APIS="$(gcloud services list --enabled --project="${PROJECT_ID}" --format='value(config.name)')"
for API in "${REQUIRED_APIS[@]}"; do
  echo "${ENABLED_APIS}" | grep -qx "${API}" || { echo "STOP: Required API '${API}' is still not enabled." >&2; exit 1; }
done
echo "PASS [Gate 1B.1]: All 8 required APIs verified enabled."
```

---

### Explicit Cloud Run Region Selection & Validation Gate (Read-Only)
```bash
# Re-check existing Cloud Run region now that run.googleapis.com is guaranteed enabled:
export EXISTING_RUN_REGION="$(gcloud run services list --project="${PROJECT_ID}" \
  --filter="metadata.name=${SERVICE_NAME}" --format='value(region)' | head -n 1)"

if [[ -n "${EXISTING_RUN_REGION}" ]]; then
  echo "Existing Cloud Run service '${SERVICE_NAME}' is in region: ${EXISTING_RUN_REGION}"
else
  echo "No existing Cloud Run service '${SERVICE_NAME}' found. Supported Cloud Run regions:"
  gcloud run regions list --project="${PROJECT_ID}" --format='value(locationId)'
fi

# Explicitly export your chosen supported Cloud Run region (never auto-derived from FIRESTORE_LOCATION):
# export REGION="<EXPLICIT_SUPPORTED_CLOUD_RUN_REGION>"

[[ -n "${REGION:-}" ]] || { echo "STOP: You must explicitly export REGION." >&2; exit 1; }

VALID_RUN_REGIONS="$(gcloud run regions list --project="${PROJECT_ID}" --format='value(locationId)')"
echo "${VALID_RUN_REGIONS}" | grep -qx "${REGION}" || {
  echo "STOP: '${REGION}' is NOT a supported Cloud Run region for ${PROJECT_ID}." >&2
  exit 1
}

if [[ -n "${EXISTING_RUN_REGION:-}" && "${REGION}" != "${EXISTING_RUN_REGION}" ]]; then
  echo "STOP: Existing Cloud Run service '${SERVICE_NAME}' is in '${EXISTING_RUN_REGION}', but REGION='${REGION}'." >&2
  echo "Preserve '${EXISTING_RUN_REGION}' to avoid deploying a duplicate service in a second region." >&2
  exit 1
fi

echo "PASS: Explicit Cloud Run REGION='${REGION}' validated (existing Firestore location='${FIRESTORE_LOCATION}', existing Cloud Run region='${EXISTING_RUN_REGION:-none}')."
```

---

### Gate 1B.2 — Runtime Service Account Creation & Least-Privilege IAM Changes (Explicit `NOT_FOUND`, Conditional IAM Guard & Full 3-Role Verification)
> **Required Cloud Run Runtime Service-Account Permissions (`gymflow-api-runner@gymflow-saas-prod.iam.gserviceaccount.com`):**
> - **`roles/firebaseauth.admin`** (project-scoped): Firebase Auth user lookup/provisioning, custom claim assignment (`role: 'SUPER_ADMIN'`), refresh-token revocation on logout/rotation, and read-only `listUsers(1)` health probe.
> - **`roles/datastore.user`** (project-scoped): Cloud Firestore reads/writes including shared lockout and session-revocation state (`systemConfig`).
> - **`roles/iam.serviceAccountTokenCreator`** (**self-scoped ONLY** on `gymflow-api-runner@gymflow-saas-prod.iam.gserviceaccount.com` to itself — never project-wide): grants `iam.serviceAccounts.signBlob` via `iamcredentials.googleapis.com` so Firebase Admin SDK `createCustomToken()` can sign Super Admin Firebase Custom Auth tokens using Cloud Run Application Default Credentials (ADC) with **zero** downloaded JSON private key files.
> - **`roles/secretmanager.secretAccessor`** (secret-scoped in Gate 1B.4 on `SUPER_ADMIN_PASSWORD_HASH`, `SESSION_SECRET`, `KIOSK_TOKEN_SECRET`): runtime Secret Manager mounting.
> - **Explicitly forbidden:** `roles/owner`, `roles/editor`, `roles/iam.securityAdmin`, project-wide `roles/iam.serviceAccountTokenCreator`, and any permission grant to `ais-sandbox@*`.

```bash
# 1. Fail-closed runtime SA existence check (create ONLY on explicit NOT_FOUND = exit 3)
SA_NEEDS_CREATE="false"
set +e
gcloud_probe_exists gcloud iam service-accounts describe "${SA_EMAIL}" --project="${PROJECT_ID}" --format='value(email)'
SA_PROBE_RC=$?
set -e
if [[ "${SA_PROBE_RC}" -eq 0 ]]; then
  echo "Runtime SA already exists: ${SA_EMAIL}"
elif [[ "${SA_PROBE_RC}" -eq 3 ]]; then
  SA_NEEDS_CREATE="true"
else
  exit "${SA_PROBE_RC}"
fi

# 2. Classify current project-level and SA-level IAM bindings (distinguishing UNCONDITIONAL, CONDITIONAL_ONLY, and MISSING)
PROJECT_IAM_JSON="$(gcloud projects get-iam-policy "${PROJECT_ID}" --format=json)"
SA_MEMBER="serviceAccount:${SA_EMAIL}"

FBA_CLASS="$(classify_iam_roles "${PROJECT_IAM_JSON}" "${SA_MEMBER}" "roles/firebaseauth.admin")"
DS_CLASS="$(classify_iam_roles "${PROJECT_IAM_JSON}" "${SA_MEMBER}" "roles/datastore.user")"
FBA_STATE="$(json_field "${FBA_CLASS}" "state")"
DS_STATE="$(json_field "${DS_CLASS}" "state")"

if [[ "${SA_NEEDS_CREATE}" == "true" ]]; then
  TOK_STATE="MISSING"
  TOK_CLASS='{"state":"MISSING","unconditionalRoles":[],"conditionalBindings":[]}'
else
  SA_IAM_JSON="$(gcloud iam service-accounts get-iam-policy "${SA_EMAIL}" --project="${PROJECT_ID}" --format=json)"
  TOK_CLASS="$(classify_iam_roles "${SA_IAM_JSON}" "${SA_MEMBER}" "roles/iam.serviceAccountTokenCreator")"
  TOK_STATE="$(json_field "${TOK_CLASS}" "state")"
fi

# 3. Conditional IAM safety guard: NEVER automatically add an unconditional binding when a conditional binding exists!
CONDITIONAL_REVIEW_ITEMS=()
if [[ "${FBA_STATE}" == "CONDITIONAL_ONLY" ]]; then
  CONDITIONAL_REVIEW_ITEMS+=("project:${PROJECT_ID} -> roles/firebaseauth.admin: $(json_field "${FBA_CLASS}" "conditionalBindings")")
fi
if [[ "${DS_STATE}" == "CONDITIONAL_ONLY" ]]; then
  CONDITIONAL_REVIEW_ITEMS+=("project:${PROJECT_ID} -> roles/datastore.user: $(json_field "${DS_CLASS}" "conditionalBindings")")
fi
if [[ "${TOK_STATE}" == "CONDITIONAL_ONLY" ]]; then
  CONDITIONAL_REVIEW_ITEMS+=("self-SA:${SA_EMAIL} -> roles/iam.serviceAccountTokenCreator: $(json_field "${TOK_CLASS}" "conditionalBindings")")
fi

if [[ "${#CONDITIONAL_REVIEW_ITEMS[@]}" -gt 0 ]]; then
  echo "STOP [MANUAL REVIEW REQUIRED — CONDITIONAL IAM DETECTED]:" >&2
  echo "Existing conditional binding(s) were found on required runtime role(s) for ${SA_EMAIL}:" >&2
  for ITEM in "${CONDITIONAL_REVIEW_ITEMS[@]}"; do
    echo "  ! ${ITEM}" >&2
  done
  echo "Refusing to automatically add unconditional bindings. Review whether each existing condition intentionally restricts or satisfies runtime access before proceeding." >&2
  exit 1
fi

# 4. Print exact proposed changes (ONLY genuinely MISSING items) and prompt if non-empty
NEED_FIREBASEAUTH_ADMIN="false"
NEED_DATASTORE_USER="false"
NEED_SELF_TOKEN_CREATOR="false"
[[ "${FBA_STATE}" == "MISSING" ]] && NEED_FIREBASEAUTH_ADMIN="true"
[[ "${DS_STATE}" == "MISSING" ]] && NEED_DATASTORE_USER="true"
[[ "${TOK_STATE}" == "MISSING" ]] && NEED_SELF_TOKEN_CREATOR="true"

PROPOSED_RUNTIME_CHANGES=()
[[ "${SA_NEEDS_CREATE}" == "true" ]] && PROPOSED_RUNTIME_CHANGES+=("+ Create runtime service account: ${SA_EMAIL} (display-name='GymFlow Cloud Run Production Runtime')")
[[ "${NEED_FIREBASEAUTH_ADMIN}" == "true" ]] && PROPOSED_RUNTIME_CHANGES+=("+ Bind project role roles/firebaseauth.admin (condition=None) to ${SA_MEMBER}")
[[ "${NEED_DATASTORE_USER}" == "true" ]] && PROPOSED_RUNTIME_CHANGES+=("+ Bind project role roles/datastore.user (condition=None) to ${SA_MEMBER}")
[[ "${NEED_SELF_TOKEN_CREATOR}" == "true" ]] && PROPOSED_RUNTIME_CHANGES+=("+ Bind SA-scoped role roles/iam.serviceAccountTokenCreator (condition=None) on ${SA_EMAIL} to ${SA_MEMBER} ONLY")

if [[ "${#PROPOSED_RUNTIME_CHANGES[@]}" -gt 0 ]]; then
  echo "Exact proposed runtime service account & IAM changes in ${PROJECT_ID}:"
  for ITEM in "${PROPOSED_RUNTIME_CHANGES[@]}"; do
    echo "  ${ITEM}"
  done
  require_operator_approval "APPROVE_RUNTIME_SA_IAM" "Apply ${#PROPOSED_RUNTIME_CHANGES[@]} runtime service-account / IAM change(s) for ${SA_EMAIL}"

  if [[ "${SA_NEEDS_CREATE}" == "true" ]]; then
    gcloud iam service-accounts create "${SA_NAME}" \
      --display-name="GymFlow Cloud Run Production Runtime" \
      --project="${PROJECT_ID}"
  fi
  if [[ "${NEED_FIREBASEAUTH_ADMIN}" == "true" ]]; then
    gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
      --member="${SA_MEMBER}" \
      --role="roles/firebaseauth.admin" \
      --condition=None
  fi
  if [[ "${NEED_DATASTORE_USER}" == "true" ]]; then
    gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
      --member="${SA_MEMBER}" \
      --role="roles/datastore.user" \
      --condition=None
  fi
  if [[ "${NEED_SELF_TOKEN_CREATOR}" == "true" ]]; then
    gcloud iam service-accounts add-iam-policy-binding "${SA_EMAIL}" \
      --member="${SA_MEMBER}" \
      --role="roles/iam.serviceAccountTokenCreator" \
      --condition=None \
      --project="${PROJECT_ID}"
  fi
else
  echo "SKIP [Gate 1B.2]: Runtime SA ${SA_EMAIL} and all 3 required unconditional bindings are already present."
fi

# 5. Mandatory Post-Change Runtime IAM Verification (all 3 roles, conditions, broader-role reporting & effective-privilege disclosure)
SA_DISABLED="$(gcloud iam service-accounts describe "${SA_EMAIL}" --project="${PROJECT_ID}" --format='value(disabled)')"
[[ "${SA_DISABLED}" != "True" && "${SA_DISABLED}" != "true" ]] || { echo "STOP: Runtime SA ${SA_EMAIL} is disabled." >&2; exit 1; }

PROJECT_IAM_JSON="$(gcloud projects get-iam-policy "${PROJECT_ID}" --format=json)"
SA_IAM_JSON="$(gcloud iam service-accounts get-iam-policy "${SA_EMAIL}" --project="${PROJECT_ID}" --format=json)"

echo "=== Runtime IAM Policy Audit for ${SA_EMAIL} (Direct Project & SA Resource Policies + Conditions) ==="
PROJECT_IAM_JSON="${PROJECT_IAM_JSON}" SA_IAM_JSON="${SA_IAM_JSON}" SA_EMAIL="${SA_EMAIL}" node -e '
  const member = "serviceAccount:" + process.env.SA_EMAIL;
  const projPolicy = JSON.parse(process.env.PROJECT_IAM_JSON);
  const saPolicy = JSON.parse(process.env.SA_IAM_JSON);

  const projBindings = (projPolicy.bindings || []).filter((b) => Array.isArray(b.members) && b.members.includes(member));
  const saBindings = (saPolicy.bindings || []).filter((b) => Array.isArray(b.members) && b.members.includes(member));

  console.log("Direct project-level bindings for " + member + ":");
  if (projBindings.length === 0) console.log("  (none)");
  for (const b of projBindings) {
    const cond = b.condition && b.condition.expression ? "condition=" + JSON.stringify(b.condition) : "condition=None";
    console.log("  - " + b.role + " (" + cond + ")");
  }

  console.log("Service-account-level bindings on " + process.env.SA_EMAIL + " (all principals):");
  const allSaBindings = saPolicy.bindings || [];
  if (allSaBindings.length === 0) console.log("  (none)");
  for (const b of allSaBindings) {
    const cond = b.condition && b.condition.expression ? "condition=" + JSON.stringify(b.condition) : "condition=None";
    console.log("  - " + b.role + " -> [" + (b.members || []).join(", ") + "] (" + cond + ")");
  }

  const hasUncond = (list, role) => list.some((b) => b.role === role && (!b.condition || !b.condition.expression));
  const missing = [];
  if (!hasUncond(projBindings, "roles/firebaseauth.admin")) missing.push("project:roles/firebaseauth.admin (unconditional)");
  if (!hasUncond(projBindings, "roles/datastore.user")) missing.push("project:roles/datastore.user (unconditional)");
  if (!hasUncond(saBindings, "roles/iam.serviceAccountTokenCreator")) missing.push("self-SA:roles/iam.serviceAccountTokenCreator (unconditional on " + process.env.SA_EMAIL + ")");
  if (missing.length > 0) {
    console.error("STOP: Missing required verified runtime IAM role(s): " + missing.join(", "));
    process.exit(1);
  }

  // Stop on critically over-broad or improperly project-scoped roles (never auto-removes existing bindings)
  const criticalBroadRoles = ["roles/owner", "roles/editor", "roles/iam.securityAdmin", "roles/iam.serviceAccountTokenCreator"];
  const foundCritical = projBindings.filter((b) => criticalBroadRoles.includes(b.role));
  if (foundCritical.length > 0) {
    console.error("STOP [LEAST-PRIVILEGE VIOLATION]: Over-broad or improperly project-scoped role(s) detected on " + member + ": " + foundCritical.map((b) => b.role).join(", "));
    console.error("Existing bindings were NOT automatically removed. Manually review and remediate before proceeding.");
    process.exit(1);
  }

  // Separately report any additional unexpected direct project roles beyond the 2 expected project roles
  const expectedProjRoles = new Set(["roles/firebaseauth.admin", "roles/datastore.user"]);
  const extraProjRoles = projBindings.filter((b) => !expectedProjRoles.has(b.role));
  if (extraProjRoles.length > 0) {
    console.log("WARNING [LEAST-PRIVILEGE REVIEW — NOT AUTO-REMOVED]: Additional direct project role(s) exist on " + member + ":");
    for (const b of extraProjRoles) {
      const cond = b.condition && b.condition.expression ? "condition=" + JSON.stringify(b.condition) : "condition=None";
      console.log("  ! " + b.role + " (" + cond + ")");
    }
    console.log("Functional permission sufficiency: YES (required 3 runtime roles verified).");
    console.log("Least-privilege compliance (direct project scope): NON_COMPLIANT / REQUIRES MANUAL REVIEW due to extra direct role(s) above.");
  } else {
    console.log("Functional permission sufficiency: YES (required 3 runtime roles verified).");
    console.log("Direct project/SA-level binding check: ONLY the 3 required runtime roles found (see effective-privilege disclosure below).");
  }
'

# Attempt read-only ancestor IAM inspection (folder/org policies) if operator has org/folder IAM read permission
set +e
ANCESTOR_IAM_OUT="$(gcloud projects get-ancestors-iam-policy "${PROJECT_ID}" --format=json 2>&1)"
ANCESTOR_IAM_RC=$?
set -e
if [[ "${ANCESTOR_IAM_RC}" -eq 0 ]]; then
  ANCESTOR_IAM_OUT="${ANCESTOR_IAM_OUT}" SA_EMAIL="${SA_EMAIL}" node -e '
    const member = "serviceAccount:" + process.env.SA_EMAIL;
    const entries = JSON.parse(process.env.ANCESTOR_IAM_OUT);
    const inherited = [];
    for (const entry of (Array.isArray(entries) ? entries : [])) {
      const scope = (entry.type || "ancestor") + ":" + (entry.id || "unknown");
      if (entry.type === "project") continue;
      for (const b of ((entry.policy && entry.policy.bindings) || [])) {
        if (Array.isArray(b.members) && b.members.includes(member)) {
          const cond = b.condition && b.condition.expression ? "condition=" + JSON.stringify(b.condition) : "condition=None";
          inherited.push(scope + " -> " + b.role + " (" + cond + ")");
        }
      }
    }
    if (inherited.length > 0) {
      console.log("WARNING [INHERITED IAM]: Folder/organization IAM bindings directly referencing " + member + ":");
      for (const line of inherited) console.log("  ! " + line);
    } else {
      console.log("Inherited folder/organization IAM check: no direct bindings referencing " + member + ".");
    }
  '
else
  echo "NOTE [UNRESOLVED EFFECTIVE-PRIVILEGE LIMITATION]: Unable to inspect ancestor folder/organization IAM policies (exit=${ANCESTOR_IAM_RC})."
fi
echo "NOTE [EFFECTIVE PRIVILEGE DISCLOSURE]: Direct project-level and SA-level bindings verify the 3 required runtime roles and absence of direct broad project roles, but CANNOT alone guarantee effective least privilege across inherited org/folder policies, Google Groups, IAM Deny policies, or other resource-level policies (Secret Manager, Storage, Cloud Run)."
echo "PASS [Gate 1B.2]: Runtime SA (${SA_EMAIL}) required 3-role verification completed."
```

---

### Gate 1B.3 — Artifact Registry Repository Creation (Explicit `NOT_FOUND` Only)
```bash
set +e
gcloud_probe_exists gcloud artifacts repositories describe "${AR_REPO}" --location="${REGION}" --project="${PROJECT_ID}" --format='value(name)'
AR_PROBE_RC=$?
set -e

if [[ "${AR_PROBE_RC}" -eq 0 ]]; then
  echo "SKIP [Gate 1B.3]: Artifact Registry Docker repository '${AR_REPO}' already exists in '${REGION}' (${GCLOUD_PROBE_OUT})."
elif [[ "${AR_PROBE_RC}" -eq 3 ]]; then
  echo "Exact proposed Artifact Registry change in ${PROJECT_ID}:"
  echo "  + Create Docker Artifact Registry repository '${AR_REPO}' in location '${REGION}'"
  require_operator_approval "APPROVE_ARTIFACT_REGISTRY" "Create Artifact Registry Docker repository '${AR_REPO}' in '${REGION}'"
  gcloud artifacts repositories create "${AR_REPO}" \
    --repository-format=docker \
    --location="${REGION}" \
    --project="${PROJECT_ID}"
else
  exit "${AR_PROBE_RC}"
fi

# Verify repository exists and is Docker format (fail-closed)
AR_FMT="$(gcloud artifacts repositories describe "${AR_REPO}" --location="${REGION}" --project="${PROJECT_ID}" --format='value(format)')"
[[ "${AR_FMT}" == "DOCKER" ]] || { echo "STOP: Artifact Registry repo '${AR_REPO}' in '${REGION}' has format '${AR_FMT}', expected 'DOCKER'." >&2; exit 1; }
echo "PASS [Gate 1B.3]: Artifact Registry Docker repo '${AR_REPO}' verified in '${REGION}'."
```

---

### Gate 1B.3b — Cloud Build Execution Identity, Submitter Identity, Staging Bucket Audit & Least-Privilege Build IAM
> **Resource Identity Separation:** `source.storageSource.bucket` from recent Cloud Build history is reported strictly as **`SOURCE_ARCHIVE_BUCKET`**, and `logsBucket` is reported separately as **`LOGS_BUCKET`**. Neither is treated as proof of the upcoming **`STAGING_BUCKET`** used by Stage 3.0 `gcloud builds submit`. Permissions are **never** granted to an unverified bucket.
> **Per-Principal Stage 3.0 Permission Scope (Audited Against `cloudbuild.yaml`):**
> - **Source staging archive upload (`SUBMITTER_MEMBER` running `gcloud builds submit`):** requires write-capable object access (`storage.objects.create`, `storage.objects.get`, `storage.objects.list`, `storage.objects.delete`) on `${STAGING_BUCKET}` → narrowest standard bucket-scoped role: **`roles/storage.objectUser`**. **`roles/storage.objectViewer` is NOT sufficient for source uploads.**
> - **Staged source archive read/unpack (`BUILD_SA_MEMBER` executing `cloudbuild.yaml`):** GymFlow's `cloudbuild.yaml` runs `docker build` and pushes to Artifact Registry without uploading build artifacts or logs to `${STAGING_BUCKET}`; therefore, when `BUILD_SA_MEMBER != SUBMITTER_MEMBER`, the Build SA requires **read-only** object access on `${STAGING_BUCKET}` → narrowest standard bucket-scoped role: **`roles/storage.objectViewer`** (never automatically granted write-capable `roles/storage.objectUser`). When `BUILD_SA_MEMBER == SUBMITTER_MEMBER`, the single combined principal requires bucket-scoped **`roles/storage.objectUser`**.
> - **Container image push (`BUILD_SA_MEMBER`):** repository-scoped **`roles/artifactregistry.writer`** on `${AR_REPO}` in `${REGION}`.
> - **Build logging (`BUILD_SA_MEMBER`):** project-scoped **`roles/logging.logWriter`** (when `cloudbuild.yaml` does not override `logsBucket`).
> **Broad Role Separation & Acceptance Gate:** Existing broad roles (e.g. `roles/cloudbuild.builds.builder`, `roles/artifactregistry.admin`, `roles/artifactregistry.repoAdmin`, `roles/logging.admin`, `roles/storage.admin`, `roles/storage.objectAdmin`, `roles/storage.legacyBucketOwner`, `roles/editor`, `roles/owner`, or write-capable `roles/storage.objectUser` on a separate Build SA) are reported separately as **`FUNCTIONAL_SUFFICIENCY=PASS | LEAST_PRIVILEGE_COMPLIANCE=NON_COMPLIANT`**, are **never** reported as a clean least-privilege `PASS`, are **never** automatically removed, and require explicit operator acceptance (`ACCEPT_BROAD_CLOUD_BUILD_IAM_RISK`) before continuing.

```bash
# ==============================================================================
# 1. Resolve Upcoming Stage 3.0 Cloud Build Execution Identity (BUILD_SA_EMAIL)
#    Precedence:
#      a) Explicit Stage 3.0 override: CLOUDBUILD_SERVICE_ACCOUNT (--service-account=...)
#      b) Explicit cloudbuild.yaml serviceAccount:
#      c) Cloud Build regional default for BUILD_REGION
#    Recent build history is supporting evidence ONLY (not an unconditional failure).
# ==============================================================================
CB_YAML_SA_RAW="$(awk '/^[[:space:]]*serviceAccount:[[:space:]]*/ {print $2; exit}' cloudbuild.yaml | tr -d "\"'")"
CB_YAML_LOGS_BUCKET="$(awk '/^[[:space:]]*logsBucket:[[:space:]]*/ {print $2; exit}' cloudbuild.yaml | tr -d "\"'")"
CB_YAML_LOGS_BEHAVIOR="$(awk '/^[[:space:]]*defaultLogsBucketBehavior:[[:space:]]*/ {print $2; exit}' cloudbuild.yaml | tr -d "\"'")"

set +e
CB_CONFIGURED_REGION="$(gcloud config get-value builds/region 2>/dev/null)"
CB_CFG_RC=$?
set -e
if [[ "${CB_CFG_RC}" -ne 0 ]]; then
  echo "STOP [UNVERIFIED]: Unable to read gcloud builds/region configuration (exit=${CB_CFG_RC})." >&2
  exit 1
fi
[[ "${CB_CONFIGURED_REGION}" == "(unset)" ]] && CB_CONFIGURED_REGION=""
export BUILD_REGION="${STAGE3_BUILD_REGION:-${CB_CONFIGURED_REGION:-global}}"

CB_OVERRIDE_SA_EMAIL=""
if [[ -n "${CLOUDBUILD_SERVICE_ACCOUNT:-}" ]]; then
  CB_OVERRIDE_SA_EMAIL="$(printf '%s\n' "${CLOUDBUILD_SERVICE_ACCOUNT}" | sed 's#.*/##')"
fi
CB_YAML_SA_EMAIL=""
if [[ -n "${CB_YAML_SA_RAW}" ]]; then
  CB_YAML_SA_EMAIL="$(printf '%s\n' "${CB_YAML_SA_RAW}" | sed 's#.*/##')"
fi

echo "Cloud Build submission configuration audit (for upcoming Stage 3.0 gcloud builds submit):"
echo "  - Resolved BUILD_REGION:               ${BUILD_REGION}"
echo "  - Stage 3.0 override serviceAccount:   ${CB_OVERRIDE_SA_EMAIL:-<unset>}"
echo "  - cloudbuild.yaml serviceAccount:      ${CB_YAML_SA_EMAIL:-<unset — uses project default for ${BUILD_REGION}>}"
echo "  - cloudbuild.yaml logsBucket:          ${CB_YAML_LOGS_BUCKET:-<unset>}"
echo "  - cloudbuild.yaml logsBucketBehavior:  ${CB_YAML_LOGS_BEHAVIOR:-<unset>}"

if [[ -n "${CB_OVERRIDE_SA_EMAIL}" && -n "${CB_YAML_SA_EMAIL}" && "${CB_OVERRIDE_SA_EMAIL}" != "${CB_YAML_SA_EMAIL}" ]]; then
  echo "STOP [UNVERIFIED — CONFLICTING BUILD IDENTITY]:" >&2
  echo "  CLOUDBUILD_SERVICE_ACCOUNT (${CB_OVERRIDE_SA_EMAIL}) conflicts with cloudbuild.yaml serviceAccount (${CB_YAML_SA_EMAIL})." >&2
  echo "Reconcile the Stage 3.0 override and cloudbuild.yaml before proceeding." >&2
  exit 1
fi

export BUILD_SA_EMAIL=""
export BUILD_SA_RESOLUTION_SOURCE=""
if [[ -n "${CB_OVERRIDE_SA_EMAIL}" ]]; then
  BUILD_SA_EMAIL="${CB_OVERRIDE_SA_EMAIL}"
  BUILD_SA_RESOLUTION_SOURCE="stage3-cli-override"
elif [[ -n "${CB_YAML_SA_EMAIL}" ]]; then
  BUILD_SA_EMAIL="${CB_YAML_SA_EMAIL}"
  BUILD_SA_RESOLUTION_SOURCE="cloudbuild.yaml"
else
  set +e
  CB_ERR_FILE="$(mktemp)"
  CB_DEFAULT_SA_RAW="$(gcloud builds get-default-service-account --project="${PROJECT_ID}" --region="${BUILD_REGION}" --format="value(serviceAccountEmail)" 2>"${CB_ERR_FILE}")"
  CB_DEFAULT_RC=$?
  set -e
  CB_DEFAULT_ERR="$(cat "${CB_ERR_FILE}")"
  rm -f "${CB_ERR_FILE}"

  if [[ "${CB_DEFAULT_RC}" -ne 0 || -z "${CB_DEFAULT_SA_RAW}" ]]; then
    echo "STOP [UNVERIFIED]: Upcoming Cloud Build execution identity could not be established from Cloud Build API (region=${BUILD_REGION}, exit=${CB_DEFAULT_RC})." >&2
    [[ -n "${CB_DEFAULT_ERR}" ]] && echo "${CB_DEFAULT_ERR}" >&2
    echo "Do NOT assume a candidate service account. Resolve the active Cloud Build identity (or export CLOUDBUILD_SERVICE_ACCOUNT matching Stage 3.0 --service-account) before provisioning." >&2
    exit 1
  fi
  echo "  - Cloud Build API defaultServiceAccount (${BUILD_REGION}): ${CB_DEFAULT_SA_RAW}"
  BUILD_SA_EMAIL="$(printf '%s\n' "${CB_DEFAULT_SA_RAW}" | sed 's#.*/##')"
  BUILD_SA_RESOLUTION_SOURCE="regional-default(${BUILD_REGION})"
fi

if [[ ! "${BUILD_SA_EMAIL}" =~ ^[^[:space:]@]+@[^[:space:]@]+\.gserviceaccount\.com$ ]]; then
  echo "STOP [UNVERIFIED]: Resolved upcoming Cloud Build identity '${BUILD_SA_EMAIL}' is not a valid service account email." >&2
  exit 1
fi
if [[ "${BUILD_SA_EMAIL}" == *"ais-sandbox@"* ]]; then
  echo "STOP [UNVERIFIED]: Preview sandbox service account is strictly forbidden as Cloud Build identity." >&2
  exit 1
fi

# Verify the resolved upcoming Cloud Build service account exists and is enabled (fail-closed)
set +e
gcloud_probe_exists gcloud iam service-accounts describe "${BUILD_SA_EMAIL}" --project="${PROJECT_ID}" --format='value(disabled)'
CB_SA_RC=$?
set -e
if [[ "${CB_SA_RC}" -eq 3 ]]; then
  echo "STOP [UNVERIFIED]: Resolved Cloud Build service account '${BUILD_SA_EMAIL}' returned NOT_FOUND in ${PROJECT_ID}." >&2
  exit 1
elif [[ "${CB_SA_RC}" -ne 0 ]]; then
  exit "${CB_SA_RC}"
fi
if [[ "${GCLOUD_PROBE_OUT}" == "True" || "${GCLOUD_PROBE_OUT}" == "true" ]]; then
  echo "STOP [UNVERIFIED]: Resolved Cloud Build service account '${BUILD_SA_EMAIL}' is DISABLED." >&2
  exit 1
fi
echo "VERIFIED upcoming Cloud Build execution identity: ${BUILD_SA_EMAIL} (source=${BUILD_SA_RESOLUTION_SOURCE})"

# ==============================================================================
# 2. Resolve Actual Stage 3.0 Submitter Identity (SUBMITTER_EMAIL / SUBMITTER_MEMBER)
#    Inspects impersonation config, env overrides, credential files, and active
#    gcloud auth state — NEVER automatically assumes ACTIVE_ACCOUNT.
# ==============================================================================
if [[ -n "${CLOUDSDK_AUTH_ACCESS_TOKEN_FILE:-}" ]]; then
  echo "STOP [UNVERIFIED — AMBIGUOUS SUBMITTER IDENTITY]: CLOUDSDK_AUTH_ACCESS_TOKEN_FILE is set; opaque access token identity cannot be reliably mapped to an IAM principal." >&2
  exit 1
fi

set +e
GCLOUD_IMPERSONATE_RAW="$(gcloud config get-value auth/impersonate_service_account 2>/dev/null)"
GCLOUD_IMP_RC=$?
set -e
if [[ "${GCLOUD_IMP_RC}" -ne 0 ]]; then
  echo "STOP [UNVERIFIED]: Unable to inspect gcloud auth/impersonate_service_account (exit=${GCLOUD_IMP_RC})." >&2
  exit 1
fi
[[ "${GCLOUD_IMPERSONATE_RAW}" == "(unset)" ]] && GCLOUD_IMPERSONATE_RAW=""

ENV_IMPERSONATE_RAW="${CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT:-}"
CLI_IMPERSONATE_RAW="${STAGE3_IMPERSONATE_SERVICE_ACCOUNT:-}"

IMPERSONATION_CANDIDATES=()
[[ -n "${CLI_IMPERSONATE_RAW}" ]] && IMPERSONATION_CANDIDATES+=("${CLI_IMPERSONATE_RAW}")
[[ -n "${ENV_IMPERSONATE_RAW}" ]] && IMPERSONATION_CANDIDATES+=("${ENV_IMPERSONATE_RAW}")
[[ -n "${GCLOUD_IMPERSONATE_RAW}" ]] && IMPERSONATION_CANDIDATES+=("${GCLOUD_IMPERSONATE_RAW}")

RESOLVED_IMPERSONATE=""
for CAND in "${IMPERSONATION_CANDIDATES[@]}"; do
  if [[ -z "${RESOLVED_IMPERSONATE}" ]]; then
    RESOLVED_IMPERSONATE="${CAND}"
  elif [[ "${CAND}" != "${RESOLVED_IMPERSONATE}" ]]; then
    echo "STOP [UNVERIFIED — AMBIGUOUS SUBMITTER IDENTITY]: Conflicting impersonation settings detected:" >&2
    echo "  STAGE3_IMPERSONATE_SERVICE_ACCOUNT=${CLI_IMPERSONATE_RAW:-<unset>}" >&2
    echo "  CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT=${ENV_IMPERSONATE_RAW:-<unset>}" >&2
    echo "  gcloud auth/impersonate_service_account=${GCLOUD_IMPERSONATE_RAW:-<unset>}" >&2
    exit 1
  fi
done

export SUBMITTER_EMAIL=""
export SUBMITTER_MEMBER=""
export SUBMITTER_RESOLUTION_SOURCE=""

if [[ -n "${RESOLVED_IMPERSONATE}" ]]; then
  if [[ "${RESOLVED_IMPERSONATE}" == *","* ]]; then
    echo "STOP [UNVERIFIED — MULTI-HOP IMPERSONATION CHAIN]: Impersonation chain '${RESOLVED_IMPERSONATE}' requires manual identity verification before modifying bucket IAM." >&2
    exit 1
  fi
  if [[ ! "${RESOLVED_IMPERSONATE}" =~ ^[^[:space:]@]+@[^[:space:]@]+\.gserviceaccount\.com$ ]]; then
    echo "STOP [UNVERIFIED — INVALID IMPERSONATED SA]: '${RESOLVED_IMPERSONATE}' is not a valid service account email." >&2
    exit 1
  fi
  set +e
  gcloud_probe_exists gcloud iam service-accounts describe "${RESOLVED_IMPERSONATE}" --project="${PROJECT_ID}" --format='value(disabled)'
  IMP_SA_RC=$?
  set -e
  if [[ "${IMP_SA_RC}" -eq 3 ]]; then
    echo "STOP [UNVERIFIED]: Impersonated submitter service account '${RESOLVED_IMPERSONATE}' returned NOT_FOUND in ${PROJECT_ID}." >&2
    exit 1
  elif [[ "${IMP_SA_RC}" -ne 0 ]]; then
    exit "${IMP_SA_RC}"
  fi
  if [[ "${GCLOUD_PROBE_OUT}" == "True" || "${GCLOUD_PROBE_OUT}" == "true" ]]; then
    echo "STOP [UNVERIFIED]: Impersonated submitter service account '${RESOLVED_IMPERSONATE}' is DISABLED." >&2
    exit 1
  fi
  SUBMITTER_EMAIL="${RESOLVED_IMPERSONATE}"
  SUBMITTER_MEMBER="serviceAccount:${SUBMITTER_EMAIL}"
  SUBMITTER_RESOLUTION_SOURCE="impersonated-service-account"
else
  ACTIVE_AUTH_LIST="$(gcloud auth list --filter='status:ACTIVE' --format='value(account)')"
  ACTIVE_AUTH_COUNT="$(printf '%s\n' "${ACTIVE_AUTH_LIST}" | sed '/^[[:space:]]*$/d' | wc -l | tr -d ' ')"
  if [[ "${ACTIVE_AUTH_COUNT}" -ne 1 ]]; then
    echo "STOP [UNVERIFIED — AMBIGUOUS SUBMITTER IDENTITY]: Expected exactly 1 ACTIVE gcloud account, found ${ACTIVE_AUTH_COUNT}." >&2
    exit 1
  fi
  VERIFIED_ACTIVE_AUTH="$(printf '%s\n' "${ACTIVE_AUTH_LIST}" | sed '/^[[:space:]]*$/d' | head -n 1)"

  if [[ -n "${ACTIVE_ACCOUNT:-}" && "${VERIFIED_ACTIVE_AUTH}" != "${ACTIVE_ACCOUNT}" ]]; then
    echo "STOP [UNVERIFIED — AMBIGUOUS SUBMITTER IDENTITY]: ACTIVE_ACCOUNT ('${ACTIVE_ACCOUNT}') does not match live gcloud active auth ('${VERIFIED_ACTIVE_AUTH}')." >&2
    exit 1
  fi

  if [[ -n "${GOOGLE_APPLICATION_CREDENTIALS:-}" ]]; then
    if [[ ! -r "${GOOGLE_APPLICATION_CREDENTIALS}" ]]; then
      echo "STOP [UNVERIFIED — AMBIGUOUS SUBMITTER IDENTITY]: GOOGLE_APPLICATION_CREDENTIALS is set but unreadable." >&2
      exit 1
    fi
    GAC_CLIENT_EMAIL="$(GAC_PATH="${GOOGLE_APPLICATION_CREDENTIALS}" node -e '
      const fs = require("fs");
      const raw = JSON.parse(fs.readFileSync(process.env.GAC_PATH, "utf8"));
      console.log(typeof raw.client_email === "string" ? raw.client_email.trim() : "");
    ')"
    if [[ -z "${GAC_CLIENT_EMAIL}" || "${GAC_CLIENT_EMAIL}" != "${VERIFIED_ACTIVE_AUTH}" ]]; then
      echo "STOP [UNVERIFIED — AMBIGUOUS SUBMITTER IDENTITY]: GOOGLE_APPLICATION_CREDENTIALS identity ('${GAC_CLIENT_EMAIL:-<non-SA/unset>}') differs from active gcloud auth ('${VERIFIED_ACTIVE_AUTH}'). Unset GOOGLE_APPLICATION_CREDENTIALS or align credentials before running Stage 3.0." >&2
      exit 1
    fi
  fi

  SUBMITTER_EMAIL="${VERIFIED_ACTIVE_AUTH}"
  if [[ "${SUBMITTER_EMAIL}" == *".gserviceaccount.com" ]]; then
    SUBMITTER_MEMBER="serviceAccount:${SUBMITTER_EMAIL}"
  else
    SUBMITTER_MEMBER="user:${SUBMITTER_EMAIL}"
  fi
  SUBMITTER_RESOLUTION_SOURCE="direct-active-gcloud-auth"
fi

if [[ "${SUBMITTER_EMAIL}" == *"ais-sandbox@"* ]]; then
  echo "STOP [UNVERIFIED]: Preview sandbox service account is strictly forbidden as build submitter." >&2
  exit 1
fi
echo "VERIFIED actual Stage 3.0 submitter identity: ${SUBMITTER_MEMBER} (source=${SUBMITTER_RESOLUTION_SOURCE})"

# ==============================================================================
# 3. Inspect Recent Build History as Supporting Evidence ONLY & Separate Resource Identities
#    - source.storageSource.bucket -> reported strictly as SOURCE_ARCHIVE_BUCKET
#    - logsBucket                  -> reported separately as LOGS_BUCKET
#    - historical serviceAccount   -> supporting evidence only (non-fatal warning if different)
# ==============================================================================
RECENT_BUILDS_JSON="$(gcloud builds list --project="${PROJECT_ID}" --region="${BUILD_REGION}" --limit=5 --format=json)"
RECENT_AUDIT="$(RECENT_BUILDS_JSON="${RECENT_BUILDS_JSON}" BUILD_SA_EMAIL="${BUILD_SA_EMAIL}" node -e '
  const builds = JSON.parse(process.env.RECENT_BUILDS_JSON || "[]");
  const expectedSa = process.env.BUILD_SA_EMAIL;
  const historicalBuildSas = new Set();
  const sourceArchiveBuckets = new Set();
  const logsBuckets = new Set();

  for (const b of (Array.isArray(builds) ? builds : [])) {
    if (b.serviceAccount) {
      historicalBuildSas.add(String(b.serviceAccount).split("/").pop());
    }
    const srcBucket = b.source && b.source.storageSource && b.source.storageSource.bucket;
    if (srcBucket) {
      sourceArchiveBuckets.add("gs://" + String(srcBucket).replace(/^gs:\/\//, ""));
    }
    if (b.logsBucket) {
      logsBuckets.add(String(b.logsBucket));
    }
  }

  const historicalSaDifferences = Array.from(historicalBuildSas).filter((sa) => sa !== expectedSa);
  console.log(JSON.stringify({
    buildCount: Array.isArray(builds) ? builds.length : 0,
    historicalBuildSas: Array.from(historicalBuildSas),
    historicalSaDifferences,
    sourceArchiveBuckets: Array.from(sourceArchiveBuckets),
    logsBuckets: Array.from(logsBuckets),
  }));
')"

SOURCE_ARCHIVE_BUCKET="$(json_field "${RECENT_AUDIT}" "sourceArchiveBuckets")"
LOGS_BUCKET="$(json_field "${RECENT_AUDIT}" "logsBuckets")"
HIST_BUILD_SAS="$(json_field "${RECENT_AUDIT}" "historicalBuildSas")"
HIST_SA_DIFFS="$(json_field "${RECENT_AUDIT}" "historicalSaDifferences")"

echo "Recent Cloud Build history supporting evidence (${BUILD_REGION}, limit=5):"
echo "  - Historical build SAs:            ${HIST_BUILD_SAS:-<none found>}"
echo "  - SOURCE_ARCHIVE_BUCKET (history): ${SOURCE_ARCHIVE_BUCKET:-<none found>}  [source.storageSource.bucket — NOT treated as staging bucket]"
echo "  - LOGS_BUCKET (history):           ${LOGS_BUCKET:-<none found>}"

if [[ -n "${HIST_SA_DIFFS}" ]]; then
  echo "NOTE [SUPPORTING EVIDENCE DIFFERENCE — NON-FATAL]:"
  echo "  Upcoming Stage 3.0 build identity (${BUILD_SA_EMAIL}, source=${BUILD_SA_RESOLUTION_SOURCE}) differs from historical build SA(s) in ${BUILD_REGION}: ${HIST_SA_DIFFS}."
  echo "  Confirm this reflects your intended Stage 3.0 submission configuration (e.g., updated regional default or explicit --service-account)."
fi

# ==============================================================================
# 4. Independently Establish & Verify the Actual Stage 3.0 STAGING_BUCKET
#    - NEVER misidentify SOURCE_ARCHIVE_BUCKET or LOGS_BUCKET as STAGING_BUCKET
#    - NEVER guess a conventional bucket name (e.g. gs://${PROJECT_ID}_cloudbuild)
#    - NEVER grant permissions to an unverified bucket
# ==============================================================================
STAGING_INPUT_RAW="${CLOUDBUILD_STAGING_BUCKET:-${STAGE3_GCS_SOURCE_STAGING_DIR:-}}"
if [[ -z "${STAGING_INPUT_RAW}" ]]; then
  echo "STOP [UNVERIFIED — STAGING BUCKET NOT INDEPENDENTLY ESTABLISHED]:" >&2
  echo "  Neither CLOUDBUILD_STAGING_BUCKET nor STAGE3_GCS_SOURCE_STAGING_DIR is set." >&2
  echo "  Historical SOURCE_ARCHIVE_BUCKET (${SOURCE_ARCHIVE_BUCKET:-<none>}) and LOGS_BUCKET (${LOGS_BUCKET:-<none>}) are reported for reference only and MUST NOT be assumed to be the upcoming staging bucket." >&2
  echo "  Do NOT assume a conventional bucket name (e.g. gs://${PROJECT_ID}_cloudbuild)." >&2
  echo "  Action: Independently confirm the exact GCS bucket that Stage 3.0 'gcloud builds submit --gcs-source-staging-dir=...' will upload source to, export:" >&2
  echo "    export CLOUDBUILD_STAGING_BUCKET='gs://<verified-staging-bucket>'" >&2
  echo "  and pass '--gcs-source-staging-dir=\"\${STAGING_BUCKET}/source\"' in Stage 3.0, then re-run Gate 1B.3b." >&2
  exit 1
fi

# Normalize gs://<bucket>[/optional/prefix] -> exact bucket URI gs://<bucket>
STAGING_BUCKET_NO_SCHEME="${STAGING_INPUT_RAW#gs://}"
STAGING_BUCKET_NAME="${STAGING_BUCKET_NO_SCHEME%%/*}"
export STAGING_BUCKET="gs://${STAGING_BUCKET_NAME}"

if [[ ! "${STAGING_BUCKET}" =~ ^gs://[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$ ]]; then
  echo "STOP [UNVERIFIED — INVALID STAGING BUCKET]: '${STAGING_INPUT_RAW}' did not resolve to a valid GCS bucket URI ('${STAGING_BUCKET}')." >&2
  exit 1
fi

set +e
gcloud_probe_exists gcloud storage buckets describe "${STAGING_BUCKET}" --project="${PROJECT_ID}" --format='json(name,location,locationType,uniformBucketLevelAccess,projectNumber)'
STG_RC=$?
set -e
if [[ "${STG_RC}" -eq 3 ]]; then
  echo "STOP [UNVERIFIED — STAGING BUCKET NOT_FOUND]: '${STAGING_BUCKET}' returned NOT_FOUND in ${PROJECT_ID}." >&2
  echo "Refusing to grant permissions to a non-existent or unverified bucket." >&2
  exit 1
elif [[ "${STG_RC}" -ne 0 ]]; then
  exit "${STG_RC}"
fi

VERIFIED_STG_META="$(STG_META_JSON="${GCLOUD_PROBE_OUT}" EXPECTED_NAME="${STAGING_BUCKET_NAME}" EXPECTED_PROJ_NUM="${PROJECT_NUMBER}" node -e '
  const meta = JSON.parse(process.env.STG_META_JSON);
  if (!meta || meta.name !== process.env.EXPECTED_NAME) {
    console.error("STOP [UNVERIFIED]: Described bucket name mismatch: expected " + process.env.EXPECTED_NAME + ", got " + (meta && meta.name));
    process.exit(1);
  }
  const projMismatch = Boolean(meta.projectNumber && process.env.EXPECTED_PROJ_NUM && String(meta.projectNumber) !== String(process.env.EXPECTED_PROJ_NUM));
  console.log(JSON.stringify({
    name: meta.name,
    location: meta.location || "",
    locationType: meta.locationType || "",
    uniformBucketLevelAccess: Boolean(meta.uniformBucketLevelAccess && meta.uniformBucketLevelAccess.enabled),
    projectNumber: meta.projectNumber || "",
    projectMismatch,
  }));
')"
if [[ "$(json_field "${VERIFIED_STG_META}" "projectMismatch")" == "true" ]]; then
  echo "STOP [UNVERIFIED — STAGING BUCKET PROJECT MISMATCH]: Bucket '${STAGING_BUCKET}' belongs to projectNumber=$(json_field "${VERIFIED_STG_META}" "projectNumber"), expected ${PROJECT_NUMBER} (${PROJECT_ID})." >&2
  exit 1
fi
echo "VERIFIED STAGING_BUCKET metadata: ${VERIFIED_STG_META}"
echo "NOTE: Ensure Stage 3.0 passes --region=\"${BUILD_REGION}\" and --gcs-source-staging-dir=\"${STAGING_BUCKET}/source\"${CB_OVERRIDE_SA_EMAIL:+ and --service-account=\"projects/${PROJECT_ID}/serviceAccounts/${CB_OVERRIDE_SA_EMAIL}\"}${RESOLVED_IMPERSONATE:+ and --impersonate-service-account=\"${RESOLVED_IMPERSONATE}\"}."

# ==============================================================================
# 5. Pre-Change IAM Audit (Structured JSON Evaluator — Zero Delimiter Parsing)
#    - Evaluates narrow and broad roles independently (never hides broad roles).
#    - Separates Submitter upload scope (roles/storage.objectUser) from separate
#      Build SA read-only staging scope (roles/storage.objectViewer).
#    - Stops immediately whenever ANY required/broad role is CONDITIONAL_ONLY.
#    - Reports coexisting conditional + unconditional bindings transparently.
# ==============================================================================
if [[ -n "${CB_YAML_LOGS_BUCKET}" ]]; then
  echo "STOP [UNVERIFIED — CUSTOM LOGS BUCKET]: cloudbuild.yaml specifies logsBucket='${CB_YAML_LOGS_BUCKET}'. Audit and verify bucket-scoped log write permissions on that bucket separately before proceeding." >&2
  exit 1
fi

BUILD_SA_MEMBER="serviceAccount:${BUILD_SA_EMAIL}"

# Structured, delimiter-free IAM audit evaluator.
# Inputs: PROJECT_IAM_JSON, AR_IAM_JSON, STAGING_IAM_JSON, BUILD_SA_MEMBER,
#         SUBMITTER_MEMBER, PROJECT_ID, AR_REPO, REGION, STAGING_BUCKET
# Outputs deterministic JSON with decision, conditionalStops, coexistingConditionalNotes,
# broaderFindings, missingItems, proposedGrants, functionalSufficiency, leastPrivilegeCompliance.
evaluate_cloud_build_iam_policies() {
  PROJECT_IAM_JSON="$1" \
  AR_IAM_JSON="$2" \
  STAGING_IAM_JSON="$3" \
  BUILD_SA_MEMBER="$4" \
  SUBMITTER_MEMBER="$5" \
  PROJECT_ID="$6" \
  AR_REPO="$7" \
  REGION="$8" \
  STAGING_BUCKET="$9" \
  node -e '
    const projectPolicy = JSON.parse(process.env.PROJECT_IAM_JSON);
    const arPolicy = JSON.parse(process.env.AR_IAM_JSON);
    const stagingPolicy = JSON.parse(process.env.STAGING_IAM_JSON);

    const buildSa = process.env.BUILD_SA_MEMBER;
    const submitter = process.env.SUBMITTER_MEMBER;
    const projectId = process.env.PROJECT_ID;
    const arRepo = process.env.AR_REPO;
    const region = process.env.REGION;
    const stagingBucket = process.env.STAGING_BUCKET;
    const samePrincipal = buildSa === submitter;

    function classifyRoles(policy, member, targetRoles) {
      const wanted = new Set(targetRoles);
      const bindings = Array.isArray(policy && policy.bindings) ? policy.bindings : [];
      const unconditionalRoles = [];
      const conditionalBindings = [];

      for (const b of bindings) {
        if (!wanted.has(b.role)) continue;
        if (!Array.isArray(b.members) || !b.members.includes(member)) continue;
        const hasCondition = Boolean(
          b.condition && b.condition.expression && String(b.condition.expression).trim().length > 0
        );
        if (hasCondition) {
          conditionalBindings.push({
            role: b.role,
            title: b.condition.title || "",
            description: b.condition.description || "",
            expression: b.condition.expression,
          });
        } else if (!unconditionalRoles.includes(b.role)) {
          unconditionalRoles.push(b.role);
        }
      }

      let state = "MISSING";
      if (unconditionalRoles.length > 0) {
        state = "UNCONDITIONAL";
      } else if (conditionalBindings.length > 0) {
        state = "CONDITIONAL_ONLY";
      }
      return { state, unconditionalRoles, conditionalBindings };
    }

    const checks = [
      {
        id: "ar_writer",
        description: "Artifact Registry image write (" + arRepo + " in " + region + ") for Build SA " + buildSa,
        principal: buildSa,
        narrow: {
          scopeLabel: "repo:" + arRepo + "(" + region + ")",
          policy: arPolicy,
          roles: ["roles/artifactregistry.writer"],
        },
        broad: [
          {
            scopeLabel: "repo:" + arRepo + "(" + region + ")",
            policy: arPolicy,
            roles: ["roles/artifactregistry.repoAdmin", "roles/artifactregistry.admin"],
          },
          {
            scopeLabel: "project:" + projectId,
            policy: projectPolicy,
            roles: [
              "roles/artifactregistry.writer",
              "roles/artifactregistry.repoAdmin",
              "roles/artifactregistry.admin",
              "roles/cloudbuild.builds.builder",
              "roles/editor",
              "roles/owner",
            ],
          },
        ],
        grantFlag: "NEED_CB_AR_WRITER",
        missingLabel: "repo:" + arRepo + "(" + region + ") roles/artifactregistry.writer for " + buildSa,
        proposedChange:
          "+ Bind repo-scoped roles/artifactregistry.writer (condition=None) on " +
          arRepo + "(" + region + ") to " + buildSa,
      },
      {
        id: "log_writer",
        description: "Build logging (" + projectId + ") for Build SA " + buildSa,
        principal: buildSa,
        narrow: {
          scopeLabel: "project:" + projectId,
          policy: projectPolicy,
          roles: ["roles/logging.logWriter"],
        },
        broad: [
          {
            scopeLabel: "project:" + projectId,
            policy: projectPolicy,
            roles: [
              "roles/logging.admin",
              "roles/cloudbuild.builds.builder",
              "roles/editor",
              "roles/owner",
            ],
          },
        ],
        grantFlag: "NEED_CB_LOG_WRITER",
        missingLabel: "project:" + projectId + " roles/logging.logWriter for " + buildSa,
        proposedChange:
          "+ Bind project role roles/logging.logWriter (condition=None) to " + buildSa,
      },
      {
        id: "staging_submitter_upload",
        description:
          "Staging bucket source upload (" + stagingBucket + ") for " +
          (samePrincipal ? "Submitter/Build SA " : "Submitter ") + submitter,
        principal: submitter,
        narrow: {
          scopeLabel: "bucket:" + stagingBucket,
          policy: stagingPolicy,
          // roles/storage.objectViewer is read-only and NEVER sufficient for source upload
          roles: ["roles/storage.objectUser"],
        },
        broad: [
          {
            scopeLabel: "bucket:" + stagingBucket,
            policy: stagingPolicy,
            roles: [
              "roles/storage.objectAdmin",
              "roles/storage.admin",
              "roles/storage.legacyBucketOwner",
            ],
          },
          {
            scopeLabel: "project:" + projectId,
            policy: projectPolicy,
            roles: [
              "roles/storage.objectUser",
              "roles/storage.objectAdmin",
              "roles/storage.admin",
              "roles/cloudbuild.builds.builder",
              "roles/editor",
              "roles/owner",
            ],
          },
        ],
        grantFlag: "NEED_CB_SUB_STAGING_USER",
        missingLabel: "bucket:" + stagingBucket + " roles/storage.objectUser for " + submitter,
        proposedChange:
          "+ Bind bucket-scoped roles/storage.objectUser on " + stagingBucket + " to " + submitter +
          (samePrincipal ? " (combined submitter + Build SA)" : " (Stage 3.0 source-upload submitter)"),
      },
    ];

    if (!samePrincipal) {
      checks.push({
        id: "staging_build_sa_read",
        description:
          "Staging bucket staged-source read (" + stagingBucket + ") for separate Build SA " + buildSa,
        principal: buildSa,
        narrow: {
          scopeLabel: "bucket:" + stagingBucket,
          policy: stagingPolicy,
          // Separate Build SA only reads staged source in cloudbuild.yaml -> narrowest role is objectViewer
          roles: ["roles/storage.objectViewer"],
        },
        broad: [
          {
            scopeLabel: "bucket:" + stagingBucket,
            policy: stagingPolicy,
            roles: [
              "roles/storage.objectUser",
              "roles/storage.objectAdmin",
              "roles/storage.admin",
              "roles/storage.legacyBucketOwner",
            ],
          },
          {
            scopeLabel: "project:" + projectId,
            policy: projectPolicy,
            roles: [
              "roles/storage.objectViewer",
              "roles/storage.objectUser",
              "roles/storage.objectAdmin",
              "roles/storage.admin",
              "roles/cloudbuild.builds.builder",
              "roles/editor",
              "roles/owner",
            ],
          },
        ],
        grantFlag: "NEED_CB_SA_STAGING_VIEWER",
        missingLabel: "bucket:" + stagingBucket + " roles/storage.objectViewer for " + buildSa,
        proposedChange:
          "+ Bind bucket-scoped roles/storage.objectViewer (read-only) on " +
          stagingBucket + " to " + buildSa + " (reads staged source archive)",
      });
    }

    const conditionalStops = [];
    const coexistingConditionalNotes = [];
    const broaderFindings = [];
    const missingItems = [];
    const proposedGrants = [];
    const flags = {
      NEED_CB_AR_WRITER: false,
      NEED_CB_LOG_WRITER: false,
      NEED_CB_SUB_STAGING_USER: false,
      NEED_CB_SA_STAGING_VIEWER: false,
    };

    for (const chk of checks) {
      const narrowRes = classifyRoles(chk.narrow.policy, chk.principal, chk.narrow.roles);
      const broadResults = chk.broad.map((b) => ({
        scopeLabel: b.scopeLabel,
        result: classifyRoles(b.policy, chk.principal, b.roles),
      }));

      let checkHasConditionalStop = false;
      if (narrowRes.state === "CONDITIONAL_ONLY") {
        checkHasConditionalStop = true;
        conditionalStops.push({
          checkId: chk.id,
          scope: chk.narrow.scopeLabel,
          principal: chk.principal,
          kind: "narrow",
          bindings: narrowRes.conditionalBindings,
        });
      } else if (narrowRes.state === "UNCONDITIONAL" && narrowRes.conditionalBindings.length > 0) {
        coexistingConditionalNotes.push({
          checkId: chk.id,
          scope: chk.narrow.scopeLabel,
          principal: chk.principal,
          unconditionalRoles: narrowRes.unconditionalRoles,
          conditionalBindings: narrowRes.conditionalBindings,
        });
      }

      const foundBroadRoles = [];
      for (const br of broadResults) {
        if (br.result.state === "CONDITIONAL_ONLY") {
          checkHasConditionalStop = true;
          conditionalStops.push({
            checkId: chk.id,
            scope: br.scopeLabel,
            principal: chk.principal,
            kind: "broad",
            bindings: br.result.conditionalBindings,
          });
        } else if (br.result.state === "UNCONDITIONAL") {
          for (const r of br.result.unconditionalRoles) {
            foundBroadRoles.push(br.scopeLabel + ":" + r);
          }
          if (br.result.conditionalBindings.length > 0) {
            coexistingConditionalNotes.push({
              checkId: chk.id,
              scope: br.scopeLabel,
              principal: chk.principal,
              unconditionalRoles: br.result.unconditionalRoles,
              conditionalBindings: br.result.conditionalBindings,
            });
          }
        }
      }

      const narrowSatisfied = narrowRes.state === "UNCONDITIONAL";
      const broadSatisfied = foundBroadRoles.length > 0;

      if (broadSatisfied) {
        broaderFindings.push(
          chk.description + ": broader role(s) [" + foundBroadRoles.join(", ") +
          "] present — NOT least-privilege compliant (NOT auto-removed)"
        );
      }

      if (!checkHasConditionalStop && !narrowSatisfied && !broadSatisfied) {
        flags[chk.grantFlag] = true;
        missingItems.push(chk.missingLabel);
        proposedGrants.push(chk.proposedChange);
      }
    }

    let decision = "PASS";
    let functionalSufficiency = "PASS";
    let leastPrivilegeCompliance = "PASS";

    if (conditionalStops.length > 0) {
      decision = "STOP_CONDITIONAL_REVIEW";
      functionalSufficiency = "UNVERIFIED";
      leastPrivilegeCompliance = "UNVERIFIED";
    } else if (missingItems.length > 0) {
      decision = "NEEDS_NARROW_GRANTS";
      functionalSufficiency = "FAIL";
      leastPrivilegeCompliance = broaderFindings.length > 0 ? "NON_COMPLIANT" : "PENDING";
    } else if (broaderFindings.length > 0) {
      decision = "REQUIRE_BROAD_RISK_ACCEPTANCE";
      functionalSufficiency = "PASS";
      leastPrivilegeCompliance = "NON_COMPLIANT";
    }

    console.log(JSON.stringify({
      samePrincipal,
      decision,
      functionalSufficiency,
      leastPrivilegeCompliance,
      flags,
      conditionalStops,
      coexistingConditionalNotes,
      broaderFindings,
      missingItems,
      proposedGrants,
    }));
  '
}

audit_cloud_build_iam() {
  local PHASE_LABEL="$1"
  CB_PHASE_PROJECT_IAM="$(gcloud projects get-iam-policy "${PROJECT_ID}" --format=json)"
  CB_PHASE_AR_IAM="$(gcloud artifacts repositories get-iam-policy "${AR_REPO}" --location="${REGION}" --project="${PROJECT_ID}" --format=json)"
  CB_PHASE_STG_IAM="$(gcloud storage buckets get-iam-policy "${STAGING_BUCKET}" --format=json)"

  CB_AUDIT_JSON="$(evaluate_cloud_build_iam_policies \
    "${CB_PHASE_PROJECT_IAM}" \
    "${CB_PHASE_AR_IAM}" \
    "${CB_PHASE_STG_IAM}" \
    "${BUILD_SA_MEMBER}" \
    "${SUBMITTER_MEMBER}" \
    "${PROJECT_ID}" \
    "${AR_REPO}" \
    "${REGION}" \
    "${STAGING_BUCKET}")"

  CB_DECISION="$(json_field "${CB_AUDIT_JSON}" "decision")"
  CB_FUNC_SUFF="$(json_field "${CB_AUDIT_JSON}" "functionalSufficiency")"
  CB_LP_COMPLIANCE="$(json_field "${CB_AUDIT_JSON}" "leastPrivilegeCompliance")"

  # Surface any coexisting conditional + unconditional bindings transparently
  CB_AUDIT_JSON="${CB_AUDIT_JSON}" PHASE_LABEL="${PHASE_LABEL}" node -e '
    const a = JSON.parse(process.env.CB_AUDIT_JSON);
    if (a.coexistingConditionalNotes && a.coexistingConditionalNotes.length > 0) {
      console.log("NOTE [" + process.env.PHASE_LABEL + " — COEXISTING UNCONDITIONAL + CONDITIONAL BINDINGS]:");
      for (const n of a.coexistingConditionalNotes) {
        console.log("  * " + n.scope + " (" + n.principal + "): unconditional=" + JSON.stringify(n.unconditionalRoles) + ", conditional=" + JSON.stringify(n.conditionalBindings));
      }
    }
  '

  if [[ "${CB_DECISION}" == "STOP_CONDITIONAL_REVIEW" ]]; then
    echo "STOP [${PHASE_LABEL} — MANUAL REVIEW REQUIRED: CONDITIONAL CLOUD BUILD IAM DETECTED]:" >&2
    CB_AUDIT_JSON="${CB_AUDIT_JSON}" node -e '
      const a = JSON.parse(process.env.CB_AUDIT_JSON);
      for (const s of a.conditionalStops) {
        console.error("  ! [" + s.kind + "] " + s.scope + " (" + s.principal + ") -> " + JSON.stringify(s.bindings));
      }
    '
    echo "Refusing to automatically add unconditional Cloud Build IAM bindings to bypass existing conditions. Review conditions manually before proceeding." >&2
    exit 1
  fi

  NEED_CB_AR_WRITER="$(CB_AUDIT_JSON="${CB_AUDIT_JSON}" node -e 'console.log(Boolean(JSON.parse(process.env.CB_AUDIT_JSON).flags.NEED_CB_AR_WRITER));')"
  NEED_CB_LOG_WRITER="$(CB_AUDIT_JSON="${CB_AUDIT_JSON}" node -e 'console.log(Boolean(JSON.parse(process.env.CB_AUDIT_JSON).flags.NEED_CB_LOG_WRITER));')"
  NEED_CB_SUB_STAGING_USER="$(CB_AUDIT_JSON="${CB_AUDIT_JSON}" node -e 'console.log(Boolean(JSON.parse(process.env.CB_AUDIT_JSON).flags.NEED_CB_SUB_STAGING_USER));')"
  NEED_CB_SA_STAGING_VIEWER="$(CB_AUDIT_JSON="${CB_AUDIT_JSON}" node -e 'console.log(Boolean(JSON.parse(process.env.CB_AUDIT_JSON).flags.NEED_CB_SA_STAGING_VIEWER));')"
  CB_MISSING_COUNT="$(CB_AUDIT_JSON="${CB_AUDIT_JSON}" node -e 'console.log(JSON.parse(process.env.CB_AUDIT_JSON).missingItems.length);')"
  CB_BROADER_COUNT="$(CB_AUDIT_JSON="${CB_AUDIT_JSON}" node -e 'console.log(JSON.parse(process.env.CB_AUDIT_JSON).broaderFindings.length);')"
}

audit_cloud_build_iam "PRE-CHANGE AUDIT"

# ==============================================================================
# 6. Propose & Apply ONLY Missing Narrow Resource-Scoped Bindings
#    (NEVER roles/editor, roles/owner, or unnecessary write scope on separate Build SA)
# ==============================================================================
if [[ "${CB_MISSING_COUNT}" -gt 0 ]]; then
  echo "Exact proposed least-privilege Cloud Build IAM changes (never Editor/Owner):"
  CB_AUDIT_JSON="${CB_AUDIT_JSON}" node -e '
    const a = JSON.parse(process.env.CB_AUDIT_JSON);
    for (const p of a.proposedGrants) console.log("  " + p);
  '
  require_operator_approval "APPROVE_CLOUD_BUILD_IAM" "Grant ${CB_MISSING_COUNT} missing narrow Cloud Build IAM binding(s)"

  if [[ "${NEED_CB_AR_WRITER}" == "true" ]]; then
    gcloud artifacts repositories add-iam-policy-binding "${AR_REPO}" \
      --location="${REGION}" \
      --project="${PROJECT_ID}" \
      --member="${BUILD_SA_MEMBER}" \
      --role="roles/artifactregistry.writer" \
      --condition=None
  fi
  if [[ "${NEED_CB_LOG_WRITER}" == "true" ]]; then
    gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
      --member="${BUILD_SA_MEMBER}" \
      --role="roles/logging.logWriter" \
      --condition=None
  fi
  if [[ "${NEED_CB_SUB_STAGING_USER}" == "true" ]]; then
    gcloud storage buckets add-iam-policy-binding "${STAGING_BUCKET}" \
      --member="${SUBMITTER_MEMBER}" \
      --role="roles/storage.objectUser"
  fi
  if [[ "${NEED_CB_SA_STAGING_VIEWER}" == "true" ]]; then
    gcloud storage buckets add-iam-policy-binding "${STAGING_BUCKET}" \
      --member="${BUILD_SA_MEMBER}" \
      --role="roles/storage.objectViewer"
  fi
else
  echo "SKIP [Gate 1B.3b Apply]: No missing Cloud Build IAM bindings required for functional execution."
fi

# ==============================================================================
# 7. Mandatory Post-Change IAM Verification (Re-Fetch ALL Policies & Re-Classify)
#    Aborts immediately if ANY required permission is still MISSING or CONDITIONAL_ONLY.
# ==============================================================================
echo "=== Mandatory Post-Change Cloud Build IAM Verification (Re-Fetching Live Policies) ==="
audit_cloud_build_iam "POST-CHANGE VERIFICATION"

if [[ "${CB_MISSING_COUNT}" -gt 0 ]]; then
  echo "STOP [POST-CHANGE VERIFICATION FAILED]: Required Cloud Build IAM permission(s) still missing after re-fetch:" >&2
  CB_AUDIT_JSON="${CB_AUDIT_JSON}" node -e '
    const a = JSON.parse(process.env.CB_AUDIT_JSON);
    for (const m of a.missingItems) console.error("  ! " + m);
  '
  exit 1
fi

echo "Post-change re-fetched IAM summary:"
echo "  - Artifact Registry (${AR_REPO} in ${REGION}) image write for Build SA (${BUILD_SA_MEMBER}): VERIFIED"
echo "  - Build Logging (${PROJECT_ID}) log write for Build SA (${BUILD_SA_MEMBER}): VERIFIED"
echo "  - Staging Bucket (${STAGING_BUCKET}) source upload for Submitter (${SUBMITTER_MEMBER}): VERIFIED"
if [[ "${SUBMITTER_MEMBER}" != "${BUILD_SA_MEMBER}" ]]; then
  echo "  - Staging Bucket (${STAGING_BUCKET}) staged-source read for separate Build SA (${BUILD_SA_MEMBER}): VERIFIED"
fi

# Attempt read-only ancestor IAM inspection for Build SA & Submitter (non-fatal if lacking org/folder read IAM)
set +e
CB_ANCESTOR_IAM_OUT="$(gcloud projects get-ancestors-iam-policy "${PROJECT_ID}" --format=json 2>&1)"
CB_ANCESTOR_IAM_RC=$?
set -e
if [[ "${CB_ANCESTOR_IAM_RC}" -eq 0 ]]; then
  CB_ANCESTOR_IAM_OUT="${CB_ANCESTOR_IAM_OUT}" BUILD_SA_MEMBER="${BUILD_SA_MEMBER}" SUBMITTER_MEMBER="${SUBMITTER_MEMBER}" node -e '
    const targets = new Set([process.env.BUILD_SA_MEMBER, process.env.SUBMITTER_MEMBER]);
    const entries = JSON.parse(process.env.CB_ANCESTOR_IAM_OUT);
    const inherited = [];
    for (const entry of (Array.isArray(entries) ? entries : [])) {
      if (entry.type === "project") continue;
      const scope = (entry.type || "ancestor") + ":" + (entry.id || "unknown");
      for (const b of ((entry.policy && entry.policy.bindings) || [])) {
        if (!Array.isArray(b.members)) continue;
        for (const m of b.members) {
          if (targets.has(m)) {
            const cond = b.condition && b.condition.expression ? "condition=" + JSON.stringify(b.condition) : "condition=None";
            inherited.push(scope + " -> " + m + " -> " + b.role + " (" + cond + ")");
          }
        }
      }
    }
    if (inherited.length > 0) {
      console.log("WARNING [INHERITED FOLDER/ORG IAM]: Direct ancestor bindings detected for build/submitter principals:");
      for (const line of inherited) console.log("  ! " + line);
    } else {
      console.log("Inherited folder/org IAM check: no direct ancestor bindings referencing Build SA or Submitter.");
    }
  '
else
  echo "NOTE [UNRESOLVED EFFECTIVE-PRIVILEGE LIMITATION]: Unable to inspect ancestor folder/organization IAM policies (exit=${CB_ANCESTOR_IAM_RC})."
fi
echo "NOTE [EFFECTIVE PRIVILEGE DISCLOSURE]: Direct project, repository, and bucket IAM checks CANNOT alone guarantee effective access or effective least privilege across inherited folder/organization IAM policies, Google Group memberships, IAM Deny policies, or Organization Policies (such as constraints/gcp.resourceLocations)."

# ==============================================================================
# 8. Final Compliance Status (Strictly Separates Functional Sufficiency vs. Least Privilege)
#    Broader roles are NEVER reported as a clean least-privilege PASS and require
#    explicit operator review and acceptance before continuing.
# ==============================================================================
if [[ "${CB_BROADER_COUNT}" -gt 0 ]]; then
  echo "=== Cloud Build IAM Compliance Report (Existing Broad Roles Preserved — NOT Auto-Removed) ==="
  CB_AUDIT_JSON="${CB_AUDIT_JSON}" node -e '
    const a = JSON.parse(process.env.CB_AUDIT_JSON);
    for (const f of a.broaderFindings) console.log("  ! " + f);
  '
  echo "STATUS [Gate 1B.3b]: FUNCTIONAL_SUFFICIENCY=${CB_FUNC_SUFF} | LEAST_PRIVILEGE_COMPLIANCE=${CB_LP_COMPLIANCE}"
  echo "Broader existing IAM role(s) were detected on the build or submitter principal and were NOT automatically removed."
  require_operator_approval "ACCEPT_BROAD_CLOUD_BUILD_IAM_RISK" "Operator reviewed broader Cloud Build IAM role(s) above and explicitly accepts proceeding with LEAST_PRIVILEGE_COMPLIANCE=NON_COMPLIANT"
  echo "RECORDED [Gate 1B.3b]: Operator explicitly accepted proceeding with FUNCTIONAL_SUFFICIENCY=PASS, LEAST_PRIVILEGE_COMPLIANCE=NON_COMPLIANT (plan manual IAM tightening post-rollout)."
else
  echo "PASS [Gate 1B.3b]: FUNCTIONAL_SUFFICIENCY=${CB_FUNC_SUFF} | LEAST_PRIVILEGE_COMPLIANCE=${CB_LP_COMPLIANCE} (direct project/repo/bucket scope for Build SA=${BUILD_SA_EMAIL}, Submitter=${SUBMITTER_EMAIL}, Staging Bucket=${STAGING_BUCKET}; subject to inherited/group/deny/org-policy disclosure above)."
fi
```

---

### Gate 1B.4 — Secret Creation and Access Grants (Explicit `NOT_FOUND`, Conditional IAM Guard & Broad-Role Reporting)
```bash
REQUIRED_SECRETS=(SUPER_ADMIN_PASSWORD_HASH SESSION_SECRET KIOSK_TOKEN_SECRET)
SECRETS_TO_CREATE=()
SECRETS_NEEDING_ACCESS=()
SECRET_CONDITIONAL_ITEMS=()
SECRET_BROAD_FINDINGS=()

SA_MEMBER="serviceAccount:${SA_EMAIL}"
PROJECT_IAM_JSON="$(gcloud projects get-iam-policy "${PROJECT_ID}" --format=json)"
PROJ_SECRET_BROAD="$(classify_iam_roles "${PROJECT_IAM_JSON}" "${SA_MEMBER}" "roles/secretmanager.secretAccessor,roles/secretmanager.admin,roles/editor,roles/owner")"
if [[ "$(json_field "${PROJ_SECRET_BROAD}" "state")" == "CONDITIONAL_ONLY" ]]; then
  SECRET_CONDITIONAL_ITEMS+=("project:${PROJECT_ID}:${SA_MEMBER}:SecretManager -> $(json_field "${PROJ_SECRET_BROAD}" "conditionalBindings")")
elif [[ "$(json_field "${PROJ_SECRET_BROAD}" "state")" == "UNCONDITIONAL" ]]; then
  SECRET_BROAD_FINDINGS+=("Project-wide Secret Manager role(s) on ${SA_EMAIL}: [$(json_field "${PROJ_SECRET_BROAD}" "unconditionalRoles")] — broader than secret-scoped secretAccessor (NOT auto-removed)")
fi

for SECRET_NAME in "${REQUIRED_SECRETS[@]}"; do
  set +e
  gcloud_probe_exists gcloud secrets describe "${SECRET_NAME}" --project="${PROJECT_ID}" --format='value(name)'
  SEC_PROBE_RC=$?
  set -e

  if [[ "${SEC_PROBE_RC}" -eq 3 ]]; then
    SECRETS_TO_CREATE+=("${SECRET_NAME}")
    SECRETS_NEEDING_ACCESS+=("${SECRET_NAME}")
  elif [[ "${SEC_PROBE_RC}" -eq 0 ]]; then
    SEC_IAM_JSON="$(gcloud secrets get-iam-policy "${SECRET_NAME}" --project="${PROJECT_ID}" --format=json)"
    SEC_NARROW="$(classify_iam_roles "${SEC_IAM_JSON}" "${SA_MEMBER}" "roles/secretmanager.secretAccessor")"
    SEC_BROAD="$(classify_iam_roles "${SEC_IAM_JSON}" "${SA_MEMBER}" "roles/secretmanager.admin")"

    SEC_NARROW_STATE="$(json_field "${SEC_NARROW}" "state")"
    SEC_BROAD_STATE="$(json_field "${SEC_BROAD}" "state")"

    if [[ "${SEC_NARROW_STATE}" == "CONDITIONAL_ONLY" ]]; then
      SECRET_CONDITIONAL_ITEMS+=("secret:${SECRET_NAME}:${SA_MEMBER}:roles/secretmanager.secretAccessor -> $(json_field "${SEC_NARROW}" "conditionalBindings")")
    elif [[ "${SEC_BROAD_STATE}" == "CONDITIONAL_ONLY" ]]; then
      SECRET_CONDITIONAL_ITEMS+=("secret:${SECRET_NAME}:${SA_MEMBER}:roles/secretmanager.admin -> $(json_field "${SEC_BROAD}" "conditionalBindings")")
    elif [[ "${SEC_NARROW_STATE}" == "UNCONDITIONAL" ]]; then
      if [[ "${SEC_BROAD_STATE}" == "UNCONDITIONAL" ]]; then
        SECRET_BROAD_FINDINGS+=("Secret ${SECRET_NAME}: ${SA_EMAIL} also holds broader roles/secretmanager.admin (NOT auto-removed)")
      fi
    elif [[ "${SEC_BROAD_STATE}" == "UNCONDITIONAL" ]]; then
      SECRET_BROAD_FINDINGS+=("Secret ${SECRET_NAME}: functional via broader roles/secretmanager.admin — NOT least-privilege compliant (NOT auto-removed)")
    else
      SECRETS_NEEDING_ACCESS+=("${SECRET_NAME}")
    fi
  else
    exit "${SEC_PROBE_RC}"
  fi
done

if [[ "${#SECRET_CONDITIONAL_ITEMS[@]}" -gt 0 ]]; then
  echo "STOP [MANUAL REVIEW REQUIRED — CONDITIONAL SECRET MANAGER IAM DETECTED]:" >&2
  for ITEM in "${SECRET_CONDITIONAL_ITEMS[@]}"; do
    echo "  ! ${ITEM}" >&2
  done
  echo "Refusing to automatically add unconditional Secret Manager bindings. Review existing conditions manually before proceeding." >&2
  exit 1
fi

if [[ "${#SECRETS_TO_CREATE[@]}" -gt 0 || "${#SECRETS_NEEDING_ACCESS[@]}" -gt 0 ]]; then
  echo "Exact proposed Secret Manager resource & access changes in ${PROJECT_ID}:"
  for SECRET_NAME in "${SECRETS_TO_CREATE[@]}"; do
    echo "  + Create secret: ${SECRET_NAME} (replication-policy=automatic)"
  done
  for SECRET_NAME in "${SECRETS_NEEDING_ACCESS[@]}"; do
    echo "  + Grant secret-scoped roles/secretmanager.secretAccessor (condition=None) on ${SECRET_NAME} to ${SA_MEMBER}"
  done
  require_operator_approval "APPROVE_SECRETS_AND_ACCESS" "Create ${#SECRETS_TO_CREATE[@]} missing secret(s) and add ${#SECRETS_NEEDING_ACCESS[@]} secretAccessor grant(s) for ${SA_EMAIL}"

  for SECRET_NAME in "${SECRETS_TO_CREATE[@]}"; do
    gcloud secrets create "${SECRET_NAME}" --replication-policy="automatic" --project="${PROJECT_ID}"
  done
  for SECRET_NAME in "${SECRETS_NEEDING_ACCESS[@]}"; do
    gcloud secrets add-iam-policy-binding "${SECRET_NAME}" \
      --member="${SA_MEMBER}" \
      --role="roles/secretmanager.secretAccessor" \
      --condition=None \
      --project="${PROJECT_ID}"
  done
else
  echo "SKIP [Gate 1B.4]: All 3 required secrets already exist and already have functional runtime access for ${SA_EMAIL}."
fi

# Verify all 3 secrets exist and grant secretAccessor (or report broader existing role separately)
for SECRET_NAME in "${REQUIRED_SECRETS[@]}"; do
  gcloud secrets describe "${SECRET_NAME}" --project="${PROJECT_ID}" --format='value(name)' >/dev/null
  SEC_IAM_JSON="$(gcloud secrets get-iam-policy "${SECRET_NAME}" --project="${PROJECT_ID}" --format=json)"
  SEC_VERIFY_STATE="$(json_field "$(classify_iam_roles "${SEC_IAM_JSON}" "${SA_MEMBER}" "roles/secretmanager.secretAccessor")" "state")"
  SEC_BROAD_VERIFY="$(json_field "$(classify_iam_roles "${SEC_IAM_JSON}" "${SA_MEMBER}" "roles/secretmanager.admin")" "state")"

  if [[ "${SEC_VERIFY_STATE}" == "UNCONDITIONAL" ]]; then
    echo "PASS [Gate 1B.4]: ${SECRET_NAME} exists and grants secret-scoped roles/secretmanager.secretAccessor to ${SA_EMAIL}."
  elif [[ "${SEC_BROAD_VERIFY}" == "UNCONDITIONAL" ]]; then
    echo "STATUS [Gate 1B.4]: ${SECRET_NAME} exists; functional via broader roles/secretmanager.admin (LEAST-PRIVILEGE=NON_COMPLIANT; not auto-removed)."
  else
    echo "STOP: Verification failed — ${SA_EMAIL} lacks unconditional access on ${SECRET_NAME}." >&2
    exit 1
  fi
done

if [[ "${#SECRET_BROAD_FINDINGS[@]}" -gt 0 ]]; then
  echo "WARNING [Gate 1B.4 — BROADER SECRET IAM DETECTED, NOT AUTO-REMOVED]:"
  for FINDING in "${SECRET_BROAD_FINDINGS[@]}"; do
    echo "  ! ${FINDING}"
  done
fi
```

---

### Gate 1B.5 — Initial Secret-Version Generation (Trace-Safe, Zero Env-Var Password Exposure, Exact `server/demoAdminAuth.ts` + `server/auth.ts` Scrypt Compatibility & Full Signal Cleanup)
> **Verified Backend Password Contract (`server/demoAdminAuth.ts` + `server/auth.ts`):**
> - `server/auth.ts:20-33`: `crypto.randomBytes(16).toString('hex')` (32-char hex salt) + `crypto.scryptSync(password, salt, 64).toString('hex')` (128-char hex key, Node default scrypt `N=16384, r=8, p=1`), stored as `<salt>:<derived>` (`^[0-9a-f]{32}:[0-9a-f]{128}$`).
> - `server/demoAdminAuth.ts:137-148, 215-237`: `normalizeStoredScryptHash` validates `<salt>:<derived>`; `validateNewSuperAdminPassword` requires `10..128` chars containing at least one letter and one digit (this gate enforces `12..128` chars + letter + digit).
> - `server/auth.ts:10-18`: `SESSION_SECRET` and `KIOSK_TOKEN_SECRET` require length `>= 16` (this gate generates 32 random bytes = 64 hex chars).

```bash
# Fail-closed Secret Manager ENABLED version listing.
# Sets global ENABLED_SECRET_VERSIONS on success and returns:
#   0 -> API call succeeded AND at least one ENABLED version exists (PRESERVE — do NOT overwrite)
#   4 -> API call succeeded AND zero ENABLED versions exist (safe to generate initial version)
#   exits non-zero immediately -> API/permission/network error (NEVER creates a new version on failure!)
list_enabled_secret_versions() {
  local SECRET_NAME="$1"
  local ERR_FILE RC ERR_TEXT
  ERR_FILE="$(mktemp)"
  ENABLED_SECRET_VERSIONS=""

  set +e
  ENABLED_SECRET_VERSIONS="$(gcloud secrets versions list "${SECRET_NAME}" \
    --filter='state=ENABLED' \
    --format='value(name)' \
    --project="${PROJECT_ID}" 2>"${ERR_FILE}")"
  RC=$?
  set -e

  if [[ "${RC}" -ne 0 ]]; then
    ERR_TEXT="$(cat "${ERR_FILE}")"
    rm -f "${ERR_FILE}"
    echo "STOP: Failed to list ENABLED versions for secret '${SECRET_NAME}' (exit=${RC}). Refusing to generate a new version on API error." >&2
    echo "${ERR_TEXT}" >&2
    exit "${RC}"
  fi
  rm -f "${ERR_FILE}"

  if [[ -n "${ENABLED_SECRET_VERSIONS}" ]]; then
    return 0
  fi
  return 4
}

# 1. Inspect every required secret fail-closed BEFORE asking for approval
SECRETS_NEEDING_VERSION=()
for SECRET_NAME in SUPER_ADMIN_PASSWORD_HASH SESSION_SECRET KIOSK_TOKEN_SECRET; do
  set +e
  list_enabled_secret_versions "${SECRET_NAME}"
  VER_RC=$?
  set -e

  if [[ "${VER_RC}" -eq 0 ]]; then
    FIRST_VER="$(printf '%s\n' "${ENABLED_SECRET_VERSIONS}" | head -n 1)"
    echo "PRESERVE: ${SECRET_NAME} already has ENABLED version (${FIRST_VER}) — will NOT be modified."
  elif [[ "${VER_RC}" -eq 4 ]]; then
    SECRETS_NEEDING_VERSION+=("${SECRET_NAME}")
  else
    exit "${VER_RC}"
  fi
done

# 2. Skip if every secret already has an ENABLED version; otherwise prompt with exact list
if [[ "${#SECRETS_NEEDING_VERSION[@]}" -gt 0 ]]; then
  echo "Exact proposed initial secret-version generations in ${PROJECT_ID} (existing ENABLED versions untouched; zero values printed):"
  for SECRET_NAME in "${SECRETS_NEEDING_VERSION[@]}"; do
    if [[ "${SECRET_NAME}" == "SUPER_ADMIN_PASSWORD_HASH" ]]; then
      echo "  + Read password directly from /dev/tty inside Node (no echo, no env vars, no shell vars) -> generate salted scrypt hash (<32-hex-salt>:<128-hex-key>) -> upload initial version to SUPER_ADMIN_PASSWORD_HASH"
    else
      echo "  + Generate 32-byte cryptographic random hex secret (64 hex chars) -> upload initial version to ${SECRET_NAME}"
    fi
  done

  require_operator_approval "APPROVE_INITIAL_SECRET_VERSIONS" "Generate and upload initial version(s) for: ${SECRETS_NEEDING_VERSION[*]}"

  # Disable shell tracing (xtrace / verbose) unconditionally before any secret handling so secrets can NEVER leak into logs
  RESTORE_XTRACE="false"
  RESTORE_VERBOSE="false"
  [[ "$-" == *x* ]] && RESTORE_XTRACE="true"
  [[ "$-" == *v* ]] && RESTORE_VERBOSE="true"
  set +x +v

  # Protected mode-0700 temp directory cleaned up on success, failure, AND interruption (EXIT/ERR/INT/TERM/HUP)
  SECRET_TMP_DIR="$(umask 077 && mktemp -d)"
  chmod 700 "${SECRET_TMP_DIR}"

  cleanup_secret_tmp() {
    if [[ -n "${SECRET_TMP_DIR:-}" && -d "${SECRET_TMP_DIR}" ]]; then
      for F in "${SECRET_TMP_DIR}"/*.tmp; do
        if [[ -f "${F}" ]]; then
          : > "${F}"
          rm -f "${F}"
        fi
      done
      rm -rf "${SECRET_TMP_DIR}"
    fi
    SECRET_TMP_DIR=""
    local DO_X="${RESTORE_XTRACE:-false}"
    local DO_V="${RESTORE_VERBOSE:-false}"
    RESTORE_XTRACE="false"
    RESTORE_VERBOSE="false"
    [[ "${DO_X}" == "true" ]] && set -x
    [[ "${DO_V}" == "true" ]] && set -v
  }
  trap 'cleanup_secret_tmp' EXIT
  trap 'cleanup_secret_tmp; exit 130' INT
  trap 'cleanup_secret_tmp; exit 143' TERM
  trap 'cleanup_secret_tmp; exit 129' HUP
  trap 'cleanup_secret_tmp' ERR

  for SECRET_NAME in "${SECRETS_NEEDING_VERSION[@]}"; do
    SECRET_FILE="${SECRET_TMP_DIR}/${SECRET_NAME}.tmp"
    (umask 077; : > "${SECRET_FILE}")
    chmod 600 "${SECRET_FILE}"

    if [[ "${SECRET_NAME}" == "SUPER_ADMIN_PASSWORD_HASH" ]]; then
      # Password is read directly from /dev/tty inside Node with raw-mode echo disabled:
      # - Never stored in a shell variable
      # - Never passed via child-process environment variables or CLI args
      # - Never written to disk in plaintext
      # - Verified in-process against the exact server/auth.ts verifyPassword + server/demoAdminAuth.ts format contract
      if ! SECRET_FILE="${SECRET_FILE}" node -e '
        const fs = require("fs");
        const tty = require("tty");
        const crypto = require("crypto");

        function readHiddenFromTty(promptText) {
          return new Promise((resolve, reject) => {
            let fd;
            let stream;
            try {
              fd = fs.openSync("/dev/tty", "r");
              stream = new tty.ReadStream(fd);
            } catch (err) {
              return reject(new Error("Interactive /dev/tty is required to enter Super Admin password safely."));
            }

            const chunks = [];
            const cleanup = () => {
              try { stream.setRawMode(false); } catch {}
              try { stream.pause(); } catch {}
              try { stream.removeListener("data", onData); } catch {}
              try { stream.destroy(); } catch {}
            };

            const onData = (buf) => {
              for (const byte of buf) {
                if (byte === 3) { // Ctrl+C
                  cleanup();
                  process.stderr.write("\nAborted by operator.\n");
                  process.exit(130);
                } else if (byte === 13 || byte === 10) { // Enter
                  cleanup();
                  process.stderr.write("\n");
                  const out = Buffer.from(chunks);
                  chunks.length = 0;
                  return resolve(out.toString("utf8"));
                } else if (byte === 127 || byte === 8) { // Backspace
                  if (chunks.length > 0) chunks.pop();
                } else if (byte >= 32) {
                  chunks.push(byte);
                }
              }
            };

            process.stderr.write(promptText);
            stream.setRawMode(true);
            stream.resume();
            stream.on("data", onData);
          });
        }

        (async () => {
          const pw1 = await readHiddenFromTty("Enter Super Admin password (hidden, 12-128 chars, letter+digit): ");
          const pw2 = await readHiddenFromTty("Confirm Super Admin password (hidden): ");
          if (pw1 !== pw2) {
            console.error("STOP: Passwords do not match. No secret version uploaded.");
            process.exit(1);
          }
          if (pw1.length < 12 || pw1.length > 128 || !/[A-Za-z]/.test(pw1) || !/\d/.test(pw1)) {
            console.error("STOP: Password must be 12-128 characters and include at least one letter and one digit.");
            process.exit(1);
          }

          // Exact server/auth.ts hashPassword format: <16-byte-hex-salt>:<64-byte-scrypt-hex>
          const salt = crypto.randomBytes(16).toString("hex");
          const derivedBuf = crypto.scryptSync(pw1, salt, 64);
          const stored = salt + ":" + derivedBuf.toString("hex");

          // In-process round-trip verification matching server/demoAdminAuth.ts + server/auth.ts verifyPassword
          if (!/^[0-9a-f]{32}:[0-9a-f]{128}$/.test(stored)) {
            console.error("STOP: Generated scrypt hash failed format check.");
            process.exit(1);
          }
          const [vSalt, vHex] = stored.split(":");
          const checkBuf = crypto.scryptSync(pw1, vSalt, 64);
          const expBuf = Buffer.from(vHex, "hex");
          if (checkBuf.length !== expBuf.length || !crypto.timingSafeEqual(checkBuf, expBuf)) {
            console.error("STOP: Generated scrypt hash failed round-trip verification.");
            process.exit(1);
          }

          derivedBuf.fill(0);
          checkBuf.fill(0);
          expBuf.fill(0);
          fs.writeFileSync(process.env.SECRET_FILE, stored, { mode: 0o600, encoding: "utf8" });
        })().catch((err) => {
          console.error("STOP:", err && err.message ? err.message : "Failed to generate password hash.");
          process.exit(1);
        });
      '; then
        cleanup_secret_tmp
        trap - EXIT ERR INT TERM HUP
        exit 1
      fi
    else
      # Generate 32-byte random hex directly into mode-0600 file; verify openssl exit code, length, and hex format BEFORE upload
      if ! openssl rand -hex 32 | tr -d '\n' > "${SECRET_FILE}"; then
        cleanup_secret_tmp
        trap - EXIT ERR INT TERM HUP
        echo "STOP: Failed to generate random secret for ${SECRET_NAME}. No secret version uploaded." >&2
        exit 1
      fi
      GEN_BYTES="$(wc -c < "${SECRET_FILE}" | tr -d ' ')"
      if [[ "${GEN_BYTES}" -ne 64 ]] || ! grep -qxE '[0-9a-f]{64}' "${SECRET_FILE}"; then
        cleanup_secret_tmp
        trap - EXIT ERR INT TERM HUP
        echo "STOP: Generated secret for ${SECRET_NAME} failed 64-hex-char validation. Aborting." >&2
        exit 1
      fi
    fi

    gcloud secrets versions add "${SECRET_NAME}" \
      --data-file="${SECRET_FILE}" \
      --project="${PROJECT_ID}" \
      --format="value(name,state)"
    : > "${SECRET_FILE}"
    rm -f "${SECRET_FILE}"
  done

  cleanup_secret_tmp
  trap - EXIT ERR INT TERM HUP
else
  echo "SKIP [Gate 1B.5]: All 3 required secrets already have an ENABLED version (all preserved untouched)."
fi

# 3. Final fail-closed verification of all 3 secrets (versions + access; zero secret values printed)
SA_MEMBER="serviceAccount:${SA_EMAIL}"
for SECRET_NAME in SUPER_ADMIN_PASSWORD_HASH SESSION_SECRET KIOSK_TOKEN_SECRET; do
  set +e
  list_enabled_secret_versions "${SECRET_NAME}"
  FINAL_VER_RC=$?
  set -e
  if [[ "${FINAL_VER_RC}" -ne 0 ]]; then
    echo "STOP: Final verification failed — ${SECRET_NAME} has no ENABLED version." >&2
    exit 1
  fi
  LATEST_ENABLED_VER="$(printf '%s\n' "${ENABLED_SECRET_VERSIONS}" | head -n 1)"

  SEC_IAM_JSON="$(gcloud secrets get-iam-policy "${SECRET_NAME}" --project="${PROJECT_ID}" --format=json)"
  SEC_FINAL_STATE="$(json_field "$(classify_iam_roles "${SEC_IAM_JSON}" "${SA_MEMBER}" "roles/secretmanager.secretAccessor")" "state")"
  SEC_FINAL_BROAD="$(json_field "$(classify_iam_roles "${SEC_IAM_JSON}" "${SA_MEMBER}" "roles/secretmanager.admin")" "state")"
  if [[ "${SEC_FINAL_STATE}" == "UNCONDITIONAL" ]]; then
    echo "PASS [Gate 1B.5]: ${SECRET_NAME} -> enabledVersion=${LATEST_ENABLED_VER}, runtimeAccess=OK (secret-scoped secretAccessor on ${SA_EMAIL})"
  elif [[ "${SEC_FINAL_BROAD}" == "UNCONDITIONAL" ]]; then
    echo "STATUS [Gate 1B.5]: ${SECRET_NAME} -> enabledVersion=${LATEST_ENABLED_VER}, runtimeAccess=FUNCTIONAL_ONLY (broader roles/secretmanager.admin; NOT least-privilege compliant)"
  else
    echo "STOP: Final verification failed — ${SA_EMAIL} lacks verified unconditional access on ${SECRET_NAME}." >&2
    exit 1
  fi
done
```

---

## Stage 2 — Full Pre-Deployment Verification, Client Write Audit & Fail-Closed Existing Service Snapshot

```bash
# 2.1 Type-check (package.json: "lint": "tsc --noEmit"), production build ("build": "vite build"), and FULL test suite (0 failures required)
npm run lint
npm run build
ALL_TEST_FILES="$(find server src -type f \( -name '*.test.ts' -o -name '*.test.tsx' -o -name '*.spec.ts' -o -name '*.spec.tsx' \) | sort)"
npx tsx --test ${ALL_TEST_FILES}

# 2.2 Full client-side write audit across ALL frontend directories and entry files (src/, public/, index.html, vite.config.ts)
if grep -rnE '\b(setDoc|addDoc|updateDoc|deleteDoc|writeBatch|runTransaction|uploadBytes|uploadBytesResumable|uploadString|deleteObject)\s*\(' src/ public/ index.html vite.config.ts; then
  echo "STOP: Direct client Firestore/Storage write found in frontend source." >&2
  exit 1
fi
if grep -rnE '\b(getFirebaseDb|getFirebaseStorage)\s*\(' src/ public/ index.html --exclude='firebaseClient.ts'; then
  echo "STOP: Unexpected direct client Firestore/Storage accessor usage found." >&2
  exit 1
fi
echo "PASS: Full type-check, build, test suite (0 failures), and complete frontend write audit passed."

# 2.3 Fail-closed discovery of existing Cloud Run service (distinguishes genuine NOT_FOUND from auth/API/network failure)
mkdir -p deploy/backups
export PREVIOUS_REVISION=""
export EXISTING_SERVICE_URL=""
export SERVICE_CONFIG_BACKUP=""

set +e
gcloud_probe_exists gcloud run services describe "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" --region="${REGION}" --format=yaml
RUN_SVC_RC=$?
set -e

if [[ "${RUN_SVC_RC}" -eq 0 ]]; then
  export DEPLOY_MODE="EXISTING_SERVICE"
  export SERVICE_CONFIG_BACKUP="deploy/backups/cloudrun-${SERVICE_NAME}-predeploy-${BACKUP_TIMESTAMP}.yaml"
  printf '%s\n' "${GCLOUD_PROBE_OUT}" > "${SERVICE_CONFIG_BACKUP}"
  [[ -s "${SERVICE_CONFIG_BACKUP}" ]] || { echo "STOP: Cloud Run pre-deployment config backup is empty." >&2; exit 1; }
  echo "PRESERVED EXISTING CLOUD RUN CONFIG SNAPSHOT: ${SERVICE_CONFIG_BACKUP}"

  export PREVIOUS_REVISION="$(gcloud run services describe "${SERVICE_NAME}" \
    --project="${PROJECT_ID}" --region="${REGION}" --format='value(status.latestReadyRevisionName)')"
  export EXISTING_SERVICE_URL="$(gcloud run services describe "${SERVICE_NAME}" \
    --project="${PROJECT_ID}" --region="${REGION}" --format='value(status.url)')"
  [[ -n "${PREVIOUS_REVISION}" && -n "${EXISTING_SERVICE_URL}" ]] || \
    { echo "STOP: Existing service found but PREVIOUS_REVISION or EXISTING_SERVICE_URL is empty." >&2; exit 1; }

  PREV_READY="$(gcloud run revisions describe "${PREVIOUS_REVISION}" \
    --project="${PROJECT_ID}" --region="${REGION}" --format=json \
    | node -e "const r=JSON.parse(require('fs').readFileSync(0,'utf8')); const c=(r.status&&r.status.conditions||[]).find(x=>x.type==='Ready'); console.log(c?c.status:'Unknown');")"
  [[ "${PREV_READY}" == "True" ]] || { echo "STOP: PREVIOUS_REVISION '${PREVIOUS_REVISION}' is NOT Ready (status=${PREV_READY})." >&2; exit 1; }

  # Fail-closed IAM policy check (no || true)
  PUBLIC_INVOKER="$(gcloud run services get-iam-policy "${SERVICE_NAME}" \
    --project="${PROJECT_ID}" --region="${REGION}" \
    --flatten="bindings[].members" \
    --filter="bindings.role=roles/run.invoker AND bindings.members=allUsers" \
    --format="value(bindings.members)")"
  if [[ -n "${PUBLIC_INVOKER}" ]]; then
    export SERVICE_ACCESS_MODE="PUBLIC"
  else
    export SERVICE_ACCESS_MODE="PRIVATE"
  fi

  echo "DEPLOY_MODE=EXISTING_SERVICE | SERVICE_ACCESS_MODE=${SERVICE_ACCESS_MODE}"
  echo "PRESERVED PREVIOUS_REVISION FOR ROLLBACK: ${PREVIOUS_REVISION} (Ready=${PREV_READY})"
  echo "NOTE: Existing service config will be preserved via --update-env-vars and --update-secrets in Stage 3A."
elif [[ "${RUN_SVC_RC}" -eq 3 ]]; then
  export DEPLOY_MODE="FIRST_DEPLOYMENT"
  export SERVICE_ACCESS_MODE="PRIVATE"
  echo "DEPLOY_MODE=FIRST_DEPLOYMENT | SERVICE_ACCESS_MODE=PRIVATE (will deploy with --no-allow-unauthenticated)."
else
  exit "${RUN_SVC_RC}"
fi
```

- **Expected output:** `npm run lint`, `npm run build`, all 39 test files pass with `0` failures, frontend write audit returns zero hits, pre-deployment Cloud Run YAML snapshot saved (when `EXISTING_SERVICE`), and exact `DEPLOY_MODE`, `SERVICE_ACCESS_MODE`, and `PREVIOUS_REVISION` (`Ready=True`) recorded.
- **Stop condition:** Abort immediately if ANY test fails, lint/build fails, any direct client write exists, Cloud Run discovery returns a non-`NOT_FOUND` error, or `PREVIOUS_REVISION` is not `Ready=True`.

---

## Stage 3 — Build Image, Deploy Canary / Private First Deploy (Gate 4) & Verify Against Existing Firestore Rules

> **Existing production Firestore rules remain untouched during Stage 3.**

### 3.0 Build Production Container Image & Verify Exact Artifact Registry Digest
```bash
# Export public Firebase Web App values from Firebase Console (gymflow-saas-prod -> Project Settings -> Web App):
# export VITE_FIREBASE_API_KEY="<public-web-api-key>"
# export VITE_FIREBASE_MESSAGING_SENDER_ID="<sender-id>"
# export VITE_FIREBASE_APP_ID="<web-app-id>"
# Optional: export VITE_FIREBASE_MEASUREMENT_ID="<measurement-id>"

[[ -n "${VITE_FIREBASE_API_KEY:-}" && -n "${VITE_FIREBASE_MESSAGING_SENDER_ID:-}" && -n "${VITE_FIREBASE_APP_ID:-}" ]] || \
  { echo "STOP: Export public VITE_FIREBASE_API_KEY, VITE_FIREBASE_MESSAGING_SENDER_ID, and VITE_FIREBASE_APP_ID first." >&2; exit 1; }
[[ -n "${BUILD_REGION:-}" && -n "${STAGING_BUCKET:-}" ]] || \
  { echo "STOP: BUILD_REGION and STAGING_BUCKET must be verified in Gate 1B.3b before running Stage 3.0." >&2; exit 1; }

export IMAGE_URI="${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPO}/${SERVICE_NAME}:${BACKUP_TIMESTAMP}"

BUILD_SUBMIT_ARGS=(
  --project="${PROJECT_ID}"
  --region="${BUILD_REGION}"
  --gcs-source-staging-dir="${STAGING_BUCKET}/source"
  --config=cloudbuild.yaml
  --substitutions="_REGION=${REGION},_AR_REPO=${AR_REPO},_SERVICE_NAME=${SERVICE_NAME},_TAG=${BACKUP_TIMESTAMP},_VITE_FIREBASE_API_KEY=${VITE_FIREBASE_API_KEY},_VITE_FIREBASE_AUTH_DOMAIN=${PROJECT_ID}.firebaseapp.com,_VITE_FIREBASE_PROJECT_ID=${PROJECT_ID},_VITE_FIREBASE_STORAGE_BUCKET=${PROJECT_ID}.firebasestorage.app,_VITE_FIREBASE_MESSAGING_SENDER_ID=${VITE_FIREBASE_MESSAGING_SENDER_ID},_VITE_FIREBASE_APP_ID=${VITE_FIREBASE_APP_ID},_VITE_FIREBASE_MEASUREMENT_ID=${VITE_FIREBASE_MEASUREMENT_ID:-}"
)
if [[ -n "${CLOUDBUILD_SERVICE_ACCOUNT:-}" ]]; then
  BUILD_SUBMIT_ARGS+=(--service-account="projects/${PROJECT_ID}/serviceAccounts/${BUILD_SA_EMAIL}")
fi
if [[ -n "${STAGE3_IMPERSONATE_SERVICE_ACCOUNT:-}" ]]; then
  BUILD_SUBMIT_ARGS+=(--impersonate-service-account="${STAGE3_IMPERSONATE_SERVICE_ACCOUNT}")
fi

gcloud builds submit "${BUILD_SUBMIT_ARGS[@]}"

# Verify built image tag exists in Artifact Registry and capture immutable digest URI
IMAGE_DIGEST="$(gcloud artifacts docker images describe "${IMAGE_URI}" --project="${PROJECT_ID}" --format='value(image_summary.digest)')"
[[ -n "${IMAGE_DIGEST}" ]] || { echo "STOP: Built image '${IMAGE_URI}' not found in Artifact Registry." >&2; exit 1; }
export IMAGE_DIGEST_URI="${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPO}/${SERVICE_NAME}@${IMAGE_DIGEST}"
echo "PASS: Verified Artifact Registry image: ${IMAGE_URI} -> ${IMAGE_DIGEST_URI}"
export DEPLOY_START_TS="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
```

### Gate 4 — Deploy Cloud Run Revision (Option 3A `EXISTING_SERVICE` OR Option 3B `FIRST_DEPLOYMENT`)

> **TEMPORARY SINGLE-INSTANCE SAFETY CAP (`--max-instances=1` — MANDATORY WHILE SNAPSHOT-BASED PERSISTENCE IS ACTIVE):**
> The current backend (`GymFlowStore`) hydrates state from Firestore on startup and serializes mutations with an in-process `AsyncMutex`. A local mutex **cannot** coordinate across multiple Cloud Run container instances: two concurrent instances would hold diverging in-memory snapshots, risk stale reads, and collide on sequences/idempotency caches.
> - Both `EXISTING_SERVICE` and `FIRST_DEPLOYMENT` MUST deploy with `--max-instances=1` until Phase 2 migrates hot mutations to authoritative per-request transactional Firestore reads/writes.
> - **Honest limitation:** `--max-instances=1` is a temporary single-writer safety guardrail. It does **not** make the system horizontally scalable and does **not** eliminate all concurrency risks during overlapping rolling revision handovers (canary traffic split still runs two revisions briefly — keep canary validation read-only or isolated until cutover).
> - **Required before increasing `--max-instances > 1` (Phase 2):**
>   1. Authoritative per-request Firestore read-through for `gyms`, `users`, `staff`, `members`, `memberships`, `invoices`, `payments`, `attendance`, `whatsappWallet`, `saasSubscriptions`, and `saasInvoices`.
>   2. Transactional Firestore reads + writes (`runTransaction`) with optimistic version/balance preconditions for payment recording, refund processing, membership activation/renewal, attendance duplicate checks, WhatsApp credit deductions, and sequence/receipt counter allocation (`FieldValue.increment` or transactional counter docs).
>   3. Elimination of process-local snapshot caches and in-memory idempotency maps in favor of Firestore-native idempotency documents (`createOnly` / deterministic doc IDs inside transactions).

#### Option 3A — `DEPLOY_MODE=EXISTING_SERVICE` (Canary Revision at 0% Prod Traffic; Preserves Existing Env Vars, Secrets & Networking; Enforces Temporary `--max-instances=1` Cap)
```bash
[[ "${DEPLOY_MODE}" == "EXISTING_SERVICE" ]] || { echo "STOP: Use Option 3B for FIRST_DEPLOYMENT." >&2; exit 1; }

require_operator_approval "APPROVE_CLOUD_RUN_DEPLOY" "Deploy canary revision of ${SERVICE_NAME} in ${REGION} at 0% production traffic with temporary --max-instances=1 cap using --update-env-vars/--update-secrets"

# Uses --update-env-vars and --update-secrets (NEVER --set-*) so any existing production env vars,
# secrets, VPC connectors, or ingress settings captured in SERVICE_CONFIG_BACKUP are preserved.
# Enforces temporary --max-instances=1 while snapshot-based in-memory persistence remains active.
gcloud run deploy "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --image="${IMAGE_DIGEST_URI}" \
  --service-account="${SA_EMAIL}" \
  --no-traffic \
  --tag="canary" \
  --port=8080 \
  --max-instances=1 \
  --update-env-vars="NODE_ENV=production,FIREBASE_PROJECT_ID=${PROJECT_ID},FIREBASE_STORAGE_BUCKET=${PROJECT_ID}.firebasestorage.app,FIREBASE_SERVICE_ACCOUNT_EMAIL=${SA_EMAIL},SUPER_ADMIN_PHONE=+918287195294,ENABLE_DEMO_AUTH=false" \
  --update-secrets="SUPER_ADMIN_PASSWORD_HASH=SUPER_ADMIN_PASSWORD_HASH:latest,SESSION_SECRET=SESSION_SECRET:latest,KIOSK_TOKEN_SECRET=KIOSK_TOKEN_SECRET:latest"

export NEW_REVISION="$(gcloud run services describe "${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${REGION}" --format='value(status.latestCreatedRevisionName)')"
export CANARY_URL="$(gcloud run services describe "${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${REGION}" --format=json \
  | node -e "const s=JSON.parse(require('fs').readFileSync(0,'utf8')); const t=(s.status&&s.status.traffic||[]).find(x=>x.tag==='canary' && x.revisionName===process.env.NEW_REVISION); console.log((t&&t.url)||'');")"
[[ -n "${NEW_REVISION}" && -n "${CANARY_URL}" ]] || { echo "STOP: Failed to resolve canary URL bound to ${NEW_REVISION}." >&2; exit 1; }
export TEST_URL="${CANARY_URL}"

if [[ "${SERVICE_ACCESS_MODE}" == "PRIVATE" ]]; then
  UNAUTH_CANARY="$(curl -s -o /dev/null -w '%{http_code}' "${CANARY_URL}/api/auth/admin/config")"
  [[ "${UNAUTH_CANARY}" == "403" ]] || { echo "STOP: Private existing service canary returned HTTP ${UNAUTH_CANARY} without invoker auth (expected 403)." >&2; exit 1; }
  echo "PASS: Private existing-service canary blocks unauthenticated traffic (403)."
  echo "  CLI probes: run_curl sends X-Serverless-Authorization automatically."
  echo "  Interactive browser testing: run 'gcloud run services proxy ${SERVICE_NAME} --project=${PROJECT_ID} --region=${REGION} --port=8080' in a second shell and open http://127.0.0.1:8080."
fi
echo "PASS: Canary ready at 0% prod traffic: NEW_REVISION=${NEW_REVISION} | CANARY_URL=${CANARY_URL} | MODE=${SERVICE_ACCESS_MODE}"
```

#### Option 3B — `DEPLOY_MODE=FIRST_DEPLOYMENT` (Strictly Private Until All Checks Pass & Gate 6 Is Approved; Temporary `--max-instances=1` Cap)
```bash
[[ "${DEPLOY_MODE}" == "FIRST_DEPLOYMENT" ]] || { echo "STOP: Use Option 3A for EXISTING_SERVICE." >&2; exit 1; }

require_operator_approval "APPROVE_CLOUD_RUN_DEPLOY" "Create private Cloud Run service ${SERVICE_NAME} in ${REGION} (--no-allow-unauthenticated, temporary --max-instances=1)"

gcloud run deploy "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --image="${IMAGE_DIGEST_URI}" \
  --service-account="${SA_EMAIL}" \
  --no-allow-unauthenticated \
  --ingress=all \
  --port=8080 \
  --min-instances=0 \
  --max-instances=1 \
  --set-env-vars="NODE_ENV=production,FIREBASE_PROJECT_ID=${PROJECT_ID},FIREBASE_STORAGE_BUCKET=${PROJECT_ID}.firebasestorage.app,FIREBASE_SERVICE_ACCOUNT_EMAIL=${SA_EMAIL},SUPER_ADMIN_PHONE=+918287195294,ENABLE_DEMO_AUTH=false" \
  --set-secrets="SUPER_ADMIN_PASSWORD_HASH=SUPER_ADMIN_PASSWORD_HASH:latest,SESSION_SECRET=SESSION_SECRET:latest,KIOSK_TOKEN_SECRET=KIOSK_TOKEN_SECRET:latest"

export NEW_REVISION="$(gcloud run services describe "${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${REGION}" --format='value(status.latestReadyRevisionName)')"
export PRIVATE_SERVICE_URL="$(gcloud run services describe "${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${REGION}" --format='value(status.url)')"
[[ -n "${NEW_REVISION}" && -n "${PRIVATE_SERVICE_URL}" ]] || { echo "STOP: Failed to resolve NEW_REVISION or PRIVATE_SERVICE_URL." >&2; exit 1; }

# Verify unauthenticated public requests are BLOCKED (HTTP 403) and inspect complete IAM policy
UNAUTH_CODE="$(curl -s -o /dev/null -w '%{http_code}' "${PRIVATE_SERVICE_URL}/api/auth/admin/config")"
[[ "${UNAUTH_CODE}" == "403" ]] || { echo "STOP: Private first deployment returned HTTP ${UNAUTH_CODE} to unauthenticated request (expected 403)." >&2; exit 1; }
gcloud run services get-iam-policy "${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${REGION}" --format=yaml

# CLI probes work directly against PRIVATE_SERVICE_URL via X-Serverless-Authorization (run_curl).
# Interactive browser testing (Super Admin Password / Owner Phone OTP / Member Phone OTP) MUST use Cloud Run proxy:
#   gcloud run services proxy "${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${REGION}" --port=8080
#   (then browse to http://127.0.0.1:8080 — browsers cannot attach X-Serverless-Authorization natively)
export TEST_URL="${PRIVATE_SERVICE_URL}"
echo "PASS: Private first deployment ready: NEW_REVISION=${NEW_REVISION} | TEST_URL=${TEST_URL}"
```

### 3.1 Verify Revision Service Account, Single-Instance Cap, Secret Mounts, SPA Serving, Security Gates & Structured/Unstructured Startup Logs
```bash
DEPLOYED_SA="$(gcloud run revisions describe "${NEW_REVISION}" --project="${PROJECT_ID}" --region="${REGION}" --format='value(spec.serviceAccountName)')"
[[ "${DEPLOYED_SA}" == "${SA_EMAIL}" ]] || { echo "STOP: Revision SA is '${DEPLOYED_SA}', expected '${SA_EMAIL}'." >&2; exit 1; }
DEPLOYED_MAX_SCALE="$(gcloud run revisions describe "${NEW_REVISION}" --project="${PROJECT_ID}" --region="${REGION}" --format='value(metadata.annotations."autoscaling.knative.dev/maxScale")')"
[[ "${DEPLOYED_MAX_SCALE}" == "1" ]] || { echo "STOP: Revision maxScale is '${DEPLOYED_MAX_SCALE}', expected '1' while snapshot-based persistence is active." >&2; exit 1; }
gcloud run revisions describe "${NEW_REVISION}" --project="${PROJECT_ID}" --region="${REGION}" --format='yaml(spec.containers[0].env)'

# SPA root returns HTTP 200 (via run_curl — supports PUBLIC and PRIVATE services)
[[ "$(run_curl -o /dev/null -w '%{http_code}' "${TEST_URL}/")" == "200" ]] || { echo "STOP: GET / did not return 200." >&2; exit 1; }

# Production auth gates (verified against server/routes.ts)
[[ "$(run_curl -o /dev/null -w '%{http_code}' -X POST "${TEST_URL}/api/auth/admin/setup-password" -H "Content-Type: application/json" -d '{"phone":"8287195294","password":"BlockedTest#123"}')" == "403" ]] || { echo "STOP: /api/auth/admin/setup-password != 403." >&2; exit 1; }
[[ "$(run_curl -o /dev/null -w '%{http_code}' -X POST "${TEST_URL}/api/auth/demo-session" -H "Content-Type: application/json" -d '{"demoKey":"admin"}')" == "403" ]] || { echo "STOP: demo-session != 403." >&2; exit 1; }
[[ "$(run_curl -o /dev/null -w '%{http_code}' -X POST "${TEST_URL}/api/auth/login" -H "Content-Type: application/json" -d '{"email":"wazid999@gmail.com","password":"x"}')" == "403" ]] || { echo "STOP: legacy login != 403." >&2; exit 1; }
[[ "$(run_curl -o /dev/null -w '%{http_code}' -X POST "${TEST_URL}/api/auth/admin/check-phone" -H "Content-Type: application/json" -d '{"phone":"8287195294"}')" == "410" ]] || { echo "STOP: admin check-phone != 410." >&2; exit 1; }
[[ "$(run_curl -o /dev/null -w '%{http_code}' -X POST "${TEST_URL}/api/auth/register" -H "Content-Type: application/json" -d '{}')" == "403" ]] || { echo "STOP: /api/auth/register != 403." >&2; exit 1; }
[[ "$(run_curl -o /dev/null -w '%{http_code}' "${TEST_URL}/api/auth/me")" == "401" ]] || { echo "STOP: unauthenticated /api/auth/me != 401." >&2; exit 1; }
[[ "$(run_curl -o /dev/null -w '%{http_code}' "${TEST_URL}/api/platform/firebase-status")" == "401" ]] || { echo "STOP: unauthenticated /api/platform/firebase-status != 401." >&2; exit 1; }

# Runtime Secret Manager & Firebase Admin config check (public safe fields only)
run_curl -f "${TEST_URL}/api/auth/admin/config" | node -e "
const d = JSON.parse(require('fs').readFileSync(0,'utf8'));
if (
  d.authMethod !== 'PASSWORD_CUSTOM_TOKEN' ||
  d.otpEnabled !== false ||
  d.passwordConfigured !== true ||
  d.passwordProvisioningStatus !== 'provisioned' ||
  d.firebaseAdminInitialized !== true ||
  d.firebaseAdminConfigured !== true ||
  d.firebaseLiveVerified !== true ||
  d.firebaseAdminState !== 'initialized' ||
  d.customTokenSigningAvailable !== true ||
  d.readinessStatus !== 'ready' ||
  d.firebaseProjectId !== 'gymflow-saas-prod'
) {
  console.error('STOP: /api/auth/admin/config failed:', d); process.exit(1);
}
if ('firebaseMissingReason' in d || 'passwordSource' in d) {
  console.error('STOP: /api/auth/admin/config leaked internal diagnostic fields.'); process.exit(1);
}
console.log('PASS: /api/auth/admin/config verified (password provisioned, OTP disabled, Firebase Admin initialized & live-verified, zero internal leaks).');
"

# Wait briefly for Cloud Logging ingestion, then PROVE logs are flowing for NEW_REVISION (fail-closed — no || true)
sleep 15
REV_LOG_COUNT="$(gcloud logging read \
  "resource.type=\"cloud_run_revision\" AND resource.labels.revision_name=\"${NEW_REVISION}\" AND timestamp>=\"${DEPLOY_START_TS}\"" \
  --project="${PROJECT_ID}" --limit=5 --format='value(timestamp)' | wc -l | tr -d ' ')"
[[ "${REV_LOG_COUNT}" -ge 1 ]] || { echo "STOP: Zero Cloud Logging entries found for ${NEW_REVISION} since ${DEPLOY_START_TS} — cannot validate missing-secret absence." >&2; exit 1; }

# Search BOTH unstructured (textPayload) and structured (jsonPayload) log fields for missing-secret startup warnings (fail-closed)
SECRET_WARNINGS="$(gcloud logging read \
  "resource.type=\"cloud_run_revision\" AND resource.labels.revision_name=\"${NEW_REVISION}\" AND timestamp>=\"${DEPLOY_START_TS}\" AND (textPayload:\"GymFlow Security\" OR jsonPayload.message:\"GymFlow Security\" OR \"SESSION_SECRET is missing\" OR \"KIOSK_TOKEN_SECRET is missing\")" \
  --project="${PROJECT_ID}" --limit=5 --format='value(timestamp,textPayload,jsonPayload.message)')"
[[ -z "${SECRET_WARNINGS}" ]] || { echo "STOP: Missing-secret warning detected: ${SECRET_WARNINGS}" >&2; exit 1; }
echo "PASS: Stage 3.1 gates, SPA serving, log ingestion (${REV_LOG_COUNT}+ entries), and zero missing-secret warnings verified on ${NEW_REVISION}."
```

### 3.1b Pre-Login Operator Diagnostics (Initial Password Provisioning & Custom-Token Signing Failures Before Super Admin Login)
Because `GET /api/platform/firebase-status` requires an authenticated **Super Admin**, use this strictly read-only, zero-secret operator diagnostic procedure if `Stage 3.1` fails or initial Super Admin login returns `503` before any Super Admin session exists:

1. **Inspect public safe readiness states (`GET /api/auth/admin/config`):**
   - `passwordProvisioningStatus: "not-provisioned"` / `readinessStatus: "pending-password-provisioning"` → `SUPER_ADMIN_PASSWORD_HASH` is missing, malformed, or not mounted onto `${NEW_REVISION}`.
   - `firebaseAdminInitialized: false` / `readinessStatus: "firebase-admin-not-initialized"` → `FIREBASE_PROJECT_ID` is missing or container is not running with Cloud Run ADC.
   - `firebaseAdminInitialized: true` AND `firebaseAdminState: "token-signing-unavailable"` (or `POST /api/auth/admin/password-login` returns `503 FIREBASE_ADMIN_PERMISSION_DENIED` / `FIREBASE_CUSTOM_TOKEN_ERROR`) → Firebase Admin initialized, but IAM custom-token signing (`iam.serviceAccounts.signBlob`) or Firebase Auth Admin permissions failed.
2. **Diagnose without printing any secret value or hash:**
```bash
# A. Inspect safe public readiness payload (never contains secrets, hashes, or raw IAM errors)
run_curl -f "${TEST_URL}/api/auth/admin/config"

# B. Verify Cloud Run revision service account, env var names, and Secret Manager secretKeyRef mounts (metadata only)
gcloud run revisions describe "${NEW_REVISION}" \
  --project="${PROJECT_ID}" --region="${REGION}" \
  --format='yaml(spec.serviceAccountName,spec.containers[0].env)'

# C. Verify SUPER_ADMIN_PASSWORD_HASH has an ENABLED version and secretAccessor on SA_EMAIL (zero secret value access)
gcloud secrets versions list SUPER_ADMIN_PASSWORD_HASH \
  --filter='state=ENABLED' --project="${PROJECT_ID}" --format='table(name,state,createTime)'
gcloud secrets get-iam-policy SUPER_ADMIN_PASSWORD_HASH \
  --project="${PROJECT_ID}" --format=yaml

# D. Verify token-signing prerequisites (iamcredentials API + self-scoped roles/iam.serviceAccountTokenCreator)
gcloud services list --enabled --project="${PROJECT_ID}" \
  --filter='config.name:(iamcredentials.googleapis.com OR identitytoolkit.googleapis.com OR firestore.googleapis.com)' \
  --format='value(config.name)'
gcloud iam service-accounts get-iam-policy "${SA_EMAIL}" \
  --project="${PROJECT_ID}" --format=yaml

# E. Read sanitized [GymFlow FirebaseAdmin] server diagnostics from Cloud Logging (keys/tokens/hashes redacted by server)
gcloud logging read \
  "resource.type=\"cloud_run_revision\" AND resource.labels.revision_name=\"${NEW_REVISION}\" AND timestamp>=\"${DEPLOY_START_TS}\" AND (textPayload:\"GymFlow FirebaseAdmin\" OR jsonPayload.message:\"GymFlow FirebaseAdmin\" OR severity>=ERROR)" \
  --project="${PROJECT_ID}" --limit=20 \
  --format='table(timestamp,severity,textPayload,jsonPayload.message)'
```
- **Remediation:**
  - If `SUPER_ADMIN_PASSWORD_HASH` has no `ENABLED` version or failed format validation, run **Gate 1B.5** (which verifies exact `<32-hex-salt>:<128-hex-key>` scrypt compatibility with `server/demoAdminAuth.ts` + `server/auth.ts`) and redeploy a new Cloud Run revision referencing `SUPER_ADMIN_PASSWORD_HASH:latest`.
  - If Cloud Logging reports `auth/insufficient-permission`, `PERMISSION_DENIED`, or `iam.serviceAccounts.signBlob` denial, re-run **Gate 1B.1** (`iamcredentials.googleapis.com`) and **Gate 1B.2** (self-scoped `roles/iam.serviceAccountTokenCreator` on `${SA_EMAIL}` + project `roles/firebaseauth.admin` + `roles/datastore.user`), wait ~60s for IAM propagation, and re-test Super Admin login.

### 3.2 Expanded Strictly Read-Only Canary Verification (Zero Synthetic Production Records)
Obtain existing user tokens (`SUPER_ADMIN_BEARER`, `OWNER_BEARER`, `OWNER_GYM_ID`, `OTHER_GYM_ID` if >1 gym exists, `MEMBER_BEARER`) and export them without printing. (If `SERVICE_ACCESS_MODE=PRIVATE`, sign in interactively via `gcloud run services proxy` on `http://127.0.0.1:8080`, then run CLI probes below via `run_curl`.)

```bash
verify_live_stack() {
  local TARGET_URL="$1"
  echo "=== Running Strictly Read-Only Verification against ${TARGET_URL} (mode=${SERVICE_ACCESS_MODE}) ==="

  # 1. Super Admin Auth (/api/auth/me) + Live Firebase Admin / Firestore / Shared Security State Probe
  run_curl -f -H "Authorization: Bearer ${SUPER_ADMIN_BEARER}" "${TARGET_URL}/api/auth/me" | node -e "
    const d = JSON.parse(require('fs').readFileSync(0,'utf8'));
    if (!d.user || d.user.role !== 'SUPER_ADMIN') { console.error('STOP: /api/auth/me not SUPER_ADMIN'); process.exit(1); }
  "

  run_curl -f -H "Authorization: Bearer ${SUPER_ADMIN_BEARER}" "${TARGET_URL}/api/platform/firebase-status?probe=live" | node -e "
    const d = JSON.parse(require('fs').readFileSync(0,'utf8'));
    const p = d.liveProbe || {};
    console.log('Firebase live probe:', JSON.stringify({
      liveVerified: d.liveVerified,
      authCustomTokenOk: p.authCustomTokenOk,
      firestoreReadOk: p.firestoreReadOk,
      storageBucketOk: p.storageBucketOk,
      runtimeProjectMismatch: p.runtimeProjectMismatch,
      demoAuthEnabled: d.demoAuthEnabled,
      sharedSecurityStateBackend: d.sharedSecurityStateBackend,
      credentialSource: d.credentialSource
    }));
    if (!d.liveVerified || !p.authCustomTokenOk || !p.firestoreReadOk || d.demoAuthEnabled !== false || d.sharedSecurityStateBackend !== 'firestore-systemConfig' || p.runtimeProjectMismatch) {
      console.error('STOP: Live Firebase assertions failed.'); process.exit(1);
    }
  "

  # 2. Super Admin Strictly Read-Only Platform Route (/api/platform/plans — zero invoice side effects)
  [[ "$(run_curl -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${SUPER_ADMIN_BEARER}" "${TARGET_URL}/api/platform/plans")" == "200" ]] || \
    { echo "STOP: Super Admin /api/platform/plans failed." >&2; exit 1; }
  echo "PASS: Super Admin custom-token auth, Firebase Admin live probe, and read-only platform read verified."

  # 3. Owner Auth + Read-Only Gyms, Workspace Context, Settings, Members, Financials & Attendance
  [[ "$(run_curl -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${OWNER_BEARER}" "${TARGET_URL}/api/owner/gyms")" == "200" ]] || \
    { echo "STOP: Owner /api/owner/gyms failed." >&2; exit 1; }
  [[ "$(run_curl -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${OWNER_BEARER}" "${TARGET_URL}/api/gym/${OWNER_GYM_ID}/workspace-context")" == "200" ]] || \
    { echo "STOP: Owner /workspace-context failed." >&2; exit 1; }
  [[ "$(run_curl -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${OWNER_BEARER}" "${TARGET_URL}/api/gym/${OWNER_GYM_ID}/settings")" == "200" ]] || \
    { echo "STOP: Owner /settings failed." >&2; exit 1; }
  [[ "$(run_curl -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${OWNER_BEARER}" "${TARGET_URL}/api/gym/${OWNER_GYM_ID}/members")" == "200" ]] || \
    { echo "STOP: Owner /members failed." >&2; exit 1; }
  [[ "$(run_curl -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${OWNER_BEARER}" "${TARGET_URL}/api/gym/${OWNER_GYM_ID}/financials")" == "200" ]] || \
    { echo "STOP: Owner /financials failed." >&2; exit 1; }
  [[ "$(run_curl -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${OWNER_BEARER}" "${TARGET_URL}/api/gym/${OWNER_GYM_ID}/attendance")" == "200" ]] || \
    { echo "STOP: Owner /attendance failed." >&2; exit 1; }
  echo "PASS: Owner Phone OTP auth and all read-only gym workflows verified."

  # 4. Member Auth + Read-Only Self-Dashboard
  [[ "$(run_curl -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${MEMBER_BEARER}" "${TARGET_URL}/api/member/dashboard")" == "200" ]] || \
    { echo "STOP: Member /api/member/dashboard failed." >&2; exit 1; }
  echo "PASS: Member Phone OTP auth & self-dashboard read verified."

  # 5. Strictly Read-Only Tenant Isolation & Role Boundary Enforcement (all must return 403)
  if [[ -n "${OTHER_GYM_ID:-}" ]]; then
    for SUBPATH in workspace-context settings members financials attendance; do
      local CODE
      CODE="$(run_curl -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${OWNER_BEARER}" "${TARGET_URL}/api/gym/${OTHER_GYM_ID}/${SUBPATH}")"
      [[ "${CODE}" == "403" ]] || { echo "STOP: Tenant isolation breach! Owner accessed ${OTHER_GYM_ID}/${SUBPATH} with HTTP ${CODE}." >&2; exit 1; }
    done
    echo "PASS: Cross-gym tenant isolation verified (403 on all other-gym endpoints)."
  else
    echo "NOTE: OTHER_GYM_ID not exported — export a second existing gym ID if >1 gym exists to verify cross-gym 403 isolation."
  fi

  local OWN_ADMIN_CODE MEM_GYM_CODE MEM_ADMIN_CODE
  OWN_ADMIN_CODE="$(run_curl -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${OWNER_BEARER}" "${TARGET_URL}/api/platform/plans")"
  MEM_GYM_CODE="$(run_curl -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${MEMBER_BEARER}" "${TARGET_URL}/api/gym/${OWNER_GYM_ID}/members")"
  MEM_ADMIN_CODE="$(run_curl -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${MEMBER_BEARER}" "${TARGET_URL}/api/platform/plans")"
  [[ "${OWN_ADMIN_CODE}" == "403" && "${MEM_GYM_CODE}" == "403" && "${MEM_ADMIN_CODE}" == "403" ]] || \
    { echo "STOP: Role boundary breach! owner->platform=${OWN_ADMIN_CODE}, member->gym=${MEM_GYM_CODE}, member->platform=${MEM_ADMIN_CODE}." >&2; exit 1; }
  echo "PASS: Role boundaries verified (403 on unauthorized role routes)."
}

verify_live_stack "${TEST_URL}"
```

---

## Stage 4 — Staged Traffic Rollout (Gates 5A/5B/5C or Gate 6) with Timestamped Revision-Pinned Health & Log Verification

### Shared Timestamped, Revision-Pinned Health-Observation Helper (Used in Stage 4 & Stage 6)
Records an exact UTC start timestamp (`OBS_START_TS`) and unique per-tick probe correlation token (`obs=<runId>_<i>`), targets `${REV_URL}` directly via `run_curl`, and verifies fail-closed in Cloud Logging that:
1. Request logs for `${REV}` generated **after `TICK_START_TS`** contain our unique `obs=<runId>_<i>` request (`PROBE_MATCH_COUNT >= 1`), preventing stale or empty logs from producing a false PASS.
2. Total request logs for `${REV}` since `OBS_START_TS` are non-empty (`REQ_COUNT >= 1`).
3. Zero `5xx` or `severity>=ERROR` entries occurred on `${REV}` since `OBS_START_TS`.

```bash
observe_revision_health() {
  local REV="$1"
  local REV_URL="$2"
  local WINDOW_MINUTES="$3"

  [[ -n "${SUPER_ADMIN_BEARER:-}" ]] || { echo "STOP: SUPER_ADMIN_BEARER must be exported for authenticated application health checks." >&2; exit 1; }

  local OBS_START_TS OBS_RUN_ID
  OBS_START_TS="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  OBS_RUN_ID="obs$(date -u +%s)"
  echo "Observing revision ${REV} via ${REV_URL} (mode=${SERVICE_ACCESS_MODE}) for ${WINDOW_MINUTES}m starting at ${OBS_START_TS}..."

  for ((i=1; i<=WINDOW_MINUTES; i++)); do
    local TICK_START_TS TICK_TOKEN
    TICK_START_TS="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    TICK_TOKEN="${OBS_RUN_ID}_${i}"

    local SPA_CODE CFG_CODE ME_CODE FB_CODE PLANS_CODE
    SPA_CODE="$(run_curl -o /dev/null -w '%{http_code}' "${REV_URL}/")"
    CFG_CODE="$(run_curl -o /tmp/gf_cfg.json -w '%{http_code}' "${REV_URL}/api/auth/admin/config?obs=${TICK_TOKEN}")"
    ME_CODE="$(run_curl -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${SUPER_ADMIN_BEARER}" "${REV_URL}/api/auth/me")"
    FB_CODE="$(run_curl -o /tmp/gf_fb.json -w '%{http_code}' -H "Authorization: Bearer ${SUPER_ADMIN_BEARER}" "${REV_URL}/api/platform/firebase-status?probe=live")"
    PLANS_CODE="$(run_curl -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${SUPER_ADMIN_BEARER}" "${REV_URL}/api/platform/plans")"

    if [[ "${SPA_CODE}" != "200" || "${CFG_CODE}" != "200" || "${ME_CODE}" != "200" || "${FB_CODE}" != "200" || "${PLANS_CODE}" != "200" ]]; then
      echo "STOP: Direct revision health check failed on ${REV} (SPA=${SPA_CODE}, config=${CFG_CODE}, me=${ME_CODE}, firebase=${FB_CODE}, plans=${PLANS_CODE}). Execute Rollback B!" >&2
      exit 1
    fi

    node -e "
      const fs = require('fs');
      const cfg = JSON.parse(fs.readFileSync('/tmp/gf_cfg.json','utf8'));
      const fb = JSON.parse(fs.readFileSync('/tmp/gf_fb.json','utf8'));
      const p = fb.liveProbe || {};
      if (!cfg.passwordConfigured || !cfg.firebaseLiveVerified || cfg.otpEnabled !== false) process.exit(1);
      if (!fb.liveVerified || !p.authCustomTokenOk || !p.firestoreReadOk || fb.demoAuthEnabled !== false || fb.sharedSecurityStateBackend !== 'firestore-systemConfig' || p.runtimeProjectMismatch) process.exit(1);
    " || { echo "STOP: Application health payload assertion failed on ${REV}. Execute Rollback B!" >&2; exit 1; }

    sleep 60

    # Fail-closed Cloud Logging queries (no || true)
    local PROBE_MATCH_COUNT REQ_COUNT ERR_COUNT
    PROBE_MATCH_COUNT="$(gcloud logging read \
      "resource.type=\"cloud_run_revision\" AND resource.labels.revision_name=\"${REV}\" AND logName=\"projects/${PROJECT_ID}/logs/run.googleapis.com%2Frequests\" AND timestamp>=\"${TICK_START_TS}\" AND httpRequest.requestUrl:\"obs=${TICK_TOKEN}\"" \
      --project="${PROJECT_ID}" --format='value(timestamp)' | wc -l | tr -d ' ')"

    REQ_COUNT="$(gcloud logging read \
      "resource.type=\"cloud_run_revision\" AND resource.labels.revision_name=\"${REV}\" AND logName=\"projects/${PROJECT_ID}/logs/run.googleapis.com%2Frequests\" AND timestamp>=\"${OBS_START_TS}\"" \
      --project="${PROJECT_ID}" --format='value(timestamp)' | wc -l | tr -d ' ')"

    ERR_COUNT="$(gcloud logging read \
      "resource.type=\"cloud_run_revision\" AND resource.labels.revision_name=\"${REV}\" AND timestamp>=\"${OBS_START_TS}\" AND (httpRequest.status>=500 OR severity>=ERROR)" \
      --project="${PROJECT_ID}" --format='value(timestamp)' | wc -l | tr -d ' ')"

    echo "  [Minute ${i}/${WINDOW_MINUTES}] rev=${REV} | SPA/cfg/me/fb/plans=200 | tick_probe_matched=${PROBE_MATCH_COUNT} | rev_reqs_since_${OBS_START_TS}=${REQ_COUNT} | rev_5xx_or_ERROR=${ERR_COUNT}"

    if [[ "${PROBE_MATCH_COUNT}" -lt 1 || "${REQ_COUNT}" -lt 1 ]]; then
      echo "STOP: Revision ${REV} did not record current probe request (obs=${TICK_TOKEN}) after ${TICK_START_TS} — never treat stale or empty logs as healthy!" >&2
      exit 1
    fi
    if [[ "${ERR_COUNT}" -gt 0 ]]; then
      echo "STOP: ${ERR_COUNT} 5xx/ERROR log entries detected on ${REV} since ${OBS_START_TS}. Execute Rollback B immediately!" >&2
      exit 1
    fi
  done

  rm -f /tmp/gf_cfg.json /tmp/gf_fb.json
  echo "PASS: ${REV} passed ${WINDOW_MINUTES}m timestamped observation (since ${OBS_START_TS}) with confirmed probe delivery and 0 errors."
}
```

### Case A — `DEPLOY_MODE=EXISTING_SERVICE` (Read-Only `0%` Canary Verification → Atomic `100%` Cutover; Split-Traffic Writes Strictly Prohibited)
> **Single-Writer Persistence Guard (F7):** While GymFlow runs snapshot-based persistence with `--max-instances=1`, **DO NOT** split live write traffic (`10%/90%` or `50%/50%`) across two simultaneous revisions. Two revisions receiving concurrent writes hold independent in-memory snapshots (which would trigger HTTP `409 FIRESTORE_CONFLICT_STALE_WRITE` optimistic-concurrency rejections). Instead, verify the new revision at `0%` production traffic using read-only checks on its pinned `CANARY_URL`, then perform an **atomic `100%` cutover** after explicit operator approval.

```bash
[[ -n "${PREVIOUS_REVISION}" && "${PREVIOUS_REVISION}" != "${NEW_REVISION}" ]] || \
  { echo "STOP: PREVIOUS_REVISION missing or equals NEW_REVISION." >&2; exit 1; }
PREV_READY="$(gcloud run revisions describe "${PREVIOUS_REVISION}" \
  --project="${PROJECT_ID}" --region="${REGION}" --format=json \
  | node -e "const r=JSON.parse(require('fs').readFileSync(0,'utf8')); const c=(r.status&&r.status.conditions||[]).find(x=>x.type==='Ready'); console.log(c?c.status:'Unknown');")"
[[ "${PREV_READY}" == "True" ]] || { echo "STOP: PREVIOUS_REVISION is not Ready (status=${PREV_READY})." >&2; exit 1; }

export PREVIOUS_IMAGE_DIGEST="$(gcloud run revisions describe "${PREVIOUS_REVISION}" \
  --project="${PROJECT_ID}" --region="${REGION}" --format='value(spec.containers[0].image)')"
[[ -n "${PREVIOUS_IMAGE_DIGEST}" ]] || { echo "STOP: Could not capture PREVIOUS_IMAGE_DIGEST for cold-start rollback." >&2; exit 1; }

export SERVICE_URL="$(gcloud run services describe "${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${REGION}" --format='value(status.url)')"

verify_canary_tag_pinned() {
  local PINNED_URL
  PINNED_URL="$(gcloud run services describe "${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${REGION}" --format=json \
    | node -e "const s=JSON.parse(require('fs').readFileSync(0,'utf8')); const t=(s.status&&s.status.traffic||[]).find(x=>x.tag==='canary' && x.revisionName===process.env.NEW_REVISION); console.log((t&&t.url)||'');")"
  [[ -n "${PINNED_URL}" ]] || { echo "STOP: canary tag is no longer pinned to ${NEW_REVISION}." >&2; exit 1; }
  export CANARY_URL="${PINNED_URL}"
}

# Gate 5A: 0% Production Traffic Read-Only Canary Verification (10-minute observation pinned to CANARY_URL -> NEW_REVISION)
# NEVER send write traffic to two revisions simultaneously (no 10/90 or 50/50 split while snapshot persistence is active).
verify_canary_tag_pinned
observe_revision_health "${NEW_REVISION}" "${CANARY_URL}" 10

# Gate 5B: Atomic 100% Cutover to New Revision (10-minute stability observation; PREVIOUS_IMAGE_DIGEST retained for cold-start rollback)
require_operator_approval "APPROVE_TRAFFIC_100" "Atomically shift 100% production traffic from ${PREVIOUS_REVISION} to ${NEW_REVISION} (zero split-traffic write overlap)"
gcloud run services update-traffic "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" --region="${REGION}" \
  --to-revisions="${NEW_REVISION}=100" \
  --update-tags="canary=${NEW_REVISION}"
verify_canary_tag_pinned
observe_revision_health "${NEW_REVISION}" "${CANARY_URL}" 10

gcloud run services describe "${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${REGION}" \
  --format='table(status.traffic[].revisionName,status.traffic[].percent,status.traffic[].tag)'
```

### Case B — `DEPLOY_MODE=FIRST_DEPLOYMENT` (Private Observation First, Gate 6 Public Access & Fail-Closed Complete IAM Audit)
```bash
# 4B.1 Run a 5-minute revision-pinned observation WHILE STILL PRIVATE (via X-Serverless-Authorization)
observe_revision_health "${NEW_REVISION}" "${PRIVATE_SERVICE_URL}" 5

# 4B.2 Gate 6 — Explicit interactive approval gate before opening public invoker access
require_operator_approval "APPROVE_PUBLIC_ACCESS" "Grant roles/run.invoker to allUsers on ${SERVICE_NAME} in ${REGION}"

gcloud run services add-iam-policy-binding "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" --region="${REGION}" \
  --member="allUsers" --role="roles/run.invoker"

# 4B.3 Fail-closed complete Cloud Run IAM policy audit (no || true)
echo "Complete Cloud Run IAM policy after public-access change:"
gcloud run services get-iam-policy "${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${REGION}" --format=yaml

UNEXPECTED_PUBLIC_ROLES="$(gcloud run services get-iam-policy "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" --region="${REGION}" \
  --flatten="bindings[].members" \
  --filter="(bindings.members=allUsers OR bindings.members=allAuthenticatedUsers) AND NOT (bindings.members=allUsers AND bindings.role=roles/run.invoker)" \
  --format="value(bindings.role,bindings.members)")"
[[ -z "${UNEXPECTED_PUBLIC_ROLES}" ]] || { echo "STOP: Unexpected public/broad IAM binding detected: ${UNEXPECTED_PUBLIC_ROLES}" >&2; exit 1; }

export SERVICE_ACCESS_MODE="PUBLIC"
export SERVICE_URL="${PRIVATE_SERVICE_URL}"
observe_revision_health "${NEW_REVISION}" "${SERVICE_URL}" 5
```

---

## Stage 5 — Complete Multi-File Firestore Ruleset Backup & Hardened Rules Deployment (Gate 7)

> Execute **ONLY AFTER Stage 4 confirms `100%` of production traffic is serving cleanly from `${NEW_REVISION}`**.

```bash
# Hard stop guard: verify 100% traffic is currently on NEW_REVISION
LIVE_100_REV="$(gcloud run services describe "${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${REGION}" --format=json \
  | node -e "const s=JSON.parse(require('fs').readFileSync(0,'utf8')); const t=(s.status&&s.status.traffic||[]).find(x=>Number(x.percent)===100); console.log((t&&t.revisionName)||'');")"
[[ "${LIVE_100_REV}" == "${NEW_REVISION}" ]] || \
  { echo "STOP: 100% traffic is NOT on ${NEW_REVISION} (found '${LIVE_100_REV}'). Never deploy hardened rules while an older backend serves traffic." >&2; exit 1; }

# 5.1 Discover exact Firestore release name & back up EVERY source file + full ruleset JSON manifest
export BACKUP_RULES_DIR="deploy/backups/firestore-ruleset-${BACKUP_TIMESTAMP}"
mkdir -p "${BACKUP_RULES_DIR}/files"

ACCESS_TOKEN="$(gcloud auth print-access-token)"
export RELEASE_NAME="projects/${PROJECT_ID}/releases/cloud.firestore"

# Confirm release exists in project's releases list
curl -sf -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  "https://firebaserules.googleapis.com/v1/projects/${PROJECT_ID}/releases" \
  | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); const names=(d.releases||[]).map(r=>r.name); console.log('Discovered releases:', names); if(!names.includes(process.env.RELEASE_NAME)) { console.error('STOP: Expected release not found:', process.env.RELEASE_NAME); process.exit(1); }"

export ACTIVE_RULESET="$(curl -sf -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  "https://firebaserules.googleapis.com/v1/${RELEASE_NAME}" \
  | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.rulesetName || '');")"
[[ -n "${ACTIVE_RULESET}" ]] || { echo "STOP: Failed to retrieve ACTIVE_RULESET." >&2; exit 1; }

# Fetch full ruleset JSON and persist ALL source files (never only files[0]) plus SHA-256 manifest
curl -sf -H "Authorization: Bearer ${ACCESS_TOKEN}" "https://firebaserules.googleapis.com/v1/${ACTIVE_RULESET}" \
  > "${BACKUP_RULES_DIR}/ruleset.json"
[[ -s "${BACKUP_RULES_DIR}/ruleset.json" ]] || { echo "STOP: Retrieved ruleset JSON is empty." >&2; exit 1; }

BACKUP_RULES_DIR="${BACKUP_RULES_DIR}" RELEASE_NAME="${RELEASE_NAME}" ACTIVE_RULESET="${ACTIVE_RULESET}" node -e "
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const dir = process.env.BACKUP_RULES_DIR;
const raw = fs.readFileSync(path.join(dir, 'ruleset.json'), 'utf8');
const ruleset = JSON.parse(raw);
const files = (ruleset.source && Array.isArray(ruleset.source.files)) ? ruleset.source.files : [];
if (files.length === 0) {
  console.error('STOP: Active ruleset contains 0 source files.');
  process.exit(1);
}

const manifestFiles = [];
files.forEach((f, idx) => {
  if (!f || typeof f.name !== 'string' || !f.name.trim() || typeof f.content !== 'string' || f.content.length === 0) {
    console.error('STOP: Source file at index ' + idx + ' is missing name or content.');
    process.exit(1);
  }
  const safeBase = path.basename(f.name).replace(/[^a-zA-Z0-9._-]/g, '_');
  const savedName = String(idx).padStart(2, '0') + '_' + safeBase;
  const savedPath = path.join(dir, 'files', savedName);
  fs.writeFileSync(savedPath, f.content, 'utf8');
  manifestFiles.push({
    index: idx,
    originalName: f.name,
    savedPath,
    bytes: Buffer.byteLength(f.content, 'utf8'),
    sha256: crypto.createHash('sha256').update(f.content, 'utf8').digest('hex'),
  });
});

const manifest = {
  releaseName: process.env.RELEASE_NAME,
  rulesetName: process.env.ACTIVE_RULESET,
  createTime: ruleset.createTime || null,
  fileCount: manifestFiles.length,
  files: manifestFiles,
};
fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
console.log('BACKUP VERIFIED: ' + manifestFiles.length + ' ruleset source file(s) backed up to ' + dir);
manifestFiles.forEach((m) => console.log('  [' + m.index + '] ' + m.originalName + ' -> ' + m.savedPath + ' (' + m.bytes + ' bytes, sha256=' + m.sha256.slice(0, 12) + '...)'));
"

export BACKUP_RULES_FILE_COUNT="$(node -e "const m=JSON.parse(require('fs').readFileSync(process.env.BACKUP_RULES_DIR+'/manifest.json','utf8')); console.log(m.fileCount);")"
export BACKUP_RULES_FILE="$(node -e "const m=JSON.parse(require('fs').readFileSync(process.env.BACKUP_RULES_DIR+'/manifest.json','utf8')); console.log(m.fileCount===1 ? m.files[0].savedPath : '');")"
echo "PRESERVED RELEASE NAME: ${RELEASE_NAME}"
echo "PRESERVED PREVIOUS RULESET ID FOR ROLLBACK: ${ACTIVE_RULESET}"
echo "PRESERVED BACKUP DIRECTORY: ${BACKUP_RULES_DIR} (${BACKUP_RULES_FILE_COUNT} file(s))"

# 5.2 Gate 7 — Explicit operator approval before deploying hardened Firestore rules
require_operator_approval "APPROVE_FIRESTORE_RULES_DEPLOY" "Deploy hardened firestore.rules to ${PROJECT_ID} (100% traffic verified on ${NEW_REVISION}; full backup verified at ${BACKUP_RULES_DIR})"

export RULES_DEPLOY_START_TS="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
firebase deploy --only firestore:rules --project "${PROJECT_ID}"

# 5.3 Verify active ruleset advanced cleanly
ACCESS_TOKEN="$(gcloud auth print-access-token)"
export NEW_RULESET="$(curl -sf -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  "https://firebaserules.googleapis.com/v1/${RELEASE_NAME}" \
  | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.rulesetName || '');")"
echo "Previous ruleset: ${ACTIVE_RULESET}"
echo "New active ruleset: ${NEW_RULESET}"
[[ -n "${NEW_RULESET}" && "${NEW_RULESET}" != "${ACTIVE_RULESET}" ]] || { echo "STOP: Deployed ruleset did not advance." >&2; exit 1; }
```

---

## Stage 6 — Repeat Complete Live Verification After Hardened Firestore Rules Deployment

```bash
# 6.1 Re-run complete strictly read-only verification suite against live SERVICE_URL (supports PUBLIC & PRIVATE via run_curl)
verify_live_stack "${SERVICE_URL}"

# 6.2 Observe NEW_REVISION for 5 minutes post-rules-deploy (timestamped, probe-matched, 0 errors)
POST_RULES_TARGET="${CANARY_URL:-${SERVICE_URL}}"
observe_revision_health "${NEW_REVISION}" "${POST_RULES_TARGET}" 5

# 6.3 Fail-closed search across BOTH structured and unstructured log fields since RULES_DEPLOY_START_TS for PERMISSION_DENIED
PERM_DENIED_LOGS="$(gcloud logging read \
  "resource.type=\"cloud_run_revision\" AND resource.labels.revision_name=\"${NEW_REVISION}\" AND timestamp>=\"${RULES_DEPLOY_START_TS}\" AND (textPayload:\"PERMISSION_DENIED\" OR jsonPayload.message:\"PERMISSION_DENIED\" OR jsonPayload.code:\"PERMISSION_DENIED\" OR jsonPayload.error:\"PERMISSION_DENIED\" OR protoPayload.status.message:\"PERMISSION_DENIED\" OR \"FIRESTORE_PERMISSION_DENIED\" OR \"FIREBASE_ADMIN_PERMISSION_DENIED\")" \
  --project="${PROJECT_ID}" --limit=10 --format='value(timestamp,textPayload,jsonPayload.message,jsonPayload.code)')"
if [[ -n "${PERM_DENIED_LOGS}" ]]; then
  echo "STOP: Firestore PERMISSION_DENIED detected on ${NEW_REVISION} since ${RULES_DEPLOY_START_TS} — trigger Rollback A immediately!" >&2
  echo "${PERM_DENIED_LOGS}" >&2
  exit 1
fi

# 6.4 Final auth-lifecycle check: Super Admin logout revokes Bearer token across Cloud Run instances
LOGOUT_CODE="$(run_curl -o /dev/null -w '%{http_code}' -X POST -H "Authorization: Bearer ${SUPER_ADMIN_BEARER}" "${SERVICE_URL}/api/auth/logout")"
[[ "${LOGOUT_CODE}" == "200" ]] || { echo "STOP: /api/auth/logout returned ${LOGOUT_CODE}." >&2; exit 1; }
POST_LOGOUT_CODE="$(run_curl -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${SUPER_ADMIN_BEARER}" "${SERVICE_URL}/api/auth/me")"
[[ "${POST_LOGOUT_CODE}" == "401" ]] || { echo "STOP: Revoked Super Admin token was not rejected (HTTP ${POST_LOGOUT_CODE})." >&2; exit 1; }
echo "PASS: Super Admin logout revocation verified (HTTP 200 logout -> HTTP 401 on /api/auth/me)."

echo "=== PRODUCTION ROLLOUT VERIFIED COMPLETE ==="
echo "Cloud Run Region:       ${REGION}"
echo "Firestore Location:     ${FIRESTORE_LOCATION}"
echo "Service Access Mode:    ${SERVICE_ACCESS_MODE}"
echo "Deployed Revision:      ${NEW_REVISION}"
echo "Preserved Prev Rev:     ${PREVIOUS_REVISION:-<first deployment>}"
echo "Service Config Backup:  ${SERVICE_CONFIG_BACKUP:-<first deployment>}"
echo "Deployed Ruleset:       ${NEW_RULESET}"
echo "Preserved Prev Ruleset: ${ACTIVE_RULESET}"
echo "Rules Backup Dir:       ${BACKUP_RULES_DIR} (${BACKUP_RULES_FILE_COUNT} file(s))"
```

---

## Complete Rollback Procedures & Dual-Rollback Decision Matrix (Fail-Closed Verification)

### When Are BOTH Rollbacks Required?

| Failure Timing & Symptom | Required Rollback Action | Mandatory Order |
|---|---|---|
| Failure during **Stage 3 or Stage 4** (before Stage 5 rules deployment) | **Rollback B ONLY** (Cloud Run traffic revert or first-deployment lockdown) | Rollback B only (production Firestore rules were never modified). |
| Failure during **Stage 5 or Stage 6** caused solely by Firestore `PERMISSION_DENIED` while `NEW_REVISION` is healthy | **Rollback A FIRST** (Firestore rules revert), then re-verify | Rollback A only if re-verification passes. |
| Failure **AFTER Stage 5** (hardened rules already deployed) requiring Cloud Run revert to `${PREVIOUS_REVISION}` | **BOTH Rollback A AND Rollback B are MANDATORY** | **1. Rollback A (Firestore rules) FIRST** -> verify restored ruleset -> **2. Rollback B (Cloud Run traffic) SECOND**. Never route traffic back to `${PREVIOUS_REVISION}` while hardened rules remain active, because the older backend may depend on pre-hardening permissions. |

---

### Rollback A — Revert Firestore Rules

> **Validation Status Note:** Option A's HTTP method (`PATCH`), path (`v1/{+name}`), and `UpdateReleaseRequest` JSON body (`{ "release": { "name", "rulesetName" }, "updateMask": "rulesetName" }`) were verified against the live official Google Discovery Document (`https://firebaserules.googleapis.com/$discovery/rest?version=v1`) and corroborated against `firebase-tools/lib/gcp/rules.js`. **Neither Option A nor Option B has been live-executed against `gymflow-saas-prod`** because live production mutation is prohibited prior to authorized deployment.

**Option A — Instant release pointer revert to preserved `${ACTIVE_RULESET}` (REST API `firebaserules.projects.releases.patch`; preserves single-file AND multi-file rulesets identically):**
```bash
[[ -n "${RELEASE_NAME:-}" && -n "${ACTIVE_RULESET:-}" ]] || { echo "STOP: RELEASE_NAME or ACTIVE_RULESET is not set." >&2; exit 1; }
ACCESS_TOKEN="$(gcloud auth print-access-token)"
curl -sf -X PATCH \
  -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  -H "Content-Type: application/json" \
  "https://firebaserules.googleapis.com/v1/${RELEASE_NAME}" \
  -d "{\"release\":{\"name\":\"${RELEASE_NAME}\",\"rulesetName\":\"${ACTIVE_RULESET}\"},\"updateMask\":\"rulesetName\"}"

RESTORED_RULESET="$(curl -sf -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  "https://firebaserules.googleapis.com/v1/${RELEASE_NAME}" \
  | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.rulesetName || '');")"
[[ "${RESTORED_RULESET}" == "${ACTIVE_RULESET}" ]] || { echo "STOP: Rules rollback verification failed (got '${RESTORED_RULESET}', expected '${ACTIVE_RULESET}')." >&2; exit 1; }
echo "PASS: Firestore rules reverted and verified at ${RESTORED_RULESET}."
```

**Option B — CLI rollback from verified backup directory `${BACKUP_RULES_DIR}` (single-file guard; multi-file rulesets MUST use Option A):**
```bash
[[ -n "${BACKUP_RULES_DIR:-}" && -s "${BACKUP_RULES_DIR}/manifest.json" ]] || { echo "STOP: BACKUP_RULES_DIR/manifest.json missing or empty." >&2; exit 1; }
FILE_COUNT="$(node -e "const m=JSON.parse(require('fs').readFileSync(process.env.BACKUP_RULES_DIR+'/manifest.json','utf8')); console.log(m.fileCount);")"
if [[ "${FILE_COUNT}" -ne 1 ]]; then
  echo "STOP: Previous ruleset contained ${FILE_COUNT} source files. Use Rollback A Option A (firebaserules.projects.releases.patch to ${ACTIVE_RULESET}) or recreate the full ruleset from ${BACKUP_RULES_DIR}/ruleset.json so no auxiliary files are lost." >&2
  exit 1
fi
SINGLE_FILE="$(node -e "const m=JSON.parse(require('fs').readFileSync(process.env.BACKUP_RULES_DIR+'/manifest.json','utf8')); console.log(m.files[0].savedPath);")"
[[ -s "${SINGLE_FILE}" ]] || { echo "STOP: Single backup rules file '${SINGLE_FILE}' is missing or empty." >&2; exit 1; }

cp "${SINGLE_FILE}" firestore.rules
firebase deploy --only firestore:rules --project "${PROJECT_ID}"

ACCESS_TOKEN="$(gcloud auth print-access-token)"
REDEPLOYED_RULESET="$(curl -sf -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  "https://firebaserules.googleapis.com/v1/${RELEASE_NAME}" \
  | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.rulesetName || '');")"
[[ -n "${REDEPLOYED_RULESET}" ]] || { echo "STOP: Failed to confirm restored ruleset via Firebase Rules API." >&2; exit 1; }
echo "PASS: Restored rules deployed from ${SINGLE_FILE} (active ruleset=${REDEPLOYED_RULESET})."
```

**Option C — Manual Firebase Console fallback:**
Firebase Console (`gymflow-saas-prod`) → Firestore Database → Rules → **Version history** → select the pre-deployment ruleset matching `${ACTIVE_RULESET}` → **Restore**.

---

### Rollback B — Revert Cloud Run Traffic / Emergency Lockdown (Fail-Closed Verification)

**When `DEPLOY_MODE=EXISTING_SERVICE` (cold-start rollback from `${PREVIOUS_IMAGE_DIGEST}` with `--max-instances=1` so the rollback container freshly hydrates Firestore state instead of reusing a stale warm snapshot from `${PREVIOUS_REVISION}`):**
> **Warm-Revision Rollback Guard (F7):** Routing traffic back to an already-warm `${PREVIOUS_REVISION}` container that predates writes committed by `${NEW_REVISION}` risks stale in-memory state (which optimistic concurrency `_persistVersion` will reject with HTTP `409` and force re-hydration). Deploying a **fresh revision** from `${PREVIOUS_IMAGE_DIGEST}` with `--no-traffic` → atomic `100%` cutover guarantees a clean cold-start Firestore hydration on startup.

```bash
[[ -n "${PREVIOUS_REVISION:-}" ]] || { echo "STOP: PREVIOUS_REVISION is not set." >&2; exit 1; }
PREVIOUS_IMAGE_DIGEST="${PREVIOUS_IMAGE_DIGEST:-$(gcloud run revisions describe "${PREVIOUS_REVISION}" \
  --project="${PROJECT_ID}" --region="${REGION}" --format='value(spec.containers[0].image)')}"
[[ -n "${PREVIOUS_IMAGE_DIGEST}" ]] || { echo "STOP: Could not resolve PREVIOUS_IMAGE_DIGEST for ${PREVIOUS_REVISION}." >&2; exit 1; }

# 1. Deploy a FRESH cold-start revision from PREVIOUS_IMAGE_DIGEST (--max-instances=1, --no-traffic)
#    so the rollback instance performs a clean Firestore startup hydration with latest production state.
ROLLBACK_STAMP="$(date -u +%Y%m%d-%H%M%S)"
gcloud run deploy "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --image="${PREVIOUS_IMAGE_DIGEST}" \
  --max-instances=1 \
  --update-env-vars="ROLLBACK_COLD_START_AT=${ROLLBACK_STAMP}" \
  --no-traffic

ROLLBACK_REVISION="$(gcloud run services describe "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" --region="${REGION}" --format='value(status.latestReadyRevisionName)')"
[[ -n "${ROLLBACK_REVISION}" && "${ROLLBACK_REVISION}" != "${NEW_REVISION:-}" ]] || \
  { echo "STOP: Fresh rollback revision was not created cleanly (got '${ROLLBACK_REVISION}')." >&2; exit 1; }

# 2. Atomically shift 100% of production traffic to the freshly hydrated ROLLBACK_REVISION
gcloud run services update-traffic "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --to-revisions="${ROLLBACK_REVISION}=100"

# 3. Verify 100% traffic is serving from ROLLBACK_REVISION
RESTORED_REV="$(gcloud run services describe "${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${REGION}" --format=json \
  | node -e "const s=JSON.parse(require('fs').readFileSync(0,'utf8')); const t=(s.status&&s.status.traffic||[]).find(x=>Number(x.percent)===100); console.log((t&&t.revisionName)||'');")"
[[ "${RESTORED_REV}" == "${ROLLBACK_REVISION}" ]] || { echo "STOP: Traffic rollback failed (100% on '${RESTORED_REV}', expected '${ROLLBACK_REVISION}')." >&2; exit 1; }

# 4. Verify restored revision health via run_curl (supports BOTH PUBLIC and PRIVATE services)
ROLLBACK_URL="${SERVICE_URL:-${EXISTING_SERVICE_URL}}"
[[ -n "${ROLLBACK_URL}" ]] || { echo "STOP: ROLLBACK_URL is empty." >&2; exit 1; }

[[ "$(run_curl -o /dev/null -w '%{http_code}' "${ROLLBACK_URL}/")" == "200" ]] || \
  { echo "STOP: Restored revision ${ROLLBACK_REVISION} failed GET / health check." >&2; exit 1; }
[[ "$(run_curl -o /dev/null -w '%{http_code}' "${ROLLBACK_URL}/api/auth/admin/config")" == "200" ]] || \
  { echo "STOP: Restored revision ${ROLLBACK_REVISION} failed GET /api/auth/admin/config health check." >&2; exit 1; }

if [[ -n "${SUPER_ADMIN_BEARER:-}" ]]; then
  [[ "$(run_curl -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${SUPER_ADMIN_BEARER}" "${ROLLBACK_URL}/api/auth/me")" == "200" ]] || \
    { echo "STOP: Restored revision ${ROLLBACK_REVISION} failed authenticated /api/auth/me check." >&2; exit 1; }
  echo "PASS: Authenticated /api/auth/me verified HTTP 200 on restored cold-start revision ${ROLLBACK_REVISION}."
fi

echo "PASS: 100% traffic verified restored to freshly hydrated ${ROLLBACK_REVISION} (image ${PREVIOUS_IMAGE_DIGEST}) and serving HTTP 200."
```

**When `DEPLOY_MODE=FIRST_DEPLOYMENT` (instant public access lockdown + fail-closed full IAM verification — NEVER reports PASS if IAM lookup fails):**
```bash
gcloud run services remove-iam-policy-binding "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --member="allUsers" \
  --role="roles/run.invoker"

echo "Retrieving COMPLETE Cloud Run IAM policy (fail-closed)..."
if ! FULL_IAM_POLICY="$(gcloud run services get-iam-policy "${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${REGION}" --format=yaml)"; then
  echo "STOP: ROLLBACK UNVERIFIED — failed to retrieve Cloud Run IAM policy for ${SERVICE_NAME}. Do NOT assume public access was removed!" >&2
  exit 1
fi
echo "${FULL_IAM_POLICY}"

if ! REMAINING_PUBLIC="$(gcloud run services get-iam-policy "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" --region="${REGION}" \
  --flatten="bindings[].members" \
  --filter="bindings.members=allUsers OR bindings.members=allAuthenticatedUsers" \
  --format="value(bindings.role,bindings.members)")"; then
  echo "STOP: ROLLBACK UNVERIFIED — failed to verify absence of public IAM bindings on ${SERVICE_NAME}." >&2
  exit 1
fi
[[ -z "${REMAINING_PUBLIC}" ]] || { echo "STOP: Public IAM binding STILL present: ${REMAINING_PUBLIC}" >&2; exit 1; }

LOCKDOWN_URL="${SERVICE_URL:-${PRIVATE_SERVICE_URL}}"
[[ -n "${LOCKDOWN_URL}" ]] || { echo "STOP: LOCKDOWN_URL is empty." >&2; exit 1; }
LOCKDOWN_CODE="$(curl -s -o /dev/null -w '%{http_code}' "${LOCKDOWN_URL}/api/auth/admin/config")"
[[ "${LOCKDOWN_CODE}" == "403" ]] || { echo "STOP: Public lockdown check returned HTTP ${LOCKDOWN_CODE} (expected 403)." >&2; exit 1; }
echo "PASS: Public access verified removed (complete IAM policy clean; direct unauthenticated request returns HTTP 403)."
```
