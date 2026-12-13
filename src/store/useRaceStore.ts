import { create } from 'zustand';
import type {
  DriveMode,
  ErsMode,
  RaceConfig,
  RedFlagCarDecision,
  ReleasePolicy,
  SimulationSnapshot,
  TrackData,
  TyreCompound,
} from '@/engine/types';
import { RaceSimulation, FIXED_DT_SEC } from '@/engine/RaceSimulation';
import { fetchTrackData } from '@/engine/tracksCatalog';

interface RaceRuntimeContainer {
  sim: RaceSimulation | null;
  trackData: TrackData | null;
  interpAlpha: number;
}

/**
 * Imperative simulation handle kept strictly outside Zustand reactive state
 * so 60 FPS Canvas rendering avoids triggering React re-renders.
 */
export const raceRuntime: RaceRuntimeContainer = {
  sim: null,
  trackData: null,
  interpAlpha: 1,
};

interface RaceStoreState {
  screen: 'LOBBY' | 'RACE';
  loadingTrackId: string | null;
  loadError: string | null;
  snapshot: SimulationSnapshot | null;
  followCarId: string | null;
  telemetryOpen: boolean;
  weatherPopoverOpen: boolean;

  startRace: (config: RaceConfig) => Promise<void>;
  returnToLobby: () => void;
  syncSnapshot: () => void;

  setTimeScale: (scale: 1 | 2 | 4 | 8 | 16) => void;
  togglePause: () => void;
  setCarDriveMode: (carId: string, mode: DriveMode) => void;
  setCarErsMode: (carId: string, mode: ErsMode) => void;
  setCarReleasePolicy: (carId: string, policy: ReleasePolicy) => void;
  setCarPitOrder: (carId: string, compound: TyreCompound, pending: boolean) => void;
  submitRedFlagPlan: (decisions: RedFlagCarDecision[]) => void;
  triggerDebugEvent: (kind: 'YELLOW' | 'VSC' | 'SC' | 'RED_FLAG' | 'DOWNPOUR') => void;
  setFollowCar: (carId: string | null) => void;
  setTelemetryOpen: (open: boolean) => void;
  setWeatherPopoverOpen: (open: boolean) => void;
}

export const useRaceStore = create<RaceStoreState>((set, get) => ({
  screen: 'LOBBY',
  loadingTrackId: null,
  loadError: null,
  snapshot: null,
  followCarId: null,
  telemetryOpen: false,
  weatherPopoverOpen: false,

  async startRace(config) {
    set({ loadingTrackId: config.trackId, loadError: null });
    try {
      const trackData = await fetchTrackData(config.trackId);
      const sim = new RaceSimulation(trackData, config);
      raceRuntime.trackData = trackData;
      raceRuntime.sim = sim;
      raceRuntime.interpAlpha = 1;
      set({
        screen: 'RACE',
        loadingTrackId: null,
        snapshot: sim.getSnapshot(),
        followCarId: null,
        telemetryOpen: false,
        weatherPopoverOpen: false,
      });
    } catch (err) {
      set({
        loadingTrackId: null,
        loadError: err instanceof Error ? err.message : '加载赛道失败',
      });
    }
  },

  returnToLobby() {
    raceRuntime.sim = null;
    raceRuntime.trackData = null;
    set({
      screen: 'LOBBY',
      snapshot: null,
      followCarId: null,
      telemetryOpen: false,
      weatherPopoverOpen: false,
    });
  },

  syncSnapshot() {
    const sim = raceRuntime.sim;
    if (!sim) return;
    set({ snapshot: sim.getSnapshot() });
  },

  setTimeScale(scale) {
    const sim = raceRuntime.sim;
    if (!sim) return;
    sim.setTimeScale(scale);
    get().syncSnapshot();
  },

  togglePause() {
    const sim = raceRuntime.sim;
    if (!sim) return;
    sim.togglePause();
    get().syncSnapshot();
  },

  setCarDriveMode(carId, mode) {
    const sim = raceRuntime.sim;
    if (!sim) return;
    sim.setCarDriveMode(carId, mode);
    get().syncSnapshot();
  },

  setCarErsMode(carId, mode) {
    const sim = raceRuntime.sim;
    if (!sim) return;
    sim.setCarErsMode(carId, mode);
    get().syncSnapshot();
  },

  setCarReleasePolicy(carId, policy) {
    const sim = raceRuntime.sim;
    if (!sim) return;
    sim.setCarReleasePolicy(carId, policy);
    get().syncSnapshot();
  },

  setCarPitOrder(carId, compound, pending) {
    const sim = raceRuntime.sim;
    if (!sim) return;
    sim.setCarPitOrder(carId, compound, pending);
    get().syncSnapshot();
  },

  submitRedFlagPlan(decisions) {
    const sim = raceRuntime.sim;
    if (!sim) return;
    sim.submitRedFlagPlan(decisions);
    get().syncSnapshot();
  },

  triggerDebugEvent(kind) {
    const sim = raceRuntime.sim;
    if (!sim) return;
    sim.triggerDebugEvent(kind);
    get().syncSnapshot();
  },

  setFollowCar(carId) {
    set({ followCarId: carId });
  },

  setTelemetryOpen(open) {
    set({ telemetryOpen: open });
  },

  setWeatherPopoverOpen(open) {
    set({ weatherPopoverOpen: open });
  },
}));

export { FIXED_DT_SEC };
