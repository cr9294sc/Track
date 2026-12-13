import { useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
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
import { WeatherRadarPopover } from './WeatherRadarPopover';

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

const SPEED_OPTIONS: readonly (1 | 2 | 4 | 8 | 16)[] = [1, 2, 4, 8, 16];

function getFlagPill(snapshot: SimulationSnapshot): { label: string; classes: string } {
  const rc = snapshot.raceControl;
  if (rc.flag === 'RED_FLAG') {
    return {
      label: 'RED FLAG · SESSION SUSPENDED',
      classes: 'bg-signal-red text-white',
    };
  }
  if (rc.flag === 'CHECKERED') {
    return {
      label: 'CHECKERED FLAG · RACE FINISH',
      classes: 'bg-ink-primary text-white',
    };
  }
  if (rc.flag === 'SC') {
    return {
      label: rc.scInThisLap ? 'SAFETY CAR IN THIS LAP' : 'SAFETY CAR DEPLOYED',
      classes: 'bg-tyre-medium text-ink-primary border border-black/15',
    };
  }
  if (rc.flag === 'VSC') {
    return {
      label: rc.vscSubState === 'ENDING' ? 'VSC ENDING' : 'VIRTUAL SAFETY CAR',
      classes: 'bg-signal-amber text-white',
    };
  }
  if (rc.flag === 'DOUBLE_YELLOW' || rc.flag === 'YELLOW') {
    const first = rc.yellowSectors[0];
    const secLabel = first ? `MS${first.miniSector + 1}` : '';
    return {
      label: `${rc.flag === 'DOUBLE_YELLOW' ? 'DOUBLE YELLOW' : 'YELLOW FLAG'} · ${secLabel}`,
      classes: 'bg-signal-amber-soft text-signal-amber border border-signal-amber/30',
    };
  }
  if (snapshot.weather.drsWetDisabled) {
    return {
      label: 'GREEN · DRS DISABLED - WET',
      classes: 'bg-signal-green-soft text-signal-green border border-signal-green/25',
    };
  }
  return {
    label: 'GREEN FLAG',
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
  const [debugOpen, setDebugOpen] = useState(false);
  const flagPill = getFlagPill(snapshot);

  return (
    <header className="apple-topbar relative z-30 h-14 px-4 border-b border-border-hairline flex items-center justify-between gap-3 shrink-0">
      {/* Left: Back & Circuit & Lap */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onBackToLobby}
          className="h-9 px-2.5 rounded-xl bg-surface-subtle hover:bg-black/10 text-xs font-semibold text-ink-primary inline-flex items-center gap-1 transition cursor-pointer shrink-0"
        >
          <ChevronLeft className="w-4 h-4" />
          换赛道
        </button>

        <div className="hidden md:block truncate">
          <div className="text-xs font-semibold text-ink-primary truncate">{snapshot.trackShortName}</div>
        </div>

        <div className="h-8 px-3 rounded-xl bg-surface-subtle flex items-center gap-2 shrink-0">
          <span className="text-[11px] font-semibold text-ink-secondary">LAP</span>
          <span className="text-sm font-bold tabular-nums text-ink-primary">
            {snapshot.currentLap} / {snapshot.totalLaps}
          </span>
        </div>

        {/* Dynamic FIA Flag Pill */}
        <div
          className={`h-8 px-3 rounded-full inline-flex items-center gap-1.5 text-xs font-bold tracking-tight shrink-0 ${flagPill.classes}`}
          role="status"
          aria-live="polite"
        >
          <Flag className="w-3.5 h-3.5 shrink-0" />
          <span>{flagPill.label}</span>
        </div>

        {snapshot.autoSlowdownNotice && (
          <span className="hidden xl:inline-flex items-center gap-1 rounded-full bg-signal-blue-soft text-accent px-2.5 py-1 text-[11px] font-semibold animate-pulse">
            <ShieldAlert className="w-3.5 h-3.5" />
            {snapshot.autoSlowdownNotice}
          </span>
        )}
      </div>

      {/* Center: Apple Segmented Speed Control + Play/Pause */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onTogglePause}
          aria-label={snapshot.paused ? '继续比赛' : '暂停比赛'}
          className="h-9 w-9 rounded-xl bg-surface-subtle hover:bg-black/10 inline-flex items-center justify-center text-ink-primary transition cursor-pointer"
        >
          {snapshot.paused ? <Play className="w-4 h-4 fill-current" /> : <Pause className="w-4 h-4" />}
        </button>

        <div
          role="group"
          aria-label="仿真倍速"
          className="h-9 p-1 rounded-xl bg-surface-subtle flex items-center gap-0.5"
        >
          {SPEED_OPTIONS.map((spd) => {
            const active = snapshot.timeScale === spd;
            return (
              <button
                key={spd}
                type="button"
                onClick={() => onSetTimeScale(spd)}
                className={`h-7 px-2.5 rounded-lg text-xs font-semibold tabular-nums transition cursor-pointer ${
                  active ? 'bg-surface text-ink-primary shadow-sm' : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                {spd}×
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Weather Widget, Debug Trigger Menu, Telemetry */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="relative">
          <button
            type="button"
            onClick={() => onToggleWeatherPopover(!weatherPopoverOpen)}
            className="h-9 px-3 rounded-xl bg-surface-subtle hover:bg-black/10 inline-flex items-center gap-2 text-xs font-semibold text-ink-primary cursor-pointer"
            aria-expanded={weatherPopoverOpen}
          >
            {snapshot.weather.rainIntensity > 10 ? (
              <CloudRain className="w-3.5 h-3.5 text-signal-blue" />
            ) : (
              <Sun className="w-3.5 h-3.5 text-signal-amber" />
            )}
            <span className="tabular-nums">{snapshot.weather.rainIntensity}%</span>
            <span className="text-ink-secondary inline-flex items-center gap-0.5 tabular-nums">
              <Droplets className="w-3 h-3 text-signal-blue" />
              {snapshot.weather.trackWetness}%
            </span>
          </button>
          {weatherPopoverOpen && (
            <WeatherRadarPopover
              weather={snapshot.weather}
              onClose={() => onToggleWeatherPopover(false)}
            />
          )}
        </div>

        {/* Debug FIA / Weather Events Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setDebugOpen((v) => !v)}
            aria-expanded={debugOpen}
            className="h-9 px-3 rounded-xl bg-surface-subtle hover:bg-black/10 inline-flex items-center gap-1.5 text-xs font-semibold text-ink-primary cursor-pointer"
          >
            <AlertTriangle className="w-3.5 h-3.5 text-signal-amber" />
            赛会事件
            <ChevronDown className="w-3.5 h-3.5 text-ink-secondary" />
          </button>
          {debugOpen && (
            <div
              role="menu"
              className="absolute right-0 top-11 z-40 w-44 rounded-2xl bg-surface border border-border-hairline shadow-apple-popover p-1.5 space-y-0.5"
            >
              {(
                [
                  ['YELLOW', '触发局部黄旗'],
                  ['VSC', '触发虚拟安全车 (VSC)'],
                  ['SC', '触发实体安全车 (SC)'],
                  ['RED_FLAG', '触发红旗中断'],
                  ['DOWNPOUR', '触发突降暴雨'],
                ] as const
              ).map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setDebugOpen(false);
                    onTriggerDebug(kind);
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl text-xs font-medium text-ink-primary hover:bg-surface-subtle cursor-pointer"
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenTelemetry}
          className="h-9 px-3 rounded-xl bg-accent hover:bg-accent-hover text-white inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
        >
          <BarChart3 className="w-3.5 h-3.5" />
          遥测复盘
        </button>
      </div>
    </header>
  );
}
