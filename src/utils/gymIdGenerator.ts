/**
 * STANDARDISED HUMAN-READABLE GYM ID GENERATOR (`GF-(STATE)-001`)
 *
 * Generates display-only Gym IDs scoped by Indian State / Union Territory code
 * while keeping internal `gym.id` / `tenantId` completely untouched for all
 * relational references (invoices, memberships, attendance, QR codes, etc.).
 */

import {
  INDIAN_STATES_AND_UTS,
  findIndianStateByNameOrAlias,
} from '../data/indianLocations.ts';

export const GYM_ID_PREFIX = 'GF';
export const GYM_ID_FALLBACK_STATE_CODE = 'IN';
export const GYM_ID_SEQUENCE_PAD_LENGTH = 3;

/**
 * Authoritative mapping derived directly from the 28 Indian States and 8 Union Territories
 * dataset (including official abbreviations and recognised spelling aliases).
 */
export const INDIAN_STATE_CODE_MAP: Readonly<Record<string, string>> = Object.freeze(
  (() => {
    const map: Record<string, string> = {};
    for (const st of INDIAN_STATES_AND_UTS) {
      map[st.name.toLowerCase()] = st.code;
      map[st.code.toLowerCase()] = st.code;
      for (const alias of st.aliases) {
        map[alias.toLowerCase()] = st.code;
      }
    }
    return map;
  })()
);

/**
 * Resolves a human-readable Indian state/UT name or abbreviation to its 2-letter code.
 * Falls back cleanly to a sanitized 2-letter uppercase prefix or 'IN' if empty/unrecognized.
 */
export function resolveIndianStateCode(
  rawState: string | undefined | null,
  customMap?: Readonly<Record<string, string>>
): string {
  const cleaned = String(rawState ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!cleaned) return GYM_ID_FALLBACK_STATE_CODE;

  if (customMap && customMap[cleaned]) {
    return customMap[cleaned].toUpperCase();
  }
  const canonical = findIndianStateByNameOrAlias(cleaned);
  if (canonical) {
    return canonical.code;
  }
  if (INDIAN_STATE_CODE_MAP[cleaned]) {
    return INDIAN_STATE_CODE_MAP[cleaned];
  }

  // Try stripping punctuation/dots (e.g. "T.N." -> "tn")
  const compact = cleaned.replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
  if (compact && INDIAN_STATE_CODE_MAP[compact]) {
    return INDIAN_STATE_CODE_MAP[compact];
  }

  // Fallback for non-Indian or unrecognized states: first 2 letters if alphabetic
  const letters = compact.replace(/[^a-z]/g, '');
  if (letters.length >= 2) {
    return letters.slice(0, 2).toUpperCase();
  }
  return GYM_ID_FALLBACK_STATE_CODE;
}

/**
 * Formats a standardised Gym ID: `GF-(STATE)-001` (expanding smoothly past 999 -> 1000).
 */
export function formatGymDisplayCode(
  stateCode: string,
  sequenceNumber: number,
  prefix = GYM_ID_PREFIX
): string {
  const safeState =
    String(stateCode || GYM_ID_FALLBACK_STATE_CODE)
      .replace(/[^A-Za-z]/g, '')
      .toUpperCase()
      .slice(0, 2) || GYM_ID_FALLBACK_STATE_CODE;
  const safeSeq = Math.max(1, Math.floor(Number(sequenceNumber) || 1));
  const padded = String(safeSeq).padStart(GYM_ID_SEQUENCE_PAD_LENGTH, '0');
  return `${prefix}-${safeState}-${padded}`;
}

/**
 * Parses a standardised Gym ID (`GF-AS-001`) back into its state code and sequence number.
 */
export function parseGymDisplayCode(
  code: string | undefined | null
): { prefix: string; stateCode: string; sequence: number } | null {
  const trimmed = String(code ?? '').trim().toUpperCase();
  const match = /^([A-Z]{2,4})-([A-Z]{2})-(\d{3,})$/.exec(trimmed);
  if (!match) return null;
  const sequence = Number(match[3]);
  if (!Number.isFinite(sequence) || sequence < 1) return null;
  return {
    prefix: match[1],
    stateCode: match[2],
    sequence,
  };
}

/**
 * Allocates the next unique, non-colliding display Gym ID for a given state using
 * a mutable per-state counter map plus BOTH active existing codes and an immutable
 * ever-issued code registry (so deleted tenants' Gym IDs are never reused).
 *
 * IMPORTANT: Callers must invoke this strictly inside their atomic commit transaction
 * (or roll back `stateCounters[stateCode]` if a commit fails) so failed onboarding
 * attempts never burn sequence numbers.
 */
export function allocateNextGymDisplayCode(params: {
  state: string | undefined | null;
  stateCounters: Record<string, number>;
  existingCodes: Iterable<string | undefined | null>;
  issuedCodes?: Iterable<string | undefined | null>;
  customStateMap?: Readonly<Record<string, string>>;
}): {
  gymCode: string;
  stateCode: string;
  sequence: number;
  previousCounter: number;
} {
  const stateCode = resolveIndianStateCode(params.state, params.customStateMap);
  const previousCounter = params.stateCounters[stateCode] ?? 0;
  const used = new Set<string>();
  let maxObservedForState = previousCounter;

  const inspectCode = (raw: string | undefined | null) => {
    const clean = String(raw ?? '').trim().toUpperCase();
    if (!clean) return;
    used.add(clean);
    const parsed = parseGymDisplayCode(clean);
    if (parsed && parsed.stateCode === stateCode && parsed.sequence > maxObservedForState) {
      maxObservedForState = parsed.sequence;
    }
  };

  for (const raw of params.existingCodes) {
    inspectCode(raw);
  }
  if (params.issuedCodes) {
    for (const raw of params.issuedCodes) {
      inspectCode(raw);
    }
  }

  let nextSeq = maxObservedForState + 1;
  let candidate = formatGymDisplayCode(stateCode, nextSeq);
  while (used.has(candidate)) {
    nextSeq += 1;
    candidate = formatGymDisplayCode(stateCode, nextSeq);
  }

  params.stateCounters[stateCode] = nextSeq;
  return {
    gymCode: candidate,
    stateCode,
    sequence: nextSeq,
    previousCounter,
  };
}

export interface StateGymSequenceAudit {
  stateCode: string;
  activeCodes: string[];
  issuedCodes: string[];
  counterValue: number;
  highestIssuedSequence: number;
  genuineSequenceGaps: number[];
  nextAvailableCode: string;
}

/**
 * Inspects existing Gym IDs, immutable issued history, and per-state counters
 * without modifying or renumbering any existing tenant IDs.
 */
export function inspectGymIdSequences(params: {
  activeCodes: Iterable<string | undefined | null>;
  issuedCodes?: Iterable<string | undefined | null>;
  stateCounters: Readonly<Record<string, number>>;
}): Record<string, StateGymSequenceAudit> {
  const activeByState = new Map<string, Set<number>>();
  const activeCodeStrings = new Map<string, string[]>();
  const issuedByState = new Map<string, Set<number>>();
  const issuedCodeStrings = new Map<string, Set<string>>();
  const allStateCodes = new Set<string>(Object.keys(params.stateCounters));

  const record = (
    raw: string | undefined | null,
    targetSeqMap: Map<string, Set<number>>,
    isActive: boolean
  ) => {
    const clean = String(raw ?? '').trim().toUpperCase();
    if (!clean) return;
    const parsed = parseGymDisplayCode(clean);
    if (!parsed) return;
    allStateCodes.add(parsed.stateCode);
    if (!targetSeqMap.has(parsed.stateCode)) {
      targetSeqMap.set(parsed.stateCode, new Set());
    }
    targetSeqMap.get(parsed.stateCode)!.add(parsed.sequence);
    if (isActive) {
      const list = activeCodeStrings.get(parsed.stateCode) ?? [];
      list.push(clean);
      activeCodeStrings.set(parsed.stateCode, list);
    }
    if (!issuedCodeStrings.has(parsed.stateCode)) {
      issuedCodeStrings.set(parsed.stateCode, new Set());
    }
    issuedCodeStrings.get(parsed.stateCode)!.add(clean);
  };

  for (const raw of params.activeCodes) {
    record(raw, activeByState, true);
    record(raw, issuedByState, false);
  }
  if (params.issuedCodes) {
    for (const raw of params.issuedCodes) {
      record(raw, issuedByState, false);
    }
  }

  const report: Record<string, StateGymSequenceAudit> = {};
  for (const stateCode of Array.from(allStateCodes).sort()) {
    const activeSeqs = activeByState.get(stateCode) ?? new Set<number>();
    const issuedSeqs = issuedByState.get(stateCode) ?? new Set<number>();
    const counterValue = params.stateCounters[stateCode] ?? 0;
    let highestIssuedSequence = counterValue;
    for (const seq of issuedSeqs) {
      if (seq > highestIssuedSequence) highestIssuedSequence = seq;
    }

    const genuineSequenceGaps: number[] = [];
    for (let s = 1; s < highestIssuedSequence; s += 1) {
      if (!activeSeqs.has(s)) {
        genuineSequenceGaps.push(s);
      }
    }

    report[stateCode] = {
      stateCode,
      activeCodes: (activeCodeStrings.get(stateCode) ?? []).sort(),
      issuedCodes: Array.from(issuedCodeStrings.get(stateCode) ?? []).sort(),
      counterValue,
      highestIssuedSequence,
      genuineSequenceGaps,
      nextAvailableCode: formatGymDisplayCode(stateCode, highestIssuedSequence + 1),
    };
  }

  return report;
}

/**
 * Returns the best human-readable Gym ID for UI display, falling back cleanly
 * to the internal tenant ID if a legacy record has no assigned `gymCode`.
 */
export function resolveDisplayGymId(gym: {
  gymCode?: string | null;
  id?: string | null;
  gymId?: string | null;
}): string {
  const code = String(gym.gymCode ?? '').trim();
  if (code) return code;
  return String(gym.id ?? gym.gymId ?? '').trim();
}
