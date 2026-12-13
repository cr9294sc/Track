import { Activity, CloudRain, Droplets, Sun, X } from 'lucide-react';
import type { WeatherState } from '@/engine/types';

interface WeatherRadarPopoverProps {
  weather: WeatherState;
  onClose: () => void;
}

export function WeatherRadarPopover({ weather, onClose }: WeatherRadarPopoverProps) {
  return (
    <div
      role="dialog"
      aria-label="未来 15 分钟降雨预测雷达"
      className="absolute right-0 top-12 z-40 w-80 sm:w-96 rounded-2xl bg-surface border border-border-hairline shadow-apple-popover p-4 text-ink-primary"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-ink-secondary inline-flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-accent" />
            气象雷达 · 未来 15 分钟趋势
          </div>
          <p className="text-xs font-medium text-ink-primary mt-1">{weather.headline}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭雷达弹窗"
          className="h-7 w-7 rounded-full bg-surface-subtle hover:bg-black/10 inline-flex items-center justify-center text-ink-secondary cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Live Metrics */}
      <div className="grid grid-cols-3 gap-2 my-3">
        <div className="rounded-xl bg-surface-subtle px-2.5 py-2">
          <div className="text-[11px] text-ink-secondary flex items-center gap-1">
            <CloudRain className="w-3 h-3 text-signal-blue" /> 降雨强度
          </div>
          <div className="text-sm font-semibold tabular-nums mt-0.5">{weather.rainIntensity}%</div>
        </div>
        <div className="rounded-xl bg-surface-subtle px-2.5 py-2">
          <div className="text-[11px] text-ink-secondary flex items-center gap-1">
            <Droplets className="w-3 h-3 text-signal-blue" /> 赛道积水
          </div>
          <div className="text-sm font-semibold tabular-nums mt-0.5">{weather.trackWetness}%</div>
        </div>
        <div className="rounded-xl bg-surface-subtle px-2.5 py-2">
          <div className="text-[11px] text-ink-secondary flex items-center gap-1">
            <Sun className="w-3 h-3 text-signal-amber" /> 赛道温度
          </div>
          <div className="text-sm font-semibold tabular-nums mt-0.5">{weather.trackTempC}°C</div>
        </div>
      </div>

      {/* 15-Minute Forecast Bars with Uncertainty Cap */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] text-ink-secondary">
          <span>+1m</span>
          <span>降雨概率与不确定区间 (±1.5圈)</span>
          <span>+15m</span>
        </div>
        <div className="h-24 rounded-xl bg-surface-subtle px-2.5 pt-3 pb-2 flex items-end gap-1">
          {weather.forecast15Min.map((bucket) => {
            const maxH = Math.max(4, bucket.maxRain);
            const expH = Math.max(3, bucket.expectedRain);
            return (
              <div
                key={bucket.minuteOffset}
                className="flex-1 h-full flex flex-col justify-end items-center relative"
                title={`+${bucket.minuteOffset} 分钟: 预计 ${bucket.expectedRain}% (${bucket.minRain}%–${bucket.maxRain}%)`}
              >
                <div
                  className="w-full rounded-t bg-signal-blue/20 absolute bottom-0"
                  style={{ height: `${maxH}%` }}
                />
                <div
                  className="w-full rounded-t bg-signal-blue relative z-10"
                  style={{ height: `${expH}%` }}
                />
              </div>
            );
          })}
        </div>
      </div>

      <div className="mt-2.5 flex items-center justify-between text-[11px] text-ink-secondary">
        <span>DRS 状态：{weather.drsWetDisabled ? '积水 ≥ 20% 已禁用' : '干地可用'}</span>
        <span>交叉点：I 20–65% · W ≥ 60%</span>
      </div>
    </div>
  );
}
