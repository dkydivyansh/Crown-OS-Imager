import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';

export type AnimatedListBadgeTone = 'amber' | 'danger' | 'neutral' | 'emerald' | 'sky';

export interface AnimatedListBadge {
  label: string;
  tone?: AnimatedListBadgeTone;
}

export interface AnimatedListItem {
  id?: string;
  title: string;
  description?: string;
  meta?: string;
  badge?: string;
  badgeTone?: AnimatedListBadgeTone;
  badges?: AnimatedListBadge[];
  disabled?: boolean;
}

export interface AnimatedListProps<T extends AnimatedListItem = AnimatedListItem> {
  items: T[];
  selectedIndex?: number;
  onItemSelect?: (item: T, index: number) => void;
  animation?: 'slide' | 'fade' | 'none';
  theme?: 'dark' | 'light';
  maxHeightClassName?: string;
  emptyText?: string;
}

export default function AnimatedList<T extends AnimatedListItem>({
  items,
  selectedIndex = -1,
  onItemSelect,
  animation = 'slide',
  theme = 'dark',
  maxHeightClassName = 'max-h-[390px]',
  emptyText = 'No items available.',
}: AnimatedListProps<T>) {
  const [focusedIndex, setFocusedIndex] = useState<number>(selectedIndex);
  const [mounted, setMounted] = useState(false);
  const [needsScroll, setNeedsScroll] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    if (reduced || animation === 'none') {
      setMounted(true);
      return;
    }
    setMounted(false);
    let innerId = 0;
    const outerId = window.requestAnimationFrame(() => {
      innerId = window.requestAnimationFrame(() => setMounted(true));
    });
    return () => {
      window.cancelAnimationFrame(outerId);
      if (innerId) window.cancelAnimationFrame(innerId);
    };
  }, [items.length, animation]);

  useLayoutEffect(() => {
    const list = listRef.current;
    const inner = innerRef.current;
    if (!list || !inner) return;
    const check = () => {
      setNeedsScroll(inner.offsetHeight > list.clientHeight + 1);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(list);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [items.length, maxHeightClassName]);

  useEffect(() => {
    setFocusedIndex(selectedIndex);
  }, [selectedIndex]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (items.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      let next = focusedIndex + 1;
      while (next < items.length && items[next]?.disabled) next++;
      if (next < items.length) setFocusedIndex(next);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      let prev = focusedIndex - 1;
      while (prev >= 0 && items[prev]?.disabled) prev--;
      if (prev >= 0) setFocusedIndex(prev);
    } else if (e.key === 'Enter' && focusedIndex >= 0) {
      const item = items[focusedIndex];
      if (item && !item.disabled) {
        onItemSelect?.(item, focusedIndex);
      }
    }
  };

  const isDark = theme === 'dark';

  const badgeClass = (tone: AnimatedListBadgeTone = 'neutral') => {
    switch (tone) {
      case 'emerald':
        return 'border-emerald-400/35 bg-emerald-400/12 text-emerald-300';
      case 'sky':
        return 'border-sky-400/35 bg-sky-400/12 text-sky-300';
      case 'amber':
        return 'border-amber-400/35 bg-amber-400/12 text-amber-300';
      case 'danger':
        return 'border-red-500/35 bg-red-500/10 text-red-400';
      default:
        return 'border-zinc-700 bg-zinc-900 text-zinc-300';
    }
  };

  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-white/[0.08] bg-zinc-950/70 p-8 text-center text-xs text-zinc-500">
        {emptyText}
      </div>
    );
  }

  return (
    <div
      ref={listRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className={`${
        needsScroll ? 'overflow-y-auto overscroll-contain' : 'overflow-y-hidden'
      } pr-1 focus:outline-none ${maxHeightClassName}`}
    >
      <div ref={innerRef} className="space-y-2.5">
        {items.map((item, index) => {
          const isSelected = index === selectedIndex;
          const isFocused = index === focusedIndex;
          const rowBadges: AnimatedListBadge[] = item.badges?.length
            ? item.badges
            : item.badge
              ? [{ label: item.badge, tone: item.badgeTone }]
              : [];

          const animStyle =
            animation === 'slide'
              ? {
                  opacity: mounted ? 1 : 0,
                  transform: mounted
                    ? 'translate3d(0, 0, 0)'
                    : 'translate3d(0, 14px, 0)',
                  transition: `opacity 360ms ease ${index * 45}ms, transform 420ms cubic-bezier(0.16, 1, 0.3, 1) ${index * 45}ms, background-color 160ms ease, border-color 160ms ease`,
                }
              : animation === 'fade'
                ? {
                    opacity: mounted ? 1 : 0,
                    transition: `opacity 300ms ease ${index * 35}ms, background-color 160ms ease, border-color 160ms ease`,
                  }
                : undefined;

          return (
            <button
              key={item.id ?? `${item.title}-${index}`}
              type="button"
              disabled={item.disabled}
              style={animStyle}
              onMouseEnter={() => !item.disabled && setFocusedIndex(index)}
              onClick={() => !item.disabled && onItemSelect?.(item, index)}
              className={`group flex w-full items-center gap-4 rounded-2xl border px-5 py-3.5 text-left ${
                item.disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'
              } ${
                isDark
                  ? isSelected
                    ? 'border-white/45 bg-zinc-950/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]'
                    : isFocused
                      ? 'border-white/25 bg-zinc-950/75'
                      : 'border-white/[0.12] bg-zinc-950/65 hover:border-white/25'
                  : isSelected
                    ? 'border-zinc-900 bg-zinc-100'
                    : 'border-zinc-200 bg-white'
              }`}
            >
              <div className="flex min-w-0 flex-1 items-center">
                <span
                  className={`truncate text-[15px] font-semibold tracking-tight ${
                    isDark ? 'text-zinc-100' : 'text-zinc-900'
                  }`}
                >
                  {item.title}
                </span>
              </div>

              {rowBadges.length > 0 && (
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                  {rowBadges.map((b, bIdx) => (
                    <span
                      key={`${b.label}-${bIdx}`}
                      className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${badgeClass(
                        b.tone
                      )}`}
                    >
                      {b.label}
                    </span>
                  ))}
                </div>
              )}

              {(item.meta || item.description) && (
                <div className="flex shrink-0 flex-col items-end justify-center text-right">
                  {item.meta && (
                    <span
                      className={`font-mono text-xs font-medium ${
                        isDark ? 'text-zinc-100' : 'text-zinc-800'
                      }`}
                    >
                      {item.meta}
                    </span>
                  )}
                  {item.description && (
                    <span
                      className={`mt-0.5 text-[11px] ${
                        isDark ? 'text-zinc-400' : 'text-zinc-600'
                      }`}
                    >
                      {item.description}
                    </span>
                  )}
                </div>
              )}

              <span
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                  isSelected
                    ? 'border-white bg-white text-black'
                    : 'border-zinc-700 bg-transparent text-transparent group-hover:border-zinc-500'
                }`}
              >
                <Check className="h-2.5 w-2.5 stroke-[3]" />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
