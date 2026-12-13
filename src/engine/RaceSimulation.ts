import type {
  CarState,
  DriveMode,
  ErsMode,
  GhostRejoinInfo,
  RaceConfig,
  RaceEvent,
  RaceLengthPreset,
  RedFlagCarDecision,
  ReleasePolicy,
  SimulationSnapshot,
  TrackData,
  TyreCompound,
} from './types';
import { TrackGeometry } from './TrackGeometry';
import { WeatherSystem } from './WeatherSystem';
import { computeTargetTrackSpeed, updateCarConsumables } from './CarPhysics';
import { computeGhostRejoin, enterPitLane, stepCarInPitLane } from './PitStopSystem';
import { RaceControl } from './RaceControl';
import { AIStrategist } from './AIStrategist';
import { DRIVERS, getTeamById } from './teams';
import { SeededRng, safeDivide } from './math';

export const FIXED_DT_SEC = 0.05;

export class RaceSimulation {
  readonly track: TrackGeometry;
  readonly config: RaceConfig;
  readonly totalLaps: number;
  readonly raceWearScale: number;
  readonly rng: SeededRng;

  readonly weather: WeatherSystem;
  readonly raceControl: RaceControl;
  readonly ai: AIStrategist;

  readonly cars: CarState[] = [];
  events: RaceEvent[] = [];

  raceTimeSec = 0;
  lightsOut = false;
  lightsTimerSec = 0;
  lightsStep = 0;
  paused = false;
  timeScale: 1 | 2 | 4 | 8 | 16 = 1;
  autoSlowdownNotice: string | null = null;
  private autoSlowdownClearSec = 0;

  private eventSeq = 0;
  private trackEvolutionBonus = 0;
  private randomIncidentCooldownSec = 95;
  private wetRedFlagCooldownUntilSec = 0;
  private aiWeatherCheckTimerSec = 0;
  private lap1StartFinishCrossedCount = 0;

  constructor(trackData: TrackData, config: RaceConfig, options?: { skipLightsCountdown?: boolean }) {
    this.track = new TrackGeometry(trackData);
    this.config = config;
    this.rng = new SeededRng(config.seed ?? 20260413);

    const { totalLaps, wearScale } = this.resolveRaceLength(trackData.laps, config.raceLength);
    this.totalLaps = totalLaps;
    this.raceWearScale = wearScale;

    this.weather = new WeatherSystem(config.weatherPreset, trackData.rainProbability, this.rng);
    this.raceControl = new RaceControl(this.track, this.rng, {
      onAutoSlowdown: (reason) => {
        if (this.timeScale > 1) {
          this.timeScale = 1;
        }
        this.autoSlowdownNotice = reason;
        this.autoSlowdownClearSec = this.raceTimeSec + 7.5;
      },
      emitEvent: (ev) => this.pushEvent(ev),
    });
    this.ai = new AIStrategist(this.track, this.rng, this.totalLaps, config.raceLength);

    if (options?.skipLightsCountdown) {
      this.lightsOut = true;
      this.lightsStep = 5;
    }

    this.initGrid();
  }

  private resolveRaceLength(
    fullLaps: number,
    preset: RaceLengthPreset
  ): { totalLaps: number; wearScale: number } {
    if (preset === 'HALF') {
      return { totalLaps: Math.max(12, Math.round(fullLaps * 0.5)), wearScale: 1.8 };
    }
    if (preset === 'SPRINT') {
      return { totalLaps: 15, wearScale: 1.0 };
    }
    return { totalLaps: fullLaps, wearScale: 1.0 };
  }

  private initGrid(): void {
    // Build starting order weighted by team base pace + slight grid variance
    const orderedDrivers = [...DRIVERS].sort((a, b) => {
      const ta = getTeamById(a.teamId).basePaceFactor;
      const tb = getTeamById(b.teamId).basePaceFactor;
      return ta + a.skillOffset * 0.008 - (tb + b.skillOffset * 0.008);
    });

    const L = this.track.data.lengthM;
    const fuelPerLap = (L / 1000) * 0.272;
    const baseFuelKg = this.totalLaps * fuelPerLap + 1.8;
    let playerSlotCounter: 0 | 1 = 0;

    for (let gridIdx = 0; gridIdx < orderedDrivers.length; gridIdx++) {
      const drv = orderedDrivers[gridIdx]!;
      const team = getTeamById(drv.teamId);
      const isPlayer = drv.teamId === this.config.playerTeamId;
      const carSlot: 0 | 1 | null = isPlayer ? playerSlotCounter : null;
      if (isPlayer && playerSlotCounter === 0) {
        playerSlotCounter = 1;
      }

      const startCompound: TyreCompound =
        isPlayer && carSlot !== null
          ? this.config.playerCars[carSlot].compound
          : this.ai.chooseStartingCompound(gridIdx, this.weather.trackWetness);

      const fuelOffsetLaps =
        isPlayer && carSlot !== null ? this.config.playerCars[carSlot].fuelOffsetLaps : 0;

      const backOffsetM = 12 + gridIdx * 8.0; // 2-column staggered, 8.0m longitudinal spacing
      const startS = this.track.wrapS(L - backOffsetM);
      const laneD = gridIdx % 2 === 0 ? -2.2 : 2.2;
      const sample = this.track.sampleAtS(startS);

      this.cars.push({
        id: drv.id,
        code: drv.code,
        name: drv.name,
        number: drv.number,
        teamId: drv.teamId,
        teamIndex: team.teamIndex,
        teamColor: team.color,
        isPlayer,
        carSlot,

        s: startS,
        prevS: startS,
        d: laneD,
        prevD: laneD,
        speedMs: 0,
        totalDistanceM: -backOffsetM,
        lap: 1,
        sector: sample.sector,
        miniSector: sample.miniSector,

        pitPhase: 'ON_TRACK',
        sPit: 0,
        prevSPit: 0,
        pitBoxTimerSec: 0,
        pitPenaltyHoldSec: 0,
        pitWaitSec: 0,
        pitOrderPending: false,
        requestedCompound: startCompound === 'HARD' ? 'MEDIUM' : 'HARD',
        releasePolicy: 'SAFE',
        pitStops: 0,
        pitStopDurationLastSec: 0,
        frontWingDamaged: false,
        redFlagParked: false,

        compound: startCompound,
        tyreLife: 100,
        tyreTempC: 86,
        stintLaps: 0,
        usedCompounds: [startCompound],
        usedWetTyre: startCompound === 'INTER' || startCompound === 'WET',
        stints: [{ compound: startCompound, startLap: 1, endLap: null }],

        fuelKg: Math.max(4, baseFuelKg + fuelOffsetLaps * fuelPerLap),
        ersMj: 3.6,
        driveMode: 'BALANCED',
        ersMode: 'NEUTRAL',

        position: gridIdx + 1,
        gapToLeaderSec: 0,
        intervalSec: 0,
        drsEnabled: false,
        drsArmedAtDetect: false,
        canOvertake: true,
        isBraking: false,
        dirtyAirActive: false,
        blueFlagActive: false,
        illegalOvertakeGiveback: null,

        penaltiesSec: 0,
        servedPenaltiesSec: 0,
        disqualified: false,
        retired: false,
        retireReason: null,
        finished: false,
        finishTimeSec: null,

        lapStartTimeSec: 0,
        lastLapTimeSec: null,
        bestLapTimeSec: null,
        lapTimes: [],
        positionHistory: [],
      });
    }
  }

  pushEvent(ev: Omit<RaceEvent, 'id' | 'timeSec'>): void {
    this.eventSeq += 1;
    this.events.unshift({
      ...ev,
      id: `ev-${this.eventSeq}`,
      timeSec: this.raceTimeSec,
    });
    if (this.events.length > 60) {
      this.events.length = 60;
    }
  }

  // -------------------------------------------------------------------------
  // Player & Debug Commands
  // -------------------------------------------------------------------------
  setTimeScale(scale: 1 | 2 | 4 | 8 | 16): void {
    this.timeScale = scale;
  }

  togglePause(): void {
    this.paused = !this.paused;
  }

  setCarDriveMode(carId: string, mode: DriveMode): void {
    const car = this.cars.find((c) => c.id === carId);
    if (car) car.driveMode = mode;
  }

  setCarErsMode(carId: string, mode: ErsMode): void {
    const car = this.cars.find((c) => c.id === carId);
    if (car) car.ersMode = mode;
  }

  setCarReleasePolicy(carId: string, policy: ReleasePolicy): void {
    const car = this.cars.find((c) => c.id === carId);
    if (car) car.releasePolicy = policy;
  }

  setCarPitOrder(carId: string, compound: TyreCompound, pending = true): void {
    const car = this.cars.find((c) => c.id === carId);
    if (!car || car.retired || car.finished) return;
    car.requestedCompound = compound;
    car.pitOrderPending = pending;
  }

  submitRedFlagPlan(playerDecisions: RedFlagCarDecision[]): void {
    if (this.raceControl.flag !== 'RED_FLAG') return;
    this.weather.settleAfterRedFlag(this.raceTimeSec);
    this.wetRedFlagCooldownUntilSec = this.raceTimeSec + 180;
    const leader = this.getLeader();
    const leaderLap = leader?.lap ?? 1;
    const aiDecisions = this.ai.buildRedFlagDecisions(
      this.cars,
      this.weather.trackWetness,
      leaderLap,
      this.weather.rainIntensity
    );
    this.raceControl.resumeFromRedFlag(
      this.cars,
      [...playerDecisions, ...aiDecisions],
      this.weather.trackWetness,
      leaderLap
    );
  }

  triggerDebugEvent(kind: 'YELLOW' | 'VSC' | 'SC' | 'RED_FLAG' | 'DOWNPOUR'): void {
    const leader = this.getLeader() ?? this.cars[0]!;
    if (kind === 'YELLOW') {
      const targetSector = (leader.miniSector + 3) % this.track.data.miniSectorCount;
      this.raceControl.triggerLocalYellow(targetSector, {
        doubleWaved: false,
        lap: leader.lap,
        reason: '调试触发局部黄旗，区段内禁止超车',
      });
    } else if (kind === 'VSC') {
      this.raceControl.triggerVSC(leader.lap, '调试触发虚拟安全车 (VSC)');
    } else if (kind === 'SC') {
      this.raceControl.triggerSC(leader.lap, leader, '调试触发实体安全车 (SC)');
    } else if (kind === 'RED_FLAG') {
      this.raceControl.triggerRedFlag(
        leader.lap,
        this.weather.trackWetness,
        '调试触发红旗中断，全员回维修区免费换胎'
      );
    } else if (kind === 'DOWNPOUR') {
      this.weather.triggerSuddenDownpour(this.raceTimeSec);
      this.pushEvent({
        lap: leader.lap,
        category: 'WEATHER',
        severity: 'warning',
        title: '突发强降雨！',
        detail: '赛道南侧降雨强度骤增，积水快速累积',
      });
    }
  }

  // -------------------------------------------------------------------------
  // Main Fixed-Timestep Simulation Step (dt = 0.05s)
  // -------------------------------------------------------------------------
  step(dt = FIXED_DT_SEC): void {
    if (this.paused) return;

    if (this.autoSlowdownNotice && this.raceTimeSec >= this.autoSlowdownClearSec) {
      this.autoSlowdownNotice = null;
    }

    // 1. Standing start 5-lights-out sequence (~2.2s)
    if (!this.lightsOut) {
      this.lightsTimerSec += dt;
      this.lightsStep = Math.min(5, Math.floor(this.lightsTimerSec / 0.4));
      if (this.lightsTimerSec >= 2.2) {
        this.lightsOut = true;
        this.lightsStep = 0;
        this.pushEvent({
          lap: 1,
          category: 'FIA',
          severity: 'info',
          title: 'LIGHTS OUT AND AWAY WE GO!',
          detail: `${this.track.data.shortName} 正赛发车！`,
        });
      }
      return;
    }

    // 2. Red flag suspension: park all surviving cars in pit lane, pause race clock
    if (this.raceControl.flag === 'RED_FLAG') {
      this.stepRedFlagParking(dt);
      return;
    }

    // Advance race clock
    this.raceTimeSec += dt;

    // 3. Weather & track evolution
    const activeOnTrack = this.cars.filter(
      (c) => !c.retired && !c.disqualified && c.pitPhase === 'ON_TRACK'
    ).length;
    this.weather.step(dt, this.raceTimeSec, activeOnTrack);

    if (this.weather.trackWetness < 12) {
      this.trackEvolutionBonus = Math.min(0.006, this.trackEvolutionBonus + 0.000003 * dt);
    } else {
      this.trackEvolutionBonus = Math.max(0, this.trackEvolutionBonus - 0.00002 * dt);
    }

    // Check extreme rain auto Red Flag (>= 85% wetness & active heavy rain, outside post-resume cooldown)
    if (
      this.weather.trackWetness >= 85 &&
      this.weather.rainIntensity >= 60 &&
      this.raceTimeSec >= this.wetRedFlagCooldownUntilSec &&
      this.raceControl.flag !== 'CHECKERED'
    ) {
      const leader = this.getLeader();
      this.raceControl.triggerRedFlag(
        leader?.lap ?? 1,
        this.weather.trackWetness,
        '赛道积水达到 ≥ 85% 极端危险阈值，赛会出示红旗'
      );
      return;
    }

    // Periodic mid-lap AI weather pit reaction so AI calls BOX before reaching pit entry
    this.aiWeatherCheckTimerSec += dt;
    if (this.aiWeatherCheckTimerSec >= 1.5 && this.raceControl.flag !== 'CHECKERED') {
      this.aiWeatherCheckTimerSec = 0;
      const weatherSnap = this.weather.getSnapshot(this.raceTimeSec);
      for (const car of this.cars) {
        this.ai.evaluateMidLapWeatherCall(car, weatherSnap);
      }
    }

    const leader = this.getLeader();

    // 4. Race Control step (yellows, VSC, SC)
    this.raceControl.step(
      dt,
      leader,
      this.cars,
      this.weather.trackWetness,
      this.totalLaps,
      this.config.raceLength
    );

    // 5. Optional natural race incidents (aquaplaning on dry tyres in wet, mechanical/crash)
    this.maybeTriggerNaturalIncident(dt, leader);

    // 6. Update cars in pit lane first, then on-track cars sorted front-to-back
    for (const car of this.cars) {
      if (car.retired || car.finished) continue;
      if (car.pitPhase !== 'ON_TRACK') {
        stepCarInPitLane(car, {
          dt,
          raceTimeSec: this.raceTimeSec,
          track: this.track,
          allCars: this.cars,
          flag: this.raceControl.flag,
          rng: this.rng,
          emitEvent: (ev) => this.pushEvent(ev),
        });
      }
    }

    const onTrackCars = this.cars
      .filter((c) => !c.retired && !c.finished && c.pitPhase === 'ON_TRACK')
      .sort((a, b) => b.totalDistanceM - a.totalDistanceM);

    const L = this.track.data.lengthM;

    for (let idx = 0; idx < onTrackCars.length; idx++) {
      const car = onTrackCars[idx]!;
      const aheadCar = idx > 0 ? onTrackCars[idx - 1]! : null;
      this.stepCarOnTrack(car, aheadCar, leader, dt, L);
    }

    // 7. Update classification, gaps, and check Checkered Flag
    this.updateClassification(L);
  }

  private stepRedFlagParking(dt: number): void {
    for (const car of this.cars) {
      if (car.retired || car.disqualified || car.redFlagParked) continue;
      car.pitOrderPending = false;
      car.prevS = car.s;
      car.prevD = car.d;
      car.speedMs = Math.max(0, car.speedMs - 22 * dt);
      if (car.speedMs <= 2 || car.pitPhase !== 'ON_TRACK') {
        car.speedMs = 0;
        car.redFlagParked = true;
        const box = this.track.data.pitSpline.pitBoxes.find((b) => b.teamIndex === car.teamIndex);
        car.pitPhase = 'PIT_BOX';
        car.sPit = (box?.sPit ?? 140) - (car.carSlot === 1 ? 7 : 0);
        car.prevSPit = car.sPit;
        car.d = this.track.data.pitSpline.boxOffsetM;
        car.prevD = car.d;
      }
    }
  }

  private stepCarOnTrack(
    car: CarState,
    aheadCar: CarState | null,
    leader: CarState | undefined,
    dt: number,
    L: number
  ): void {
    car.prevS = car.s;
    car.prevD = car.d;

    const sample = this.track.sampleAtS(car.s);
    car.sector = sample.sector;
    car.miniSector = sample.miniSector;

    const team = getTeamById(car.teamId);
    const drv = DRIVERS.find((d) => d.id === car.id)!;

    // Proximity to car ahead on same lap/track
    let gapDistM = Infinity;
    let gapSec = Infinity;
    let isLappedAhead = false;
    if (aheadCar) {
      gapDistM = this.track.forwardDistance(car.s, aheadCar.s);
      if (gapDistM > L * 0.65) gapDistM = Infinity;
      gapSec = safeDivide(gapDistM, Math.max(car.speedMs, 20), Infinity);
      isLappedAhead = aheadCar.totalDistanceM < car.totalDistanceM - L * 0.55;
    }

    // Also detect if *we* are a lapped car being caught from behind by a lead car (Blue Flag)
    car.blueFlagActive = false;
    if (leader && car.id !== leader.id) {
      for (const chaser of this.cars) {
        if (chaser.id === car.id || chaser.retired || chaser.pitPhase !== 'ON_TRACK') continue;
        if (chaser.totalDistanceM < car.totalDistanceM + L * 0.55) continue;
        const dBehind = this.track.forwardDistance(chaser.s, car.s);
        const secBehind = safeDivide(dBehind, Math.max(chaser.speedMs, 25), Infinity);
        if (dBehind > 0 && dBehind < 95 && secBehind < 1.2) {
          car.blueFlagActive = true;
          break;
        }
      }
    }

    // Dirty air & slipstream
    const inDirtyAir = gapSec < 1.2 && !isLappedAhead;
    const hasSlipstream = gapSec < 1.4 && gapSec > 0.15;
    car.dirtyAirActive = inDirtyAir && sample.isCorner;

    // DRS Detection Point check + FIA Wet / Lap1 / SC Restart locks
    const drsGloballyAllowed =
      car.lap >= 2 &&
      !this.weather.getSnapshot(this.raceTimeSec).drsWetDisabled &&
      this.raceControl.flag === 'GREEN' &&
      car.lap > this.raceControl.drsRestartLockLap;

    if (drsGloballyAllowed) {
      for (const zone of this.track.data.drsZones) {
        const distPastDetect = this.track.forwardDistance(zone.detectS, car.s);
        if (distPastDetect >= 0 && distPastDetect < 25) {
          car.drsArmedAtDetect = gapSec <= 1.0 && !isLappedAhead;
        }
      }
    } else {
      car.drsArmedAtDetect = false;
    }

    const sectorYellow = this.raceControl.isMiniSectorYellow(sample.miniSector);
    const drsActive =
      drsGloballyAllowed &&
      sample.drsZoneIndex >= 0 &&
      car.drsArmedAtDetect &&
      !sectorYellow.doubleWaved;
    car.drsEnabled = drsActive;

    // Compute desired speed from physics model
    let targetSpeed = computeTargetTrackSpeed(car, {
      sample,
      trackWetness: this.weather.trackWetness,
      trackTempC: this.weather.trackTempC,
      targetDryLapSec: this.track.data.targetDryLapSec,
      trackEvolutionGripBonus: this.trackEvolutionBonus,
      teamPaceFactor: team.basePaceFactor,
      driverSkillOffsetSec: drv.skillOffset,
      driverWetSkill: drv.wetSkill,
      inDirtyAir,
      hasSlipstream,
      drsActive,
    });

    // Apply FIA Flag Speed Caps & Blue Flag Yield
    let underControlLimit = false;
    const flag = this.raceControl.flag;
    if (flag === 'VSC') {
      targetSpeed = Math.min(targetSpeed, sample.baseSpeedMs * 0.60);
      underControlLimit = true;
    } else if (flag === 'SC') {
      const distToSc = this.track.forwardDistance(car.s, this.raceControl.scCarS);
      if (car.position === 1) {
        // Leader bunches up behind Safety Car (~55-80m behind SC)
        if (distToSc < 55) targetSpeed = Math.min(targetSpeed, this.raceControl.scCarSpeedMs * 0.85);
        else if (distToSc > 130 && distToSc < L * 0.65)
          targetSpeed = Math.min(targetSpeed, this.raceControl.scCarSpeedMs * 1.25);
        else targetSpeed = Math.min(targetSpeed, this.raceControl.scCarSpeedMs);
      } else {
        targetSpeed = Math.min(targetSpeed, sample.baseSpeedMs * 0.64);
      }
      underControlLimit = true;
    } else if (sectorYellow.doubleWaved) {
      targetSpeed *= 0.82; // -18% mandatory Double Yellow slowdown
      underControlLimit = true;
    }

    if (car.blueFlagActive) {
      targetSpeed *= 0.86;
    }

    // Determine Overtake Permission (Hard FIA Yellow / VSC / SC / Pre-line lock)
    const preLineRestartLock =
      flag === 'GREEN' &&
      car.lap === this.raceControl.drsRestartLockLap &&
      car.s > L * 0.65;

    let aheadYellow = false;
    if (aheadCar) {
      aheadYellow = this.raceControl.isMiniSectorYellow(aheadCar.miniSector).yellow;
    }

    car.canOvertake =
      !sectorYellow.yellow &&
      !aheadYellow &&
      flag !== 'VSC' &&
      flag !== 'SC' &&
      !preLineRestartLock;

    // Longitudinal acceleration / braking dynamics
    const prevSpeed = car.speedMs;
    const maxAccel = flag === 'SC' || flag === 'VSC' ? 12 : 20.0;
    const maxDecel = 45.0;
    if (targetSpeed > car.speedMs) {
      car.speedMs = Math.min(targetSpeed, car.speedMs + maxAccel * dt);
    } else {
      car.speedMs = Math.max(targetSpeed, car.speedMs - maxDecel * dt);
    }
    car.isBraking = car.speedMs < prevSpeed - 0.35;

    // Car-to-car interaction / Overtake state machine / No-overtake clamp
    let targetD = 0;
    if (car.blueFlagActive) {
      targetD = 3.4;
    } else if (aheadCar && !aheadCar.retired && gapDistM < 22) {
      const aheadBlocked = !car.canOvertake;
      const overtakeThreshold =
        1.5 + this.track.data.overtakeDifficulty * 5.0 - (drsActive ? 3.2 : 0) - (car.ersMode === 'OVERTAKE' ? 1.8 : 0);
      const speedAdvantageMs = car.speedMs - aheadCar.speedMs;

      if (aheadBlocked) {
        // Hard clamp strictly behind ahead car (never pass under yellow/VSC/SC)
        const minFollowGapM = flag === 'SC' ? 10.5 : 8.5;
        if (gapDistM < minFollowGapM) {
          car.speedMs = Math.min(car.speedMs, aheadCar.speedMs);
        }
        targetD = 0;
      } else if (aheadCar.blueFlagActive || speedAdvantageMs > overtakeThreshold) {
        // Passing move: shift laterally cleanly past ahead car
        targetD = aheadCar.d >= 0 ? -2.8 : 2.8;
      } else {
        // Blocked in dirty air: cannot pass yet
        if (gapDistM < 9.0) {
          car.speedMs = Math.min(car.speedMs, aheadCar.speedMs + 0.15);
        }
        targetD = gapDistM < 14 ? (car.teamIndex % 2 === 0 ? -0.9 : 0.9) : 0;
      }
    }

    // Smooth lateral transition
    car.d += (targetD - car.d) * Math.min(1, 5.5 * dt);

    // Advance position
    const stepDist = Math.max(0, car.speedMs * dt);
    const prevTotalDist = car.totalDistanceM;
    car.totalDistanceM += stepDist;

    // Hard no-overtake positional invariant under Yellow / VSC / SC against same-lap car ahead
    if (!car.canOvertake && aheadCar && !aheadCar.retired && !isLappedAhead) {
      const maxAllowedTotal = aheadCar.totalDistanceM - 6.5;
      if (car.totalDistanceM > maxAllowedTotal) {
        car.totalDistanceM = maxAllowedTotal;
        car.speedMs = Math.min(car.speedMs, aheadCar.speedMs);
      }
    }

    car.s = this.track.wrapS(car.totalDistanceM);

    // Update consumables
    updateCarConsumables(
      car,
      dt,
      stepDist,
      sample,
      this.weather.trackWetness,
      this.weather.trackTempC,
      this.track.data.tyreWearFactor,
      this.raceWearScale,
      team.tyreManagement,
      inDirtyAir,
      underControlLimit
    );

    // Pit entry trigger when crossing pitEntryS
    if (car.pitOrderPending && car.totalDistanceM > 150) {
      const entryS = this.track.data.pitSpline.pitEntryS;
      const crossedEntry =
        car.prevS <= car.s
          ? car.prevS <= entryS && car.s >= entryS
          : car.prevS <= entryS || car.s >= entryS;
      if (crossedEntry) {
        enterPitLane(car, this.track);
        return;
      }
    }

    // Lap completion check (only after totalDistanceM >= L so grid launch crossing s=0 doesn't double-count)
    const completedLaps = Math.floor(Math.max(0, car.totalDistanceM) / L);
    if (prevTotalDist >= 0 && completedLaps >= car.lap) {
      this.handleLapCompletion(car, completedLaps, L);
    }
  }

  private handleLapCompletion(car: CarState, completedLaps: number, L: number): void {
    const lapTime = this.raceTimeSec - car.lapStartTimeSec;
    if (lapTime > 30) {
      car.lastLapTimeSec = lapTime;
      car.lapTimes.push(lapTime);
      if (car.bestLapTimeSec === null || lapTime < car.bestLapTimeSec) {
        car.bestLapTimeSec = lapTime;
      }
    }
    car.lapStartTimeSec = this.raceTimeSec;
    car.positionHistory.push(car.position);

    // Check illegal yellow overtake giveback deadline
    if (car.illegalOvertakeGiveback && car.lap >= car.illegalOvertakeGiveback.deadlineLap) {
      car.penaltiesSec += 5;
      car.illegalOvertakeGiveback = null;
      this.pushEvent({
        lap: car.lap,
        category: 'PENALTY',
        severity: 'critical',
        title: `${car.code} 黄旗违例未让位 (+5s)`,
        detail: '未在一圈内让回位置，赛会追加 +5s 罚时',
      });
    }

    // Checkered flag condition: leader completes totalLaps, or flag is already CHECKERED
    if (
      (car.position === 1 && completedLaps >= this.totalLaps) ||
      this.raceControl.flag === 'CHECKERED'
    ) {
      if (this.raceControl.flag !== 'CHECKERED') {
        this.raceControl.flag = 'CHECKERED';
        this.pushEvent({
          lap: this.totalLaps,
          category: 'FIA',
          severity: 'info',
          title: 'CHECKERED FLAG · 方格旗挥动！',
          detail: `${car.code} 率先冲过终点线！`,
        });
      }
      this.finalizeCarFinish(car);
      return;
    }

    car.lap = completedLaps + 1;
    car.stintLaps += 1;

    // Trigger AI strategy check once per lap
    this.ai.evaluateCarLapDecision(
      car,
      this.cars,
      this.weather.getSnapshot(this.raceTimeSec),
      this.raceControl.flag
    );
    void L;
  }

  private finalizeCarFinish(car: CarState): void {
    car.finished = true;
    car.finishTimeSec = this.raceTimeSec;
    const currentStint = car.stints[car.stints.length - 1];
    if (currentStint) currentStint.endLap = car.lap;

    // Mandatory 2-compound dry rule check (exempted for SPRINT or if wet tyres were used)
    if (
      this.config.raceLength !== 'SPRINT' &&
      !car.usedWetTyre &&
      car.usedCompounds.length < 2
    ) {
      car.disqualified = true;
      this.pushEvent({
        lap: car.lap,
        category: 'PENALTY',
        severity: 'critical',
        title: `${car.code} DSQ · 违背干地双配方规则`,
        detail: '全场干地未更换至少两种配方轮胎，取消本场成绩',
      });
    }
  }

  private maybeTriggerNaturalIncident(dt: number, leader: CarState | undefined): void {
    if (!leader || this.raceControl.flag === 'RED_FLAG' || this.raceControl.flag === 'CHECKERED') {
      return;
    }

    // Aquaplaning risk if dry tyres used at >35% wetness
    if (this.weather.trackWetness > 36) {
      for (const car of this.cars) {
        if (car.retired || car.pitPhase !== 'ON_TRACK') continue;
        const isDry = car.compound === 'SOFT' || car.compound === 'MEDIUM' || car.compound === 'HARD';
        if (isDry && this.rng.next() < 0.0028 * dt * 20) {
          this.raceControl.triggerLocalYellow(car.miniSector, {
            doubleWaved: true,
            incidentCarId: car.id,
            lap: car.lap,
            reason: `${car.code} 干胎湿地水滑冲出赛道，引发双黄旗`,
          });
          car.speedMs = 12;
          car.frontWingDamaged = true;
          car.tyreLife = Math.max(5, car.tyreLife - 12);
          return;
        }
      }
    }

    this.randomIncidentCooldownSec -= dt;
    if (this.randomIncidentCooldownSec > 0 || leader.lap < 3) return;
    this.randomIncidentCooldownSec = this.rng.range(110, 210);

    const roll = this.rng.next();
    const scChance = this.track.data.scProbability * 0.18;
    if (roll < scChance && this.raceControl.flag === 'GREEN') {
      // Pick a backmarker AI car to retire safely into barrier
      const victim = this.cars.find((c) => !c.isPlayer && !c.retired && c.position >= 12);
      if (victim) {
        victim.retired = true;
        victim.retireReason = '碰撞护墙退赛';
        victim.speedMs = 0;
        if (this.rng.next() < 0.55) {
          this.raceControl.triggerSC(leader.lap, leader, `${victim.code} 撞墙退赛，赛会出动安全车`);
        } else {
          this.raceControl.triggerVSC(leader.lap, `${victim.code} 停靠缓冲区，启用 VSC 清理`);
        }
      }
    }
  }

  private updateClassification(L: number): void {
    const activeSorted = [...this.cars].sort((a, b) => {
      if (a.disqualified !== b.disqualified) return a.disqualified ? 1 : -1;
      if (a.retired !== b.retired) return a.retired ? 1 : -1;
      if (a.finished && b.finished) {
        const ta = (a.finishTimeSec ?? 0) + a.penaltiesSec;
        const tb = (b.finishTimeSec ?? 0) + b.penaltiesSec;
        return ta - tb;
      }
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      return b.totalDistanceM - a.totalDistanceM;
    });

    const leader = activeSorted[0];
    const avgRefSpeed = L / this.track.data.targetDryLapSec;

    for (let i = 0; i < activeSorted.length; i++) {
      const car = activeSorted[i]!;
      car.position = i + 1;
      if (!leader || i === 0 || car.retired || car.disqualified) {
        car.gapToLeaderSec = 0;
        car.intervalSec = 0;
        continue;
      }

      if (car.finished && leader.finished) {
        car.gapToLeaderSec =
          (car.finishTimeSec ?? 0) + car.penaltiesSec - ((leader.finishTimeSec ?? 0) + leader.penaltiesSec);
        const prev = activeSorted[i - 1]!;
        car.intervalSec = prev.finished
          ? (car.finishTimeSec ?? 0) + car.penaltiesSec - ((prev.finishTimeSec ?? 0) + prev.penaltiesSec)
          : 0;
      } else {
        const distBehindLeader = Math.max(0, leader.totalDistanceM - car.totalDistanceM);
        car.gapToLeaderSec = safeDivide(distBehindLeader, avgRefSpeed, 0);
        const prev = activeSorted[i - 1]!;
        const distBehindPrev = Math.max(0, prev.totalDistanceM - car.totalDistanceM);
        car.intervalSec = safeDivide(distBehindPrev, avgRefSpeed, 0);
      }
    }

    void this.lap1StartFinishCrossedCount;
  }

  getLeader(): CarState | undefined {
    let best: CarState | undefined;
    for (const c of this.cars) {
      if (c.retired || c.disqualified) continue;
      if (!best || c.totalDistanceM > best.totalDistanceM) {
        best = c;
      }
    }
    return best;
  }

  getGhostRejoins(): GhostRejoinInfo[] {
    const ghosts: GhostRejoinInfo[] = [];
    for (const car of this.cars) {
      if (car.isPlayer && !car.retired && !car.finished && car.pitPhase === 'ON_TRACK') {
        ghosts.push(computeGhostRejoin(car, this.cars, this.track, this.raceControl.flag));
      }
    }
    return ghosts;
  }

  getSnapshot(): SimulationSnapshot {
    const sortedCars = [...this.cars].sort((a, b) => a.position - b.position);
    const leader = sortedCars[0];
    const allFinished = this.cars
      .filter((c) => !c.retired && !c.disqualified)
      .every((c) => c.finished);

    return {
      trackId: this.track.data.id,
      trackName: this.track.data.name,
      trackShortName: this.track.data.shortName,
      lengthM: this.track.data.lengthM,
      totalLaps: this.totalLaps,
      currentLap: Math.min(this.totalLaps, leader?.lap ?? 1),
      raceTimeSec: this.raceTimeSec,
      lightsOut: this.lightsOut,
      lightsStep: this.lightsStep,
      paused: this.paused,
      timeScale: this.timeScale,
      autoSlowdownNotice: this.autoSlowdownNotice,
      raceLength: this.config.raceLength,
      playerTeamId: this.config.playerTeamId,
      cars: sortedCars.map((c) => ({
        ...c,
        usedCompounds: [...c.usedCompounds],
        stints: c.stints.map((st) => ({ ...st })),
        lapTimes: [...c.lapTimes],
        positionHistory: [...c.positionHistory],
      })),
      weather: this.weather.getSnapshot(this.raceTimeSec),
      raceControl: this.raceControl.getSnapshot(),
      events: this.events.slice(0, 20),
      ghostRejoins: this.getGhostRejoins(),
      isFinished: allFinished && this.raceControl.flag === 'CHECKERED',
    };
  }
}
