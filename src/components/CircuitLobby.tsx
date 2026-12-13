import { useEffect, useState } from 'react';
import { CloudRain, Gauge, Sparkles } from 'lucide-react';
import type {
  PlayerCarStartConfig,
  RaceConfig,
  RaceLengthPreset,
  TrackData,
  TyreCompound,
  WeatherPreset,
} from '@/engine/types';
import { TRACK_CATALOG, fetchTrackData } from '@/engine/tracksCatalog';
import { DRIVERS, TEAMS } from '@/engine/teams';
import { GlassActionButton, GlassTabs } from '@/components/liquid-glass';
import { GlassSelect } from '@/components/liquid-glass/glass-select';
import { TyreBadge, TYRE_LABELS } from './TyreBadge';

interface CircuitLobbyProps {
  loadingTrackId: string | null;
  loadError: string | null;
  onStartRace: (config: RaceConfig) => Promise<void>;
}

const WEATHER_OPTIONS: ReadonlyArray<{ value: WeatherPreset; label: string }> = [
  { value: 'DYNAMIC', label: '动态多变' },
  { value: 'DRY', label: '晴朗干地' },
  { value: 'SHOWER', label: '阵雨突袭' },
  { value: 'HEAVY_RAIN', label: '大雨湿地' },
];

const DISTANCE_OPTIONS: ReadonlyArray<{ value: RaceLengthPreset; label: string }> = [
  { value: 'FULL', label: '全赛程' },
  { value: 'HALF', label: '50% 赛程' },
  { value: 'SPRINT', label: '15 圈冲刺' },
];

const START_COMPOUNDS: readonly TyreCompound[] = ['SOFT', 'MEDIUM', 'HARD', 'INTER', 'WET'];
const FUEL_OFFSETS = [
  { value: '-2', label: '-2L' },
  { value: '-1', label: '-1L' },
  { value: '0', label: '标准' },
  { value: '1', label: '+1L' },
  { value: '2', label: '+2L' },
] as const;

function buildSvgPathFromTrack(data: TrackData): { pathD: string; viewBox: string } {
  const { x, y } = data.mainSpline;
  if (x.length === 0) return { pathD: '', viewBox: '0 0 100 100' };
  const parts: string[] = [];
  for (let i = 0; i < x.length; i += 4) {
    const cmd = i === 0 ? 'M' : 'L';
    parts.push(`${cmd}${(x[i] ?? 0).toFixed(1)},${(y[i] ?? 0).toFixed(1)}`);
  }
  parts.push('Z');
  const b = data.bounds;
  return {
    pathD: parts.join(' '),
    viewBox: `${b.minX} ${b.minY} ${b.maxX - b.minX} ${b.maxY - b.minY}`,
  };
}

export function CircuitLobby({ loadingTrackId, loadError, onStartRace }: CircuitLobbyProps) {
  const [selectedTrackId, setSelectedTrackId] = useState<string>('monza');
  const [playerTeamId, setPlayerTeamId] = useState<string>('ferrari');
  const [raceLength, setRaceLength] = useState<RaceLengthPreset>('FULL');
  const [weatherPreset, setWeatherPreset] = useState<WeatherPreset>('DYNAMIC');
  const [carConfigs, setCarConfigs] = useState<[PlayerCarStartConfig, PlayerCarStartConfig]>([
    { compound: 'MEDIUM', fuelOffsetLaps: 0 },
    { compound: 'SOFT', fuelOffsetLaps: 0 },
  ]);
  const [trackPreviews, setTrackPreviews] = useState<Record<string, { pathD: string; viewBox: string }>>({});

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      TRACK_CATALOG.map(async (t) => {
        try {
          const data = await fetchTrackData(t.id);
          return [t.id, buildSvgPathFromTrack(data)] as const;
        } catch {
          return null;
        }
      })
    ).then((items) => {
      if (cancelled) return;
      const map: Record<string, { pathD: string; viewBox: string }> = {};
      for (const item of items) {
        if (item) map[item[0]] = item[1];
      }
      setTrackPreviews(map);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleWeatherChange = (next: WeatherPreset) => {
    setWeatherPreset(next);
    if (next === 'HEAVY_RAIN') {
      setCarConfigs([
        { ...carConfigs[0], compound: 'WET' },
        { ...carConfigs[1], compound: 'WET' },
      ]);
    } else if (carConfigs[0].compound === 'WET' || carConfigs[1].compound === 'WET') {
      setCarConfigs([
        { ...carConfigs[0], compound: 'MEDIUM' },
        { ...carConfigs[1], compound: 'SOFT' },
      ]);
    }
  };

  const selectedTeamDrivers = DRIVERS.filter((d) => d.teamId === playerTeamId);
  const selectedTrack = TRACK_CATALOG.find((t) => t.id === selectedTrackId) ?? TRACK_CATALOG[0]!;
  const teamSelectOptions = TEAMS.map((team) => ({
    value: team.id,
    label: `${team.shortName} (${DRIVERS.filter((d) => d.teamId === team.id)
      .map((d) => `${d.code} #${d.number}`)
      .join(' / ')})`,
  }));

  const handleLaunch = () =>
    onStartRace({
      trackId: selectedTrackId,
      playerTeamId,
      raceLength,
      weatherPreset,
      playerCars: carConfigs,
    });

  return (
    <div className="min-h-dvh bg-canvas-bg text-ink-primary px-6 py-6 flex flex-col items-center justify-center">
      <div className="w-full max-w-6xl space-y-5">
        {/* Header */}
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-accent">
              Pit Wall 2D · FIA Race Strategy Simulator
            </p>
            <h1 className="text-3xl font-semibold tracking-tight text-ink-primary mt-0.5">
              选择真实赛道与发车策略
            </h1>
            <p className="text-sm text-ink-secondary mt-1">
              6 条 Wikimedia 官方矢量几何赛道 · 1D Frenet 速度包络 · 真实 FIA 旗语与维修区安全放行
            </p>
          </div>
          <div className="flex items-center gap-3">
            <GlassActionButton
              size="lg"
              material="tinted"
              disabled={loadingTrackId !== null}
              pendingLabel="载入赛道"
              successLabel="即将发车"
              onAction={handleLaunch}
              className="bg-accent text-white"
            >
              发车起跑 · {selectedTrack.shortName}
            </GlassActionButton>
          </div>
        </header>

        {loadError && (
          <div className="rounded-xl bg-signal-red-soft border border-signal-red/20 px-4 py-3 text-sm text-signal-red">
            {loadError}
          </div>
        )}

        {/* 6 Real Circuit Cards (plain Apple white surfaces — glass reserved for controls) */}
        <section aria-label="赛道选择" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {TRACK_CATALOG.map((track) => {
            const active = track.id === selectedTrackId;
            const preview = trackPreviews[track.id];
            return (
              <button
                key={track.id}
                type="button"
                onClick={() => setSelectedTrackId(track.id)}
                className={`text-left rounded-2xl bg-surface p-4 transition border cursor-pointer flex flex-col justify-between gap-3 ${
                  active
                    ? 'border-accent ring-2 ring-accent/20 shadow-apple-card'
                    : 'border-border-hairline hover:border-border-strong shadow-apple-card'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-base font-semibold text-ink-primary">{track.shortName}</div>
                    <div className="text-xs text-ink-secondary">{track.name}</div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                      active ? 'bg-accent text-white' : 'bg-surface-subtle text-ink-secondary'
                    }`}
                  >
                    {track.laps} 圈
                  </span>
                </div>

                {/* Real Wikimedia SVG Track Silhouette */}
                <div className="h-24 w-full rounded-xl bg-surface-subtle flex items-center justify-center p-2.5 overflow-hidden">
                  {preview ? (
                    <svg viewBox={preview.viewBox} className="w-full h-full" aria-hidden="true">
                      <path
                        d={preview.pathD}
                        fill="none"
                        stroke={active ? '#0071E3' : '#2C2C2E'}
                        strokeWidth={Math.max(24, (Number(preview.viewBox.split(' ')[2]) || 800) * 0.024)}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                    </svg>
                  ) : (
                    <span className="text-xs text-ink-secondary">加载 SVG 轮廓…</span>
                  )}
                </div>

                <div className="flex items-center justify-between text-xs text-ink-secondary tabular-nums">
                  <span>全长 {(track.lengthM / 1000).toFixed(3)} km</span>
                  <span>基准 ~{track.targetDryLapSec.toFixed(1)}s</span>
                  <span>限速 {track.pitSpeedLimitKmh} km/h</span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {track.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md bg-surface-subtle px-2 py-0.5 text-[11px] font-medium text-ink-tertiary"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </button>
            );
          })}
        </section>

        {/* Pre-Race Configuration Deck */}
        <section className="rounded-2xl bg-surface border border-border-hairline shadow-apple-card p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Team, Distance & Weather */}
          <div className="lg:col-span-6 space-y-4">
            <GlassSelect
              label="执教车队"
              options={teamSelectOptions}
              value={playerTeamId}
              onValueChange={(next) => {
                if (next) setPlayerTeamId(next);
              }}
              className="w-full"
            />

            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-ink-secondary inline-flex items-center gap-1.5">
                <Gauge className="w-3.5 h-3.5" /> 赛程长度
              </span>
              <div>
                <GlassTabs
                  aria-label="赛程长度"
                  size="md"
                  value={raceLength}
                  onValueChange={setRaceLength}
                  options={DISTANCE_OPTIONS}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-ink-secondary inline-flex items-center gap-1.5">
                <CloudRain className="w-3.5 h-3.5" /> 天气剧本
              </span>
              <div>
                <GlassTabs
                  aria-label="天气剧本"
                  size="md"
                  value={weatherPreset}
                  onValueChange={handleWeatherChange}
                  options={WEATHER_OPTIONS}
                />
              </div>
            </div>
          </div>

          {/* Per-Car Starting Tyre & Fuel Offset */}
          <div className="lg:col-span-6 border-t lg:border-t-0 lg:border-l border-border-hairline pt-4 lg:pt-0 lg:pl-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ink-secondary inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" /> 双车起步设定（轮胎与油量偏移）
              </span>
            </div>
            {[0, 1].map((slot) => {
              const drv = selectedTeamDrivers[slot];
              const cfg = carConfigs[slot as 0 | 1];
              return (
                <div
                  key={slot}
                  className="rounded-xl bg-surface-subtle px-3.5 py-2.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-ink-primary">
                        {drv ? `${drv.code} #${drv.number}` : `Car ${slot + 1}`}
                      </span>
                      <span className="text-[11px] text-ink-secondary">{drv?.name}</span>
                    </div>

                    <GlassTabs
                      aria-label={`${drv?.code ?? '赛车'} 起步轮胎`}
                      size="sm"
                      value={cfg.compound}
                      onValueChange={(cmp) => {
                        const next: [PlayerCarStartConfig, PlayerCarStartConfig] = [...carConfigs] as [
                          PlayerCarStartConfig,
                          PlayerCarStartConfig,
                        ];
                        next[slot as 0 | 1] = { ...cfg, compound: cmp };
                        setCarConfigs(next);
                      }}
                      options={START_COMPOUNDS.map((cmp) => ({
                        value: cmp,
                        'aria-label': TYRE_LABELS[cmp].name,
                        label: <TyreBadge compound={cmp} size="sm" />,
                      }))}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-ink-secondary">起步油量</span>
                    <GlassTabs
                      aria-label={`${drv?.code ?? '赛车'} 起步油量偏移`}
                      size="sm"
                      value={String(cfg.fuelOffsetLaps)}
                      onValueChange={(val) => {
                        const next: [PlayerCarStartConfig, PlayerCarStartConfig] = [...carConfigs] as [
                          PlayerCarStartConfig,
                          PlayerCarStartConfig,
                        ];
                        next[slot as 0 | 1] = { ...cfg, fuelOffsetLaps: Number(val) };
                        setCarConfigs(next);
                      }}
                      options={FUEL_OFFSETS}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
