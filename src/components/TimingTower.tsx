import type { CarState } from '@/engine/types';
import { TyreBadge } from './TyreBadge';

interface TimingTowerProps {
  cars: CarState[];
  lengthM: number;
  followCarId: string | null;
  onSelectFollowCar: (carId: string | null) => void;
}

function formatGap(car: CarState, leaderTotalDistanceM: number, lengthM: number): string {
  if (car.disqualified) return 'DSQ';
  if (car.retired) return 'OUT';
  if (car.position === 1) return 'LEADER';
  const lapsDown = Math.floor(Math.max(0, leaderTotalDistanceM - car.totalDistanceM) / Math.max(1, lengthM));
  if (lapsDown >= 1) return `+${lapsDown} LAP`;
  return `+${car.gapToLeaderSec.toFixed(1)}s`;
}

export function TimingTower({ cars, lengthM, followCarId, onSelectFollowCar }: TimingTowerProps) {
  const leaderTotalDistanceM = cars[0]?.totalDistanceM ?? 0;

  return (
    <aside
      aria-label="实时排名塔"
      className="w-64 lg:w-72 shrink-0 min-h-0 flex flex-col rounded-2xl bg-surface border border-border-hairline shadow-apple-card overflow-hidden"
    >
      <div className="px-3.5 py-2.5 border-b border-border-hairline flex items-center justify-between shrink-0">
        <span className="text-xs font-semibold text-ink-primary">实时排名塔</span>
        <span className="text-[11px] text-ink-secondary">点击车手跟随镜头</span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-border-hairline">
        {cars.map((car) => {
          const isFollowing = followCarId === car.id;
          const inPit = car.pitPhase !== 'ON_TRACK';
          const isHolding = car.pitPhase === 'PIT_RELEASE_WAIT';
          return (
            <button
              key={car.id}
              type="button"
              onClick={() => onSelectFollowCar(isFollowing ? null : car.id)}
              className={`w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left transition cursor-pointer ${
                isFollowing
                  ? 'bg-signal-blue-soft/80'
                  : car.isPlayer
                    ? 'bg-surface-subtle/80 hover:bg-surface-subtle'
                    : 'hover:bg-surface-subtle/60'
              } ${car.retired || car.disqualified ? 'opacity-55' : ''}`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-5 text-xs font-bold tabular-nums text-ink-secondary text-right">
                  {car.position}
                </span>
                <span
                  className="w-1 h-4 rounded-full shrink-0"
                  style={{ backgroundColor: car.teamColor }}
                  aria-hidden="true"
                />
                <span
                  className={`text-xs tracking-tight truncate ${
                    car.isPlayer ? 'font-bold text-ink-primary' : 'font-semibold text-ink-primary'
                  }`}
                >
                  {car.code}
                </span>

                {/* Status / Penalty Tags */}
                {car.penaltiesSec > 0 && (
                  <span className="rounded px-1 py-0.5 text-[10px] font-bold bg-signal-red-soft text-signal-red tabular-nums">
                    +{car.penaltiesSec}s
                  </span>
                )}
                {isHolding ? (
                  <span className="rounded px-1 py-0.5 text-[10px] font-bold bg-signal-amber-soft text-signal-amber">
                    HOLD
                  </span>
                ) : inPit ? (
                  <span className="rounded px-1 py-0.5 text-[10px] font-bold bg-signal-blue-soft text-accent">
                    PIT
                  </span>
                ) : car.drsEnabled ? (
                  <span className="rounded px-1 py-0.5 text-[10px] font-bold bg-signal-green-soft text-signal-green">
                    DRS
                  </span>
                ) : car.blueFlagActive ? (
                  <span className="rounded px-1 py-0.5 text-[10px] font-bold bg-signal-blue-soft text-signal-blue">
                    BLUE
                  </span>
                ) : null}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[11px] font-medium tabular-nums text-ink-secondary">
                  {formatGap(car, leaderTotalDistanceM, lengthM)}
                </span>
                <TyreBadge compound={car.compound} stintLaps={car.stintLaps} size="sm" />
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
