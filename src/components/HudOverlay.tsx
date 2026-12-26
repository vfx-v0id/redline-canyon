import { useRef, useState } from 'react';
import { Camera, Check, Copy, Flame, Pause, Shield, Users, Volume2, VolumeX } from 'lucide-react';
import type { CameraMode, HudSnapshot } from '../game/types';

interface HudOverlayProps {
  hud: HudSnapshot;
  multiplayerInfo?: { isHost: boolean; roomCode: string; playerCount: number } | null;
  onPause: () => void;
  onToggleMute: () => void;
  onCycleCamera: () => void;
  onTouchControl: (steer: number, boost: boolean) => void;
}

const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: 'Chase',
  close: 'Close',
  hood: 'Hood',
  cockpit: 'Cockpit',
};

const CALLOUT_COLORS = {
  amber: 'text-amber-300',
  sky: 'text-sky-300',
  emerald: 'text-emerald-300',
  red: 'text-red-300',
};

export function HudOverlay({
  hud,
  multiplayerInfo,
  onPause,
  onToggleMute,
  onCycleCamera,
  onTouchControl,
}: HudOverlayProps) {
  const [copied, setCopied] = useState(false);
  const steerRef = useRef(0);
  const boostRef = useRef(false);

  const handleCopyCode = () => {
    if (!multiplayerInfo?.roomCode) return;
    try {
      navigator.clipboard?.writeText(multiplayerInfo.roomCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {}
  };

  const setSteer = (steer: number) => {
    steerRef.current = steer;
    onTouchControl(steerRef.current, boostRef.current);
  };

  const setBoost = (boost: boolean) => {
    boostRef.current = boost;
    onTouchControl(steerRef.current, boostRef.current);
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-4 sm:p-5">
      {/* Top Row: Score/Distance left, Actions right */}
      <div className="flex items-start justify-between gap-4">
        <div
          className="rounded-xl border px-4 py-2.5"
          style={{
            backgroundColor: 'rgba(18, 12, 8, 0.72)',
            borderColor: 'rgba(255, 224, 184, 0.18)',
          }}
        >
          <div className="flex items-baseline gap-4">
            <div>
              <div className="text-[11px] font-medium tracking-wide text-amber-200/75">Distance</div>
              <div className="font-display tabular-nums text-2xl font-bold leading-none text-amber-50 sm:text-3xl">
                {hud.distance.toLocaleString()}
                <span className="ml-1 text-xs font-medium text-amber-200/70">m</span>
              </div>
            </div>
            <div className="h-7 w-px bg-amber-100/15" />
            <div>
              <div className="text-[11px] font-medium tracking-wide text-amber-200/75">Score</div>
              <div className="font-display tabular-nums text-2xl font-bold leading-none text-amber-400 sm:text-3xl">
                {hud.score.toLocaleString()}
              </div>
            </div>
            {hud.combo > 1 && (
              <>
                <div className="h-7 w-px bg-amber-100/15" />
                <div>
                  <div className="text-[11px] font-medium tracking-wide text-amber-200/75">Combo</div>
                  <div className="font-display tabular-nums text-xl font-bold leading-none text-sky-300">
                    x{hud.combo}
                  </div>
                </div>
              </>
            )}
          </div>
          {hud.combo > 1 && (
            <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full bg-sky-400 transition-[width] duration-100"
                style={{ width: `${Math.round(hud.comboTimer * 100)}%` }}
              />
            </div>
          )}
        </div>

        {/* Active Multiplayer Room Badge with Copy Code Button */}
        {multiplayerInfo && (
          <div
            className="pointer-events-auto flex items-center gap-3 rounded-xl border px-3.5 py-2 shadow-[0_6px_20px_rgba(0,0,0,0.55)]"
            style={{
              backgroundColor: 'rgba(18, 12, 8, 0.88)',
              borderColor: 'rgba(255, 224, 184, 0.28)',
            }}
          >
            <div className="flex items-center gap-2">
              <span className="inline-block h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-[11px] font-bold uppercase tracking-wider text-amber-200/80">Room:</span>
              <span className="font-mono text-base font-extrabold tracking-widest text-amber-300">
                {multiplayerInfo.roomCode}
              </span>
            </div>

            <button
              type="button"
              onClick={handleCopyCode}
              aria-label="Copy room code"
              title="Copy Room Code"
              className="flex items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-500/20 px-2.5 py-1 text-xs font-bold text-amber-100 hover:bg-amber-500/35 active:scale-95 transition-all"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="text-emerald-300">Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-amber-300" />
                  <span>Copy Code</span>
                </>
              )}
            </button>

            <div className="h-4 w-px bg-amber-100/20" />

            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-100/85">
              <Users className="h-3.5 w-3.5 text-amber-400" />
              <span>
                {multiplayerInfo.playerCount} {multiplayerInfo.playerCount === 1 ? 'Player' : 'Players'}
              </span>
            </div>
          </div>
        )}

        {/* Top-Right: Mute & Pause */}
        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
            title={hud.muted ? 'Unmute (M)' : 'Mute (M)'}
            className="flex h-11 w-11 items-center justify-center rounded-xl border text-amber-50 transition-colors hover:border-amber-300/60 hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-amber-400"
            style={{
              backgroundColor: 'rgba(18, 12, 8, 0.72)',
              borderColor: 'rgba(255, 224, 184, 0.18)',
            }}
          >
            {hud.muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
          </button>
          <button
            type="button"
            onClick={onPause}
            aria-label="Pause game"
            title="Pause (Esc or P)"
            className="flex h-11 items-center gap-2 rounded-xl border px-4 text-sm font-semibold text-amber-50 transition-colors hover:border-amber-300/60 hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-amber-400 whitespace-nowrap shrink-0"
            style={{
              backgroundColor: 'rgba(18, 12, 8, 0.72)',
              borderColor: 'rgba(255, 224, 184, 0.18)',
            }}
          >
            <Pause className="h-4 w-4" />
            <span>Pause</span>
          </button>
        </div>
      </div>

      {/* Transient Event Callout (upper-center, never obscures buggy) */}
      {hud.callout && (
        <div
          key={hud.callout.id}
          className="pointer-events-none absolute top-20 left-1/2 -translate-x-1/2 text-center"
        >
          <div
            className={`font-display text-lg font-bold tracking-wide drop-shadow-[0_2px_6px_rgba(0,0,0,0.75)] sm:text-2xl ${CALLOUT_COLORS[hud.callout.tone]}`}
          >
            {hud.callout.label}
          </div>
          <div className="font-display tabular-nums text-xs font-semibold text-amber-50 drop-shadow-[0_1px_4px_rgba(0,0,0,0.8)] sm:text-sm">
            {hud.callout.points}
          </div>
        </div>
      )}

      {/* Bottom Row: Mobile Touch Pads + Centered Compact Telemetry Dock */}
      <div className="flex flex-col gap-3">
        {/* Touch controls for mobile / touch screens */}
        <div className="pointer-events-auto flex items-end justify-between sm:hidden">
          <div className="flex gap-2">
            <button
              type="button"
              aria-label="Steer left"
              onPointerDown={() => setSteer(-1)}
              onPointerUp={() => setSteer(0)}
              onPointerLeave={() => setSteer(0)}
              onPointerCancel={() => setSteer(0)}
              className="flex h-14 w-16 items-center justify-center rounded-xl border text-lg font-bold text-amber-50 active:scale-95"
              style={{
                backgroundColor: 'rgba(18, 12, 8, 0.72)',
                borderColor: 'rgba(255, 224, 184, 0.25)',
              }}
            >
              ‹
            </button>
            <button
              type="button"
              aria-label="Steer right"
              onPointerDown={() => setSteer(1)}
              onPointerUp={() => setSteer(0)}
              onPointerLeave={() => setSteer(0)}
              onPointerCancel={() => setSteer(0)}
              className="flex h-14 w-16 items-center justify-center rounded-xl border text-lg font-bold text-amber-50 active:scale-95"
              style={{
                backgroundColor: 'rgba(18, 12, 8, 0.72)',
                borderColor: 'rgba(255, 224, 184, 0.25)',
              }}
            >
              ›
            </button>
          </div>
          <button
            type="button"
            aria-label="Nitro boost"
            onPointerDown={() => setBoost(true)}
            onPointerUp={() => setBoost(false)}
            onPointerLeave={() => setBoost(false)}
            onPointerCancel={() => setBoost(false)}
            className="flex h-14 items-center gap-1.5 rounded-xl border px-4 text-sm font-bold text-amber-950 active:scale-95"
            style={{
              backgroundColor: '#f59e0b',
              borderColor: '#fef3c7',
            }}
          >
            <Flame className="h-4 w-4" />
            <span>Nitro</span>
          </button>
        </div>

        {/* Bottom row: Centered Armor/Nitro/Camera dock + compact bottom-right speedometer */}
        <div className="relative flex items-end justify-center gap-3">
          <div
            className="flex w-full max-w-[460px] items-center justify-between gap-4 rounded-xl border px-4 py-2.5 sm:max-w-[372px] sm:px-5 md:max-w-[460px]"
            style={{
              backgroundColor: 'rgba(18, 12, 8, 0.76)',
              borderColor: 'rgba(255, 224, 184, 0.18)',
            }}
          >
            {/* Armor Integrity */}
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-200/75">
                <Shield className="h-3.5 w-3.5" />
                <span>Armor</span>
              </div>
              <div className="flex items-center gap-1.5" aria-label={`Armor ${hud.integrity} of ${hud.maxIntegrity}`}>
                {Array.from({ length: hud.maxIntegrity }).map((_, i) => (
                  <span
                    key={i}
                    className="h-2.5 w-5 rounded-sm transition-colors duration-200"
                    style={{
                      backgroundColor:
                        i < hud.integrity ? '#f59e0b' : 'rgba(255, 255, 255, 0.14)',
                    }}
                  />
                ))}
              </div>
            </div>

            <div className="h-8 w-px bg-amber-100/15" />

            {/* Nitro Gauge */}
            <div className="flex flex-1 flex-col gap-1 min-w-[96px]">
              <div className="flex items-center justify-between text-[11px] font-medium text-amber-200/75">
                <span className="flex items-center gap-1">
                  <Flame className={`h-3.5 w-3.5 ${hud.isBoosting ? 'text-sky-300' : ''}`} />
                  <span>Nitro</span>
                  <span className="hidden text-[10px] text-amber-200/50 sm:inline">(F)</span>
                </span>
                <span className="tabular-nums">{hud.unlimitedNitro ? '∞' : `${hud.nitro}%`}</span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-sm bg-white/12">
                <div
                  className="h-full transition-[width] duration-100"
                  style={{
                    width: `${hud.unlimitedNitro ? 100 : hud.nitro}%`,
                    backgroundColor: hud.isBoosting
                      ? '#38bdf8'
                      : hud.unlimitedNitro
                        ? '#fb923c'
                        : '#f59e0b',
                  }}
                />
              </div>
            </div>

            {/* Camera Cycle Button */}
            <button
              type="button"
              onClick={onCycleCamera}
              title="Switch camera (C)"
              className="pointer-events-auto hidden h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold text-amber-50 transition-colors hover:border-amber-300/60 hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-amber-400 whitespace-nowrap shrink-0 sm:flex"
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.06)',
                borderColor: 'rgba(255, 224, 184, 0.2)',
              }}
            >
              <Camera className="h-3.5 w-3.5" />
              <span>{CAMERA_LABELS[hud.cameraMode]}</span>
            </button>
          </div>

          {/* Bottom-right small accurate analog + digital speedometer */}
          <SpeedometerGauge
            speedKmh={hud.speedKmh}
            isBoosting={hud.isBoosting}
            isHandbraking={hud.isHandbraking}
          />
        </div>
      </div>
    </div>
  );
}

const MAX_SPEED_SCALE = 280;
const ARC_START_DEG = -130;
const ARC_SWEEP_DEG = 260;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function SpeedometerGauge({
  speedKmh,
  isBoosting,
  isHandbraking,
}: {
  speedKmh: number;
  isBoosting: boolean;
  isHandbraking: boolean;
}) {
  const clamped = Math.max(0, Math.min(MAX_SPEED_SCALE, speedKmh));
  const ratio = clamped / MAX_SPEED_SCALE;
  const needleDeg = ARC_START_DEG + ratio * ARC_SWEEP_DEG;
  const cx = 56;
  const cy = 56;
  const radius = 44;

  const trackPath = describeArc(cx, cy, radius, ARC_START_DEG, ARC_START_DEG + ARC_SWEEP_DEG);
  const redlinePath = describeArc(cx, cy, radius, ARC_START_DEG + ARC_SWEEP_DEG * 0.78, ARC_START_DEG + ARC_SWEEP_DEG);
  const activeEnd = ARC_START_DEG + Math.max(0.5, ratio * ARC_SWEEP_DEG);
  const activePath = ratio > 0.004 ? describeArc(cx, cy, radius, ARC_START_DEG, activeEnd) : null;
  const needleTip = polarToCartesian(cx, cy, 36, needleDeg);
  const accentColor = isHandbraking ? '#ef4444' : isBoosting ? '#38bdf8' : '#f59e0b';

  const majorTicks = [0, 40, 80, 120, 160, 200, 240, 280];

  return (
    <div
      className="pointer-events-none absolute right-0 bottom-0 hidden h-[112px] w-[112px] select-none flex-col items-center justify-center rounded-full border shadow-xl sm:flex"
      style={{
        backgroundColor: 'rgba(18, 12, 8, 0.84)',
        borderColor: isHandbraking
          ? 'rgba(239, 68, 68, 0.55)'
          : isBoosting
            ? 'rgba(56, 189, 248, 0.55)'
            : 'rgba(255, 224, 184, 0.22)',
      }}
      aria-label={`Speed ${speedKmh} kilometers per hour`}
    >
      <svg viewBox="0 0 112 112" className="h-full w-full">
        {/* Base dial track */}
        <path d={trackPath} fill="none" stroke="rgba(255, 232, 205, 0.14)" strokeWidth="6" strokeLinecap="round" />
        {/* Redline band */}
        <path d={redlinePath} fill="none" stroke="rgba(239, 68, 68, 0.55)" strokeWidth="6" strokeLinecap="round" />
        {/* Live speed progress arc */}
        {activePath && (
          <path d={activePath} fill="none" stroke={accentColor} strokeWidth="6" strokeLinecap="round" />
        )}
        {/* Major tick marks */}
        {majorTicks.map((t) => {
          const deg = ARC_START_DEG + (t / MAX_SPEED_SCALE) * ARC_SWEEP_DEG;
          const pOuter = polarToCartesian(cx, cy, 41, deg);
          const pInner = polarToCartesian(cx, cy, 34, deg);
          return (
            <line
              key={t}
              x1={pInner.x}
              y1={pInner.y}
              x2={pOuter.x}
              y2={pOuter.y}
              stroke={t >= 220 ? 'rgba(248, 113, 113, 0.85)' : 'rgba(255, 243, 199, 0.55)'}
              strokeWidth={t % 80 === 0 ? 1.8 : 1.1}
            />
          );
        })}
        {/* Needle */}
        <line
          x1={cx}
          y1={cy}
          x2={needleTip.x}
          y2={needleTip.y}
          stroke={isHandbraking ? '#f87171' : '#fef3c7'}
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <circle cx={cx} cy={cy} r="4.5" fill={accentColor} />
        <circle cx={cx} cy={cy} r="2" fill="#120c08" />
      </svg>

      {/* Digital accurate speed readout */}
      <div className="absolute inset-x-0 bottom-4 flex flex-col items-center leading-none">
        <span className="font-display tabular-nums text-[22px] font-bold tracking-tight text-amber-50">
          {speedKmh}
        </span>
        <span
          className={`mt-0.5 text-[9px] font-bold tracking-wider uppercase ${
            isHandbraking ? 'text-red-400' : isBoosting ? 'text-sky-300' : 'text-amber-200/70'
          }`}
        >
          {isHandbraking ? 'Brake' : 'km/h'}
        </span>
      </div>
    </div>
  );
}
