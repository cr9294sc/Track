import {
  Activity,
  AlertTriangle,
  BarChart3,
  ChevronLeft,
  CloudRain,
  Droplets,
  Flag,
  Pause,
  Play,
  ShieldAlert,
  Sun,
} from 'lucide-react';
import type { SimulationSnapshot } from '@/engine/types';
import {
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassButtonGroupText,
  GlassTabs,
} from '@/components/liquid-glass';
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuSeparator,
  GlassDropdownMenuTrigger,
} from '@/components/liquid-glass/glass-dropdown-menu';
import {
  GlassPopover,
  GlassPopoverClose,
  GlassPopoverContent,
  GlassPopoverDescription,
  GlassPopoverTitle,
  GlassPopoverTrigger,
} from '@/components/liquid-glass/glass-popover';

interface TopBarProps {
  snapshot: SimulationSnapshot;
  weatherPopoverOpen: boolean;
  onToggleWeatherPopover: (open: boolean) => void;
  onBackToLobby: () => void;
  onSetTimeScale: (scale: 1 | 2 | 4 | 8 | 16) => void;
  onTogglePause: () => void;
  onTriggerDebug: (kind: 'YELLOW' | 'VSC' | 'SC' | 'RED_FLAG' | 'DOWNPOUR') => void;
  onOpenTelemetry: () => void;
}

const SPEED_OPTIONS = [
  { value: '1', label: '1×' },
  { value: '2', label: '2×' },
  { value: '4', label: '4×' },
  { value: '8', label: '8×' },
  { value: '16', label: '16×' },
] as const;

function getFlagPill(snapshot: SimulationSnapshot): { label: string; classes: string } {
  const rc = snapshot.raceControl;
  if (rc.flag === 'RED_FLAG') {
    return {
      label: 'RED FLAG',
      classes: 'bg-signal-red text-white',
    };
  }
  if (rc.flag === 'CHECKERED') {
    return {
      label: 'FINISH',
      classes: 'bg-ink-primary text-white',
    };
  }
  if (rc.flag === 'SC') {
    return {
      label: rc.scInThisLap ? 'SC IN THIS LAP' : 'SAFETY CAR',
      classes: 'bg-tyre-medium text-ink-primary border border-black/15',
    };
  }
  if (rc.flag === 'VSC') {
    return {
      label: rc.vscSubState === 'ENDING' ? 'VSC ENDING' : 'VSC',
      classes: 'bg-signal-amber text-white',
    };
  }
  if (rc.flag === 'DOUBLE_YELLOW' || rc.flag === 'YELLOW') {
    const first = rc.yellowSectors[0];
    const secLabel = first ? `S${first.miniSector + 1}` : '';
    return {
      label: `${rc.flag === 'DOUBLE_YELLOW' ? '2× YELLOW' : 'YELLOW'} ${secLabel}`.trim(),
      classes: 'bg-signal-amber-soft text-signal-amber border border-signal-amber/30',
    };
  }
  if (snapshot.weather.drsWetDisabled) {
    return {
      label: 'GREEN · WET',
      classes: 'bg-signal-green-soft text-signal-green border border-signal-green/25',
    };
  }
  return {
    label: 'GREEN',
    classes: 'bg-signal-green-soft text-signal-green border border-signal-green/25',
  };
}

export function TopBar({
  snapshot,
  weatherPopoverOpen,
  onToggleWeatherPopover,
  onBackToLobby,
  onSetTimeScale,
  onTogglePause,
  onTriggerDebug,
  onOpenTelemetry,
}: TopBarProps) {
  const flagPill = getFlagPill(snapshot);
  const { weather } = snapshot;

  return (
    <header className="relative z-30 h-14 px-4 bg-canvas-bg border-b border-border-hairline flex items-center justify-between gap-2 shrink-0">
      {/* Leading: Circuit Navigation & Lap Status + FIA Flag Pill (40px row) */}
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <GlassButtonGroup aria-label="赛道导航与圈数" size="md">
          <GlassButtonGroupItem reveal="换赛道" onClick={onBackToLobby}>
            <ChevronLeft />
          </GlassButtonGroupItem>
          <GlassButtonGroupSeparator />
          <GlassButtonGroupText className="hidden lg:inline-flex">
            {snapshot.trackShortName}
          </GlassButtonGroupText>
          <GlassButtonGroupSeparator className="hidden lg:block" />
          <GlassButtonGroupText className="tabular-nums font-bold">
            L{snapshot.currentLap}/{snapshot.totalLaps}
          </GlassButtonGroupText>
        </GlassButtonGroup>

        {/* Plain Apple semantic status pill (status text stays clear & concise) */}
        <div
          className={`h-8 px-2.5 rounded-full inline-flex items-center gap-1.5 text-xs font-bold tracking-tight shrink-0 whitespace-nowrap ${flagPill.classes}`}
          role="status"
          aria-live="polite"
        >
          <Flag className="w-3.5 h-3.5 shrink-0" />
          <span>{flagPill.label}</span>
        </div>

        {snapshot.autoSlowdownNotice && (
          <span className="hidden 2xl:inline-flex items-center gap-1 rounded-full bg-signal-blue-soft text-accent px-2.5 py-1 text-[11px] font-semibold truncate">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{snapshot.autoSlowdownNotice}</span>
          </span>
        )}
      </div>

      {/* Center: Play/Pause + Native Liquid Glass Speed Segmented Control */}
      <div className="flex items-center gap-2 shrink-0">
        <GlassButtonGroup aria-label="仿真播放控制" size="md">
          <GlassButtonGroupItem
            aria-label={snapshot.paused ? '继续比赛' : '暂停比赛'}
            onClick={onTogglePause}
            className="px-0"
          >
            {snapshot.paused ? <Play /> : <Pause />}
          </GlassButtonGroupItem>
        </GlassButtonGroup>

        <GlassTabs
          aria-label="仿真倍速"
          size="md"
          value={String(snapshot.timeScale)}
          onValueChange={(val) => onSetTimeScale(Number(val) as 1 | 2 | 4 | 8 | 16)}
          options={SPEED_OPTIONS}
        />
      </div>

      {/* Trailing: Weather Radar GlassPopover + Debug GlassDropdownMenu + Telemetry GlassButton */}
      <div className="flex items-center justify-end gap-2 min-w-0 flex-1 shrink-0">
        <GlassPopover open={weatherPopoverOpen} onOpenChange={onToggleWeatherPopover}>
          <GlassPopoverTrigger
            aria-label="天气与未来 15 分钟降雨预测雷达"
            className="!h-10 !px-3.5 !text-xs !bg-white/85"
          >
            {weather.rainIntensity > 10 ? (
              <CloudRain className="text-signal-blue" />
            ) : (
              <Sun className="text-signal-amber" />
            )}
            <span className="tabular-nums">{weather.rainIntensity}%</span>
            <span className="text-ink-secondary inline-flex items-center gap-0.5 tabular-nums">
              <Droplets className="text-signal-blue" />
              {weather.trackWetness}%
            </span>
          </GlassPopoverTrigger>

          <GlassPopoverContent over="edge" side="bottom" align="end" className="w-88 sm:w-96">
            <GlassPopoverTitle className="inline-flex items-center gap-1.5 text-sm">
              <Activity className="w-4 h-4 text-accent" />
              未来 15 分钟降雨预测雷达
            </GlassPopoverTitle>
            <GlassPopoverDescription className="text-xs text-ink-secondary">
              {weather.headline}
            </GlassPopoverDescription>

            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl bg-black/5 px-2.5 py-2">
                <div className="text-[11px] text-ink-secondary flex items-center gap-1">
                  <CloudRain className="w-3 h-3 text-signal-blue" /> 降雨
                </div>
                <div className="text-sm font-semibold tabular-nums mt-0.5">{weather.rainIntensity}%</div>
              </div>
              <div className="rounded-xl bg-black/5 px-2.5 py-2">
                <div className="text-[11px] text-ink-secondary flex items-center gap-1">
                  <Droplets className="w-3 h-3 text-signal-blue" /> 积水
                </div>
                <div className="text-sm font-semibold tabular-nums mt-0.5">{weather.trackWetness}%</div>
              </div>
              <div className="rounded-xl bg-black/5 px-2.5 py-2">
                <div className="text-[11px] text-ink-secondary flex items-center gap-1">
                  <Sun className="w-3 h-3 text-signal-amber" /> 赛道温
                </div>
                <div className="text-sm font-semibold tabular-nums mt-0.5">{weather.trackTempC}°C</div>
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-ink-secondary">
                <span>+1m</span>
                <span>趋势与不确定区间 (±1.5圈)</span>
                <span>+15m</span>
              </div>
              <div className="h-20 rounded-xl bg-black/5 px-2 pt-2.5 pb-1.5 flex items-end gap-1">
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
                        className="w-full rounded-t bg-signal-blue/25 absolute bottom-0"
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

            <div className="flex items-center justify-between text-[11px] text-ink-secondary">
              <span>{weather.drsWetDisabled ? 'DRS 已因湿地禁用' : 'DRS 干地可用'}</span>
              <span>I 20–65% · W ≥ 60%</span>
            </div>

            <GlassPopoverClose variant="solid" className="w-full">
              完成
            </GlassPopoverClose>
          </GlassPopoverContent>
        </GlassPopover>

        <GlassDropdownMenu over="edge" from="top">
          <GlassDropdownMenuTrigger className="!px-3.5 !text-xs !bg-white/85">
            <AlertTriangle className="text-signal-amber" />
            赛会事件
          </GlassDropdownMenuTrigger>
          <GlassDropdownMenuContent align="end">
            <GlassDropdownMenuItem onSelect={() => onTriggerDebug('YELLOW')}>
              触发局部黄旗
            </GlassDropdownMenuItem>
            <GlassDropdownMenuItem onSelect={() => onTriggerDebug('VSC')}>
              触发虚拟安全车 (VSC)
            </GlassDropdownMenuItem>
            <GlassDropdownMenuItem onSelect={() => onTriggerDebug('SC')}>
              触发实体安全车 (SC)
            </GlassDropdownMenuItem>
            <GlassDropdownMenuItem onSelect={() => onTriggerDebug('DOWNPOUR')}>
              触发突降暴雨
            </GlassDropdownMenuItem>
            <GlassDropdownMenuSeparator />
            <GlassDropdownMenuItem destructive onSelect={() => onTriggerDebug('RED_FLAG')}>
              触发红旗中断
            </GlassDropdownMenuItem>
          </GlassDropdownMenuContent>
        </GlassDropdownMenu>

        <GlassButton
          size="md"
          material="tinted"
          icon={<BarChart3 />}
          iconPosition="start"
          onClick={onOpenTelemetry}
          className="bg-accent text-white"
        >
          遥测复盘
        </GlassButton>
      </div>
    </header>
  );
}
