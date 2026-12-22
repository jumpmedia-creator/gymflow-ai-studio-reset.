import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { verifyPassword } from './auth.ts';
import {
  getSuperAdminPasswordConfigStatus,
  verifySuperAdminPasswordCredential,
} from './demoAdminAuth.ts';

const RUNBOOK_PATH = path.resolve(
  process.cwd(),
  'deploy/PRODUCTION_ROLLOUT_RUNBOOK.md'
);
const RUNBOOK_TEXT = fs.readFileSync(RUNBOOK_PATH, 'utf8');

interface IamBinding {
  role: string;
  members: string[];
  condition?: {
    title?: string;
    description?: string;
    expression: string;
  };
}

interface IamPolicy {
  bindings: IamBinding[];
}

interface CloudBuildIamAuditResult {
  samePrincipal: boolean;
  decision:
    | 'PASS'
    | 'NEEDS_NARROW_GRANTS'
    | 'REQUIRE_BROAD_RISK_ACCEPTANCE'
    | 'STOP_CONDITIONAL_REVIEW';
  functionalSufficiency: 'PASS' | 'FAIL' | 'UNVERIFIED';
  leastPrivilegeCompliance: 'PASS' | 'NON_COMPLIANT' | 'PENDING' | 'UNVERIFIED';
  flags: {
    NEED_CB_AR_WRITER: boolean;
    NEED_CB_LOG_WRITER: boolean;
    NEED_CB_SUB_STAGING_USER: boolean;
    NEED_CB_SA_STAGING_VIEWER: boolean;
  };
  conditionalStops: Array<{
    checkId: string;
    scope: string;
    principal: string;
    kind: 'narrow' | 'broad';
    bindings: Array<{ role: string; expression: string }>;
  }>;
  coexistingConditionalNotes: Array<{
    checkId: string;
    scope: string;
    principal: string;
    unconditionalRoles: string[];
    conditionalBindings: Array<{ role: string; expression: string }>;
  }>;
  broaderFindings: string[];
  missingItems: string[];
  proposedGrants: string[];
}

/**
 * Extracts the exact `evaluate_cloud_build_iam_policies()` bash function definition
 * directly from `deploy/PRODUCTION_ROLLOUT_RUNBOOK.md` and executes it in a local bash
 * subshell against synthetic in-memory JSON policies (zero gcloud or network calls).
 */
function extractEvaluateCloudBuildIamFn(): string {
  const startMarker = 'evaluate_cloud_build_iam_policies() {';
  const startIdx = RUNBOOK_TEXT.indexOf(startMarker);
  assert.notEqual(
    startIdx,
    -1,
    'Runbook must define evaluate_cloud_build_iam_policies()'
  );
  const endMarker = '\naudit_cloud_build_iam() {';
  const endIdx = RUNBOOK_TEXT.indexOf(endMarker, startIdx);
  assert.notEqual(
    endIdx,
    -1,
    'Runbook must define audit_cloud_build_iam() after evaluate_cloud_build_iam_policies()'
  );
  return RUNBOOK_TEXT.slice(startIdx, endIdx).trim();
}

const EVALUATE_FN_SOURCE = extractEvaluateCloudBuildIamFn();

function runGate1B3bEvaluator(params: {
  projectPolicy: IamPolicy;
  arPolicy: IamPolicy;
  stagingPolicy: IamPolicy;
  buildSaMember?: string;
  submitterMember?: string;
  projectId?: string;
  arRepo?: string;
  region?: string;
  stagingBucket?: string;
}): CloudBuildIamAuditResult {
  const script = [
    'set -euo pipefail',
    EVALUATE_FN_SOURCE,
    'evaluate_cloud_build_iam_policies \\',
    '  "$TEST_PROJECT_IAM" \\',
    '  "$TEST_AR_IAM" \\',
    '  "$TEST_STAGING_IAM" \\',
    '  "$TEST_BUILD_SA" \\',
    '  "$TEST_SUBMITTER" \\',
    '  "$TEST_PROJECT_ID" \\',
    '  "$TEST_AR_REPO" \\',
    '  "$TEST_REGION" \\',
    '  "$TEST_STAGING_BUCKET"',
  ].join('\n');

  const res = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      TEST_PROJECT_IAM: JSON.stringify(params.projectPolicy),
      TEST_AR_IAM: JSON.stringify(params.arPolicy),
      TEST_STAGING_IAM: JSON.stringify(params.stagingPolicy),
      TEST_BUILD_SA:
        params.buildSaMember ??
        'serviceAccount:1234567890-compute@developer.gserviceaccount.com',
      TEST_SUBMITTER: params.submitterMember ?? 'user:operator@example.com',
      TEST_PROJECT_ID: params.projectId ?? 'gymflow-saas-prod',
      TEST_AR_REPO: params.arRepo ?? 'gymflow',
      TEST_REGION: params.region ?? 'asia-south1',
      TEST_STAGING_BUCKET:
        params.stagingBucket ?? 'gs://gymflow-saas-prod_cloudbuild',
    },
  });

  assert.equal(
    res.status,
    0,
    `evaluate_cloud_build_iam_policies failed (exit=${res.status}): ${res.stderr}`
  );
  return JSON.parse(res.stdout.trim()) as CloudBuildIamAuditResult;
}

describe('Gate 1B.3b Cloud Build IAM Classification & Scoping Suite', () => {
  const BUILD_SA = 'serviceAccount:1234567890-compute@developer.gserviceaccount.com';
  const SUBMITTER = 'user:operator@example.com';
  const SAMPLE_CONDITION = {
    title: 'Temporary window',
    description: 'Scoped build permission',
    expression: 'request.time < timestamp("2027-01-01T00:00:00Z")',
  };

  it('1. Unconditional narrow roles pass with clean least-privilege compliance and zero grants', () => {
    const result = runGate1B3bEvaluator({
      buildSaMember: BUILD_SA,
      submitterMember: SUBMITTER,
      projectPolicy: {
        bindings: [{ role: 'roles/logging.logWriter', members: [BUILD_SA] }],
      },
      arPolicy: {
        bindings: [{ role: 'roles/artifactregistry.writer', members: [BUILD_SA] }],
      },
      stagingPolicy: {
        bindings: [
          { role: 'roles/storage.objectUser', members: [SUBMITTER] },
          { role: 'roles/storage.objectViewer', members: [BUILD_SA] },
        ],
      },
    });

    assert.equal(result.samePrincipal, false);
    assert.equal(result.decision, 'PASS');
    assert.equal(result.functionalSufficiency, 'PASS');
    assert.equal(result.leastPrivilegeCompliance, 'PASS');
    assert.deepEqual(result.conditionalStops, []);
    assert.deepEqual(result.broaderFindings, []);
    assert.deepEqual(result.missingItems, []);
    assert.deepEqual(result.proposedGrants, []);
  });

  it('2. Conditional-only narrow role stops immediately and never proposes an unconditional bypass', () => {
    const result = runGate1B3bEvaluator({
      buildSaMember: BUILD_SA,
      submitterMember: SUBMITTER,
      projectPolicy: {
        bindings: [{ role: 'roles/logging.logWriter', members: [BUILD_SA] }],
      },
      arPolicy: {
        bindings: [
          {
            role: 'roles/artifactregistry.writer',
            members: [BUILD_SA],
            condition: SAMPLE_CONDITION,
          },
        ],
      },
      stagingPolicy: {
        bindings: [
          { role: 'roles/storage.objectUser', members: [SUBMITTER] },
          { role: 'roles/storage.objectViewer', members: [BUILD_SA] },
        ],
      },
    });

    assert.equal(result.decision, 'STOP_CONDITIONAL_REVIEW');
    assert.equal(result.functionalSufficiency, 'UNVERIFIED');
    assert.equal(result.leastPrivilegeCompliance, 'UNVERIFIED');
    assert.equal(result.conditionalStops.length, 1);
    assert.equal(result.conditionalStops[0].checkId, 'ar_writer');
    assert.equal(result.conditionalStops[0].kind, 'narrow');
    assert.equal(result.flags.NEED_CB_AR_WRITER, false);
    assert.deepEqual(result.proposedGrants, []);
  });

  it('3. Missing roles propose only narrow per-operation roles (objectUser for submitter, objectViewer for separate Build SA)', () => {
    const result = runGate1B3bEvaluator({
      buildSaMember: BUILD_SA,
      submitterMember: SUBMITTER,
      projectPolicy: { bindings: [] },
      arPolicy: { bindings: [] },
      stagingPolicy: { bindings: [] },
    });

    assert.equal(result.decision, 'NEEDS_NARROW_GRANTS');
    assert.equal(result.functionalSufficiency, 'FAIL');
    assert.equal(result.flags.NEED_CB_AR_WRITER, true);
    assert.equal(result.flags.NEED_CB_LOG_WRITER, true);
    assert.equal(result.flags.NEED_CB_SUB_STAGING_USER, true);
    assert.equal(result.flags.NEED_CB_SA_STAGING_VIEWER, true);
    assert.equal(result.proposedGrants.length, 4);
    assert.ok(
      result.proposedGrants.some(
        (g) => g.includes('roles/storage.objectUser') && g.includes(SUBMITTER)
      )
    );
    assert.ok(
      result.proposedGrants.some(
        (g) => g.includes('roles/storage.objectViewer') && g.includes(BUILD_SA)
      )
    );
    assert.ok(
      !result.proposedGrants.some(
        (g) => g.includes('roles/storage.objectUser') && g.includes(BUILD_SA)
      ),
      'Separate Build SA must NOT be granted write-capable roles/storage.objectUser'
    );
  });

  it('4. Conditional and unconditional bindings for the same role satisfy access without adding grants and surface disclosure notes', () => {
    const result = runGate1B3bEvaluator({
      buildSaMember: BUILD_SA,
      submitterMember: SUBMITTER,
      projectPolicy: {
        bindings: [{ role: 'roles/logging.logWriter', members: [BUILD_SA] }],
      },
      arPolicy: {
        bindings: [
          { role: 'roles/artifactregistry.writer', members: [BUILD_SA] },
          {
            role: 'roles/artifactregistry.writer',
            members: [BUILD_SA],
            condition: SAMPLE_CONDITION,
          },
        ],
      },
      stagingPolicy: {
        bindings: [
          { role: 'roles/storage.objectUser', members: [SUBMITTER] },
          { role: 'roles/storage.objectViewer', members: [BUILD_SA] },
        ],
      },
    });

    assert.equal(result.decision, 'PASS');
    assert.equal(result.functionalSufficiency, 'PASS');
    assert.equal(result.leastPrivilegeCompliance, 'PASS');
    assert.deepEqual(result.conditionalStops, []);
    assert.deepEqual(result.proposedGrants, []);
    assert.equal(result.coexistingConditionalNotes.length, 1);
    assert.equal(result.coexistingConditionalNotes[0].checkId, 'ar_writer');
    assert.deepEqual(result.coexistingConditionalNotes[0].unconditionalRoles, [
      'roles/artifactregistry.writer',
    ]);
    assert.equal(result.coexistingConditionalNotes[0].conditionalBindings.length, 1);
  });

  it('5. Narrow and broad roles simultaneously present are NEVER reported as clean least-privilege PASS', () => {
    const result = runGate1B3bEvaluator({
      buildSaMember: BUILD_SA,
      submitterMember: SUBMITTER,
      projectPolicy: {
        bindings: [{ role: 'roles/logging.logWriter', members: [BUILD_SA] }],
      },
      arPolicy: {
        bindings: [
          { role: 'roles/artifactregistry.writer', members: [BUILD_SA] },
          { role: 'roles/artifactregistry.admin', members: [BUILD_SA] },
        ],
      },
      stagingPolicy: {
        bindings: [
          { role: 'roles/storage.objectUser', members: [SUBMITTER] },
          { role: 'roles/storage.objectViewer', members: [BUILD_SA] },
        ],
      },
    });

    assert.equal(result.decision, 'REQUIRE_BROAD_RISK_ACCEPTANCE');
    assert.equal(result.functionalSufficiency, 'PASS');
    assert.equal(result.leastPrivilegeCompliance, 'NON_COMPLIANT');
    assert.deepEqual(result.proposedGrants, []);
    assert.equal(result.broaderFindings.length, 1);
    assert.ok(result.broaderFindings[0].includes('roles/artifactregistry.admin'));
  });

  it('6. Broad project role alongside narrow resource-level role flags NON_COMPLIANT least privilege', () => {
    const result = runGate1B3bEvaluator({
      buildSaMember: BUILD_SA,
      submitterMember: SUBMITTER,
      projectPolicy: {
        bindings: [
          { role: 'roles/logging.logWriter', members: [BUILD_SA] },
          { role: 'roles/cloudbuild.builds.builder', members: [BUILD_SA] },
        ],
      },
      arPolicy: {
        bindings: [{ role: 'roles/artifactregistry.writer', members: [BUILD_SA] }],
      },
      stagingPolicy: {
        bindings: [
          { role: 'roles/storage.objectUser', members: [SUBMITTER] },
          { role: 'roles/storage.objectViewer', members: [BUILD_SA] },
        ],
      },
    });

    assert.equal(result.decision, 'REQUIRE_BROAD_RISK_ACCEPTANCE');
    assert.equal(result.functionalSufficiency, 'PASS');
    assert.equal(result.leastPrivilegeCompliance, 'NON_COMPLIANT');
    assert.deepEqual(result.proposedGrants, []);
    assert.ok(
      result.broaderFindings.some((f) =>
        f.includes('roles/cloudbuild.builds.builder')
      )
    );
  });

  it('7. Conditional broad role stops for manual review and never silently adds an unconditional role', () => {
    const result = runGate1B3bEvaluator({
      buildSaMember: BUILD_SA,
      submitterMember: SUBMITTER,
      projectPolicy: {
        bindings: [
          { role: 'roles/logging.logWriter', members: [BUILD_SA] },
          {
            role: 'roles/storage.admin',
            members: [SUBMITTER],
            condition: SAMPLE_CONDITION,
          },
        ],
      },
      arPolicy: {
        bindings: [{ role: 'roles/artifactregistry.writer', members: [BUILD_SA] }],
      },
      stagingPolicy: {
        bindings: [{ role: 'roles/storage.objectViewer', members: [BUILD_SA] }],
      },
    });

    assert.equal(result.decision, 'STOP_CONDITIONAL_REVIEW');
    assert.equal(result.functionalSufficiency, 'UNVERIFIED');
    assert.equal(result.leastPrivilegeCompliance, 'UNVERIFIED');
    assert.equal(result.conditionalStops.length, 1);
    assert.equal(result.conditionalStops[0].checkId, 'staging_submitter_upload');
    assert.equal(result.conditionalStops[0].kind, 'broad');
    assert.equal(result.flags.NEED_CB_SUB_STAGING_USER, false);
    assert.deepEqual(result.proposedGrants, []);
  });

  it('8. Build SA and submitter as the SAME principal require roles/storage.objectUser (objectViewer alone is insufficient) with zero duplicate checks', () => {
    // Only objectViewer on staging bucket -> insufficient because combined principal must upload source
    const insufficient = runGate1B3bEvaluator({
      buildSaMember: BUILD_SA,
      submitterMember: BUILD_SA,
      projectPolicy: {
        bindings: [{ role: 'roles/logging.logWriter', members: [BUILD_SA] }],
      },
      arPolicy: {
        bindings: [{ role: 'roles/artifactregistry.writer', members: [BUILD_SA] }],
      },
      stagingPolicy: {
        bindings: [{ role: 'roles/storage.objectViewer', members: [BUILD_SA] }],
      },
    });

    assert.equal(insufficient.samePrincipal, true);
    assert.equal(insufficient.decision, 'NEEDS_NARROW_GRANTS');
    assert.equal(insufficient.flags.NEED_CB_SUB_STAGING_USER, true);
    assert.equal(insufficient.flags.NEED_CB_SA_STAGING_VIEWER, false);
    assert.equal(insufficient.proposedGrants.length, 1);
    assert.ok(insufficient.proposedGrants[0].includes('roles/storage.objectUser'));

    // With objectUser on staging bucket -> clean PASS, zero broad findings
    const clean = runGate1B3bEvaluator({
      buildSaMember: BUILD_SA,
      submitterMember: BUILD_SA,
      projectPolicy: {
        bindings: [{ role: 'roles/logging.logWriter', members: [BUILD_SA] }],
      },
      arPolicy: {
        bindings: [{ role: 'roles/artifactregistry.writer', members: [BUILD_SA] }],
      },
      stagingPolicy: {
        bindings: [{ role: 'roles/storage.objectUser', members: [BUILD_SA] }],
      },
    });

    assert.equal(clean.samePrincipal, true);
    assert.equal(clean.decision, 'PASS');
    assert.equal(clean.functionalSufficiency, 'PASS');
    assert.equal(clean.leastPrivilegeCompliance, 'PASS');
    assert.deepEqual(clean.broaderFindings, []);
    assert.deepEqual(clean.proposedGrants, []);
  });

  it('9. Build SA and submitter as DIFFERENT principals enforce separate staging scopes (objectUser for submitter, objectViewer for Build SA)', () => {
    // Separate Build SA holding write-capable objectUser is functionally sufficient but NOT least-privilege compliant
    const overBroadBuildSa = runGate1B3bEvaluator({
      buildSaMember: BUILD_SA,
      submitterMember: SUBMITTER,
      projectPolicy: {
        bindings: [{ role: 'roles/logging.logWriter', members: [BUILD_SA] }],
      },
      arPolicy: {
        bindings: [{ role: 'roles/artifactregistry.writer', members: [BUILD_SA] }],
      },
      stagingPolicy: {
        bindings: [
          { role: 'roles/storage.objectUser', members: [SUBMITTER, BUILD_SA] },
        ],
      },
    });

    assert.equal(overBroadBuildSa.samePrincipal, false);
    assert.equal(overBroadBuildSa.decision, 'REQUIRE_BROAD_RISK_ACCEPTANCE');
    assert.equal(overBroadBuildSa.functionalSufficiency, 'PASS');
    assert.equal(overBroadBuildSa.leastPrivilegeCompliance, 'NON_COMPLIANT');
    assert.deepEqual(overBroadBuildSa.proposedGrants, []);
    assert.equal(overBroadBuildSa.broaderFindings.length, 1);
    assert.ok(
      overBroadBuildSa.broaderFindings[0].includes('roles/storage.objectUser') &&
        overBroadBuildSa.broaderFindings[0].includes(BUILD_SA)
    );

    // Submitter with only objectViewer is NOT sufficient for source upload
    const readOnlySubmitter = runGate1B3bEvaluator({
      buildSaMember: BUILD_SA,
      submitterMember: SUBMITTER,
      projectPolicy: {
        bindings: [{ role: 'roles/logging.logWriter', members: [BUILD_SA] }],
      },
      arPolicy: {
        bindings: [{ role: 'roles/artifactregistry.writer', members: [BUILD_SA] }],
      },
      stagingPolicy: {
        bindings: [
          { role: 'roles/storage.objectViewer', members: [SUBMITTER, BUILD_SA] },
        ],
      },
    });

    assert.equal(readOnlySubmitter.decision, 'NEEDS_NARROW_GRANTS');
    assert.equal(readOnlySubmitter.flags.NEED_CB_SUB_STAGING_USER, true);
    assert.equal(readOnlySubmitter.flags.NEED_CB_SA_STAGING_VIEWER, false);
  });
});

describe('Super Admin Password Hash Provisioning <-> Production Verification Compatibility', () => {
  it('verifies Gate 1B.5 runbook scrypt hash generation matches server/demoAdminAuth.ts + server/auth.ts exactly without exposing secrets', () => {
    // 1. Assert Gate 1B.5 in the runbook implements the exact scrypt contract
    assert.ok(
      RUNBOOK_TEXT.includes('const salt = crypto.randomBytes(16).toString("hex");'),
      'Runbook must generate 16-byte hex salt'
    );
    assert.ok(
      RUNBOOK_TEXT.includes('const derivedBuf = crypto.scryptSync(pw1, salt, 64);'),
      'Runbook must derive 64-byte scrypt key with default Node parameters'
    );
    assert.ok(
      RUNBOOK_TEXT.includes('const stored = salt + ":" + derivedBuf.toString("hex");'),
      'Runbook must serialize hash as <salt>:<derivedHex>'
    );
    assert.ok(
      RUNBOOK_TEXT.includes('/^[0-9a-f]{32}:[0-9a-f]{128}$/.test(stored)'),
      'Runbook must validate 32-hex-char salt and 128-hex-char derived key'
    );
    assert.ok(
      RUNBOOK_TEXT.includes('crypto.timingSafeEqual(checkBuf, expBuf)'),
      'Runbook must perform timing-safe round-trip verification'
    );

    // 2. Generate a hash using the EXACT Gate 1B.5 runbook provisioning algorithm
    const ephemeralPassword = `GymFlowTest#${crypto.randomBytes(8).toString('hex')}9`;
    const wrongPassword = `${ephemeralPassword}X`;
    const salt = crypto.randomBytes(16).toString('hex');
    const derivedBuf = crypto.scryptSync(ephemeralPassword, salt, 64);
    const provisionedHash = `${salt}:${derivedBuf.toString('hex')}`;
    derivedBuf.fill(0);

    assert.match(provisionedHash, /^[0-9a-f]{32}:[0-9a-f]{128}$/);

    // 3. Verify directly against server/auth.ts verifyPassword and server/demoAdminAuth.ts
    assert.equal(verifyPassword(ephemeralPassword, provisionedHash), true);
    assert.equal(verifyPassword(wrongPassword, provisionedHash), false);

    const prevEnvHash = process.env.SUPER_ADMIN_PASSWORD_HASH;
    const prevEnvPlain = process.env.SUPER_ADMIN_PASSWORD;
    delete process.env.SUPER_ADMIN_PASSWORD;

    try {
      // Unprefixed <salt>:<derived> format from Gate 1B.5
      process.env.SUPER_ADMIN_PASSWORD_HASH = provisionedHash;
      assert.deepEqual(getSuperAdminPasswordConfigStatus(null), {
        configured: true,
        source: 'env-hash',
      });
      assert.deepEqual(
        verifySuperAdminPasswordCredential(ephemeralPassword, null),
        { configured: true, valid: true, source: 'env-hash' }
      );
      assert.deepEqual(
        verifySuperAdminPasswordCredential(wrongPassword, null),
        { configured: true, valid: false, source: 'env-hash' }
      );

      // Optional scrypt: prefix format also supported cleanly
      process.env.SUPER_ADMIN_PASSWORD_HASH = `scrypt:${provisionedHash}`;
      assert.deepEqual(
        verifySuperAdminPasswordCredential(ephemeralPassword, null),
        { configured: true, valid: true, source: 'env-hash' }
      );

      // Malformed / truncated hash is rejected cleanly (never treated as configured)
      process.env.SUPER_ADMIN_PASSWORD_HASH = 'invalid-hash-format';
      assert.deepEqual(getSuperAdminPasswordConfigStatus(null), {
        configured: false,
        source: 'unconfigured',
      });
      assert.deepEqual(
        verifySuperAdminPasswordCredential(ephemeralPassword, null),
        { configured: false, valid: false, source: 'unconfigured' }
      );
    } finally {
      if (prevEnvHash === undefined) delete process.env.SUPER_ADMIN_PASSWORD_HASH;
      else process.env.SUPER_ADMIN_PASSWORD_HASH = prevEnvHash;
      if (prevEnvPlain === undefined) delete process.env.SUPER_ADMIN_PASSWORD;
      else process.env.SUPER_ADMIN_PASSWORD = prevEnvPlain;
    }
  });
});

describe('Runbook Static Safety & Syntax Verification', () => {
  it('validates bash -n on every fenced bash block and confirms zero ambiguous PAIR delimiter parsing or unsafe IAM grants', () => {
    assert.equal(
      RUNBOOK_TEXT.includes('PAIR%%:\\{*'),
      false,
      'Fragile colon-delimited PAIR extraction must not exist in runbook'
    );
    assert.equal(
      RUNBOOK_TEXT.includes('PAIR#${LABEL}:'),
      false,
      'Fragile glob prefix stripping on PAIR must not exist in runbook'
    );

    const fenceRe = /```bash\n([\s\S]*?)```/g;
    let match: RegExpExecArray | null;
    let blockCount = 0;
    while ((match = fenceRe.exec(RUNBOOK_TEXT)) !== null) {
      blockCount += 1;
      const check = spawnSync('bash', ['-n'], {
        input: match[1],
        encoding: 'utf8',
      });
      assert.equal(
        check.status,
        0,
        `Bash block #${blockCount} failed syntax check: ${check.stderr}`
      );
    }
    assert.ok(blockCount >= 20, `Expected >=20 bash blocks, found ${blockCount}`);

    // Verify no executable `|| true`, no `describe ... || ...`, and no Editor/Owner IAM grants
    const codeLines: string[] = [];
    let inFence = false;
    for (const line of RUNBOOK_TEXT.split('\n')) {
      if (line.trim().startsWith('```')) {
        inFence = !inFence;
        continue;
      }
      if (inFence && !line.trim().startsWith('#')) {
        codeLines.push(line);
      }
    }

    assert.equal(
      codeLines.filter((l) => /\|\|\s*true\b/.test(l)).length,
      0,
      'Runbook must contain zero executable || true statements'
    );
    assert.equal(
      codeLines.filter((l) => /\bdescribe\b[^#\n]*\|\|/.test(l)).length,
      0,
      'Runbook must contain zero describe ... || ... fallbacks'
    );
    assert.equal(
      codeLines.filter(
        (l) =>
          /add-iam-policy-binding/.test(l) &&
          /(roles\/editor|roles\/owner|ais-sandbox@)/.test(l)
      ).length,
      0,
      'Runbook must never grant Editor/Owner or ais-sandbox@ permissions'
    );
  });
});
