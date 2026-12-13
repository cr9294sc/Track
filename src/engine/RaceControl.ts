import type {
  CarState,
  FlagState,
  RaceControlState,
  RaceEvent,
  RaceLengthPreset,
  RedFlagCarDecision,
  YellowSectorState,
} from './types';
import type { TrackGeometry } from './TrackGeometry';
import { clamp, SeededRng } from './math';

export interface RaceControlCallbacks {
  onAutoSlowdown: (reason: string) => void;
  emitEvent: (ev: Omit<RaceEvent, 'id' | 'timeSec'>) => void;
}

export class RaceControl {
  private readonly track: TrackGeometry;
  private readonly rng: SeededRng;
  private readonly callbacks: RaceControlCallbacks;

  flag: FlagState = 'GREEN';
  yellowSectors: YellowSectorState[] = [];

  // VSC internal state (not exposed as exact remaining seconds to player)
  vscSubState: 'NONE' | 'ACTIVE' | 'ENDING' = 'NONE';
  private vscTargetDistM = 0;
  private vscCoveredDistM = 0;
  private vscEndingThresholdDistM = 0;
  lastVscLapsDuration = 0; // recorded for telemetry / test inspection

  // SC internal state
  scLapsRemaining = 0;
  scInThisLap = false;
  scUnlapDone = false;
  scCarS = 0;
  scCarSpeedMs = 0;
  private scLeadLapTracker = 1;
  lastScLapsDuration = 0;

  // DRS restart lock
  drsRestartLockLap = 0;

  // Red flag state
  redFlagReason: string | null = null;
  redFlagAwaitingResume = false;
  redFlagPendingRestartType: 'STANDING' | 'ROLLING' | null = null;
  twoCompoundWarningIssued = false;

  constructor(track: TrackGeometry, rng: SeededRng, callbacks: RaceControlCallbacks) {
    this.track = track;
    this.rng = rng;
    this.callbacks = callbacks;
  }

  triggerLocalYellow(
    miniSector: number,
    options: { doubleWaved?: boolean; incidentCarId?: string | null; durationSec?: number; lap: number; reason?: string }
  ): void {
    const count = this.track.data.miniSectorCount;
    const primary = ((miniSector % count) + count) % count;
    const upstream = (primary - 1 + count) % count;
    const doubleWaved = Boolean(options.doubleWaved);
    const dur = options.durationSec ?? this.rng.range(18, 32);

    this.upsertYellowSector(primary, doubleWaved, options.incidentCarId ?? null, dur);
    this.upsertYellowSector(upstream, false, null, dur);

    if (this.flag === 'GREEN') {
      this.flag = doubleWaved ? 'DOUBLE_YELLOW' : 'YELLOW';
    }

    this.callbacks.emitEvent({
      lap: options.lap,
      category: 'FIA',
      severity: doubleWaved ? 'warning' : 'info',
      title: `${doubleWaved ? '双黄旗' : '局部黄旗'} · 第 ${primary + 1} 微赛段`,
      detail: options.reason ?? '赛段内禁止超车，注意避让慢车/故障车',
    });
  }

  private upsertYellowSector(
    miniSector: number,
    doubleWaved: boolean,
    incidentCarId: string | null,
    durationSec: number
  ): void {
    const existing = this.yellowSectors.find((y) => y.miniSector === miniSector);
    if (existing) {
      existing.doubleWaved = existing.doubleWaved || doubleWaved;
      existing.remainingSec = Math.max(existing.remainingSec, durationSec);
      if (incidentCarId) existing.incidentCarId = incidentCarId;
    } else {
      this.yellowSectors.push({
        miniSector,
        doubleWaved,
        incidentCarId,
        remainingSec: durationSec,
      });
    }
  }

  triggerVSC(lap: number, reason = '赛道清理中，启用虚拟安全车'): void {
    if (this.flag === 'RED_FLAG' || this.flag === 'CHECKERED') return;

    this.flag = 'VSC';
    this.vscSubState = 'ACTIVE';
    const lapFraction = this.rng.range(1.0, 1.5);
    this.lastVscLapsDuration = lapFraction;
    this.vscTargetDistM = lapFraction * this.track.data.lengthM;
    this.vscCoveredDistM = 0;

    // 10-15s before VSC ends at ~60% track speed
    const avgVscSpeed = (this.track.data.lengthM / this.track.data.targetDryLapSec) * 0.6;
    const endingLeadTimeSec = this.rng.range(10, 15);
    this.vscEndingThresholdDistM = Math.max(
      this.vscTargetDistM * 0.55,
      this.vscTargetDistM - endingLeadTimeSec * avgVscSpeed
    );

    this.callbacks.onAutoSlowdown('虚拟安全车 (VSC) 出动 · 已自动降至 1× 倍速');
    this.callbacks.emitEvent({
      lap,
      category: 'FIA',
      severity: 'warning',
      title: 'VIRTUAL SAFETY CAR (VSC)',
      detail: reason,
    });
  }

  triggerSC(lap: number, leader: CarState, reason = '赛会出动实体安全车控制车阵'): void {
    if (this.flag === 'RED_FLAG' || this.flag === 'CHECKERED') return;

    this.flag = 'SC';
    this.vscSubState = 'NONE';
    const laps = this.rng.int(3, 6);
    this.scLapsRemaining = laps;
    this.lastScLapsDuration = laps;
    this.scInThisLap = false;
    this.scUnlapDone = false;
    this.scLeadLapTracker = leader.lap;
    this.scCarS = this.track.wrapS(leader.s + 140);
    this.scCarSpeedMs = 46;

    this.callbacks.onAutoSlowdown('实体安全车 (SC) 出动 · 已自动降至 1× 倍速');
    this.callbacks.emitEvent({
      lap,
      category: 'FIA',
      severity: 'warning',
      title: 'SAFETY CAR DEPLOYED',
      detail: reason,
    });
  }

  triggerRedFlag(lap: number, trackWetness: number, reason = '重大事故/极端积水，赛会出示红旗'): void {
    if (this.flag === 'RED_FLAG' || this.flag === 'CHECKERED') return;

    this.flag = 'RED_FLAG';
    this.vscSubState = 'NONE';
    this.scInThisLap = false;
    this.yellowSectors = [];
    this.redFlagReason = reason;
    this.redFlagAwaitingResume = true;
    this.redFlagPendingRestartType = trackWetness >= 50 ? 'ROLLING' : 'STANDING';

    this.callbacks.onAutoSlowdown('红旗 (RED FLAG) 中断比赛 · 已自动降至 1× 倍速');
    this.callbacks.emitEvent({
      lap,
      category: 'FIA',
      severity: 'critical',
      title: 'RED FLAG · SESSION SUSPENDED',
      detail: `${reason}，全员回维修区可免费更换任意轮胎`,
    });
  }

  /**
   * Advances active yellow sectors, VSC distance, and SC lap countdown.
   */
  step(
    dt: number,
    leader: CarState | undefined,
    allCars: CarState[],
    trackWetness: number,
    totalLaps: number,
    raceLength: RaceLengthPreset
  ): void {
    // Tick local yellow timers
    if (this.yellowSectors.length > 0) {
      for (const ys of this.yellowSectors) {
        ys.remainingSec -= dt;
      }
      this.yellowSectors = this.yellowSectors.filter((y) => y.remainingSec > 0);
      if (this.yellowSectors.length === 0 && (this.flag === 'YELLOW' || this.flag === 'DOUBLE_YELLOW')) {
        this.flag = 'GREEN';
      }
    }

    if (!leader) return;

    // 2-compound mandatory rule reminder in final 8 laps (Full/Half dry races)
    if (
      !this.twoCompoundWarningIssued &&
      raceLength !== 'SPRINT' &&
      totalLaps - leader.lap <= 8 &&
      totalLaps - leader.lap >= 1 &&
      trackWetness < 20
    ) {
      const playerNeedsCompound = allCars.some(
        (c) => c.isPlayer && !c.retired && !c.usedWetTyre && c.usedCompounds.length < 2
      );
      if (playerNeedsCompound) {
        this.twoCompoundWarningIssued = true;
        this.callbacks.emitEvent({
          lap: leader.lap,
          category: 'FIA',
          severity: 'warning',
          title: '干地双配方规则提醒',
          detail: '己方仍有赛车未使用至少两种干胎配方，否则完赛将被取消成绩 (DSQ)',
        });
      }
    }

    // VSC progression based on leader's traveled distance
    if (this.flag === 'VSC') {
      const ds = Math.max(0, leader.speedMs * dt);
      this.vscCoveredDistM += ds;

      if (this.vscSubState === 'ACTIVE' && this.vscCoveredDistM >= this.vscEndingThresholdDistM) {
        this.vscSubState = 'ENDING';
        this.callbacks.emitEvent({
          lap: leader.lap,
          category: 'FIA',
          severity: 'info',
          title: 'VSC ENDING',
          detail: '虚拟安全车即将结束，准备恢复绿旗',
        });
      }

      if (this.vscCoveredDistM >= this.vscTargetDistM) {
        this.flag = this.yellowSectors.length > 0 ? 'YELLOW' : 'GREEN';
        this.vscSubState = 'NONE';
        this.callbacks.emitEvent({
          lap: leader.lap,
          category: 'FIA',
          severity: 'info',
          title: 'GREEN FLAG',
          detail: '赛道恢复全速竞赛状态',
        });
      }
      return;
    }

    // SC physical car pacing, unlap wave-by, and final-lap withdrawal
    if (this.flag === 'SC') {
      this.stepSafetyCar(dt, leader, allCars);
    }
  }

  private stepSafetyCar(dt: number, leader: CarState, allCars: CarState[]): void {
    const L = this.track.data.lengthM;
    const scSample = this.track.sampleAtS(this.scCarS);
    const scCruiseSpeed = clamp(scSample.baseSpeedMs * 0.56, 20, 56);

    // Keep SC 55-120m ahead of leader once bunched
    const distAheadOfLeader = this.track.forwardDistance(leader.s, this.scCarS);
    if (distAheadOfLeader > 220 && distAheadOfLeader < L * 0.6) {
      this.scCarSpeedMs = scCruiseSpeed * 0.72;
    } else if (distAheadOfLeader < 45 || distAheadOfLeader > L * 0.6) {
      this.scCarSpeedMs = scCruiseSpeed * 1.15;
    } else {
      this.scCarSpeedMs = scCruiseSpeed;
    }
    this.scCarS = this.track.wrapS(this.scCarS + this.scCarSpeedMs * dt);

    // Track leader lap completions under SC
    if (leader.lap > this.scLeadLapTracker) {
      this.scLeadLapTracker = leader.lap;
      if (this.scInThisLap) {
        // SC entered pit lane at end of previous lap -> green flag restart!
        this.flag = 'GREEN';
        this.scInThisLap = false;
        this.scLapsRemaining = 0;
        this.drsRestartLockLap = leader.lap; // DRS locked for 1 full lap after SC restart
        this.callbacks.emitEvent({
          lap: leader.lap,
          category: 'FIA',
          severity: 'info',
          title: 'GREEN FLAG · SC 重启',
          detail: '领跑车通过控制线，比赛恢复（本圈禁用 DRS）',
        });
        return;
      }

      // Check pack bunched before decrementing last lap
      const maxActiveGap = this.getMaxLeadPackGapSec(allCars);
      if (this.scLapsRemaining > 1 || maxActiveGap < 18) {
        this.scLapsRemaining = Math.max(1, this.scLapsRemaining - 1);
      }
    }

    // FIA Art. 55.13: Wave lapped cars past SC when 2 laps remain and pack is bunched
    if (!this.scUnlapDone && this.scLapsRemaining <= 2 && this.getMaxLeadPackGapSec(allCars) < 22) {
      this.scUnlapDone = true;
      let unlappedCount = 0;
      for (const car of allCars) {
        if (!car.retired && !car.disqualified && car.pitPhase === 'ON_TRACK' && car.lap < leader.lap) {
          car.lap = leader.lap;
          car.totalDistanceM = Math.max(
            car.totalDistanceM,
            (leader.lap - 1) * L + Math.max(0, leader.s - 320 - unlappedCount * 14)
          );
          car.s = this.track.wrapS(car.totalDistanceM);
          unlappedCount++;
        }
      }
      if (unlappedCount > 0) {
        this.callbacks.emitEvent({
          lap: leader.lap,
          category: 'FIA',
          severity: 'info',
          title: 'LAPPED CARS MAY OVERTAKE',
          detail: `${unlappedCount} 辆被套圈赛车已获准超越安全车解套`,
        });
      }
    }

    // Broadcast SAFETY CAR IN THIS LAP only during first half of final SC lap
    const leaderLapProgress = leader.s / L;
    if (this.scLapsRemaining === 1 && !this.scInThisLap && leaderLapProgress < 0.45) {
      this.scInThisLap = true;
      this.callbacks.emitEvent({
        lap: leader.lap,
        category: 'FIA',
        severity: 'warning',
        title: 'SAFETY CAR IN THIS LAP',
        detail: '安全车将于本圈末返回维修区，注意领跑车压车重启节奏',
      });
    }
  }

  private getMaxLeadPackGapSec(allCars: CarState[]): number {
    let maxGap = 0;
    for (const c of allCars) {
      if (!c.retired && !c.disqualified && c.pitPhase === 'ON_TRACK') {
        if (c.gapToLeaderSec > maxGap) maxGap = c.gapToLeaderSec;
      }
    }
    return maxGap;
  }

  isMiniSectorYellow(miniSector: number): { yellow: boolean; doubleWaved: boolean } {
    const found = this.yellowSectors.find((y) => y.miniSector === miniSector);
    if (!found) return { yellow: false, doubleWaved: false };
    return { yellow: true, doubleWaved: found.doubleWaved };
  }

  /**
   * Executes Red Flag free tyre changes, front-wing repair, gap reset, and Standing/Rolling restart.
   */
  resumeFromRedFlag(
    allCars: CarState[],
    decisions: RedFlagCarDecision[],
    trackWetness: number,
    leaderLap: number
  ): void {
    if (this.flag !== 'RED_FLAG') return;

    const decisionMap = new Map(decisions.map((d) => [d.carId, d]));
    const activeCars = allCars
      .filter((c) => !c.retired && !c.disqualified)
      .sort((a, b) => a.position - b.position);

    const restartType: 'STANDING' | 'ROLLING' = trackWetness >= 50 ? 'ROLLING' : 'STANDING';
    const L = this.track.data.lengthM;

    for (let idx = 0; idx < activeCars.length; idx++) {
      const car = activeCars[idx]!;
      const decision = decisionMap.get(car.id);

      // FIA Red Flag rule: free tyre change + minor damage repair (zero time loss)
      if (decision) {
        if (decision.compound !== car.compound) {
          const prevStint = car.stints[car.stints.length - 1];
          if (prevStint) prevStint.endLap = car.lap;
          car.compound = decision.compound;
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
        }
        car.tyreLife = 100;
        car.tyreTempC = 76;
        car.stintLaps = 0;
        car.driveMode = decision.driveMode;
        car.releasePolicy = decision.releasePolicy;
      } else {
        car.tyreLife = 100;
        car.tyreTempC = 76;
      }

      car.frontWingDamaged = false;
      car.pitPhase = 'ON_TRACK';
      car.pitOrderPending = false;
      car.redFlagParked = false;
      car.gapToLeaderSec = 0;
      car.intervalSec = 0;

      // Reset cars cleanly onto staggered grid (Standing) or single-file queue (Rolling)
      if (restartType === 'STANDING') {
        const backOffsetM = 12 + idx * 8.0;
        car.s = this.track.wrapS(L - backOffsetM);
        car.prevS = car.s;
        car.d = idx % 2 === 0 ? -2.2 : 2.2;
        car.prevD = car.d;
        car.speedMs = 0;
        car.lap = leaderLap;
        car.totalDistanceM = (leaderLap - 1) * L - backOffsetM;
      } else {
        const backOffsetM = 60 + idx * 14.0;
        car.s = this.track.wrapS(L - backOffsetM);
        car.prevS = car.s;
        car.d = 0;
        car.prevD = 0;
        car.speedMs = 38;
        car.lap = leaderLap;
        car.totalDistanceM = (leaderLap - 1) * L - backOffsetM;
      }
    }

    this.redFlagAwaitingResume = false;
    this.redFlagReason = null;
    this.redFlagPendingRestartType = null;

    if (restartType === 'STANDING') {
      this.flag = 'GREEN';
      this.drsRestartLockLap = leaderLap;
      this.callbacks.emitEvent({
        lap: leaderLap,
        category: 'FIA',
        severity: 'info',
        title: 'STANDING RESTART · 静态重启',
        detail: '全员完成免费换胎，秒差归零，五灯熄灭发车！',
      });
    } else {
      this.flag = 'SC';
      this.scLapsRemaining = 1;
      this.scInThisLap = true;
      this.scUnlapDone = true;
      this.scLeadLapTracker = leaderLap;
      this.scCarS = this.track.wrapS(L - 20);
      this.scCarSpeedMs = 42;
      this.drsRestartLockLap = leaderLap + 1;
      this.callbacks.emitEvent({
        lap: leaderLap,
        category: 'FIA',
        severity: 'warning',
        title: 'ROLLING RESTART · 滚动重启',
        detail: '赛道积水 ≥ 50%，安全车带领滚动重启，秒差归零',
      });
    }
  }

  getSnapshot(): RaceControlState {
    return {
      flag: this.flag,
      yellowSectors: this.yellowSectors.map((y) => ({ ...y })),
      vscSubState: this.vscSubState,
      scLapsRemaining: this.scLapsRemaining,
      scInThisLap: this.scInThisLap,
      scUnlapDone: this.scUnlapDone,
      scCarS: this.scCarS,
      scCarSpeedMs: this.scCarSpeedMs,
      drsRestartLockLap: this.drsRestartLockLap,
      redFlagReason: this.redFlagReason,
      redFlagAwaitingResume: this.redFlagAwaitingResume,
      redFlagPendingRestartType: this.redFlagPendingRestartType,
      twoCompoundWarningIssued: this.twoCompoundWarningIssued,
    };
  }
}
