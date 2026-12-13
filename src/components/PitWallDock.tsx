import { Fuel, Thermometer, Wrench, Zap } from 'lucide-react';
import type {
  CarState,
  DriveMode,
  ErsMode,
  GhostRejoinInfo,
  RaceLengthPreset,
  ReleasePolicy,
  TyreCompound,
} from '@/engine/types';
import { GlassButton, GlassTabs } from '@/components/liquid-glass';
import { Switch } from '@/components/liquid-glass/controls/Switch';
import { TyreBadge, TYRE_LABELS } from './TyreBadge';

interface PitWallDockProps {
  playerCars: CarState[];
  ghostRejoins: GhostRejoinInfo[];
  lengthM: number;
  totalLaps: number;
  raceLength: RaceLengthPreset;
  trackWetness: number;
  onSetDriveMode: (carId: string, mode: DriveMode) => void;
  onSetErsMode: (carId: string, mode: ErsMode) => void;
  onSetReleasePolicy: (carId: string, policy: ReleasePolicy) => void;
  onSetPitOrder: (carId: string, compound: TyreCompound, pending: boolean) => void;
}

const DRIVE_MODES: ReadonlyArray<{ value: DriveMode; label: string }> = [
  { value: 'PUSH', label: '冲刺' },
  { value: 'BALANCED', label: '巡航' },
  { value: 'CONSERVE', label: '保胎' },
  { value: 'LIFT_COAST', label: '滑行' },
];

const ERS_MODES: ReadonlyArray<{ value: ErsMode; label: string }> = [
  { value: 'HARVEST', label: '回收' },
  { value: 'NEUTRAL', label: '均衡' },
  { value: 'OVERTAKE', label: '超车' },
];

const COMPOUNDS: readonly TyreCompound[] = ['SOFT', 'MEDIUM', 'HARD', 'INTER', 'WET'];

export function PitWallDock({
  playerCars,
  ghostRejoins,
  lengthM,
  totalLaps,
  raceLength,
  trackWetness,
  onSetDriveMode,
  onSetErsMode,
  onSetReleasePolicy,
  onSetPitOrder,
}: PitWallDockProps) {
  const fuelPerLap = (lengthM / 1000) * 0.272;

  return (
    <section aria-label="双车策略指挥台" className="shrink-0 grid grid-cols-1 lg:grid-cols-2 gap-3">
      {playerCars.map((car) => {
        const ghost = ghostRejoins.find((g) => g.carId === car.id);
        const fuelLaps = car.fuelKg / Math.max(0.5, fuelPerLap);
        const lapsLeft = Math.max(0, totalLaps - car.lap + 1);
        const lowFuel = fuelLaps < lapsLeft - 0.3;
        const cliffWarning = car.tyreLife < 25;
        const inPit = car.pitPhase !== 'ON_TRACK';
        const locked = car.retired || car.finished;
        const needs2ndDry =
          raceLength !== 'SPRINT' &&
          !car.usedWetTyre &&
          car.usedCompounds.length < 2 &&
          trackWetness < 20;

        const boxButtonClass = inPit
          ? 'bg-signal-amber text-white'
          : car.pitOrderPending
            ? 'bg-signal-red text-white'
            : 'bg-accent text-white';

        const boxLabel =
          car.pitPhase === 'PIT_RELEASE_WAIT'
            ? `等待放行 (+${car.pitWaitSec.toFixed(1)}s)`
            : inPit
              ? '维修区作业中'
              : car.pitOrderPending
                ? `取消 BOX → P${ghost?.projectedPos ?? car.position}`
                : `进站 BOX → P${ghost?.projectedPos ?? car.position}`;

        return (
          <div
            key={car.id}
            className="rounded-2xl bg-surface border border-border-hairline shadow-apple-card px-4 py-3 space-y-2.5"
          >
            {/* Row 1: Driver Identity + Telemetry Strip */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-1.5 h-6 rounded-full shrink-0"
                  style={{ backgroundColor: car.teamColor }}
                  aria-hidden="true"
                />
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-sm font-bold text-ink-primary whitespace-nowrap">
                    {car.code} #{car.number}
                  </span>
                  <span className="rounded-md bg-surface-subtle px-1.5 py-0.5 text-xs font-bold tabular-nums text-ink-primary shrink-0">
                    P{car.position}
                  </span>
                  <TyreBadge compound={car.compound} stintLaps={car.stintLaps} size="sm" />
                  {car.frontWingDamaged && (
                    <span className="rounded-md bg-signal-red-soft text-signal-red px-1.5 py-0.5 text-[11px] font-bold whitespace-nowrap">
                      前翼损
                    </span>
                  )}
                  {needs2ndDry && (
                    <span
                      className="rounded-md bg-signal-amber-soft text-signal-amber px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap"
                      title="干地正赛须至少使用两种干胎配方"
                    >
                      需第2配方
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2.5 text-xs tabular-nums shrink-0 whitespace-nowrap">
                <span
                  className={`font-semibold ${cliffWarning ? 'text-signal-red' : 'text-ink-primary'}`}
                >
                  寿命 {Math.round(car.tyreLife)}%
                </span>
                <span
                  className={`inline-flex items-center gap-0.5 font-medium ${
                    car.tyreTempC > 112
                      ? 'text-signal-red'
                      : car.tyreTempC < 82
                        ? 'text-signal-blue'
                        : 'text-ink-secondary'
                  }`}
                >
                  <Thermometer className="w-3.5 h-3.5" />
                  {Math.round(car.tyreTempC)}°C
                </span>
                <span
                  className={`inline-flex items-center gap-0.5 font-medium ${
                    lowFuel ? 'text-signal-amber font-bold' : 'text-ink-secondary'
                  }`}
                >
                  <Fuel className="w-3.5 h-3.5" />
                  {fuelLaps.toFixed(1)}L
                </span>
                <span className="inline-flex items-center gap-0.5 font-medium text-ink-secondary">
                  <Zap className="w-3.5 h-3.5 text-signal-green" />
                  {Math.round((car.ersMj / 4.0) * 100)}%
                </span>
              </div>
            </div>

            {/* Row 2: Drive Mode & ERS Native GlassTabs */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <GlassTabs
                aria-label={`${car.code} 驾驶模式`}
                size="sm"
                value={car.driveMode}
                onValueChange={(mode) => {
                  if (!locked) onSetDriveMode(car.id, mode);
                }}
                options={DRIVE_MODES}
              />

              <GlassTabs
                aria-label={`${car.code} ERS 模式`}
                size="sm"
                value={car.ersMode}
                onValueChange={(mode) => {
                  if (!locked) onSetErsMode(car.id, mode);
                }}
                highlightClassName={car.ersMode === 'OVERTAKE' ? 'bg-signal-green' : 'bg-white'}
                options={ERS_MODES}
              />
            </div>

            {/* Row 3: Target Compound GlassTabs, Aggressive Release Switch & BOX GlassButton */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-medium text-ink-secondary">下套</span>
                <GlassTabs
                  aria-label={`${car.code} 进站目标轮胎`}
                  size="sm"
                  value={car.requestedCompound}
                  onValueChange={(cmp) => {
                    if (!locked) onSetPitOrder(car.id, cmp, car.pitOrderPending);
                  }}
                  options={COMPOUNDS.map((cmp) => ({
                    value: cmp,
                    'aria-label': TYRE_LABELS[cmp].name,
                    label: <TyreBadge compound={cmp} size="sm" />,
                  }))}
                />
              </div>

              <div className="flex items-center gap-3">
                <Switch
                  size="sm"
                  color="#FF9500"
                  label="激进放行"
                  labelSide="left"
                  checked={car.releasePolicy === 'AGGRESSIVE'}
                  disabled={locked}
                  onChange={(checked) =>
                    onSetReleasePolicy(car.id, checked ? 'AGGRESSIVE' : 'SAFE')
                  }
                />

                <GlassButton
                  size="sm"
                  material="tinted"
                  disabled={locked || inPit}
                  icon={<Wrench />}
                  iconPosition="start"
                  onClick={() =>
                    onSetPitOrder(car.id, car.requestedCompound, !car.pitOrderPending)
                  }
                  className={boxButtonClass}
                >
                  {boxLabel}
                </GlassButton>
              </div>
            </div>
          </div>
        );
      })}
    </section>
  );
}
