import { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Loader2, X, XCircle } from 'lucide-react';
import type { CrownEdition, FlashStage, TargetDrive } from '../data/mockData';

interface FlashProgressStepProps {
  selectedEdition: CrownEdition;
  selectedDrive: TargetDrive;
  abortSignal: number;
  onStatusChange: (finished: boolean) => void;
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

function formatGigabytes(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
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

  const cancelledRef = useRef(false);

  useEffect(() => {
    if (abortSignal > 0 && !cancelledRef.current) {
      cancelledRef.current = true;
      setStage('cancelled');
      setSpeedMbps(0);
      onStatusChange(true);
    }
  }, [abortSignal, onStatusChange]);

  useEffect(() => {
    cancelledRef.current = false;
    onStatusChange(false);
    setStage('downloading');
    setActiveIndex(0);
    setProgress(2);
    setSpeedMbps(84.2);

    const timeouts: number[] = [];
    const schedule = (ms: number, fn: () => void) => {
      const id = window.setTimeout(() => {
        if (!cancelledRef.current) fn();
      }, ms);
      timeouts.push(id);
    };

    [
      [350, 10, 88.4],
      [750, 19, 92.1],
      [1150, 27, 94.6],
      [1500, 30, 0],
    ].forEach(([ms, pct, spd]) => {
      schedule(ms, () => {
        setProgress(pct);
        setSpeedMbps(spd);
      });
    });

    schedule(1650, () => {
      setStage('verifying-package');
      setActiveIndex(1);
      setProgress(34);
      setSpeedMbps(0);
    });
    schedule(2150, () => setProgress(42));

    schedule(2500, () => {
      setStage('flashing');
      setActiveIndex(2);
      setProgress(45);
      setSpeedMbps(136.4);
    });
    [
      [2950, 54, 141.2],
      [3400, 63, 144.8],
      [3850, 72, 143.1],
      [4300, 82, 0],
    ].forEach(([ms, pct, spd]) => {
      schedule(ms, () => {
        setProgress(pct);
        setSpeedMbps(spd);
      });
    });

    schedule(4650, () => {
      setStage('verifying-media');
      setActiveIndex(3);
      setProgress(86);
      setSpeedMbps(169.5);
    });
    schedule(5150, () => {
      setProgress(93);
      setSpeedMbps(172.0);
    });
    schedule(5650, () => {
      setProgress(100);
      setSpeedMbps(0);
    });

    schedule(6050, () => {
      setStage('completed');
      setActiveIndex(INSTALL_STEPS.length);
      onStatusChange(true);
    });

    return () => {
      cancelledRef.current = true;
      timeouts.forEach((id) => window.clearTimeout(id));
    };
  }, [selectedEdition, selectedDrive, onStatusChange]);

  const isComplete = stage === 'completed';
  const isCancelled = stage === 'cancelled';

  return (
    <div className="flex min-h-[430px] w-full flex-col justify-center">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {isComplete ? (
            <CheckCircle2 className="h-5 w-5 text-white" />
          ) : isCancelled ? (
            <XCircle className="h-5 w-5 text-red-400" />
          ) : (
            <Loader2 className="h-5 w-5 animate-spin text-white" />
          )}
          <h2 className="text-xl font-semibold tracking-tight text-white">
            {isComplete
              ? 'Installation Complete'
              : isCancelled
                ? 'Installation Aborted'
                : 'Installing Crown OS'}
          </h2>
        </div>

        <div className="flex items-center gap-3">
          {speedMbps > 0 && (
            <span className="font-mono text-xs text-zinc-200/80">
              {speedMbps.toFixed(1)} MB/s
            </span>
          )}
          <span className="font-mono text-lg font-semibold tabular-nums text-white">
            {progress}%
          </span>
        </div>
      </div>

      <div className="mt-4 h-2 w-full overflow-hidden rounded-full border border-white/[0.1] bg-black/35 backdrop-blur-md">
        <div
          className={`h-full rounded-full transition-all duration-300 ease-out ${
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
              ? 'Aborted'
              : active
                ? step.id === 'downloading' || step.id === 'flashing'
                  ? `${step.activeText} · ${formatGigabytes(selectedEdition.sizeBytes)}`
                  : step.activeText
                : 'Pending';

          return (
            <div
              key={step.id}
              className={`flex items-center justify-between gap-4 rounded-2xl border px-5 py-3.5 backdrop-blur-xl backdrop-saturate-150 transition-all duration-300 ${
                done
                  ? 'border-white/25 bg-black/35'
                  : aborted
                    ? 'border-red-500/35 bg-red-950/25'
                    : active
                      ? 'border-white/45 bg-black/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]'
                      : 'border-white/[0.08] bg-black/25 opacity-55'
              }`}
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-all duration-300 ${
                    done
                      ? 'border-white bg-white text-black'
                      : aborted
                        ? 'border-red-400/60 bg-red-500/20 text-red-300'
                        : active
                          ? 'border-white/40 bg-white/10 text-white'
                          : 'border-zinc-700 bg-transparent text-zinc-500'
                  }`}
                >
                  {done ? (
                    <Check className="h-3.5 w-3.5 stroke-[3]" />
                  ) : aborted ? (
                    <X className="h-3.5 w-3.5 stroke-[2.5]" />
                  ) : active ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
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

              <span
                className={`shrink-0 font-mono text-xs ${
                  done
                    ? 'text-zinc-200'
                    : aborted
                      ? 'text-red-300'
                      : active
                        ? 'text-zinc-200/90'
                        : 'text-zinc-500'
                }`}
              >
                {detail}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
