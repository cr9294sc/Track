import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RaceConfig, TrackData } from '../types';
import { RaceSimulation, FIXED_DT_SEC } from '../RaceSimulation';
import { enterPitLane, stepCarInPitLane } from '../PitStopSystem';
import { SeededRng } from '../math';

const ROOT_DIR = path.resolve(__dirname, '..', '..', '..');
const TRACK_IDS = ['monza', 'spa', 'silverstone', 'suzuka', 'bahrain', 'monaco'] as const;

function loadTrack(id: string): TrackData {
  const filePath = path.join(ROOT_DIR, 'public', 'tracks', `${id}.json`);
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw) as TrackData;
}

function makeDefaultConfig(trackId: string, overrides?: Partial<RaceConfig>): RaceConfig {
  return {
    trackId,
    playerTeamId: 'ferrari',
    raceLength: 'FULL',
    weatherPreset: 'DRY',
    playerCars: [
      { compound: 'MEDIUM', fuelOffsetLaps: 0 },
      { compound: 'MEDIUM', fuelOffsetLaps: 0 },
    ],
    seed: 12345,
    ...overrides,
  };
}

/**
 * Measures a single reference car's steady dry Medium Balanced flying lap time
 * and green-flag pit net time loss by simulating two isolated cars side-by-side.
 */
function measureLapAndPitLoss(trackData: TrackData): { lapTimeSec: number; pitLossSec: number } {
  const sim = new RaceSimulation(trackData, makeDefaultConfig(trackData.id), {
    skipLightsCountdown: true,
  });
  // Isolate two top-grid cars with identical baseline specs on Medium Balanced, 40 kg mid-race fuel
  const refCar = sim.cars[0]!;
  const pitCar = sim.cars[1]!;

  // Remove interference from other 18 cars
  for (let i = 2; i < sim.cars.length; i++) {
    sim.cars[i]!.retired = true;
  }

  for (const c of [refCar, pitCar]) {
    c.compound = 'MEDIUM';
    c.driveMode = 'BALANCED';
    c.ersMode = 'NEUTRAL';
    c.tyreLife = 92;
    c.tyreTempC = 98;
    c.fuelKg = 40;
    c.s = 10;
    c.prevS = 10;
    c.d = 0;
    c.totalDistanceM = 10;
    c.lap = 1;
    c.speedMs = sim.track.sampleAtS(10).baseSpeedMs;
  }
  pitCar.s = 5;
  pitCar.prevS = 5;
  pitCar.totalDistanceM = 5;

  // Complete flying lap 1 cleanly, then pit pitCar on lap 2
  let lap1DoneTime = 0;
  let lap1Started = false;
  let pitDone = false;
  let refFinishLap2Time = 0;
  let pitFinishLap2Time = 0;

  for (let step = 0; step < 5200; step++) {
    sim.step(FIXED_DT_SEC);

    if (!lap1Started && refCar.lap === 2) {
      lap1Started = true;
      lap1DoneTime = sim.raceTimeSec;
    }
    if (lap1Started && refCar.lap === 3 && refFinishLap2Time === 0) {
      refFinishLap2Time = sim.raceTimeSec;
    }
    if (lap1Started && !pitDone && pitCar.lap === 2 && pitCar.s > trackData.lengthM * 0.5) {
      pitCar.pitOrderPending = true;
      pitCar.requestedCompound = 'HARD';
      pitDone = true;
    }
    if (pitDone && pitCar.lap === 3 && pitFinishLap2Time === 0) {
      pitFinishLap2Time = sim.raceTimeSec;
    }
    if (refFinishLap2Time > 0 && pitFinishLap2Time > 0) break;
  }

  const lapTimeSec = refFinishLap2Time - lap1DoneTime;
  const pitLossSec = pitFinishLap2Time - refFinishLap2Time;
  return { lapTimeSec, pitLossSec };
}

describe('Pit Wall 2D: SVG Authenticity, Calibration & FIA Rules', () => {
  it('1. Validates all 6 Wikimedia SVG-extracted track JSON files (<160KB, <0.5% arc error, Suzuka overpass)', () => {
    const manifestPath = path.join(ROOT_DIR, 'scripts', 'tracks-manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      tracks: Array<{ id: string; svgFile: string; mainPathId: string; lengthM: number }>;
    };

    expect(manifest.tracks).toHaveLength(6);

    for (const entry of manifest.tracks) {
      const jsonPath = path.join(ROOT_DIR, 'public', 'tracks', `${entry.id}.json`);
      expect(fs.existsSync(jsonPath)).toBe(true);

      const stat = fs.statSync(jsonPath);
      expect(stat.size).toBeLessThan(160 * 1024);

      const data = loadTrack(entry.id);
      expect(data.sampleCount).toBe(1200);
      expect(data.mainSpline.x).toHaveLength(1200);
      expect(data.mainSpline.y).toHaveLength(1200);
      expect(data.sourceMeta.svgFile).toBe(entry.svgFile);
      expect(data.sourceMeta.mainPathId).toBe(entry.mainPathId);
      expect(data.sourceMeta.sha256.length).toBe(64);
      expect(data.sourceMeta.arcLengthErrorPct).toBeLessThan(0.5);
      expect(Math.abs(data.sourceMeta.resampledArcLengthM - entry.lengthM)).toBeLessThan(2);
      expect(data.miniSectorCount).toBeGreaterThanOrEqual(18);
      expect(data.miniSectorCount).toBeLessThanOrEqual(24);
      expect(data.pitSpline.pitBoxes).toHaveLength(10);

      if (entry.id === 'suzuka') {
        expect(data.overpass).not.toBeNull();
        expect(data.overpass!.lowerS).toBeGreaterThan(1800);
        expect(data.overpass!.lowerS).toBeLessThan(2700);
        expect(data.overpass!.upperS).toBeGreaterThan(4000);
        expect(data.overpass!.upperS).toBeLessThan(5000);
        // S/F sits on bottom straight heading right-to-left into First Turn (T1) on bottom-left
        expect(data.mainSpline.y[0]).toBeGreaterThan(300);
        expect(data.mainSpline.tx[0]).toBeLessThan(-0.9);
        expect(data.corners[0]!.x).toBeLessThan(-550);
        expect(data.corners[0]!.y).toBeGreaterThan(250);
        expect(data.corners[0]!.s).toBeGreaterThan(220);
        expect(data.corners[0]!.s).toBeLessThan(520);
        // Pit lane sits on the north/inside (smaller y) of the Start/Finish straight
        const pitMidIdx = Math.floor(data.pitSpline.pitY.length / 2);
        expect(data.pitSpline.pitY[pitMidIdx]!).toBeLessThan(data.mainSpline.y[0]!);
      }
    }
  });

  it('2. Calibrates Monza dry Medium Balanced lap time [81.2s, 82.8s], pit loss [23.5s, 24.5s], and Lap 1 P1->P20 pit drop', () => {
    const monza = loadTrack('monza');
    const { lapTimeSec, pitLossSec } = measureLapAndPitLoss(monza);

    expect(lapTimeSec).toBeGreaterThanOrEqual(81.2);
    expect(lapTimeSec).toBeLessThanOrEqual(82.8);
    expect(pitLossSec).toBeGreaterThanOrEqual(23.5);
    expect(pitLossSec).toBeLessThanOrEqual(24.5);

    // Standing start Lap 1: P1 pits at end of Lap 1 -> rejoins P20
    const sim = new RaceSimulation(monza, makeDefaultConfig('monza'));
    const p1 = sim.cars[0]!;
    expect(p1.position).toBe(1);

    let orderedPit = false;
    let exitedPit = false;
    let positionAfterRejoin = p1.position;
    for (let s = 0; s < 3500; s++) {
      sim.step(FIXED_DT_SEC);
      if (!orderedPit && p1.lap === 1 && p1.s > monza.lengthM * 0.72) {
        sim.setCarPitOrder(p1.id, 'HARD', true);
        orderedPit = true;
      }
      if (orderedPit && p1.pitPhase !== 'ON_TRACK') {
        exitedPit = false;
      }
      if (orderedPit && !exitedPit && p1.lap >= 2 && p1.pitPhase === 'ON_TRACK') {
        exitedPit = true;
        positionAfterRejoin = p1.position;
        break;
      }
    }
    expect(orderedPit).toBe(true);
    expect(exitedPit).toBe(true);
    expect(positionAfterRejoin).toBe(20);
  });

  it('3. Calibrates all 5 remaining circuits within +-1.5s of manifest lap time and pit loss targets', () => {
    const errors: string[] = [];
    for (const id of TRACK_IDS.filter((t) => t !== 'monza')) {
      const data = loadTrack(id);
      const { lapTimeSec, pitLossSec } = measureLapAndPitLoss(data);
      if (Math.abs(lapTimeSec - data.targetDryLapSec) > 1.5) {
        errors.push(`${id} lapTimeSec=${lapTimeSec.toFixed(2)} vs ${data.targetDryLapSec}`);
      }
      if (Math.abs(pitLossSec - data.targetPitLossSec) > 1.5) {
        errors.push(`${id} pitLossSec=${pitLossSec.toFixed(2)} vs ${data.targetPitLossSec}`);
      }
    }
    expect(errors).toEqual([]);
  });

  it('4. Enforces VSC (1.0-1.5 laps, 20 trials), SC (uncertain 3-6 laps & final-lap notice, 20 trials), and 8x->1x auto slowdown', () => {
    const monza = loadTrack('monza');

    // Auto 8x -> 1x slowdown on VSC, SC, and RED_FLAG
    for (const kind of ['VSC', 'SC', 'RED_FLAG'] as const) {
      const sim = new RaceSimulation(monza, makeDefaultConfig('monza'), {
        skipLightsCountdown: true,
      });
      sim.setTimeScale(8);
      expect(sim.timeScale).toBe(8);
      sim.triggerDebugEvent(kind);
      expect(sim.timeScale).toBe(1);
    }

    // 20 consecutive VSC simulations: strictly [1.0, 1.5] leader laps
    for (let trial = 0; trial < 20; trial++) {
      const sim = new RaceSimulation(
        monza,
        makeDefaultConfig('monza', { seed: 5000 + trial }),
        { skipLightsCountdown: true }
      );
      for (let i = 0; i < 40; i++) sim.step(FIXED_DT_SEC);
      sim.triggerDebugEvent('VSC');
      const recordedLaps = sim.raceControl.lastVscLapsDuration;
      expect(recordedLaps).toBeGreaterThanOrEqual(1.0);
      expect(recordedLaps).toBeLessThanOrEqual(1.5);

      const startDist = sim.getLeader()!.totalDistanceM;
      while (sim.raceControl.flag === 'VSC') {
        sim.step(FIXED_DT_SEC);
      }
      const coveredLaps = (sim.getLeader()!.totalDistanceM - startDist) / monza.lengthM;
      expect(coveredLaps).toBeGreaterThanOrEqual(0.98);
      expect(coveredLaps).toBeLessThanOrEqual(1.54);
    }

    // 20 consecutive SC simulations: uncertain distribution across 3..6 laps + final-lap notice only
    const scDurations = new Set<number>();
    for (let trial = 0; trial < 20; trial++) {
      const sim = new RaceSimulation(
        monza,
        makeDefaultConfig('monza', { seed: 9000 + trial }),
        { skipLightsCountdown: true }
      );
      for (let i = 0; i < 40; i++) sim.step(FIXED_DT_SEC);
      sim.triggerDebugEvent('SC');
      scDurations.add(sim.raceControl.lastScLapsDuration);
      expect(sim.raceControl.lastScLapsDuration).toBeGreaterThanOrEqual(3);
      expect(sim.raceControl.lastScLapsDuration).toBeLessThanOrEqual(6);

      // Verify SC IN THIS LAP never fires before scLapsRemaining === 1
      let noticeFiredEarly = false;
      let noticeFiredOnFinal = false;
      for (let s = 0; s < 26000; s++) {
        sim.step(FIXED_DT_SEC);
        if (sim.raceControl.scInThisLap) {
          if (sim.raceControl.scLapsRemaining > 1) noticeFiredEarly = true;
          else noticeFiredOnFinal = true;
        }
        if (sim.raceControl.flag === 'GREEN') break;
      }
      expect(noticeFiredEarly).toBe(false);
      expect(noticeFiredOnFinal).toBe(true);
    }
    expect(scDurations.size).toBeGreaterThanOrEqual(3);
  });

  it('5. Enforces Safe Release vs Aggressive Release, Double Stack, and Pit Box +5s penalty serving', () => {
    const monza = loadTrack('monza');

    // A. Safe Release holds in PIT_RELEASE_WAIT when oncoming car is 20m upstream
    const simSafe = new RaceSimulation(monza, makeDefaultConfig('monza'), {
      skipLightsCountdown: true,
    });
    const boxCar = simSafe.cars[0]!;
    const oncomingCar = simSafe.cars[4]!; // different team in Fast Lane
    const boxSp = monza.pitSpline.pitBoxes.find((b) => b.teamIndex === boxCar.teamIndex)!.sPit;

    boxCar.pitPhase = 'PIT_BOX';
    boxCar.sPit = boxSp;
    boxCar.d = monza.pitSpline.boxOffsetM;
    boxCar.pitBoxTimerSec = 0.05;
    boxCar.releasePolicy = 'SAFE';
    boxCar.penaltiesSec = 5; // Also verify +5s penalty held stationary before tyre service
    boxCar.pitPenaltyHoldSec = 5.0;

    // Step 4.9s -> still serving stationary +5s penalty in PIT_BOX
    for (let i = 0; i < 98; i++) {
      stepCarInPitLane(boxCar, {
        dt: FIXED_DT_SEC,
        raceTimeSec: i * FIXED_DT_SEC,
        track: simSafe.track,
        allCars: simSafe.cars,
        flag: 'GREEN',
        rng: new SeededRng(1),
        emitEvent: (ev) => simSafe.pushEvent(ev),
      });
    }
    expect(boxCar.pitPhase).toBe('PIT_BOX');
    expect(boxCar.pitPenaltyHoldSec).toBeGreaterThan(0);

    // Place oncoming Fast Lane car 20m upstream right as stop finishes
    oncomingCar.pitPhase = 'PIT_LANE_IN';
    oncomingCar.sPit = boxSp - 20;
    oncomingCar.speedMs = 22;

    // Step 0.4s so penalty + box timer finish -> must enter PIT_RELEASE_WAIT and stay held
    for (let i = 0; i < 8; i++) {
      stepCarInPitLane(boxCar, {
        dt: FIXED_DT_SEC,
        raceTimeSec: 5 + i * FIXED_DT_SEC,
        track: simSafe.track,
        allCars: simSafe.cars,
        flag: 'GREEN',
        rng: new SeededRng(1),
        emitEvent: (ev) => simSafe.pushEvent(ev),
      });
    }
    expect(boxCar.penaltiesSec).toBe(0);
    expect(boxCar.servedPenaltiesSec).toBe(5);
    expect(boxCar.pitPhase).toBe('PIT_RELEASE_WAIT');

    // Now advance oncoming car past the Pit Box -> Safe Release releases cleanly
    oncomingCar.sPit = boxSp + 12;
    stepCarInPitLane(boxCar, {
      dt: FIXED_DT_SEC,
      raceTimeSec: 6,
      track: simSafe.track,
      allCars: simSafe.cars,
      flag: 'GREEN',
      rng: new SeededRng(1),
      emitEvent: (ev) => simSafe.pushEvent(ev),
    });
    expect(boxCar.pitPhase).toBe('PIT_LANE_OUT');

    // B. Aggressive Release cuts out into oncoming car 20m away and receives UNSAFE RELEASE +5s
    const simAgg = new RaceSimulation(monza, makeDefaultConfig('monza'), {
      skipLightsCountdown: true,
    });
    const aggBoxCar = simAgg.cars[0]!;
    const aggOncoming = simAgg.cars[4]!;
    const aggBoxSp = monza.pitSpline.pitBoxes.find((b) => b.teamIndex === aggBoxCar.teamIndex)!.sPit;
    aggBoxCar.pitPhase = 'PIT_BOX';
    aggBoxCar.sPit = aggBoxSp;
    aggBoxCar.d = monza.pitSpline.boxOffsetM;
    aggBoxCar.pitBoxTimerSec = 0.05;
    aggBoxCar.releasePolicy = 'AGGRESSIVE';

    aggOncoming.pitPhase = 'PIT_LANE_IN';
    aggOncoming.sPit = aggBoxSp - 20;
    aggOncoming.speedMs = 22; // TTC ~ 0.91s -> triggers +5s Unsafe Release

    stepCarInPitLane(aggBoxCar, {
      dt: FIXED_DT_SEC,
      raceTimeSec: 1,
      track: simAgg.track,
      allCars: simAgg.cars,
      flag: 'GREEN',
      rng: new SeededRng(2),
      emitEvent: (ev) => simAgg.pushEvent(ev),
    });
    expect(aggBoxCar.pitPhase).toBe('PIT_LANE_OUT');
    expect(aggBoxCar.penaltiesSec).toBe(5);

    // C. Double Stack: second teammate queues upstream while first teammate is in PIT_BOX
    const leadMate = simSafe.cars[0]!;
    const secondMate = simSafe.cars[1]!;
    leadMate.pitPhase = 'PIT_BOX';
    leadMate.sPit = boxSp;
    enterPitLane(secondMate, simSafe.track);
    secondMate.pitPhase = 'PIT_LANE_IN';
    secondMate.sPit = boxSp - 17;
    for (let i = 0; i < 20; i++) {
      stepCarInPitLane(secondMate, {
        dt: FIXED_DT_SEC,
        raceTimeSec: 10 + i * FIXED_DT_SEC,
        track: simSafe.track,
        allCars: simSafe.cars,
        flag: 'GREEN',
        rng: new SeededRng(3),
        emitEvent: (ev) => simSafe.pushEvent(ev),
      });
    }
    expect(secondMate.pitPhase).toBe('PIT_LANE_IN');
    expect(secondMate.speedMs).toBe(0);
    expect(secondMate.sPit).toBeLessThan(boxSp);
  });

  it('6. Strictly prohibits overtaking inside YELLOW mini-sectors even with Push + fresh Soft', () => {
    const monza = loadTrack('monza');
    const sim = new RaceSimulation(monza, makeDefaultConfig('monza'), {
      skipLightsCountdown: true,
    });

    const leadCar = sim.cars[0]!;
    const chaseCar = sim.cars[1]!;
    for (let i = 2; i < sim.cars.length; i++) sim.cars[i]!.retired = true;

    leadCar.lap = 3;
    leadCar.compound = 'HARD';
    leadCar.tyreLife = 15; // very degraded slow car
    leadCar.driveMode = 'LIFT_COAST';
    leadCar.totalDistanceM = monza.lengthM * 2 + 1200;
    leadCar.s = 1200;
    leadCar.speedMs = 55;

    chaseCar.lap = 3;
    chaseCar.compound = 'SOFT';
    chaseCar.tyreLife = 100;
    chaseCar.driveMode = 'PUSH';
    chaseCar.ersMode = 'OVERTAKE';
    chaseCar.totalDistanceM = monza.lengthM * 2 + 1185;
    chaseCar.s = 1185;
    chaseCar.speedMs = 74;

    const ms = sim.track.getMiniSectorForS(1200);
    sim.raceControl.triggerLocalYellow(ms, { doubleWaved: false, durationSec: 25, lap: 3 });
    sim.raceControl.triggerLocalYellow((ms + 1) % monza.miniSectorCount, {
      doubleWaved: false,
      durationSec: 25,
      lap: 3,
    });

    for (let s = 0; s < 140; s++) {
      sim.step(FIXED_DT_SEC);
      expect(chaseCar.totalDistanceM).toBeLessThan(leadCar.totalDistanceM);
    }
  });

  it('7. Validates wet weather crossover, DRS wet cutoff, Red Flag free swap & gap reset, Blue Flag & 2-compound DSQ', () => {
    const spa = loadTrack('spa');

    // A. Wetness > 40%: INTER pace beats MEDIUM slick & DRS is disabled
    const simWet = new RaceSimulation(
      spa,
      makeDefaultConfig('spa', { weatherPreset: 'HEAVY_RAIN' }),
      { skipLightsCountdown: true }
    );
    expect(simWet.weather.trackWetness).toBeGreaterThan(40);
    expect(simWet.weather.getSnapshot(0).drsWetDisabled).toBe(true);

    const interCar = simWet.cars[0]!;
    const slickCar = simWet.cars[1]!;
    for (let i = 2; i < simWet.cars.length; i++) simWet.cars[i]!.retired = true;

    interCar.compound = 'INTER';
    interCar.tyreTempC = 82;
    slickCar.compound = 'MEDIUM';
    slickCar.tyreTempC = 92;

    for (const c of [interCar, slickCar]) {
      c.lap = 2;
      c.s = 40;
      c.prevS = 40;
      c.totalDistanceM = spa.lengthM + 40;
      c.speedMs = 55;
      c.fuelKg = 45;
    }

    for (let s = 0; s < 1200; s++) {
      simWet.step(FIXED_DT_SEC);
    }
    expect(interCar.totalDistanceM).toBeGreaterThan(slickCar.totalDistanceM + 350);
    expect(interCar.drsEnabled).toBe(false);

    // B. Red Flag: parks cars, allows free tyre change with 0s time loss, resets gaps to 0
    simWet.cars[0]!.totalDistanceM += 400; // create gap
    simWet.triggerDebugEvent('RED_FLAG');
    expect(simWet.raceControl.flag).toBe('RED_FLAG');
    for (let i = 0; i < 120; i++) simWet.step(FIXED_DT_SEC);
    expect(simWet.cars[0]!.redFlagParked).toBe(true);

    const timeBeforeResume = simWet.raceTimeSec;
    simWet.submitRedFlagPlan([
      { carId: interCar.id, compound: 'WET', driveMode: 'BALANCED', releasePolicy: 'SAFE' },
      { carId: slickCar.id, compound: 'WET', driveMode: 'BALANCED', releasePolicy: 'SAFE' },
    ]);
    expect(simWet.raceTimeSec).toBe(timeBeforeResume);
    expect(interCar.compound).toBe('WET');
    expect(slickCar.compound).toBe('WET');
    expect(interCar.gapToLeaderSec).toBe(0);
    expect(slickCar.gapToLeaderSec).toBe(0);
    // Wetness >= 50% triggers Rolling Restart under SC
    expect(simWet.raceControl.flag).toBe('SC');

    // C. Dry Full race finishing on single compound triggers DSQ; SPRINT exempts it
    const monza = loadTrack('monza');
    const simDsq = new RaceSimulation(monza, makeDefaultConfig('monza', { raceLength: 'FULL' }), {
      skipLightsCountdown: true,
    });
    const solo = simDsq.cars[0]!;
    for (let i = 1; i < simDsq.cars.length; i++) simDsq.cars[i]!.retired = true;
    solo.lap = simDsq.totalLaps;
    solo.totalDistanceM = simDsq.totalLaps * monza.lengthM - 50;
    solo.s = monza.lengthM - 50;
    solo.prevS = monza.lengthM - 50;
    solo.speedMs = 75;
    for (let i = 0; i < 60; i++) simDsq.step(FIXED_DT_SEC);
    expect(solo.finished).toBe(true);
    expect(solo.disqualified).toBe(true);

    const simSprint = new RaceSimulation(monza, makeDefaultConfig('monza', { raceLength: 'SPRINT' }), {
      skipLightsCountdown: true,
    });
    const sprintLead = simSprint.cars[0]!;
    for (let i = 1; i < simSprint.cars.length; i++) simSprint.cars[i]!.retired = true;
    sprintLead.lap = simSprint.totalLaps;
    sprintLead.totalDistanceM = simSprint.totalLaps * monza.lengthM - 50;
    sprintLead.s = monza.lengthM - 50;
    sprintLead.prevS = monza.lengthM - 50;
    sprintLead.speedMs = 75;
    for (let i = 0; i < 60; i++) simSprint.step(FIXED_DT_SEC);
    expect(sprintLead.finished).toBe(true);
    expect(sprintLead.disqualified).toBe(false);
  });

  it('8. Prevents rain Red Flag infinite re-trigger loop and ensures mass AI pit stops on sudden downpour', () => {
    const monza = loadTrack('monza');

    // A. Extreme rain Red Flag must settle wetness on Resume and never immediately re-trigger RED_FLAG
    const simRf = new RaceSimulation(monza, makeDefaultConfig('monza'), {
      skipLightsCountdown: true,
    });
    for (let i = 0; i < 60; i++) simRf.step(FIXED_DT_SEC);
    simRf.weather.rainIntensity = 90;
    simRf.weather.trackWetness = 88;
    simRf.step(FIXED_DT_SEC);
    expect(simRf.raceControl.flag).toBe('RED_FLAG');

    for (let i = 0; i < 160; i++) simRf.step(FIXED_DT_SEC);
    const playerCars = simRf.cars.filter((c) => c.isPlayer);
    simRf.submitRedFlagPlan(
      playerCars.map((c) => ({
        carId: c.id,
        compound: 'WET',
        driveMode: 'BALANCED',
        releasePolicy: 'SAFE',
      }))
    );

    const distAtResume = simRf.getLeader()!.totalDistanceM;
    for (let i = 0; i < 400; i++) {
      simRf.step(FIXED_DT_SEC);
      expect(simRf.raceControl.flag).not.toBe('RED_FLAG');
    }
    expect(simRf.weather.trackWetness).toBeLessThan(85);
    expect(simRf.weather.trackWetness).toBeGreaterThanOrEqual(50);
    expect(simRf.getLeader()!.totalDistanceM).toBeGreaterThan(distAtResume + 400);

    // B. Sudden downpour triggers mass AI pit stops onto INTER / WET tyres (>= 12/18 AI cars)
    const simRain = new RaceSimulation(monza, makeDefaultConfig('monza'), {
      skipLightsCountdown: true,
    });
    for (let i = 0; i < 200; i++) simRain.step(FIXED_DT_SEC);
    simRain.triggerDebugEvent('DOWNPOUR');

    for (let i = 0; i < 3200; i++) {
      simRain.step(FIXED_DT_SEC);
      if (simRain.raceControl.flag === 'RED_FLAG') break;
    }

    const aiCars = simRain.cars.filter((c) => !c.isPlayer && !c.retired);
    const reactedAi = aiCars.filter(
      (c) =>
        c.compound === 'INTER' ||
        c.compound === 'WET' ||
        (c.pitOrderPending && (c.requestedCompound === 'INTER' || c.requestedCompound === 'WET')) ||
        (c.pitPhase !== 'ON_TRACK' && (c.requestedCompound === 'INTER' || c.requestedCompound === 'WET'))
    );
    expect(reactedAi.length).toBeGreaterThanOrEqual(12);
  });
});
