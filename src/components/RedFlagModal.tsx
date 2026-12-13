import { useEffect, useState } from 'react';
import { CloudRain, Droplets, Flag, ShieldCheck, Wrench } from 'lucide-react';
import type {
  CarState,
  DriveMode,
  RedFlagCarDecision,
  ReleasePolicy,
  TyreCompound,
  WeatherState,
} from '@/engine/types';
import { TYRE_LABELS } from './TyreBadge';

interface RedFlagModalProps {
  reason: string | null;
  weather: WeatherState;
  playerCars: CarState[];
  onSubmit: (decisions: RedFlagCarDecision[]) => void;
}

const COMPOUNDS: readonly TyreCompound[] = ['SOFT', 'MEDIUM', 'HARD', 'INTER', 'WET'];
const DRIVE_MODES: ReadonlyArray<{ value: DriveMode; label: string }> = [
  { value: 'PUSH', label: '全力冲刺' },
  { value: 'BALANCED', label: '标准巡航' },
  { value: 'CONSERVE', label: '保胎模式' },
  { value: 'LIFT_COAST', label: '松油滑行' },
];

export function RedFlagModal({ reason, weather, playerCars, onSubmit }: RedFlagModalProps) {
  const suggestedCompound: TyreCompound =
    weather.trackWetness >= 60 ? 'WET' : weather.trackWetness >= 20 ? 'INTER' : 'MEDIUM';

  const [decisions, setDecisions] = useState<RedFlagCarDecision[]>(() =>
    playerCars.map((c) => ({
      carId: c.id,
      compound: c.compound === 'INTER' || c.compound === 'WET' ? c.compound : suggestedCompound,
      driveMode: c.driveMode,
      releasePolicy: c.releasePolicy,
    }))
  );

  // Keep state synced if modal opens for a new Red Flag
  useEffect(() => {
    const fallback: TyreCompound =
      weather.trackWetness >= 60 ? 'WET' : weather.trackWetness >= 20 ? 'INTER' : 'MEDIUM';
    setDecisions(
      playerCars.map((c) => ({
        carId: c.id,
        compound: weather.trackWetness >= 20 ? fallback : c.compound,
        driveMode: c.driveMode,
        releasePolicy: c.releasePolicy,
      }))
    );
  }, [playerCars.map((c) => c.id).join(','), weather.trackWetness]);

  const restartLabel =
    weather.trackWetness >= 50
      ? '安全车滚动重启 (Rolling Restart · 积水 ≥ 50%)'
      : '静态发车重启 (Standing Restart · 秒差归零)';

  const updateCarDecision = (
    carId: string,
    patch: Partial<Omit<RedFlagCarDecision, 'carId'>>
  ) => {
    setDecisions((prev) =>
      prev.map((d) => (d.carId === carId ? { ...d, ...patch } : d))
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="red-flag-title"
      className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-surface border border-border-hairline shadow-apple-popover overflow-hidden">
        {/* Red Flag Header */}
        <div className="bg-signal-red px-5 py-4 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Flag className="w-5 h-5" />
            <div>
              <h2 id="red-flag-title" className="text-base font-bold tracking-tight">
                RED FLAG · 比赛暂停与维修区免费换胎窗口
              </h2>
              <p className="text-xs text-white/90 mt-0.5">
                {reason ?? '赛会出示红旗，所有赛车已返回维修区'}
              </p>
            </div>
          </div>
          <span className="rounded-full bg-white/20 px-2.5 py-1 text-[11px] font-semibold">
            零损时换胎 + 免费修翼
          </span>
        </div>

        {/* Weather & Restart Info */}
        <div className="p-5 space-y-4">
          <div className="rounded-xl bg-surface-subtle p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-4 tabular-nums">
              <span className="inline-flex items-center gap-1 font-semibold text-ink-primary">
                <CloudRain className="w-4 h-4 text-signal-blue" />
                降雨 {weather.rainIntensity}%
              </span>
              <span className="inline-flex items-center gap-1 font-semibold text-ink-primary">
                <Droplets className="w-4 h-4 text-signal-blue" />
                积水 {weather.trackWetness}%
              </span>
            </div>
            <span className="font-semibold text-accent">{restartLabel}</span>
          </div>

          <p className="text-xs text-ink-secondary">{weather.headline}</p>

          {/* Per-Car Strategy Selection */}
          <div className="space-y-3">
            {playerCars.map((car) => {
              const dec = decisions.find((d) => d.carId === car.id);
              if (!dec) return null;
              return (
                <div
                  key={car.id}
                  className="rounded-xl border border-border-hairline bg-surface-subtle/60 p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-1.5 h-5 rounded-full"
                        style={{ backgroundColor: car.teamColor }}
                      />
                      <span className="text-sm font-bold text-ink-primary">
                        {car.code} #{car.number}
                      </span>
                      <span className="text-xs font-semibold text-ink-secondary tabular-nums">
                        重启顺位 P{car.position}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-signal-green">
                      <Wrench className="w-3.5 h-3.5" />
                      免费换胎 · 100% 寿命
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-medium text-ink-secondary mr-1">重启配方</span>
                      {COMPOUNDS.map((cmp) => {
                        const active = dec.compound === cmp;
                        const spec = TYRE_LABELS[cmp];
                        return (
                          <button
                            key={cmp}
                            type="button"
                            onClick={() => updateCarDecision(car.id, { compound: cmp })}
                            title={spec.name}
                            className={`h-7 w-7 rounded-full text-[11px] font-bold transition cursor-pointer ${
                              active
                                ? `${spec.classes} ring-2 ring-offset-1 ring-ink-primary`
                                : 'bg-surface text-ink-secondary border border-border-hairline'
                            }`}
                          >
                            {spec.short}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`${car.code} 重启驾驶模式`}
                        value={dec.driveMode}
                        onChange={(e) =>
                          updateCarDecision(car.id, { driveMode: e.target.value as DriveMode })
                        }
                        className="h-8 rounded-lg bg-surface border border-border-hairline px-2.5 text-xs font-semibold"
                      >
                        {DRIVE_MODES.map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.label}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label={`${car.code} 重启放行策略`}
                        value={dec.releasePolicy}
                        onChange={(e) =>
                          updateCarDecision(car.id, {
                            releasePolicy: e.target.value as ReleasePolicy,
                          })
                        }
                        className="h-8 rounded-lg bg-surface border border-border-hairline px-2.5 text-xs font-semibold"
                      >
                        <option value="SAFE">安全释放</option>
                        <option value="AGGRESSIVE">激进放行</option>
                      </select>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-end pt-1">
            <button
              type="button"
              onClick={() => onSubmit(decisions)}
              className="h-10 px-6 rounded-xl bg-accent hover:bg-accent-hover text-white text-sm font-semibold inline-flex items-center gap-2 shadow-sm cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              准备重启（Resume Race）
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
