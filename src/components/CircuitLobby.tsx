import { useEffect, useState } from 'react';
import { CloudRain, Flag, Gauge, Play, Sparkles } from 'lucide-react';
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
import { TYRE_LABELS } from './TyreBadge';

interface CircuitLobbyProps {
  loadingTrackId: string | null;
  loadError: string | null;
  onStartRace: (config: RaceConfig) => void;
}

const WEATHER_OPTIONS: ReadonlyArray<{ value: WeatherPreset; label: string; hint: string }> = [
  { value: 'DYNAMIC', label: '动态多变', hint: '按赛道真实气候概率' },
  { value: 'DRY', label: '晴朗干地', hint: '全程干燥拼换胎策略' },
  { value: 'SHOWER', label: '阵雨突袭', hint: '赛中降雨考验进站窗口' },
  { value: 'HEAVY_RAIN', label: '大雨湿地', hint: '全程湿地与安全车高压' },
];

const DISTANCE_OPTIONS: ReadonlyArray<{ value: RaceLengthPreset; label: string; hint: string }> = [
  { value: 'FULL', label: '全赛程', hint: '1.0× 真实胎耗' },
  { value: 'HALF', label: '50% 赛程', hint: '1.8× 胎耗保留停站' },
  { value: 'SPRINT', label: '15 圈冲刺', hint: 'Sprint 免强制双配方' },
];

const START_COMPOUNDS: readonly TyreCompound[] = ['SOFT', 'MEDIUM', 'HARD', 'INTER', 'WET'];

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

  // Automatically align suggested starting tyres when user chooses HEAVY_RAIN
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

  const handleLaunch = () => {
    onStartRace({
      trackId: selectedTrackId,
      playerTeamId,
      raceLength,
      weatherPreset,
      playerCars: carConfigs,
    });
  };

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
            <button
              type="button"
              disabled={loadingTrackId !== null}
              onClick={handleLaunch}
              className="inline-flex items-center gap-2 h-11 px-6 rounded-xl bg-accent hover:bg-accent-hover text-white text-sm font-semibold shadow-sm transition disabled:opacity-50 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              {loadingTrackId ? '正在载入赛道几何…' : `发车起跑 · ${selectedTrack.shortName}`}
            </button>
          </div>
        </header>

        {loadError && (
          <div className="rounded-xl bg-signal-red-soft border border-signal-red/20 px-4 py-3 text-sm text-signal-red">
            {loadError}
          </div>
        )}

        {/* 6 Real Circuit Cards */}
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
          {/* Team & Distance & Weather */}
          <div className="lg:col-span-7 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="team-select" className="block text-xs font-semibold text-ink-secondary mb-1.5">
                  <span className="inline-flex items-center gap-1.5">
                    <Flag className="w-3.5 h-3.5" /> 执教车队
                  </span>
                </label>
                <select
                  id="team-select"
                  value={playerTeamId}
                  onChange={(e) => setPlayerTeamId(e.target.value)}
                  className="w-full h-10 rounded-xl bg-surface-subtle border border-border-hairline px-3 text-sm font-medium text-ink-primary focus:outline-none focus:ring-2 focus:ring-accent"
                >
                  {TEAMS.map((team) => (
                    <option key={team.id} value={team.id}>
                      {team.shortName} ({DRIVERS.filter((d) => d.teamId === team.id)
                        .map((d) => `${d.code} #${d.number}`)
                        .join(' / ')})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <span className="block text-xs font-semibold text-ink-secondary mb-1.5">
                  <span className="inline-flex items-center gap-1.5">
                    <Gauge className="w-3.5 h-3.5" /> 赛程长度
                  </span>
                </span>
                <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-surface-subtle p-1">
                  {DISTANCE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setRaceLength(opt.value)}
                      title={opt.hint}
                      className={`h-8 rounded-lg text-xs font-semibold transition cursor-pointer ${
                        raceLength === opt.value
                          ? 'bg-surface text-ink-primary shadow-sm'
                          : 'text-ink-secondary hover:text-ink-primary'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <span className="block text-xs font-semibold text-ink-secondary mb-1.5">
                <span className="inline-flex items-center gap-1.5">
                  <CloudRain className="w-3.5 h-3.5" /> 天气剧本
                </span>
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {WEATHER_OPTIONS.map((w) => (
                  <button
                    key={w.value}
                    type="button"
                    onClick={() => handleWeatherChange(w.value)}
                    className={`rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                      weatherPreset === w.value
                        ? 'border-accent bg-signal-blue-soft/60 text-ink-primary'
                        : 'border-border-hairline bg-surface-subtle text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    <div className="text-xs font-semibold text-ink-primary">{w.label}</div>
                    <div className="text-[11px] text-ink-secondary mt-0.5">{w.hint}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Per-Car Starting Tyre & Fuel Offset */}
          <div className="lg:col-span-5 border-t lg:border-t-0 lg:border-l border-border-hairline pt-4 lg:pt-0 lg:pl-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ink-secondary inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" /> 双车起步设定（轮胎 & 起步油量偏移）
              </span>
            </div>
            {[0, 1].map((slot) => {
              const drv = selectedTeamDrivers[slot];
              const cfg = carConfigs[slot as 0 | 1];
              return (
                <div
                  key={slot}
                  className="rounded-xl bg-surface-subtle px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-28">
                    <div className="text-xs font-bold text-ink-primary">
                      {drv ? `${drv.code} #${drv.number}` : `Car ${slot + 1}`}
                    </div>
                    <div className="text-[11px] text-ink-secondary">{drv?.name}</div>
                  </div>

                  <div className="flex items-center gap-1" role="group" aria-label="起步轮胎">
                    {START_COMPOUNDS.map((cmp) => {
                      const active = cfg.compound === cmp;
                      const spec = TYRE_LABELS[cmp];
                      return (
                        <button
                          key={cmp}
                          type="button"
                          onClick={() => {
                            const next: [PlayerCarStartConfig, PlayerCarStartConfig] = [...carConfigs] as [
                              PlayerCarStartConfig,
                              PlayerCarStartConfig,
                            ];
                            next[slot as 0 | 1] = { ...cfg, compound: cmp };
                            setCarConfigs(next);
                          }}
                          title={spec.name}
                          className={`h-7 w-7 rounded-full text-[11px] font-bold transition cursor-pointer ${
                            active
                              ? `${spec.classes} ring-2 ring-offset-1 ring-ink-primary`
                              : 'bg-surface text-ink-secondary border border-border-hairline hover:border-border-strong'
                          }`}
                        >
                          {spec.short}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-ink-secondary">油量</span>
                    <select
                      aria-label={`${drv?.code ?? '赛车'} 起步油量偏移`}
                      value={cfg.fuelOffsetLaps}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        const next: [PlayerCarStartConfig, PlayerCarStartConfig] = [...carConfigs] as [
                          PlayerCarStartConfig,
                          PlayerCarStartConfig,
                        ];
                        next[slot as 0 | 1] = { ...cfg, fuelOffsetLaps: val };
                        setCarConfigs(next);
                      }}
                      className="h-7 rounded-lg bg-surface border border-border-hairline px-2 text-xs font-semibold tabular-nums"
                    >
                      <option value={-2}>-2 圈 (轻油)</option>
                      <option value={-1}>-1 圈</option>
                      <option value={0}>标准</option>
                      <option value={1}>+1 圈</option>
                      <option value={2}>+2 圈 (富余)</option>
                    </select>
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
