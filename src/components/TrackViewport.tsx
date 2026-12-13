import { useEffect, useRef, useState } from 'react';
import { Crosshair, Maximize2, Radio, ZoomIn, ZoomOut } from 'lucide-react';
import type { SimulationSnapshot } from '@/engine/types';
import { TrackRenderer } from '@/renderer/TrackRenderer';
import { FIXED_DT_SEC, raceRuntime } from '@/store/useRaceStore';

interface TrackViewportProps {
  snapshot: SimulationSnapshot;
  followCarId: string | null;
  onSelectFollowCar: (carId: string | null) => void;
  onSyncSnapshot: () => void;
}

export function TrackViewport({
  snapshot,
  followCarId,
  onSelectFollowCar,
  onSyncSnapshot,
}: TrackViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<TrackRenderer | null>(null);
  const draggingRef = useRef<{ active: boolean; lastX: number; lastY: number; moved: boolean }>({
    active: false,
    lastX: 0,
    lastY: 0,
    moved: false,
  });

  const [zoomDisplay, setZoomDisplay] = useState(1.0);

  // Initialize TrackRenderer whenever track changes
  useEffect(() => {
    const sim = raceRuntime.sim;
    if (!sim) return;
    const renderer = new TrackRenderer(sim.track);
    rendererRef.current = renderer;

    const el = containerRef.current;
    if (el) {
      renderer.resize(el.clientWidth, el.clientHeight, window.devicePixelRatio || 1);
    }

    return () => {
      rendererRef.current = null;
    };
  }, [snapshot.trackId]);

  // Sync follow car ID to renderer
  useEffect(() => {
    rendererRef.current?.setFollowCar(followCarId);
  }, [followCarId]);

  // ResizeObserver for crisp DPR rendering
  useEffect(() => {
    const el = containerRef.current;
    const canvas = canvasRef.current;
    if (!el || !canvas) return;

    const applySize = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = el.clientWidth;
      const h = el.clientHeight;
      canvas.width = Math.max(100, Math.floor(w * dpr));
      canvas.height = Math.max(100, Math.floor(h * dpr));
      rendererRef.current?.resize(w, h, dpr);
    };

    applySize();
    const ro = new ResizeObserver(applySize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Main 60 FPS deterministic simulation + interpolation loop
  useEffect(() => {
    let rafId = 0;
    let lastTimeMs = performance.now();
    let accumulator = 0;
    let lastUiSyncMs = 0;
    let prevFlag = raceRuntime.sim?.raceControl.flag ?? 'GREEN';
    let prevRedWait = raceRuntime.sim?.raceControl.redFlagAwaitingResume ?? false;

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        lastTimeMs = performance.now();
        accumulator = 0;
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const frame = (nowMs: number) => {
      rafId = requestAnimationFrame(frame);
      const sim = raceRuntime.sim;
      const renderer = rendererRef.current;
      const canvas = canvasRef.current;
      if (!sim || !renderer || !canvas) return;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const rawDt = Math.min(0.1, Math.max(0, (nowMs - lastTimeMs) / 1000));
      lastTimeMs = nowMs;

      if (!sim.paused && document.visibilityState === 'visible') {
        accumulator += rawDt * sim.timeScale;
        let subSteps = 0;
        const maxStepsPerFrame = sim.timeScale * 6;
        while (accumulator >= FIXED_DT_SEC && subSteps < maxStepsPerFrame) {
          sim.step(FIXED_DT_SEC);
          accumulator -= FIXED_DT_SEC;
          subSteps++;
        }
        if (subSteps >= maxStepsPerFrame) {
          accumulator = 0;
        }
      }

      const alpha = sim.paused ? 1 : accumulator / FIXED_DT_SEC;
      raceRuntime.interpAlpha = alpha;

      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      renderer.renderFrame(
        ctx,
        sim.cars,
        sim.weather.getSnapshot(sim.raceTimeSec),
        sim.raceControl.getSnapshot(),
        sim.getGhostRejoins(),
        alpha,
        nowMs,
        reducedMotion
      );

      // Push React snapshot at ~8 Hz OR immediately upon discrete FIA state transitions
      const flagChanged = sim.raceControl.flag !== prevFlag;
      const redChanged = sim.raceControl.redFlagAwaitingResume !== prevRedWait;
      if (flagChanged || redChanged || nowMs - lastUiSyncMs >= 120) {
        prevFlag = sim.raceControl.flag;
        prevRedWait = sim.raceControl.redFlagAwaitingResume;
        lastUiSyncMs = nowMs;
        onSyncSnapshot();
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [onSyncSnapshot]);

  const handleWheel: React.WheelEventHandler<HTMLCanvasElement> = (e) => {
    const renderer = rendererRef.current;
    const canvas = canvasRef.current;
    if (!renderer || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const factor = e.deltaY < 0 ? 1.14 : 0.88;
    renderer.zoomAt(factor, e.clientX - rect.left, e.clientY - rect.top);
    setZoomDisplay(renderer.getZoom());
  };

  const handlePointerDown: React.PointerEventHandler<HTMLCanvasElement> = (e) => {
    draggingRef.current = { active: true, lastX: e.clientX, lastY: e.clientY, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove: React.PointerEventHandler<HTMLCanvasElement> = (e) => {
    if (!draggingRef.current.active) return;
    const dx = e.clientX - draggingRef.current.lastX;
    const dy = e.clientY - draggingRef.current.lastY;
    if (Math.hypot(dx, dy) > 3) {
      draggingRef.current.moved = true;
      if (followCarId) onSelectFollowCar(null);
      rendererRef.current?.panBy(dx, dy);
      draggingRef.current.lastX = e.clientX;
      draggingRef.current.lastY = e.clientY;
    }
  };

  const handlePointerUp: React.PointerEventHandler<HTMLCanvasElement> = (e) => {
    const wasMoved = draggingRef.current.moved;
    draggingRef.current.active = false;
    e.currentTarget.releasePointerCapture(e.pointerId);

    if (!wasMoved && rendererRef.current && raceRuntime.sim && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const hitId = rendererRef.current.findCarAtScreenPoint(
        raceRuntime.sim.cars,
        e.clientX - rect.left,
        e.clientY - rect.top,
        raceRuntime.interpAlpha
      );
      if (hitId) {
        onSelectFollowCar(hitId === followCarId ? null : hitId);
      }
    }
  };

  const zoomControl = (factor: number) => {
    const el = containerRef.current;
    const renderer = rendererRef.current;
    if (!el || !renderer) return;
    renderer.zoomAt(factor, el.clientWidth / 2, el.clientHeight / 2);
    setZoomDisplay(renderer.getZoom());
  };

  const resetCamera = () => {
    rendererRef.current?.resetCamera();
    onSelectFollowCar(null);
    setZoomDisplay(1.0);
  };

  const recentEvents = snapshot.events.slice(0, 3);
  const followedCar = followCarId ? snapshot.cars.find((c) => c.id === followCarId) : null;

  return (
    <div
      ref={containerRef}
      className="relative flex-1 min-w-0 min-h-0 rounded-2xl bg-canvas-bg border border-border-hairline shadow-apple-card overflow-hidden"
    >
      <canvas
        ref={canvasRef}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className="w-full h-full block cursor-grab active:cursor-grabbing touch-none"
      />

      {/* Five-Lights-Out Standing Start Overlay */}
      {!snapshot.lightsOut && (
        <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 rounded-2xl bg-ink-primary/90 px-4 py-2.5 flex items-center gap-2.5 shadow-apple-popover">
          {[1, 2, 3, 4, 5].map((idx) => (
            <span
              key={idx}
              className={`w-4 h-4 rounded-full transition ${
                snapshot.lightsStep >= idx ? 'bg-tyre-soft shadow-[0_0_10px_#FF3B30]' : 'bg-white/20'
              }`}
            />
          ))}
          <span className="text-xs font-semibold text-white ml-1">静态发车程序</span>
        </div>
      )}

      {/* Top-Left Camera Controls */}
      <div className="absolute top-3 left-3 flex items-center gap-1.5">
        <div className="rounded-xl bg-surface/90 border border-border-hairline shadow-sm p-1 flex items-center gap-1">
          <button
            type="button"
            onClick={() => zoomControl(1.25)}
            aria-label="放大赛道"
            className="h-7 w-7 rounded-lg hover:bg-surface-subtle inline-flex items-center justify-center text-ink-primary cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-semibold tabular-nums text-ink-secondary px-1">
            {zoomDisplay.toFixed(1)}×
          </span>
          <button
            type="button"
            onClick={() => zoomControl(0.8)}
            aria-label="缩小赛道"
            className="h-7 w-7 rounded-lg hover:bg-surface-subtle inline-flex items-center justify-center text-ink-primary cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={resetCamera}
            aria-label="重置镜头视角"
            className="h-7 w-7 rounded-lg hover:bg-surface-subtle inline-flex items-center justify-center text-ink-primary cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {followedCar && (
          <button
            type="button"
            onClick={() => onSelectFollowCar(null)}
            className="h-9 px-3 rounded-xl bg-ink-primary text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <Crosshair className="w-3.5 h-3.5" />
            跟随 {followedCar.code} · 点击取消
          </button>
        )}
      </div>

      {/* Bottom-Right FIA & Team Radio Event Feed */}
      {recentEvents.length > 0 && (
        <div className="pointer-events-none absolute bottom-3 right-3 w-72 space-y-1.5">
          {recentEvents.map((ev) => {
            const tone =
              ev.severity === 'critical'
                ? 'border-signal-red/30 bg-surface/95 text-signal-red'
                : ev.severity === 'warning'
                  ? 'border-signal-amber/30 bg-surface/95 text-signal-amber'
                  : 'border-border-hairline bg-surface/95 text-ink-primary';
            return (
              <div
                key={ev.id}
                className={`rounded-xl border px-3 py-2 shadow-sm ${tone}`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                  <span className="inline-flex items-center gap-1 truncate">
                    <Radio className="w-3 h-3 shrink-0" />
                    {ev.title}
                  </span>
                  <span className="tabular-nums text-ink-secondary shrink-0">L{ev.lap}</span>
                </div>
                <p className="text-[11px] text-ink-secondary mt-0.5 leading-snug">{ev.detail}</p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
