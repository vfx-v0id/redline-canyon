import { Camera, Car, Droplets, Flame, Gauge, Home, Monitor, Play, RotateCcw, ShieldOff, Sparkles, Volume2, VolumeX, Wind } from 'lucide-react';
import {
  PLAYER_LIVERIES,
  type BuggyModelTier,
  type CameraMode,
  type GameSettings,
} from '../game/types';

interface PauseModalProps {
  distance: number;
  score: number;
  overtakes: number;
  settings: GameSettings;
  onResume: () => void;
  onRestart: () => void;
  onQuitToTitle: () => void;
  onUpdateSettings: (partial: Partial<GameSettings>) => void;
}

const CAMERA_OPTIONS: { id: CameraMode; label: string }[] = [
  { id: 'chase', label: 'Chase' },
  { id: 'close', label: 'Close' },
  { id: 'hood', label: 'Hood' },
  { id: 'cockpit', label: 'Cockpit' },
];

export function PauseModal({
  distance,
  score,
  overtakes,
  settings,
  onResume,
  onRestart,
  onQuitToTitle,
  onUpdateSettings,
}: PauseModalProps) {
  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(12, 8, 5, 0.62)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="pause-title"
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border p-6 shadow-2xl"
        style={{
          backgroundColor: 'rgba(24, 17, 12, 0.94)',
          borderColor: 'rgba(255, 224, 184, 0.22)',
        }}
      >
        {/* Header & Current Run Snapshot */}
        <div className="flex items-baseline justify-between border-b border-amber-100/12 pb-4">
          <h2 id="pause-title" className="font-display text-3xl font-bold tracking-tight text-amber-50">
            Paused
          </h2>
          <div className="flex items-center gap-2 text-xs text-amber-100/75 tabular-nums">
            <span>{distance.toLocaleString()} m</span>
            <span aria-hidden="true">·</span>
            <span>{score.toLocaleString()} pts</span>
            <span aria-hidden="true">·</span>
            <span>{overtakes} passed</span>
          </div>
        </div>

        {/* Primary Action Buttons */}
        <div className="mt-5 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={onResume}
            className="flex h-12 w-full items-center justify-center gap-2.5 rounded-xl bg-amber-500 font-display text-base font-bold tracking-wide text-stone-950 transition-colors hover:bg-amber-400 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-amber-200"
          >
            <Play className="h-4 w-4 fill-stone-950" />
            <span>Resume Race</span>
          </button>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onRestart}
              className="flex h-11 items-center justify-center gap-2 rounded-xl border text-sm font-semibold text-amber-50 transition-colors hover:border-amber-300/60 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-amber-400"
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.05)',
                borderColor: 'rgba(255, 224, 184, 0.18)',
              }}
            >
              <RotateCcw className="h-4 w-4" />
              <span>Restart</span>
            </button>
            <button
              type="button"
              onClick={onQuitToTitle}
              className="flex h-11 items-center justify-center gap-2 rounded-xl border text-sm font-semibold text-amber-50 transition-colors hover:border-amber-300/60 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-amber-400"
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.05)',
                borderColor: 'rgba(255, 224, 184, 0.18)',
              }}
            >
              <Home className="h-4 w-4" />
              <span>Title Screen</span>
            </button>
          </div>
        </div>

        {/* Settings */}
        <div className="mt-6 space-y-4 border-t border-amber-100/12 pt-5">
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
                    className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-amber-500 text-stone-950'
                        : 'text-amber-100/75 hover:text-amber-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Audio Toggle */}
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2 text-xs font-medium text-amber-100/80">
              {settings.muted ? (
                <VolumeX className="h-4 w-4 text-amber-300" />
              ) : (
                <Volume2 className="h-4 w-4 text-amber-300" />
              )}
              <span>Sound</span>
            </span>
            <button
              type="button"
              onClick={() => onUpdateSettings({ muted: !settings.muted })}
              className="rounded-lg border px-3.5 py-1.5 text-xs font-semibold text-amber-50 transition-colors hover:border-amber-300/60"
              style={{
                backgroundColor: settings.muted ? 'rgba(255,255,255,0.05)' : 'rgba(245, 158, 11, 0.2)',
                borderColor: settings.muted ? 'rgba(255,224,184,0.2)' : 'rgba(245, 158, 11, 0.6)',
              }}
            >
              {settings.muted ? 'Muted' : 'On'}
            </button>
          </div>

          {/* No Collision Toggle */}
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2 text-xs font-medium text-amber-100/80">
              <ShieldOff className="h-4 w-4 text-amber-300" />
              <span>No Collision</span>
            </span>
            <button
              type="button"
              onClick={() => onUpdateSettings({ noCollision: !settings.noCollision })}
              className="rounded-lg border px-3.5 py-1.5 text-xs font-semibold text-amber-50 transition-colors hover:border-amber-300/60"
              style={{
                backgroundColor: settings.noCollision ? 'rgba(245, 158, 11, 0.2)' : 'rgba(255,255,255,0.05)',
                borderColor: settings.noCollision ? 'rgba(245, 158, 11, 0.6)' : 'rgba(255,224,184,0.2)',
              }}
            >
              {settings.noCollision ? 'On' : 'Off'}
            </button>
          </div>

          {/* Unlimited Nitro Toggle */}
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2 text-xs font-medium text-amber-100/80">
              <Flame className="h-4 w-4 text-amber-300" />
              <span>Unlimited Nitro</span>
            </span>
            <button
              type="button"
              onClick={() => onUpdateSettings({ unlimitedNitro: !settings.unlimitedNitro })}
              className="rounded-lg border px-3.5 py-1.5 text-xs font-semibold text-amber-50 transition-colors hover:border-amber-300/60"
              style={{
                backgroundColor: settings.unlimitedNitro ? 'rgba(245, 158, 11, 0.2)' : 'rgba(255,255,255,0.05)',
                borderColor: settings.unlimitedNitro ? 'rgba(245, 158, 11, 0.6)' : 'rgba(255,224,184,0.2)',
              }}
            >
              {settings.unlimitedNitro ? 'On' : 'Off'}
            </button>
          </div>

          {/* Sandstorm Toggle */}
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2 text-xs font-medium text-amber-100/80">
              <Wind className="h-4 w-4 text-amber-300" />
              <span>Sandstorm</span>
            </span>
            <button
              type="button"
              onClick={() => onUpdateSettings({ sandstorm: !settings.sandstorm })}
              className="rounded-lg border px-3.5 py-1.5 text-xs font-semibold text-amber-50 transition-colors hover:border-amber-300/60"
              style={{
                backgroundColor: settings.sandstorm ? 'rgba(245, 158, 11, 0.2)' : 'rgba(255,255,255,0.05)',
                borderColor: settings.sandstorm ? 'rgba(245, 158, 11, 0.6)' : 'rgba(255,224,184,0.2)',
              }}
            >
              {settings.sandstorm ? 'On' : 'Off'}
            </button>
          </div>

          {/* Steering Sensitivity */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-medium text-amber-100/80">
              <span>Steering Sensitivity</span>
              <span className="tabular-nums text-amber-300">{settings.sensitivity.toFixed(1)}x</span>
            </div>
            <input
              type="range"
              min={0.6}
              max={1.5}
              step={0.1}
              value={settings.sensitivity}
              onChange={(e) => onUpdateSettings({ sensitivity: Number(e.target.value) })}
              className="canyon-range w-full"
            />
          </div>

          {/* Graphics Category */}
          <div className="space-y-3.5 border-t border-amber-100/12 pt-4">
            <div className="flex items-center gap-2 text-[11px] font-bold tracking-wider text-amber-300/90 uppercase">
              <Monitor className="h-3.5 w-3.5" />
              <span>Graphics</span>
            </div>

            {/* Better Reflections Toggle */}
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

            {/* Remove Water Puddles Toggle */}
            <div className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-2 text-xs font-medium text-amber-100/80">
                <Droplets className="h-4 w-4 text-amber-300" />
                <span>Remove Water Puddles</span>
              </span>
              <button
                type="button"
                onClick={() => onUpdateSettings({ removeWaterPuddles: !settings.removeWaterPuddles })}
                className="rounded-lg border px-3.5 py-1.5 text-xs font-semibold text-amber-50 transition-colors hover:border-amber-300/60"
                style={{
                  backgroundColor: settings.removeWaterPuddles ? 'rgba(245, 158, 11, 0.2)' : 'rgba(255,255,255,0.05)',
                  borderColor: settings.removeWaterPuddles ? 'rgba(245, 158, 11, 0.6)' : 'rgba(255,224,184,0.2)',
                }}
              >
                {settings.removeWaterPuddles ? 'On' : 'Off'}
              </button>
            </div>

            {/* Motion Blur Toggle */}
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

            {/* Bloom Toggle */}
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

            {/* Models (Low / High) */}
            <div className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-2 text-xs font-medium text-amber-100/80">
                <Car className="h-4 w-4 text-amber-300" />
                <span>Models</span>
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

            {/* Buggy Paint (for Low buggy style) */}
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

        {/* Compact Controls Key Reference */}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-amber-100/12 pt-4 text-[11px] text-amber-100/65">
          <span>A/D Steer</span>
          <span aria-hidden="true">·</span>
          <span>W/S Speed</span>
          <span aria-hidden="true">·</span>
          <span>F Nitro</span>
          <span aria-hidden="true">·</span>
          <span>Space Handbrake</span>
          <span aria-hidden="true">·</span>
          <span>C Camera</span>
          <span aria-hidden="true">·</span>
          <span>Esc/P Resume</span>
        </div>
      </div>
    </div>
  );
}
