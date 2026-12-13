import { useEffect, useState } from 'react';
import { Award, LineChart, ListOrdered, X } from 'lucide-react';
import type { SimulationSnapshot } from '@/engine/types';
import { TyreBadge } from './TyreBadge';

interface TelemetryModalProps {
  snapshot: SimulationSnapshot;
  onClose: () => void;
}

function formatTimeSec(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${mins}:${rem.toFixed(2).padStart(5, '0')}`;
}

export function TelemetryModal({ snapshot, onClose }: TelemetryModalProps) {
  const [tab, setTab] = useState<'CLASSIFICATION' | 'LAPS'>('CLASSIFICATION');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const playerCars = snapshot.cars.filter((c) => c.isPlayer);
  const leaderCar = snapshot.cars[0];
  const chartSeries = [
    ...(leaderCar && !leaderCar.isPlayer ? [{ car: leaderCar, color: '#8E8E93', label: `${leaderCar.code} (P1)` }] : []),
    ...playerCars.map((c, idx) => ({
      car: c,
      color: idx === 0 ? '#0071E3' : '#FF3B30',
      label: `${c.code} (P${c.position})`,
    })),
  ];

  const allLapTimes = chartSeries.flatMap((s) => s.car.lapTimes);
  const maxLaps = Math.max(1, ...chartSeries.map((s) => s.car.lapTimes.length));
  const minTime = allLapTimes.length > 0 ? Math.min(...allLapTimes) - 1.0 : 75;
  const maxTime = allLapTimes.length > 0 ? Math.max(...allLapTimes) + 1.0 : 95;
  const spanTime = Math.max(2, maxTime - minTime);

  const svgW = 680;
  const svgH = 260;
  const padL = 48;
  const padR = 20;
  const padT = 20;
  const padB = 30;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="telemetry-title"
      className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-4xl max-h-[86dvh] rounded-2xl bg-surface border border-border-hairline shadow-apple-popover flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-border-hairline flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <Award className="w-5 h-5 text-accent" />
            <div>
              <h2 id="telemetry-title" className="text-base font-bold text-ink-primary">
                {snapshot.isFinished ? '方格旗完赛成绩单 & 策略复盘' : '实时遥测与策略复盘'}
              </h2>
              <p className="text-xs text-ink-secondary">
                {snapshot.trackShortName} · 第 {snapshot.currentLap} / {snapshot.totalLaps} 圈
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="p-0.5 rounded-xl bg-surface-subtle flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => setTab('CLASSIFICATION')}
                className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                  tab === 'CLASSIFICATION' ? 'bg-surface text-ink-primary shadow-sm' : 'text-ink-secondary'
                }`}
              >
                <ListOrdered className="w-3.5 h-3.5" />
                成绩与轮胎策略
              </button>
              <button
                type="button"
                onClick={() => setTab('LAPS')}
                className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                  tab === 'LAPS' ? 'bg-surface text-ink-primary shadow-sm' : 'text-ink-secondary'
                }`}
              >
                <LineChart className="w-3.5 h-3.5" />
                圈速曲线
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭遥测弹窗"
              className="h-8 w-8 rounded-full bg-surface-subtle hover:bg-black/10 inline-flex items-center justify-center text-ink-secondary cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {tab === 'CLASSIFICATION' ? (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-border-hairline text-ink-secondary">
                  <th className="py-2 pr-3 font-semibold">Pos</th>
                  <th className="py-2 pr-3 font-semibold">车手</th>
                  <th className="py-2 pr-3 font-semibold">差距 / 状态</th>
                  <th className="py-2 pr-3 font-semibold">最快圈</th>
                  <th className="py-2 pr-3 font-semibold">停站</th>
                  <th className="py-2 pr-3 font-semibold">轮胎 Stints</th>
                  <th className="py-2 font-semibold">罚时 / FIA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-hairline tabular-nums">
                {snapshot.cars.map((car) => {
                  const statusStr = car.disqualified
                    ? 'DSQ (双配方违例)'
                    : car.retired
                      ? `DNF (${car.retireReason ?? '退赛'})`
                      : car.position === 1
                        ? car.finishTimeSec
                          ? formatTimeSec(car.finishTimeSec + car.penaltiesSec)
                          : 'LEADER'
                        : `+${car.gapToLeaderSec.toFixed(2)}s`;

                  return (
                    <tr
                      key={car.id}
                      className={car.isPlayer ? 'bg-signal-blue-soft/45 font-semibold' : ''}
                    >
                      <td className="py-2 pr-3 font-bold">{car.position}</td>
                      <td className="py-2 pr-3">
                        <span className="inline-flex items-center gap-2">
                          <span
                            className="w-1 h-3.5 rounded-full"
                            style={{ backgroundColor: car.teamColor }}
                          />
                          <span className="font-bold">{car.code}</span>
                          <span className="text-ink-secondary font-normal hidden sm:inline">
                            {car.name}
                          </span>
                        </span>
                      </td>
                      <td className="py-2 pr-3">{statusStr}</td>
                      <td className="py-2 pr-3 text-ink-secondary">
                        {car.bestLapTimeSec ? formatTimeSec(car.bestLapTimeSec) : '—'}
                      </td>
                      <td className="py-2 pr-3">{car.pitStops}</td>
                      <td className="py-2 pr-3">
                        <div className="flex flex-wrap items-center gap-1">
                          {car.stints.map((st, idx) => (
                            <span key={idx} className="inline-flex items-center gap-0.5">
                              <TyreBadge compound={st.compound} size="sm" />
                              <span className="text-[10px] text-ink-secondary">
                                L{st.startLap}-{st.endLap ?? car.lap}
                              </span>
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-2">
                        {car.penaltiesSec > 0 ? (
                          <span className="rounded px-1.5 py-0.5 bg-signal-red-soft text-signal-red font-bold">
                            +{car.penaltiesSec}s 未兑现
                          </span>
                        ) : car.servedPenaltiesSec > 0 ? (
                          <span className="rounded px-1.5 py-0.5 bg-surface-subtle text-ink-secondary">
                            已受罚 +{car.servedPenaltiesSec}s
                          </span>
                        ) : (
                          <span className="text-ink-secondary">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                {chartSeries.map((s) => (
                  <span key={s.car.id} className="inline-flex items-center gap-1.5 font-semibold">
                    <span
                      className="w-3 h-3 rounded-full"
                      style={{ backgroundColor: s.color }}
                    />
                    {s.label}
                  </span>
                ))}
              </div>

              {allLapTimes.length === 0 ? (
                <div className="h-56 rounded-xl bg-surface-subtle flex items-center justify-center text-xs text-ink-secondary">
                  完成第 1 圈后显示圈速变化曲线
                </div>
              ) : (
                <div className="rounded-xl bg-surface-subtle p-3">
                  <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-auto">
                    {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                      const y = padT + frac * plotH;
                      const val = maxTime - frac * spanTime;
                      return (
                        <g key={frac}>
                          <line
                            x1={padL}
                            y1={y}
                            x2={svgW - padR}
                            y2={y}
                            stroke="rgba(0,0,0,0.08)"
                            strokeDasharray="3 3"
                          />
                          <text
                            x={padL - 6}
                            y={y + 3}
                            textAnchor="end"
                            fontSize="10"
                            fill="#6E6E73"
                          >
                            {val.toFixed(1)}s
                          </text>
                        </g>
                      );
                    })}

                    {chartSeries.map((series) => {
                      if (series.car.lapTimes.length === 0) return null;
                      const pts = series.car.lapTimes
                        .map((lt, idx) => {
                          const x =
                            padL +
                            (maxLaps <= 1 ? 0 : (idx / (maxLaps - 1)) * plotW);
                          const y = padT + ((maxTime - lt) / spanTime) * plotH;
                          return `${x.toFixed(1)},${y.toFixed(1)}`;
                        })
                        .join(' ');
                      return (
                        <polyline
                          key={series.car.id}
                          fill="none"
                          stroke={series.color}
                          strokeWidth="2.2"
                          strokeLinejoin="round"
                          strokeLinecap="round"
                          points={pts}
                        />
                      );
                    })}

                    <text
                      x={svgW / 2}
                      y={svgH - 6}
                      textAnchor="middle"
                      fontSize="10"
                      fill="#6E6E73"
                    >
                      圈数 (Lap 1 – {maxLaps})
                    </text>
                  </svg>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
