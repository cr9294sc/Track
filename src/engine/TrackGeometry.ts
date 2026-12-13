import type { CarState, TrackData } from './types';
import { clamp, lerp, safeDivide } from './math';

export interface TrackSample {
  s: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  kappa: number;
  isCorner: boolean;
  brakeZone: boolean;
  sector: 1 | 2 | 3;
  miniSector: number;
  drsZoneIndex: number; // -1 if outside any DRS activation zone
  baseSpeedMs: number;
}

export interface PitSample {
  sPit: number;
  x: number;
  y: number;
  nx: number;
  ny: number;
}

/**
 * Wraps arc-length geometry, Forward-Backward speed envelope, and Pit Lane coordinate mapping.
 */
export class TrackGeometry {
  readonly data: TrackData;
  readonly baseSpeedProfile: Float64Array;
  readonly paceScale: number;
  readonly referenceLapTimeSec: number;

  constructor(data: TrackData) {
    this.data = data;
    const rawProfile = this.computeVelocityProfile(1.0);
    const rawLapTime = this.integrateLapTime(rawProfile);
    // Calibrate per-track aero/power paceScale so Balanced Medium dry lap matches targetDryLapSec.
    // Slight 0.992 adjustment compensates for discrete dt=0.05s longitudinal tracking lag.
    this.paceScale = safeDivide(rawLapTime, data.targetDryLapSec, 1.0) * 1.008;
    this.baseSpeedProfile = this.computeVelocityProfile(this.paceScale);
    this.referenceLapTimeSec = this.integrateLapTime(this.baseSpeedProfile);
  }

  wrapS(s: number): number {
    const L = this.data.lengthM;
    const mod = s % L;
    return mod < 0 ? mod + L : mod;
  }

  /**
   * Signed forward distance from sA to sB along track direction in [0, L).
   */
  forwardDistance(sFrom: number, sTo: number): number {
    return this.wrapS(sTo - sFrom);
  }

  isSInWrappedRange(s: number, startS: number, endS: number): boolean {
    const ws = this.wrapS(s);
    const a = this.wrapS(startS);
    const b = this.wrapS(endS);
    if (a <= b) {
      return ws >= a && ws <= b;
    }
    return ws >= a || ws <= b;
  }

  getSectorForS(s: number): 1 | 2 | 3 {
    const ratio = this.wrapS(s) / this.data.lengthM;
    if (ratio < this.data.sectorSplits[0]) return 1;
    if (ratio < this.data.sectorSplits[1]) return 2;
    return 3;
  }

  getMiniSectorForS(s: number): number {
    const ratio = this.wrapS(s) / this.data.lengthM;
    return clamp(Math.floor(ratio * this.data.miniSectorCount), 0, this.data.miniSectorCount - 1);
  }

  getDrsZoneIndex(s: number): number {
    for (let i = 0; i < this.data.drsZones.length; i++) {
      const z = this.data.drsZones[i];
      if (z && this.isSInWrappedRange(s, z.startS, z.endS)) {
        return i;
      }
    }
    return -1;
  }

  sampleAtS(sInput: number): TrackSample {
    const n = this.data.sampleCount;
    const s = this.wrapS(sInput);
    const fIdx = (s / this.data.lengthM) * n;
    const i0 = Math.floor(fIdx) % n;
    const i1 = (i0 + 1) % n;
    const t = fIdx - Math.floor(fIdx);

    const sp = this.data.mainSpline;
    const x = lerp(sp.x[i0] ?? 0, sp.x[i1] ?? 0, t);
    const y = lerp(sp.y[i0] ?? 0, sp.y[i1] ?? 0, t);
    const txRaw = lerp(sp.tx[i0] ?? 1, sp.tx[i1] ?? 1, t);
    const tyRaw = lerp(sp.ty[i0] ?? 0, sp.ty[i1] ?? 0, t);
    const tLen = Math.hypot(txRaw, tyRaw) || 1;
    const tx = txRaw / tLen;
    const ty = tyRaw / tLen;
    const nx = -ty;
    const ny = tx;

    const kappa = lerp(sp.kappa[i0] ?? 0, sp.kappa[i1] ?? 0, t);
    const isCorner = (sp.isCorner[i0] ?? 0) === 1;
    const brakeZone = (sp.brakeZone[i0] ?? 0) === 1;
    const baseSpeedMs = lerp(this.baseSpeedProfile[i0] ?? 60, this.baseSpeedProfile[i1] ?? 60, t);

    return {
      s,
      x,
      y,
      tx,
      ty,
      nx,
      ny,
      kappa,
      isCorner,
      brakeZone,
      sector: this.getSectorForS(s),
      miniSector: this.getMiniSectorForS(s),
      drsZoneIndex: this.getDrsZoneIndex(s),
      baseSpeedMs,
    };
  }

  samplePitAtSp(sPitInput: number, lateralOffsetM = 0): PitSample {
    const pit = this.data.pitSpline;
    const n = pit.pitX.length;
    const sPit = clamp(sPitInput, 0, pit.pitLengthM);
    const fIdx = clamp(safeDivide(sPit, pit.pitLengthM, 0) * (n - 1), 0, n - 1.0001);
    const i0 = Math.floor(fIdx);
    const i1 = Math.min(n - 1, i0 + 1);
    const t = fIdx - i0;

    const cx = lerp(pit.pitX[i0] ?? 0, pit.pitX[i1] ?? 0, t);
    const cy = lerp(pit.pitY[i0] ?? 0, pit.pitY[i1] ?? 0, t);
    const nx = lerp(pit.pitNx[i0] ?? 0, pit.pitNx[i1] ?? 0, t);
    const ny = lerp(pit.pitNy[i0] ?? 0, pit.pitNy[i1] ?? 0, t);
    const nLen = Math.hypot(nx, ny) || 1;

    return {
      sPit,
      x: cx + (nx / nLen) * lateralOffsetM,
      y: cy + (ny / nLen) * lateralOffsetM,
      nx: nx / nLen,
      ny: ny / nLen,
    };
  }

  /**
   * Computes world (x, y) position for a car whether on track or inside pit lane.
   */
  getCarWorldPosition(car: Pick<CarState, 'pitPhase' | 's' | 'd' | 'sPit' | 'teamIndex'>): {
    x: number;
    y: number;
  } {
    if (car.pitPhase === 'ON_TRACK') {
      const sample = this.sampleAtS(car.s);
      return {
        x: sample.x + sample.nx * car.d,
        y: sample.y + sample.ny * car.d,
      };
    }

    const pitSample = this.samplePitAtSp(car.sPit, car.d);
    return { x: pitSample.x, y: pitSample.y };
  }

  /**
   * Forward-Backward velocity envelope over curvature kappa(s).
   * Step 1: Lateral corner speed limit v_lim = min(v_max, sqrt(a_lat / |kappa|))
   * Step 2: Forward acceleration pass (2 laps wrap-around)
   * Step 3: Backward braking pass (2 laps wrap-around)
   */
  private computeVelocityProfile(paceScale: number): Float64Array {
    const n = this.data.sampleCount;
    const ds = this.data.ds;
    const kappa = this.data.mainSpline.kappa;

    const vMax = 94.5 * paceScale; // ~340 km/h
    const aLatBase = 37.0 * paceScale * paceScale; // ~3.8g high-downforce cornering
    const aBrk = 44.0 * paceScale * paceScale; // ~4.5g braking

    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const ak = Math.abs(kappa[i] ?? 0);
      if (ak < 1e-4) {
        v[i] = vMax;
      } else {
        // Slightly higher aero grip at high speed
        const vCorner = Math.sqrt(aLatBase / ak);
        v[i] = Math.min(vMax, Math.max(16.0 * paceScale, vCorner));
      }
    }

    // Two full circular sweeps guarantee periodic boundary convergence
    for (let pass = 0; pass < 2; pass++) {
      // Forward pass: longitudinal acceleration drops as speed approaches vMax
      for (let i = 0; i < n; i++) {
        const next = (i + 1) % n;
        const vCur = v[i] ?? 0;
        const speedRatio = clamp(vCur / vMax, 0, 1);
        const aAcc = (13.8 * (1 - 0.72 * speedRatio * speedRatio) + 2.5) * paceScale * paceScale;
        const vReachable = Math.sqrt(vCur * vCur + 2 * aAcc * ds);
        if (vReachable < (v[next] ?? vMax)) {
          v[next] = vReachable;
        }
      }

      // Backward pass: braking envelope
      for (let i = n - 1; i >= 0; i--) {
        const next = (i + 1) % n;
        const vNext = v[next] ?? 0;
        const vMaxEntry = Math.sqrt(vNext * vNext + 2 * aBrk * ds);
        if (vMaxEntry < (v[i] ?? vMax)) {
          v[i] = vMaxEntry;
        }
      }
    }

    return v;
  }

  private integrateLapTime(profile: Float64Array): number {
    let timeSec = 0;
    const ds = this.data.ds;
    for (let i = 0; i < profile.length; i++) {
      timeSec += ds / Math.max(profile[i] ?? 10, 5);
    }
    return timeSec;
  }
}
