export type TyreCompound = 'SOFT' | 'MEDIUM' | 'HARD' | 'INTER' | 'WET';

export type DriveMode = 'PUSH' | 'BALANCED' | 'CONSERVE' | 'LIFT_COAST';

export type ErsMode = 'HARVEST' | 'NEUTRAL' | 'OVERTAKE';

export type ReleasePolicy = 'SAFE' | 'AGGRESSIVE';

export type PitPhase =
  | 'ON_TRACK'
  | 'PIT_ENTRY'
  | 'PIT_LANE_IN'
  | 'PIT_BOX'
  | 'PIT_RELEASE_WAIT'
  | 'PIT_LANE_OUT'
  | 'PIT_EXIT';

export type FlagState =
  | 'GREEN'
  | 'YELLOW'
  | 'DOUBLE_YELLOW'
  | 'VSC'
  | 'SC'
  | 'RED_FLAG'
  | 'CHECKERED';

export type WeatherPreset = 'DRY' | 'DYNAMIC' | 'SHOWER' | 'HEAVY_RAIN';

export type RaceLengthPreset = 'FULL' | 'HALF' | 'SPRINT';

export interface DrsZoneDef {
  name: string;
  detectS: number;
  startS: number;
  endS: number;
}

export interface OverpassDef {
  lowerS: number;
  upperS: number;
  halfWindowM: number;
}

export interface CornerDef {
  id: number;
  name: string;
  s: number;
  x: number;
  y: number;
  radiusM: number;
}

export interface PitBoxDef {
  teamIndex: number;
  sPit: number;
  x: number;
  y: number;
}

export interface TrackData {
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
  scProbability: number;
  redFlagProbability: number;
  tags: string[];
  sampleCount: number;
  ds: number;
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  };
  sectorSplits: [number, number];
  miniSectorCount: number;
  drsZones: DrsZoneDef[];
  overpass: OverpassDef | null;
  corners: CornerDef[];
  mainSpline: {
    x: number[];
    y: number[];
    tx: number[];
    ty: number[];
    nx: number[];
    ny: number[];
    kappa: number[];
    isCorner: number[];
    brakeZone: number[];
  };
  pitSpline: {
    pitEntryS: number;
    pitExitS: number;
    pitLengthM: number;
    pitLimitStartSp: number;
    pitLimitEndSp: number;
    boxOffsetM: number;
    lateralSign: number;
    pitX: number[];
    pitY: number[];
    pitNx: number[];
    pitNy: number[];
    pitBoxes: PitBoxDef[];
  };
  sourceMeta: {
    svgFile: string;
    svgUrl: string;
    mainPathId: string;
    sha256: string;
    rawSubpathPoints: number;
    resampledArcLengthM: number;
    arcLengthErrorPct: number;
  };
}

export interface TeamDef {
  id: string;
  name: string;
  shortName: string;
  color: string;
  teamIndex: number;
  basePaceFactor: number; // ~0.992 (fastest) .. 1.012 (backmarker)
  tyreManagement: number; // ~0.92 (gentle) .. 1.08 (hard on tyres)
  pitCrewMeanSec: number; // ~2.25 .. 2.75
}

export interface DriverDef {
  id: string;
  code: string;
  name: string;
  number: number;
  teamId: string;
  skillOffset: number; // seconds per lap equivalent (~ -0.15 .. +0.20)
  wetSkill: number; // 0.96 .. 1.03
  racecraft: number; // 0.85 .. 1.15
}

export interface StintRecord {
  compound: TyreCompound;
  startLap: number;
  endLap: number | null;
}

export interface CarState {
  id: string;
  code: string;
  name: string;
  number: number;
  teamId: string;
  teamIndex: number;
  teamColor: string;
  isPlayer: boolean;
  carSlot: 0 | 1 | null;

  // Spatial state
  s: number; // arc length along main spline [0, lengthM)
  prevS: number;
  d: number; // lateral offset (m)
  prevD: number;
  speedMs: number;
  totalDistanceM: number;
  lap: number; // 1-based current lap
  sector: 1 | 2 | 3;
  miniSector: number;

  // Pit state
  pitPhase: PitPhase;
  sPit: number;
  prevSPit: number;
  pitBoxTimerSec: number;
  pitPenaltyHoldSec: number;
  pitWaitSec: number;
  pitOrderPending: boolean;
  requestedCompound: TyreCompound;
  releasePolicy: ReleasePolicy;
  pitStops: number;
  pitStopDurationLastSec: number;
  frontWingDamaged: boolean;
  redFlagParked: boolean;

  // Tyre, fuel, ERS & driving
  compound: TyreCompound;
  tyreLife: number; // 0..100
  tyreTempC: number;
  stintLaps: number;
  usedCompounds: TyreCompound[];
  usedWetTyre: boolean;
  stints: StintRecord[];

  fuelKg: number;
  ersMj: number; // 0..4.0
  driveMode: DriveMode;
  ersMode: ErsMode;

  // Race state & FIA rules
  position: number;
  gapToLeaderSec: number;
  intervalSec: number;
  drsEnabled: boolean;
  drsArmedAtDetect: boolean;
  canOvertake: boolean;
  isBraking: boolean;
  dirtyAirActive: boolean;
  blueFlagActive: boolean;
  illegalOvertakeGiveback: { targetCarId: string; deadlineLap: number } | null;

  penaltiesSec: number; // unserved time penalties
  servedPenaltiesSec: number;
  disqualified: boolean;
  retired: boolean;
  retireReason: string | null;
  finished: boolean;
  finishTimeSec: number | null;

  // Timing
  lapStartTimeSec: number;
  lastLapTimeSec: number | null;
  bestLapTimeSec: number | null;
  lapTimes: number[];
  positionHistory: number[];
}

export interface ForecastBucket {
  minuteOffset: number;
  expectedRain: number;
  minRain: number;
  maxRain: number;
}

export interface WeatherState {
  preset: WeatherPreset;
  rainIntensity: number; // 0..100
  trackWetness: number; // 0..100
  airTempC: number;
  trackTempC: number;
  drsWetDisabled: boolean;
  forecast15Min: ForecastBucket[];
  headline: string;
}

export interface YellowSectorState {
  miniSector: number;
  doubleWaved: boolean;
  incidentCarId: string | null;
  remainingSec: number;
}

export interface RaceControlState {
  flag: FlagState;
  yellowSectors: YellowSectorState[];
  vscSubState: 'NONE' | 'ACTIVE' | 'ENDING';
  scLapsRemaining: number;
  scInThisLap: boolean;
  scUnlapDone: boolean;
  scCarS: number;
  scCarSpeedMs: number;
  drsRestartLockLap: number;
  redFlagReason: string | null;
  redFlagAwaitingResume: boolean;
  redFlagPendingRestartType: 'STANDING' | 'ROLLING' | null;
  twoCompoundWarningIssued: boolean;
}

export interface RaceEvent {
  id: string;
  timeSec: number;
  lap: number;
  category: 'FIA' | 'PIT' | 'WEATHER' | 'RADIO' | 'PENALTY';
  severity: 'info' | 'warning' | 'critical';
  title: string;
  detail: string;
}

export interface GhostRejoinInfo {
  carId: string;
  projectedS: number;
  projectedPos: number;
  estimatedPitLossSec: number;
}

export interface RedFlagCarDecision {
  carId: string;
  compound: TyreCompound;
  driveMode: DriveMode;
  releasePolicy: ReleasePolicy;
}

export interface PlayerCarStartConfig {
  compound: TyreCompound;
  fuelOffsetLaps: number; // -2..+2
}

export interface RaceConfig {
  trackId: string;
  playerTeamId: string;
  raceLength: RaceLengthPreset;
  weatherPreset: WeatherPreset;
  playerCars: [PlayerCarStartConfig, PlayerCarStartConfig];
  seed?: number;
}

export interface SimulationSnapshot {
  trackId: string;
  trackName: string;
  trackShortName: string;
  lengthM: number;
  totalLaps: number;
  currentLap: number;
  raceTimeSec: number;
  lightsOut: boolean;
  lightsStep: number; // 0..5 before start
  paused: boolean;
  timeScale: 1 | 2 | 4 | 8 | 16;
  autoSlowdownNotice: string | null;
  raceLength: RaceLengthPreset;
  playerTeamId: string;
  cars: CarState[];
  weather: WeatherState;
  raceControl: RaceControlState;
  events: RaceEvent[];
  ghostRejoins: GhostRejoinInfo[];
  isFinished: boolean;
}
