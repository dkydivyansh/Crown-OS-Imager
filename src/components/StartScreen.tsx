import type { CSSProperties } from 'react';
import { ArrowRight } from 'lucide-react';

interface StartScreenProps {
  onStart: () => void;
}

export function StartScreen({ onStart }: StartScreenProps) {
  return (
    <div className="flex min-h-[430px] flex-col items-center justify-center text-center">
      <h1
        id="hero-title"
        data-reveal="letters"
        aria-label="CrownOS"
        className="letters-emerge text-hero text-trim select-none"
        style={{ '--delay': '180ms' } as CSSProperties}
      >
        <span aria-hidden="true" className="block">
          <span className="inline-block whitespace-nowrap">
            <span className="split-letter">
              <span style={{ '--i': 3, '--side': -1 } as CSSProperties}>C</span>
            </span>
            <span className="split-letter">
              <span style={{ '--i': 2, '--side': -1 } as CSSProperties}>r</span>
            </span>
            <span className="split-letter">
              <span style={{ '--i': 1, '--side': -1 } as CSSProperties}>o</span>
            </span>
            <span className="split-letter">
              <span style={{ '--i': 0, '--side': 0 } as CSSProperties}>
                <svg
                  aria-hidden="true"
                  viewBox="16 18 272 213"
                  fill="currentColor"
                  data-intro-target="true"
                  className="inline-block h-[0.52em] w-auto align-baseline mr-[-0.045em]"
                >
                  <path d="M16 18L125.98 115.041L152 18L178.02 115.041L288 18C288 18 282.702 36.957 271.848 61.6117L209.114 231L190.96 163.296C179.106 169.399 166.126 173 152 173C137.874 173 124.894 169.399 113.04 163.296L94.8863 231L32.152 61.6117C21.2977 36.957 16 18 16 18Z" />
                </svg>
              </span>
            </span>
            <span className="split-letter">
              <span style={{ '--i': 1, '--side': 1 } as CSSProperties}>n</span>
            </span>
            <span className="split-letter">
              <span style={{ '--i': 2, '--side': 1 } as CSSProperties}>O</span>
            </span>
            <span className="split-letter">
              <span style={{ '--i': 3, '--side': 1 } as CSSProperties}>S</span>
            </span>
          </span>
        </span>
      </h1>

      <button
        type="button"
        onClick={onStart}
        className="mt-9 inline-flex items-center gap-2.5 rounded-2xl border border-white/25 bg-white/[0.1] px-6 py-3 text-sm font-semibold text-white backdrop-blur-xl transition-all hover:border-white/45 hover:bg-white/[0.16] active:scale-[0.98] cursor-pointer"
      >
        <span>Create Flash Drive</span>
        <ArrowRight className="h-4 w-4" />
      </button>
    </div>
  );
}
