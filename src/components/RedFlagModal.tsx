import { useEffect, useState } from 'react';
import { CloudRain, Droplets, Wrench } from 'lucide-react';
import type {
  CarState,
  DriveMode,
  RedFlagCarDecision,
  TyreCompound,
  WeatherState,
} from '@/engine/types';
import { GlassTabs } from '@/components/liquid-glass';
import { Switch } from '@/components/liquid-glass/controls/Switch';
import {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog';
import { TyreBadge, TYRE_LABELS } from './TyreBadge';

interface RedFlagModalProps {
  open: boolean;
  reason: string | null;
  weather: WeatherState;
  playerCars: CarState[];
  onSubmit: (decisions: RedFlagCarDecision[]) => void;
}

const COMPOUNDS: readonly TyreCompound[] = ['SOFT', 'MEDIUM', 'HARD', 'INTER', 'WET'];
const DRIVE_MODES: ReadonlyArray<{ value: DriveMode; label: string }> = [
  { value: 'PUSH', label: '冲刺' },
  { value: 'BALANCED', label: '巡航' },
  { value: 'CONSERVE', label: '保胎' },
  { value: 'LIFT_COAST', label: '滑行' },
];

export function RedFlagModal({
  open,
  reason,
  weather,
  playerCars,
  onSubmit,
}: RedFlagModalProps) {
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

  useEffect(() => {
    if (!open) return;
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
  }, [open, playerCars.map((c) => c.id).join(','), weather.trackWetness]);

  const restartLabel =
    weather.trackWetness >= 50
      ? '安全车滚动重启 (积水 ≥ 50%)'
      : '静态发车重启 (秒差归零)';

  const updateCarDecision = (
    carId: string,
    patch: Partial<Omit<RedFlagCarDecision, 'carId'>>
  ) => {
    setDecisions((prev) =>
      prev.map((d) => (d.carId === carId ? { ...d, ...patch } : d))
    );
  };

  return (
    <GlassDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && open) {
          // Red flag session requires choosing restart tyres before resuming
          onSubmit(decisions);
        }
      }}
    >
      <GlassDialogContent className="w-[min(42rem,calc(100%-2rem))]">
        <GlassDialogTitle className="text-signal-red">
          红旗中断 · 维修区免费换胎窗口
        </GlassDialogTitle>
        <GlassDialogDescription>
          {reason ?? '赛会出示红旗，所有赛车已返回维修区。'} · {restartLabel}
        </GlassDialogDescription>

        {/* Scrollable inner body — never scroll GlassDialogContent itself */}
        <div className="min-h-0 max-h-[55dvh] overflow-y-auto overflow-x-hidden space-y-3 pr-1">
          <div className="rounded-2xl bg-black/5 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-4 tabular-nums">
              <span className="inline-flex items-center gap-1 font-semibold">
                <CloudRain className="w-4 h-4 text-signal-blue" />
                降雨 {weather.rainIntensity}%
              </span>
              <span className="inline-flex items-center gap-1 font-semibold">
                <Droplets className="w-4 h-4 text-signal-blue" />
                积水 {weather.trackWetness}%
              </span>
            </div>
            <span className="inline-flex items-center gap-1 font-semibold text-signal-green">
              <Wrench className="w-3.5 h-3.5" />
              零损时免费换胎 + 前翼修复
            </span>
          </div>

          <p className="text-xs text-ink-secondary">{weather.headline}</p>

          {playerCars.map((car) => {
            const dec = decisions.find((d) => d.carId === car.id);
            if (!dec) return null;
            return (
              <div
                key={car.id}
                className="rounded-2xl bg-black/5 p-3.5 space-y-2.5"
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
                  <Switch
                    size="sm"
                    color="#FF9500"
                    label="激进放行"
                    labelSide="left"
                    checked={dec.releasePolicy === 'AGGRESSIVE'}
                    onChange={(checked) =>
                      updateCarDecision(car.id, {
                        releasePolicy: checked ? 'AGGRESSIVE' : 'SAFE',
                      })
                    }
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <GlassTabs
                    aria-label={`${car.code} 重启轮胎配方`}
                    size="sm"
                    value={dec.compound}
                    onValueChange={(cmp) => updateCarDecision(car.id, { compound: cmp })}
                    options={COMPOUNDS.map((cmp) => ({
                      value: cmp,
                      'aria-label': TYRE_LABELS[cmp].name,
                      label: <TyreBadge compound={cmp} size="sm" />,
                    }))}
                  />

                  <GlassTabs
                    aria-label={`${car.code} 重启驾驶模式`}
                    size="sm"
                    value={dec.driveMode}
                    onValueChange={(mode) => updateCarDecision(car.id, { driveMode: mode })}
                    options={DRIVE_MODES}
                  />
                </div>
              </div>
            );
          })}
        </div>

        <GlassDialogFooter>
          <GlassDialogClose variant="solid" onClick={() => onSubmit(decisions)}>
            准备重启（Resume Race）
          </GlassDialogClose>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}
