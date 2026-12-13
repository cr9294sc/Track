import { useShallow } from 'zustand/react/shallow';
import { useRaceStore } from './store/useRaceStore';
import { CircuitLobby } from './components/CircuitLobby';
import { TopBar } from './components/TopBar';
import { TimingTower } from './components/TimingTower';
import { TrackViewport } from './components/TrackViewport';
import { PitWallDock } from './components/PitWallDock';
import { RedFlagModal } from './components/RedFlagModal';
import { TelemetryModal } from './components/TelemetryModal';

export function App() {
  const {
    screen,
    loadingTrackId,
    loadError,
    snapshot,
    followCarId,
    telemetryOpen,
    weatherPopoverOpen,
    startRace,
    returnToLobby,
    syncSnapshot,
    setTimeScale,
    togglePause,
    setCarDriveMode,
    setCarErsMode,
    setCarReleasePolicy,
    setCarPitOrder,
    submitRedFlagPlan,
    triggerDebugEvent,
    setFollowCar,
    setTelemetryOpen,
    setWeatherPopoverOpen,
  } = useRaceStore(
    useShallow((s) => ({
      screen: s.screen,
      loadingTrackId: s.loadingTrackId,
      loadError: s.loadError,
      snapshot: s.snapshot,
      followCarId: s.followCarId,
      telemetryOpen: s.telemetryOpen,
      weatherPopoverOpen: s.weatherPopoverOpen,
      startRace: s.startRace,
      returnToLobby: s.returnToLobby,
      syncSnapshot: s.syncSnapshot,
      setTimeScale: s.setTimeScale,
      togglePause: s.togglePause,
      setCarDriveMode: s.setCarDriveMode,
      setCarErsMode: s.setCarErsMode,
      setCarReleasePolicy: s.setCarReleasePolicy,
      setCarPitOrder: s.setCarPitOrder,
      submitRedFlagPlan: s.submitRedFlagPlan,
      triggerDebugEvent: s.triggerDebugEvent,
      setFollowCar: s.setFollowCar,
      setTelemetryOpen: s.setTelemetryOpen,
      setWeatherPopoverOpen: s.setWeatherPopoverOpen,
    }))
  );

  if (screen === 'LOBBY' || !snapshot) {
    return (
      <CircuitLobby
        loadingTrackId={loadingTrackId}
        loadError={loadError}
        onStartRace={startRace}
      />
    );
  }

  const playerCars = snapshot.cars
    .filter((c) => c.isPlayer)
    .sort((a, b) => (a.carSlot ?? 0) - (b.carSlot ?? 0));

  const showRedFlagModal =
    snapshot.raceControl.flag === 'RED_FLAG' &&
    snapshot.raceControl.redFlagAwaitingResume &&
    playerCars.every((c) => c.retired || c.redFlagParked);

  return (
    <div className="h-dvh w-screen overflow-hidden bg-canvas-bg text-ink-primary flex flex-col">
      <TopBar
        snapshot={snapshot}
        weatherPopoverOpen={weatherPopoverOpen}
        onToggleWeatherPopover={setWeatherPopoverOpen}
        onBackToLobby={returnToLobby}
        onSetTimeScale={setTimeScale}
        onTogglePause={togglePause}
        onTriggerDebug={triggerDebugEvent}
        onOpenTelemetry={() => setTelemetryOpen(true)}
      />

      <main className="min-h-0 flex-1 flex flex-col gap-3 p-3">
        <div className="min-h-0 flex-1 flex gap-3">
          <TimingTower
            cars={snapshot.cars}
            followCarId={followCarId}
            onSelectFollowCar={setFollowCar}
          />
          <TrackViewport
            snapshot={snapshot}
            followCarId={followCarId}
            onSelectFollowCar={setFollowCar}
            onSyncSnapshot={syncSnapshot}
          />
        </div>

        <PitWallDock
          playerCars={playerCars}
          ghostRejoins={snapshot.ghostRejoins}
          lengthM={snapshot.lengthM}
          totalLaps={snapshot.totalLaps}
          raceLength={snapshot.raceLength}
          trackWetness={snapshot.weather.trackWetness}
          onSetDriveMode={setCarDriveMode}
          onSetErsMode={setCarErsMode}
          onSetReleasePolicy={setCarReleasePolicy}
          onSetPitOrder={setCarPitOrder}
        />
      </main>

      {showRedFlagModal && (
        <RedFlagModal
          reason={snapshot.raceControl.redFlagReason}
          weather={snapshot.weather}
          playerCars={playerCars}
          onSubmit={submitRedFlagPlan}
        />
      )}

      {telemetryOpen && (
        <TelemetryModal snapshot={snapshot} onClose={() => setTelemetryOpen(false)} />
      )}
    </div>
  );
}

export default App;
