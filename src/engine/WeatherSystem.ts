import type { ForecastBucket, WeatherPreset, WeatherState } from './types';
import { clamp, SeededRng } from './math';

interface WeatherKeyframe {
  timeSec: number;
  targetRain: number;
}

/**
 * Continuous rainfall & track wetness state machine with 15-minute uncertain radar.
 */
export class WeatherSystem {
  private readonly preset: WeatherPreset;
  private readonly trackRainProb: number;
  private readonly rng: SeededRng;
  private readonly keyframes: WeatherKeyframe[];

  rainIntensity = 0;
  trackWetness = 0;
  airTempC = 23;
  trackTempC = 34;

  // Deterministic forecast noise offsets so the 15-min radar has +/- 1.5 lap uncertainty
  private readonly radarJitterSec: number;
  private manualDownpourUntilSec = -1;
  private postRedFlagCalmUntilSec = -1;

  constructor(preset: WeatherPreset, trackRainProb: number, rng: SeededRng) {
    this.preset = preset;
    this.trackRainProb = trackRainProb;
    this.rng = rng;
    this.radarJitterSec = rng.range(-125, 125); // ~ ±1.5 laps
    this.keyframes = this.buildTimeline();

    if (preset === 'HEAVY_RAIN') {
      this.rainIntensity = 68;
      this.trackWetness = 66;
      this.airTempC = 17;
      this.trackTempC = 21;
    } else if (preset === 'SHOWER') {
      this.airTempC = 20;
      this.trackTempC = 26;
    } else if (preset === 'DRY') {
      this.airTempC = 26;
      this.trackTempC = 40;
    } else {
      this.airTempC = Math.round(24 - trackRainProb * 6);
      this.trackTempC = Math.round(37 - trackRainProb * 10);
    }
  }

  private buildTimeline(): WeatherKeyframe[] {
    if (this.preset === 'DRY') {
      return [{ timeSec: 0, targetRain: 0 }];
    }

    if (this.preset === 'HEAVY_RAIN') {
      return [
        { timeSec: 0, targetRain: 72 },
        { timeSec: 1200, targetRain: 84 },
        { timeSec: 2600, targetRain: 52 },
        { timeSec: 3800, targetRain: 25 },
        { timeSec: 5200, targetRain: 10 },
      ];
    }

    if (this.preset === 'SHOWER') {
      const showerStart = this.rng.range(480, 780);
      const showerDur = this.rng.range(420, 720);
      return [
        { timeSec: 0, targetRain: 0 },
        { timeSec: showerStart - 60, targetRain: 0 },
        { timeSec: showerStart + 60, targetRain: 58 },
        { timeSec: showerStart + showerDur * 0.6, targetRain: 70 },
        { timeSec: showerStart + showerDur, targetRain: 0 },
        { timeSec: showerStart + showerDur + 900, targetRain: 0 },
      ];
    }

    // DYNAMIC: scaled by circuit rainProbability
    const hasRain = this.rng.next() < Math.max(0.25, this.trackRainProb);
    if (!hasRain) {
      return [{ timeSec: 0, targetRain: 0 }];
    }
    const start1 = this.rng.range(600, 1500);
    const dur1 = this.rng.range(450, 900);
    const peak1 = this.rng.range(35, 65 + this.trackRainProb * 25);
    return [
      { timeSec: 0, targetRain: 0 },
      { timeSec: start1 - 80, targetRain: 0 },
      { timeSec: start1 + 60, targetRain: peak1 },
      { timeSec: start1 + dur1, targetRain: 0 },
      { timeSec: start1 + dur1 + 1200, targetRain: 0 },
    ];
  }

  private evalTimelineRain(timeSec: number): number {
    let raw: number;
    if (timeSec < this.manualDownpourUntilSec) {
      raw = 86;
    } else if (this.keyframes.length === 0) {
      raw = 0;
    } else {
      const first = this.keyframes[0]!;
      if (timeSec <= first.timeSec) {
        raw = first.targetRain;
      } else {
        raw = this.keyframes[this.keyframes.length - 1]!.targetRain;
        for (let i = 1; i < this.keyframes.length; i++) {
          const prev = this.keyframes[i - 1]!;
          const curr = this.keyframes[i]!;
          if (timeSec <= curr.timeSec) {
            const span = Math.max(1, curr.timeSec - prev.timeSec);
            const t = (timeSec - prev.timeSec) / span;
            raw = prev.targetRain + (curr.targetRain - prev.targetRain) * t;
            break;
          }
        }
      }
    }

    if (timeSec < this.postRedFlagCalmUntilSec) {
      return Math.min(raw, 52);
    }
    return raw;
  }

  triggerSuddenDownpour(currentRaceTimeSec: number): void {
    this.postRedFlagCalmUntilSec = -1;
    this.manualDownpourUntilSec = currentRaceTimeSec + 420;
    this.rainIntensity = Math.max(this.rainIntensity, 82);
  }

  /**
   * Abates extreme storm peak during a Red Flag suspension so the race can
   * restart cleanly without immediately re-triggering Red Flag.
   */
  settleAfterRedFlag(currentRaceTimeSec: number): void {
    this.manualDownpourUntilSec = -1;
    if (this.trackWetness >= 70 || this.rainIntensity >= 62) {
      this.postRedFlagCalmUntilSec = currentRaceTimeSec + 180;
      this.rainIntensity = Math.min(this.rainIntensity, 50);
      this.trackWetness = clamp(Math.min(this.trackWetness, 66), 56, 68);
    }
  }

  step(dt: number, raceTimeSec: number, activeCarsOnTrack: number): void {
    const targetRain = this.evalTimelineRain(raceTimeSec);
    // Smooth rain ramp
    const rainRate = targetRain > this.rainIntensity ? 0.14 : 0.10;
    this.rainIntensity = clamp(this.rainIntensity + (targetRain - this.rainIntensity) * rainRate * dt, 0, 100);

    // Track wetness evolves from rain buildup minus temperature + car rubber-sweeping drying
    // 0.26/s gives ~55s to reach Inter crossover (20%) and ~240s to reach extreme Red Flag (85%).
    if (this.rainIntensity > 2) {
      const wetGain = (this.rainIntensity / 100) * 0.26 * dt;
      const maxWetCap = clamp(18 + this.rainIntensity * 0.85, 0, 100);
      if (this.trackWetness < maxWetCap) {
        this.trackWetness = clamp(this.trackWetness + wetGain, 0, maxWetCap);
      } else {
        this.trackWetness = clamp(this.trackWetness - 0.04 * dt, maxWetCap, 100);
      }
    } else {
      const tempFactor = clamp((this.trackTempC - 15) / 25, 0.35, 1.35);
      const carSweepFactor = 0.45 + (activeCarsOnTrack / 20) * 0.55;
      const dryRate = 0.13 * tempFactor * carSweepFactor;
      this.trackWetness = clamp(this.trackWetness - dryRate * dt, 0, 100);
    }

    // Track temperature cools under rain and warms when dry
    const targetTrackTemp =
      this.rainIntensity > 10
        ? this.airTempC + 2
        : this.airTempC + 14 * (1 - this.trackWetness / 140);
    this.trackTempC += (targetTrackTemp - this.trackTempC) * 0.02 * dt;
  }

  getForecast15Min(raceTimeSec: number): { buckets: ForecastBucket[]; headline: string } {
    const buckets: ForecastBucket[] = [];
    let firstRainMin: number | null = null;
    let peakExpected = 0;

    for (let m = 1; m <= 15; m++) {
      const sampleTime = raceTimeSec + m * 60 + this.radarJitterSec * (m / 15);
      const expected = clamp(this.evalTimelineRain(sampleTime), 0, 100);
      // Uncertainty widens slightly at 8-15 min horizon
      const spread = m <= 3 ? 6 : 6 + (m - 3) * 1.4;
      const minRain = clamp(expected - spread, 0, 100);
      const maxRain = clamp(expected + spread, 0, 100);
      buckets.push({
        minuteOffset: m,
        expectedRain: Math.round(expected),
        minRain: Math.round(minRain),
        maxRain: Math.round(maxRain),
      });
      if (firstRainMin === null && expected >= 18) {
        firstRainMin = m;
      }
      if (expected > peakExpected) peakExpected = expected;
    }

    let headline = '未来 15 分钟预计保持晴朗干地';
    if (this.rainIntensity >= 55) {
      headline = peakExpected < 20 ? '强降雨持续中，预计 10 分钟后转干' : '强降雨持续，赛道积水严重';
    } else if (this.rainIntensity >= 15) {
      headline = peakExpected < 15 ? '当前小雨，预计数分钟内停雨' : '持续阵雨，留意半雨/全雨胎窗口';
    } else if (firstRainMin !== null) {
      const approxLapsMin = Math.max(1, Math.round((firstRainMin * 60) / 90 - 1));
      const approxLapsMax = approxLapsMin + 3;
      const level = peakExpected >= 60 ? '中到大雨' : '阵雨';
      headline = `雷达预警：约 ${approxLapsMin}–${approxLapsMax} 圈后可能迎来${level} (±1.5 圈误差)`;
    }

    return { buckets, headline };
  }

  getSnapshot(raceTimeSec: number): WeatherState {
    const { buckets, headline } = this.getForecast15Min(raceTimeSec);
    return {
      preset: this.preset,
      rainIntensity: Math.round(this.rainIntensity),
      trackWetness: Math.round(this.trackWetness),
      airTempC: Math.round(this.airTempC),
      trackTempC: Math.round(this.trackTempC),
      drsWetDisabled: this.trackWetness >= 20,
      forecast15Min: buckets,
      headline,
    };
  }
}
