import { useMemo } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import type { CrownEdition } from '../data/mockData';
import AnimatedList, { type AnimatedListBadge, type AnimatedListItem } from './AnimatedList';

interface SelectOsStepProps {
  editions: CrownEdition[];
  selectedEdition: CrownEdition | null;
  loading: boolean;
  error: string | null;
  usingOfflineFallback?: boolean;
  onSelect: (edition: CrownEdition) => void;
  onRefresh: () => void;
  onUseOfflineFallback?: () => void;
}

interface EditionListItem extends AnimatedListItem {
  edition: CrownEdition;
}

export function SelectOsStep({
  editions,
  selectedEdition,
  loading,
  error,
  usingOfflineFallback = false,
  onSelect,
  onRefresh,
  onUseOfflineFallback,
}: SelectOsStepProps) {
  const listItems: EditionListItem[] = useMemo(
    () =>
      editions.map((edition) => {
        const badges: AnimatedListBadge[] = [];
        if (edition.isLatest) {
          badges.push({ label: 'Latest', tone: 'emerald' });
        }
        if (edition.recommended) {
          badges.push({ label: 'Recommended', tone: 'amber' });
        }
        if (edition.channel) {
          badges.push({ label: edition.channel, tone: 'neutral' });
        }

        return {
          id: edition.id,
          title: edition.name,
          description: `${edition.version} · ${edition.arch}`,
          meta: edition.sizeLabel,
          badges,
          edition,
        };
      }),
    [editions]
  );

  const selectedIndex = selectedEdition
    ? listItems.findIndex((item) => item.edition.id === selectedEdition.id)
    : -1;

  return (
    <div className="flex min-h-[430px] w-full flex-col justify-center">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h2 className="text-xl font-semibold tracking-tight text-white">
            Select System Image
          </h2>
          {usingOfflineFallback && (
            <span className="rounded-full border border-amber-400/35 bg-amber-400/10 px-2.5 py-0.5 text-[10px] font-medium text-amber-300">
              Offline Catalog
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/[0.12] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:border-white/45 hover:bg-white/[0.18] disabled:cursor-not-allowed disabled:opacity-50 active:scale-[0.98] cursor-pointer"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 text-white/90 ${
              loading ? 'animate-spin motion-reduce:animate-none' : ''
            }`}
          />
          <span>{loading ? 'Loading...' : 'Refresh'}</span>
        </button>
      </div>

      {loading && editions.length === 0 ? (
        <div
          className="space-y-2.5"
          role="status"
          aria-live="polite"
          aria-label="Fetching Crown OS releases"
        >
          <div className="flex items-center gap-3 rounded-2xl border border-white/[0.12] bg-zinc-950/70 px-5 py-4 text-sm text-zinc-200">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-white motion-reduce:animate-none" />
            <span>Fetching Crown OS releases from server...</span>
          </div>
          {[0, 1, 2].map((skeleton) => (
            <div
              key={skeleton}
              aria-hidden="true"
              className="flex items-center justify-between gap-4 rounded-2xl border border-white/[0.08] bg-zinc-950/55 px-5 py-4 animate-pulse motion-reduce:animate-none"
            >
              <div className="space-y-2">
                <div className="h-3.5 w-40 rounded bg-white/10" />
                <div className="h-2.5 w-28 rounded bg-white/[0.07]" />
              </div>
              <div className="h-3 w-14 rounded bg-white/10" />
            </div>
          ))}
        </div>
      ) : error && editions.length === 0 ? (
        <div className="rounded-2xl border border-red-500/30 bg-zinc-950/75 p-6 text-center">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10 text-red-400">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <p className="mt-3 text-sm font-medium text-white">
            Could not load releases from API
          </p>
          <p className="mt-1 text-xs text-zinc-400">{error}</p>
          <div className="mt-4 flex items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/30 bg-white/[0.12] px-4 py-2 text-xs font-semibold text-white transition-colors hover:border-white/50 hover:bg-white/[0.18] cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry</span>
            </button>
            {onUseOfflineFallback && (
              <button
                type="button"
                onClick={onUseOfflineFallback}
                className="inline-flex items-center rounded-xl border border-white/[0.12] bg-zinc-900/75 px-4 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white cursor-pointer"
              >
                Use Offline Catalog
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {error && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-400/30 bg-amber-950/30 px-4 py-2 text-xs text-amber-200">
              <span className="truncate">{error}</span>
              <button
                type="button"
                onClick={onRefresh}
                className="shrink-0 font-semibold text-white underline-offset-2 hover:underline cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          <div className="relative">
            {loading && (
              <div className="mb-2 flex items-center gap-2 text-xs text-zinc-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-white motion-reduce:animate-none" />
                <span>Refreshing release catalog...</span>
              </div>
            )}

            <AnimatedList
              items={listItems}
              selectedIndex={selectedIndex}
              onItemSelect={(item) => onSelect(item.edition)}
              animation="slide"
              theme="dark"
              maxHeightClassName="max-h-[370px]"
              emptyText="No Crown OS releases are currently published."
            />
          </div>
        </div>
      )}
    </div>
  );
}
