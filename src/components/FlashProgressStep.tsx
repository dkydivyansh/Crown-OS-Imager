import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  Check,
  CheckCircle2,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import type { CrownEdition, FlashStage, TargetDrive } from '../data/mockData';

interface FlashProgressStepProps {
  selectedEdition: CrownEdition;
  selectedDrive: TargetDrive;
  abortSignal: number;
  onStatusChange: (finished: boolean) => void;
}

interface BackendFlashProgressEvent {
  phase:
    | 'preparing'
    | 'downloading'
    | 'paused'
    | 'flashing'
    | 'verifying'
    | 'ejecting'
    | 'complete'
    | 'failed';
  bytesProcessed: number;
  totalBytes: number;
  speedMbps: number;
  message?: string | null;
}

interface InstallStepDef {
  id: Exclude<FlashStage, 'completed' | 'cancelled'>;
  label: string;
  activeText: string;
  doneText: string;
}

const INSTALL_STEPS: InstallStepDef[] = [
  {
    id: 'downloading',
    label: 'Downloading System Image',
    activeText: 'Fetching Crown OS package',
    doneText: 'Downloaded',
  },
  {
    id: 'verifying-package',
    label: 'Verifying Package',
    activeText: 'Validating SHA-256 signature',
    doneText: 'Verified',
  },
  {
    id: 'flashing',
    label: 'Flashing Image',
    activeText: 'Writing sectors to USB drive',
    doneText: 'Written',
  },
  {
    id: 'verifying-media',
    label: 'Verifying Media',
    activeText: 'Read-back check & safe eject',
    doneText: 'Verified & Ejected',
  },
];

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatByteProgress(processed: number, total: number): string {
  if (total > 0) {
    return `${formatMegabytes(processed)} / ${formatMegabytes(total)}`;
  }
  if (processed > 0) {
    return formatMegabytes(processed);
  }
  return '';
}

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function FlashProgressStep({
  selectedEdition,
  selectedDrive,
  abortSignal,
  onStatusChange,
}: FlashProgressStepProps) {
  const [stage, setStage] = useState<FlashStage>('downloading');
  const [activeIndex, setActiveIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [speedMbps, setSpeedMbps] = useState(0);
  const [bytesProcessed, setBytesProcessed] = useState(0);
  const [totalBytes, setTotalBytes] = useState(selectedEdition.sizeBytes);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [pausePending, setPausePending] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  const cancelledRef = useRef(false);
  const pausedRef = useRef(false);
  const currentPhaseRef = useRef<BackendFlashProgressEvent['phase'] | null>(null);

  useEffect(() => {
    if (abortSignal > 0 && !cancelledRef.current) {
      cancelledRef.current = true;
      pausedRef.current = false;
      setIsPaused(false);
      setPausePending(false);
      setStage('cancelled');
      setSpeedMbps(0);
      onStatusChange(true);
      if (isTauriRuntime()) {
        void invoke('abort_flash').catch(() => {});
      }
    }
  }, [abortSignal, onStatusChange]);

  const handleTogglePause = async () => {
    if (stage !== 'downloading' || pausePending) {
      return;
    }

    if (!isTauriRuntime()) {
      const nextPaused = !pausedRef.current;
      pausedRef.current = nextPaused;
      setIsPaused(nextPaused);
      setSpeedMbps(nextPaused ? 0 : 88.4);
      setStatusMessage(nextPaused ? 'Download paused' : 'Resuming download');
      return;
    }

    setPausePending(true);
    try {
      if (isPaused) {
        await invoke('resume_flash');
        pausedRef.current = false;
        setIsPaused(false);
        setStatusMessage('Resuming download...');
      } else {
        await invoke('pause_flash');
        pausedRef.current = true;
        setIsPaused(true);
        setSpeedMbps(0);
        setStatusMessage('Pausing download...');
      }
    } catch {
      // Backend events keep paused state synchronized if IPC fails
    } finally {
      setPausePending(false);
    }
  };

  useEffect(() => {
    cancelledRef.current = false;
    pausedRef.current = false;
    currentPhaseRef.current = null;
    setIsPaused(false);
    setPausePending(false);
    setErrorMessage(null);
    setStatusMessage(null);
    setBytesProcessed(0);
    setTotalBytes(selectedEdition.sizeBytes);
    onStatusChange(false);

    if (isTauriRuntime() && selectedEdition.isoUrl) {
      setStage('downloading');
      setActiveIndex(0);
      setProgress(1);
      setSpeedMbps(0);

      let unlisten: (() => void) | null = null;
      let disposed = false;

      const startRealFlash = async () => {
        try {
          unlisten = await listen<BackendFlashProgressEvent>(
            'flash-progress',
            (event) => {
              if (disposed || cancelledRef.current) return;
              const ev = event.payload;
              const effectiveTotal = ev.totalBytes || selectedEdition.sizeBytes;
              const ratio =
                effectiveTotal > 0
                  ? Math.min(1, ev.bytesProcessed / effectiveTotal)
                  : 0;
              const prevPhase = currentPhaseRef.current;
              const prevWasDownload =
                prevPhase === 'downloading' || prevPhase === 'paused';
              const currIsDownload =
                ev.phase === 'downloading' || ev.phase === 'paused';
              const phaseChanged =
                prevPhase !== ev.phase && !(prevWasDownload && currIsDownload);
              currentPhaseRef.current = ev.phase;

              setSpeedMbps(ev.speedMbps || 0);
              if (ev.totalBytes > 0) {
                setBytesProcessed((prev) =>
                  phaseChanged ? ev.bytesProcessed || 0 : Math.max(prev, ev.bytesProcessed || 0)
                );
                setTotalBytes(ev.totalBytes);
              } else if (phaseChanged) {
                setBytesProcessed(0);
              }
              if (ev.message) {
                setStatusMessage(ev.message);
              }

              switch (ev.phase) {
                case 'preparing':
                  if (ev.totalBytes > 0) {
                    pausedRef.current = false;
                    setIsPaused(false);
                    setPausePending(false);
                    setStage('verifying-package');
                    setActiveIndex(1);
                    setProgress((p) => Math.max(p, 35 + Math.round(ratio * 10)));
                  } else {
                    setStage('downloading');
                    setActiveIndex(0);
                    setProgress((p) => Math.max(p, 2));
                  }
                  break;
                case 'downloading':
                  pausedRef.current = false;
                  setIsPaused(false);
                  setPausePending(false);
                  setStage('downloading');
                  setActiveIndex(0);
                  setProgress((p) => Math.max(p, 2, Math.round(ratio * 35)));
                  break;
                case 'paused':
                  pausedRef.current = true;
                  setIsPaused(true);
                  setPausePending(false);
                  setStage('downloading');
                  setActiveIndex(0);
                  setSpeedMbps(0);
                  if (ratio > 0) {
                    setProgress((p) => Math.max(p, 2, Math.round(ratio * 35)));
                  }
                  break;
                case 'flashing':
                  pausedRef.current = false;
                  setIsPaused(false);
                  setPausePending(false);
                  setStage('flashing');
                  setActiveIndex(2);
                  setProgress((p) => Math.max(p, 45 + Math.round(ratio * 35)));
                  break;
                case 'verifying':
                  pausedRef.current = false;
                  setIsPaused(false);
                  setPausePending(false);
                  setStage('verifying-media');
                  setActiveIndex(3);
                  setProgress((p) => Math.max(p, 80 + Math.round(ratio * 18)));
                  break;
                case 'ejecting':
                  pausedRef.current = false;
                  setIsPaused(false);
                  setPausePending(false);
                  setStage('verifying-media');
                  setActiveIndex(3);
                  setProgress(99);
                  break;
                case 'complete':
                  pausedRef.current = false;
                  setIsPaused(false);
                  setPausePending(false);
                  setStage('completed');
                  setActiveIndex(INSTALL_STEPS.length);
                  setProgress(100);
                  setSpeedMbps(0);
                  setBytesProcessed(effectiveTotal);
                  onStatusChange(true);
                  break;
                case 'failed':
                  pausedRef.current = false;
                  setIsPaused(false);
                  setPausePending(false);
                  setStage('cancelled');
                  setErrorMessage(ev.message || 'Flashing failed');
                  setSpeedMbps(0);
                  onStatusChange(true);
                  break;
              }
            }
          );

          await invoke('start_flash', {
            request: {
              source: {
                kind: 'catalogUrl',
                url: selectedEdition.isoUrl,
                mirrorUrl: selectedEdition.mirrorUrl || null,
                sha256: selectedEdition.sha256 || null,
              },
              targetDevicePath: selectedDrive.devicePath,
              expectedSha256: selectedEdition.sha256 || null,
              verifyAfterWrite: true,
              ejectAfterWrite: true,
            },
          });
        } catch (err) {
          if (disposed || cancelledRef.current) return;
          const msg = err instanceof Error ? err.message : String(err);
          pausedRef.current = false;
          setIsPaused(false);
          setPausePending(false);
          setStage('cancelled');
          setErrorMessage((prev) => prev || msg);
          setSpeedMbps(0);
          onStatusChange(true);
        }
      };

      void startRealFlash();

      return () => {
        disposed = true;
        cancelledRef.current = true;
        unlisten?.();
      };
    }

    // Browser preview fallback (when running `npm run dev` without Tauri)
    const simTotal = selectedEdition.sizeBytes || 2_400_000_000;
    setTotalBytes(simTotal);
    setStage('downloading');
    setActiveIndex(0);
    setProgress(2);
    setBytesProcessed(Math.round(simTotal * 0.05));
    setSpeedMbps(84.2);

    let elapsed = 0;
    const keyframes: Array<{ ms: number; run: () => void }> = [
      {
        ms: 350,
        run: () => {
          setProgress(10);
          setBytesProcessed(Math.round(simTotal * 0.25));
          setSpeedMbps(88.4);
        },
      },
      {
        ms: 750,
        run: () => {
          setProgress(19);
          setBytesProcessed(Math.round(simTotal * 0.55));
          setSpeedMbps(92.1);
        },
      },
      {
        ms: 1150,
        run: () => {
          setProgress(27);
          setBytesProcessed(Math.round(simTotal * 0.85));
          setSpeedMbps(94.6);
        },
      },
      {
        ms: 1500,
        run: () => {
          setProgress(30);
          setBytesProcessed(simTotal);
          setSpeedMbps(0);
        },
      },
      {
        ms: 1650,
        run: () => {
          pausedRef.current = false;
          setIsPaused(false);
          setStage('verifying-package');
          setActiveIndex(1);
          setProgress(34);
          setBytesProcessed(Math.round(simTotal * 0.45));
          setSpeedMbps(0);
        },
      },
      {
        ms: 2150,
        run: () => {
          setProgress(42);
          setBytesProcessed(simTotal);
        },
      },
      {
        ms: 2500,
        run: () => {
          setStage('flashing');
          setActiveIndex(2);
          setProgress(45);
          setBytesProcessed(Math.round(simTotal * 0.1));
          setSpeedMbps(136.4);
        },
      },
      {
        ms: 2950,
        run: () => {
          setProgress(54);
          setBytesProcessed(Math.round(simTotal * 0.35));
          setSpeedMbps(141.2);
        },
      },
      {
        ms: 3400,
        run: () => {
          setProgress(63);
          setBytesProcessed(Math.round(simTotal * 0.6));
          setSpeedMbps(144.8);
        },
      },
      {
        ms: 3850,
        run: () => {
          setProgress(72);
          setBytesProcessed(Math.round(simTotal * 0.85));
          setSpeedMbps(143.1);
        },
      },
      {
        ms: 4300,
        run: () => {
          setProgress(82);
          setBytesProcessed(simTotal);
          setSpeedMbps(0);
        },
      },
      {
        ms: 4650,
        run: () => {
          setStage('verifying-media');
          setActiveIndex(3);
          setProgress(86);
          setBytesProcessed(Math.round(simTotal * 0.35));
          setSpeedMbps(169.5);
        },
      },
      {
        ms: 5150,
        run: () => {
          setProgress(93);
          setBytesProcessed(Math.round(simTotal * 0.8));
          setSpeedMbps(172.0);
        },
      },
      {
        ms: 5650,
        run: () => {
          setProgress(100);
          setBytesProcessed(simTotal);
          setSpeedMbps(0);
        },
      },
      {
        ms: 6050,
        run: () => {
          setStage('completed');
          setActiveIndex(INSTALL_STEPS.length);
          onStatusChange(true);
        },
      },
    ];
    let nextKeyframe = 0;

    const intervalId = window.setInterval(() => {
      if (cancelledRef.current || pausedRef.current) return;
      elapsed += 150;
      while (nextKeyframe < keyframes.length && elapsed >= keyframes[nextKeyframe].ms) {
        keyframes[nextKeyframe].run();
        nextKeyframe += 1;
      }
      if (nextKeyframe >= keyframes.length) {
        window.clearInterval(intervalId);
      }
    }, 150);

    return () => {
      cancelledRef.current = true;
      window.clearInterval(intervalId);
    };
  }, [selectedEdition, selectedDrive, onStatusChange, retryCount]);

  const isComplete = stage === 'completed';
  const isCancelled = stage === 'cancelled';
  const transferLabel = formatByteProgress(bytesProcessed, totalBytes);

  return (
    <div className="flex min-h-[430px] w-full flex-col justify-center">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          {isComplete ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-white" />
          ) : isCancelled ? (
            <XCircle className="h-5 w-5 shrink-0 text-red-400" />
          ) : isPaused ? (
            <Pause className="h-5 w-5 shrink-0 text-amber-300" />
          ) : (
            <Loader2 className="h-5 w-5 shrink-0 animate-spin text-white" />
          )}
          <div className="min-w-0">
            <h2 className="truncate text-xl font-semibold tracking-tight text-white">
              {isComplete
                ? 'Installation Complete'
                : isCancelled
                  ? errorMessage
                    ? 'Installation Failed'
                    : 'Installation Aborted'
                  : isPaused
                    ? 'Download Paused'
                    : 'Installing Crown OS'}
            </h2>
            {!isComplete && !isCancelled && statusMessage && (
              <p className="truncate text-xs text-zinc-400">{statusMessage}</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          {!isComplete && !isCancelled && transferLabel && (
            <span className="font-mono text-xs tabular-nums text-zinc-300">
              {transferLabel}
            </span>
          )}
          {speedMbps > 0 && (
            <span className="font-mono text-xs tabular-nums text-zinc-200/80">
              {speedMbps.toFixed(1)} MB/s
            </span>
          )}
          <span className="font-mono text-lg font-semibold tabular-nums text-white">
            {progress}%
          </span>
        </div>
      </div>

      {errorMessage && (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-red-500/35 bg-red-950/40 px-4 py-3 text-xs text-red-100">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldAlert className="h-4 w-4 shrink-0 text-red-300" />
            <span className="leading-relaxed">{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setRetryCount((n) => n + 1)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-red-400/40 bg-red-500/20 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:border-red-300/60 hover:bg-red-500/30 cursor-pointer"
          >
            <RefreshCw className="h-3 w-3" />
            <span>Retry</span>
          </button>
        </div>
      )}

      <div className="mt-4 h-2 w-full overflow-hidden rounded-full border border-white/[0.1] bg-zinc-950/75">
        <div
          className={`h-full rounded-full transition-[width] duration-300 ease-out ${
            isCancelled ? 'bg-red-500' : 'bg-white'
          }`}
          style={{ width: `${progress}%` }}
        />
      </div>

      <div className="mt-5 space-y-2.5">
        {INSTALL_STEPS.map((step, index) => {
          const done = isComplete || index < activeIndex;
          const aborted = isCancelled && index === activeIndex;
          const active = !isComplete && !isCancelled && index === activeIndex;

          const detail = done
            ? step.doneText
            : aborted
              ? errorMessage
                ? 'Failed'
                : 'Aborted'
              : active
                ? isPaused && step.id === 'downloading'
                  ? transferLabel
                    ? `${transferLabel} · Paused`
                    : 'Paused'
                  : transferLabel || step.activeText
                : 'Pending';

          return (
            <div
              key={step.id}
              className={`flex items-center justify-between gap-4 rounded-2xl border px-5 py-3.5 transition-colors duration-200 ${
                done
                  ? 'border-white/25 bg-zinc-950/70'
                  : aborted
                    ? 'border-red-500/35 bg-red-950/35'
                    : active
                      ? 'border-white/45 bg-zinc-950/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]'
                      : 'border-white/[0.08] bg-zinc-950/55 opacity-55'
              }`}
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors duration-200 ${
                    done
                      ? 'border-white bg-white text-black'
                      : aborted
                        ? 'border-red-400/60 bg-red-500/20 text-red-300'
                        : active
                          ? isPaused && step.id === 'downloading'
                            ? 'border-amber-300/50 bg-amber-400/15 text-amber-200'
                            : 'border-white/40 bg-white/10 text-white'
                          : 'border-zinc-700 bg-transparent text-zinc-500'
                  }`}
                >
                  {done ? (
                    <Check className="h-3.5 w-3.5 stroke-[3]" />
                  ) : aborted ? (
                    <X className="h-3.5 w-3.5 stroke-[2.5]" />
                  ) : active ? (
                    isPaused && step.id === 'downloading' ? (
                      <Pause className="h-3.5 w-3.5" />
                    ) : (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )
                  ) : (
                    <span className="font-mono text-[11px]">{index + 1}</span>
                  )}
                </span>

                <span
                  className={`truncate text-sm font-medium ${
                    done || active ? 'text-white' : 'text-zinc-300'
                  }`}
                >
                  {step.label}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-3">
                {active && step.id === 'downloading' && (
                  <button
                    type="button"
                    onClick={() => void handleTogglePause()}
                    disabled={pausePending}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/[0.08] px-2.5 py-1 text-xs font-medium text-white transition-colors hover:border-white/35 hover:bg-white/[0.14] disabled:opacity-50 cursor-pointer"
                  >
                    {isPaused ? (
                      <>
                        <Play className="h-3 w-3 fill-current" />
                        <span>Resume</span>
                      </>
                    ) : (
                      <>
                        <Pause className="h-3 w-3" />
                        <span>Pause</span>
                      </>
                    )}
                  </button>
                )}
                <span
                  className={`font-mono text-xs tabular-nums ${
                    done
                      ? 'text-zinc-200'
                      : aborted
                        ? 'text-red-300'
                        : active
                          ? isPaused && step.id === 'downloading'
                            ? 'text-amber-200'
                            : 'text-zinc-200/90'
                          : 'text-zinc-500'
                  }`}
                >
                  {detail}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
