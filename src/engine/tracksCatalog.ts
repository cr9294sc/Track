import type { TrackData } from './types';

export interface TrackCatalogEntry {
  id: string;
  name: string;
  shortName: string;
  country: string;
  lengthM: number;
  laps: number;
  targetDryLapSec: number;
  pitSpeedLimitKmh: number;
  targetPitLossSec: number;
  rainProbability: number;
  tyreWearFactor: number;
  overtakeDifficulty: number;
  tags: string[];
}

export const TRACK_CATALOG: readonly TrackCatalogEntry[] = [
  {
    id: 'monza',
    name: 'Autodromo Nazionale Monza',
    shortName: '蒙扎 · 意大利',
    country: 'Italy',
    lengthM: 5793,
    laps: 53,
    targetDryLapSec: 82.0,
    pitSpeedLimitKmh: 80,
    targetPitLossSec: 24.0,
    rainProbability: 0.15,
    tyreWearFactor: 0.88,
    overtakeDifficulty: 0.25,
    tags: ['极速殿堂', '低胎耗', '强尾流'],
  },
  {
    id: 'spa',
    name: 'Circuit de Spa-Francorchamps',
    shortName: '斯帕 · 比利时',
    country: 'Belgium',
    lengthM: 7004,
    laps: 44,
    targetDryLapSec: 107.0,
    pitSpeedLimitKmh: 80,
    targetPitLossSec: 23.0,
    rainProbability: 0.72,
    tyreWearFactor: 1.05,
    overtakeDifficulty: 0.30,
    tags: ['高降雨概率', '艾尔罗格', '超长单圈'],
  },
  {
    id: 'silverstone',
    name: 'Silverstone Circuit',
    shortName: '银石 · 英国',
    country: 'United Kingdom',
    lengthM: 5891,
    laps: 52,
    targetDryLapSec: 90.0,
    pitSpeedLimitKmh: 80,
    targetPitLossSec: 20.5,
    rainProbability: 0.55,
    tyreWearFactor: 1.22,
    overtakeDifficulty: 0.42,
    tags: ['高速弯胎耗高', '中高降雨', '低进站损时'],
  },
  {
    id: 'suzuka',
    name: 'Suzuka International Racing Course',
    shortName: '铃鹿 · 日本',
    country: 'Japan',
    lengthM: 5807,
    laps: 53,
    targetDryLapSec: 93.5,
    pitSpeedLimitKmh: 80,
    targetPitLossSec: 23.5,
    rainProbability: 0.48,
    tyreWearFactor: 1.18,
    overtakeDifficulty: 0.62,
    tags: ['8字立交', '连续S弯', '中等降雨'],
  },
  {
    id: 'bahrain',
    name: 'Bahrain International Circuit',
    shortName: '萨基尔 · 巴林',
    country: 'Bahrain',
    lengthM: 5412,
    laps: 57,
    targetDryLapSec: 94.5,
    pitSpeedLimitKmh: 80,
    targetPitLossSec: 23.0,
    rainProbability: 0.05,
    tyreWearFactor: 1.38,
    overtakeDifficulty: 0.32,
    tags: ['极高胎耗', '强Undercut', '三DRS区'],
  },
  {
    id: 'monaco',
    name: 'Circuit de Monaco',
    shortName: '蒙特卡洛 · 摩纳哥',
    country: 'Monaco',
    lengthM: 3337,
    laps: 78,
    targetDryLapSec: 75.0,
    pitSpeedLimitKmh: 60,
    targetPitLossSec: 20.0,
    rainProbability: 0.28,
    tyreWearFactor: 0.78,
    overtakeDifficulty: 0.94,
    tags: ['极难超车', '60km/h维修区', '高安全车概率'],
  },
];

const trackCache = new Map<string, TrackData>();

export async function fetchTrackData(trackId: string): Promise<TrackData> {
  const cached = trackCache.get(trackId);
  if (cached) return cached;

  const base = import.meta.env.BASE_URL ?? '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const url = `${normalizedBase}tracks/${trackId}.json`;

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`无法加载赛道文件 ${url} (${response.status})`);
  }
  const data = (await response.json()) as TrackData;
  trackCache.set(trackId, data);
  return data;
}
