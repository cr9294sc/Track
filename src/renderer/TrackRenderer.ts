import type { CarState, GhostRejoinInfo, RaceControlState, TrackData, WeatherState } from '@/engine/types';
import type { TrackGeometry } from '@/engine/TrackGeometry';
import { clamp, lerp } from '@/engine/math';

interface CameraState {
  zoom: number;
  panX: number;
  panY: number;
}

interface RainDrop {
  x: number;
  y: number;
  len: number;
  speed: number;
}

/**
 * Dual-layer HTML5 Canvas 2D renderer in Apple Light Minimalist architectural style.
 * - Offscreen staticCanvas caches asphalt, curbs, S1/S2/S3 lines, pit lane & 10 Pit Boxes, and Suzuka lower/upper bridge deck.
 * - Dynamic layer draws weather rain/wet sheen, DRS zones, blinking yellow mini-sectors, ghost rejoin, SC, and 20 cars with Z-order overpass layering.
 */
export class TrackRenderer {
  private readonly trackGeom: TrackGeometry;
  private readonly track: TrackData;
  private readonly staticCanvas: HTMLCanvasElement;
  private readonly staticCtx: CanvasRenderingContext2D;

  private viewportWidth = 800;
  private viewportHeight = 600;
  private dpr = 1;
  private baseScale = 1;
  private camera: CameraState = { zoom: 1, panX: 0, panY: 0 };
  private followCarId: string | null = null;
  private staticDirty = true;

  private readonly rainDrops: RainDrop[] = [];

  constructor(trackGeom: TrackGeometry) {
    this.trackGeom = trackGeom;
    this.track = trackGeom.data;
    this.staticCanvas = document.createElement('canvas');
    const ctx = this.staticCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to initialize offscreen 2D canvas context');
    }
    this.staticCtx = ctx;

    for (let i = 0; i < 90; i++) {
      this.rainDrops.push({
        x: Math.random(),
        y: Math.random(),
        len: 10 + Math.random() * 14,
        speed: 0.7 + Math.random() * 0.6,
      });
    }
  }

  resize(width: number, height: number, dpr: number): void {
    const safeW = Math.max(100, Math.floor(width));
    const safeH = Math.max(100, Math.floor(height));
    const safeDpr = clamp(dpr || 1, 1, 3);
    if (safeW === this.viewportWidth && safeH === this.viewportHeight && safeDpr === this.dpr) {
      return;
    }

    this.viewportWidth = safeW;
    this.viewportHeight = safeH;
    this.dpr = safeDpr;

    const bounds = this.track.bounds;
    const spanX = Math.max(100, bounds.maxX - bounds.minX);
    const spanY = Math.max(100, bounds.maxY - bounds.minY);
    this.baseScale = Math.min((safeW * 0.88) / spanX, (safeH * 0.86) / spanY);

    this.staticCanvas.width = Math.floor(safeW * safeDpr);
    this.staticCanvas.height = Math.floor(safeH * safeDpr);
    this.staticDirty = true;
  }

  setFollowCar(carId: string | null): void {
    this.followCarId = carId;
    if (carId === null) {
      this.staticDirty = true;
    }
  }

  getZoom(): number {
    return this.camera.zoom;
  }

  zoomAt(factor: number, screenX: number, screenY: number): void {
    const prevZoom = this.camera.zoom;
    const nextZoom = clamp(prevZoom * factor, 0.7, 6.0);
    if (nextZoom === prevZoom) return;

    if (!this.followCarId) {
      const cx = this.viewportWidth / 2;
      const cy = this.viewportHeight / 2;
      const dx = screenX - cx - this.camera.panX;
      const dy = screenY - cy - this.camera.panY;
      const ratio = nextZoom / prevZoom;
      this.camera.panX -= dx * (ratio - 1);
      this.camera.panY -= dy * (ratio - 1);
    }
    this.camera.zoom = nextZoom;
    this.staticDirty = true;
  }

  panBy(dx: number, dy: number): void {
    if (this.followCarId) {
      this.followCarId = null;
    }
    this.camera.panX += dx;
    this.camera.panY += dy;
    this.staticDirty = true;
  }

  resetCamera(): void {
    this.followCarId = null;
    this.camera = { zoom: 1, panX: 0, panY: 0 };
    this.staticDirty = true;
  }

  private worldToScreen(wx: number, wy: number): [number, number] {
    const scale = this.baseScale * this.camera.zoom;
    const cx = this.viewportWidth / 2 + this.camera.panX;
    const cy = this.viewportHeight / 2 + this.camera.panY;
    return [cx + wx * scale, cy + wy * scale];
  }

  private rebuildStaticLayer(): void {
    const ctx = this.staticCtx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.viewportWidth, this.viewportHeight);

    // Apple architectural light blueprint backdrop
    ctx.fillStyle = '#F5F5F7';
    ctx.fillRect(0, 0, this.viewportWidth, this.viewportHeight);

    // Subtle hairline grid
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.025)';
    ctx.lineWidth = 1;
    const gridStep = 48;
    ctx.beginPath();
    for (let x = gridStep; x < this.viewportWidth; x += gridStep) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, this.viewportHeight);
    }
    for (let y = gridStep; y < this.viewportHeight; y += gridStep) {
      ctx.moveTo(0, y);
      ctx.lineTo(this.viewportWidth, y);
    }
    ctx.stroke();

    const scale = this.baseScale * this.camera.zoom;
    const roadWidthPx = clamp(12.5 * this.camera.zoom, 9, 26);

    // 1. Draw Pit Lane (Fast Lane + 10 Pit Boxes) underneath track entry/exit blends
    this.drawPitLaneStatic(ctx, roadWidthPx);

    // 2. Draw Main Circuit (respecting Suzuka Figure-8 overpass if present)
    const overpass = this.track.overpass;
    if (!overpass) {
      this.drawMainTrackSpan(ctx, 0, this.track.sampleCount - 1, true, roadWidthPx);
    } else {
      const upperWindow = overpass.halfWindowM;
      // Draw non-upper-bridge segments first (includes lower pass)
      this.drawFilteredTrackSegments(ctx, roadWidthPx, (s) => !this.isInOverpassWindow(s, overpass.upperS, upperWindow));

      // Bridge shadow under upper deck
      this.drawBridgeDeckShadow(ctx, overpass.upperS, upperWindow, roadWidthPx);

      // Draw upper overpass deck cleanly on top
      this.drawFilteredTrackSegments(ctx, roadWidthPx, (s) => this.isInOverpassWindow(s, overpass.upperS, upperWindow));
    }

    // 3. Sector markers (S1 / S2 / S3) & Start/Finish Checkered Line
    this.drawSectorMarkers(ctx, roadWidthPx);

    // 4. Corner labels when zoomed or well-spaced
    this.drawCornerLabels(ctx, scale);

    this.staticDirty = false;
  }

  private isInOverpassWindow(s: number, centerS: number, halfWindowM: number): boolean {
    const L = this.track.lengthM;
    const diff = Math.abs(((s - centerS + L * 1.5) % L) - L * 0.5);
    return diff <= halfWindowM;
  }

  private drawPitLaneStatic(ctx: CanvasRenderingContext2D, roadWidthPx: number): void {
    const pit = this.track.pitSpline;
    const n = pit.pitX.length;
    if (n < 2) return;

    // Pit lane curb/border
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const [sx, sy] = this.worldToScreen(pit.pitX[i] ?? 0, pit.pitY[i] ?? 0);
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.14)';
    ctx.lineWidth = Math.max(4.5, roadWidthPx * 0.56);
    ctx.stroke();

    ctx.strokeStyle = '#636366';
    ctx.lineWidth = Math.max(3, roadWidthPx * 0.42);
    ctx.stroke();

    // Pit speed limit dashed indicator line
    const dsPit = pit.pitLengthM / (n - 1);
    const iStart = Math.max(0, Math.floor(pit.pitLimitStartSp / dsPit));
    const iEnd = Math.min(n - 1, Math.ceil(pit.pitLimitEndSp / dsPit));
    ctx.beginPath();
    for (let i = iStart; i <= iEnd; i++) {
      const [sx, sy] = this.worldToScreen(pit.pitX[i] ?? 0, pit.pitY[i] ?? 0);
      if (i === iStart) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    // 10 Team Pit Boxes
    const boxSize = clamp(3.4 * this.camera.zoom, 2.5, 7);
    for (const box of pit.pitBoxes) {
      const [bx, by] = this.worldToScreen(box.x, box.y);
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.rect(bx - boxSize, by - boxSize * 0.65, boxSize * 2, boxSize * 1.3);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawMainTrackSpan(
    ctx: CanvasRenderingContext2D,
    startIdx: number,
    endIdx: number,
    closed: boolean,
    roadWidthPx: number
  ): void {
    const sp = this.track.mainSpline;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = startIdx; i <= endIdx; i++) {
      const [sx, sy] = this.worldToScreen(sp.x[i] ?? 0, sp.y[i] ?? 0);
      if (i === startIdx) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    if (closed) ctx.closePath();

    // Soft outer border / curb
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
    ctx.lineWidth = roadWidthPx + 4;
    ctx.stroke();

    // Crisp architectural asphalt
    ctx.strokeStyle = '#2C2C2E';
    ctx.lineWidth = roadWidthPx;
    ctx.stroke();

    // Subtle centerline
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  private drawFilteredTrackSegments(
    ctx: CanvasRenderingContext2D,
    roadWidthPx: number,
    predicate: (s: number) => boolean
  ): void {
    const sp = this.track.mainSpline;
    const n = this.track.sampleCount;
    const ds = this.track.ds;

    const drawPass = (stroke: string, width: number) => {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.beginPath();
      let drawing = false;
      for (let i = 0; i <= n; i++) {
        const idx = i % n;
        const s = idx * ds;
        const [sx, sy] = this.worldToScreen(sp.x[idx] ?? 0, sp.y[idx] ?? 0);
        if (predicate(s)) {
          if (!drawing) {
            ctx.moveTo(sx, sy);
            drawing = true;
          } else {
            ctx.lineTo(sx, sy);
          }
        } else {
          drawing = false;
        }
      }
      ctx.stroke();
      ctx.restore();
    };

    drawPass('rgba(0, 0, 0, 0.16)', roadWidthPx + 4);
    drawPass('#2C2C2E', roadWidthPx);
    drawPass('rgba(255, 255, 255, 0.16)', 1);
  }

  private drawBridgeDeckShadow(
    ctx: CanvasRenderingContext2D,
    upperS: number,
    halfWindowM: number,
    roadWidthPx: number
  ): void {
    const sp = this.track.mainSpline;
    const n = this.track.sampleCount;
    const ds = this.track.ds;
    ctx.save();
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.lineWidth = roadWidthPx + 10;
    ctx.beginPath();
    let drawing = false;
    for (let i = 0; i < n; i++) {
      const s = i * ds;
      if (this.isInOverpassWindow(s, upperS, halfWindowM)) {
        const [sx, sy] = this.worldToScreen(sp.x[i] ?? 0, sp.y[i] ?? 0);
        if (!drawing) {
          ctx.moveTo(sx, sy);
          drawing = true;
        } else {
          ctx.lineTo(sx, sy);
        }
      } else {
        drawing = false;
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawSectorMarkers(ctx: CanvasRenderingContext2D, roadWidthPx: number): void {
    const L = this.track.lengthM;
    const markers = [
      { s: 0, label: 'S/F', isStart: true },
      { s: L * this.track.sectorSplits[0], label: 'S1', isStart: false },
      { s: L * this.track.sectorSplits[1], label: 'S2', isStart: false },
    ];

    for (const m of markers) {
      const sample = this.trackGeom.sampleAtS(m.s);
      const halfW = roadWidthPx * 0.65;
      const [cx, cy] = this.worldToScreen(sample.x, sample.y);
      const x1 = cx - sample.nx * halfW;
      const y1 = cy - sample.ny * halfW;
      const x2 = cx + sample.nx * halfW;
      const y2 = cy + sample.ny * halfW;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.strokeStyle = m.isStart ? '#FFFFFF' : '#0071E3';
      ctx.lineWidth = m.isStart ? 3 : 2;
      if (m.isStart) ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Small architectural tag
      ctx.font = '600 10px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillStyle = m.isStart ? '#1D1D1F' : '#0071E3';
      ctx.textAlign = 'center';
      ctx.fillText(m.label, cx + sample.nx * (halfW + 11), cy + sample.ny * (halfW + 11) + 3);
      ctx.restore();
    }
  }

  private drawCornerLabels(ctx: CanvasRenderingContext2D, scale: number): void {
    if (this.camera.zoom < 1.1) return;
    ctx.save();
    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const c of this.track.corners) {
      const [sx, sy] = this.worldToScreen(c.x, c.y);
      const label = c.name;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.12)';
      ctx.lineWidth = 1;
      const w = 22;
      const h = 15;
      ctx.beginPath();
      ctx.roundRect(sx - w / 2, sy - h / 2, w, h, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#515154';
      ctx.fillText(label, sx, sy + 0.5);
    }
    ctx.restore();
    void scale;
  }

  /**
   * Renders the dynamic 60 FPS frame with sub-step interpolation.
   */
  renderFrame(
    dynamicCtx: CanvasRenderingContext2D,
    cars: CarState[],
    weather: WeatherState,
    raceControl: RaceControlState,
    ghostRejoins: GhostRejoinInfo[],
    alpha: number,
    nowMs: number,
    reducedMotion: boolean
  ): void {
    // Camera follow update
    if (this.followCarId) {
      const targetCar = cars.find((c) => c.id === this.followCarId && !c.retired);
      if (targetCar) {
        const interpPos = this.getInterpolatedCarPosition(targetCar, alpha);
        const scale = this.baseScale * this.camera.zoom;
        const desiredPanX = -interpPos.x * scale;
        const desiredPanY = -interpPos.y * scale;
        if (Math.hypot(desiredPanX - this.camera.panX, desiredPanY - this.camera.panY) > 0.5) {
          this.camera.panX = lerp(this.camera.panX, desiredPanX, 0.25);
          this.camera.panY = lerp(this.camera.panY, desiredPanY, 0.25);
          this.staticDirty = true;
        }
      }
    }

    if (this.staticDirty) {
      this.rebuildStaticLayer();
    }

    dynamicCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    dynamicCtx.clearRect(0, 0, this.viewportWidth, this.viewportHeight);
    dynamicCtx.drawImage(this.staticCanvas, 0, 0, this.viewportWidth, this.viewportHeight);

    const roadWidthPx = clamp(12.5 * this.camera.zoom, 9, 26);

    // 1. Wet track sheen overlay
    if (weather.trackWetness > 5) {
      this.drawWetSheen(dynamicCtx, weather.trackWetness, roadWidthPx);
    }

    // 2. DRS zone highlights (emerald green when enabled, muted dashed when wet-disabled)
    this.drawDrsZones(dynamicCtx, weather.drsWetDisabled, raceControl);

    // 3. Local Yellow / Double Yellow mini-sector pulsing highlights
    if (raceControl.yellowSectors.length > 0) {
      this.drawYellowSectors(dynamicCtx, raceControl, roadWidthPx, nowMs, reducedMotion);
    }

    // 4. Ghost Rejoin markers for player cars
    for (const ghost of ghostRejoins) {
      const playerCar = cars.find((c) => c.id === ghost.carId);
      if (playerCar && playerCar.pitOrderPending) {
        this.drawGhostRejoin(dynamicCtx, ghost, playerCar);
      }
    }

    // 5. Safety Car + 20 Cars (with Suzuka overpass Z-Order splitting)
    const overpass = this.track.overpass;
    if (!overpass) {
      this.drawCarsAndSc(dynamicCtx, cars, raceControl, alpha, () => true);
    } else {
      const upperWin = overpass.halfWindowM;
      // Lower layer cars (including lower crossing)
      this.drawCarsAndSc(
        dynamicCtx,
        cars,
        raceControl,
        alpha,
        (car) => car.pitPhase !== 'ON_TRACK' || !this.isInOverpassWindow(car.s, overpass.upperS, upperWin)
      );
      // Re-stamp upper bridge deck over lower-layer cars
      this.drawFilteredTrackSegments(
        dynamicCtx,
        roadWidthPx,
        (s) => this.isInOverpassWindow(s, overpass.upperS, upperWin)
      );
      // Upper bridge cars on top
      this.drawCarsAndSc(
        dynamicCtx,
        cars,
        raceControl,
        alpha,
        (car) => car.pitPhase === 'ON_TRACK' && this.isInOverpassWindow(car.s, overpass.upperS, upperWin)
      );
    }

    // 6. Lightweight rain particle streaks
    if (weather.rainIntensity > 8 && !reducedMotion) {
      this.drawRainParticles(dynamicCtx, weather.rainIntensity);
    }
  }

  private drawWetSheen(ctx: CanvasRenderingContext2D, wetness: number, roadWidthPx: number): void {
    const sp = this.track.mainSpline;
    const n = this.track.sampleCount;
    const alpha = clamp((wetness / 100) * 0.42, 0.04, 0.42);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < n; i += 2) {
      const [sx, sy] = this.worldToScreen(sp.x[i] ?? 0, sp.y[i] ?? 0);
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.strokeStyle = `rgba(0, 122, 255, ${alpha.toFixed(3)})`;
    ctx.lineWidth = roadWidthPx * 0.78;
    ctx.stroke();
    ctx.restore();
  }

  private drawDrsZones(
    ctx: CanvasRenderingContext2D,
    wetDisabled: boolean,
    raceControl: RaceControlState
  ): void {
    const disabled = wetDisabled || raceControl.flag === 'VSC' || raceControl.flag === 'SC' || raceControl.flag === 'RED_FLAG';
    const L = this.track.lengthM;
    const sp = this.track.mainSpline;
    const ds = this.track.ds;
    const n = this.track.sampleCount;

    ctx.save();
    ctx.lineWidth = 3;
    ctx.strokeStyle = disabled ? 'rgba(142, 142, 147, 0.45)' : 'rgba(52, 199, 89, 0.85)';
    if (disabled) ctx.setLineDash([4, 4]);

    for (const z of this.track.drsZones) {
      ctx.beginPath();
      const span = z.endS >= z.startS ? z.endS - z.startS : L - z.startS + z.endS;
      const steps = Math.max(4, Math.floor(span / ds));
      const startIdx = Math.floor(z.startS / ds) % n;
      for (let k = 0; k <= steps; k++) {
        const idx = (startIdx + k) % n;
        const ox = (sp.x[idx] ?? 0) + (sp.nx[idx] ?? 0) * 9;
        const oy = (sp.y[idx] ?? 0) + (sp.ny[idx] ?? 0) * 9;
        const [sx, sy] = this.worldToScreen(ox, oy);
        if (k === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawYellowSectors(
    ctx: CanvasRenderingContext2D,
    raceControl: RaceControlState,
    roadWidthPx: number,
    nowMs: number,
    reducedMotion: boolean
  ): void {
    const pulse = reducedMotion ? 0.75 : 0.48 + 0.42 * Math.abs(Math.sin(nowMs * 0.006));
    const n = this.track.sampleCount;
    const sp = this.track.mainSpline;
    const count = this.track.miniSectorCount;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const ys of raceControl.yellowSectors) {
      const i0 = Math.floor((ys.miniSector / count) * n);
      const i1 = Math.floor(((ys.miniSector + 1) / count) * n);
      ctx.beginPath();
      for (let i = i0; i <= i1; i++) {
        const idx = i % n;
        const [sx, sy] = this.worldToScreen(sp.x[idx] ?? 0, sp.y[idx] ?? 0);
        if (i === i0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.strokeStyle = ys.doubleWaved
        ? `rgba(255, 149, 0, ${pulse.toFixed(2)})`
        : `rgba(255, 204, 0, ${pulse.toFixed(2)})`;
      ctx.lineWidth = roadWidthPx + 6;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawGhostRejoin(
    ctx: CanvasRenderingContext2D,
    ghost: GhostRejoinInfo,
    car: CarState
  ): void {
    const sample = this.trackGeom.sampleAtS(ghost.projectedS);
    const [gx, gy] = this.worldToScreen(sample.x, sample.y);
    const r = clamp(6 * Math.sqrt(this.camera.zoom), 5, 10);

    ctx.save();
    ctx.beginPath();
    ctx.arc(gx, gy, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.fill();
    ctx.setLineDash([3, 2]);
    ctx.strokeStyle = car.teamColor;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = '700 9px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillStyle = '#1D1D1F';
    ctx.textAlign = 'center';
    ctx.fillText(`出站 P${ghost.projectedPos}`, gx, gy - r - 5);
    ctx.restore();
  }

  private getInterpolatedCarPosition(car: CarState, alpha: number): { x: number; y: number } {
    if (car.pitPhase === 'ON_TRACK') {
      const L = this.track.lengthM;
      let deltaS = car.s - car.prevS;
      if (deltaS < -L * 0.5) deltaS += L;
      if (deltaS > L * 0.5) deltaS -= L;
      const interpS = this.trackGeom.wrapS(car.prevS + deltaS * alpha);
      const interpD = lerp(car.prevD, car.d, alpha);
      const sample = this.trackGeom.sampleAtS(interpS);
      return {
        x: sample.x + sample.nx * interpD,
        y: sample.y + sample.ny * interpD,
      };
    }

    const interpSp = lerp(car.prevSPit, car.sPit, alpha);
    const interpD = lerp(car.prevD, car.d, alpha);
    const pitSample = this.trackGeom.samplePitAtSp(interpSp, interpD);
    return { x: pitSample.x, y: pitSample.y };
  }

  private drawCarsAndSc(
    ctx: CanvasRenderingContext2D,
    cars: CarState[],
    raceControl: RaceControlState,
    alpha: number,
    filter: (car: CarState) => boolean
  ): void {
    // Draw Safety Car if active
    if (raceControl.flag === 'SC') {
      const scSample = this.trackGeom.sampleAtS(raceControl.scCarS);
      const scDummy = {
        pitPhase: 'ON_TRACK' as const,
        s: raceControl.scCarS,
      } as CarState;
      if (filter(scDummy)) {
        const [sx, sy] = this.worldToScreen(scSample.x, scSample.y);
        ctx.save();
        ctx.fillStyle = '#30D158';
        ctx.strokeStyle = '#1D1D1F';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(sx - 11, sy - 7, 22, 14, 4);
        ctx.fill();
        ctx.stroke();

        ctx.font = '800 8px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillStyle = '#1D1D1F';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('SC', sx, sy + 0.5);
        ctx.restore();
      }
    }

    // Draw AI cars first, then player cars on top
    const ordered = [...cars]
      .filter((c) => !c.retired && filter(c))
      .sort((a, b) => Number(a.isPlayer) - Number(b.isPlayer));

    const baseR = clamp(5.2 * Math.sqrt(this.camera.zoom), 4.5, 9.5);

    for (const car of ordered) {
      const worldPos = this.getInterpolatedCarPosition(car, alpha);
      const [sx, sy] = this.worldToScreen(worldPos.x, worldPos.y);
      const r = car.isPlayer ? baseR + 1.4 : baseR;

      ctx.save();
      // Player highlight halo
      if (car.isPlayer || car.id === this.followCarId) {
        ctx.beginPath();
        ctx.arc(sx, sy, r + 3.5, 0, Math.PI * 2);
        ctx.fillStyle = car.id === this.followCarId ? 'rgba(0, 113, 227, 0.25)' : 'rgba(29, 29, 31, 0.16)';
        ctx.fill();
      }

      // Main car dot
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fillStyle = car.teamColor;
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = car.isPlayer ? 2 : 1.3;
      ctx.stroke();

      // Braking red dot accent or pit hold amber indicator
      if (car.pitPhase === 'PIT_RELEASE_WAIT') {
        ctx.beginPath();
        ctx.arc(sx, sy, r + 2, 0, Math.PI * 2);
        ctx.strokeStyle = '#FF9500';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (car.isBraking && this.camera.zoom >= 1.3) {
        ctx.beginPath();
        ctx.arc(sx, sy, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = '#FF3B30';
        ctx.fill();
      }

      // Label for player cars, top 3, or when zoomed in
      if (car.isPlayer || car.position <= 3 || this.camera.zoom >= 1.5 || car.id === this.followCarId) {
        const label = car.isPlayer ? `${car.code} P${car.position}` : car.code;
        ctx.font = '700 9px -apple-system, BlinkMacSystemFont, sans-serif';
        const metrics = ctx.measureText(label);
        const padX = 4;
        const pillW = metrics.width + padX * 2;
        const pillH = 14;
        const lx = sx;
        const ly = sy - r - 10;

        ctx.fillStyle = car.isPlayer ? '#1D1D1F' : 'rgba(255, 255, 255, 0.90)';
        ctx.strokeStyle = car.isPlayer ? 'transparent' : 'rgba(0, 0, 0, 0.12)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(lx - pillW / 2, ly - pillH / 2, pillW, pillH, 4);
        ctx.fill();
        if (!car.isPlayer) ctx.stroke();

        ctx.fillStyle = car.isPlayer ? '#FFFFFF' : '#1D1D1F';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, lx, ly + 0.5);
      }

      ctx.restore();
    }
  }

  private drawRainParticles(ctx: CanvasRenderingContext2D, intensity: number): void {
    const activeCount = Math.floor((intensity / 100) * this.rainDrops.length);
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 122, 255, 0.28)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (let i = 0; i < activeCount; i++) {
      const drop = this.rainDrops[i]!;
      drop.x = (drop.x + 0.003 * drop.speed) % 1;
      drop.y = (drop.y + 0.018 * drop.speed) % 1;
      const px = drop.x * this.viewportWidth;
      const py = drop.y * this.viewportHeight;
      ctx.moveTo(px, py);
      ctx.lineTo(px - 3, py + drop.len);
    }
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Hit-tests the nearest car on screen for click-to-follow.
   */
  findCarAtScreenPoint(cars: CarState[], sx: number, sy: number, alpha: number): string | null {
    let bestId: string | null = null;
    let bestDist = 18;
    for (const car of cars) {
      if (car.retired) continue;
      const pos = this.getInterpolatedCarPosition(car, alpha);
      const [cx, cy] = this.worldToScreen(pos.x, pos.y);
      const d = Math.hypot(cx - sx, cy - sy);
      if (d < bestDist) {
        bestDist = d;
        bestId = car.id;
      }
    }
    return bestId;
  }
}
