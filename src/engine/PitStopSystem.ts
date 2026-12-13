import type { CarState, FlagState, GhostRejoinInfo, RaceEvent } from './types';
import type { TrackGeometry } from './TrackGeometry';
import { getTeamById } from './teams';
import { clamp, SeededRng } from './math';

export interface PitUpdateContext {
  dt: number;
  raceTimeSec: number;
  track: TrackGeometry;
  allCars: CarState[];
  flag: FlagState;
  rng: SeededRng;
  emitEvent: (ev: Omit<RaceEvent, 'id' | 'timeSec'>) => void;
}

export interface FastLaneTrafficCheck {
  blockedSafe: boolean;
  triggersUnsafePenalty: boolean;
  triggersContact: boolean;
  closestDistM: number;
  ttcSec: number;
}

const SAFE_MIN_DIST_M = 42.0;
const SAFE_MIN_TTC_SEC = 2.2;
const AGGRESSIVE_MIN_TTC_SEC = 1.1;
const UNSAFE_PENALTY_TTC_SEC = 2.0;
const CONTACT_TTC_SEC = 0.8;

/**
 * Checks oncoming Fast Lane traffic upstream of the car's Pit Box.
 */
export function evaluateFastLaneTraffic(car: CarState, allCars: CarState[]): FastLaneTrafficCheck {
  let closestDistM = Infinity;
  let minTtc = Infinity;

  for (const other of allCars) {
    if (other.id === car.id || other.retired || other.disqualified) continue;
    if (other.pitPhase !== 'PIT_LANE_IN' && other.pitPhase !== 'PIT_LANE_OUT') continue;

    // Oncoming car is upstream of our Pit Box (smaller sPit, approaching our sPit)
    const dist = car.sPit - other.sPit;
    if (dist > 0 && dist < 85) {
      const oncomingSpeed = Math.max(other.speedMs, 8);
      const ttc = dist / oncomingSpeed;
      if (dist < closestDistM) closestDistM = dist;
      if (ttc < minTtc) minTtc = ttc;
    }
  }

  return {
    blockedSafe: closestDistM < SAFE_MIN_DIST_M || minTtc < SAFE_MIN_TTC_SEC,
    triggersUnsafePenalty: minTtc < UNSAFE_PENALTY_TTC_SEC || closestDistM < 36,
    triggersContact: minTtc < CONTACT_TTC_SEC,
    closestDistM,
    ttcSec: minTtc,
  };
}

function getTeamBoxSp(track: TrackGeometry, teamIndex: number): number {
  const box = track.data.pitSpline.pitBoxes.find((b) => b.teamIndex === teamIndex);
  return box ? box.sPit : track.data.pitSpline.pitLimitStartSp + 60;
}

function isTeammateOccupyingBox(car: CarState, allCars: CarState[]): boolean {
  for (const other of allCars) {
    if (other.id === car.id || other.teamId !== car.teamId || other.retired) continue;
    if (other.pitPhase === 'PIT_BOX' || other.pitPhase === 'PIT_RELEASE_WAIT') {
      return true;
    }
  }
  return false;
}

export function enterPitLane(car: CarState, track: TrackGeometry): void {
  car.pitPhase = 'PIT_ENTRY';
  car.pitOrderPending = false;
  car.sPit = 0;
  car.prevSPit = 0;
  car.d = 0;
  car.drsEnabled = false;
  car.drsArmedAtDetect = false;
  car.pitWaitSec = 0;
  car.pitPenaltyHoldSec = 0;
  car.pitBoxTimerSec = 0;
  // Smoothly preserve speed into entry taper
  car.speedMs = Math.max(car.speedMs, track.data.pitSpeedLimitKmh / 3.6);
}

export function stepCarInPitLane(car: CarState, ctx: PitUpdateContext): void {
  const { dt, track, allCars, rng, emitEvent } = ctx;
  const pit = track.data.pitSpline;
  const pitLimitMs = track.data.pitSpeedLimitKmh / 3.6;
  const boxSp = getTeamBoxSp(track, car.teamIndex);

  car.prevSPit = car.sPit;
  car.prevD = car.d;

  if (car.pitPhase === 'PIT_ENTRY') {
    const targetSpeed = pitLimitMs;
    car.speedMs = Math.max(targetSpeed, car.speedMs - 26 * dt);
    car.sPit += car.speedMs * dt;
    car.d = 0;
    if (car.sPit >= pit.pitLimitStartSp) {
      car.sPit = pit.pitLimitStartSp;
      car.speedMs = pitLimitMs;
      car.pitPhase = 'PIT_LANE_IN';
    }
    return;
  }

  if (car.pitPhase === 'PIT_LANE_IN') {
    // Double Stack queue check: if teammate occupies box, queue 16m upstream of Pit Box
    const doubleStacked = isTeammateOccupyingBox(car, allCars);
    const queueStopSp = boxSp - 16;

    if (doubleStacked && car.sPit >= queueStopSp - 2) {
      car.sPit = Math.min(car.sPit, queueStopSp);
      car.speedMs = 0;
      car.d = 0;
      return;
    }

    // Keep safe longitudinal spacing in Fast Lane
    let speed = pitLimitMs;
    for (const other of allCars) {
      if (other.id === car.id || other.pitPhase !== 'PIT_LANE_IN') continue;
      const gap = other.sPit - car.sPit;
      if (gap > 0 && gap < 11) {
        speed = Math.min(speed, Math.max(0, other.speedMs));
      }
    }

    car.speedMs = speed;
    car.sPit += car.speedMs * dt;

    // Begin angling laterally into Pit Box over final 16m
    const distToBox = boxSp - car.sPit;
    if (distToBox < 16 && distToBox >= 0) {
      const pullRatio = clamp(1 - distToBox / 16, 0, 1);
      car.d = pit.boxOffsetM * pullRatio;
    }

    if (car.sPit >= boxSp) {
      car.sPit = boxSp;
      car.d = pit.boxOffsetM;
      car.speedMs = 0;
      car.pitPhase = 'PIT_BOX';

      const team = getTeamById(car.teamId);
      // Pit crew stationary stop time: 2.4s +- 0.35s + 2% gun glitch (+3.5..6.0s) + wing repair
      let serviceSec = team.pitCrewMeanSec + rng.range(-0.28, 0.38);
      if (rng.next() < 0.02) {
        const glitch = rng.range(3.5, 6.0);
        serviceSec += glitch;
        emitEvent({
          lap: car.lap,
          category: 'PIT',
          severity: 'warning',
          title: `${car.code} 换胎枪故障`,
          detail: `左前轮螺母卡滞，额外损失 ${glitch.toFixed(1)}s`,
        });
      }
      if (car.frontWingDamaged) {
        serviceSec += 7.0;
      }

      // FIA rule: serve unserved time penalty stationary BEFORE crew touches car
      car.pitPenaltyHoldSec = car.penaltiesSec;
      car.pitBoxTimerSec = serviceSec;
      car.pitStopDurationLastSec = car.pitPenaltyHoldSec + serviceSec;
    }
    return;
  }

  if (car.pitPhase === 'PIT_BOX') {
    car.speedMs = 0;
    car.d = pit.boxOffsetM;

    if (car.pitPenaltyHoldSec > 0) {
      car.pitPenaltyHoldSec = Math.max(0, car.pitPenaltyHoldSec - dt);
      if (car.pitPenaltyHoldSec === 0 && car.penaltiesSec > 0) {
        const served = car.penaltiesSec;
        car.servedPenaltiesSec += served;
        car.penaltiesSec = 0;
        emitEvent({
          lap: car.lap,
          category: 'PENALTY',
          severity: 'info',
          title: `${car.code} 罚时兑现`,
          detail: `维修区静止执行 +${served}s 罚时后开始换胎`,
        });
      }
      return;
    }

    car.pitBoxTimerSec = Math.max(0, car.pitBoxTimerSec - dt);
    if (car.pitBoxTimerSec === 0) {
      // Complete tyre change & wing repair
      const currentStint = car.stints[car.stints.length - 1];
      if (currentStint) currentStint.endLap = car.lap;

      car.compound = car.requestedCompound;
      car.tyreLife = 100;
      car.tyreTempC = 72; // fresh blankets warm-up
      car.stintLaps = 0;
      car.pitStops += 1;
      car.frontWingDamaged = false;
      if (!car.usedCompounds.includes(car.compound)) {
        car.usedCompounds.push(car.compound);
      }
      if (car.compound === 'INTER' || car.compound === 'WET') {
        car.usedWetTyre = true;
      }
      car.stints.push({
        compound: car.compound,
        startLap: car.lap,
        endLap: null,
      });

      // Transition immediately to Safe/Aggressive Release evaluation
      car.pitPhase = 'PIT_RELEASE_WAIT';
      evaluateReleaseStep(car, ctx);
    }
    return;
  }

  if (car.pitPhase === 'PIT_RELEASE_WAIT') {
    car.speedMs = 0;
    car.d = pit.boxOffsetM;
    evaluateReleaseStep(car, ctx);
    return;
  }

  if (car.pitPhase === 'PIT_LANE_OUT') {
    // Smoothly blend back to Fast Lane (d -> 0) over first 18m after box
    const distPastBox = Math.max(0, car.sPit - boxSp);
    if (distPastBox < 18) {
      car.d = pit.boxOffsetM * clamp(1 - distPastBox / 18, 0, 1);
    } else {
      car.d = 0;
    }

    car.speedMs = pitLimitMs;
    car.sPit += car.speedMs * dt;
    if (car.sPit >= pit.pitLimitEndSp) {
      car.sPit = pit.pitLimitEndSp;
      car.pitPhase = 'PIT_EXIT';
    }
    return;
  }

  if (car.pitPhase === 'PIT_EXIT') {
    // Accelerate from pit limit toward exit corner/straight speed
    car.d = 0;
    const exitTargetMs = Math.max(pitLimitMs, Math.min(72, track.sampleAtS(pit.pitExitS).baseSpeedMs));
    car.speedMs = Math.min(exitTargetMs, car.speedMs + 22 * dt);
    car.sPit += car.speedMs * dt;
    if (car.sPit >= pit.pitLengthM) {
      // Rejoin main track cleanly at pitExitS
      car.pitPhase = 'ON_TRACK';
      car.s = pit.pitExitS;
      car.prevS = pit.pitExitS;
      car.d = pit.lateralSign * 3.0;
      car.prevD = car.d;
      car.pitWaitSec = 0;

      // Update totalDistanceM seamlessly to reflect main-track lap progress
      const wrappedEntry = pit.pitEntryS;
      const wrappedExit = pit.pitExitS;
      const bypassM =
        wrappedExit >= wrappedEntry
          ? wrappedExit - wrappedEntry
          : track.data.lengthM - wrappedEntry + wrappedExit;
      // Pit lane crosses Start/Finish line (s=0), so increment lap when pitExitS < pitEntryS
      if (wrappedExit < wrappedEntry) {
        car.lap += 1;
        car.stintLaps += 1;
      }
      const targetDist = (car.lap - 1) * track.data.lengthM + wrappedExit;
      car.totalDistanceM = Math.max(car.totalDistanceM + Math.min(bypassM, 120), targetDist);
    }
  }
}

function evaluateReleaseStep(car: CarState, ctx: PitUpdateContext): void {
  const traffic = evaluateFastLaneTraffic(car, ctx.allCars);

  if (car.releasePolicy === 'SAFE') {
    if (traffic.blockedSafe) {
      car.pitWaitSec += ctx.dt;
      return;
    }
    car.pitPhase = 'PIT_LANE_OUT';
    car.speedMs = ctx.track.data.pitSpeedLimitKmh / 3.6;
    return;
  }

  // AGGRESSIVE release: compresses safety threshold down to 1.1s
  if (traffic.ttcSec < AGGRESSIVE_MIN_TTC_SEC && traffic.closestDistM < 18) {
    // Physical impossible overlap guard (<18m): still holds tiny moment, unless already >18m
    car.pitWaitSec += ctx.dt;
    return;
  }

  if (traffic.triggersUnsafePenalty) {
    car.penaltiesSec += 5;
    ctx.emitEvent({
      lap: car.lap,
      category: 'PENALTY',
      severity: 'critical',
      title: `${car.code} 不安全释放 (+5s)`,
      detail: `强行切入 Fast Lane（来车 TTC ${traffic.ttcSec.toFixed(1)}s），赛会判罚 +5s`,
    });

    if (traffic.triggersContact) {
      car.frontWingDamaged = true;
      ctx.emitEvent({
        lap: car.lap,
        category: 'PIT',
        severity: 'critical',
        title: `${car.code} 维修区擦碰！`,
        detail: `出站与来车发生轻微碰撞，前翼受损需考虑再次进站`,
      });
    }
  }

  car.pitPhase = 'PIT_LANE_OUT';
  car.speedMs = ctx.track.data.pitSpeedLimitKmh / 3.6;
}

/**
 * Predicts real-time Ghost Rejoin position and arc length for a car planning to pit.
 */
export function computeGhostRejoin(
  car: CarState,
  allCars: CarState[],
  track: TrackGeometry,
  flag: FlagState
): GhostRejoinInfo {
  const baseLoss = track.data.targetPitLossSec;
  let flagMultiplier = 1.0;
  if (flag === 'VSC') flagMultiplier = 0.62;
  else if (flag === 'SC') flagMultiplier = 0.52;

  const traffic = evaluateFastLaneTraffic(car, allCars);
  const trafficDelay =
    car.releasePolicy === 'SAFE' && traffic.blockedSafe ? Math.min(3.5, traffic.ttcSec) : 0;

  const estimatedPitLossSec = baseLoss * flagMultiplier + trafficDelay + car.penaltiesSec;

  // Estimate where car ends up relative to pack after losing estimatedPitLossSec
  const avgTrackSpeedMs = track.data.lengthM / track.data.targetDryLapSec;
  const effectiveSpeedMs =
    flag === 'VSC' ? avgTrackSpeedMs * 0.60 : flag === 'SC' ? avgTrackSpeedMs * 0.48 : avgTrackSpeedMs;
  const distLostM = estimatedPitLossSec * effectiveSpeedMs;
  const projectedTotalDist = car.totalDistanceM - distLostM;
  const projectedS = track.wrapS(car.s - distLostM);

  // Count how many active cars remain ahead of projectedTotalDist
  let aheadCount = 0;
  for (const other of allCars) {
    if (other.id === car.id || other.retired || other.disqualified) continue;
    if (other.totalDistanceM > projectedTotalDist) {
      aheadCount++;
    }
  }

  return {
    carId: car.id,
    projectedS,
    projectedPos: aheadCount + 1,
    estimatedPitLossSec: Math.round(estimatedPitLossSec * 10) / 10,
  };
}
