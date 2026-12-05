import { useMemo, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { CrownEdition, TargetDrive } from '../data/mockData';
import AnimatedList, { type AnimatedListItem } from './AnimatedList';

interface SelectDriveStepProps {
  drives: TargetDrive[];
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
  selectedEdition,
  selectedDrive,
  confirmOpen,
  onSelectDrive,
  onRefreshDrives,
  onCloseConfirm,
  onConfirmFlash,
}: SelectDriveStepProps) {
  const [refreshing, setRefreshing] = useState(false);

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

  const handleRefresh = () => {
    setRefreshing(true);
    onRefreshDrives();
    window.setTimeout(() => setRefreshing(false), 450);
  };

  return (
    <div className="flex min-h-[430px] w-full flex-col justify-center">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-xl font-semibold tracking-tight text-white">
          Select Target Drive
        </h2>

        <button
          type="button"
          onClick={handleRefresh}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-white/20 hover:text-white cursor-pointer"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 text-zinc-400 ${refreshing ? 'animate-spin' : ''}`}
          />
          <span>Rescan</span>
        </button>
      </div>

      <AnimatedList
        items={listItems}
        selectedIndex={selectedIndex}
        onItemSelect={(item) => onSelectDrive(item.drive)}
        animation="slide"
        theme="dark"
        maxHeightClassName="max-h-[390px]"
        emptyText="No removable USB drives detected."
      />

      {confirmOpen && selectedDrive && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-6 backdrop-blur-xl">
          <div className="w-full max-w-sm rounded-3xl border border-white/[0.12] bg-black/55 p-6 backdrop-blur-2xl backdrop-saturate-150 shadow-[0_24px_48px_-12px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.1)] animate-step-enter">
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
