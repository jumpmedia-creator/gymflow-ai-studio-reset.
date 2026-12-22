export interface KioskRotationProgressInput {
  nowMs: number;
  expiresAtMs: number;
  ttlSeconds: number;
  refreshLeadMs?: number;
}

export interface KioskRotationProgressResult {
  /** Remaining token lifetime ratio in [0, 1] (1 = full, 0 = empty). */
  progressRatio: number;
  /** Remaining milliseconds until QR token expiry (>= 0). */
  remainingMs: number;
  /** True when the kiosk should fetch the next rotating QR token. */
  shouldRotate: boolean;
}

/**
 * Pure helper synchronizing the Kiosk QR horizontal progress bar directly
 * with the server-issued QR token expiry timestamp and configured rotation
 * window (e.g., 30s or 60s).
 */
export function computeKioskRotationProgress(
  input: KioskRotationProgressInput
): KioskRotationProgressResult {
  const { nowMs, expiresAtMs, ttlSeconds, refreshLeadMs = 1000 } = input;
  const safeTtlMs =
    Number.isFinite(ttlSeconds) && ttlSeconds > 0 ? ttlSeconds * 1000 : 60_000;
  const remainingMs = Math.max(0, expiresAtMs - nowMs);
  const progressRatio = Math.max(0, Math.min(1, remainingMs / safeTtlMs));
  const shouldRotate = remainingMs <= Math.max(0, refreshLeadMs);

  return {
    progressRatio,
    remainingMs,
    shouldRotate,
  };
}
