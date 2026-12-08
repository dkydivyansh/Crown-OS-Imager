import { useMemo } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import type { CrownEdition, TargetDrive } from '../data/mockData';
import AnimatedList, { type AnimatedListItem } from './AnimatedList';

interface SelectDriveStepProps {
  drives: TargetDrive[];
  loading?: boolean;
  error?: string | null;
  selectedEdition: CrownEdition;
  selectedDrive: TargetDrive | null;
  confirmOpen: boolean;
  onSelectDrive: (drive: TargetDrive) => void;
  onRefreshDrives: () => void;
  onCloseConfirm: () => void;
  onConfirmFlash: () => void;
}

interface DriveListItem extends AnimatedListItem {
  drive: TargetDrive;
}

export function SelectDriveStep({
  drives,
  loading = false,
  error = null,
  selectedEdition,
  selectedDrive,
  confirmOpen,
  onSelectDrive,
  onRefreshDrives,
  onCloseConfirm,
  onConfirmFlash,
}: SelectDriveStepProps) {
  const listItems: DriveListItem[] = useMemo(
    () =>
      drives.map((drive) => {
        const tooSmall = drive.sizeBytes < selectedEdition.sizeBytes;
        return {
          id: drive.id,
          title: drive.name,
          description: `${drive.busProtocol} · ${drive.devicePath}`,
          meta: drive.sizeLabel,
          badge: tooSmall ? 'Insufficient Capacity' : undefined,
          badgeTone: tooSmall ? 'danger' : 'neutral',
          disabled: tooSmall,
          drive,
        };
      }),
    [drives, selectedEdition.sizeBytes]
  );

  const selectedIndex = selectedDrive
    ? listItems.findIndex((item) => item.drive.id === selectedDrive.id)
    : -1;

  return (
    <div className="flex min-h-[430px] w-full flex-col justify-center">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-xl font-semibold tracking-tight text-white">
          Select Target Drive
        </h2>

        <button
          type="button"
          disabled={loading}
          onClick={onRefreshDrives}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/[0.12] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:border-white/45 hover:bg-white/[0.18] disabled:cursor-not-allowed disabled:opacity-50 active:scale-[0.98] cursor-pointer"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 text-white/90 ${
              loading ? 'animate-spin motion-reduce:animate-none' : ''
            }`}
          />
          <span>{loading ? 'Scanning...' : 'Rescan'}</span>
        </button>
      </div>

      {loading && drives.length === 0 ? (
        <div
          className="flex items-center gap-3 rounded-2xl border border-white/[0.12] bg-zinc-950/70 px-5 py-4 text-sm text-zinc-200"
          role="status"
          aria-live="polite"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-white motion-reduce:animate-none" />
          <span>Scanning removable USB drives...</span>
        </div>
      ) : error && drives.length === 0 ? (
        <div className="rounded-2xl border border-red-500/30 bg-zinc-950/75 p-6 text-center">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10 text-red-400">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <p className="mt-3 text-sm font-medium text-white">
            Unable to enumerate USB drives
          </p>
          <p className="mt-1 text-xs text-zinc-400">{error}</p>
          <button
            type="button"
            onClick={onRefreshDrives}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-white/30 bg-white/[0.12] px-4 py-2 text-xs font-semibold text-white transition-colors hover:border-white/50 hover:bg-white/[0.18] cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry</span>
          </button>
        </div>
      ) : (
        <AnimatedList
          items={listItems}
          selectedIndex={selectedIndex}
          onItemSelect={(item) => onSelectDrive(item.drive)}
          animation="slide"
          theme="dark"
          maxHeightClassName="max-h-[370px]"
          emptyText="No removable USB drives detected. Insert a USB drive and click Rescan."
        />
      )}

      {confirmOpen && selectedDrive && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6">
          <div className="w-full max-w-sm rounded-3xl border border-white/[0.12] bg-zinc-950/95 p-6 shadow-[0_24px_48px_-12px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.1)] animate-step-enter">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/30 bg-amber-400/10 text-amber-300">
                <AlertTriangle className="h-4 w-4" />
              </div>
              <h3 className="text-base font-semibold tracking-tight text-white">
                Erase Target Drive
              </h3>
            </div>

            <div className="mt-4 space-y-2 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-4 py-3 text-xs">
              <div className="flex items-center justify-between gap-4">
                <span className="text-zinc-400">Image</span>
                <span className="truncate font-medium text-zinc-100">
                  {selectedEdition.name}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-zinc-400">Drive</span>
                <span className="truncate font-mono text-zinc-100">
                  {selectedDrive.name} · {selectedDrive.sizeLabel}
                </span>
              </div>
            </div>

            <div className="mt-5 flex items-center gap-2.5">
              <button
                type="button"
                onClick={onCloseConfirm}
                className="flex-1 rounded-2xl border border-white/[0.1] bg-white/[0.04] py-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:bg-white/[0.08] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={onConfirmFlash}
                className="flex-1 rounded-2xl border border-white/35 bg-white/[0.12] py-2.5 text-xs font-semibold text-white transition-colors hover:border-white/55 hover:bg-white/[0.18] cursor-pointer"
              >
                Erase &amp; Flash
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
