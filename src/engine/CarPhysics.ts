import type { CarState, DriveMode, ErsMode, TyreCompound } from './types';
import type { TrackSample } from './TrackGeometry';
import { clamp, safeDivide } from './math';

export interface CompoundSpec {
  dryGripFactor: number;
  baseWearPerKm: number; // % life lost per km at Balanced on 1.0x track
  optimalTempMin: number;
  optimalTempMax: number;
  warmupRate: number;
  isWet: boolean;
}

export const COMPOUND_SPECS: Readonly<Record<TyreCompound, CompoundSpec>> = {
  SOFT: {
    dryGripFactor: 1.010,
    baseWearPerKm: 0.56,
    optimalTempMin: 90,
    optimalTempMax: 108,
    warmupRate: 1.35,
    isWet: false,
  },
  MEDIUM: {
    dryGripFactor: 1.000,
    baseWearPerKm: 0.34,
    optimalTempMin: 90,
    optimalTempMax: 108,
    warmupRate: 1.00,
    isWet: false,
  },
  HARD: {
    dryGripFactor: 0.993,
    baseWearPerKm: 0.21,
    optimalTempMin: 92,
    optimalTempMax: 110,
    warmupRate: 0.78,
    isWet: false,
  },
  INTER: {
    dryGripFactor: 0.968,
    baseWearPerKm: 0.36,
    optimalTempMin: 68,
    optimalTempMax: 96,
    warmupRate: 1.15,
    isWet: true,
  },
  WET: {
    dryGripFactor: 0.935,
    baseWearPerKm: 0.30,
    optimalTempMin: 58,
    optimalTempMax: 88,
    warmupRate: 1.10,
    isWet: true,
  },
};

const DRIVE_WEAR_MULT: Readonly<Record<DriveMode, number>> = {
  PUSH: 1.65,
  BALANCED: 1.00,
  CONSERVE: 0.62,
  LIFT_COAST: 0.85,
};

const DRIVE_FUEL_MULT: Readonly<Record<DriveMode, number>> = {
  PUSH: 1.15,
  BALANCED: 1.00,
  CONSERVE: 0.94,
  LIFT_COAST: 0.76,
};

/**
 * Computes wet surface grip multiplier for the given compound and trackWetness (0..100).
 */
export function computeWetGripMultiplier(compound: TyreCompound, trackWetness: number): number {
  const w = clamp(trackWetness, 0, 100);
  if (compound === 'SOFT' || compound === 'MEDIUM' || compound === 'HARD') {
    if (w <= 10) return 1.0 - w * 0.002;
    if (w <= 20) return 0.98 - (w - 10) * 0.011; // crosses inter ~17-20%
    if (w <= 35) return 0.87 - (w - 20) * 0.014;
    return Math.max(0.46, 0.66 - (w - 35) * 0.004);
  }

  if (compound === 'INTER') {
    if (w < 15) return 0.945 - (15 - w) * 0.002; // slightly slower on dry, overheats
    if (w <= 65) return 0.945 - Math.max(0, w - 35) * 0.0022;
    // Aquaplanes above 65%
    return Math.max(0.62, 0.879 - (w - 65) * 0.0075);
  }

  // FULL WET: optimal 60-100%, slower on <45%
  if (w < 45) return 0.865 - (45 - w) * 0.0012;
  if (w <= 75) return 0.865 - (w - 45) * 0.0007;
  return Math.max(0.79, 0.844 - (w - 75) * 0.0015);
}

/**
 * Computes non-linear tyre wear pace factor including <25% life cliff.
 */
export function computeTyreLifeFactor(tyreLife: number): number {
  const life = clamp(tyreLife, 0, 100);
  if (life >= 60) {
    return 1.0 - (100 - life) * 0.00015;
  }
  if (life >= 25) {
    return 0.994 - (60 - life) * 0.00045;
  }
  // Sharp cliff below 25% life
  const cliffDepth = (25 - life) / 25;
  return Math.max(0.84, 0.978 - cliffDepth * cliffDepth * 0.11 - cliffDepth * 0.025);
}

/**
 * Computes thermal window factor + out-lap warmup penalty.
 */
export function computeThermalFactor(compound: TyreCompound, tempC: number): number {
  const spec = COMPOUND_SPECS[compound];
  if (tempC < spec.optimalTempMin) {
    const deficit = spec.optimalTempMin - tempC;
    return Math.max(0.955, 1.0 - deficit * 0.0012);
  }
  if (tempC > spec.optimalTempMax) {
    const excess = tempC - spec.optimalTempMax;
    return Math.max(0.94, 1.0 - excess * 0.0016);
  }
  return 1.0;
}

export interface SpeedContext {
  sample: TrackSample;
  trackWetness: number;
  trackTempC: number;
  targetDryLapSec: number;
  trackEvolutionGripBonus: number;
  teamPaceFactor: number;
  driverSkillOffsetSec: number;
  driverWetSkill: number;
  inDirtyAir: boolean;
  hasSlipstream: boolean;
  drsActive: boolean;
}

export function computeTargetTrackSpeed(car: CarState, ctx: SpeedContext): number {
  const spec = COMPOUND_SPECS[car.compound];
  const base = ctx.sample.baseSpeedMs;

  // Base team + driver pace
  const driverPaceFactor = 1 - safeDivide(ctx.driverSkillOffsetSec, ctx.targetDryLapSec, 0);
  const wetSkillBonus = ctx.trackWetness > 20 ? ctx.driverWetSkill : 1.0;
  const teamFactor = safeDivide(1.0, ctx.teamPaceFactor, 1.0) * driverPaceFactor * wetSkillBonus;

  // Fuel penalty: ~0.30s/lap per 10kg relative to 40kg mid-race baseline
  const fuelDeltaSec = (car.fuelKg - 40) * 0.03;
  const fuelFactor = clamp(1 - safeDivide(fuelDeltaSec, ctx.targetDryLapSec, 0), 0.94, 1.04);

  // Tyre compound, wet grip, non-linear cliff, thermal window
  const wetMult = computeWetGripMultiplier(car.compound, ctx.trackWetness);
  const lifeMult = computeTyreLifeFactor(car.tyreLife);
  const thermalMult = computeThermalFactor(car.compound, car.tyreTempC);
  const compoundFactor = spec.dryGripFactor * wetMult * lifeMult * thermalMult;

  // Drive mode localized physics
  let driveFactor = 1.0;
  if (car.driveMode === 'PUSH') {
    driveFactor = 1.0082; // ~ -0.66s/lap on 82s lap
  } else if (car.driveMode === 'CONSERVE') {
    // Only lowers lateral speed inside corners
    driveFactor = ctx.sample.isCorner ? 0.9855 : 1.0;
  } else if (car.driveMode === 'LIFT_COAST') {
    // Only coasts inside 120m pre-braking zones
    driveFactor = ctx.sample.brakeZone ? 0.942 : 1.0;
  }

  // Aero: DRS, slipstream, dirty air, front wing damage
  let aeroFactor = 1.0 + ctx.trackEvolutionGripBonus;
  if (ctx.drsActive && !ctx.sample.isCorner) {
    aeroFactor += 0.045;
  } else if (ctx.hasSlipstream && !ctx.sample.isCorner) {
    aeroFactor += 0.015;
  }
  if (ctx.inDirtyAir && ctx.sample.isCorner) {
    aeroFactor -= 0.016;
  }
  if (car.frontWingDamaged) {
    aeroFactor -= ctx.sample.isCorner ? 0.055 : 0.025;
  }

  // ERS Overtake / Harvest
  let ersFactor = 1.0;
  if (car.ersMode === 'OVERTAKE' && car.ersMj > 0.05 && !ctx.sample.isCorner) {
    ersFactor = 1.022;
  } else if (car.ersMode === 'HARVEST' && !ctx.sample.isCorner) {
    ersFactor = 0.992;
  }

  // Low fuel limp mode
  const lowFuelMult = car.fuelKg <= 0.1 ? 0.72 : 1.0;

  return Math.max(8, base * teamFactor * fuelFactor * compoundFactor * driveFactor * aeroFactor * ersFactor * lowFuelMult);
}

export function updateCarConsumables(
  car: CarState,
  dt: number,
  distanceM: number,
  sample: TrackSample,
  trackWetness: number,
  trackTempC: number,
  trackTyreWearFactor: number,
  raceWearScale: number,
  teamTyreManagement: number,
  inDirtyAir: boolean,
  underControlLimit: boolean
): void {
  const spec = COMPOUND_SPECS[car.compound];
  const distKm = distanceM / 1000;

  // 1. Tyre temperature dynamics
  let targetTemp = 96;
  if (spec.isWet) {
    if (car.compound === 'INTER') {
      targetTemp = trackWetness < 15 ? 124 : trackWetness <= 65 ? 82 : 70;
    } else {
      targetTemp = trackWetness < 45 ? 116 : 74;
    }
  } else {
    targetTemp = 96 + (trackTempC - 32) * 0.25 - trackWetness * 0.35;
  }

  if (car.driveMode === 'PUSH') targetTemp += 11;
  if (car.driveMode === 'CONSERVE') targetTemp -= 5;
  if (car.driveMode === 'LIFT_COAST') targetTemp -= 10;
  if (inDirtyAir) targetTemp += 4.5;
  if (underControlLimit) targetTemp -= 14;

  // Warmup from cold out-lap (~72C) into operating window within ~0.5 lap
  const rate = car.tyreTempC < targetTemp ? 0.048 * spec.warmupRate : 0.036;
  car.tyreTempC = clamp(car.tyreTempC + (targetTemp - car.tyreTempC) * rate * dt * 2.2, 45, 138);

  // 2. Tyre wear
  let wearMult = DRIVE_WEAR_MULT[car.driveMode] * trackTyreWearFactor * raceWearScale * teamTyreManagement;
  if (sample.isCorner) wearMult *= 1.18;
  if (inDirtyAir && sample.isCorner) wearMult *= 1.12;
  if (underControlLimit) wearMult *= 0.28;

  // Wet tyre overheating wear on dry track
  if (car.compound === 'INTER' && trackWetness < 15) {
    wearMult *= 3.0;
  } else if (car.compound === 'WET' && trackWetness < 45) {
    wearMult *= 2.6;
  }
  if (car.tyreTempC > spec.optimalTempMax + 6) {
    wearMult *= 1.35;
  }

  const wearDelta = distKm * spec.baseWearPerKm * wearMult;
  car.tyreLife = clamp(car.tyreLife - wearDelta, 0, 100);

  // 3. Fuel consumption (~1.58 kg per ~5.8 km lap -> ~0.272 kg/km)
  const baseFuelKgPerKm = 0.272;
  const controlFuelMult = underControlLimit ? 0.45 : 1.0;
  const fuelBurn = distKm * baseFuelKgPerKm * DRIVE_FUEL_MULT[car.driveMode] * controlFuelMult;
  car.fuelKg = Math.max(0, car.fuelKg - fuelBurn);

  // 4. ERS Battery (4.0 MJ max)
  if (underControlLimit) {
    car.ersMj = clamp(car.ersMj + 0.04 * dt, 0, 4.0);
    return;
  }

  let ersRate = 0; // MJ/s
  if (car.ersMode === 'OVERTAKE') {
    ersRate = sample.isCorner ? 0.02 : -0.22;
  } else if (car.ersMode === 'HARVEST') {
    ersRate = sample.brakeZone ? 0.24 : 0.09;
  } else {
    ersRate = sample.brakeZone ? 0.14 : -0.025;
  }
  if (car.driveMode === 'LIFT_COAST' && sample.brakeZone) {
    ersRate += 0.16;
  }
  car.ersMj = clamp(car.ersMj + ersRate * dt, 0, 4.0);
  if (car.ersMj <= 0.01 && car.ersMode === 'OVERTAKE') {
    car.ersMode = 'NEUTRAL';
  }
}

export function getErsDisplayLabel(mode: ErsMode): string {
  switch (mode) {
    case 'HARVEST':
      return '回收';
    case 'NEUTRAL':
      return '均衡';
    case 'OVERTAKE':
      return '超车';
  }
}
