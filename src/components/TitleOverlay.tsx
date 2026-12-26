import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Car,
  Flame,
  Gauge,
  Loader2,
  Monitor,
  Play,
  ShieldAlert,
  ShieldOff,
  Sparkles,
  Users,
  Volume2,
  VolumeX,
  Wind,
} from 'lucide-react';
import { cleanRoomCode } from '../game/multiplayer';
import { PLAYER_LIVERIES, type BuggyModelTier, type CameraMode, type GameMode, type GameSettings } from '../game/types';

interface TitleOverlayProps {
  bestDistance: number;
  bestScore: number;
  liveryId: string;
  modelTier: BuggyModelTier;
  muted: boolean;
  settings?: GameSettings;
  onStartMode: (mode: GameMode) => void;
  onSelectLivery: (id: string) => void;
  onSelectModelTier: (tier: BuggyModelTier) => void;
  onToggleMute: () => void;
  onUpdateSettings?: (partial: Partial<GameSettings>) => void;
  onCreateRoom: (username: string) => void;
  onJoinRoom: (username: string, code: string) => void;
  multiplayerStatus: string | null;
  multiplayerError: string | null;
  isConnecting: boolean;
}

const CAMERA_OPTIONS: { id: CameraMode; label: string }[] = [
  { id: 'chase', label: 'Chase' },
  { id: 'close', label: 'Close' },
  { id: 'hood', label: 'Hood' },
  { id: 'cockpit', label: 'Cockpit' },
];

export function TitleOverlay({
  bestDistance,
  bestScore,
  liveryId,
  modelTier,
  muted,
  settings,
  onStartMode,
  onSelectLivery,
  onSelectModelTier,
  onToggleMute,
  onUpdateSettings,
  onCreateRoom,
  onJoinRoom,
  multiplayerStatus,
  multiplayerError,
  isConnecting,
}: TitleOverlayProps) {
  const [showModeSelect, setShowModeSelect] = useState(false);
  const [showMultiplayer, setShowMultiplayer] = useState(false);
  const [showGraphicsOptions, setShowGraphicsOptions] = useState(false);
  const [username, setUsername] = useState(() => {
    try {
      return localStorage.getItem('redline_canyon_username') || 'Player1';
    } catch {
      return 'Player1';
    }
  });
  const [roomCodeInput, setRoomCodeInput] = useState('');
  const [localInputError, setLocalInputError] = useState<string | null>(null);

  useEffect(() => {
    if (!showModeSelect && !showMultiplayer && !showGraphicsOptions) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowModeSelect(false);
        setShowMultiplayer(false);
        setShowGraphicsOptions(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showModeSelect, showMultiplayer, showGraphicsOptions]);

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-6 sm:p-10">
      {/* Subtle scrim gradients at top & bottom keeping the center 3D canyon buggy fully clear */}
      <div
        className="pointer-events-none fixed inset-x-0 top-0 h-44"
        style={{
          background: 'linear-gradient(to bottom, rgba(20, 12, 6, 0.62), rgba(20, 12, 6, 0))',
        }}
      />
      <div
        className="pointer-events-none fixed inset-x-0 bottom-0 h-56"
        style={{
          background: 'linear-gradient(to top, rgba(18, 10, 5, 0.8), rgba(18, 10, 5, 0))',
        }}
      />

      {/* Top row: Brand wordmark + Mute */}
      <div className="relative flex items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl font-bold tracking-tight text-amber-50 drop-shadow-[0_4px_16px_rgba(0,0,0,0.45)] sm:text-6xl">
            Redline Canyon
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-medium text-amber-100/85 sm:text-sm">
            <span>Endless Dune Buggy Racing</span>
            {(bestDistance > 0 || bestScore > 0) && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">Best {bestDistance.toLocaleString()} m</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{bestScore.toLocaleString()} pts</span>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleMute}
          aria-label={muted ? 'Unmute audio' : 'Mute audio'}
          className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-xl border text-amber-50 transition-colors hover:border-amber-300/70 focus-visible:outline-2 focus-visible:outline-amber-400"
          style={{
            backgroundColor: 'rgba(18, 12, 8, 0.68)',
            borderColor: 'rgba(255, 224, 184, 0.22)',
          }}
        >
          {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
        </button>
      </div>

      {/* Mode Selection overlay shown after clicking Start Race */}
      {showModeSelect ? (
        <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-black/55 p-5 backdrop-blur-xs">
          <div
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border p-6 shadow-[0_24px_70px_rgba(0,0,0,0.65)] sm:p-7"
            style={{
              backgroundColor: 'rgba(18, 12, 8, 0.92)',
              borderColor: 'rgba(255, 224, 184, 0.22)',
            }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="select-mode-heading"
          >
            <div className="flex items-center justify-between gap-4">
              <h2
                id="select-mode-heading"
                className="font-display text-2xl font-bold tracking-tight text-amber-50 sm:text-3xl"
              >
                Select Mode
              </h2>
              <button
                type="button"
                onClick={() => setShowModeSelect(false)}
                className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold text-amber-100/80 transition-colors hover:border-amber-300/60 hover:text-amber-50 focus-visible:outline-2 focus-visible:outline-amber-400"
                style={{
                  backgroundColor: 'rgba(255, 255, 255, 0.04)',
                  borderColor: 'rgba(255, 224, 184, 0.18)',
                }}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back</span>
              </button>
            </div>

            <div className="mt-5 flex flex-col gap-3">
              <button
                type="button"
                onClick={() => onStartMode('normal')}
                className="group flex w-full items-center gap-4 rounded-xl border p-4 text-left transition-all duration-150 hover:border-amber-400/80 hover:bg-amber-500/15 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-amber-400"
                style={{
                  backgroundColor: 'rgba(255, 255, 255, 0.04)',
                  borderColor: 'rgba(255, 224, 184, 0.2)',
                }}
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-amber-500/20 text-amber-400 transition-colors group-hover:bg-amber-500 group-hover:text-stone-950">
                  <ShieldAlert className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-lg font-bold text-amber-50">Normal</span>
                  <span className="mt-0.5 block text-xs text-amber-100/70">
                    Collisions register and reduce your health points
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => onStartMode('no-collision')}
                className="group flex w-full items-center gap-4 rounded-xl border p-4 text-left transition-all duration-150 hover:border-sky-400/80 hover:bg-sky-500/15 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-sky-400"
                style={{
                  backgroundColor: 'rgba(255, 255, 255, 0.04)',
                  borderColor: 'rgba(255, 224, 184, 0.2)',
                }}
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-sky-500/20 text-sky-300 transition-colors group-hover:bg-sky-400 group-hover:text-stone-950">
                  <ShieldOff className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-lg font-bold text-amber-50">
                    No Collision
                  </span>
                  <span className="mt-0.5 block text-xs text-amber-100/70">
                    No crash damage — pass through hazards safely
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => onStartMode('rush-hour')}
                className="group flex w-full items-center gap-4 rounded-xl border p-4 text-left transition-all duration-150 hover:border-orange-400/80 hover:bg-orange-500/15 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-orange-400"
                style={{
                  backgroundColor: 'rgba(255, 255, 255, 0.04)',
                  borderColor: 'rgba(255, 224, 184, 0.2)',
                }}
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-orange-500/20 text-orange-300 transition-colors group-hover:bg-orange-400 group-hover:text-stone-950">
                  <Flame className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-lg font-bold text-amber-50">
                    Rush Hour
                  </span>
                  <span className="mt-0.5 block text-xs text-amber-100/70">
                    Unlimited nitrous (hold F nonstop) · No Collision on · no nitro tank pickups
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => onStartMode('weather-hazard')}
                className="group flex w-full items-center gap-4 rounded-xl border p-4 text-left transition-all duration-150 hover:border-yellow-400/80 hover:bg-yellow-500/15 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-yellow-400"
                style={{
                  backgroundColor: 'rgba(255, 255, 255, 0.04)',
                  borderColor: 'rgba(255, 224, 184, 0.2)',
                }}
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-yellow-500/20 text-yellow-300 transition-colors group-hover:bg-yellow-400 group-hover:text-stone-950">
                  <Wind className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-lg font-bold text-amber-50">
                    Weather Hazard
                  </span>
                  <span className="mt-0.5 block text-xs text-amber-100/70">
                    Sandstorm &amp; No Collision on · normal nitrous pickups
                  </span>
                </span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Multiplayer modal */}
      {showMultiplayer ? (
        <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-black/60 p-5 backdrop-blur-xs">
          <div
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border p-6 shadow-[0_24px_70px_rgba(0,0,0,0.7)] sm:p-7"
            style={{
              backgroundColor: 'rgba(18, 12, 8, 0.94)',
              borderColor: 'rgba(255, 224, 184, 0.24)',
            }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="multiplayer-heading"
          >
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2
                  id="multiplayer-heading"
                  className="font-display text-2xl font-bold tracking-tight text-amber-50 sm:text-3xl flex items-center gap-2.5"
                >
                  <Users className="h-6 w-6 text-amber-400" />
                  <span>Multiplayer</span>
                </h2>
                <p className="mt-1 text-xs text-amber-100/70">
                  Peer-to-peer online rooms · Drive and explore together
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowMultiplayer(false);
                  setLocalInputError(null);
                }}
                className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold text-amber-100/80 transition-colors hover:border-amber-300/60 hover:text-amber-50 focus-visible:outline-2 focus-visible:outline-amber-400"
                style={{
                  backgroundColor: 'rgba(255, 255, 255, 0.04)',
                  borderColor: 'rgba(255, 224, 184, 0.18)',
                }}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Single Player</span>
              </button>
            </div>

            {/* Username Input */}
            <div
              className="mt-5 rounded-xl border p-4"
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.03)',
                borderColor: 'rgba(255, 224, 184, 0.16)',
              }}
            >
              <label
                htmlFor="multiplayer-username"
                className="block text-xs font-bold uppercase tracking-wider text-amber-200/90"
              >
                Driver Username
              </label>
              <div className="mt-2 flex items-center gap-3">
                <input
                  id="multiplayer-username"
                  type="text"
                  maxLength={14}
                  placeholder="Player1"
                  value={username}
                  onChange={(e) => {
                    const val = e.target.value;
                    setUsername(val);
                    try {
                      localStorage.setItem('redline_canyon_username', val);
                    } catch {}
                    setLocalInputError(null);
                  }}
                  className="w-full rounded-lg border px-3.5 py-2.5 font-display text-base font-semibold text-amber-50 placeholder:text-stone-500 focus:border-amber-400 focus:outline-none focus:ring-1 focus:ring-amber-400"
                  style={{
                    backgroundColor: 'rgba(10, 6, 4, 0.75)',
                    borderColor: 'rgba(255, 224, 184, 0.22)',
                  }}
                />
              </div>
              <span className="mt-1.5 block text-[11px] text-amber-100/60">
                Shown on your vehicle's floating nametag above your buggy
              </span>
            </div>

            {/* Action 1: Create Room */}
            <div
              className="mt-4 rounded-xl border p-4"
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.03)',
                borderColor: 'rgba(255, 224, 184, 0.16)',
              }}
            >
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="font-display text-base font-bold text-amber-100">Host a New Room</h3>
                  <p className="mt-0.5 text-xs text-amber-100/70">
                    Generates a 5-letter code you can share with friends
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isConnecting}
                  onClick={() => {
                    const trimmed = username.trim();
                    if (!trimmed) {
                      setLocalInputError('Please enter a username before hosting.');
                      return;
                    }
                    setLocalInputError(null);
                    onCreateRoom(trimmed);
                  }}
                  className="flex h-11 items-center gap-2 rounded-xl bg-amber-500 px-5 font-display text-sm font-bold text-stone-950 transition-all hover:bg-amber-400 active:scale-[0.98] disabled:opacity-50 shrink-0 shadow-[0_4px_16px_rgba(245,158,11,0.25)]"
                >
                  {isConnecting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Play className="h-4 w-4 fill-stone-950" />
                  )}
                  <span>Create Room</span>
                </button>
              </div>
            </div>

            {/* Action 2: Join Room */}
            <div
              className="mt-4 rounded-xl border p-4"
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.03)',
                borderColor: 'rgba(255, 224, 184, 0.16)',
              }}
            >
              <h3 className="font-display text-base font-bold text-amber-100">Join Existing Room</h3>
              <p className="mt-0.5 text-xs text-amber-100/70">
                Enter your friend's 5-letter code to spawn directly beside them
              </p>

              <div className="mt-3 flex items-center gap-3">
                <input
                  type="text"
                  maxLength={5}
                  placeholder="CODE"
                  value={roomCodeInput}
                  onChange={(e) => {
                    setRoomCodeInput(cleanRoomCode(e.target.value));
                    setLocalInputError(null);
                  }}
                  className="w-36 rounded-lg border px-3 py-2 text-center font-mono text-xl font-bold uppercase tracking-widest text-amber-300 placeholder:text-stone-600 focus:border-amber-400 focus:outline-none focus:ring-1 focus:ring-amber-400"
                  style={{
                    backgroundColor: 'rgba(10, 6, 4, 0.75)',
                    borderColor: 'rgba(255, 224, 184, 0.22)',
                  }}
                />

                <button
                  type="button"
                  disabled={isConnecting || roomCodeInput.length !== 5}
                  onClick={() => {
                    const trimmed = username.trim();
                    if (!trimmed) {
                      setLocalInputError('Please enter a username before joining.');
                      return;
                    }
                    const clean = cleanRoomCode(roomCodeInput);
                    if (clean.length !== 5) {
                      setLocalInputError('Room code must be 5 characters.');
                      return;
                    }
                    setLocalInputError(null);
                    onJoinRoom(trimmed, clean);
                  }}
                  className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-sky-400/40 bg-sky-500/20 px-5 font-display text-sm font-bold text-sky-200 transition-all hover:bg-sky-500/30 active:scale-[0.98] disabled:opacity-40"
                >
                  {isConnecting ? (
                    <Loader2 className="h-4 w-4 animate-spin text-sky-300" />
                  ) : (
                    <Users className="h-4 w-4 text-sky-300" />
                  )}
                  <span>Join Room</span>
                </button>
              </div>
            </div>

            {/* Status / Error feedback */}
            {multiplayerStatus && (
              <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-amber-400/40 bg-amber-500/15 p-3 text-xs font-medium text-amber-200">
                <Loader2 className="h-4 w-4 animate-spin text-amber-400 shrink-0" />
                <span>{multiplayerStatus}</span>
              </div>
            )}

            {(multiplayerError || localInputError) && (
              <div className="mt-4 rounded-xl border border-red-500/40 bg-red-950/70 p-3 text-xs font-semibold text-red-200">
                {multiplayerError || localInputError}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Graphics Options Modal */}
      {showGraphicsOptions && settings && onUpdateSettings ? (
        <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-black/60 p-5 backdrop-blur-xs">
          <div
            className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl border p-6 shadow-[0_24px_70px_rgba(0,0,0,0.7)] sm:p-7"
            style={{
              backgroundColor: 'rgba(18, 12, 8, 0.94)',
              borderColor: 'rgba(255, 224, 184, 0.24)',
            }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="graphics-heading"
          >
            <div className="flex items-center justify-between gap-4">
              <h2
                id="graphics-heading"
                className="font-display text-2xl font-bold tracking-tight text-amber-50 sm:text-3xl flex items-center gap-2.5"
              >
                <Monitor className="h-6 w-6 text-amber-400" />
                <span>Graphics Options</span>
              </h2>
              <button
                type="button"
                onClick={() => setShowGraphicsOptions(false)}
                className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold text-amber-100/80 transition-colors hover:border-amber-300/60 hover:text-amber-50 focus-visible:outline-2 focus-visible:outline-amber-400"
                style={{
                  backgroundColor: 'rgba(255, 255, 255, 0.04)',
                  borderColor: 'rgba(255, 224, 184, 0.18)',
                }}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back</span>
              </button>
            </div>

            <div className="mt-5 space-y-4">
              {/* Camera Mode */}
              <div className="flex items-center justify-between gap-4">
                <span className="flex items-center gap-2 text-xs font-medium text-amber-100/80">
                  <Camera className="h-4 w-4 text-amber-300" />
                  <span>Camera</span>
                </span>
                <div className="flex items-center gap-1 rounded-lg bg-black/35 p-1">
                  {CAMERA_OPTIONS.map((opt) => {
                    const active = settings.cameraMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateSettings({ cameraMode: opt.id })}
                        className={`rounded-md px-2 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          active ? 'bg-amber-500 text-stone-950' : 'text-amber-100/75 hover:text-amber-50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Better Reflections */}
              <div className="flex items-center justify-between gap-4">
                <span className="flex items-center gap-2 text-xs font-medium text-amber-100/80">
                  <Sparkles className="h-4 w-4 text-amber-300" />
                  <span>Better Reflections</span>
                </span>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ betterReflections: !settings.betterReflections })}
                  className="rounded-lg border px-3.5 py-1.5 text-xs font-semibold text-amber-50 transition-colors hover:border-amber-300/60"
                  style={{
                    backgroundColor: settings.betterReflections ? 'rgba(245, 158, 11, 0.2)' : 'rgba(255,255,255,0.05)',
                    borderColor: settings.betterReflections ? 'rgba(245, 158, 11, 0.6)' : 'rgba(255,224,184,0.2)',
                  }}
                >
                  {settings.betterReflections ? 'On' : 'Off'}
                </button>
              </div>

              {/* Motion Blur */}
              <div className="flex items-center justify-between gap-4">
                <span className="flex items-center gap-2 text-xs font-medium text-amber-100/80">
                  <Gauge className="h-4 w-4 text-amber-300" />
                  <span>Motion Blur</span>
                </span>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ motionBlur: !settings.motionBlur })}
                  className="rounded-lg border px-3.5 py-1.5 text-xs font-semibold text-amber-50 transition-colors hover:border-amber-300/60"
                  style={{
                    backgroundColor: settings.motionBlur ? 'rgba(245, 158, 11, 0.2)' : 'rgba(255,255,255,0.05)',
                    borderColor: settings.motionBlur ? 'rgba(245, 158, 11, 0.6)' : 'rgba(255,224,184,0.2)',
                  }}
                >
                  {settings.motionBlur ? 'On' : 'Off'}
                </button>
              </div>

              {/* Bloom & Glow */}
              <div className="flex items-center justify-between gap-4">
                <span className="flex items-center gap-2 text-xs font-medium text-amber-100/80">
                  <Sparkles className="h-4 w-4 text-amber-300" />
                  <span>Bloom &amp; Glow</span>
                </span>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ bloom: settings.bloom === false ? true : false })}
                  className="rounded-lg border px-3.5 py-1.5 text-xs font-semibold text-amber-50 transition-colors hover:border-amber-300/60"
                  style={{
                    backgroundColor: settings.bloom !== false ? 'rgba(245, 158, 11, 0.2)' : 'rgba(255,255,255,0.05)',
                    borderColor: settings.bloom !== false ? 'rgba(245, 158, 11, 0.6)' : 'rgba(255,224,184,0.2)',
                  }}
                >
                  {settings.bloom !== false ? 'On' : 'Off'}
                </button>
              </div>

              {/* Vehicle Models */}
              <div className="flex items-center justify-between gap-4">
                <span className="flex items-center gap-2 text-xs font-medium text-amber-100/80">
                  <Car className="h-4 w-4 text-amber-300" />
                  <span>Vehicle Models</span>
                </span>
                <div className="flex items-center gap-1 rounded-lg bg-black/35 p-1">
                  {(['low', 'high'] as BuggyModelTier[]).map((tier) => {
                    const active = settings.modelTier === tier;
                    return (
                      <button
                        key={tier}
                        type="button"
                        onClick={() => onUpdateSettings({ modelTier: tier })}
                        className={`rounded-md px-3 py-1.5 text-xs font-semibold capitalize transition-colors whitespace-nowrap shrink-0 ${
                          active ? 'bg-amber-500 text-stone-950' : 'text-amber-100/75 hover:text-amber-50'
                        }`}
                      >
                        {tier}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Buggy Paint */}
              {settings.modelTier === 'low' && (
                <div className="flex items-center justify-between gap-4">
                  <span className="text-xs font-medium text-amber-100/80">Buggy Paint</span>
                  <div className="flex items-center gap-2">
                    {PLAYER_LIVERIES.map((livery) => {
                      const active = livery.id === settings.liveryId;
                      return (
                        <button
                          key={livery.id}
                          type="button"
                          onClick={() => onUpdateSettings({ liveryId: livery.id })}
                          title={livery.name}
                          aria-label={`Select ${livery.name} paint`}
                          className="h-6 w-6 rounded-full border-2 transition-transform hover:scale-110"
                          style={{
                            backgroundColor: livery.body,
                            borderColor: active ? '#fef3c7' : 'rgba(255,255,255,0.2)',
                            transform: active ? 'scale(1.15)' : 'scale(1)',
                          }}
                        />
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Bottom row: Buggy paint selector + Start Race and Multiplayer buttons */}
      {!showModeSelect && !showMultiplayer && !showGraphicsOptions && (
        <div className="relative flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-end">
          <div className="pointer-events-auto flex flex-col gap-3">
            {/* Models tier selector (Low procedural buggy vs High custom coupe) */}
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-amber-100/85">
                <Car className="h-3.5 w-3.5 text-amber-300" />
                <span>Models</span>
              </span>
              <div
                className="flex items-center gap-1 rounded-lg border p-1"
                style={{
                  backgroundColor: 'rgba(18, 12, 8, 0.72)',
                  borderColor: 'rgba(255, 224, 184, 0.2)',
                }}
                role="group"
                aria-label="Player vehicle model"
              >
                {(['low', 'high'] as const).map((tier) => {
                  const active = modelTier === tier;
                  return (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => onSelectModelTier(tier)}
                      className={`rounded-md px-3 py-1 text-xs font-semibold capitalize transition-colors ${
                        active
                          ? 'bg-amber-500 text-stone-950'
                          : 'text-amber-100/75 hover:text-amber-50'
                      }`}
                    >
                      {tier}
                    </button>
                  );
                })}
              </div>
            </div>

            {modelTier === 'low' ? (
              <div className="flex items-center gap-2.5">
                {PLAYER_LIVERIES.map((livery) => {
                  const active = livery.id === liveryId;
                  return (
                    <button
                      key={livery.id}
                      type="button"
                      onClick={() => onSelectLivery(livery.id)}
                      title={livery.name}
                      aria-label={`Select ${livery.name} paint`}
                      className="flex h-8 w-8 items-center justify-center rounded-full border-2 transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-amber-400"
                      style={{
                        backgroundColor: livery.body,
                        borderColor: active ? '#fef3c7' : 'rgba(255,255,255,0.28)',
                        transform: active ? 'scale(1.14)' : 'scale(1)',
                      }}
                    />
                  );
                })}
                <span className="ml-1 text-xs font-medium text-amber-100/80">
                  {PLAYER_LIVERIES.find((l) => l.id === liveryId)?.name}
                </span>
              </div>
            ) : (
              <div className="text-xs font-medium text-amber-200/85">
                Rusted 6-Series Coupe · Custom High Model
              </div>
            )}

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-amber-100/75">
              <span>A / D or Arrows to steer</span>
              <span aria-hidden="true">·</span>
              <span>F for nitro · Space handbrake</span>
              <span aria-hidden="true">·</span>
              <span>Esc / P to pause</span>
            </div>
          </div>

          <div className="pointer-events-auto flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setShowGraphicsOptions(true)}
              className="flex h-14 items-center gap-2 rounded-xl border px-5 font-display text-base font-bold tracking-wide text-amber-100 shadow-[0_8px_24px_rgba(0,0,0,0.45)] transition-all duration-150 hover:border-amber-300/80 hover:bg-amber-500/15 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-amber-400 whitespace-nowrap"
              style={{
                backgroundColor: 'rgba(18, 12, 8, 0.88)',
                borderColor: 'rgba(255, 224, 184, 0.28)',
              }}
            >
              <Monitor className="h-5 w-5 text-amber-400" />
              <span>Graphics</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowMultiplayer(true);
                setLocalInputError(null);
              }}
              className="flex h-14 items-center gap-2.5 rounded-xl border px-6 font-display text-base font-bold tracking-wide text-amber-100 shadow-[0_8px_24px_rgba(0,0,0,0.45)] transition-all duration-150 hover:border-amber-300/80 hover:bg-amber-500/15 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-amber-400 whitespace-nowrap"
              style={{
                backgroundColor: 'rgba(18, 12, 8, 0.88)',
                borderColor: 'rgba(255, 224, 184, 0.28)',
              }}
            >
              <Users className="h-5 w-5 text-amber-400" />
              <span>Multiplayer</span>
            </button>

            <button
              type="button"
              onClick={() => setShowModeSelect(true)}
              className="flex h-14 items-center gap-3 rounded-xl bg-amber-500 px-8 font-display text-lg font-bold tracking-wide text-stone-950 shadow-[0_10px_30px_rgba(245,158,11,0.35)] transition-transform duration-150 hover:bg-amber-400 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200 whitespace-nowrap"
            >
              <Play className="h-5 w-5 fill-stone-950" />
              <span>Start Race</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
