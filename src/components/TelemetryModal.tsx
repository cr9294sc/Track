import { useState } from 'react';
import { LineChart, ListOrdered } from 'lucide-react';
import type { SimulationSnapshot } from '@/engine/types';
import { GlassTabs } from '@/components/liquid-glass';
import {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog';
import { TyreBadge } from './TyreBadge';

interface TelemetryModalProps {
  open: boolean;
  snapshot: SimulationSnapshot;
  onOpenChange: (open: boolean) => void;
}

function formatTimeSec(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${mins}:${rem.toFixed(2).padStart(5, '0')}`;
}

export function TelemetryModal({ open, snapshot, onOpenChange }: TelemetryModalProps) {
  const [tab, setTab] = useState<'CLASSIFICATION' | 'LAPS'>('CLASSIFICATION');

  const playerCars = snapshot.cars.filter((c) => c.isPlayer);
  const leaderCar = snapshot.cars[0];
  const chartSeries = [
    ...(leaderCar && !leaderCar.isPlayer
      ? [{ car: leaderCar, color: '#8E8E93', label: `${leaderCar.code} (P1)` }]
      : []),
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
  const svgH = 240;
  const padL = 48;
  const padR = 20;
  const padT = 18;
  const padB = 28;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  return (
    <GlassDialog open={open} onOpenChange={onOpenChange}>
      <GlassDialogContent className="w-[min(56rem,calc(100%-2rem))]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <GlassDialogTitle>
              {snapshot.isFinished ? '方格旗完赛成绩单 & 策略复盘' : '实时遥测与策略复盘'}
            </GlassDialogTitle>
            <GlassDialogDescription>
              {snapshot.trackShortName} · 第 {snapshot.currentLap} / {snapshot.totalLaps} 圈
            </GlassDialogDescription>
          </div>

          <GlassTabs
            aria-label="遥测视图切换"
            size="sm"
            value={tab}
            onValueChange={setTab}
            options={[
              {
                value: 'CLASSIFICATION',
                label: '成绩与策略',
                icon: <ListOrdered />,
              },
              {
                value: 'LAPS',
                label: '圈速曲线',
                icon: <LineChart />,
              },
            ]}
          />
        </div>

        {/* Scrollable inner body — GlassDialogContent itself never scrolls */}
        <div className="min-h-0 max-h-[55dvh] overflow-y-auto pr-1">
          {tab === 'CLASSIFICATION' ? (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-black/10 text-ink-secondary">
                  <th className="py-2 pr-3 font-semibold">Pos</th>
                  <th className="py-2 pr-3 font-semibold">车手</th>
                  <th className="py-2 pr-3 font-semibold">差距 / 状态</th>
                  <th className="py-2 pr-3 font-semibold">最快圈</th>
                  <th className="py-2 pr-3 font-semibold">停站</th>
                  <th className="py-2 pr-3 font-semibold">轮胎 Stints</th>
                  <th className="py-2 font-semibold">罚时 / FIA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/6 tabular-nums">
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
                      className={car.isPlayer ? 'bg-signal-blue-soft/60 font-semibold' : ''}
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
                          <span className="rounded px-1.5 py-0.5 bg-black/6 text-ink-secondary">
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
            <div className="space-y-3">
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
                <div className="h-52 rounded-2xl bg-black/5 flex items-center justify-center text-xs text-ink-secondary">
                  完成第 1 圈后显示圈速变化曲线
                </div>
              ) : (
                <div className="rounded-2xl bg-black/5 p-3">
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

        <GlassDialogFooter>
          <GlassDialogClose variant="solid">完成</GlassDialogClose>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}
