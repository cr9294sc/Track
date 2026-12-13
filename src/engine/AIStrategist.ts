import type {
  CarState,
  FlagState,
  RaceLengthPreset,
  RedFlagCarDecision,
  TyreCompound,
  WeatherState,
} from './types';
import type { TrackGeometry } from './TrackGeometry';
import { SeededRng } from './math';

/**
 * AI Race Strategist: handles crossover weather pits, undercut/overcut responses,
 * VSC/SC cheap stops, 2-compound rule fulfillment, fuel management, and Red Flag choices.
 */
export class AIStrategist {
  private readonly track: TrackGeometry;
  private readonly rng: SeededRng;
  private readonly totalLaps: number;
  private readonly raceLength: RaceLengthPreset;

  constructor(track: TrackGeometry, rng: SeededRng, totalLaps: number, raceLength: RaceLengthPreset) {
    this.track = track;
    this.rng = rng;
    this.totalLaps = totalLaps;
    this.raceLength = raceLength;
  }

  chooseStartingCompound(gridIndex: number, wetness: number): TyreCompound {
    if (wetness >= 60) return 'WET';
    if (wetness >= 20) return 'INTER';
    if (this.raceLength === 'SPRINT') {
      return gridIndex < 12 ? 'SOFT' : 'MEDIUM';
    }
    if (gridIndex < 6) return 'MEDIUM';
    if (gridIndex < 14) return this.rng.next() < 0.65 ? 'MEDIUM' : 'SOFT';
    return this.rng.next() < 0.55 ? 'HARD' : 'MEDIUM';
  }

  evaluateCarLapDecision(
    car: CarState,
    allCars: CarState[],
    weather: WeatherState,
    flag: FlagState
  ): void {
    if (car.isPlayer || car.retired || car.disqualified || car.finished || car.pitPhase !== 'ON_TRACK') {
      return;
    }

    const lapsLeft = Math.max(0, this.totalLaps - car.lap);
    const wetness = weather.trackWetness;
    const rainIntensity = weather.rainIntensity;

    // 1. Weather crossover checks (highest priority; allows double-stack in emergency rain)
    const desiredWetCompound = this.pickDesiredCompound(car, wetness, lapsLeft, rainIntensity);
    if (this.isCompoundMismatch(car.compound, wetness, rainIntensity) && lapsLeft >= 2) {
      car.requestedCompound = desiredWetCompound;
      car.pitOrderPending = true;
      return;
    }

    // 2. Front wing damage needs immediate repair if >3 laps left
    if (car.frontWingDamaged && lapsLeft > 3 && !car.pitOrderPending) {
      car.requestedCompound = desiredWetCompound;
      car.pitOrderPending = true;
      return;
    }

    // 3. Mandatory 2-compound compliance check (Full/Half dry races)
    const needsSecondCompound =
      this.raceLength !== 'SPRINT' &&
      !car.usedWetTyre &&
      car.usedCompounds.length < 2 &&
      wetness < 20;

    if (needsSecondCompound && lapsLeft <= 3 && !car.pitOrderPending) {
      car.requestedCompound = this.pickAlternateDryCompound(car.compound, lapsLeft);
      car.pitOrderPending = true;
      return;
    }

    // 4. VSC / SC cheap pit window if tyre life < 68% or needs 2nd compound
    const cheapWindow = flag === 'VSC' || flag === 'SC';
    if (
      cheapWindow &&
      !car.pitOrderPending &&
      lapsLeft >= 4 &&
      (car.tyreLife < 68 || (needsSecondCompound && car.stintLaps >= 5))
    ) {
      if (!this.wouldDoubleStackTeammate(car, allCars)) {
        car.requestedCompound = desiredWetCompound;
        car.pitOrderPending = true;
        return;
      }
    }

    // 5. Normal green-flag tyre wear / Undercut window
    const wearPitThreshold = car.position <= 6 ? 33 : 27;
    if (!car.pitOrderPending && car.tyreLife <= wearPitThreshold && lapsLeft >= 4) {
      car.requestedCompound = desiredWetCompound;
      car.pitOrderPending = true;
    }

    // 6. Drive mode & ERS management
    const expectedLapsRemaining = lapsLeft + 1;
    const fuelPerLapApprox = (this.track.data.lengthM / 1000) * 0.272;
    const fuelMargin = car.fuelKg - expectedLapsRemaining * fuelPerLapApprox;

    if (fuelMargin < -0.4) {
      car.driveMode = 'LIFT_COAST';
      car.ersMode = 'HARVEST';
    } else if (car.tyreLife < 32 || car.tyreTempC > 112) {
      car.driveMode = 'CONSERVE';
      car.ersMode = 'NEUTRAL';
    } else if (car.intervalSec < 1.1 && car.position > 1 && car.ersMj > 1.0 && flag === 'GREEN') {
      car.driveMode = 'PUSH';
      car.ersMode = 'OVERTAKE';
    } else if (car.tyreLife > 75 && car.position <= 10 && flag === 'GREEN' && this.rng.next() < 0.35) {
      car.driveMode = 'PUSH';
      car.ersMode = 'NEUTRAL';
    } else {
      car.driveMode = 'BALANCED';
      car.ersMode = car.ersMj < 1.2 ? 'HARVEST' : 'NEUTRAL';
    }
  }

  /**
   * Real-time mid-lap weather pit check so AI reacts promptly during sudden showers
   * instead of waiting until crossing the Start/Finish line.
   */
  evaluateMidLapWeatherCall(
    car: CarState,
    weather: WeatherState
  ): void {
    if (car.isPlayer || car.retired || car.disqualified || car.finished || car.pitPhase !== 'ON_TRACK') {
      return;
    }
    const lapsLeft = Math.max(0, this.totalLaps - car.lap);
    if (lapsLeft < 2) return;

    const wetness = weather.trackWetness;
    const rainIntensity = weather.rainIntensity;
    if (this.isCompoundMismatch(car.compound, wetness, rainIntensity)) {
      car.requestedCompound = this.pickDesiredCompound(car, wetness, lapsLeft, rainIntensity);
      car.pitOrderPending = true;
    }
  }

  buildRedFlagDecisions(
    allCars: CarState[],
    wetness: number,
    leaderLap: number,
    rainIntensity = 0
  ): RedFlagCarDecision[] {
    const lapsLeft = Math.max(1, this.totalLaps - leaderLap + 1);
    const decisions: RedFlagCarDecision[] = [];
    for (const car of allCars) {
      if (car.isPlayer || car.retired || car.disqualified) continue;
      const compound = this.pickDesiredCompound(car, wetness, lapsLeft, rainIntensity);
      decisions.push({
        carId: car.id,
        compound,
        driveMode: 'BALANCED',
        releasePolicy: 'SAFE',
      });
    }
    return decisions;
  }

  private pickDesiredCompound(
    car: CarState,
    wetness: number,
    lapsLeft: number,
    rainIntensity = 0
  ): TyreCompound {
    if (wetness >= 56 || (rainIntensity >= 72 && wetness >= 44)) return 'WET';
    if (wetness >= 18 || (rainIntensity >= 45 && wetness >= 13)) return 'INTER';

    const mustChange =
      this.raceLength !== 'SPRINT' && !car.usedWetTyre && car.usedCompounds.length < 2;
    if (mustChange) {
      return this.pickAlternateDryCompound(car.compound, lapsLeft);
    }

    if (lapsLeft <= 15) return 'SOFT';
    if (lapsLeft <= 28) return 'MEDIUM';
    return 'HARD';
  }

  private pickAlternateDryCompound(current: TyreCompound, lapsLeft: number): TyreCompound {
    if (current !== 'SOFT' && lapsLeft <= 16) return 'SOFT';
    if (current !== 'MEDIUM' && lapsLeft <= 32) return 'MEDIUM';
    if (current !== 'HARD') return 'HARD';
    return lapsLeft <= 18 ? 'SOFT' : 'MEDIUM';
  }

  private isCompoundMismatch(compound: TyreCompound, wetness: number, rainIntensity = 0): boolean {
    if (compound === 'SOFT' || compound === 'MEDIUM' || compound === 'HARD') {
      return wetness >= 20 || (rainIntensity >= 45 && wetness >= 14);
    }
    if (compound === 'INTER') {
      return wetness >= 58 || (rainIntensity >= 70 && wetness >= 46) || (wetness <= 13 && rainIntensity < 10);
    }
    return (wetness <= 40 && rainIntensity < 25) || (wetness <= 13 && rainIntensity < 10);
  }

  private wouldDoubleStackTeammate(car: CarState, allCars: CarState[]): boolean {
    const teammate = allCars.find((o) => o.id !== car.id && o.teamId === car.teamId && !o.retired);
    if (!teammate) return false;
    if (teammate.pitOrderPending || teammate.pitPhase !== 'ON_TRACK') return true;
    return false;
  }
}
