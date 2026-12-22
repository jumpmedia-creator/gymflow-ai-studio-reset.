import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Lock,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { KioskDevice, KioskQrMode } from '../../types/saas';
import { apiFetch, ApiError } from '../../utils/apiClient';
import { computeKioskRotationProgress } from '../../utils/kioskProgress';

interface GymKioskSectionProps {
  gymId: string;
  gymName: string;
  initialQrMode?: KioskQrMode;
  initialQrTokenTtlSeconds?: number;
  onOpenSettings?: () => void;
}

interface TokenResponse {
  ok: true;
  mode: KioskQrMode;
  token: string;
  expUnix: number | null;
  ttlSeconds: number | null;
  staticVersion?: number;
  kiosk: KioskDevice;
}

export function GymKioskSection({
  gymId,
  gymName,
  initialQrMode = 'ROTATING',
  initialQrTokenTtlSeconds = 60,
  onOpenSettings,
}: GymKioskSectionProps) {
  const [kiosks, setKiosks] = useState<KioskDevice[]>([]);
  const [selectedKioskId, setSelectedKioskId] = useState<string>('');
  const [qrMode, setQrMode] = useState<KioskQrMode>(initialQrMode);
  const [configuredTtl, setConfiguredTtl] = useState<number>(
    initialQrTokenTtlSeconds
  );
  const [tokenData, setTokenData] = useState<
    (TokenResponse & { expiresAtMs: number | null; activeTtlSeconds: number }) | null
  >(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [progressRatio, setProgressRatio] = useState<number>(1);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rotatingForTokenRef = useRef<string | null>(null);

  const issueToken = useCallback(
    async (kioskId: string) => {
      if (!kioskId) return;
      setError(null);
      try {
        const res = await apiFetch<TokenResponse>(
          `/api/gym/${gymId}/kiosks/${kioskId}/token`,
          { method: 'POST' }
        );
        const resolvedMode: KioskQrMode =
          res.mode === 'STATIC' ? 'STATIC' : 'ROTATING';
        setQrMode(resolvedMode);

        if (resolvedMode === 'STATIC') {
          rotatingForTokenRef.current = null;
          setTokenData({
            ...res,
            expiresAtMs: null,
            activeTtlSeconds: configuredTtl || 60,
          });
          setProgressRatio(1);
        } else {
          const ttl =
            typeof res.ttlSeconds === 'number' && res.ttlSeconds > 0
              ? res.ttlSeconds
              : configuredTtl || 60;
          setConfiguredTtl(ttl);
          const expiresAtMs =
            typeof res.expUnix === 'number' && Number.isFinite(res.expUnix)
              ? res.expUnix * 1000
              : Date.now() + ttl * 1000;
          rotatingForTokenRef.current = null;
          setTokenData({ ...res, expiresAtMs, activeTtlSeconds: ttl });
          const initialProgress = computeKioskRotationProgress({
            nowMs: Date.now(),
            expiresAtMs,
            ttlSeconds: ttl,
          });
          setProgressRatio(initialProgress.progressRatio);
        }

        const url = await QRCode.toDataURL(res.token, {
          width: 320,
          margin: 2,
          color: {
            dark: '#090A0B',
            light: '#FFFFFF',
          },
          errorCorrectionLevel: 'M',
        });
        setQrDataUrl(url);
      } catch (err) {
        rotatingForTokenRef.current = null;
        setError(
          err instanceof ApiError
            ? err.message
            : 'Unable to issue kiosk check-in QR code.'
        );
      }
    },
    [gymId, configuredTtl]
  );

  useEffect(() => {
    let active = true;
    void apiFetch<{
      kiosks: KioskDevice[];
      qrMode?: KioskQrMode;
      qrTokenTtlSeconds?: number;
    }>(`/api/gym/${gymId}/kiosks`)
      .then((res) => {
        if (!active) return;
        setKiosks(res.kiosks);
        if (res.qrMode === 'STATIC' || res.qrMode === 'ROTATING') {
          setQrMode(res.qrMode);
        }
        if (typeof res.qrTokenTtlSeconds === 'number') {
          setConfiguredTtl(res.qrTokenTtlSeconds);
        }
        const first = res.kiosks[0]?.id ?? '';
        setSelectedKioskId(first);
        if (first) {
          void issueToken(first);
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof ApiError ? err.message : 'Unable to load kiosk devices.'
        );
      });
    return () => {
      active = false;
    };
  }, [gymId, issueToken]);

  // Smooth progress animation + automatic token rotation synced strictly to actual token expiry
  useEffect(() => {
    if (
      !tokenData ||
      !selectedKioskId ||
      tokenData.mode !== 'ROTATING' ||
      tokenData.expiresAtMs === null
    ) {
      return;
    }

    const targetExpiryMs = tokenData.expiresAtMs;
    const ttlSeconds = tokenData.activeTtlSeconds || configuredTtl || 60;
    const currentToken = tokenData.token;
    let cancelled = false;
    let rafId: number | null = null;

    const syncProgress = () => {
      if (cancelled) return;
      const state = computeKioskRotationProgress({
        nowMs: Date.now(),
        expiresAtMs: targetExpiryMs,
        ttlSeconds,
      });
      setProgressRatio(state.progressRatio);

      if (state.shouldRotate && rotatingForTokenRef.current !== currentToken) {
        rotatingForTokenRef.current = currentToken;
        void issueToken(selectedKioskId);
      }
    };

    const tick = () => {
      syncProgress();
      if (!cancelled) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    syncProgress();
    rafId = window.requestAnimationFrame(tick);
    // Background-tab fallback so rotation still fires even when rAF is throttled
    const fallbackTimer = window.setInterval(syncProgress, 250);

    return () => {
      cancelled = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.clearInterval(fallbackTimer);
    };
  }, [tokenData, selectedKioskId, configuredTtl, issueToken]);

  const handleRevokeAndRefresh = async () => {
    if (!tokenData || !selectedKioskId) return;
    setStatusMessage(null);
    setError(null);
    try {
      await apiFetch(`/api/gym/${gymId}/kiosks/revoke`, {
        method: 'POST',
        body: { token: tokenData.token },
      });
      setStatusMessage(
        qrMode === 'STATIC'
          ? 'Previous static QR invalidated. Generated a new fixed entrance QR code.'
          : 'Previous QR token revoked immediately. Issued fresh kiosk code.'
      );
      await issueToken(selectedKioskId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Revocation failed.');
    }
  };

  const isStaticMode = (tokenData?.mode ?? qrMode) === 'STATIC';
  const activeTtlSeconds = tokenData?.activeTtlSeconds ?? configuredTtl;

  return (
    <div
      data-testid="gym-kiosk-section"
      className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start"
    >
      {/* Main Kiosk Entrance Display Card — Opens directly without redundant page heading */}
      <section
        aria-label="Gym entrance kiosk QR display"
        className="lg:col-span-7 rounded-3xl bg-[#111315] border border-[#242A2F] p-4 sm:p-8 flex flex-col items-center text-center min-w-0"
      >
        <div className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 sm:pb-5 border-b border-[#1E2226] text-left">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-mono text-emerald-400">
                ENTRANCE KIOSK DISPLAY
              </p>
              <span
                data-testid="kiosk-mode-badge"
                className="px-2 py-0.5 rounded-md bg-[#161B20] border border-[#262D34] text-[11px] font-mono text-[#CFD5DB]"
              >
                {isStaticMode
                  ? 'Static QR'
                  : `Rotating · ${activeTtlSeconds}s`}
              </span>
            </div>
            <h2 className="text-lg sm:text-xl font-bold text-[#F5F7F6] mt-1 truncate">
              {gymName}
            </h2>
          </div>
          {kiosks.length > 0 && (
            <select
              aria-label="Select kiosk terminal"
              value={selectedKioskId}
              onChange={(e) => {
                setSelectedKioskId(e.target.value);
                void issueToken(e.target.value);
              }}
              className="w-full sm:w-auto max-w-full min-w-0 min-h-[42px] sm:min-h-[40px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs text-[#E5EAE8]"
            >
              {kiosks.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name} ({k.location})
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="py-6 sm:py-7 flex flex-col items-center w-full">
          <div className="p-3.5 sm:p-4 rounded-3xl bg-white shadow-lg max-w-full">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={
                  isStaticMode
                    ? 'Gym entrance static check-in QR code'
                    : 'Gym entrance rotating kiosk check-in QR code'
                }
                data-testid="kiosk-qr-image"
                className="w-52 h-52 sm:w-64 sm:h-64 max-w-full h-auto block"
              />
            ) : (
              <div className="w-52 h-52 sm:w-64 sm:h-64 flex items-center justify-center text-xs text-[#3A4047]">
                Generating kiosk QR...
              </div>
            )}
          </div>

          {isStaticMode ? (
            <div
              data-testid="kiosk-static-indicator"
              className="mt-5 flex items-center gap-2 text-sm font-medium text-[#E5EAE8]"
            >
              <Lock
                className="w-4 h-4 text-emerald-400 shrink-0"
                aria-hidden="true"
              />
              <span>Fixed Static QR · Ready for reception display</span>
            </div>
          ) : (
            <div
              data-testid="kiosk-rotation-progress"
              className="mt-5 w-52 sm:w-64 max-w-full"
            >
              <div
                role="progressbar"
                aria-label="QR code rotation cycle"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progressRatio * 100)}
                data-testid="kiosk-rotation-progress-track"
                className="h-1.5 w-full rounded-full bg-[#1C2228] overflow-hidden"
              >
                <div
                  data-testid="kiosk-rotation-progress-bar"
                  data-progress={progressRatio.toFixed(4)}
                  data-ttl-seconds={String(activeTtlSeconds)}
                  style={{
                    transform: `scaleX(${progressRatio})`,
                    transformOrigin: 'left center',
                  }}
                  className="h-full w-full rounded-full bg-emerald-400 will-change-transform"
                />
              </div>
            </div>
          )}

          <p className="text-xs text-[#848D95] mt-3 max-w-sm">
            {isStaticMode
              ? 'This static QR stays active for printed or fixed reception displays. Every scan still validates membership status and duplicate check-in rules on the server.'
              : 'Members open the GymFlow Member App on their phone and scan this screen to verify attendance.'}
          </p>
        </div>

        {error && (
          <p className="w-full text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-xl px-4 py-2.5 mb-4">
            {error}
          </p>
        )}
        {statusMessage && (
          <p className="w-full text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-4 py-2.5 mb-4">
            {statusMessage}
          </p>
        )}

        <div className="w-full pt-5 border-t border-[#1E2226] flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 sm:gap-3">
          {isStaticMode ? (
            <button
              type="button"
              data-testid="kiosk-regenerate-static-btn"
              onClick={() => void handleRevokeAndRefresh()}
              className="min-h-[44px] px-4 rounded-xl bg-[#181C20] hover:bg-[#22282F] border border-[#2A3138] text-xs font-semibold text-amber-300 inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Regenerate Static QR</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                data-testid="kiosk-rotate-now-btn"
                onClick={() => void issueToken(selectedKioskId)}
                className="min-h-[44px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Rotate QR Now</span>
              </button>
              <button
                type="button"
                data-testid="kiosk-revoke-btn"
                onClick={() => void handleRevokeAndRefresh()}
                className="min-h-[44px] px-4 rounded-xl bg-[#181C20] hover:bg-[#22282F] border border-[#2A3138] text-xs font-semibold text-amber-300 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Revoke Current Token</span>
              </button>
            </>
          )}

          {onOpenSettings && (
            <button
              type="button"
              data-testid="kiosk-open-settings-btn"
              onClick={onOpenSettings}
              className="min-h-[44px] px-4 rounded-xl bg-[#14181C] hover:bg-[#1C2127] border border-[#242A30] text-xs font-semibold text-[#CFD5DB] inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" aria-hidden="true" />
              <span>QR Mode Settings</span>
            </button>
          )}
        </div>
      </section>

      {/* Kiosk Security Invariants */}
      <section className="lg:col-span-5 space-y-5 min-w-0">
        <div className="rounded-3xl bg-[#111315] border border-[#22272B] p-4 sm:p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck
              className="w-5 h-5 text-emerald-400 shrink-0"
              aria-hidden="true"
            />
            <h3 className="text-base font-semibold text-[#F5F7F6]">
              Zero-PII Kiosk Token Protocol
            </h3>
          </div>
          <ul className="space-y-3 text-xs text-[#9AA3AC] leading-relaxed">
            <li className="flex gap-2.5">
              <span className="text-emerald-400 font-mono shrink-0">01</span>
              <span>
                The QR payload encodes only a signed gym ID, kiosk ID, and token
                version/expiry. Zero member UID or personal data ever enters the
                QR.
              </span>
            </li>
            <li className="flex gap-2.5">
              <span className="text-emerald-400 font-mono shrink-0">02</span>
              <span>
                Switch between Static QR (fixed stand) and Rotating QR (30s or
                60s automatic refresh) anytime in Settings.
              </span>
            </li>
            <li className="flex gap-2.5">
              <span className="text-emerald-400 font-mono shrink-0">03</span>
              <span>
                Server verification blocks expired, revoked, forged, cross-gym,
                duplicate same-day, frozen, expired-membership, and
                suspended-gym scans atomically.
              </span>
            </li>
          </ul>
        </div>

        <div className="rounded-3xl bg-[#111315] border border-[#22272B] p-4 sm:p-6 space-y-3 min-w-0 overflow-hidden">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#E5EAE8]">
            <Smartphone
              className="w-4 h-4 text-emerald-400 shrink-0"
              aria-hidden="true"
            />
            <span>Active Signed Token Preview</span>
          </div>
          <p className="text-[11px] font-mono text-[#7E8790] break-all bg-[#0B0D0F] border border-[#1E2226] rounded-xl p-3">
            {tokenData?.token ?? 'Waiting for kiosk token...'}
          </p>
        </div>
      </section>
    </div>
  );
}
