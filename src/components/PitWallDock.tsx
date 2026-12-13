import { AlertCircle, Fuel, ShieldCheck, Thermometer, Wrench, Zap } from 'lucide-react';
import type {
  CarState,
  DriveMode,
  ErsMode,
  GhostRejoinInfo,
  RaceLengthPreset,
  ReleasePolicy,
  TyreCompound,
} from '@/engine/types';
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
  { value: 'PUSH', label: '全力冲刺' },
  { value: 'BALANCED', label: '标准巡航' },
  { value: 'CONSERVE', label: '保胎模式' },
  { value: 'LIFT_COAST', label: '松油滑行' },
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
    <section
      aria-label="双车策略指挥台"
      className="shrink-0 grid grid-cols-1 lg:grid-cols-2 gap-3"
    >
      {playerCars.map((car) => {
        const ghost = ghostRejoins.find((g) => g.carId === car.id);
        const fuelLaps = car.fuelKg / Math.max(0.5, fuelPerLap);
        const lapsLeft = Math.max(0, totalLaps - car.lap + 1);
        const lowFuel = fuelLaps < lapsLeft - 0.3;
        const cliffWarning = car.tyreLife < 25;
        const inPit = car.pitPhase !== 'ON_TRACK';
        const needs2ndDry =
          raceLength !== 'SPRINT' &&
          !car.usedWetTyre &&
          car.usedCompounds.length < 2 &&
          trackWetness < 20;

        return (
          <div
            key={car.id}
            className="rounded-2xl bg-surface border border-border-hairline shadow-apple-card px-4 py-3 space-y-2.5"
          >
            {/* Row 1: Driver Identity + Telemetry Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className="w-1.5 h-6 rounded-full"
                  style={{ backgroundColor: car.teamColor }}
                  aria-hidden="true"
                />
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-ink-primary">
                      {car.code} #{car.number}
                    </span>
                    <span className="rounded-md bg-surface-subtle px-1.5 py-0.5 text-xs font-bold tabular-nums text-ink-primary">
                      P{car.position}
                    </span>
                    <TyreBadge compound={car.compound} stintLaps={car.stintLaps} size="sm" />
                    {car.frontWingDamaged && (
                      <span className="rounded-md bg-signal-red-soft text-signal-red px-1.5 py-0.5 text-[11px] font-bold">
                        前翼受损
                      </span>
                    )}
                    {needs2ndDry && (
                      <span
                        className="rounded-md bg-signal-amber-soft text-signal-amber px-1.5 py-0.5 text-[11px] font-semibold"
                        title="干地正赛须至少使用两种干胎配方"
                      >
                        需换第2配方
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Telemetry Numbers */}
              <div className="flex items-center gap-3 text-xs tabular-nums">
                <span
                  className={`inline-flex items-center gap-1 font-semibold ${
                    cliffWarning ? 'text-signal-red' : 'text-ink-primary'
                  }`}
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

            {/* Row 2: Drive Mode & ERS Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="group"
                aria-label={`${car.code} 驾驶模式`}
                className="flex-1 min-w-60 p-0.5 rounded-xl bg-surface-subtle grid grid-cols-4 gap-0.5"
              >
                {DRIVE_MODES.map((m) => {
                  const active = car.driveMode === m.value;
                  return (
                    <button
                      key={m.value}
                      type="button"
                      disabled={car.retired || car.finished}
                      onClick={() => onSetDriveMode(car.id, m.value)}
                      className={`h-7 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                        active
                          ? 'bg-surface text-ink-primary shadow-sm'
                          : 'text-ink-secondary hover:text-ink-primary'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>

              <div
                role="group"
                aria-label={`${car.code} ERS 模式`}
                className="p-0.5 rounded-xl bg-surface-subtle grid grid-cols-3 gap-0.5 w-44"
              >
                {ERS_MODES.map((m) => {
                  const active = car.ersMode === m.value;
                  return (
                    <button
                      key={m.value}
                      type="button"
                      disabled={car.retired || car.finished}
                      onClick={() => onSetErsMode(car.id, m.value)}
                      className={`h-7 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                        active
                          ? m.value === 'OVERTAKE'
                            ? 'bg-signal-green text-white shadow-sm'
                            : 'bg-surface text-ink-primary shadow-sm'
                          : 'text-ink-secondary hover:text-ink-primary'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Row 3: Next Tyre, Release Policy & BOX CTA */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1" role="group" aria-label={`${car.code} 进站目标轮胎`}>
                <span className="text-[11px] font-medium text-ink-secondary mr-1">下套</span>
                {COMPOUNDS.map((cmp) => {
                  const active = car.requestedCompound === cmp;
                  const spec = TYRE_LABELS[cmp];
                  return (
                    <button
                      key={cmp}
                      type="button"
                      disabled={car.retired || car.finished}
                      onClick={() => onSetPitOrder(car.id, cmp, car.pitOrderPending)}
                      title={spec.name}
                      className={`h-7 w-7 rounded-full text-[11px] font-bold transition cursor-pointer ${
                        active
                          ? `${spec.classes} ring-2 ring-offset-1 ring-ink-primary`
                          : 'bg-surface-subtle text-ink-secondary hover:text-ink-primary border border-border-hairline'
                      }`}
                    >
                      {spec.short}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                {/* Release Policy Switch */}
                <div
                  role="group"
                  aria-label={`${car.code} 出站放行策略`}
                  className="p-0.5 rounded-xl bg-surface-subtle flex items-center gap-0.5"
                >
                  <button
                    type="button"
                    onClick={() => onSetReleasePolicy(car.id, 'SAFE')}
                    className={`h-7 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                      car.releasePolicy === 'SAFE'
                        ? 'bg-surface text-ink-primary shadow-sm'
                        : 'text-ink-secondary'
                    }`}
                  >
                    <ShieldCheck className="w-3 h-3 text-signal-green" />
                    安全放行
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetReleasePolicy(car.id, 'AGGRESSIVE')}
                    className={`h-7 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                      car.releasePolicy === 'AGGRESSIVE'
                        ? 'bg-signal-amber-soft text-signal-amber shadow-sm'
                        : 'text-ink-secondary'
                    }`}
                  >
                    <AlertCircle className="w-3 h-3" />
                    激进
                  </button>
                </div>

                {/* BOX Button with Ghost Rejoin Projection */}
                <button
                  type="button"
                  disabled={car.retired || car.finished || inPit}
                  onClick={() =>
                    onSetPitOrder(car.id, car.requestedCompound, !car.pitOrderPending)
                  }
                  className={`h-8 px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50 ${
                    inPit
                      ? 'bg-signal-amber text-white'
                      : car.pitOrderPending
                        ? 'bg-signal-red text-white'
                        : 'bg-accent hover:bg-accent-hover text-white'
                  }`}
                >
                  <Wrench className="w-3.5 h-3.5" />
                  {car.pitPhase === 'PIT_RELEASE_WAIT'
                    ? `等待放行 (+${car.pitWaitSec.toFixed(1)}s)`
                    : inPit
                      ? '维修区作业中'
                      : car.pitOrderPending
                        ? `取消 BOX (预计 P${ghost?.projectedPos ?? car.position})`
                        : `本圈进站 BOX → P${ghost?.projectedPos ?? car.position}`}
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </section>
  );
}
