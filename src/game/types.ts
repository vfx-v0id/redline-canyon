export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';

export type GameMode = 'normal' | 'no-collision' | 'rush-hour' | 'weather-hazard';

export type CameraMode = 'chase' | 'close' | 'hood' | 'cockpit';

export interface BuggyLivery {
  id: string;
  name: string;
  body: string;
  accent: string;
  cage: string;
  shock: string;
  number: string;
}

export const PLAYER_LIVERIES: BuggyLivery[] = [
  {
    id: 'amber',
    name: 'Solar Amber',
    body: '#e67e22',
    accent: '#fef3c7',
    cage: '#1e242b',
    shock: '#facc15',
    number: '07',
  },
  {
    id: 'crimson',
    name: 'Redline',
    body: '#dc2626',
    accent: '#f8fafc',
    cage: '#1c1917',
    shock: '#f97316',
    number: '24',
  },
  {
    id: 'cobalt',
    name: 'Baja Blue',
    body: '#0284c7',
    accent: '#e0f2fe',
    cage: '#0f172a',
    shock: '#f59e0b',
    number: '11',
  },
  {
    id: 'emerald',
    name: 'Canyon Sage',
    body: '#059669',
    accent: '#fef08a',
    cage: '#18181b',
    shock: '#fb923c',
    number: '42',
  },
  {
    id: 'ivory',
    name: 'Dust Ivory',
    body: '#e7e5e4',
    accent: '#ea580c',
    cage: '#292524',
    shock: '#ef4444',
    number: '88',
  },
];

export type BuggyModelTier = 'low' | 'high';

export interface GameSettings {
  cameraMode: CameraMode;
  muted: boolean;
  sensitivity: number; // 0.6 to 1.5
  liveryId: string;
  modelTier: BuggyModelTier;
  noCollision: boolean;
  unlimitedNitro: boolean;
  sandstorm: boolean;
  betterReflections: boolean;
  removeWaterPuddles: boolean;
  motionBlur: boolean;
  bloom: boolean;
}

export interface HudCallout {
  id: number;
  label: string;
  points: string;
  tone: 'amber' | 'sky' | 'emerald' | 'red';
}

export interface HudSnapshot {
  phase: GamePhase;
  distance: number; // meters
  bestDistance: number;
  score: number;
  bestScore: number;
  speedKmh: number;
  maxSpeedKmh: number;
  nitro: number; // 0..100
  unlimitedNitro: boolean;
  isBoosting: boolean;
  isHandbraking: boolean;
  integrity: number; // 0..3
  maxIntegrity: number;
  combo: number;
  comboTimer: number; // 0..1
  overtakes: number;
  airTime: number; // seconds
  isAirborne: boolean;
  callout: HudCallout | null;
  elapsedTime: number;
  cameraMode: CameraMode;
  muted: boolean;
  webglError: string | null;
}

export interface RunSummary {
  distance: number;
  bestDistance: number;
  score: number;
  bestScore: number;
  isNewBest: boolean;
  topSpeedKmh: number;
  overtakes: number;
  airTime: number;
  elapsedTime: number;
}
