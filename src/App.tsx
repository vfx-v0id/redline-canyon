import { useCallback, useEffect, useRef, useState } from 'react';
import { GameOverModal } from './components/GameOverModal';
import { HudOverlay } from './components/HudOverlay';
import { PauseModal } from './components/PauseModal';
import { TitleOverlay } from './components/TitleOverlay';
import { CanyonGameEngine } from './game/engine';
import { MultiplayerManager, type MultiplayerInfo, type PlayerSyncData } from './game/multiplayer';
import { PLAYER_LIVERIES, type GameMode, type GameSettings, type HudSnapshot, type RunSummary } from './game/types';
import { groundHeightAt } from './game/world';
import { MobileControls } from './MobileControls';

const DEFAULT_SETTINGS: GameSettings = {
  cameraMode: 'chase',
  muted: false,
  sensitivity: 1.0,
  liveryId: PLAYER_LIVERIES[Math.floor(Math.random() * PLAYER_LIVERIES.length)].id,
  modelTier: 'low',
  noCollision: false,
  unlimitedNitro: false,
  sandstorm: false,
  betterReflections: false,
  removeWaterPuddles: false,
  motionBlur: false,
  bloom: true,
};

const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  distance: 0,
  bestDistance: 0,
  score: 0,
  bestScore: 0,
  speedKmh: 0,
  maxSpeedKmh: 0,
  nitro: 75,
  unlimitedNitro: false,
  isBoosting: false,
  isHandbraking: false,
  integrity: 3,
  maxIntegrity: 3,
  combo: 1,
  comboTimer: 0,
  overtakes: 0,
  airTime: 0,
  isAirborne: false,
  callout: null,
  elapsedTime: 0,
  cameraMode: 'chase',
  muted: false,
  webglError: null,
};

const STORAGE_SETTINGS = 'redline_canyon_settings_v1';

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<CanyonGameEngine | null>(null);
  const multiplayerRef = useRef<MultiplayerManager | null>(null);
  const currentUsernameRef = useRef<string>('Player1');

  const [settings, setSettings] = useState<GameSettings>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS);
      if (raw) {
        return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
      }
    } catch {
      // ignore invalid saved settings
    }
    return DEFAULT_SETTINGS;
  });

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [titleFade, setTitleFade] = useState(0);
  const [startFade, setStartFade] = useState(0);
  const [fadeActive, setFadeActive] = useState(false);
  const [multiplayerInfo, setMultiplayerInfo] = useState<MultiplayerInfo | null>(null);
  const [multiplayerStatus, setMultiplayerStatus] = useState<string | null>(null);
  const [multiplayerError, setMultiplayerError] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);

  const startTransitioningRef = useRef(false);
  const transitionTimersRef = useRef<number[]>([]);
  const initialSettingsRef = useRef(settings);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const engine = new CanyonGameEngine(container, initialSettingsRef.current, {
      onHudUpdate: (snapshot) => setHud(snapshot),
      onGameOver: (runSummary) => setSummary(runSummary),
      onTitleFade: (opacity) => setTitleFade(opacity),
    });
    engineRef.current = engine;

    const mp = new MultiplayerManager({
      onRemotePlayerUpdate: (player) => {
        engineRef.current?.updateRemotePlayer(player);
      },
      onRemotePlayerLeave: (id) => {
        engineRef.current?.removeRemotePlayer(id);
      },
      onPlayerCountChange: (count) => {
        setMultiplayerInfo((prev) => (prev ? { ...prev, playerCount: count } : null));
      },
      onError: (msg) => {
        setMultiplayerError(msg);
        setIsConnecting(false);
        setMultiplayerStatus(null);
      },
    });

    mp.setLocalTransformGetter(() => {
      return (
        engineRef.current?.getLocalTransform(currentUsernameRef.current) ?? {
          id: 'local',
          username: currentUsernameRef.current,
          modelTier: 'low',
          liveryId: 'amber',
          x: 0,
          y: 0,
          z: 0,
          yaw: 0,
          pitch: 0,
          roll: 0,
          speed: 0,
          steerAngle: 0,
          bounce: 0,
          groundClearance: 0,
          isBoosting: false,
          isBraking: false,
        }
      );
    });

    multiplayerRef.current = mp;

    return () => {
      transitionTimersRef.current.forEach((id) => window.clearTimeout(id));
      transitionTimersRef.current = [];
      mp.leave();
      multiplayerRef.current = null;
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const updateSettings = useCallback((partial: Partial<GameSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...partial };
      try {
        localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(next));
      } catch {
        // ignore storage restrictions
      }
      engineRef.current?.updateSettings(next);
      return next;
    });
  }, []);

  const handleStart = useCallback(() => {
    setSummary(null);
    engineRef.current?.startGame();
  }, []);

  const handleStartFromTitle = useCallback(
    (mode: GameMode) => {
      if (startTransitioningRef.current) return;
      startTransitioningRef.current = true;

      const modeSettings: Partial<GameSettings> =
        mode === 'no-collision'
          ? { noCollision: true, unlimitedNitro: false, sandstorm: false }
          : mode === 'rush-hour'
            ? { noCollision: true, unlimitedNitro: true, sandstorm: false }
            : mode === 'weather-hazard'
              ? { noCollision: true, unlimitedNitro: false, sandstorm: true }
              : { noCollision: false, unlimitedNitro: false, sandstorm: false };
      updateSettings(modeSettings);

      setFadeActive(true);
      setStartFade(1);

      const swapTimer = window.setTimeout(() => {
        setSummary(null);
        setTitleFade(0);
        engineRef.current?.startGame();

        const revealTimer = window.setTimeout(() => {
          setStartFade(0);
          const doneTimer = window.setTimeout(() => {
            setFadeActive(false);
            startTransitioningRef.current = false;
          }, 580);
          transitionTimersRef.current.push(doneTimer);
        }, 110);
        transitionTimersRef.current.push(revealTimer);
      }, 460);
      transitionTimersRef.current.push(swapTimer);
    },
    [updateSettings]
  );

  const handlePause = useCallback(() => {
    engineRef.current?.pauseGame();
  }, []);

  const handleResume = useCallback(() => {
    engineRef.current?.resumeGame();
  }, []);

  const handleQuitToTitle = useCallback(() => {
    setSummary(null);
    multiplayerRef.current?.leave();
    setMultiplayerInfo(null);
    setMultiplayerStatus(null);
    setMultiplayerError(null);
    setIsConnecting(false);
    engineRef.current?.quitToTitle();
  }, []);

  const handleCreateRoom = useCallback(
    (username: string) => {
      currentUsernameRef.current = username;
      setIsConnecting(true);
      setMultiplayerStatus('Initializing room on PeerJS cloud...');
      setMultiplayerError(null);

      multiplayerRef.current
        ?.createRoom(username)
        .then((roomCode) => {
          setMultiplayerInfo({
            isHost: true,
            roomCode,
            playerCount: 1,
          });
          setIsConnecting(false);
          setMultiplayerStatus(null);

          // Spawn host into game world
          setSummary(null);
          setTitleFade(0);
          engineRef.current?.startGame();
        })
        .catch((err: any) => {
          setIsConnecting(false);
          setMultiplayerStatus(null);
          setMultiplayerError(err.message || 'Failed to create room. Please try again.');
        });
    },
    []
  );

  const handleJoinRoom = useCallback(
    (username: string, code: string) => {
      currentUsernameRef.current = username;
      setIsConnecting(true);
      setMultiplayerStatus(`Connecting to room ${code}...`);
      setMultiplayerError(null);

      multiplayerRef.current
        ?.joinRoom(username, code, settings.modelTier, settings.liveryId)
        .then((hostData) => {
          setMultiplayerInfo({
            isHost: false,
            roomCode: code,
            playerCount: 2,
          });
          setIsConnecting(false);
          setMultiplayerStatus(null);

          // Spawn joining player right next to the host with safe offset
          const offsetSide = (Math.random() > 0.5 ? 1 : -1) * 3.8;
          const spawnX = hostData.x + offsetSide;
          const spawnZ = hostData.z - 3.2;
          const spawnY = Math.max(hostData.y, groundHeightAt(spawnX, spawnZ));

          setSummary(null);
          setTitleFade(0);
          engineRef.current?.startGame({
            x: spawnX,
            y: spawnY,
            z: spawnZ,
            speed: hostData.speed,
            distance: Math.abs(spawnZ),
          });
        })
        .catch((err: any) => {
          setIsConnecting(false);
          setMultiplayerStatus(null);
          setMultiplayerError(err.message || 'Connection failed. Room not found or host unreachable.');
        });
    },
    [settings.modelTier, settings.liveryId]
  );

  const handleCycleCamera = useCallback(() => {
    const mode = engineRef.current?.cycleCamera();
    if (mode) {
      setSettings((prev) => {
        const next = { ...prev, cameraMode: mode };
        try {
          localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    }
  }, []);

  const handleToggleMute = useCallback(() => {
    updateSettings({ muted: !settings.muted });
  }, [settings.muted, updateSettings]);

  const handleTouchControl = useCallback((steer: number, boost: boolean) => {
    engineRef.current?.setTouchControls(steer, boost);
  }, []);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#c98c57]">
      {/* Dedicated isolated WebGL canvas container */}
      <div ref={mountRef} className="absolute inset-0 h-full w-full" />

      {/* Graceful fallback if WebGL fails */}
      {hud.webglError && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#23160d] p-6 text-center">
          <div className="max-w-sm rounded-2xl border border-amber-200/20 bg-black/50 p-6">
            <h1 className="font-display text-2xl font-bold text-amber-50">Redline Canyon</h1>
            <p className="mt-2 text-sm text-amber-100/80">{hud.webglError}</p>
          </div>
        </div>
      )}

      {!hud.webglError && hud.phase === 'title' && (
        <TitleOverlay
          bestDistance={hud.bestDistance}
          bestScore={hud.bestScore}
          liveryId={settings.liveryId}
          modelTier={settings.modelTier}
          muted={settings.muted}
          settings={settings}
          onStartMode={handleStartFromTitle}
          onSelectLivery={(liveryId) => updateSettings({ liveryId })}
          onSelectModelTier={(modelTier) => updateSettings({ modelTier })}
          onToggleMute={handleToggleMute}
          onUpdateSettings={updateSettings}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
          multiplayerStatus={multiplayerStatus}
          multiplayerError={multiplayerError}
          isConnecting={isConnecting}
        />
      )}

            {!hud.webglError && (hud.phase === 'playing' || hud.phase === 'paused') && (
        <HudOverlay
          hud={hud}
          multiplayerInfo={multiplayerInfo}
          onPause={handlePause}
          onToggleMute={handleToggleMute}
          onCycleCamera={handleCycleCamera}
          onTouchControl={handleTouchControl}
        />
      )}

      {!hud.webglError && hud.phase === 'playing' && <MobileControls />}

      {!hud.webglError && hud.phase === 'paused' && (
        <PauseModal
          distance={hud.distance}
          score={hud.score}
          overtakes={hud.overtakes}
          settings={settings}
          onResume={handleResume}
          onRestart={handleStart}
          onQuitToTitle={handleQuitToTitle}
          onUpdateSettings={updateSettings}
        />
      )}

      {!hud.webglError && hud.phase === 'gameover' && summary && (
        <GameOverModal
          summary={summary}
          onRestart={handleStart}
          onQuitToTitle={handleQuitToTitle}
        />
      )}

      {/* Smooth black cinema curtain for title cutscene loop & Start Race fade transition */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-50 bg-black"
        style={{
          opacity: Math.max(startFade, hud.phase === 'title' ? titleFade : 0),
          transition: fadeActive
            ? startFade > 0
              ? 'opacity 440ms ease-in'
              : 'opacity 560ms ease-out'
            : 'opacity 120ms linear',
        }}
      />
    </main>
  );
}
