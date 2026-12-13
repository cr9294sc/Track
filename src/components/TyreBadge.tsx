import type { TyreCompound } from '@/engine/types';

export const TYRE_LABELS: Readonly<Record<TyreCompound, { short: string; name: string; classes: string }>> = {
  SOFT: {
    short: 'S',
    name: '软胎 Soft',
    classes: 'bg-tyre-soft text-white border border-tyre-soft',
  },
  MEDIUM: {
    short: 'M',
    name: '中性胎 Medium',
    classes: 'bg-tyre-medium text-ink-primary border border-black/15',
  },
  HARD: {
    short: 'H',
    name: '硬胎 Hard',
    classes: 'bg-tyre-hard-bg text-ink-primary border border-tyre-hard-ring',
  },
  INTER: {
    short: 'I',
    name: '半雨胎 Inter',
    classes: 'bg-tyre-inter text-white border border-signal-green',
  },
  WET: {
    short: 'W',
    name: '全雨胎 Wet',
    classes: 'bg-tyre-wet text-white border border-tyre-wet',
  },
};

interface TyreBadgeProps {
  compound: TyreCompound;
  stintLaps?: number;
  size?: 'sm' | 'md';
}

export function TyreBadge({ compound, stintLaps, size = 'sm' }: TyreBadgeProps) {
  const spec = TYRE_LABELS[compound];
  const sizeClass = size === 'sm' ? 'h-5 min-w-5 px-1 text-[11px]' : 'h-6 min-w-6 px-1.5 text-xs';
  return (
    <span className="inline-flex items-center gap-1" title={spec.name}>
      <span
        className={`inline-flex items-center justify-center rounded-full font-bold leading-none ${sizeClass} ${spec.classes}`}
      >
        {spec.short}
      </span>
      {typeof stintLaps === 'number' && (
        <span className="tabular-nums text-[11px] font-medium text-ink-secondary">{stintLaps}L</span>
      )}
    </span>
  );
}
