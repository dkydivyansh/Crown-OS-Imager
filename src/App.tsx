import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { X } from 'lucide-react';
import pkg from '../package.json';
import { fetchManifest, formatSizeLabel, type LauncherNotice } from './api/manifest';
import {
  CROWN_OS_EDITIONS,
  MOCK_REMOVABLE_DRIVES,
  type CrownEdition,
  type TargetDrive,
} from './data/mockData';
import Heatwave from './components/Heatwave';
import Stepper, { Step } from './components/Stepper';
import { StartScreen } from './components/StartScreen';
import { SelectOsStep } from './components/SelectOsStep';
import { SelectDriveStep } from './components/SelectDriveStep';
import { FlashProgressStep } from './components/FlashProgressStep';

const HEATWAVE_COLORS = ['#4a3a9c', '#8eb2ea', '#f97316', '#d6f2ef', '#f2d48c'];
const GITHUB_URL = 'https://github.com/dkydivyansh/Crown-OS-Imager';

export default function App() {
  const [step, setStep] = useState(1);
  const [editions, setEditions] = useState<CrownEdition[]>([]);
  const [selectedEdition, setSelectedEdition] = useState<CrownEdition | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [usingOfflineFallback, setUsingOfflineFallback] = useState(false);
  const [launcherNotice, setLauncherNotice] = useState<LauncherNotice | null>(null);
  const [noticeDismissed, setNoticeDismissed] = useState(false);

  const [drives, setDrives] = useState<TargetDrive[]>([]);
  const [drivesLoading, setDrivesLoading] = useState(false);
  const [drivesError, setDrivesError] = useState<string | null>(null);
  const [selectedDrive, setSelectedDrive] = useState<TargetDrive | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [flashFinished, setFlashFinished] = useState(false);
  const [abortSignal, setAbortSignal] = useState(0);

  const abortRef = useRef<AbortController | null>(null);

  const loadCatalog = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setCatalogLoading(true);
    setCatalogError(null);

    try {
      const manifest = await fetchManifest(controller.signal);
      if (controller.signal.aborted) return;

      setEditions(manifest.editions);
      setUsingOfflineFallback(false);
      setLauncherNotice(manifest.launcher?.notice ?? null);

      setSelectedEdition((prev) => {
        if (prev) {
          const match = manifest.editions.find((item) => item.id === prev.id);
          if (match) return match;
        }
        return (
          manifest.editions.find((item) => item.recommended) ??
          manifest.editions[0] ??
          null
        );
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (controller.signal.aborted) return;
      const message =
        error instanceof Error ? error.message : 'Unable to fetch release catalog';
      setCatalogError(message);
    } finally {
      if (!controller.signal.aborted) {
        setCatalogLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadCatalog]);

  const handleUseOfflineFallback = useCallback(() => {
    setEditions(CROWN_OS_EDITIONS);
    setSelectedEdition(
      CROWN_OS_EDITIONS.find((item) => item.recommended) ?? CROWN_OS_EDITIONS[0] ?? null
    );
    setUsingOfflineFallback(true);
    setCatalogError(null);
  }, []);

  const loadDrives = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent ?? false;
    const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
    if (!inTauri) {
      setDrives([...MOCK_REMOVABLE_DRIVES]);
      setDrivesError(null);
      return;
    }

    if (!silent) {
      setDrivesLoading(true);
    }
    setDrivesError(null);
    try {
      interface BackendDriveInfo {
        devicePath: string;
        displayName: string;
        vendor: string;
        model: string;
        sizeBytes: number;
        busType: string;
        mountPoints: string[];
      }
      const list = await invoke<BackendDriveInfo[]>('list_drives');
      const mapped: TargetDrive[] = list.map((d) => ({
        id: d.devicePath,
        name: d.displayName,
        vendor: d.vendor || 'USB',
        devicePath: d.devicePath,
        busProtocol: d.busType.toUpperCase(),
        sizeBytes: d.sizeBytes,
        sizeLabel: formatSizeLabel(d.sizeBytes),
        mountPoint: d.mountPoints[0] ?? 'Unmounted',
        filesystem: 'Removable',
        serial: d.devicePath,
      }));
      setDrives((prev) => {
        const unchanged =
          prev.length === mapped.length &&
          prev.every(
            (item, idx) =>
              item.id === mapped[idx]?.id &&
              item.sizeBytes === mapped[idx]?.sizeBytes &&
              item.name === mapped[idx]?.name &&
              item.mountPoint === mapped[idx]?.mountPoint
          );
        return unchanged ? prev : mapped;
      });
      setSelectedDrive((prev) => {
        if (!prev) return null;
        const stillPresent = mapped.find((item) => item.id === prev.id) ?? null;
        if (!stillPresent) {
          setConfirmOpen(false);
        }
        return stillPresent;
      });
    } catch (err) {
      setDrivesError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!silent) {
        setDrivesLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (step !== 3) return;
    void loadDrives();

    const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
    if (!inTauri) return;

    let disposed = false;
    let unlisten: (() => void) | null = null;
    void listen('drives-changed', () => {
      if (!disposed) {
        void loadDrives({ silent: true });
      }
    }).then((fn) => {
      if (disposed) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [step, loadDrives]);

  const handleRefreshDrives = () => {
    void loadDrives();
  };

  const handleFlashAnother = () => {
    setSelectedDrive(null);
    setFlashFinished(false);
    setAbortSignal(0);
    setStep(2);
  };

  const handleResetToStart = () => {
    setSelectedDrive(null);
    setFlashFinished(false);
    setAbortSignal(0);
    setStep(1);
  };

  const handleStatusChange = useCallback((finished: boolean) => {
    setFlashFinished(finished);
  }, []);

  const showNotice = Boolean(launcherNotice?.enabled && !noticeDismissed);

  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden bg-black text-zinc-100 select-none">
      <div className="pointer-events-none absolute inset-0 z-0">
        <Heatwave
          colors={HEATWAVE_COLORS}
          backgroundColor="#000000"
          source="bottom"
          spacing={1}
          spread={1.55}
          stretch={1.15}
          fill={0.55}
          haze={0.45}
          heat={1.1}
          speed={1}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/25 to-transparent" />
      </div>

      {step === 1 && (
        <div className="absolute top-5 right-6 z-20 inline-flex items-center gap-3 rounded-full border border-white/[0.1] bg-black/65 px-3.5 py-1.5">
          <span className="font-mono text-xs text-zinc-200/90">v{pkg.version}</span>
          <span className="h-3 w-px bg-white/15" aria-hidden="true" />
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Crown OS Imager on GitHub"
            title={GITHUB_URL}
            className="inline-flex items-center text-zinc-200/90 transition-colors hover:text-white"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="currentColor"
              className="h-4 w-4"
            >
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z"
              />
            </svg>
          </a>
        </div>
      )}

      {showNotice && launcherNotice && (
        <div
          className={`absolute top-5 left-6 z-20 flex max-w-md items-center gap-2.5 rounded-full border px-3.5 py-1.5 text-xs ${
            launcherNotice.level === 'maintenance'
              ? 'border-red-400/35 bg-red-950/75 text-red-100'
              : launcherNotice.level === 'warning'
                ? 'border-amber-400/35 bg-amber-950/75 text-amber-100'
                : 'border-white/15 bg-zinc-950/80 text-zinc-100'
          }`}
        >
          <span className="truncate font-medium">
            {launcherNotice.title ? `${launcherNotice.title}: ` : ''}
            {launcherNotice.message}
          </span>
          {launcherNotice.linkUrl && (
            <a
              href={launcherNotice.linkUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 font-semibold underline underline-offset-2 hover:text-white"
            >
              Details
            </a>
          )}
          {launcherNotice.dismissible && (
            <button
              type="button"
              aria-label="Dismiss notice"
              onClick={() => setNoticeDismissed(true)}
              className="shrink-0 text-current/75 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      <div className="relative z-10 flex h-full w-full flex-col px-6 py-5">
        <Stepper
          step={step}
          onStepChange={(next) => {
            if (next === 4) {
              if (step === 3 && selectedDrive) {
                setConfirmOpen(true);
              }
              return;
            }
            setStep(next);
          }}
          transition="none"
          theme="dark"
          frame={false}
          linear={true}
          width="100%"
          disableStepIndicators={step === 4 && !flashFinished}
          showFooter={step > 1}
          backButtonText={step === 4 && flashFinished ? 'Start Over' : 'Back'}
          nextButtonText={step === 3 ? 'Flash Drive' : 'Continue'}
          completeButtonText={flashFinished ? 'Flash Another' : 'Abort'}
          backButtonProps={
            step === 4
              ? flashFinished
                ? {
                    onClick: (e) => {
                      e.preventDefault();
                      handleResetToStart();
                    },
                  }
                : { style: { visibility: 'hidden' } }
              : {}
          }
          nextButtonProps={
            step === 2
              ? {
                  disabled: catalogLoading || !selectedEdition,
                }
              : step === 3
                ? {
                    disabled: !selectedDrive || !selectedEdition,
                    onClick: (e) => {
                      e.preventDefault();
                      if (selectedDrive) setConfirmOpen(true);
                    },
                  }
                : step === 4
                  ? {
                      onClick: (e) => {
                        e.preventDefault();
                        if (flashFinished) {
                          handleFlashAnother();
                        } else {
                          setAbortSignal((n) => n + 1);
                        }
                      },
                    }
                  : {}
          }
        >
          <Step title="Start">
            <StartScreen onStart={() => setStep(2)} />
          </Step>

          <Step title="System Image">
            <SelectOsStep
              editions={editions}
              selectedEdition={selectedEdition}
              loading={catalogLoading}
              error={catalogError}
              usingOfflineFallback={usingOfflineFallback}
              onSelect={setSelectedEdition}
              onRefresh={() => void loadCatalog()}
              onUseOfflineFallback={handleUseOfflineFallback}
            />
          </Step>

          <Step title="Target Drive">
            {selectedEdition ? (
              <SelectDriveStep
                drives={drives}
                loading={drivesLoading}
                error={drivesError}
                selectedEdition={selectedEdition}
                selectedDrive={selectedDrive}
                confirmOpen={confirmOpen}
                onSelectDrive={setSelectedDrive}
                onRefreshDrives={handleRefreshDrives}
                onCloseConfirm={() => setConfirmOpen(false)}
                onConfirmFlash={() => {
                  setConfirmOpen(false);
                  setFlashFinished(false);
                  setAbortSignal(0);
                  setStep(4);
                }}
              />
            ) : null}
          </Step>

          <Step title="Write & Verify" disabled>
            {selectedDrive && selectedEdition ? (
              <FlashProgressStep
                selectedEdition={selectedEdition}
                selectedDrive={selectedDrive}
                abortSignal={abortSignal}
                onStatusChange={handleStatusChange}
              />
            ) : null}
          </Step>
        </Stepper>
      </div>
    </div>
  );
}
