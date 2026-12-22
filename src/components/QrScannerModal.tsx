import { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Flashlight,
  FlashlightOff,
  Loader2,
  ScanLine,
  X,
} from 'lucide-react';
import type {
  AttendanceRecord,
  CheckInVerificationResult,
  MembershipStatus,
} from '../types/gymflow';
import { GYM_KIOSK_LOBBY_PATH } from '../data/mockMemberData';
import {
  CHECKIN_ERROR_COPY,
  createKioskToken,
  verifyKioskCheckIn,
} from '../utils/checkinService';
import { CheckInResultOverlay } from './CheckInResultOverlay';

export type ServerSimulateScenario =
  | 'valid'
  | 'expired'
  | 'invalid'
  | 'revoked'
  | 'wrong_gym'
  | 'inactive_kiosk';

interface QrScannerModalProps {
  isOpen: boolean;
  membershipStatus: MembershipStatus;
  existingRecords: AttendanceRecord[];
  onClose: () => void;
  onCheckInVerified: (record: AttendanceRecord) => void;
  onVerifyServerToken?: (rawToken: string) => Promise<CheckInVerificationResult>;
  onSimulateServerScenario?: (
    scenario: ServerSimulateScenario
  ) => Promise<CheckInVerificationResult>;
}

type CameraPhase = 'prompt' | 'requesting' | 'live' | 'simulated';

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: {
      formats?: string[];
    }) => BarcodeDetectorLike;
  }
}

export function QrScannerModal({
  isOpen,
  membershipStatus,
  existingRecords,
  onClose,
  onCheckInVerified,
  onVerifyServerToken,
  onSimulateServerScenario,
}: QrScannerModalProps) {
  const [cameraPhase, setCameraPhase] = useState<CameraPhase>('requesting');
  const [cameraNotice, setCameraNotice] = useState<string | null>(null);
  const [torchOn, setTorchOn] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [result, setResult] = useState<CheckInVerificationResult | null>(null);
  const [showMoreScenarios, setShowMoreScenarios] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const verifyingRef = useRef(false);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
  }, []);

  const submitScannedToken = useCallback(
    (
      rawToken: string,
      options?: {
        overrideStatus?: MembershipStatus;
        simulateNetworkFailure?: boolean;
        serverScenario?: ServerSimulateScenario;
      }
    ) => {
      if (verifyingRef.current) return;
      verifyingRef.current = true;
      setVerifying(true);

      const useServer =
        !options?.overrideStatus &&
        !options?.simulateNetworkFailure &&
        (options?.serverScenario
          ? Boolean(onSimulateServerScenario)
          : Boolean(onVerifyServerToken));

      if (useServer) {
        const promise =
          options?.serverScenario && onSimulateServerScenario
            ? onSimulateServerScenario(options.serverScenario)
            : onVerifyServerToken!(rawToken);
        void promise
          .then((verification) => {
            setVerifying(false);
            verifyingRef.current = false;
            setResult(verification);
            if (verification.ok) {
              onCheckInVerified(verification.record);
            }
          })
          .catch(() => {
            setVerifying(false);
            verifyingRef.current = false;
            setResult({
              ok: false,
              code: 'network_error',
              ...CHECKIN_ERROR_COPY.network_error,
            });
          });
        return;
      }

      // Local verification strictly for previewing membership state / network failure simulations
      window.setTimeout(() => {
        const verification = verifyKioskCheckIn({
          qrToken: rawToken,
          membershipStatus: options?.overrideStatus ?? membershipStatus,
          existingRecords,
          now: new Date(),
          simulateNetworkFailure: options?.simulateNetworkFailure,
        });

        setVerifying(false);
        verifyingRef.current = false;
        setResult(verification);

        if (verification.ok) {
          onCheckInVerified(verification.record);
        }
      }, 280);
    },
    [
      existingRecords,
      membershipStatus,
      onCheckInVerified,
      onSimulateServerScenario,
      onVerifyServerToken,
    ]
  );

  const startLiveCamera = useCallback(async () => {
    stopCamera();
    setCameraPhase('requesting');
    setCameraNotice(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setCameraPhase('simulated');
      setCameraNotice(CHECKIN_ERROR_COPY.camera_permission_denied.message);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      streamRef.current = stream;
      setCameraPhase('live');

      window.requestAnimationFrame(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        void video.play().catch(() => {
          setCameraPhase('simulated');
          setCameraNotice(CHECKIN_ERROR_COPY.camera_permission_denied.message);
        });
      });

      const nativeDetector =
        typeof window !== 'undefined' && window.BarcodeDetector
          ? new window.BarcodeDetector({ formats: ['qr_code'] })
          : null;

      scanTimerRef.current = window.setInterval(async () => {
        if (verifyingRef.current) return;
        const video = videoRef.current;
        if (!video || video.readyState < 2 || video.videoWidth === 0) return;

        try {
          if (nativeDetector) {
            const codes = await nativeDetector.detect(video);
            const first = codes[0]?.rawValue;
            if (first) {
              stopCamera();
              submitScannedToken(first);
              return;
            }
          }

          const canvas = canvasRef.current;
          if (!canvas) return;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) return;

          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'dontInvert',
          });
          if (decoded?.data) {
            stopCamera();
            submitScannedToken(decoded.data);
          }
        } catch {
          // Ignore transient frame read failures
        }
      }, 220);
    } catch {
      setCameraPhase('simulated');
      setCameraNotice(CHECKIN_ERROR_COPY.camera_permission_denied.message);
    }
  }, [stopCamera, submitScannedToken]);

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setResult(null);
      setVerifying(false);
      setTorchOn(false);
      setShowMoreScenarios(false);
      verifyingRef.current = false;
      return;
    }

    void startLiveCamera();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      stopCamera();
    };
  }, [isOpen, onClose, startLiveCamera, stopCamera]);

  const handleToggleTorch = async () => {
    const nextState = !torchOn;
    setTorchOn(nextState);

    const videoTrack = streamRef.current?.getVideoTracks()[0];
    if (videoTrack && 'applyConstraints' in videoTrack) {
      try {
        await videoTrack.applyConstraints({
          advanced: [{ torch: nextState } as MediaTrackConstraintSet],
        });
      } catch {
        // Torch hardware not supported on this device; keep UI state for visual illumination
      }
    }
  };

  const handleSimulatedValidScan = () => {
    const freshKioskToken = createKioskToken('meridian-01', Date.now(), 45);
    submitScannedToken(freshKioskToken, { serverScenario: 'valid' });
  };

  const handleSimulatedExpiredQr = () => {
    const expiredToken = createKioskToken('meridian-01', Date.now() - 180_000, 30);
    submitScannedToken(expiredToken, { serverScenario: 'expired' });
  };

  const handleSimulatedInvalidQr = () => {
    submitScannedToken('https://example.com/unrelated-qr', {
      serverScenario: 'invalid',
    });
  };

  const handleSimulatedWrongGym = () => {
    submitScannedToken('WRONG-GYM', { serverScenario: 'wrong_gym' });
  };

  const handleSimulatedInactiveKiosk = () => {
    submitScannedToken('INACTIVE-KIOSK', { serverScenario: 'inactive_kiosk' });
  };

  const handleSimulatedNetworkError = () => {
    const freshKioskToken = createKioskToken('meridian-01', Date.now(), 45);
    submitScannedToken(freshKioskToken, { simulateNetworkFailure: true });
  };

  const handleSimulatedMembershipStatus = (status: MembershipStatus) => {
    const freshKioskToken = createKioskToken('meridian-01', Date.now(), 45);
    submitScannedToken(freshKioskToken, { overrideStatus: status });
  };

  const handleRetryScan = () => {
    setResult(null);
    setVerifying(false);
    setShowMoreScenarios(false);
    verifyingRef.current = false;
    if (cameraPhase === 'live') {
      void startLiveCamera();
    }
  };

  if (!isOpen) return null;

  if (result) {
    return (
      <CheckInResultOverlay
        result={result}
        onDone={onClose}
        onRetryScan={handleRetryScan}
      />
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Gym Kiosk QR Scanner"
      data-testid="qr-scanner-modal"
      className="fixed inset-0 z-50 bg-black flex flex-col justify-between overflow-hidden"
    >
      {/* Hidden canvas for jsQR frame decoding */}
      <canvas ref={canvasRef} className="hidden" aria-hidden="true" />

      {/* Camera Feed or Simulated Gym Entrance Backdrop */}
      <div className="absolute inset-0">
        {cameraPhase === 'live' ? (
          <video
            ref={videoRef}
            playsInline
            muted
            className="w-full h-full object-cover"
          />
        ) : !backdropFailed ? (
          <img
            src={GYM_KIOSK_LOBBY_PATH}
            alt="Gym entrance kiosk viewfinder"
            referrerPolicy="no-referrer"
            onError={() => setBackdropFailed(true)}
            className="w-full h-full object-cover scale-[1.03] opacity-55"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-b from-[#13171A] via-[#0B0D0F] to-black" />
        )}

        {/* Torch illumination visual effect in simulated mode */}
        {torchOn && cameraPhase !== 'live' && (
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.22)_0%,rgba(255,255,255,0.04)_42%,transparent_70%)] pointer-events-none transition-opacity duration-200"
          />
        )}

        {/* Measured dark scrim for contrast */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-black/80 via-black/45 to-black/92"
        />
      </div>

      {/* Top Controls Bar */}
      <div className="relative z-10 flex items-center justify-between px-4 sm:px-6 pt-5 pb-3 max-w-2xl w-full mx-auto">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close scanner"
          className="min-h-[44px] min-w-[44px] rounded-full bg-[#15181B]/85 backdrop-blur-md border border-white/10 text-[#F5F7F6] hover:bg-[#1E2328] flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>

        <div className="text-center">
          <p className="text-sm font-semibold text-[#F5F7F6] tracking-[-0.01em]">
            Kiosk QR Scanner
          </p>
          <p className="text-[11px] text-[#9AA3AC] mt-0.5">
            {cameraPhase === 'live'
              ? 'Live camera active'
              : cameraPhase === 'requesting'
                ? 'Requesting camera access...'
                : 'Simulated scanner mode'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleToggleTorch}
          aria-label={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
          aria-pressed={torchOn}
          className={`min-h-[44px] min-w-[44px] rounded-full backdrop-blur-md border flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
            torchOn
              ? 'bg-emerald-500 text-[#05140B] border-emerald-400'
              : 'bg-[#15181B]/85 text-[#F5F7F6] border-white/10 hover:bg-[#1E2328]'
          }`}
        >
          {torchOn ? (
            <Flashlight className="w-5 h-5" aria-hidden="true" />
          ) : (
            <FlashlightOff className="w-5 h-5" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Center Scanning Frame + Required Instructions */}
      <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-6">
        <p className="text-center text-sm sm:text-[15px] font-medium text-[#F5F7F6] max-w-xs mb-6 leading-snug">
          Scan the QR code displayed at your gym entrance
        </p>

        {/* Square Scanning Reticle */}
        <div
          data-testid="qr-scanner-frame"
          className="relative w-60 h-60 sm:w-64 sm:h-64 rounded-3xl overflow-hidden bg-black/20 backdrop-blur-[1px]"
        >
          <div
            aria-hidden="true"
            className="absolute inset-0 border border-white/15 rounded-3xl"
          />
          <span
            aria-hidden="true"
            className="absolute top-0 left-0 w-9 h-9 border-t-[3px] border-l-[3px] border-emerald-400 rounded-tl-3xl"
          />
          <span
            aria-hidden="true"
            className="absolute top-0 right-0 w-9 h-9 border-t-[3px] border-r-[3px] border-emerald-400 rounded-tr-3xl"
          />
          <span
            aria-hidden="true"
            className="absolute bottom-0 left-0 w-9 h-9 border-b-[3px] border-l-[3px] border-emerald-400 rounded-bl-3xl"
          />
          <span
            aria-hidden="true"
            className="absolute bottom-0 right-0 w-9 h-9 border-b-[3px] border-r-[3px] border-emerald-400 rounded-br-3xl"
          />

          {!verifying && (
            <div
              aria-hidden="true"
              className="absolute inset-x-4 top-0 h-[2px] bg-gradient-to-r from-transparent via-emerald-400 to-transparent animate-scan-sweep"
            />
          )}

          {verifying && (
            <div className="absolute inset-0 bg-black/75 backdrop-blur-sm flex flex-col items-center justify-center gap-3 px-4 text-center">
              <Loader2
                className="w-8 h-8 text-emerald-400 animate-spin"
                aria-hidden="true"
              />
              <p className="text-sm font-semibold text-[#F5F7F6]">
                Verifying check-in...
              </p>
            </div>
          )}
        </div>

        <p className="text-center text-xs sm:text-sm text-[#B3BBC3] mt-6 max-w-xs">
          Position the kiosk QR inside the frame
        </p>

        {cameraNotice && (
          <p
            data-testid="scanner-camera-notice"
            className="text-center text-xs text-amber-300 mt-2.5 max-w-sm"
          >
            {cameraNotice}
          </p>
        )}
      </div>

      {/* Bottom Simulated Kiosk Scan Controls (for preview testing & camera fallback) */}
      <div className="relative z-10 w-full max-w-lg mx-auto px-4 sm:px-6 pb-6 pb-safe">
        <div className="rounded-3xl bg-[#111417]/95 backdrop-blur-md border border-[#23292E] p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-[#9AA3AC]">
              {cameraPhase === 'live'
                ? 'No kiosk nearby? Test check-in'
                : 'Simulate scanning entrance kiosk'}
            </span>
            {cameraPhase !== 'live' && (
              <button
                type="button"
                onClick={() => void startLiveCamera()}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 hover:text-emerald-300 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded px-1 py-0.5"
              >
                <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Retry camera</span>
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={verifying}
            data-testid="scanner-sim-valid"
            onClick={handleSimulatedValidScan}
            className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 active:scale-[0.99] text-[#05140B] text-sm font-bold flex items-center justify-center gap-2 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
          >
            <ScanLine className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
            <span>Scan Kiosk QR (Valid)</span>
          </button>

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={verifying}
              data-testid="scanner-sim-expired"
              onClick={handleSimulatedExpiredQr}
              className="min-h-[40px] px-2.5 py-2 rounded-xl bg-[#1A1F23] hover:bg-[#23292F] disabled:opacity-50 text-xs font-medium text-[#D2D8DE] whitespace-nowrap truncate transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              Expired QR
            </button>
            <button
              type="button"
              disabled={verifying}
              data-testid="scanner-sim-invalid"
              onClick={handleSimulatedInvalidQr}
              className="min-h-[40px] px-2.5 py-2 rounded-xl bg-[#1A1F23] hover:bg-[#23292F] disabled:opacity-50 text-xs font-medium text-[#D2D8DE] whitespace-nowrap truncate transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              Invalid QR
            </button>
            <button
              type="button"
              disabled={verifying}
              data-testid="scanner-sim-network"
              onClick={handleSimulatedNetworkError}
              className="min-h-[40px] px-2.5 py-2 rounded-xl bg-[#1A1F23] hover:bg-[#23292F] disabled:opacity-50 text-xs font-medium text-[#D2D8DE] whitespace-nowrap truncate transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              Network Error
            </button>
          </div>

          <button
            type="button"
            data-testid="scanner-more-scenarios-btn"
            onClick={() => setShowMoreScenarios((prev) => !prev)}
            aria-expanded={showMoreScenarios}
            className="w-full min-h-[36px] flex items-center justify-center gap-1.5 text-xs text-[#848D95] hover:text-[#CFD5DB] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-lg"
          >
            <span>More validation test states</span>
            {showMoreScenarios ? (
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>

          {showMoreScenarios && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
              <button
                type="button"
                disabled={verifying}
                data-testid="scanner-sim-wrong-gym"
                onClick={handleSimulatedWrongGym}
                className="min-h-[40px] px-2.5 py-2 rounded-xl bg-[#1A1F23] hover:bg-[#23292F] text-xs font-medium text-[#D2D8DE] whitespace-nowrap truncate transition-colors cursor-pointer"
              >
                Wrong Gym
              </button>
              <button
                type="button"
                disabled={verifying}
                data-testid="scanner-sim-inactive-kiosk"
                onClick={handleSimulatedInactiveKiosk}
                className="min-h-[40px] px-2.5 py-2 rounded-xl bg-[#1A1F23] hover:bg-[#23292F] text-xs font-medium text-amber-300 whitespace-nowrap truncate transition-colors cursor-pointer"
              >
                Inactive Kiosk
              </button>
              <button
                type="button"
                disabled={verifying}
                data-testid="scanner-sim-frozen"
                onClick={() => handleSimulatedMembershipStatus('frozen')}
                className="min-h-[40px] px-2.5 py-2 rounded-xl bg-[#1A1F23] hover:bg-[#23292F] text-xs font-medium text-sky-300 whitespace-nowrap truncate transition-colors cursor-pointer"
              >
                Frozen Plan
              </button>
              <button
                type="button"
                disabled={verifying}
                data-testid="scanner-sim-mem-expired"
                onClick={() => handleSimulatedMembershipStatus('expired')}
                className="min-h-[40px] px-2.5 py-2 rounded-xl bg-[#1A1F23] hover:bg-[#23292F] text-xs font-medium text-amber-300 whitespace-nowrap truncate transition-colors cursor-pointer"
              >
                Expired Plan
              </button>
              <button
                type="button"
                disabled={verifying}
                data-testid="scanner-sim-mem-suspended"
                onClick={() => handleSimulatedMembershipStatus('suspended')}
                className="min-h-[40px] px-2.5 py-2 rounded-xl bg-[#1A1F23] hover:bg-[#23292F] text-xs font-medium text-rose-300 whitespace-nowrap truncate transition-colors cursor-pointer"
              >
                Suspended Plan
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
