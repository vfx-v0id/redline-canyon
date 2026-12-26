import * as THREE from 'three';
import { CSM } from 'three/addons/csm/CSM.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { CanyonAudio } from './audio';
import { createBuggyRig, type BuggyRig } from './buggy';
import { createHighCoupeRig } from './coupeHigh';
import { createNametagSprite, type PlayerSyncData } from './multiplayer';
import {
  CANYON_SUN_DIR,
  CANYON_SUN_OFFSET,
  MAX_WATER_WAKES,
  STORM_SKY_GLSL,
  applyFresnelRim,
  applySubsurfaceScattering,
  atmosphereUniforms,
  createVolumetricSmokeMaterial,
  registerAtmosphereAndShadows,
  waterUniforms,
} from './sss';
import {
  TITLE_CUTSCENE_DURATION,
  TITLE_RAMP_L_X,
  TITLE_RAMP_R_X,
  buildTitleRampGroup,
  evaluateTitleCutscene,
} from './titleCutscene';
import { createProceduralTextures, type ProceduralTextureSet } from './textures';
import {
  PLAYER_LIVERIES,
  type BuggyLivery,
  type BuggyModelTier,
  type CameraMode,
  type GamePhase,
  type GameSettings,
  type HudCallout,
  type HudSnapshot,
  type RunSummary,
} from './types';
import {
  CanyonWorld,
  ROAD_HALF_WIDTH,
  groundHeightAt,
  roadHeightAt,
  trackCenterX,
  trackSlopeX,
  waterBasinAt,
} from './world';

const RIVAL_LIVERIES: BuggyLivery[] = [
  { id: 'r1', name: 'Rustjaw', body: '#8f341b', accent: '#f59e0b', cage: '#1c1917', shock: '#ef4444', number: '04' },
  { id: 'r2', name: 'Tarhound', body: '#1f2328', accent: '#dc2626', cage: '#0c0a09', shock: '#f97316', number: '13' },
  { id: 'r3', name: 'Warbone', body: '#d6cbb8', accent: '#7f1d1d', cage: '#292524', shock: '#facc15', number: '27' },
  { id: 'r4', name: 'Bloodiron', body: '#991b1b', accent: '#e7e5e4', cage: '#18181b', shock: '#fbbf24', number: '38' },
  { id: 'r5', name: 'Dunevolt', body: '#b45309', accent: '#fef08a', cage: '#1c1917', shock: '#38bdf8', number: '49' },
  { id: 'r6', name: 'Hazard', body: '#ca8a04', accent: '#18181b', cage: '#1c1917', shock: '#dc2626', number: '55' },
  { id: 'r7', name: 'Gritsteel', body: '#475569', accent: '#fb923c', cage: '#0f172a', shock: '#facc15', number: '66' },
  { id: 'r8', name: 'Petrol', body: '#155e75', accent: '#f97316', cage: '#0c0a09', shock: '#eab308', number: '72' },
  { id: 'r9', name: 'Ashviper', body: '#4d5239', accent: '#f8fafc', cage: '#1c1917', shock: '#ef4444', number: '84' },
  { id: 'r10', name: 'Scorch', body: '#7c2d12', accent: '#fbbf24', cage: '#18181b', shock: '#f97316', number: '99' },
];

const STORAGE_BEST_DIST = 'redline_canyon_best_dist_v1';
const STORAGE_BEST_SCORE = 'redline_canyon_best_score_v1';

interface BoulderEntity {
  group: THREE.Group;
  z: number;
  offsetX: number;
  radius: number;
  active: boolean;
  nearMissed: boolean;
}

interface RampEntity {
  group: THREE.Group;
  z: number;
  offsetX: number;
  halfW: number;
  halfLen: number;
  height: number;
  active: boolean;
}

interface BoostPadEntity {
  mesh: THREE.Mesh;
  z: number;
  offsetX: number;
  halfW: number;
  halfLen: number;
  active: boolean;
  triggered: boolean;
}

interface PickupEntity {
  group: THREE.Group;
  kind: 'nitro' | 'coin' | 'heart';
  z: number;
  offsetX: number;
  yOffset: number;
  active: boolean;
  spinPhase: number;
}

interface LateralChassisState {
  offsetX: number;
  velX: number;
  steerRack: number;
  steerAngle: number;
  headingOffset: number;
  yawRate: number;
  slipAngle: number;
  smoothedLatAccel: number;
  roll: number;
  rollVel: number;
}

interface RivalEntity extends LateralChassisState {
  rig: BuggyRig;
  z: number;
  targetOffsetX: number;
  laneTimer: number;
  baseSpeed: number;
  speed: number;
  role: 'weaver' | 'cruiser' | 'charger';
  aggroCooldown: number;
  overtaken: boolean;
  nearMissed: boolean;
  bouncePhase: number;
  y: number;
  velY: number;
  isAirborne: boolean;
  pitch: number;
  boostTimer: number;
  speedBoost: number;
  seekTimer: number;
  likesJumps: boolean;
}

interface RemotePlayerEntry {
  id: string;
  username: string;
  modelTier: BuggyModelTier;
  liveryId: string;
  rig: BuggyRig;
  nametag: THREE.Sprite;
  current: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    roll: number;
    speed: number;
    steerAngle: number;
    bounce: number;
    groundClearance: number;
  };
  target: PlayerSyncData;
  lastPacketTime: number;
}

interface DustParticle {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  seed: number;
  active: boolean;
  age: number;
  life: number;
  vx: number;
  vy: number;
  vz: number;
  startScale: number;
  endScale: number;
  baseOpacity: number;
  isSplash: boolean;
}

const EdgeMotionBlurShader = {
  uniforms: {
    tDiffuse: { value: null },
    uIntensity: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uIntensity;
    varying vec2 vUv;
    void main() {
      vec2 dir = vUv - vec2(0.5);
      float sideDist = abs(dir.x) * 2.0;
      float radDist = length(dir) * 2.0;
      float edgeMask = smoothstep(0.32, 0.96, sideDist * 0.85 + radDist * 0.24);
      float amount = uIntensity * edgeMask;
      if (amount < 0.002) {
        gl_FragColor = texture2D(tDiffuse, vUv);
        return;
      }
      vec2 stepUv = dir * (amount * 0.0115);
      vec3 acc = vec3(0.0);
      const float samples = 10.0;
      for (int i = 0; i < 10; i++) {
        float t = float(i) / (samples - 1.0);
        vec2 sampleUv = clamp(vUv - stepUv * (t * 8.0), 0.001, 0.999);
        acc += texture2D(tDiffuse, sampleUv).rgb;
      }
      vec3 blurred = acc / samples;
      // Subtle peripheral speed chromatic fringe on strong boost
      float ca = amount * 0.0038;
      float rEdge = texture2D(tDiffuse, clamp(vUv - dir * ca, 0.001, 0.999)).r;
      float bEdge = texture2D(tDiffuse, clamp(vUv + dir * ca, 0.001, 0.999)).b;
      blurred.r = mix(blurred.r, rEdge, 0.25);
      blurred.b = mix(blurred.b, bEdge, 0.25);
      gl_FragColor = vec4(blurred, 1.0);
    }
  `,
};

const CutsceneDoFShader = {
  uniforms: {
    tDiffuse: { value: null },
    uStrength: { value: 0.0 },
    uAspect: { value: 1.777 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uStrength;
    uniform float uAspect;
    varying vec2 vUv;

    void main() {
      if (uStrength < 0.004) {
        gl_FragColor = texture2D(tDiffuse, vUv);
        return;
      }

      // Shallow cinema focus band across the center subject, softly defocusing foreground/sky/edges
      vec2 d = vUv - 0.5;
      float band = abs(d.y) * 1.18 + abs(d.x) * 0.62;
      float coc = smoothstep(0.18, 0.62, band) * uStrength;
      if (coc < 0.003) {
        gl_FragColor = texture2D(tDiffuse, vUv);
        return;
      }

      vec2 radius = vec2(coc * 0.011 / max(0.5, uAspect), coc * 0.011);
      vec3 acc = texture2D(tDiffuse, vUv).rgb * 0.16;
      acc += texture2D(tDiffuse, clamp(vUv + vec2(radius.x, 0.0), 0.001, 0.999)).rgb * 0.105;
      acc += texture2D(tDiffuse, clamp(vUv - vec2(radius.x, 0.0), 0.001, 0.999)).rgb * 0.105;
      acc += texture2D(tDiffuse, clamp(vUv + vec2(0.0, radius.y), 0.001, 0.999)).rgb * 0.105;
      acc += texture2D(tDiffuse, clamp(vUv - vec2(0.0, radius.y), 0.001, 0.999)).rgb * 0.105;
      acc += texture2D(tDiffuse, clamp(vUv + vec2(radius.x, radius.y) * 0.72, 0.001, 0.999)).rgb * 0.105;
      acc += texture2D(tDiffuse, clamp(vUv + vec2(-radius.x, radius.y) * 0.72, 0.001, 0.999)).rgb * 0.105;
      acc += texture2D(tDiffuse, clamp(vUv + vec2(radius.x, -radius.y) * 0.72, 0.001, 0.999)).rgb * 0.105;
      acc += texture2D(tDiffuse, clamp(vUv + vec2(-radius.x, -radius.y) * 0.72, 0.001, 0.999)).rgb * 0.105;
      gl_FragColor = vec4(acc, 1.0);
    }
  `,
};

interface DebrisParticle {
  mesh: THREE.Mesh;
  active: boolean;
  age: number;
  life: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  active: boolean;
  age: number;
  life: number;
  vx: number;
  vy: number;
  vz: number;
}

// Reusable scratch vectors (zero per-frame GC allocations)
const _camTargetPos = new THREE.Vector3();
const _camLookAt = new THREE.Vector3();
const _cockpitEye = new THREE.Vector3();
const _cockpitLook = new THREE.Vector3();
const _skyPos = new THREE.Vector3();
const _orbitPos = new THREE.Vector3();
const _orbitPivot = new THREE.Vector3();
const _reflOrigin = new THREE.Vector3();
const _reflNormal = new THREE.Vector3(0, 1, 0);
const _reflView = new THREE.Vector3();
const _reflForward = new THREE.Vector3();
const _reflUp = new THREE.Vector3();
const _reflTarget = new THREE.Vector3();
const _reflRotMat = new THREE.Matrix4();
const _reflPlane = new THREE.Plane();
const _reflClipPlane = new THREE.Vector4();
const _reflQ = new THREE.Vector4();
const _reflBiasMat = new THREE.Matrix4().set(
  0.5, 0.0, 0.0, 0.5,
  0.0, 0.5, 0.0, 0.5,
  0.0, 0.0, 0.5, 0.5,
  0.0, 0.0, 0.0, 1.0
);

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export interface EngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onGameOver: (summary: RunSummary) => void;
  onTitleFade?: (opacity: number) => void;
}

export class CanyonGameEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: EngineCallbacks;
  private readonly isSoftwareGl: boolean;
  private readonly audio = new CanyonAudio();

  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private reflectionCamera = new THREE.PerspectiveCamera();
  private reflectionRT: THREE.WebGLRenderTarget | null = null;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private motionBlurPass: ShaderPass | null = null;
  private motionBlurStrength = 0;
  private dofPass: ShaderPass | null = null;
  private cutsceneDofStrength = 0;
  private csm: CSM | null = null;
  private lastCsmFov = 62;
  private skyMesh!: THREE.Mesh;
  private skyMat!: THREE.ShaderMaterial;
  private sunDiscMat!: THREE.MeshBasicMaterial;
  private sunHaloMat!: THREE.MeshBasicMaterial;
  private farGround!: THREE.Mesh;
  private horizonGroup!: THREE.Group;
  private sunGroup!: THREE.Group;
  private textures!: ProceduralTextureSet;
  private world!: CanyonWorld;
  private playerRig!: BuggyRig;
  private titleStageGroup: THREE.Group | null = null;
  private titleCutsceneTime = 0;
  private titleLastLoopFade = -1;
  private titleLandSparkedL = false;
  private titleLandSparkedR = false;
  private titleDustAccumL = 0;
  private titleDustAccumR = 0;

  // Entity pools
  private rivals: RivalEntity[] = [];
  private remotePlayers = new Map<string, RemotePlayerEntry>();
  private boulders: BoulderEntity[] = [];
  private ramps: RampEntity[] = [];
  private boostPads: BoostPadEntity[] = [];
  private pickups: PickupEntity[] = [];
  private dustPool: DustParticle[] = [];
  private debrisPool: DebrisParticle[] = [];
  private sparkPool: SparkParticle[] = [];

  // Shared geometries & materials for spawned objects
  private sharedBoulderGeo!: THREE.DodecahedronGeometry;
  private sharedBoulderMat!: THREE.MeshStandardMaterial;
  private sharedShadowGeo!: THREE.PlaneGeometry;
  private sharedShadowMat!: THREE.MeshBasicMaterial;
  private sharedRampGeo!: THREE.BufferGeometry;
  private sharedRampDeckGeo!: THREE.PlaneGeometry;
  private sharedRampSlatGeo!: THREE.BoxGeometry;
  private sharedRampRailGeo!: THREE.BoxGeometry;
  private sharedRampPoleGeo!: THREE.CylinderGeometry;
  private sharedRampFlagGeo!: THREE.BoxGeometry;
  private sharedRampBaseGeo!: THREE.CylinderGeometry;
  private sharedRampMat!: THREE.MeshStandardMaterial;
  private sharedRampSideMat!: THREE.MeshStandardMaterial;
  private sharedRampSlatMat!: THREE.MeshStandardMaterial;
  private sharedRampRailMat!: THREE.MeshStandardMaterial;
  private sharedRampPoleMat!: THREE.MeshStandardMaterial;
  private sharedRampFlagMat!: THREE.MeshStandardMaterial;
  private sharedBoostGeo!: THREE.PlaneGeometry;
  private sharedBoostMat!: THREE.MeshStandardMaterial;
  private sharedSmokeGeo!: THREE.PlaneGeometry;
  private sharedNitroBodyGeo!: THREE.CylinderGeometry;
  private sharedNitroBodyMat!: THREE.MeshStandardMaterial;
  private sharedNitroRingGeo!: THREE.TorusGeometry;
  private sharedNitroRingMat!: THREE.MeshBasicMaterial;
  private sharedCoinGeo!: THREE.TorusGeometry;
  private sharedCoinCoreGeo!: THREE.OctahedronGeometry;
  private sharedCoinMat!: THREE.MeshStandardMaterial;
  private sharedHeartGeo!: THREE.ExtrudeGeometry;
  private sharedHeartMat!: THREE.MeshStandardMaterial;
  private sharedHeartRingGeo!: THREE.TorusGeometry;
  private sharedHeartRingMat!: THREE.MeshBasicMaterial;
  private sharedDebrisGeo!: THREE.BoxGeometry;
  private sharedDebrisMat!: THREE.MeshStandardMaterial;
  private sharedSparkGeo!: THREE.BoxGeometry;
  private sharedSparkMat!: THREE.MeshBasicMaterial;

  // Input state
  private keys = {
    left: false,
    right: false,
    up: false,
    down: false,
    boost: false,
    handbrake: false,
  };
  private touchSteer = 0; // -1, 0, +1
  private touchBoost = false;

  // Game settings & persistent high scores
  private settings: GameSettings;
  private bestDistance = 0;
  private bestScore = 0;

  // Runtime simulation state
  private phase: GamePhase = 'title';
  private simTime = 0;
  private elapsedRunTime = 0;
  private chunkSeedCounter = 10;
  private lastSpawnZ = -40;
  private hudEmitAccum = 0;

  // Player physics state (heading-first rally bicycle model)
  private playerZ = 0;
  private playerOffsetX = 0; // Lateral offset from canyon centerline
  private playerWorldX = 0;
  private playerY = 0;
  private playerVelX = 0;
  private playerVelY = 0;
  private playerSpeed = 24;
  private topSpeed = 0;
  private steerRack = 0; // -1..1 progressive front wheel steering rack
  private headingOffset = 0; // Chassis heading angle vs canyon centerline (+ right, - left)
  private yawRate = 0; // Angular velocity of chassis heading (rad/s)
  private slipAngle = 0; // Difference between nose heading and actual travel direction
  private playerSteerAngle = 0;
  private playerYaw = 0;
  private playerPitch = 0;
  private playerRoll = 0;
  private rollVel = 0; // Second-order suspension roll velocity
  private smoothedLatAccel = 0; // Filtered lateral acceleration to eliminate body roll jitter
  private camRoll = 0; // Subtle banking roll for chase camera feel
  private headSwayX = 0; // Subtle driver helmet lateral G-force sway in cockpit view
  private headLookX = 0; // Look-into-apex offset in cockpit view
  private isAirborne = false;
  private currentAirTime = 0;
  private totalAirTime = 0;

  // Gameplay stats
  private distance = 0;
  private score = 0;
  private nitro = 65;
  private isBoosting = false;
  private boostPadTimer = 0;
  private integrity = 3;
  private readonly maxIntegrity = 3;
  private invulnTimer = 0;
  private combo = 1;
  private comboTimer = 0;
  private overtakes = 0;
  private shakeIntensity = 0;
  private scrapeSoundCooldown = 0;
  private dustSpawnAccum = 0;
  private stormBlend = 0;
  private stormGustAccum = 0;
  private currentCallout: HudCallout | null = null;
  private calloutTimer = 0;
  private calloutIdCounter = 1;
  private webglError: string | null = null;

  // Camera smoothing & mouse-orbit state
  private camPos = new THREE.Vector3(0, 6, 12);
  private camLook = new THREE.Vector3(0, 2, -16);
  private camFov = 62;
  private isOrbitDragging = false;
  private orbitPointerId: number | null = null;
  private orbitLastX = 0;
  private orbitLastY = 0;
  private camOrbitYaw = 0;
  private camOrbitPitch = 0;
  private camOrbitBlend = 0;
  private camOrbitIdleTimer = 0;
  private camOrbitMoved = false;

  // Loop & lifecycle handles
  private frameId = 0;
  private lastFrameMs = 0;
  private disposed = false;
  private resizeObserver: ResizeObserver | null = null;
  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundVisibility: () => void;
  private boundContextLost: (e: Event) => void;
  private boundContextRestored: () => void;

  constructor(container: HTMLElement, initialSettings: GameSettings, callbacks: EngineCallbacks) {
    this.container = container;
    this.settings = { ...initialSettings };
    this.stormBlend = initialSettings.sandstorm ? 1 : 0;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();
    this.audio.setMuted(initialSettings.muted);

    // Load persisted personal bests safely
    try {
      const savedDist = Number(localStorage.getItem(STORAGE_BEST_DIST) || '0');
      const savedScore = Number(localStorage.getItem(STORAGE_BEST_SCORE) || '0');
      if (Number.isFinite(savedDist)) this.bestDistance = savedDist;
      if (Number.isFinite(savedScore)) this.bestScore = savedScore;
    } catch {
      // ignore storage restrictions
    }

    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);
    this.boundPointerDown = this.handlePointerDown.bind(this);
    this.boundPointerMove = this.handlePointerMove.bind(this);
    this.boundPointerUp = this.handlePointerUp.bind(this);
    this.boundVisibility = this.handleVisibilityChange.bind(this);
    this.boundContextLost = this.handleContextLost.bind(this);
    this.boundContextRestored = this.handleContextRestored.bind(this);

    const ok = this.initScene();
    if (!ok) {
      this.emitHud();
      return;
    }

    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('pointermove', this.boundPointerMove);
    window.addEventListener('pointerup', this.boundPointerUp);
    window.addEventListener('pointercancel', this.boundPointerUp);
    document.addEventListener('visibilitychange', this.boundVisibility);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
    this.handleResize();

    this.emitHud();
    this.lastFrameMs = performance.now();
    this.scheduleNextFrame();
  }

  private initScene(): boolean {
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !this.isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      this.webglError = 'WebGL is not available in this browser.';
      return false;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !this.isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.style.cursor = 'grab';
    renderer.domElement.addEventListener('pointerdown', this.boundPointerDown);
    renderer.domElement.addEventListener('webglcontextlost', this.boundContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', this.boundContextRestored);

    this.container.innerHTML = '';
    this.container.appendChild(renderer.domElement);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#cf7e42');
    scene.fog = new THREE.FogExp2('#c7753e', 0.0018);
    this.scene = scene;

    // Studio environment map for crisp metallic roll cage, rims & exhaust highlights
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.1, 1100);

    // Off-screen planar reflection render target for desert water washes
    const reflSize = this.isSoftwareGl ? 256 : 512;
    this.reflectionRT = new THREE.WebGLRenderTarget(reflSize, reflSize, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      type: THREE.HalfFloatType,
      depthBuffer: true,
    });
    waterUniforms.tReflection.value = this.reflectionRT.texture;
    waterUniforms.hasReflection.value = 0;

    // Procedural textures
    this.textures = createProceduralTextures(renderer);
    waterUniforms.tSky.value = this.textures.skyMap;
    waterUniforms.causticsEnabled.value = this.settings.removeWaterPuddles ? 0 : 1;

    // Scorched Fury Road desert sky dome + seamless animated Mexico-style cloudy sandstorm skybox
    const skyGeo = new THREE.SphereGeometry(860, 32, 20);
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uSkyNormal: { value: this.textures.skyMap },
        uStorm: atmosphereUniforms.storm,
        uTime: atmosphereUniforms.time,
        uFogColor: atmosphereUniforms.fogColor,
        uSunFogColor: atmosphereUniforms.sunFogColor,
        uSunDir: { value: CANYON_SUN_DIR },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vSkyDir;
        void main() {
          vUv = uv;
          vSkyDir = normalize( position );
          gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
        }
      `,
      fragmentShader: `
        uniform sampler2D uSkyNormal;
        uniform float uStorm;
        uniform float uTime;
        uniform vec3 uFogColor;
        uniform vec3 uSunFogColor;
        uniform vec3 uSunDir;
        varying vec2 vUv;
        varying vec3 vSkyDir;
        ${STORM_SKY_GLSL}
        void main() {
          vec3 colNormal = texture2D( uSkyNormal, vUv ).rgb;
          vec3 col = colNormal;
          if ( uStorm > 0.001 ) {
            vec3 colStorm = evalStormSky( vSkyDir, uTime, uSunDir, uFogColor, uSunFogColor );
            col = mix( colNormal, colStorm, uStorm );
          }
          gl_FragColor = vec4( col, 1.0 );
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.skyMat.userData = { skipVolumetricFog: true };
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    this.skyMesh.renderOrder = -10;
    scene.add(this.skyMesh);

    // Vast endless desert floor stretching seamlessly to the horizon (zero void seams)
    const farGroundGeo = new THREE.PlaneGeometry(2400, 2400);
    farGroundGeo.rotateX(-Math.PI / 2);
    const farSandMap = this.textures.sandMap.clone();
    farSandMap.wrapS = THREE.RepeatWrapping;
    farSandMap.wrapT = THREE.RepeatWrapping;
    farSandMap.repeat.set(90, 90);
    farSandMap.needsUpdate = true;
    const farSandNormal = this.textures.sandNormal.clone();
    farSandNormal.wrapS = THREE.RepeatWrapping;
    farSandNormal.wrapT = THREE.RepeatWrapping;
    farSandNormal.repeat.set(90, 90);
    farSandNormal.needsUpdate = true;
    const farGroundMat = new THREE.MeshStandardMaterial({
      map: farSandMap,
      normalMap: farSandNormal,
      normalScale: new THREE.Vector2(1.4, 1.4),
      color: '#ba7039',
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.01,
    });
    this.farGround = new THREE.Mesh(farGroundGeo, farGroundMat);
    this.farGround.position.y = -64;
    this.farGround.receiveShadow = true;
    scene.add(this.farGround);

    // Large blazing desert sun positioned higher above the far canyon silhouettes (-Z horizon)
    this.sunGroup = new THREE.Group();
    this.sunDiscMat = new THREE.MeshBasicMaterial({
      map: this.textures.sunDiscMap,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    this.sunDiscMat.userData = { skipVolumetricFog: true };
    const sunDisc = new THREE.Mesh(new THREE.PlaneGeometry(340, 340), this.sunDiscMat);
    sunDisc.position.set(96, 136, -640);
    this.sunHaloMat = new THREE.MeshBasicMaterial({
      map: this.textures.sunDiscMap,
      transparent: true,
      opacity: 0.46,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    this.sunHaloMat.userData = { skipVolumetricFog: true };
    const sunHalo = new THREE.Mesh(new THREE.PlaneGeometry(660, 660), this.sunHaloMat);
    sunHalo.position.set(96, 136, -648);
    this.sunGroup.add(sunHalo, sunDisc);
    scene.add(this.sunGroup);

    // Layered procedurally sculpted sandstone mesa & canyon ridge silhouette ring along the horizon
    this.horizonGroup = new THREE.Group();
    const hMesaGeo = new THREE.CylinderGeometry(34, 62, 74, 20, 8);
    {
      const p = hMesaGeo.attributes.position as THREE.BufferAttribute;
      for (let k = 0; k < p.count; k++) {
        const x = p.getX(k);
        const y = p.getY(k);
        const z = p.getZ(k);
        const r = Math.hypot(x, z);
        if (r > 1) {
          const ang = Math.atan2(z, x);
          const ny = (y + 37) / 74;
          const sc = 1 + Math.sin(ang * 7 + ny * 1.3) * 0.14 + Math.sin(ny * 14) * 0.06;
          p.setXYZ(k, x * sc, y, z * sc);
        }
      }
      hMesaGeo.computeVertexNormals();
    }
    const hRidgeGeo = new THREE.CylinderGeometry(10, 58, 92, 18, 8);
    {
      const p = hRidgeGeo.attributes.position as THREE.BufferAttribute;
      for (let k = 0; k < p.count; k++) {
        const x = p.getX(k);
        const y = p.getY(k);
        const z = p.getZ(k);
        const r = Math.hypot(x, z);
        if (r > 1) {
          const ang = Math.atan2(z, x);
          const ny = (y + 46) / 92;
          const sc = 1 + Math.cos(ang * 5 - ny * 2.1) * 0.22 + Math.sin(ang * 11) * 0.08;
          p.setXYZ(k, x * sc, y + Math.sin(ang * 3) * (ny > 0.7 ? 7 : 0), z * sc);
        }
      }
      hRidgeGeo.computeVertexNormals();
    }
    const hMat = applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: '#883f22',
        roughness: 0.95,
        metalness: 0.0,
        envMapIntensity: 0.01,
        flatShading: true,
      }),
      { color: '#ffd085', intensity: 0.68, power: 3.0 }
    );
    applySubsurfaceScattering(hMat, {
      color: '#ff964d',
      intensity: 0.36,
      distortion: 0.4,
      power: 3.8,
      scale: 0.95,
      rim: 0.5,
      shadowMask: 0.4,
    });
    const hMatFar = applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: '#6b301b',
        roughness: 0.95,
        metalness: 0.0,
        envMapIntensity: 0.01,
        flatShading: true,
      }),
      { color: '#ffd591', intensity: 0.72, power: 2.8 }
    );
    applySubsurfaceScattering(hMatFar, {
      color: '#ffaa5c',
      intensity: 0.42,
      distortion: 0.42,
      power: 3.2,
      scale: 1.0,
      rim: 0.55,
      shadowMask: 0.35,
    });
    const ridgeCount = 28;
    for (let i = 0; i < ridgeCount; i++) {
      const angle = (i / ridgeCount) * Math.PI * 2;
      const dist = 380 + (i % 3) * 58;
      const isMesa = i % 2 === 0;
      const m = new THREE.Mesh(isMesa ? hMesaGeo : hRidgeGeo, i % 3 === 0 ? hMatFar : hMat);
      const sx = 1.25 + ((i * 37) % 10) * 0.14;
      const sy = 0.65 + ((i * 53) % 10) * 0.11;
      const sz = 0.95 + ((i * 29) % 10) * 0.08;
      m.scale.set(sx, sy, sz);
      const halfH = isMesa ? 37 * sy : 46 * sy;
      m.position.set(Math.cos(angle) * dist, halfH - 12, Math.sin(angle) * dist);
      m.rotation.y = angle + Math.PI * 0.5;
      this.horizonGroup.add(m);
    }
    scene.add(this.horizonGroup);

    // High-contrast golden-hour lighting rig: ultra-low shadow ambient vs blazing elevated CSM sun
    const hemi = new THREE.HemisphereLight('#526485', '#0a0402', 0.04);
    scene.add(hemi);

    if (!this.isSoftwareGl) {
      // 3-cascade CSM: 0..26m @ 2048px (RTX hero clarity), 26..84m @ 1024px (mid), 84..240m @ 512px (far LOD)
      const csm = new CSM({
        maxFar: 240,
        cascades: 3,
        mode: 'custom',
        customSplitsCallback: (_cascades, _near, _far, target) => {
          target.push(0.11, 0.35, 1.0);
        },
        parent: scene,
        shadowMapSize: 2048,
        lightDirection: CANYON_SUN_DIR.clone().negate(),
        lightIntensity: 5.8,
        lightNear: 1,
        lightFar: 520,
        lightMargin: 150,
        camera: this.camera,
      });
      csm.fade = false;
      csm.updateFrustums();

      for (let i = 0; i < csm.lights.length; i++) {
        const l = csm.lights[i];
        l.color.set('#ffcf87');
        l.shadow.mapSize.setScalar(i === 0 ? 2048 : i === 1 ? 1024 : 512);
        l.shadow.radius = i === 0 ? 1.4 : i === 1 ? 2.2 : 3.0;
        l.shadow.bias = i === 0 ? -0.00015 : i === 1 ? -0.0003 : -0.0006;
        l.shadow.normalBias = i === 0 ? 0.015 : i === 1 ? 0.028 : 0.045;
      }
      this.csm = csm;
    } else {
      const sun = new THREE.DirectionalLight('#ffcf87', 5.8);
      sun.position.copy(CANYON_SUN_OFFSET);
      scene.add(sun);
    }

    // Endless sandy canyon terrain
    this.world = new CanyonWorld(this.textures);
    this.world.setWaterPuddlesEnabled(!this.settings.removeWaterPuddles);
    scene.add(this.world.group);

    // Player buggy (Low procedural buggy or High custom coupe)
    const playerLivery =
      PLAYER_LIVERIES.find((l) => l.id === this.settings.liveryId) || PLAYER_LIVERIES[0];
    this.playerRig = this.buildPlayerRig(playerLivery);
    scene.add(this.playerRig.root);

    // Shared props assets
    this.initSharedAssets();
    this.initParticlePools();
    this.initRivals();
    this.initTitleCutsceneStage();
    this.resetWorldEntities();

    // Place camera for first frame of title cutscene immediately
    this.playerWorldX = trackCenterX(0);
    this.playerY = roadHeightAt(0);
    this.stepTitleShowcase(0.016);
    this.camera.updateMatrixWorld();
    this.applyStormAtmosphere();

    registerAtmosphereAndShadows(scene, this.csm, [
      ...this.world.getAllMaterials(),
      this.sharedBoulderMat,
      this.sharedRampMat,
      this.sharedRampSideMat,
      this.sharedRampSlatMat,
      this.sharedRampRailMat,
      this.sharedRampPoleMat,
      this.sharedRampFlagMat,
      this.sharedBoostMat,
      this.sharedNitroBodyMat,
      this.sharedNitroRingMat,
      this.sharedCoinMat,
      this.sharedHeartMat,
      this.sharedHeartRingMat,
      this.sharedDebrisMat,
      this.sharedSparkMat,
    ]);
    if (this.csm) {
      this.csm.update();
    }

    if (!this.isSoftwareGl) {
      const composer = new EffectComposer(renderer);
      const renderPass = new RenderPass(scene, this.camera);
      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(Math.max(1, width), Math.max(1, height)),
        this.settings.bloom !== false ? 0.52 : 0,
        0.42,
        1.05
      );
      const motionBlurPass = new ShaderPass(EdgeMotionBlurShader);
      const dofPass = new ShaderPass(CutsceneDoFShader);
      dofPass.uniforms.uAspect.value = this.camera.aspect || 1.777;
      const outputPass = new OutputPass();
      composer.addPass(renderPass);
      composer.addPass(bloomPass);
      composer.addPass(motionBlurPass);
      composer.addPass(dofPass);
      composer.addPass(outputPass);
      this.composer = composer;
      this.bloomPass = bloomPass;
      this.motionBlurPass = motionBlurPass;
      this.dofPass = dofPass;
      renderer.compile(scene, this.camera);
    }

    return true;
  }

  private initSharedAssets(): void {
    this.sharedBoulderGeo = new THREE.DodecahedronGeometry(1.0, 1);
    this.sharedBoulderMat = applyFresnelRim(
      new THREE.MeshStandardMaterial({
        map: this.textures.sandstoneMap,
        normalMap: this.textures.sandstoneNormal,
        normalScale: new THREE.Vector2(2.5, 2.5),
        roughnessMap: this.textures.sandstoneRoughness,
        color: '#d48252',
        roughness: 1.0,
        metalness: 0.04,
        envMapIntensity: 0.01,
        flatShading: true,
      }),
      { color: '#ffc97f', intensity: 0.68, power: 3.1 }
    );
    applySubsurfaceScattering(this.sharedBoulderMat, {
      color: '#ff8a48',
      intensity: 0.28,
      distortion: 0.36,
      power: 4.5,
      scale: 0.9,
      rim: 0.36,
      shadowMask: 0.9,
    });

    this.sharedShadowGeo = new THREE.PlaneGeometry(3.2, 3.2);
    this.sharedShadowGeo.rotateX(-Math.PI / 2);
    this.sharedShadowMat = new THREE.MeshBasicMaterial({
      map: this.textures.contactShadowMap,
      transparent: true,
      depthWrite: false,
      opacity: 0.5,
    });

    // Wedge jump ramp geometry (slopes up toward -Z)
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(7.4, 0);
    shape.lineTo(7.4, 2.35);
    shape.closePath();
    const wedge = new THREE.ExtrudeGeometry(shape, { depth: 4.8, bevelEnabled: false });
    // Orient so width is along X, ramp climbs along -Z
    wedge.rotateY(Math.PI / 2);
    wedge.translate(-2.4, 0, 3.7);
    this.sharedRampGeo = wedge;
    this.sharedRampMat = applyFresnelRim(
      new THREE.MeshStandardMaterial({
        map: this.textures.rampMap,
        emissive: '#ffffff',
        emissiveMap: this.textures.rampEmissiveMap,
        emissiveIntensity: 1.5,
        envMapIntensity: 0.02,
        roughness: 0.65,
        metalness: 0.12,
        toneMapped: false,
      }),
      { color: '#ffd088', intensity: 0.55, power: 3.0 }
    );
    this.sharedRampSideMat = new THREE.MeshStandardMaterial({
      color: '#6e4729',
      envMapIntensity: 0.01,
      roughness: 0.88,
    });
    const rampPitch = Math.atan2(2.35, 7.4);
    this.sharedRampDeckGeo = new THREE.PlaneGeometry(4.6, 7.65);
    this.sharedRampDeckGeo.rotateX(-Math.PI / 2 + rampPitch);
    this.sharedRampSlatGeo = new THREE.BoxGeometry(4.78, 0.07, 0.16);
    this.sharedRampRailGeo = new THREE.BoxGeometry(0.16, 0.26, 7.75);
    this.sharedRampPoleGeo = new THREE.CylinderGeometry(0.075, 0.09, 3.1, 8);
    this.sharedRampFlagGeo = new THREE.BoxGeometry(0.75, 0.52, 0.06);
    this.sharedRampBaseGeo = new THREE.CylinderGeometry(0.22, 0.26, 0.2, 8);
    this.sharedRampSlatMat = new THREE.MeshStandardMaterial({
      color: '#27272a',
      roughness: 0.6,
      metalness: 0.72,
    });
    this.sharedRampRailMat = new THREE.MeshStandardMaterial({
      color: '#b45309',
      roughness: 0.55,
      metalness: 0.58,
    });
    this.sharedRampPoleMat = new THREE.MeshStandardMaterial({
      color: '#1c1917',
      roughness: 0.65,
      metalness: 0.5,
    });
    this.sharedRampFlagMat = new THREE.MeshStandardMaterial({
      color: '#f59e0b',
      emissive: '#f59e0b',
      emissiveIntensity: 0.42,
    });

    this.sharedBoostGeo = new THREE.PlaneGeometry(4.4, 11.0);
    this.sharedBoostGeo.rotateX(-Math.PI / 2);
    this.sharedBoostMat = new THREE.MeshStandardMaterial({
      map: this.textures.boostPadMap,
      emissive: '#ffffff',
      emissiveMap: this.textures.boostPadEmissiveMap,
      emissiveIntensity: 2.8,
      transparent: true,
      depthWrite: false,
      roughness: 0.25,
      metalness: 0.2,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.sharedSmokeGeo = new THREE.PlaneGeometry(1, 1);

    // Pressurized high-detail Nitro canister lathe profile (domed ends & neck collar)
    const nitroPts = [
      new THREE.Vector2(0.0, -0.66),
      new THREE.Vector2(0.28, -0.64),
      new THREE.Vector2(0.42, -0.5),
      new THREE.Vector2(0.44, 0.36),
      new THREE.Vector2(0.32, 0.54),
      new THREE.Vector2(0.18, 0.58),
      new THREE.Vector2(0.18, 0.69),
      new THREE.Vector2(0.26, 0.72),
      new THREE.Vector2(0.0, 0.72),
    ];
    this.sharedNitroBodyGeo = new THREE.LatheGeometry(nitroPts, 16) as unknown as THREE.CylinderGeometry;
    this.sharedNitroBodyMat = new THREE.MeshStandardMaterial({
      color: '#0ea5e9',
      emissive: '#ffffff',
      emissiveMap: this.textures.nitroEmissiveMap,
      emissiveIntensity: 2.8,
      roughness: 0.18,
      metalness: 0.72,
      toneMapped: false,
    });
    this.sharedNitroRingGeo = new THREE.TorusGeometry(0.68, 0.075, 10, 24);
    this.sharedNitroRingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#fbbf24').multiplyScalar(2.4),
      toneMapped: false,
    });

    // Beveled octagonal emblem coin rim + diamond core
    this.sharedCoinGeo = new THREE.TorusGeometry(0.54, 0.12, 10, 12);
    this.sharedCoinCoreGeo = new THREE.OctahedronGeometry(0.32, 0);
    this.sharedCoinMat = new THREE.MeshStandardMaterial({
      color: '#fbbf24',
      emissive: '#f59e0b',
      emissiveIntensity: 1.45,
      roughness: 0.2,
      metalness: 0.92,
      toneMapped: false,
    });

    // Small beveled 3D crimson heart pickup + warm rose-gold halo ring
    const heartShape = new THREE.Shape();
    heartShape.moveTo(0, 0.22);
    heartShape.bezierCurveTo(0.06, 0.44, 0.5, 0.44, 0.5, 0.1);
    heartShape.bezierCurveTo(0.5, -0.14, 0.24, -0.34, 0, -0.5);
    heartShape.bezierCurveTo(-0.24, -0.34, -0.5, -0.14, -0.5, 0.1);
    heartShape.bezierCurveTo(-0.5, 0.44, -0.06, 0.44, 0, 0.22);
    this.sharedHeartGeo = new THREE.ExtrudeGeometry(heartShape, {
      depth: 0.18,
      bevelEnabled: true,
      bevelThickness: 0.07,
      bevelSize: 0.06,
      bevelSegments: 4,
      curveSegments: 16,
    });
    this.sharedHeartGeo.center();
    this.sharedHeartGeo.scale(0.84, 0.84, 0.84);
    this.sharedHeartMat = new THREE.MeshStandardMaterial({
      color: '#f43f5e',
      emissive: '#ef4444',
      emissiveIntensity: 1.9,
      roughness: 0.22,
      metalness: 0.34,
      toneMapped: false,
    });
    this.sharedHeartRingGeo = new THREE.TorusGeometry(0.62, 0.045, 8, 24);
    this.sharedHeartRingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#fecdd3').multiplyScalar(2.1),
      toneMapped: false,
    });

    this.sharedDebrisGeo = new THREE.BoxGeometry(0.48, 0.42, 0.48);
    this.sharedDebrisMat = new THREE.MeshStandardMaterial({
      color: '#b45a33',
      roughness: 0.88,
      flatShading: true,
    });

    this.sharedSparkGeo = new THREE.BoxGeometry(0.055, 0.055, 0.5);
    this.sharedSparkMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffd166').multiplyScalar(3.2),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
  }

  private initParticlePools(): void {
    // Unified billowing volumetric smoke plume pool (procedural FBM + Beer-Lambert sun shading)
    for (let i = 0; i < 64; i++) {
      const mat = createVolumetricSmokeMaterial();
      const mesh = new THREE.Mesh(this.sharedSmokeGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 2;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.dustPool.push({
        mesh,
        mat,
        seed: i * 1.73,
        active: false,
        age: 0,
        life: 0.85,
        vx: 0,
        vy: 0,
        vz: 0,
        startScale: 2.8,
        endScale: 9.5,
        baseOpacity: 0.65,
        isSplash: false,
      });
    }

    // Rock/debris pool
    for (let i = 0; i < 36; i++) {
      const mesh = new THREE.Mesh(this.sharedDebrisGeo, this.sharedDebrisMat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.debrisPool.push({
        mesh,
        active: false,
        age: 0,
        life: 0.85,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
      });
    }

    // Metallic contact spark streak pool
    for (let i = 0; i < 96; i++) {
      const mesh = new THREE.Mesh(this.sharedSparkGeo, this.sharedSparkMat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.sparkPool.push({
        mesh,
        active: false,
        age: 0,
        life: 0.3,
        vx: 0,
        vy: 0,
        vz: 0,
      });
    }
  }

  private initRivals(): void {
    // Natural highway pack personalities: weavers change lanes often, chargers push pace, cruisers hold smooth arcs
    const roles: RivalEntity['role'][] = [
      'weaver',
      'cruiser',
      'charger',
      'weaver',
      'cruiser',
      'weaver',
      'charger',
      'cruiser',
      'weaver',
      'cruiser',
    ];
    for (let i = 0; i < RIVAL_LIVERIES.length; i++) {
      const rig = createBuggyRig(RIVAL_LIVERIES[i], this.textures, false);
      this.scene.add(rig.root);
      const spread = (ROAD_HALF_WIDTH - 3.5) * 0.85;
      const laneX = ((i % 5) / 4 - 0.5) * 2 * spread;
      const baseSpeed = 23 + (i % 4) * 2.4;
      this.rivals.push({
        rig,
        z: -36 - i * 28,
        offsetX: laneX,
        velX: 0,
        steerRack: 0,
        steerAngle: 0,
        headingOffset: 0,
        yawRate: 0,
        slipAngle: 0,
        smoothedLatAccel: 0,
        roll: 0,
        rollVel: 0,
        targetOffsetX: laneX,
        laneTimer: 1.4 + (i % 4) * 0.65,
        baseSpeed,
        speed: baseSpeed,
        role: roles[i % roles.length],
        aggroCooldown: 0,
        overtaken: false,
        nearMissed: false,
        bouncePhase: i * 1.4,
        y: 0,
        velY: 0,
        isAirborne: false,
        pitch: 0.012,
        boostTimer: 0,
        speedBoost: 0,
        seekTimer: 2.0 + (i % 4) * 1.4,
        likesJumps: i % 10 === 1 || i % 10 === 4 || i % 10 === 8,
      });
    }
  }

  private clearDynamicEntities(): void {
    for (const b of this.boulders) this.scene.remove(b.group);
    this.boulders = [];
    for (const r of this.ramps) this.scene.remove(r.group);
    this.ramps = [];
    for (const p of this.boostPads) this.scene.remove(p.mesh);
    this.boostPads = [];
    for (const pk of this.pickups) this.scene.remove(pk.group);
    this.pickups = [];
    for (const d of this.dustPool) {
      d.active = false;
      d.mesh.visible = false;
    }
    for (const db of this.debrisPool) {
      db.active = false;
      db.mesh.visible = false;
    }
    for (const sp of this.sparkPool) {
      sp.active = false;
      sp.mesh.visible = false;
    }
  }

  private resetWorldEntities(): void {
    this.clearDynamicEntities();
    this.lastSpawnZ = -48;

    // Reset 10-car wasteland rival pack fanned across the wide canyon highway
    const spread = (ROAD_HALF_WIDTH - 3.5) * 0.85;
    for (let i = 0; i < this.rivals.length; i++) {
      const rv = this.rivals[i];
      rv.z = -34 - i * 28;
      rv.offsetX = ((i % 5) / 4 - 0.5) * 2 * spread + (Math.random() - 0.5) * 2.4;
      rv.offsetX = THREE.MathUtils.clamp(rv.offsetX, -ROAD_HALF_WIDTH + 3.2, ROAD_HALF_WIDTH - 3.2);
      rv.targetOffsetX = rv.offsetX;
      rv.velX = 0;
      rv.steerRack = 0;
      rv.steerAngle = 0;
      rv.headingOffset = 0;
      rv.yawRate = 0;
      rv.slipAngle = 0;
      rv.smoothedLatAccel = 0;
      rv.roll = 0;
      rv.rollVel = 0;
      rv.laneTimer = 1.2 + Math.random() * 1.8;
      rv.baseSpeed = 23 + (i % 4) * 2.2;
      rv.speed = rv.baseSpeed;
      rv.aggroCooldown = 0;
      rv.overtaken = false;
      rv.nearMissed = false;
      const wx = trackCenterX(rv.z) + rv.offsetX;
      rv.y = roadHeightAt(rv.z);
      rv.velY = 0;
      rv.isAirborne = false;
      rv.pitch = 0.012;
      rv.boostTimer = 0;
      rv.speedBoost = 0;
      rv.seekTimer = 0.6 + Math.random() * 1.5;
      rv.rig.root.position.set(wx, rv.y, rv.z);
      rv.rig.root.rotation.order = 'XYZ';
      rv.rig.root.rotation.set(0, Math.atan(trackSlopeX(rv.z)), 0);
      rv.rig.root.visible = this.phase !== 'title' || i < 2;
    }

    // Keep canyon road spotless during the title cutscene; seed full race highway for play
    if (this.phase !== 'title') {
      while (this.lastSpawnZ > this.playerZ - 360) {
        this.spawnNextSection();
      }
    }
  }

  private initTitleCutsceneStage(): void {
    const group = new THREE.Group();
    const rampAssets = {
      wedgeGeo: this.sharedRampGeo,
      deckGeo: this.sharedRampDeckGeo,
      slatGeo: this.sharedRampSlatGeo,
      railGeo: this.sharedRampRailGeo,
      poleGeo: this.sharedRampPoleGeo,
      flagGeo: this.sharedRampFlagGeo,
      baseGeo: this.sharedRampBaseGeo,
      deckMat: this.sharedRampMat,
      sideMat: this.sharedRampSideMat,
      slatMat: this.sharedRampSlatMat,
      railMat: this.sharedRampRailMat,
      poleMat: this.sharedRampPoleMat,
      flagMat: this.sharedRampFlagMat,
    };

    const rampZ = -24.0;
    const rampY = roadHeightAt(rampZ);
    const rampCx = trackCenterX(rampZ);

    const rampL = buildTitleRampGroup(rampAssets);
    rampL.position.set(rampCx + TITLE_RAMP_L_X, rampY, rampZ);
    group.add(rampL);

    const rampR = buildTitleRampGroup(rampAssets);
    rampR.position.set(rampCx + TITLE_RAMP_R_X, rampY, rampZ);
    group.add(rampR);

    group.visible = this.phase === 'title';
    this.scene.add(group);
    this.titleStageGroup = group;
  }

  private spawnNextSection(): void {
    const gap = Math.max(28, 40 - Math.min(8, this.distance / 320));
    this.lastSpawnZ -= gap;
    const z = this.lastSpawnZ;
    const maxLane = ROAD_HALF_WIDTH - 3.5;
    const roll = Math.random();

    const inWaterDip = waterBasinAt(z).dipWeight > 0.15;
    const heartChanceEnd = this.integrity < this.maxIntegrity ? 0.74 : 0.69;
    if (roll < 0.23 && !inWaterDip) {
      // Open desert jump ramp with bonus token arc (skip inside flooded water washes)
      const laneX = (Math.random() - 0.5) * (maxLane * 1.45);
      this.spawnRamp(z, laneX);
      for (let k = 0; k < 4; k++) {
        this.spawnPickup('coin', z - 6 - k * 4.5, laneX, 2.3 + Math.sin((k / 3) * Math.PI) * 2.2);
      }
    } else if (roll < 0.42 && !inWaterDip) {
      // High-speed boost pad along an open stretch
      const laneX = (Math.random() - 0.5) * (maxLane * 1.5);
      this.spawnBoostPad(z, laneX);
    } else if (roll < 0.59) {
      if (this.settings.unlimitedNitro) {
        // Rush Hour removes nitro canister pickups and fills the slot with rally coins
        const coinX = (Math.random() - 0.5) * (maxLane * 1.5);
        for (let k = 0; k < 4; k++) {
          this.spawnPickup('coin', z + 4 - k * 5.0, coinX, inWaterDip ? 1.35 : 1.15);
        }
      } else {
        // Nitro canister pickup floating cleanly over the highway
        const nitroX = (Math.random() - 0.5) * (maxLane * 1.6);
        this.spawnPickup('nitro', z, nitroX, 1.3);
      }
    } else if (roll < heartChanceEnd) {
      // Small heart icon pickup restoring 1 armor/health point
      const heartX = (Math.random() - 0.5) * (maxLane * 1.6);
      this.spawnPickup('heart', z, heartX, 1.2);
    } else {
      // Scenic rally coin line sweeping down an open lane
      const coinX = (Math.random() - 0.5) * (maxLane * 1.5);
      for (let k = 0; k < 4; k++) {
        this.spawnPickup('coin', z + 4 - k * 5.0, coinX, inWaterDip ? 1.35 : 1.15);
      }
    }
  }

  private spawnBoulder(z: number, offsetX: number, radius: number): void {
    const group = new THREE.Group();
    const rock = new THREE.Mesh(this.sharedBoulderGeo, this.sharedBoulderMat);
    rock.scale.set(radius * (0.95 + Math.random() * 0.3), radius * (0.72 + Math.random() * 0.28), radius * (0.95 + Math.random() * 0.3));
    rock.position.y = radius * 0.46;
    rock.rotation.set(Math.random() * 0.5, Math.random() * Math.PI * 2, Math.random() * 0.4);
    rock.castShadow = true;
    rock.receiveShadow = true;
    group.add(rock);

    const shadow = new THREE.Mesh(this.sharedShadowGeo, this.sharedShadowMat);
    shadow.position.y = 0.05;
    shadow.scale.setScalar(radius * 0.95);
    group.add(shadow);

    const wx = trackCenterX(z) + offsetX;
    group.position.set(wx, groundHeightAt(wx, z), z);
    this.scene.add(group);
    this.boulders.push({ group, z, offsetX, radius, active: true, nearMissed: false });
  }

  private spawnRamp(z: number, offsetX: number): void {
    const group = new THREE.Group();
    const wedge = new THREE.Mesh(this.sharedRampGeo, [this.sharedRampSideMat, this.sharedRampMat]);
    wedge.castShadow = true;
    wedge.receiveShadow = true;
    group.add(wedge);

    // Top deck chevron plane + steel ribbed tread slats & safety curb rails
    const rampPitch = Math.atan2(2.35, 7.4);
    const deck = new THREE.Mesh(this.sharedRampDeckGeo, this.sharedRampMat);
    deck.position.set(0, 1.21, 0);
    deck.receiveShadow = true;
    group.add(deck);

    for (let s = 0; s < 5; s++) {
      const t = (s + 0.5) / 5;
      const sz = THREE.MathUtils.lerp(3.2, -3.2, t);
      const sy = THREE.MathUtils.lerp(0.18, 2.22, t);
      const slat = new THREE.Mesh(this.sharedRampSlatGeo, this.sharedRampSlatMat);
      slat.position.set(0, sy, sz);
      slat.rotation.x = rampPitch;
      group.add(slat);
    }

    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(this.sharedRampRailGeo, this.sharedRampRailMat);
      rail.position.set(side * 2.46, 1.32, 0);
      rail.rotation.x = rampPitch;
      group.add(rail);
    }

    // Flanking amber flags with base brackets at ramp mouth
    for (const side of [-1, 1]) {
      const base = new THREE.Mesh(this.sharedRampBaseGeo, this.sharedRampPoleMat);
      base.position.set(side * 2.6, 0.1, 3.4);
      const pole = new THREE.Mesh(this.sharedRampPoleGeo, this.sharedRampPoleMat);
      pole.position.set(side * 2.6, 1.55, 3.4);
      const flag = new THREE.Mesh(this.sharedRampFlagGeo, this.sharedRampFlagMat);
      flag.position.set(side * 2.98, 2.75, 3.4);
      group.add(base, pole, flag);
    }

    const wx = trackCenterX(z) + offsetX;
    group.position.set(wx, roadHeightAt(z), z);
    group.rotation.y = Math.atan(trackSlopeX(z));
    this.scene.add(group);
    this.ramps.push({ group, z, offsetX, halfW: 2.55, halfLen: 3.9, height: 2.35, active: true });
  }

  private spawnBoostPad(z: number, offsetX: number): void {
    const mesh = new THREE.Mesh(this.sharedBoostGeo, this.sharedBoostMat);
    const wx = trackCenterX(z) + offsetX;
    mesh.position.set(wx, roadHeightAt(z) + 0.08, z);
    mesh.rotation.y = Math.atan(trackSlopeX(z));
    this.scene.add(mesh);
    this.boostPads.push({ mesh, z, offsetX, halfW: 2.35, halfLen: 5.5, active: true, triggered: false });
  }

  private spawnPickup(kind: 'nitro' | 'coin' | 'heart', z: number, offsetX: number, yOffset: number): void {
    const group = new THREE.Group();
    if (kind === 'nitro') {
      const body = new THREE.Mesh(this.sharedNitroBodyGeo, this.sharedNitroBodyMat);
      body.rotation.z = 0.22;
      const ringA = new THREE.Mesh(this.sharedNitroRingGeo, this.sharedNitroRingMat);
      ringA.rotation.x = Math.PI / 2;
      const ringB = new THREE.Mesh(this.sharedNitroRingGeo, this.sharedNitroRingMat);
      ringB.scale.setScalar(0.72);
      ringB.position.y = 0.22;
      ringB.rotation.z = 0.22;
      group.add(body, ringA, ringB);
    } else if (kind === 'heart') {
      const heart = new THREE.Mesh(this.sharedHeartGeo, this.sharedHeartMat);
      const ring = new THREE.Mesh(this.sharedHeartRingGeo, this.sharedHeartRingMat);
      ring.rotation.x = Math.PI / 2 - 0.32;
      ring.rotation.z = 0.25;
      group.add(heart, ring);
    } else {
      const coin = new THREE.Mesh(this.sharedCoinGeo, this.sharedCoinMat);
      const core = new THREE.Mesh(this.sharedCoinCoreGeo, this.sharedCoinMat);
      core.scale.set(1, 1, 0.42);
      group.add(coin, core);
    }
    const wx = trackCenterX(z) + offsetX;
    group.position.set(wx, roadHeightAt(z) + yOffset, z);
    this.scene.add(group);
    this.pickups.push({
      group,
      kind,
      z,
      offsetX,
      yOffset,
      active: true,
      spinPhase: Math.random() * Math.PI * 2,
    });
  }

  private spawnDust(
    x: number,
    y: number,
    z: number,
    scale: number,
    vx: number,
    vy: number,
    vz: number,
    opacity = 0.52,
    isSplash = false
  ): void {
    for (let i = 0; i < this.dustPool.length; i++) {
      const p = this.dustPool[i];
      if (!p.active) {
        p.active = true;
        p.age = 0;
        p.seed = Math.random() * 50.0;
        p.life = isSplash ? 0.44 + Math.random() * 0.24 : 0.72 + Math.random() * 0.42;
        p.vx = vx + (Math.random() - 0.5) * (isSplash ? 2.6 : 1.8);
        p.vy = vy + Math.random() * (isSplash ? 1.8 : 1.1);
        p.vz = vz + (Math.random() - 0.5) * 1.6;
        p.startScale = scale;
        p.endScale = scale * (isSplash ? 2.3 : 3.2);
        p.baseOpacity = opacity;
        p.isSplash = isSplash;
        p.mesh.position.set(x, y, z);
        p.mesh.scale.set(scale * 1.15, scale * 0.92, 1);
        p.mesh.quaternion.copy(this.camera.quaternion);
        p.mesh.visible = true;
        p.mat.uniforms.uAge.value = 0;
        p.mat.uniforms.uOpacity.value = 0;
        p.mat.uniforms.uSeed.value = p.seed;
        p.mat.uniforms.uIsSplash.value = isSplash ? 1.0 : 0.0;
        return;
      }
    }
  }

  private spawnDebrisBurst(x: number, y: number, z: number, count: number, colorHex: number): void {
    let spawned = 0;
    this.sharedDebrisMat.color.setHex(colorHex);
    for (let i = 0; i < this.debrisPool.length && spawned < count; i++) {
      const d = this.debrisPool[i];
      if (!d.active) {
        d.active = true;
        d.age = 0;
        d.life = 0.55 + Math.random() * 0.45;
        d.vx = (Math.random() - 0.5) * 18;
        d.vy = 5 + Math.random() * 11;
        d.vz = (Math.random() - 0.5) * 14;
        d.rx = (Math.random() - 0.5) * 14;
        d.ry = (Math.random() - 0.5) * 14;
        d.mesh.position.set(x, y, z);
        d.mesh.scale.setScalar(0.55 + Math.random() * 0.9);
        d.mesh.visible = true;
        spawned++;
      }
    }
  }

  private spawnSparkBurst(
    x: number,
    y: number,
    z: number,
    count: number,
    biasVx = 0,
    biasVz = 0
  ): void {
    let spawned = 0;
    for (let i = 0; i < this.sparkPool.length && spawned < count; i++) {
      const sp = this.sparkPool[i];
      if (!sp.active) {
        sp.active = true;
        sp.age = 0;
        sp.life = 0.16 + Math.random() * 0.22;
        sp.vx = biasVx + (Math.random() - 0.5) * 14;
        sp.vy = 2.5 + Math.random() * 8.5;
        sp.vz = biasVz + 2 + Math.random() * 10;
        sp.mesh.position.set(
          x + (Math.random() - 0.5) * 0.25,
          y + (Math.random() - 0.5) * 0.25,
          z + (Math.random() - 0.5) * 0.45
        );
        sp.mesh.scale.set(1, 1, 0.7 + Math.random() * 0.9);
        sp.mesh.lookAt(
          sp.mesh.position.x + sp.vx,
          sp.mesh.position.y + sp.vy,
          sp.mesh.position.z + sp.vz
        );
        sp.mesh.visible = true;
        spawned++;
      }
    }
  }

  /**
   * Shared heading-first rally bicycle + inertia + 2nd-order suspension roll + wall deflection physics
   * used identically by both the player vehicle and every rival vehicle.
   */
  private stepLateralChassis(
    state: LateralChassisState,
    steerInput: number,
    speed: number,
    isBoosting: boolean,
    isAirborne: boolean,
    sensitivity: number,
    dt: number
  ): { latAccel: number; hitWallSide: number; hitWallVel: number } {
    const prevVelX = state.velX;
    const groundGrip = isAirborne ? 0.14 : 1.0;

    // 1. Progressive front steering rack
    const rackRate = steerInput !== 0 ? 7.8 : 10.5;
    state.steerRack = THREE.MathUtils.damp(state.steerRack, steerInput, rackRate, dt);
    state.steerAngle = -state.steerRack * 0.46;

    // 2. Yaw inertia & self-aligning caster torque (scale steer torque down when stopped)
    const maxHeading = 0.56;
    const lowSpeedSteer = THREE.MathUtils.clamp(speed / 10, 0, 1);
    const speedFactor = THREE.MathUtils.clamp(speed / 36, 0.72, 1.3);
    const steerTorque = state.steerRack * (13.2 * sensitivity * speedFactor * lowSpeedSteer) * (isAirborne ? 0.25 : 1.0);
    const alignStiffness = steerInput === 0 || speed < 2 ? 15.2 : 10.2;
    const selfAlignTorque = -state.headingOffset * alignStiffness * (isAirborne ? 0.25 : 1.0);
    const yawDamping = steerInput === 0 || speed < 2 ? 7.6 : 7.2;
    const yawAccel = steerTorque + selfAlignTorque - state.yawRate * yawDamping;
    state.yawRate += yawAccel * dt;
    state.headingOffset += state.yawRate * dt;

    if (speed < 0.8) {
      state.yawRate = THREE.MathUtils.damp(state.yawRate, 0, 14, dt);
      state.headingOffset = THREE.MathUtils.damp(state.headingOffset, 0, 10, dt);
    }

    if (Math.abs(state.headingOffset) > maxHeading) {
      state.headingOffset = Math.sign(state.headingOffset) * maxHeading;
      if (Math.sign(state.yawRate) === Math.sign(state.headingOffset)) {
        state.yawRate *= 0.25;
      }
    }

    // 3. Sandy tire lateral grip pulling travel vector behind chassis nose
    const desiredVelX = Math.sin(state.headingOffset) * speed * 1.12;
    const tireGrip = (isBoosting ? 4.1 : 5.2) * groundGrip;
    state.velX = THREE.MathUtils.damp(state.velX, desiredVelX, tireGrip, dt);
    state.offsetX += state.velX * dt;

    const velAngle = Math.asin(THREE.MathUtils.clamp(state.velX / Math.max(speed, 12), -0.85, 0.85));
    state.slipAngle = THREE.MathUtils.clamp(state.headingOffset - velAngle, -0.5, 0.5);
    const rawLatAccel = THREE.MathUtils.clamp((state.velX - prevVelX) / Math.max(dt, 0.008), -42, 42);
    state.smoothedLatAccel = THREE.MathUtils.damp(state.smoothedLatAccel, rawLatAccel, 9.0, dt);
    const latAccel = state.smoothedLatAccel;

    // 4. Canyon wall glancing deflection
    let hitWallSide = 0;
    let hitWallVel = 0;
    const maxOffset = ROAD_HALF_WIDTH - 1.5;
    if (Math.abs(state.offsetX) > maxOffset) {
      hitWallSide = Math.sign(state.offsetX);
      hitWallVel = Math.abs(state.velX);
      state.offsetX = hitWallSide * maxOffset;
      state.velX = -hitWallSide * Math.max(3.5, Math.abs(state.velX) * 0.32);
      if (Math.sign(state.headingOffset) === hitWallSide) {
        state.headingOffset = -hitWallSide * 0.12;
        state.yawRate = -hitWallSide * 2.2;
      }
    }

    // 5. Critically damped 2nd-order suspension roll spring
    const targetRoll = THREE.MathUtils.clamp(latAccel * 0.0036 + state.slipAngle * 0.1, -0.14, 0.14);
    const rollStiffness = 38.0;
    const rollDamping = 12.2;
    const rollAccel = (targetRoll - state.roll) * rollStiffness - state.rollVel * rollDamping;
    state.rollVel += rollAccel * dt;
    state.roll = THREE.MathUtils.clamp(state.roll + state.rollVel * dt, -0.16, 0.16);

    return { latAccel, hitWallSide, hitWallVel };
  }

  private pushCallout(label: string, points: string, tone: HudCallout['tone']): void {
    this.currentCallout = {
      id: this.calloutIdCounter++,
      label,
      points,
      tone,
    };
    this.calloutTimer = 1.35;
  }

  public startGame(spawnConfig?: { x: number; y: number; z: number; speed?: number; distance?: number }): void {
    this.audio.unlock();
    this.audio.playClick();
    this.phase = 'playing';
    this.elapsedRunTime = 0;
    if (spawnConfig) {
      this.playerZ = spawnConfig.z;
      this.playerWorldX = spawnConfig.x;
      this.playerOffsetX = spawnConfig.x - trackCenterX(spawnConfig.z);
      this.playerY = spawnConfig.y;
      this.playerSpeed = spawnConfig.speed ?? 24;
      this.distance = spawnConfig.distance ?? Math.abs(spawnConfig.z);
      this.lastSpawnZ = spawnConfig.z;
    } else {
      this.playerZ = 0;
      this.playerOffsetX = 0;
      this.playerWorldX = trackCenterX(0);
      this.playerY = roadHeightAt(0);
      this.playerSpeed = 24;
      this.distance = 0;
      this.lastSpawnZ = 0;
    }
    this.topSpeed = this.playerSpeed;
    this.playerVelX = 0;
    this.playerVelY = 0;
    this.steerRack = 0;
    this.headingOffset = 0;
    this.yawRate = 0;
    this.slipAngle = 0;
    this.playerSteerAngle = 0;
    this.playerYaw = Math.atan(trackSlopeX(this.playerZ));
    this.playerPitch = 0;
    this.playerRoll = 0;
    this.rollVel = 0;
    this.camRoll = 0;
    this.isAirborne = false;
    this.currentAirTime = 0;
    this.totalAirTime = 0;
    this.score = 0;
    this.nitro = this.settings.unlimitedNitro ? 100 : 75;
    this.isBoosting = false;
    this.boostPadTimer = 0;
    this.integrity = this.maxIntegrity;
    this.invulnTimer = 0;
    this.combo = 1;
    this.comboTimer = 0;
    this.overtakes = 0;
    this.shakeIntensity = 0;
    this.scrapeSoundCooldown = 0;
    this.smoothedLatAccel = 0;
    this.currentCallout = null;
    this.calloutTimer = 0;
    this.chunkSeedCounter = 10;

    this.keys.left = false;
    this.keys.right = false;
    this.keys.up = false;
    this.keys.down = false;
    this.keys.boost = false;
    this.keys.handbrake = false;
    this.motionBlurStrength = 0;
    this.touchSteer = 0;
    this.touchBoost = false;
    this.resetCameraOrbit();

    this.world.reset();
    this.resetWorldEntities();
    if (spawnConfig) {
      this.world.update(this.playerZ, () => this.chunkSeedCounter++, 0.016);
      while (this.lastSpawnZ > this.playerZ - 360) {
        this.spawnNextSection();
      }
    }
    if (this.titleStageGroup) this.titleStageGroup.visible = false;
    this.callbacks.onTitleFade?.(0);
    this.titleLastLoopFade = 0;
    this.playerRig.root.position.set(this.playerWorldX, this.playerY, this.playerZ);
    this.playerRig.root.rotation.order = 'XYZ';
    this.playerRig.root.rotation.set(0, this.playerYaw, 0);
    this.playerRig.root.visible = true;
    for (const rv of this.rivals) {
      rv.rig.root.rotation.order = 'XYZ';
      rv.rig.root.visible = true;
    }
    this.audio.setDrivingActive(true);
    this.lastFrameMs = performance.now();
    this.emitHud();
  }

  public pauseGame(): void {
    if (this.phase !== 'playing') return;
    this.audio.playClick();
    this.phase = 'paused';
    this.isOrbitDragging = false;
    this.orbitPointerId = null;
    if (this.renderer?.domElement) this.renderer.domElement.style.cursor = 'grab';
    this.audio.setDrivingActive(false);
    this.emitHud();
  }

  public resumeGame(): void {
    if (this.phase !== 'paused') return;
    this.audio.unlock();
    this.audio.playClick();
    this.phase = 'playing';
    this.lastFrameMs = performance.now();
    this.audio.setDrivingActive(true);
    this.emitHud();
  }

  public togglePause(): void {
    if (this.phase === 'playing') this.pauseGame();
    else if (this.phase === 'paused') this.resumeGame();
  }

  public quitToTitle(): void {
    this.audio.playClick();
    this.phase = 'title';
    this.titleCutsceneTime = 0;
    this.titleLandSparkedL = false;
    this.titleLandSparkedR = false;
    this.titleLastLoopFade = -1;
    this.resetCameraOrbit();
    this.audio.setDrivingActive(false);
    this.clearRemotePlayers();
    this.playerZ = 0;
    this.playerOffsetX = 0;
    this.playerSpeed = 0;
    this.playerVelX = 0;
    this.playerVelY = 0;
    this.isAirborne = false;
    this.playerRig.root.visible = true;
    if (this.titleStageGroup) this.titleStageGroup.visible = true;
    this.world.reset();
    this.resetWorldEntities();
    this.stepTitleShowcase(0.016);
    this.emitHud();
  }

  private buildPlayerRig(livery: BuggyLivery): BuggyRig {
    return this.settings.modelTier === 'high'
      ? createHighCoupeRig(livery, this.textures, true)
      : createBuggyRig(livery, this.textures, true);
  }

  public updateSettings(partial: Partial<GameSettings>): void {
    const prevLivery = this.settings.liveryId;
    const prevModelTier = this.settings.modelTier;
    this.settings = { ...this.settings, ...partial };
    if (partial.muted !== undefined) {
      this.audio.setMuted(partial.muted);
    }
    if (partial.modelTier && partial.modelTier !== prevModelTier && this.scene) {
      const nextLivery =
        PLAYER_LIVERIES.find((l) => l.id === this.settings.liveryId) || PLAYER_LIVERIES[0];
      this.playerRig?.dispose();
      if (this.playerRig) {
        this.scene.remove(this.playerRig.root);
      }
      this.playerRig = this.buildPlayerRig(nextLivery);
      this.playerRig.root.position.set(this.playerWorldX, this.playerY, this.playerZ);
      this.playerRig.root.rotation.set(0, this.playerYaw, 0);
      this.scene.add(this.playerRig.root);
      registerAtmosphereAndShadows(this.playerRig.root, this.csm);
      this.playerRig.setCockpitView(
        this.phase !== 'title' && this.settings.cameraMode === 'cockpit'
      );
      this.playerRig.updateVisuals({
        dt: 0.016,
        speed: this.playerSpeed,
        steerAngle: this.playerSteerAngle,
        pitch: this.playerPitch,
        roll: this.playerRoll,
        bounce: 0,
        isBraking: false,
        isBoosting: this.isBoosting,
        groundClearance: Math.max(0, this.playerY - groundHeightAt(this.playerWorldX, this.playerZ)),
        time: this.simTime,
      });
    } else if (partial.liveryId && partial.liveryId !== prevLivery) {
      const next = PLAYER_LIVERIES.find((l) => l.id === partial.liveryId) || PLAYER_LIVERIES[0];
      this.playerRig?.setLivery(next);
    }
    if (partial.unlimitedNitro === true) {
      this.nitro = 100;
      for (let i = this.pickups.length - 1; i >= 0; i--) {
        if (this.pickups[i].kind === 'nitro') {
          this.scene?.remove(this.pickups[i].group);
          this.pickups.splice(i, 1);
        }
      }
    }
    if (partial.sandstorm !== undefined) {
      this.stormBlend = partial.sandstorm ? 1 : 0;
      this.applyStormAtmosphere();
    }
    if (partial.removeWaterPuddles !== undefined) {
      this.world?.setWaterPuddlesEnabled(!this.settings.removeWaterPuddles);
      waterUniforms.causticsEnabled.value = this.settings.removeWaterPuddles ? 0 : 1;
      if (this.settings.removeWaterPuddles) {
        waterUniforms.hasReflection.value = 0;
        const wakes = waterUniforms.wakes.value;
        for (let i = 0; i < MAX_WATER_WAKES; i++) wakes[i].set(0, 0, 0, 0);
      }
    }
    if (partial.betterReflections === false) {
      waterUniforms.hasReflection.value = 0;
    }
    if (partial.bloom !== undefined) {
      if (this.bloomPass) {
        this.bloomPass.strength = partial.bloom ? 0.52 : 0;
      }
      if (this.sharedRampMat) this.sharedRampMat.emissiveIntensity = partial.bloom ? 1.5 : 0;
      if (this.sharedBoostMat) this.sharedBoostMat.emissiveIntensity = partial.bloom ? 2.8 : 0;
      if (this.sharedNitroBodyMat) this.sharedNitroBodyMat.emissiveIntensity = partial.bloom ? 2.8 : 0;
      this.playerRig?.setBloomEnabled(partial.bloom);
      for (const rv of this.rivals) rv.rig.setBloomEnabled(partial.bloom);
      for (const rp of this.remotePlayers.values()) rp.rig.setBloomEnabled(partial.bloom);
    }
    this.emitHud();
  }

  private applyStormAtmosphere(): void {
    const storm = this.stormBlend;
    atmosphereUniforms.time.value = this.simTime;
    atmosphereUniforms.groundY.value = this.playerY;
    atmosphereUniforms.storm.value = storm;
    atmosphereUniforms.playerPos.value.set(this.playerWorldX, this.playerY + 0.85, this.playerZ);

    if (this.scene?.fog instanceof THREE.FogExp2) {
      this.scene.fog.density = THREE.MathUtils.lerp(0.0018, 0.028, storm);
    }
    if (this.sunDiscMat) {
      this.sunDiscMat.opacity = 1.0 - storm * 0.95;
    }
    if (this.sunHaloMat) {
      this.sunHaloMat.opacity = 0.46 * (1.0 - storm * 0.95);
    }
  }

  public cycleCamera(): CameraMode {
    const order: CameraMode[] = ['chase', 'close', 'hood', 'cockpit'];
    const idx = order.indexOf(this.settings.cameraMode);
    const next = order[(idx + 1) % order.length];
    this.resetCameraOrbit();
    this.updateSettings({ cameraMode: next });
    return next;
  }

  private resetCameraOrbit(): void {
    this.isOrbitDragging = false;
    this.orbitPointerId = null;
    this.camOrbitYaw = 0;
    this.camOrbitPitch = 0;
    this.camOrbitBlend = 0;
    this.camOrbitIdleTimer = 0;
    this.camOrbitMoved = false;
    if (this.renderer?.domElement) {
      this.renderer.domElement.style.cursor = 'grab';
    }
  }

  private handlePointerDown(e: PointerEvent): void {
    if (this.phase === 'title' || this.phase === 'paused' || this.phase === 'gameover') return;
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    this.isOrbitDragging = true;
    this.orbitPointerId = e.pointerId;
    this.orbitLastX = e.clientX;
    this.orbitLastY = e.clientY;
    this.camOrbitIdleTimer = 0;
    this.camOrbitMoved = false;
    if (this.renderer?.domElement) {
      this.renderer.domElement.style.cursor = 'grabbing';
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.isOrbitDragging || e.pointerId !== this.orbitPointerId) return;
    const dx = e.clientX - this.orbitLastX;
    const dy = e.clientY - this.orbitLastY;
    this.orbitLastX = e.clientX;
    this.orbitLastY = e.clientY;
    if (dx === 0 && dy === 0) return;

    // Dragging mouse right-to-left (dx < 0) increases camOrbitYaw so camera revolves toward +X (right side)
    this.camOrbitYaw -= dx * 0.0075;
    this.camOrbitPitch = THREE.MathUtils.clamp(this.camOrbitPitch + dy * 0.005, -0.18, 0.52);
    this.camOrbitIdleTimer = 0;
    this.camOrbitMoved = true;
  }

  private handlePointerUp(e: PointerEvent): void {
    if (!this.isOrbitDragging || e.pointerId !== this.orbitPointerId) return;
    this.isOrbitDragging = false;
    this.orbitPointerId = null;
    if (this.renderer?.domElement) {
      this.renderer.domElement.style.cursor = 'grab';
    }
  }

  public setTouchControls(steer: number, boost: boolean): void {
    this.touchSteer = steer;
    this.touchBoost = boost;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const code = e.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      e.preventDefault();
    }

    if (code === 'Escape' || code === 'KeyP') {
      if (this.phase === 'playing' || this.phase === 'paused') {
        this.togglePause();
      }
      return;
    }

    if (code === 'KeyM') {
      this.updateSettings({ muted: !this.settings.muted });
      return;
    }

    if (code === 'KeyC' && (this.phase === 'playing' || this.phase === 'paused')) {
      this.cycleCamera();
      return;
    }

    if (code === 'KeyR' && (this.phase === 'paused' || this.phase === 'gameover')) {
      this.startGame();
      return;
    }

    if (code === 'ArrowLeft' || code === 'KeyA') this.keys.left = true;
    if (code === 'ArrowRight' || code === 'KeyD') this.keys.right = true;
    if (code === 'ArrowUp' || code === 'KeyW') this.keys.up = true;
    if (code === 'ArrowDown' || code === 'KeyS') this.keys.down = true;
    if (code === 'KeyF') this.keys.boost = true;
    if (code === 'Space') this.keys.handbrake = true;
  }

  private handleKeyUp(e: KeyboardEvent): void {
    const code = e.code;
    if (code === 'ArrowLeft' || code === 'KeyA') this.keys.left = false;
    if (code === 'ArrowRight' || code === 'KeyD') this.keys.right = false;
    if (code === 'ArrowUp' || code === 'KeyW') this.keys.up = false;
    if (code === 'ArrowDown' || code === 'KeyS') this.keys.down = false;
    if (code === 'KeyF') this.keys.boost = false;
    if (code === 'Space') this.keys.handbrake = false;
  }

  private handleVisibilityChange(): void {
    if (document.hidden && this.phase === 'playing') {
      this.pauseGame();
    }
  }

  private handleContextLost(e: Event): void {
    e.preventDefault();
    this.webglError = 'Graphics context was interrupted.';
    this.emitHud();
  }

  private handleContextRestored(): void {
    this.webglError = null;
    this.emitHud();
  }

  private handleResize(): void {
    if (!this.renderer || !this.camera) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    if (w <= 0 || h <= 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.csm?.updateFrustums();
    this.renderer.setSize(w, h, false);
    if (this.composer) {
      this.composer.setSize(w, h);
    }
    if (this.bloomPass) {
      this.bloomPass.resolution.set(w, h);
    }
  }

  private triggerGameOver(): void {
    this.phase = 'gameover';
    this.isOrbitDragging = false;
    this.orbitPointerId = null;
    if (this.renderer?.domElement) this.renderer.domElement.style.cursor = 'grab';
    this.audio.setDrivingActive(false);
    const finalDist = Math.floor(this.distance);
    const finalScore = Math.floor(this.score);
    const isNewBest = finalScore > this.bestScore || finalDist > this.bestDistance;

    if (finalDist > this.bestDistance) this.bestDistance = finalDist;
    if (finalScore > this.bestScore) this.bestScore = finalScore;

    try {
      localStorage.setItem(STORAGE_BEST_DIST, String(this.bestDistance));
      localStorage.setItem(STORAGE_BEST_SCORE, String(this.bestScore));
    } catch {
      // ignore storage failure
    }

    this.callbacks.onGameOver({
      distance: finalDist,
      bestDistance: this.bestDistance,
      score: finalScore,
      bestScore: this.bestScore,
      isNewBest,
      topSpeedKmh: Math.round(this.topSpeed * 3.6),
      overtakes: this.overtakes,
      airTime: Number(this.totalAirTime.toFixed(1)),
      elapsedTime: this.elapsedRunTime,
    });
    this.emitHud();
  }

  private stepSimulation(dt: number): void {
    if (this.phase === 'paused' || this.phase === 'gameover') {
      // Keep gentle particles fading & sky still on paused/gameover
      return;
    }

    this.simTime += dt;

    if (this.phase === 'title') {
      this.stepTitleShowcase(dt);
      return;
    }

    // Active racing simulation
    this.elapsedRunTime += dt;
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.boostPadTimer > 0) this.boostPadTimer = Math.max(0, this.boostPadTimer - dt);
    if (this.scrapeSoundCooldown > 0) this.scrapeSoundCooldown = Math.max(0, this.scrapeSoundCooldown - dt);
    if (this.calloutTimer > 0) {
      this.calloutTimer -= dt;
      if (this.calloutTimer <= 0) this.currentCallout = null;
    }
    if (this.comboTimer > 0) {
      this.comboTimer -= dt * 0.24;
      if (this.comboTimer <= 0) {
        this.combo = 1;
        this.comboTimer = 0;
      }
    }

    // Controls
    let steerInput = 0;
    if (this.keys.left) steerInput -= 1;
    if (this.keys.right) steerInput += 1;
    if (this.touchSteer !== 0) steerInput = this.touchSteer;

    const handbraking = this.keys.handbrake && !this.isAirborne;
    const wantBoost =
      !handbraking &&
      (this.keys.boost || this.touchBoost) &&
      (this.settings.unlimitedNitro || this.nitro > 4);
    const wasBoosting = this.isBoosting;
    this.isBoosting = !handbraking && (wantBoost || this.boostPadTimer > 0);
    if (this.isBoosting && !wasBoosting) {
      this.audio.playBoost();
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.28);
    }

    if (this.settings.unlimitedNitro) {
      this.nitro = 100;
    } else if (wantBoost && this.boostPadTimer <= 0) {
      this.nitro = Math.max(0, this.nitro - dt * 28);
    } else if (!this.isBoosting) {
      this.nitro = Math.min(100, this.nitro + dt * 3.8);
    }

    // Dynamic rally target speed that climbs steadily with distance (handbrake halts to 0 km/h)
    const progression = Math.min(1, this.distance / 2400);
    const cruiseTarget = 32 + progression * 22;
    if (handbraking) {
      this.playerSpeed = Math.max(0, this.playerSpeed - 30.0 * dt);
      if (this.playerSpeed < 0.08) this.playerSpeed = 0;
    } else {
      let targetSpeed = cruiseTarget;
      if (this.keys.up) targetSpeed += 8.5;
      if (this.keys.down) targetSpeed -= 12.5;
      if (this.isBoosting) targetSpeed += 21.0;

      const clampedTarget = this.keys.down ? Math.max(10, targetSpeed) : targetSpeed;
      const accelRate =
        clampedTarget > this.playerSpeed
          ? this.isBoosting
            ? 5.6
            : this.playerSpeed < 12
              ? 0.95
              : this.playerSpeed < 24
                ? 1.45
                : 2.3
          : 3.2;
      this.playerSpeed = THREE.MathUtils.damp(this.playerSpeed, clampedTarget, accelRate, dt);
    }
    if (this.playerSpeed > this.topSpeed) this.topSpeed = this.playerSpeed;

    // Move down canyon (-Z)
    const prevZ = this.playerZ;
    this.playerZ -= this.playerSpeed * dt;
    const distDelta = Math.abs(this.playerZ - prevZ);
    this.distance += distDelta;
    this.score += distDelta * (1.2 + (this.isBoosting ? 0.8 : 0)) * (1 + (this.combo - 1) * 0.25);

    // --- Real heading-first rally buggy steering & momentum physics (shared with all rivals) ---
    const playerChassis: LateralChassisState = {
      offsetX: this.playerOffsetX,
      velX: this.playerVelX,
      steerRack: this.steerRack,
      steerAngle: this.playerSteerAngle,
      headingOffset: this.headingOffset,
      yawRate: this.yawRate,
      slipAngle: this.slipAngle,
      smoothedLatAccel: this.smoothedLatAccel,
      roll: this.playerRoll,
      rollVel: this.rollVel,
    };
    const { latAccel, hitWallSide, hitWallVel } = this.stepLateralChassis(
      playerChassis,
      steerInput,
      this.playerSpeed,
      this.isBoosting,
      this.isAirborne,
      this.settings.sensitivity,
      dt
    );
    this.playerOffsetX = playerChassis.offsetX;
    this.playerVelX = playerChassis.velX;
    this.steerRack = playerChassis.steerRack;
    this.playerSteerAngle = playerChassis.steerAngle;
    this.headingOffset = playerChassis.headingOffset;
    this.yawRate = playerChassis.yawRate;
    this.slipAngle = playerChassis.slipAngle;
    this.smoothedLatAccel = playerChassis.smoothedLatAccel;
    this.playerRoll = playerChassis.roll;
    this.rollVel = playerChassis.rollVel;

    // Subtle tire scrub deceleration during hard sandy drifts
    if (!this.isAirborne && !handbraking && this.playerSpeed > 12 && Math.abs(this.slipAngle) > 0.14) {
      this.playerSpeed = Math.max(12, this.playerSpeed - Math.abs(this.slipAngle) * 2.8 * dt);
    }

    if (hitWallSide !== 0) {
      if (hitWallVel > 3.2) {
        this.audio.playCrash(false);
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.22);
        this.spawnDebrisBurst(
          trackCenterX(this.playerZ) + hitWallSide * (ROAD_HALF_WIDTH + 0.4),
          this.playerY + 0.9,
          this.playerZ,
          5,
          0xd48c52
        );
      }
      if (!handbraking) {
        this.playerSpeed = Math.max(14, this.playerSpeed * 0.93);
      }
    }

    const cx = trackCenterX(this.playerZ);
    this.playerWorldX = cx + this.playerOffsetX;
    const groundY = groundHeightAt(this.playerWorldX, this.playerZ);

    // Vertical physics (ramps, jumps, gravity)
    if (this.isAirborne) {
      this.currentAirTime += dt;
      this.totalAirTime += dt;
      this.playerVelY -= 32.0 * dt;
      this.playerY += this.playerVelY * dt;
      if (this.playerY <= groundY) {
        this.playerY = groundY;
        const impact = Math.min(1.5, Math.abs(this.playerVelY) / 16);
        this.audio.playLand(impact);
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.16 + impact * 0.22);
        this.spawnDust(this.playerWorldX - 1.2, groundY + 0.35, this.playerZ + 1.0, 1.0, -4, 1.6, 4, 0.65);
        this.spawnDust(this.playerWorldX + 1.2, groundY + 0.35, this.playerZ + 1.0, 1.0, 4, 1.6, 4, 0.65);
        if (this.currentAirTime >= 0.65) {
          const pts = Math.round(this.currentAirTime * 220 * this.combo);
          this.score += pts;
          this.nitro = Math.min(100, this.nitro + 12);
          this.pushCallout('Big Air', `+${pts}`, 'sky');
        }
        this.isAirborne = false;
        this.currentAirTime = 0;
        this.playerVelY = 0;
      }
    } else {
      this.playerY = THREE.MathUtils.damp(this.playerY, groundY, 22, dt);
    }

    // Shallow desert water wash drag (water sits at bottom half of wheels, never submerging car)
    const waterInfo = waterBasinAt(this.playerZ);
    const inWater = !this.settings.removeWaterPuddles && !this.isAirborne && waterInfo.active && waterInfo.surfaceY - this.playerY > 0.04;
    if (inWater && !this.isBoosting) {
      this.playerSpeed = Math.max(15, this.playerSpeed * (1 - 0.16 * dt));
    }

    // Buggy orientation: chassis rotates into the turn ahead of the tail, leaning via 2nd-order roll spring
    const trackYaw = Math.atan(trackSlopeX(this.playerZ));
    this.playerYaw = trackYaw - this.headingOffset;

    const roadGrade = THREE.MathUtils.clamp(
      (roadHeightAt(this.playerZ - 1.5) - roadHeightAt(this.playerZ + 1.5)) / 3.0,
      -0.25,
      0.25
    );
    const targetPitch = this.isAirborne
      ? THREE.MathUtils.clamp(this.playerVelY * 0.032, -0.34, 0.42)
      : roadGrade + (this.isBoosting ? 0.075 : this.keys.down ? -0.068 : 0.01) - Math.abs(this.yawRate) * 0.008;
    this.playerPitch = THREE.MathUtils.damp(this.playerPitch, targetPitch, 8.5, dt);

    const bounce = this.isAirborne ? 0 : Math.sin(this.simTime * (8.5 + this.playerSpeed * 0.08)) * 0.016;
    this.playerRig.root.position.set(this.playerWorldX, this.playerY, this.playerZ);
    this.playerRig.root.rotation.set(0, this.playerYaw, 0);

    // Invulnerability blink visibility feedback after taking damage
    this.playerRig.root.visible =
      this.invulnTimer <= 0 || Math.floor(this.invulnTimer * 16) % 2 === 0;

    this.playerRig.updateVisuals({
      dt,
      speed: this.playerSpeed,
      steerAngle: this.playerSteerAngle,
      pitch: this.playerPitch,
      roll: this.playerRoll,
      bounce,
      isBraking: this.keys.down || handbraking,
      isBoosting: this.isBoosting,
      groundClearance: Math.max(0, this.playerY - groundY),
      time: this.simTime,
      latAccel,
    });

    // Single wide billowing volumetric smoke plume centered behind rear tires (or frothy splash wake)
    const driftFactor = Math.min(1, Math.abs(this.slipAngle) * 4.5);
    this.dustSpawnAccum += dt;
    const dustInterval = inWater
      ? 0.055
      : this.isBoosting
        ? 0.065
        : handbraking
          ? 0.048
          : driftFactor > 0.25
            ? 0.068
            : 0.095;
    if (!this.isAirborne && this.playerSpeed > 4.0 && this.dustSpawnAccum >= dustInterval) {
      this.dustSpawnAccum = 0;
      const rearDist = 2.6;
      const sinY = Math.sin(this.playerYaw);
      const cosY = Math.cos(this.playerYaw);
      const rearCx = this.playerWorldX + sinY * rearDist;
      const rearCz = this.playerZ + cosY * rearDist;
      const kickVx = -this.playerVelX * 0.22 - this.slipAngle * 9;

      if (inWater) {
        const splashScale = 2.6 + Math.min(1.4, this.playerSpeed / 55);
        this.spawnDust(
          rearCx,
          waterInfo.surfaceY + 0.42,
          rearCz,
          splashScale,
          kickVx,
          2.2,
          this.playerSpeed * 0.11,
          0.62,
          true
        );
      } else {
        const speedNorm = Math.min(1, this.playerSpeed / 46);
        const plumeScale = (this.isBoosting ? 3.8 : 2.9) + driftFactor * 0.9 + speedNorm * 0.5 + (handbraking ? 0.65 : 0);
        const plumeOp = (this.isBoosting ? 0.64 : handbraking ? 0.68 : 0.48) + driftFactor * 0.14;
        this.spawnDust(
          rearCx,
          this.playerY + 0.58,
          rearCz,
          plumeScale,
          kickVx,
          0.72 + driftFactor * 0.45,
          this.playerSpeed * 0.08,
          plumeOp,
          false
        );
      }
    }

    // Update world chunks & spawning ahead
    this.world.update(this.playerZ, () => this.chunkSeedCounter++, dt);
    while (this.lastSpawnZ > this.playerZ - 360) {
      this.spawnNextSection();
    }

    this.updateRivals(dt);
    this.updateRemotePlayers(dt);
    this.updateObstaclesAndPickups(dt);
    this.updateParticles(dt);
    this.updateCamera(dt, false);

    // Update audio engine pitch
    this.audio.updateEngine(this.playerSpeed / 48, this.isBoosting, this.isAirborne);

    // Update CSM cascades + live volumetric dust uniforms + sky/ground/sun alignment
    this.stormBlend = THREE.MathUtils.damp(this.stormBlend, this.settings.sandstorm ? 1 : 0, 3.5, dt);
    if (this.stormBlend > 0.05) {
      this.stormGustAccum += dt * (24 * this.stormBlend);
      while (this.stormGustAccum >= 1) {
        this.stormGustAccum -= 1;
        const gz = this.playerZ - (5 + Math.random() * 24);
        const gx = trackCenterX(gz) + this.playerOffsetX + (Math.random() - 0.5) * 24;
        const gy = groundHeightAt(gx, gz) + 0.6 + Math.random() * 3.6;
        this.spawnDust(
          gx,
          gy,
          gz,
          2.2 + Math.random() * 2.2,
          16 + Math.random() * 14,
          0.4 + Math.random() * 1.2,
          this.playerSpeed * 0.2,
          0.26 * this.stormBlend
        );
      }
    }
    this.applyStormAtmosphere();
    this.camera.updateMatrixWorld();
    if (this.csm) {
      if (Math.abs(this.camera.fov - this.lastCsmFov) > 0.4) {
        this.lastCsmFov = this.camera.fov;
        this.csm.updateFrustums();
      }
      this.csm.update();
    }
    this.skyMesh.position.copy(this.camera.position);
    this.farGround.position.set(this.playerWorldX, this.playerY - 64, this.playerZ - 180);
    this.horizonGroup.position.set(this.playerWorldX, 0, this.playerZ);
    this.sunGroup.position.set(this.playerWorldX, 0, this.playerZ);

    // Throttled HUD updates (~20 Hz) for crisp React performance
    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.05) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }
  }

  private stepTitleShowcase(dt: number): void {
    // Advance seamless looping 4-beat twin-ramp 180° jump cutscene
    const prevTime = this.titleCutsceneTime;
    this.titleCutsceneTime = (this.titleCutsceneTime + dt) % TITLE_CUTSCENE_DURATION;
    if (this.titleCutsceneTime < prevTime) {
      this.titleLandSparkedL = false;
      this.titleLandSparkedR = false;
      this.titleDustAccumL = 0;
      this.titleDustAccumR = 0;
      for (const d of this.dustPool) {
        d.active = false;
        d.mesh.visible = false;
      }
      for (const sp of this.sparkPool) {
        sp.active = false;
        sp.mesh.visible = false;
      }
    }

    const frame = evaluateTitleCutscene(this.titleCutsceneTime);
    const stageCx = trackCenterX(0);
    const stageBaseY = roadHeightAt(0);

    if (this.titleStageGroup) {
      this.titleStageGroup.visible = true;
    }

    // Hero vehicle parked safely on the far right shoulder (live-updates when user changes model or paint!)
    const heroX = trackCenterX(frame.heroZ) + frame.heroOffsetX;
    const heroY = groundHeightAt(heroX, frame.heroZ);
    this.playerWorldX = heroX;
    this.playerY = heroY;
    this.playerZ = frame.heroZ;
    this.playerYaw = frame.heroYaw;
    this.playerSpeed = 0;
    this.playerRig.root.rotation.order = 'YXZ';
    this.playerRig.root.position.set(heroX, heroY, frame.heroZ);
    this.playerRig.root.rotation.set(0, frame.heroYaw, 0);
    this.playerRig.updateVisuals({
      dt,
      speed: 0,
      steerAngle: -0.22,
      pitch: 0.01,
      roll: 0,
      bounce: Math.sin(this.simTime * 2.4) * 0.008,
      isBraking: false,
      isBoosting: false,
      groundClearance: 0,
      time: this.simTime,
    });

    // Two stunt buggies charging & jumping over the twin ramps toward the camera
    const jumpers = [
      { state: frame.jumperL, rivalIdx: 0, isLeft: true },
      { state: frame.jumperR, rivalIdx: 1, isLeft: false },
    ];
    for (const { state, rivalIdx, isLeft } of jumpers) {
      const rv = this.rivals[rivalIdx];
      if (!rv) continue;
      const jx = trackCenterX(state.z) + state.offsetX;
      const groundY = groundHeightAt(jx, state.z);

      // Physical pitch & bumper clearance protection:
      // Computes exact vertical offsets for front bumper, front wheels & rear wheels given pitch angle.
      // Guarantees zero clipping through the terrain surface at any angle.
      const pitchP = state.pitch;
      const sinP = Math.sin(pitchP);
      const cosP = Math.cos(pitchP);
      const frontWheelDrop = 0.56 * (cosP - 1.0) - 1.42 * sinP;
      const rearWheelDrop = 0.66 * (cosP - 1.0) + 1.44 * sinP;
      const frontBumperDrop = 0.45 * cosP - 0.45 - 2.15 * sinP;
      const maxPenetration = Math.max(0, -frontWheelDrop, -rearWheelDrop, -frontBumperDrop);
      const jy = groundY + state.yOffset + maxPenetration;

      rv.rig.root.visible = true;
      rv.rig.root.rotation.order = 'YXZ';
      rv.rig.root.position.set(jx, jy, state.z);
      rv.rig.root.rotation.set(state.pitch, state.yaw, state.roll);
      rv.rig.updateVisuals({
        dt,
        speed: state.speed,
        steerAngle: 0,
        pitch: 0,
        roll: 0,
        bounce: state.bounce,
        isBraking: false,
        isBoosting: state.isBoosting,
        groundClearance: state.groundClearance,
        time: this.simTime,
      });

      if (state.emitDust) {
        if (isLeft) {
          this.titleDustAccumL += dt;
          if (this.titleDustAccumL >= 0.085) {
            this.titleDustAccumL = 0;
            this.spawnDust(jx, jy + 0.58, state.z - 2.6, 3.2, 0, 0.72, -3.5, 0.54, false);
          }
        } else {
          this.titleDustAccumR += dt;
          if (this.titleDustAccumR >= 0.085) {
            this.titleDustAccumR = 0;
            this.spawnDust(jx, jy + 0.58, state.z - 2.6, 3.2, 0, 0.72, -3.5, 0.54, false);
          }
        }
      }
    }

    // Hide remaining rivals during the focused 2-jumper + hero cutscene
    for (let i = 2; i < this.rivals.length; i++) {
      this.rivals[i].rig.root.visible = false;
    }

    // Thunderous opposite-side landing dust & spark bursts
    if (!this.titleLandSparkedL && this.titleCutsceneTime >= 4.35) {
      this.titleLandSparkedL = true;
      const lx = trackCenterX(30) + frame.jumperL.offsetX;
      const ly = roadHeightAt(30);
      this.spawnSparkBurst(lx, ly + 0.35, 30, 14, 0, 6);
      this.spawnDust(lx, ly + 0.75, 29, 4.4, -1.8, 1.35, 3.2, 0.68, false);
    }
    if (!this.titleLandSparkedR && this.titleCutsceneTime >= 4.55) {
      this.titleLandSparkedR = true;
      const rx = trackCenterX(30) + frame.jumperR.offsetX;
      const ry = roadHeightAt(30);
      this.spawnSparkBurst(rx, ry + 0.35, 30, 14, 0, 6);
      this.spawnDust(rx, ry + 0.75, 29, 4.4, 1.8, 1.35, 3.2, 0.68, false);
    }

    this.updateParticles(dt);

    // Sweeping 180-degree speedometer camera arc with dynamic handheld pan shake & exact hero/track anchoring
    const tShake = this.simTime;
    const shakeAmp = frame.shake;
    const shakeX =
      shakeAmp > 0.005
        ? (Math.sin(tShake * 13.7) * 0.48 + Math.sin(tShake * 27.3 + 1.1) * 0.34 + Math.cos(tShake * 41.9) * 0.18) *
          shakeAmp *
          0.22
        : 0;
    const shakeY =
      shakeAmp > 0.005
        ? (Math.cos(tShake * 15.9 + 0.6) * 0.5 + Math.sin(tShake * 31.1 + 2.3) * 0.32 + Math.sin(tShake * 47.2) * 0.18) *
          shakeAmp *
          0.16
        : 0;
    const shakeRoll =
      shakeAmp > 0.005
        ? (Math.sin(tShake * 9.8 + 0.4) * 0.65 + Math.cos(tShake * 21.4) * 0.35) * shakeAmp * 0.018
        : 0;

    let rawCamX: number;
    let rawCamY: number;
    let rawCamZ: number;
    let rawLookX: number;
    let rawLookY: number;
    let rawLookZ: number;

    if (frame.isHeroShot) {
      rawCamX = heroX + frame.camOffsetX + shakeX;
      rawCamY = heroY + frame.camOffsetY + shakeY;
      rawCamZ = frame.heroZ + frame.camZ;
      rawLookX = heroX + frame.lookOffsetX + shakeX * 0.4;
      rawLookY = heroY + frame.lookOffsetY + shakeY * 0.35;
      rawLookZ = frame.heroZ + frame.lookZ;
    } else {
      rawCamZ = frame.camZ;
      rawLookZ = frame.lookZ;
      rawCamX = trackCenterX(rawCamZ) + frame.camOffsetX + shakeX;
      rawCamY = roadHeightAt(rawCamZ) + frame.camOffsetY + shakeY;
      rawLookX = trackCenterX(rawLookZ) + frame.lookOffsetX + shakeX * 0.4;
      rawLookY = roadHeightAt(rawLookZ) + frame.lookOffsetY + shakeY * 0.35;
    }

    // Guarantee camera always stays safely inside the canyon corridor and above the road/sand surface
    const camCorridorCenter = trackCenterX(rawCamZ);
    const maxCamOffset = ROAD_HALF_WIDTH - 2.6;
    const safeCamX = THREE.MathUtils.clamp(rawCamX, camCorridorCenter - maxCamOffset, camCorridorCenter + maxCamOffset);
    const safeCamY = Math.max(rawCamY, groundHeightAt(safeCamX, rawCamZ) + 0.52);

    this.camera.position.set(safeCamX, safeCamY, rawCamZ);
    this.camLook.set(rawLookX, rawLookY, rawLookZ);
    this.camera.lookAt(this.camLook);
    this.camera.rotation.z += frame.camRoll + shakeRoll;
    this.camera.fov = frame.camFov;
    this.camera.updateProjectionMatrix();
    this.cutsceneDofStrength = THREE.MathUtils.damp(this.cutsceneDofStrength, frame.dofStrength, 6.0, dt);

    // Update volumetric fog, CSM shadows, sky & horizon anchored to center stage
    this.stormBlend = THREE.MathUtils.damp(this.stormBlend, this.settings.sandstorm ? 1 : 0, 3.5, dt);
    this.applyStormAtmosphere();
    this.camera.updateMatrixWorld();
    if (this.csm) {
      if (Math.abs(this.camera.fov - this.lastCsmFov) > 0.4) {
        this.lastCsmFov = this.camera.fov;
        this.csm.updateFrustums();
      }
      this.csm.update();
    }
    _skyPos.copy(this.camera.position);
    this.skyMesh.position.copy(_skyPos);
    this.farGround.position.set(stageCx, stageBaseY - 64, 0);
    this.horizonGroup.position.set(stageCx, 0, 0);
    this.sunGroup.position.set(stageCx, 0, 0);

    // Notify React fade overlay only when loop seam opacity actually changes
    if (Math.abs(frame.loopFade - this.titleLastLoopFade) > 0.015) {
      this.titleLastLoopFade = frame.loopFade;
      this.callbacks.onTitleFade?.(frame.loopFade);
    }
  }

  private updateRivals(dt: number): void {
    const isPlaying = this.phase === 'playing';
    const maxLane = ROAD_HALF_WIDTH - 2.6;

    // Step 1: Natural AI lane weaving/overtaking + identical heading-first vehicle physics
    let activeRampSeekers = 0;
    for (let i = 0; i < this.rivals.length; i++) {
      const rv = this.rivals[i];
      if (rv.aggroCooldown > 0) rv.aggroCooldown -= dt;
      if (rv.seekTimer > 0) rv.seekTimer -= dt;
      if (rv.boostTimer > 0) {
        rv.boostTimer = Math.max(0, rv.boostTimer - dt);
      }

      const targetBoost = rv.boostTimer > 0 ? 18.5 : 0;
      rv.speedBoost = THREE.MathUtils.damp(rv.speedBoost, targetBoost, rv.boostTimer > 0 ? 6 : 2.8, dt);

      let steeredToFeature = false;

      // Only a few daredevil rivals (max 2 out of 10) go for nearby jumps/boosts;
      // everyone else naturally steers around ramps ahead in their lane.
      if (!rv.isAirborne) {
        if (rv.likesJumps && rv.seekTimer <= 0 && activeRampSeekers < 2) {
          let bestDist = 46;
          let bestX: number | null = null;
          let bestIsRamp = false;

          for (let rIdx = 0; rIdx < this.ramps.length; rIdx++) {
            const r = this.ramps[rIdx];
            if (!r.active) continue;
            const dzAhead = rv.z - r.z; // positive when ramp is ahead (-Z)
            if (dzAhead > 3 && dzAhead < bestDist && Math.abs(r.offsetX - rv.offsetX) < 6.8) {
              bestDist = dzAhead;
              bestX = r.offsetX;
              bestIsRamp = true;
            }
          }
          for (let bIdx = 0; bIdx < this.boostPads.length; bIdx++) {
            const bp = this.boostPads[bIdx];
            if (!bp.active) continue;
            const dzAhead = rv.z - bp.z;
            if (dzAhead > 3 && dzAhead < bestDist && Math.abs(bp.offsetX - rv.offsetX) < 6.2) {
              bestDist = dzAhead;
              bestX = bp.offsetX;
              bestIsRamp = false;
            }
          }

          if (bestX !== null) {
            rv.targetOffsetX = THREE.MathUtils.clamp(bestX, -maxLane, maxLane);
            steeredToFeature = true;
            if (bestIsRamp) activeRampSeekers++;
          }
        } else {
          for (let rIdx = 0; rIdx < this.ramps.length; rIdx++) {
            const r = this.ramps[rIdx];
            if (!r.active) continue;
            const dzAhead = rv.z - r.z;
            const dxRamp = rv.offsetX - r.offsetX;
            if (dzAhead > 0 && dzAhead < 28 && Math.abs(dxRamp) < r.halfW + 2.0) {
              const evadeDir =
                r.offsetX > maxLane - 5.5 ? -1 : r.offsetX < -maxLane + 5.5 ? 1 : dxRamp >= 0 ? 1 : -1;
              rv.targetOffsetX = THREE.MathUtils.clamp(
                r.offsetX + evadeDir * (r.halfW + 3.8),
                -maxLane,
                maxLane
              );
              steeredToFeature = true;
              break;
            }
          }
        }
      }

      // Proactively steer around boulders (if any exist)
      if (!rv.isAirborne) {
        for (let bIdx = 0; bIdx < this.boulders.length; bIdx++) {
          const b = this.boulders[bIdx];
          if (!b.active) continue;
          const dzAhead = rv.z - b.z;
          if (dzAhead > -1 && dzAhead < 26 && Math.abs(rv.offsetX - b.offsetX) < b.radius + 3.2) {
            const evadeDir = rv.offsetX >= b.offsetX ? 1 : -1;
            rv.targetOffsetX = THREE.MathUtils.clamp(
              b.offsetX + evadeDir * (b.radius + 4.4),
              -maxLane,
              maxLane
            );
            steeredToFeature = true;
          }
        }
      }

      // Steer out from behind slower rivals directly ahead instead of plowing into them
      let speedCap = Infinity;
      if (!rv.isAirborne) {
        for (let j = 0; j < this.rivals.length; j++) {
          if (i === j) continue;
          const other = this.rivals[j];
          if (Math.abs(rv.y - other.y) > 2.2) continue;
          const dzAhead = rv.z - other.z; // positive when other is ahead
          const dx = rv.offsetX - other.offsetX;
          if (dzAhead > 3.5 && dzAhead < 22 && Math.abs(dx) < 3.6) {
            const passDir =
              rv.offsetX > maxLane - 4.5 ? -1 : rv.offsetX < -maxLane + 4.5 ? 1 : dx >= 0 ? 1 : -1;
            rv.targetOffsetX = THREE.MathUtils.clamp(other.offsetX + passDir * 5.2, -maxLane, maxLane);
            steeredToFeature = true;
            if (dzAhead < 9.5) {
              speedCap = Math.min(speedCap, other.baseSpeed + other.speedBoost + 0.5);
            }
          }
        }
      }

      // Periodically weave smoothly from side to side across the highway (never aiming at the player!)
      if (!steeredToFeature && !rv.isAirborne) {
        rv.laneTimer -= dt;
        if (rv.laneTimer <= 0) {
          if (rv.role === 'weaver') {
            rv.laneTimer = 1.5 + Math.random() * 1.4;
            const swingDir = rv.offsetX > 0 ? -1 : rv.offsetX < 0 ? 1 : Math.random() > 0.5 ? 1 : -1;
            const swingAmount = 3.5 + Math.random() * 5.5;
            rv.targetOffsetX = THREE.MathUtils.clamp(
              rv.offsetX + swingDir * swingAmount,
              -maxLane * 0.9,
              maxLane * 0.9
            );
          } else {
            rv.laneTimer = 2.2 + Math.random() * 2.2;
            rv.targetOffsetX = (Math.random() - 0.5) * (maxLane * 1.75);
          }
        }

        // Prevent AI lane changes from accidentally cutting into a nearby player lane
        if (isPlaying) {
          const dzPlayer = Math.abs(rv.z - this.playerZ);
          if (dzPlayer < 16) {
            const targetDx = rv.targetOffsetX - this.playerOffsetX;
            const curDx = rv.offsetX - this.playerOffsetX;
            if (Math.abs(targetDx) < 3.4 && Math.abs(curDx) >= 2.6) {
              const safeSide = curDx >= 0 ? 1 : -1;
              rv.targetOffsetX = THREE.MathUtils.clamp(
                this.playerOffsetX + safeSide * 4.4,
                -maxLane,
                maxLane
              );
            }
          }
        }
      }

      const desiredSpeed = Math.min(rv.baseSpeed + rv.speedBoost, speedCap);
      rv.speed = THREE.MathUtils.damp(
        rv.speed,
        desiredSpeed,
        desiredSpeed > rv.speed ? (rv.boostTimer > 0 ? 5.2 : 2.3) : 3.2,
        dt
      );
      if (!rv.isAirborne && Math.abs(rv.slipAngle) > 0.14) {
        rv.speed = Math.max(14, rv.speed - Math.abs(rv.slipAngle) * 2.8 * dt);
      }

      // Driver PD steering input into the shared heading-first rally bicycle + inertia + suspension model
      const errX = rv.targetOffsetX - rv.offsetX;
      const desiredHeading = THREE.MathUtils.clamp(errX * 0.085 - rv.velX * 0.042, -0.44, 0.44);
      const steerInput = rv.isAirborne
        ? 0
        : THREE.MathUtils.clamp((desiredHeading - rv.headingOffset) * 2.8 - rv.yawRate * 0.22, -1, 1);

      const { hitWallSide } = this.stepLateralChassis(
        rv,
        steerInput,
        rv.speed,
        rv.boostTimer > 0,
        rv.isAirborne,
        1.0,
        dt
      );
      if (hitWallSide !== 0) {
        rv.targetOffsetX = THREE.MathUtils.clamp(-hitWallSide * 2.4, -maxLane, maxLane);
      }

      rv.z -= rv.speed * dt;

      // Step 2: Interact with Boost Pads (trigger flames + speed surge without consuming player's pad!)
      const wxTemp = trackCenterX(rv.z) + rv.offsetX;
      const groundY = groundHeightAt(wxTemp, rv.z);
      const clearance = rv.y - groundY;

      if (!rv.isAirborne && clearance < 1.3) {
        for (let bIdx = 0; bIdx < this.boostPads.length; bIdx++) {
          const bp = this.boostPads[bIdx];
          if (!bp.active) continue;
          if (Math.abs(bp.z - rv.z) < bp.halfLen && Math.abs(bp.offsetX - rv.offsetX) < bp.halfW) {
            const wasBoosting = rv.boostTimer > 0.35;
            rv.boostTimer = 1.65;
            rv.seekTimer = 5.5 + Math.random() * 3.5;
            if (!wasBoosting && Math.abs(rv.z - this.playerZ) < 160) {
              this.spawnDust(wxTemp, groundY + 0.4, rv.z + 1.8, 1.0, 0, 1.4, 3.2, 0.52);
            }
          }
        }
      }

      // Step 3: Interact with Jump Ramps (ride deck slope, launch into air, OR deflect off side rails)
      let onRampHeight: number | null = null;
      let targetPitch =
        (rv.boostTimer > 0 ? 0.068 : 0.012) - Math.abs(rv.yawRate) * 0.008;

      if (!rv.isAirborne) {
        for (let rIdx = 0; rIdx < this.ramps.length; rIdx++) {
          const r = this.ramps[rIdx];
          if (!r.active) continue;
          const dzRamp = Math.abs(r.z - rv.z);
          const dxRamp = rv.offsetX - r.offsetX;
          const absDxRamp = Math.abs(dxRamp);

          if (dzRamp < r.halfLen + 0.5 && absDxRamp < r.halfW + 0.65) {
            const t = THREE.MathUtils.clamp((r.z + r.halfLen - rv.z) / (r.halfLen * 2), 0, 1);
            const deckH = groundY + t * r.height;
            onRampHeight = onRampHeight === null ? deckH : Math.max(onRampHeight, deckH);
            targetPitch = 0.29;

            if (t >= 0.78) {
              rv.isAirborne = true;
              rv.y = Math.max(rv.y, deckH);
              rv.velY = 12.6 + rv.speed * 0.14;
              rv.seekTimer = 6.0 + Math.random() * 4.0;
              if (Math.abs(rv.z - this.playerZ) < 170) {
                this.spawnDust(wxTemp, deckH + 0.35, rv.z + 1.2, 1.05, 0, 2.0, 3.4, 0.55);
              }
              break;
            }
          } else if (dzRamp < r.halfLen + 0.2 && absDxRamp < r.halfW + 1.8 && clearance < r.height * 0.85) {
            const pushSide = dxRamp >= 0 ? 1 : -1;
            rv.offsetX = THREE.MathUtils.clamp(
              r.offsetX + pushSide * (r.halfW + 1.82),
              -maxLane,
              maxLane
            );
            rv.velX = pushSide * Math.max(2.5, Math.abs(rv.velX) * 0.4);
            rv.targetOffsetX = rv.offsetX;
          }
        }
      }

      // Step 4: Vertical gravity & landing physics
      if (rv.isAirborne) {
        rv.velY -= 32.0 * dt;
        rv.y += rv.velY * dt;
        targetPitch = THREE.MathUtils.clamp(rv.velY * 0.032, -0.34, 0.42);
        if (rv.y <= groundY) {
          rv.y = groundY;
          rv.isAirborne = false;
          if (Math.abs(rv.z - this.playerZ) < 160) {
            this.spawnDust(wxTemp - 1.0, groundY + 0.35, rv.z, 1.15, -3.2, 1.2, 1.6, 0.52);
            this.spawnDust(wxTemp + 1.0, groundY + 0.35, rv.z, 1.15, 3.2, 1.2, 1.6, 0.52);
          }
          rv.velY = 0;
        }
      } else if (onRampHeight !== null) {
        rv.y = onRampHeight;
      } else {
        rv.y = THREE.MathUtils.damp(rv.y, groundY, 22, dt);
        const rvGrade = THREE.MathUtils.clamp((roadHeightAt(rv.z - 1.5) - roadHeightAt(rv.z + 1.5)) / 3.0, -0.25, 0.25);
        targetPitch += rvGrade;
      }
      rv.pitch = THREE.MathUtils.damp(rv.pitch, targetPitch, rv.isAirborne ? 7.5 : 8.5, dt);

      // Step 5: Solid boulder deflection for rivals (zero ghosting if any exist)
      for (let bIdx = 0; bIdx < this.boulders.length; bIdx++) {
        const b = this.boulders[bIdx];
        if (!b.active) continue;
        const bdz = Math.abs(b.z - rv.z);
        const bdx = rv.offsetX - b.offsetX;
        const minB = b.radius + 1.5;
        if (bdz < b.radius + 2.1 && Math.abs(bdx) < minB && rv.y - groundY < b.radius * 1.3) {
          const dir = bdx >= 0 ? 1 : -1;
          rv.offsetX = THREE.MathUtils.clamp(b.offsetX + dir * (minB + 0.2), -maxLane, maxLane);
          rv.velX = dir * 4.5;
          rv.yawRate = -dir * 1.8;
          rv.targetOffsetX = rv.offsetX;
          rv.speedBoost = 0;
          rv.boostTimer = 0;
          if (Math.abs(rv.z - this.playerZ) < 150) {
            this.spawnDust(trackCenterX(b.z) + b.offsetX, groundY + 0.8, b.z, 0.9, dir * 3, 2, 1, 0.5);
          }
        }
      }
    }

    // Step 6: Hard 3D rival-to-rival collision & sparks (momentum transfer + metallic rub)
    const minSepX = 2.7;
    const minSepZ = 4.75;
    for (let i = 0; i < this.rivals.length; i++) {
      const a = this.rivals[i];
      for (let j = i + 1; j < this.rivals.length; j++) {
        const b = this.rivals[j];
        if (Math.abs(a.y - b.y) > 2.05) continue;

        const dx = a.offsetX - b.offsetX;
        const dz = a.z - b.z;
        const absDx = Math.abs(dx);
        const absDz = Math.abs(dz);

        if (absDx < minSepX && absDz < minSepZ) {
          const overlapX = minSepX - absDx;
          const overlapZ = minSepZ - absDz;

          // Emit metallic sparks at contact point when visible
          if (Math.abs(a.z - this.playerZ) < 120) {
            const cZ = (a.z + b.z) * 0.5;
            const cX = trackCenterX(cZ) + (a.offsetX + b.offsetX) * 0.5;
            const cY = Math.min(a.y, b.y) + 0.88;
            this.spawnSparkBurst(cX, cY, cZ, 5, (a.velX + b.velX) * 0.25, 3.0);
          }

          if (overlapX < overlapZ) {
            const signX = dx >= 0 ? 1 : -1;
            const pushX = overlapX * 0.52;
            a.offsetX = THREE.MathUtils.clamp(a.offsetX + signX * pushX, -maxLane, maxLane);
            b.offsetX = THREE.MathUtils.clamp(b.offsetX - signX * pushX, -maxLane, maxLane);
            a.velX += signX * 2.4;
            b.velX -= signX * 2.4;
            a.yawRate -= signX * 0.85;
            b.yawRate += signX * 0.85;
            a.targetOffsetX = THREE.MathUtils.clamp(a.offsetX + signX * 2.2, -maxLane, maxLane);
            b.targetOffsetX = THREE.MathUtils.clamp(b.offsetX - signX * 2.2, -maxLane, maxLane);
          } else {
            const aBehind = a.z > b.z;
            const trailing = aBehind ? a : b;
            const leading = aBehind ? b : a;
            trailing.z = leading.z + minSepZ;

            const leadTotal = leading.baseSpeed + leading.speedBoost;
            const trailTotal = trailing.baseSpeed + trailing.speedBoost;
            if (trailTotal > leadTotal) {
              trailing.speedBoost = Math.max(0, Math.min(trailing.speedBoost, leadTotal - trailing.baseSpeed - 1.2));
              leading.speedBoost = Math.min(20, leading.speedBoost + 2.0);
            }
            const passDir = trailing.offsetX >= leading.offsetX ? 1 : -1;
            trailing.targetOffsetX = THREE.MathUtils.clamp(
              leading.offsetX + passDir * 4.8,
              -maxLane,
              maxLane
            );
          }
        }
      }
    }

    // Step 7: Sync visual rigs, emit dust plumes, check player overtakes / sparks / rubbing / crashes & recycle pack
    for (let i = 0; i < this.rivals.length; i++) {
      const rv = this.rivals[i];
      const wx = trackCenterX(rv.z) + rv.offsetX;
      const groundY = groundHeightAt(wx, rv.z);
      const isBoosting = rv.boostTimer > 0;

      rv.rig.root.position.set(wx, rv.y, rv.z);
      rv.rig.root.rotation.set(0, Math.atan(trackSlopeX(rv.z)) - rv.headingOffset, 0);
      rv.rig.updateVisuals({
        dt,
        speed: rv.speed,
        steerAngle: rv.steerAngle,
        pitch: rv.pitch,
        roll: rv.roll,
        bounce: rv.isAirborne ? 0 : Math.sin(this.simTime * (8.5 + rv.speed * 0.08) + rv.bouncePhase) * 0.016,
        isBraking: false,
        isBoosting,
        groundClearance: Math.max(0, rv.y - groundY),
        time: this.simTime,
        latAccel: rv.smoothedLatAccel,
      });

      // Heavy roaring wasteland dust plumes (or water splash spray in flooded washes)
      const rvDrift = Math.min(1, Math.abs(rv.slipAngle) * 4.5);
      const rvWater = waterBasinAt(rv.z);
      const rvInWater = !this.settings.removeWaterPuddles && !rv.isAirborne && rvWater.active && rvWater.surfaceY - rv.y > 0.04;
      const dustVisDist = this.stormBlend > 0.25 ? 36 : 85;
      if (
        !rv.isAirborne &&
        Math.abs(rv.z - this.playerZ) < dustVisDist &&
        Math.random() < dt * (rvInWater ? 14 : isBoosting ? 12 : rvDrift > 0.25 ? 11 : 8)
      ) {
        if (rvInWater) {
          this.spawnDust(
            wx,
            rvWater.surfaceY + 0.42,
            rv.z + 2.4,
            2.65,
            -rv.velX * 0.2,
            2.1,
            2.4,
            0.54,
            true
          );
        } else {
          this.spawnDust(
            wx,
            rv.y + 0.58,
            rv.z + 2.6,
            (isBoosting ? 3.5 : 2.8) + rvDrift * 0.75,
            -rv.velX * 0.2 - rv.slipAngle * 8,
            0.7 + rvDrift * 0.4,
            2.4,
            (isBoosting ? 0.52 : 0.42) + rvDrift * 0.12
          );
        }
      }

      if (isPlaying) {
        const dz = Math.abs(rv.z - this.playerZ);
        const dx = Math.abs(rv.offsetX - this.playerOffsetX);

        // Overtake bonus once player crosses ahead of rival
        if (!rv.overtaken && rv.z > this.playerZ + 2.2) {
          rv.overtaken = true;
          this.overtakes += 1;
          this.combo = Math.min(5, this.combo + 1);
          this.comboTimer = 1;
          const pts = 150 * this.combo;
          this.score += pts;
          this.nitro = Math.min(100, this.nitro + 10);
          if (dx < 5.0 && !rv.nearMissed) {
            rv.nearMissed = true;
            this.audio.playNearMiss();
            this.pushCallout('Close Pass', `+${pts}`, 'amber');
          } else {
            this.pushCallout('Overtake', `+${pts}`, 'emerald');
          }
        }

        // 3D contact check with rival vehicle
        const contactSepZ = this.settings.noCollision ? 4.25 : 3.6;
        const contactSepX = this.settings.noCollision ? 2.4 : 2.25;
        if (Math.abs(this.playerY - rv.y) < 1.95 && dz < contactSepZ && dx < contactSepX) {
          const contactZ = (this.playerZ + rv.z) * 0.5;
          const contactX = (this.playerWorldX + wx) * 0.5;
          const contactY = Math.min(this.playerY, rv.y) + 0.9;

          if (this.settings.noCollision) {
            // No Collision mode: zero crash damage — both cars rub past each other throwing bright sparks!
            const overlapX = contactSepX - dx;
            const overlapZ = contactSepZ - dz;
            const signX = this.playerOffsetX >= rv.offsetX ? 1 : -1;

            this.spawnSparkBurst(
              contactX,
              contactY,
              contactZ,
              9,
              signX * 3.5 + (this.playerVelX - rv.velX) * 0.35,
              4.0
            );
            if (this.scrapeSoundCooldown <= 0) {
              this.audio.playScrape();
              this.scrapeSoundCooldown = 0.095;
            }
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.075);

            if (overlapX < overlapZ || dz < 2.85) {
              // Side-by-side rub: push panels cleanly apart and exchange gentle rub impulse
              this.playerOffsetX = THREE.MathUtils.clamp(
                this.playerOffsetX + signX * overlapX * 0.55,
                -ROAD_HALF_WIDTH + 1.5,
                ROAD_HALF_WIDTH - 1.5
              );
              rv.offsetX = THREE.MathUtils.clamp(
                rv.offsetX - signX * overlapX * 0.45,
                -maxLane,
                maxLane
              );
              const pVx = this.playerVelX;
              const rVx = rv.velX;
              this.playerVelX = THREE.MathUtils.lerp(pVx, rVx, 0.28) + signX * 2.2;
              rv.velX = THREE.MathUtils.lerp(rVx, pVx, 0.28) - signX * 2.2;
              this.yawRate += signX * 0.85;
              rv.yawRate -= signX * 0.85;
              rv.targetOffsetX = THREE.MathUtils.clamp(rv.offsetX - signX * 1.8, -maxLane, maxLane);
              this.playerSpeed = Math.max(16, this.playerSpeed * (1 - 0.14 * dt));
            } else {
              // Front-to-rear rub: glance smoothly around the bumper with sparks without halting or crashing
              if (this.playerZ > rv.z) {
                rv.z = this.playerZ - contactSepZ * 0.94;
                rv.speedBoost = Math.max(rv.speedBoost, Math.max(0, this.playerSpeed - rv.baseSpeed) * 0.45);
              } else {
                rv.z = this.playerZ + contactSepZ * 0.94;
              }
              this.playerVelX += signX * 3.4;
              rv.velX -= signX * 3.4;
              this.yawRate += signX * 0.7;
              rv.targetOffsetX = THREE.MathUtils.clamp(rv.offsetX - signX * 3.2, -maxLane, maxLane);
            }
          } else if (this.invulnTimer <= 0) {
            this.spawnSparkBurst(contactX, contactY, contactZ, 18, 0, 3.0);
            this.applyDamage('Rival Crash');
            const pushDir = this.playerOffsetX >= rv.offsetX ? 1 : -1;
            this.playerVelX = pushDir * 14;
            this.yawRate -= pushDir * 2.6;
            rv.aggroCooldown = 1.6;
            rv.velX = -pushDir * 10;
            rv.offsetX = THREE.MathUtils.clamp(
              rv.offsetX - pushDir * 3.0,
              -ROAD_HALF_WIDTH + 2,
              ROAD_HALF_WIDTH - 2
            );
          }
        }
      }

      // Recycle rivals that fall behind player right back into the forward war-pack
      if (rv.z > this.playerZ + 40) {
        rv.z = this.playerZ - (155 + Math.random() * 145);
        rv.offsetX = (Math.random() - 0.5) * (maxLane * 1.8);
        rv.targetOffsetX = rv.offsetX;
        rv.velX = 0;
        rv.steerRack = 0;
        rv.steerAngle = 0;
        rv.headingOffset = 0;
        rv.yawRate = 0;
        rv.slipAngle = 0;
        rv.smoothedLatAccel = 0;
        rv.roll = 0;
        rv.rollVel = 0;
        rv.baseSpeed = 23 + Math.min(14, this.distance / 280) + Math.random() * 7;
        rv.speed = rv.baseSpeed;
        rv.y = roadHeightAt(rv.z);
        rv.velY = 0;
        rv.isAirborne = false;
        rv.pitch = 0.012;
        rv.boostTimer = 0;
        rv.speedBoost = 0;
        rv.seekTimer = 0.6 + Math.random() * 1.6;
        rv.aggroCooldown = 0;
        rv.overtaken = false;
        rv.nearMissed = false;
      }
    }
  }

  private applyDamage(label: string): void {
    this.integrity = Math.max(0, this.integrity - 1);
    this.invulnTimer = 1.6;
    this.boostPadTimer = 0;
    this.isBoosting = false;
    this.combo = 1;
    this.comboTimer = 0;
    this.playerSpeed = Math.max(16, this.playerSpeed * 0.62);
    this.shakeIntensity = 0.62;
    this.audio.playCrash(true);
    this.spawnDebrisBurst(this.playerWorldX, this.playerY + 1.0, this.playerZ - 1.2, 14, 0xd48252);
    this.pushCallout(label, '-1 Armor', 'red');
    this.emitHud();

    if (this.integrity <= 0) {
      this.triggerGameOver();
    }
  }

  private updateRemotePlayers(dt: number): void {
    const now = performance.now();
    const interpRate = 22.0;

    for (const [id, entry] of this.remotePlayers.entries()) {
      if (now - entry.lastPacketTime > 14000) {
        this.removeRemotePlayer(id);
        continue;
      }

      entry.current.x = THREE.MathUtils.damp(entry.current.x, entry.target.x, interpRate, dt);
      entry.current.y = THREE.MathUtils.damp(entry.current.y, entry.target.y, interpRate, dt);
      entry.current.z = THREE.MathUtils.damp(entry.current.z, entry.target.z, interpRate, dt);
      entry.current.yaw = THREE.MathUtils.damp(entry.current.yaw, entry.target.yaw, interpRate, dt);
      entry.current.pitch = THREE.MathUtils.damp(entry.current.pitch, entry.target.pitch, interpRate, dt);
      entry.current.roll = THREE.MathUtils.damp(entry.current.roll, entry.target.roll, interpRate, dt);
      entry.current.speed = THREE.MathUtils.damp(entry.current.speed, entry.target.speed, interpRate, dt);
      entry.current.steerAngle = THREE.MathUtils.damp(entry.current.steerAngle, entry.target.steerAngle, interpRate, dt);
      entry.current.bounce = THREE.MathUtils.damp(entry.current.bounce, entry.target.bounce, interpRate, dt);
      entry.current.groundClearance = THREE.MathUtils.damp(entry.current.groundClearance, entry.target.groundClearance, interpRate, dt);

      entry.rig.root.position.set(entry.current.x, entry.current.y, entry.current.z);
      entry.rig.root.rotation.order = 'YXZ';
      entry.rig.root.rotation.set(entry.current.pitch, entry.current.yaw, entry.current.roll);

      entry.nametag.position.set(entry.current.x, entry.current.y + 2.45, entry.current.z);

      entry.rig.updateVisuals({
        dt,
        speed: entry.current.speed,
        steerAngle: entry.current.steerAngle,
        pitch: entry.current.pitch,
        roll: entry.current.roll,
        bounce: entry.current.bounce,
        isBraking: entry.target.isBraking,
        isBoosting: entry.target.isBoosting,
        groundClearance: entry.current.groundClearance,
        time: this.simTime,
      });

      if (entry.target.isBoosting && Math.random() < dt * 12) {
        this.spawnDust(
          entry.current.x,
          entry.current.y + 0.52,
          entry.current.z + 2.4,
          3.2,
          0,
          0.85,
          entry.current.speed * 0.12,
          0.58,
          false
        );
      }

      if (this.phase === 'playing') {
        const dx = entry.current.x - this.playerWorldX;
        const dz = entry.current.z - this.playerZ;
        const dy = Math.abs(entry.current.y - this.playerY);
        if (dy < 1.8 && Math.abs(dx) < 2.4 && Math.abs(dz) < 4.4) {
          const cx = (entry.current.x + this.playerWorldX) * 0.5;
          const cz = (entry.current.z + this.playerZ) * 0.5;
          const cy = Math.max(entry.current.y, this.playerY) + 0.6;
          this.spawnSparkBurst(cx, cy, cz, 4, dx * 2, 2.5);
          if (this.scrapeSoundCooldown <= 0) {
            this.audio.playScrape();
            this.scrapeSoundCooldown = 0.22;
          }
        }
      }
    }
  }

  public updateRemotePlayer(data: PlayerSyncData): void {
    const existing = this.remotePlayers.get(data.id);
    if (existing) {
      if (existing.modelTier !== data.modelTier || existing.liveryId !== data.liveryId) {
        existing.rig.dispose();
        this.scene.remove(existing.rig.root);
        const livery =
          PLAYER_LIVERIES.find((l) => l.id === data.liveryId) ||
          RIVAL_LIVERIES.find((l) => l.id === data.liveryId) ||
          PLAYER_LIVERIES[0];
        const newRig =
          data.modelTier === 'high'
            ? createHighCoupeRig(livery, this.textures, false)
            : createBuggyRig(livery, this.textures, false);
        this.scene.add(newRig.root);
        registerAtmosphereAndShadows(newRig.root, this.csm);
        existing.rig = newRig;
        existing.modelTier = data.modelTier;
        existing.liveryId = data.liveryId;
      }
      existing.target = { ...data };
      existing.lastPacketTime = performance.now();
      return;
    }

    const livery =
      PLAYER_LIVERIES.find((l) => l.id === data.liveryId) ||
      RIVAL_LIVERIES.find((l) => l.id === data.liveryId) ||
      PLAYER_LIVERIES[0];

    const rig =
      data.modelTier === 'high'
        ? createHighCoupeRig(livery, this.textures, false)
        : createBuggyRig(livery, this.textures, false);

    this.scene.add(rig.root);
    registerAtmosphereAndShadows(rig.root, this.csm);

    const nametag = createNametagSprite(data.username);
    this.scene.add(nametag);

    rig.root.position.set(data.x, data.y, data.z);
    rig.root.rotation.order = 'YXZ';
    rig.root.rotation.set(data.pitch, data.yaw, data.roll);
    nametag.position.set(data.x, data.y + 2.45, data.z);

    this.remotePlayers.set(data.id, {
      id: data.id,
      username: data.username,
      modelTier: data.modelTier,
      liveryId: data.liveryId,
      rig,
      nametag,
      current: {
        x: data.x,
        y: data.y,
        z: data.z,
        yaw: data.yaw,
        pitch: data.pitch,
        roll: data.roll,
        speed: data.speed,
        steerAngle: data.steerAngle,
        bounce: data.bounce,
        groundClearance: data.groundClearance,
      },
      target: { ...data },
      lastPacketTime: performance.now(),
    });
  }

  public removeRemotePlayer(id: string): void {
    const entry = this.remotePlayers.get(id);
    if (!entry) return;
    entry.rig.dispose();
    this.scene.remove(entry.rig.root);
    if (entry.nametag.material instanceof THREE.SpriteMaterial && entry.nametag.material.map) {
      entry.nametag.material.map.dispose();
      entry.nametag.material.dispose();
    }
    this.scene.remove(entry.nametag);
    this.remotePlayers.delete(id);
  }

  public clearRemotePlayers(): void {
    for (const id of Array.from(this.remotePlayers.keys())) {
      this.removeRemotePlayer(id);
    }
  }

  public getLocalTransform(username: string): PlayerSyncData {
    const clearance = Math.max(0, this.playerY - groundHeightAt(this.playerWorldX, this.playerZ));
    return {
      id: 'local',
      username,
      modelTier: this.settings.modelTier,
      liveryId: this.settings.liveryId,
      x: this.playerWorldX,
      y: this.playerY,
      z: this.playerZ,
      yaw: this.playerYaw,
      pitch: this.playerPitch,
      roll: this.playerRoll,
      speed: this.playerSpeed,
      steerAngle: this.playerSteerAngle,
      bounce: 0,
      groundClearance: clearance,
      isBoosting: this.isBoosting,
      isBraking: this.keys.handbrake || (this.keys.down && this.playerSpeed < 10),
    };
  }

  private updateObstaclesAndPickups(dt: number): void {
    const pZ = this.playerZ;
    const pOx = this.playerOffsetX;
    const groundY = groundHeightAt(this.playerWorldX, pZ);
    const clearance = this.playerY - groundY;

    // Boulders
    for (let i = this.boulders.length - 1; i >= 0; i--) {
      const b = this.boulders[i];
      if (!b.active) continue;
      const dz = Math.abs(b.z - pZ);
      const dx = Math.abs(b.offsetX - pOx);

      if (dz < b.radius + 1.75 && dx < b.radius + 1.1 && clearance < b.radius * 1.3) {
        if (this.settings.noCollision) {
          const pushDir = pOx >= b.offsetX ? 1 : -1;
          this.playerOffsetX = THREE.MathUtils.clamp(
            b.offsetX + pushDir * (b.radius + 1.3),
            -ROAD_HALF_WIDTH + 1.5,
            ROAD_HALF_WIDTH - 1.5
          );
          this.playerVelX = pushDir * 6.5;
          this.spawnSparkBurst(
            trackCenterX(b.z) + b.offsetX,
            groundY + 0.9,
            b.z,
            10,
            pushDir * 4,
            3
          );
          if (this.scrapeSoundCooldown <= 0) {
            this.audio.playScrape();
            this.scrapeSoundCooldown = 0.1;
          }
        } else if (this.invulnTimer <= 0) {
          b.active = false;
          this.scene.remove(b.group);
          this.applyDamage('Boulder Hit');
        }
      } else if (!b.nearMissed && b.z > pZ + 1.8 && b.z < pZ + 6.5 && dx < b.radius + 2.9 && clearance < 2.2) {
        b.nearMissed = true;
        this.combo = Math.min(5, this.combo + 1);
        this.comboTimer = 1;
        const pts = 100 * this.combo;
        this.score += pts;
        this.nitro = Math.min(100, this.nitro + 8);
        this.audio.playNearMiss();
        this.pushCallout('Near Miss', `+${pts}`, 'amber');
      }
    }

    // Jump Ramps
    for (let i = 0; i < this.ramps.length; i++) {
      const r = this.ramps[i];
      if (!r.active) continue;
      if (!this.isAirborne && Math.abs(r.z - pZ) < r.halfLen && Math.abs(r.offsetX - pOx) < r.halfW) {
        // Launch cleanly as player reaches the upper half of ramp
        if (pZ < r.z - 0.2) {
          this.isAirborne = true;
          this.currentAirTime = 0;
          this.playerVelY = 14.5 + this.playerSpeed * 0.14;
          this.playerY = Math.max(this.playerY, roadHeightAt(pZ) + r.height * 0.65);
          this.audio.playJump();
          this.pushCallout('Launch', 'Airborne', 'sky');
          this.spawnDust(this.playerWorldX, roadHeightAt(pZ) + 0.5, pZ + 1.5, 1.1, 0, 2.2, 4.0, 0.58);
        }
      }
    }

    // Boost Pads
    for (let i = 0; i < this.boostPads.length; i++) {
      const bp = this.boostPads[i];
      if (!bp.active || bp.triggered) continue;
      if (clearance < 1.2 && Math.abs(bp.z - pZ) < bp.halfLen && Math.abs(bp.offsetX - pOx) < bp.halfW) {
        bp.triggered = true;
        this.boostPadTimer = 1.65;
        this.nitro = Math.min(100, this.nitro + 22);
        this.audio.playBoost();
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.26);
        const pts = 120 * this.combo;
        this.score += pts;
        this.pushCallout('Boost Pad', `+${pts}`, 'sky');
      }
    }

    // Pickups (nitro canisters, rally tokens & heart health icons)
    for (let i = 0; i < this.pickups.length; i++) {
      const pk = this.pickups[i];
      if (!pk.active) continue;
      pk.spinPhase += dt * (pk.kind === 'nitro' ? 2.6 : pk.kind === 'heart' ? 2.4 : 3.4);
      pk.group.rotation.y = pk.spinPhase;
      pk.group.position.y = roadHeightAt(pk.z) + pk.yOffset + Math.sin(pk.spinPhase * 1.4) * 0.22;
      if (pk.kind === 'heart') {
        const beat = 1 + Math.pow(Math.max(0, Math.sin(pk.spinPhase * 2.1)), 6) * 0.14;
        pk.group.scale.setScalar(beat);
      }

      const dz = Math.abs(pk.z - pZ);
      const dx = Math.abs(pk.offsetX - pOx);
      const dy = Math.abs(pk.group.position.y - (this.playerY + 1.1));
      if (dz < 2.6 && dx < 2.2 && dy < 2.6) {
        pk.active = false;
        this.scene.remove(pk.group);
        if (pk.kind === 'nitro') {
          this.nitro = Math.min(100, this.nitro + 34);
          this.score += 150 * this.combo;
          this.audio.playPickup(false);
          this.pushCallout('Nitro Cell', '+34% Boost', 'sky');
        } else if (pk.kind === 'heart') {
          const healed = this.integrity < this.maxIntegrity;
          this.integrity = Math.min(this.maxIntegrity, this.integrity + 1);
          const pts = (healed ? 150 : 200) * this.combo;
          this.score += pts;
          this.audio.playHeal();
          this.pushCallout(healed ? 'Health Restored' : 'Full Health', healed ? '+1 Health' : `+${pts}`, 'emerald');
          this.emitHud();
        } else {
          this.comboTimer = Math.min(1, this.comboTimer + 0.35);
          const pts = 100 * this.combo;
          this.score += pts;
          this.audio.playPickup(true);
        }
      }
    }

    this.prunePassedEntities();
  }

  private prunePassedEntities(): void {
    const cutoff = this.playerZ + 44;

    for (let i = this.boulders.length - 1; i >= 0; i--) {
      if (!this.boulders[i].active || this.boulders[i].z > cutoff) {
        if (this.boulders[i].active) this.scene.remove(this.boulders[i].group);
        this.boulders.splice(i, 1);
      }
    }
    for (let i = this.ramps.length - 1; i >= 0; i--) {
      if (!this.ramps[i].active || this.ramps[i].z > cutoff) {
        this.scene.remove(this.ramps[i].group);
        this.ramps.splice(i, 1);
      }
    }
    for (let i = this.boostPads.length - 1; i >= 0; i--) {
      if (this.boostPads[i].z > cutoff) {
        this.scene.remove(this.boostPads[i].mesh);
        this.boostPads.splice(i, 1);
      }
    }
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      if (!this.pickups[i].active || this.pickups[i].z > cutoff) {
        if (this.pickups[i].active) this.scene.remove(this.pickups[i].group);
        this.pickups.splice(i, 1);
      }
    }
  }

  private updateParticles(dt: number): void {
    for (let i = 0; i < this.dustPool.length; i++) {
      const p = this.dustPool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      const t = p.age / p.life;
      if (p.isSplash) {
        p.vy -= 6.5 * dt;
      }
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      const sc = THREE.MathUtils.lerp(p.startScale, p.endScale, Math.pow(t, 0.78));
      p.mesh.scale.set(sc * 1.18, sc * 0.88, 1);
      p.mesh.quaternion.copy(this.camera.quaternion);

      // Smooth fade-in then long billowing decay (volumetric fog is handled directly in shader)
      const fadeIn = Math.min(1, t * 7.5);
      const fadeOut = (1 - t) * (1 - t);
      p.mat.uniforms.uAge.value = p.age;
      p.mat.uniforms.uOpacity.value = p.baseOpacity * fadeIn * fadeOut;
    }

    for (let i = 0; i < this.debrisPool.length; i++) {
      const d = this.debrisPool[i];
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.life) {
        d.active = false;
        d.mesh.visible = false;
        continue;
      }
      d.vy -= 28 * dt;
      d.mesh.position.x += d.vx * dt;
      d.mesh.position.y += d.vy * dt;
      d.mesh.position.z += d.vz * dt;
      d.mesh.rotation.x += d.rx * dt;
      d.mesh.rotation.y += d.ry * dt;
    }

    for (let i = 0; i < this.sparkPool.length; i++) {
      const sp = this.sparkPool[i];
      if (!sp.active) continue;
      sp.age += dt;
      if (sp.age >= sp.life) {
        sp.active = false;
        sp.mesh.visible = false;
        continue;
      }
      sp.vy -= 26 * dt;
      sp.mesh.position.x += sp.vx * dt;
      sp.mesh.position.y += sp.vy * dt;
      sp.mesh.position.z += sp.vz * dt;
      const gY = groundHeightAt(sp.mesh.position.x, sp.mesh.position.z) + 0.06;
      if (sp.mesh.position.y < gY) {
        sp.mesh.position.y = gY;
        sp.vy = Math.abs(sp.vy) * 0.42;
      }
      const fade = 1 - sp.age / sp.life;
      sp.mesh.scale.set(1, 1, Math.max(0.25, fade * 1.1));
      sp.mesh.lookAt(
        sp.mesh.position.x + sp.vx,
        sp.mesh.position.y + sp.vy,
        sp.mesh.position.z + sp.vz
      );
    }
  }

  private updateCamera(dt: number, isTitle: boolean): void {
    const px = this.playerWorldX;
    const py = this.playerY;
    const pz = this.playerZ;
    const slope = trackSlopeX(pz);

    // Update mouse-drag camera orbit & 4.5s auto-recenter when mouse stops moving
    const orbitActive = this.camOrbitMoved || Math.abs(this.camOrbitYaw) > 0.001 || Math.abs(this.camOrbitPitch) > 0.001;
    if (this.camOrbitMoved) {
      this.camOrbitIdleTimer = 0;
      this.camOrbitBlend = THREE.MathUtils.damp(this.camOrbitBlend, 1, 14, dt);
      this.camOrbitMoved = false;
    } else if (orbitActive || this.camOrbitBlend > 0.001) {
      this.camOrbitIdleTimer += dt;
      if (this.camOrbitIdleTimer >= 4.5) {
        // Wrap yaw to [-PI, +PI] so camera smoothly takes the shortest path back to default
        this.camOrbitYaw = Math.atan2(Math.sin(this.camOrbitYaw), Math.cos(this.camOrbitYaw));
        this.camOrbitYaw = THREE.MathUtils.damp(this.camOrbitYaw, 0, 3.4, dt);
        this.camOrbitPitch = THREE.MathUtils.damp(this.camOrbitPitch, 0, 3.4, dt);
        this.camOrbitBlend = THREE.MathUtils.damp(this.camOrbitBlend, 0, 3.4, dt);
        if (
          this.camOrbitBlend < 0.005 &&
          Math.abs(this.camOrbitYaw) < 0.005 &&
          Math.abs(this.camOrbitPitch) < 0.005
        ) {
          this.camOrbitYaw = 0;
          this.camOrbitPitch = 0;
          this.camOrbitBlend = 0;
          this.camOrbitIdleTimer = 0;
        }
      } else {
        this.camOrbitBlend = THREE.MathUtils.damp(this.camOrbitBlend, 1, 14, dt);
      }
    }

    const cockpitActive = !isTitle && this.settings.cameraMode === 'cockpit';
    this.playerRig.setCockpitView(cockpitActive);

    if (cockpitActive) {
      // Assetto Corsa-style driver eye POV locked cleanly to chassis frame so wheel & dash never lag/clip
      this.playerRig.root.updateMatrixWorld(true);
      const targetSway = THREE.MathUtils.clamp(-this.playerSteerAngle * 0.095, -0.055, 0.055);
      const targetLookX = THREE.MathUtils.clamp(-this.playerSteerAngle * 3.8 + this.headingOffset * 2.2, -2.4, 2.4);
      this.headSwayX = THREE.MathUtils.damp(this.headSwayX, targetSway, 9, dt);
      this.headLookX = THREE.MathUtils.damp(this.headLookX, targetLookX, 7.5, dt);

      const eyeBaseX = this.playerRig.cockpitEyeBase?.x ?? 0;
      const eyeBaseY = this.playerRig.cockpitEyeBase?.y ?? 1.56;
      const eyeBaseZ = this.playerRig.cockpitEyeBase?.z ?? 0.22;
      const lookBaseX = this.playerRig.cockpitLookBase?.x ?? 0;
      const lookBaseY = this.playerRig.cockpitLookBase?.y ?? 1.24;
      const lookBaseZ = this.playerRig.cockpitLookBase?.z ?? -14.0;
      _cockpitEye.set(eyeBaseX + this.headSwayX, eyeBaseY, eyeBaseZ);
      const lookYaw = THREE.MathUtils.clamp(this.camOrbitYaw, -1.45, 1.45) * this.camOrbitBlend;
      const lookPitch = THREE.MathUtils.clamp(this.camOrbitPitch, -0.32, 0.42) * this.camOrbitBlend;
      const relLookZ = lookBaseZ - eyeBaseZ;
      const dist = Math.abs(relLookZ);
      _cockpitLook.set(
        lookBaseX + this.headLookX - Math.sin(lookYaw) * dist,
        eyeBaseY + (lookBaseY - eyeBaseY) - Math.sin(lookPitch) * dist * 0.55,
        eyeBaseZ + Math.cos(lookYaw) * relLookZ
      );
      this.playerRig.bodyGroup.localToWorld(_cockpitEye);
      this.playerRig.bodyGroup.localToWorld(_cockpitLook);

      let shakeX = 0;
      let shakeY = 0;
      if (this.shakeIntensity > 0.005) {
        shakeX = (Math.random() - 0.5) * this.shakeIntensity * 0.45;
        shakeY = (Math.random() - 0.5) * this.shakeIntensity * 0.35;
        this.shakeIntensity = THREE.MathUtils.damp(this.shakeIntensity, 0, 8, dt);
      } else if (this.isBoosting) {
        shakeX = (Math.random() - 0.5) * 0.018;
        shakeY = (Math.random() - 0.5) * 0.016;
      }

      this.camFov = THREE.MathUtils.damp(this.camFov, this.isBoosting ? 75 : 68, 5, dt);
      this.camRoll = THREE.MathUtils.damp(this.camRoll, -this.playerRoll * 0.62, 8, dt);
      this.camPos.copy(_cockpitEye);
      this.camLook.copy(_cockpitLook);

      this.camera.position.set(_cockpitEye.x + shakeX, _cockpitEye.y + shakeY, _cockpitEye.z);
      this.camera.lookAt(_cockpitLook);
      this.camera.rotation.z += this.camRoll;
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
      return;
    }

    const roadCurY = roadHeightAt(pz);
    const trackCurX = trackCenterX(pz);
    if (isTitle) {
      // Sweeping heroic three-quarter view showing buggy profile, roll cage, dust & canyon vista ahead
      const orbit = Math.sin(this.simTime * 0.25) * 2.2;
      _camTargetPos.set(px + 5.8 + orbit, py + 3.25, pz + 7.6);
      _camLookAt.set(px + (trackCenterX(pz - 12) - trackCurX) - 1.2, py + 1.65 + (roadHeightAt(pz - 12) - roadCurY) * 0.6, pz - 12);
      this.camFov = THREE.MathUtils.damp(this.camFov, 56, 4, dt);
      this.camRoll = THREE.MathUtils.damp(this.camRoll, 0, 6, dt);
    } else if (this.settings.cameraMode === 'hood') {
      const hoodY = this.settings.modelTier === 'high' ? 1.62 : 2.08;
      const aheadX = trackCenterX(pz - 26) - trackCurX;
      const aheadY = (roadHeightAt(pz - 26) - roadCurY) * 0.85;
      _camTargetPos.set(px + Math.sin(this.headingOffset) * 0.6, py + hoodY, pz - 0.15);
      _camLookAt.set(px + aheadX + Math.sin(this.headingOffset) * 24, py + (hoodY - 0.62) + aheadY, pz - 26);
      this.camFov = THREE.MathUtils.damp(this.camFov, this.isBoosting ? 84 : 74, 5, dt);
      this.camRoll = THREE.MathUtils.damp(this.camRoll, -this.playerRoll * 0.45, 7, dt);
    } else if (this.settings.cameraMode === 'close') {
      // Trail behind the buggy's heading angle & smoothly track sweeping canyon bends & dips
      const trailX = -Math.sin(this.headingOffset) * 2.8;
      const backX = trackCenterX(pz + 7.8) - trackCurX;
      const aheadX = trackCenterX(pz - 14) - trackCurX;
      const backY = (roadHeightAt(pz + 7.8) - roadCurY) * 0.5;
      const aheadY = (roadHeightAt(pz - 14) - roadCurY) * 0.72;
      _camTargetPos.set(px + backX + trailX, py + 3.6 + backY, pz + 7.8);
      _camLookAt.set(px + aheadX + Math.sin(this.headingOffset) * 5.2, py + 1.5 + aheadY, pz - 14);
      this.camFov = THREE.MathUtils.damp(this.camFov, this.isBoosting ? 78 : 66, 5, dt);
      this.camRoll = THREE.MathUtils.damp(this.camRoll, -this.headingOffset * 0.08, 6, dt);
    } else {
      // Wide dynamic chase cam following sweeping canyon bends & elevation swells
      const trailX = -Math.sin(this.headingOffset) * 4.2;
      const backX = trackCenterX(pz + 11.4) - trackCurX;
      const aheadX = trackCenterX(pz - 16) - trackCurX;
      const backY = (roadHeightAt(pz + 11.4) - roadCurY) * 0.5;
      const aheadY = (roadHeightAt(pz - 16) - roadCurY) * 0.72;
      _camTargetPos.set(px + backX + trailX, py + 4.9 + backY, pz + 11.4);
      _camLookAt.set(px + aheadX + Math.sin(this.headingOffset) * 7.2, py + 1.6 + aheadY, pz - 16);
      this.camFov = THREE.MathUtils.damp(this.camFov, this.isBoosting ? 76 : 62 + Math.min(8, (this.playerSpeed - 24) * 0.28), 5, dt);
      this.camRoll = THREE.MathUtils.damp(this.camRoll, -this.headingOffset * 0.075, 6, dt);
    }

    if (this.camOrbitBlend > 0.001) {
      const orbitRadius = this.settings.cameraMode === 'close' ? 8.4 : isTitle ? 9.6 : 11.4;
      const baseOrbitYaw = isTitle ? Math.atan2(5.8 + Math.sin(this.simTime * 0.25) * 2.2, 7.6) : 0;
      const baseOrbitPitch = this.settings.cameraMode === 'close' ? 0.26 : isTitle ? 0.22 : 0.3;
      const yawTotal = baseOrbitYaw + this.camOrbitYaw;
      const pitchTotal = THREE.MathUtils.clamp(baseOrbitPitch + this.camOrbitPitch, 0.05, 0.78);
      const horiz = Math.cos(pitchTotal) * orbitRadius;
      _orbitPivot.set(px, py + 1.25, pz);
      _orbitPos.set(
        px + Math.sin(yawTotal) * horiz,
        py + 1.25 + Math.sin(pitchTotal) * orbitRadius,
        pz + Math.cos(yawTotal) * horiz
      );
      const terrainFloor = groundHeightAt(_orbitPos.x, _orbitPos.z) + 0.85;
      if (_orbitPos.y < terrainFloor) _orbitPos.y = terrainFloor;

      _camTargetPos.lerp(_orbitPos, this.camOrbitBlend);
      _camLookAt.lerp(_orbitPivot, this.camOrbitBlend);
      this.camRoll *= 1 - this.camOrbitBlend;
    }

    const baseDampX = this.settings.cameraMode === 'hood' && !isTitle ? 26 : 5.8;
    const dampX = THREE.MathUtils.lerp(baseDampX, 26, this.camOrbitBlend);
    const dampY = THREE.MathUtils.lerp(8.5, 24, this.camOrbitBlend);
    const dampZ = THREE.MathUtils.lerp(18, 28, this.camOrbitBlend);
    const dampLook = THREE.MathUtils.lerp(8.5, 26, this.camOrbitBlend);

    this.camPos.x = THREE.MathUtils.damp(this.camPos.x, _camTargetPos.x, dampX, dt);
    this.camPos.y = THREE.MathUtils.damp(this.camPos.y, _camTargetPos.y, dampY, dt);
    this.camPos.z = THREE.MathUtils.damp(this.camPos.z, _camTargetPos.z, dampZ, dt);

    this.camLook.x = THREE.MathUtils.damp(this.camLook.x, _camLookAt.x, dampLook, dt);
    this.camLook.y = THREE.MathUtils.damp(this.camLook.y, _camLookAt.y, dampLook, dt);
    this.camLook.z = THREE.MathUtils.damp(this.camLook.z, _camLookAt.z, dampZ, dt);

    // Subtle impact / boost screen shake
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeIntensity > 0.005) {
      shakeX = (Math.random() - 0.5) * this.shakeIntensity;
      shakeY = (Math.random() - 0.5) * this.shakeIntensity * 0.8;
      this.shakeIntensity = THREE.MathUtils.damp(this.shakeIntensity, 0, 8, dt);
    } else if (this.isBoosting && !isTitle) {
      shakeX = (Math.random() - 0.5) * 0.09;
      shakeY = (Math.random() - 0.5) * 0.07;
    }

    this.camera.position.set(this.camPos.x + shakeX, this.camPos.y + shakeY, this.camPos.z);
    this.camera.lookAt(this.camLook);
    this.camera.rotation.z += this.camRoll;
    this.camera.fov = this.camFov;
    this.camera.updateProjectionMatrix();
  }

  private emitHud(): void {
    this.callbacks.onHudUpdate({
      phase: this.phase,
      distance: Math.floor(this.distance),
      bestDistance: Math.max(this.bestDistance, Math.floor(this.distance)),
      score: Math.floor(this.score),
      bestScore: Math.max(this.bestScore, Math.floor(this.score)),
      speedKmh: Math.round(this.playerSpeed * 3.6),
      maxSpeedKmh: Math.round(this.topSpeed * 3.6),
      nitro: Math.round(this.nitro),
      unlimitedNitro: this.settings.unlimitedNitro,
      isBoosting: this.isBoosting,
      isHandbraking: this.keys.handbrake && !this.isAirborne,
      integrity: this.integrity,
      maxIntegrity: this.maxIntegrity,
      combo: this.combo,
      comboTimer: this.comboTimer,
      overtakes: this.overtakes,
      airTime: Number(this.totalAirTime.toFixed(1)),
      isAirborne: this.isAirborne,
      callout: this.currentCallout,
      elapsedTime: this.elapsedRunTime,
      cameraMode: this.settings.cameraMode,
      muted: this.settings.muted,
      webglError: this.webglError,
    });
  }

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick());
    } else {
      this.frameId = requestAnimationFrame(() => this.tick());
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(cb, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = window.setTimeout(cb, 80);
    }
  }

  private updateWaterWakes(): void {
    const wakes = waterUniforms.wakes.value;
    if (this.settings.removeWaterPuddles) {
      for (let i = 0; i < MAX_WATER_WAKES; i++) wakes[i].set(0, 0, 0, 0);
      return;
    }
    let slot = 0;

    const pWater = waterBasinAt(this.playerZ);
    if (!this.isAirborne && pWater.active && pWater.surfaceY - this.playerY > 0.02 && slot < MAX_WATER_WAKES) {
      const strength = THREE.MathUtils.clamp((pWater.surfaceY - this.playerY) / 0.24, 0.2, 1.0) *
        THREE.MathUtils.clamp(this.playerSpeed / 24, 0.35, 1.25);
      wakes[slot].set(this.playerWorldX, this.playerZ, this.playerSpeed, strength);
      slot++;
    }

    for (let i = 0; i < this.rivals.length && slot < MAX_WATER_WAKES; i++) {
      const rv = this.rivals[i];
      if (rv.isAirborne) continue;
      const rw = waterBasinAt(rv.z);
      if (rw.active && rw.surfaceY - rv.y > 0.02) {
        const wx = trackCenterX(rv.z) + rv.offsetX;
        const strength = THREE.MathUtils.clamp((rw.surfaceY - rv.y) / 0.24, 0.2, 1.0) *
          THREE.MathUtils.clamp(rv.speed / 24, 0.35, 1.2);
        wakes[slot].set(wx, rv.z, rv.speed, strength);
        slot++;
      }
    }

    while (slot < MAX_WATER_WAKES) {
      wakes[slot].set(0, 0, 0, 0);
      slot++;
    }
  }

  private renderWaterPlanarReflection(): void {
    if (!this.settings.betterReflections || this.settings.removeWaterPuddles || !this.reflectionRT) {
      waterUniforms.hasReflection.value = 0;
      return;
    }

    const planeY = this.world.getNearestWaterSurfaceY(this.camera.position.z);
    if (planeY === null || this.camera.position.y <= planeY - 0.04) {
      waterUniforms.hasReflection.value = 0;
      return;
    }

    this.camera.updateMatrixWorld();
    const camPos = this.camera.position;
    _reflOrigin.set(camPos.x, planeY, camPos.z);

    _reflView.subVectors(_reflOrigin, camPos);
    _reflView.reflect(_reflNormal).negate().add(_reflOrigin);

    _reflRotMat.extractRotation(this.camera.matrixWorld);
    _reflForward.set(0, 0, -1).applyMatrix4(_reflRotMat).add(camPos);
    _reflTarget.subVectors(_reflOrigin, _reflForward);
    _reflTarget.reflect(_reflNormal).negate().add(_reflOrigin);

    _reflUp.set(0, 1, 0).applyMatrix4(_reflRotMat).reflect(_reflNormal);

    this.reflectionCamera.fov = this.camera.fov;
    this.reflectionCamera.aspect = this.camera.aspect;
    this.reflectionCamera.near = this.camera.near;
    this.reflectionCamera.far = this.camera.far;
    this.reflectionCamera.position.copy(_reflView);
    this.reflectionCamera.up.copy(_reflUp);
    this.reflectionCamera.lookAt(_reflTarget);
    this.reflectionCamera.updateMatrixWorld(true);
    this.reflectionCamera.projectionMatrix.copy(this.camera.projectionMatrix);
    this.reflectionCamera.projectionMatrix.elements[8] *= -1;
    this.reflectionCamera.projectionMatrix.elements[12] *= -1;

    // Oblique near-plane clipping (Lengyel) clips submerged riverbed geometry below planeY cleanly
    _reflPlane.setFromNormalAndCoplanarPoint(_reflNormal, _reflOrigin);
    _reflPlane.applyMatrix4(this.reflectionCamera.matrixWorldInverse);
    _reflClipPlane.set(_reflPlane.normal.x, _reflPlane.normal.y, _reflPlane.normal.z, _reflPlane.constant);
    const proj = this.reflectionCamera.projectionMatrix;
    _reflQ.x = (Math.sign(_reflClipPlane.x) + proj.elements[8]) / proj.elements[0];
    _reflQ.y = (Math.sign(_reflClipPlane.y) + proj.elements[9]) / proj.elements[5];
    _reflQ.z = -1.0;
    _reflQ.w = (1.0 + proj.elements[10]) / proj.elements[14];
    _reflClipPlane.multiplyScalar(2.0 / _reflClipPlane.dot(_reflQ));
    proj.elements[2] = _reflClipPlane.x;
    proj.elements[6] = _reflClipPlane.y;
    proj.elements[10] = _reflClipPlane.z + 1.0 - 0.002;
    proj.elements[14] = _reflClipPlane.w;

    waterUniforms.reflectionMatrix.value
      .copy(_reflBiasMat)
      .multiply(this.reflectionCamera.projectionMatrix)
      .multiply(this.reflectionCamera.matrixWorldInverse);
    waterUniforms.tReflection.value = this.reflectionRT.texture;
    waterUniforms.hasReflection.value = 1;
    waterUniforms.planeY.value = planeY;

    this.world.setWaterVisible(false);
    this.skyMesh.position.copy(this.reflectionCamera.position);
    const prevTarget = this.renderer.getRenderTarget();
    const prevShadowAuto = this.renderer.shadowMap.autoUpdate;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.setRenderTarget(this.reflectionRT);
    this.renderer.state.buffers.depth.setMask(true);
    if (this.renderer.autoClear === false) this.renderer.clear();
    this.renderer.render(this.scene, this.reflectionCamera);
    this.renderer.shadowMap.autoUpdate = prevShadowAuto;
    this.renderer.setRenderTarget(prevTarget);
    this.skyMesh.position.copy(this.camera.position);
    this.world.setWaterVisible(true);
  }

  private tick(): void {
    if (this.disposed) return;
    const now = performance.now();
    const rawDt = (now - this.lastFrameMs) / 1000;
    this.lastFrameMs = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));

    this.stepSimulation(dt);
    this.updateWaterWakes();
    this.renderWaterPlanarReflection();

    if (this.motionBlurPass) {
      const speedBlur = THREE.MathUtils.clamp((this.playerSpeed - 30) / 38, 0, 1);
      const boostBonus = this.isBoosting ? 0.55 : 0;
      const targetBlur =
        this.settings.motionBlur && this.phase === 'playing'
          ? THREE.MathUtils.clamp(speedBlur * 0.58 + boostBonus, 0, 1)
          : 0;
      this.motionBlurStrength = THREE.MathUtils.damp(this.motionBlurStrength, targetBlur, 7.0, dt);
      this.motionBlurPass.uniforms.uIntensity.value = this.motionBlurStrength;
    }
    if (this.dofPass) {
      this.dofPass.uniforms.uAspect.value = this.camera.aspect || 1.777;
      this.dofPass.uniforms.uStrength.value = this.phase === 'title' ? this.cutsceneDofStrength : 0.0;
    }

    if (this.composer && !this.isSoftwareGl) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    this.scheduleNextFrame();
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('pointermove', this.boundPointerMove);
    window.removeEventListener('pointerup', this.boundPointerUp);
    window.removeEventListener('pointercancel', this.boundPointerUp);
    document.removeEventListener('visibilitychange', this.boundVisibility);
    this.resizeObserver?.disconnect();
    this.audio.dispose();

    if (this.renderer) {
      this.renderer.domElement.removeEventListener('pointerdown', this.boundPointerDown);
      this.renderer.domElement.removeEventListener('webglcontextlost', this.boundContextLost);
      this.renderer.domElement.removeEventListener('webglcontextrestored', this.boundContextRestored);
    }

    this.clearDynamicEntities();
    this.clearRemotePlayers();
    this.playerRig?.dispose();
    for (const rv of this.rivals) rv.rig.dispose();
    this.world?.dispose();
    this.textures?.dispose();

    this.sharedBoulderGeo?.dispose();
    this.sharedBoulderMat?.dispose();
    this.sharedShadowGeo?.dispose();
    this.sharedShadowMat?.dispose();
    this.sharedRampGeo?.dispose();
    this.sharedRampDeckGeo?.dispose();
    this.sharedRampSlatGeo?.dispose();
    this.sharedRampRailGeo?.dispose();
    this.sharedRampPoleGeo?.dispose();
    this.sharedRampFlagGeo?.dispose();
    this.sharedRampBaseGeo?.dispose();
    this.sharedRampMat?.dispose();
    this.sharedRampSideMat?.dispose();
    this.sharedRampSlatMat?.dispose();
    this.sharedRampRailMat?.dispose();
    this.sharedRampPoleMat?.dispose();
    this.sharedRampFlagMat?.dispose();
    this.sharedBoostGeo?.dispose();
    this.sharedBoostMat?.dispose();
    this.sharedSmokeGeo?.dispose();
    for (const d of this.dustPool) {
      d.mat.dispose();
    }
    this.sharedNitroBodyGeo?.dispose();
    this.sharedNitroBodyMat?.dispose();
    this.sharedNitroRingGeo?.dispose();
    this.sharedNitroRingMat?.dispose();
    this.sharedCoinGeo?.dispose();
    this.sharedCoinCoreGeo?.dispose();
    this.sharedCoinMat?.dispose();
    this.sharedHeartGeo?.dispose();
    this.sharedHeartMat?.dispose();
    this.sharedHeartRingGeo?.dispose();
    this.sharedHeartRingMat?.dispose();
    this.sharedDebrisGeo?.dispose();
    this.sharedDebrisMat?.dispose();
    this.sharedSparkGeo?.dispose();
    this.sharedSparkMat?.dispose();

    if (this.skyMesh) {
      this.skyMesh.geometry.dispose();
      (this.skyMesh.material as THREE.Material).dispose();
    }
    if (this.farGround) {
      this.farGround.geometry.dispose();
      const mat = this.farGround.material as THREE.MeshStandardMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    if (this.horizonGroup) {
      const disposedGeos = new Set<THREE.BufferGeometry>();
      const disposedMats = new Set<THREE.Material>();
      this.horizonGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (!disposedGeos.has(obj.geometry)) {
            disposedGeos.add(obj.geometry);
            obj.geometry.dispose();
          }
          const mat = obj.material as THREE.Material;
          if (!disposedMats.has(mat)) {
            disposedMats.add(mat);
            mat.dispose();
          }
        }
      });
    }
    if (this.sunGroup) {
      this.sunGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          (obj.material as THREE.Material).dispose();
        }
      });
    }

    if (this.csm) {
      this.csm.remove();
      this.csm.dispose();
      this.csm = null;
    }

    if (this.reflectionRT) {
      this.reflectionRT.dispose();
      this.reflectionRT = null;
    }
    waterUniforms.tReflection.value = null;
    waterUniforms.tSky.value = null;
    waterUniforms.hasReflection.value = 0;

    if (this.bloomPass) {
      this.bloomPass.dispose();
      this.bloomPass = null;
    }
    if (this.motionBlurPass) {
      this.motionBlurPass.dispose();
      this.motionBlurPass = null;
    }
    if (this.dofPass) {
      this.dofPass.dispose();
      this.dofPass = null;
    }
    if (this.composer) {
      this.composer.dispose();
      this.composer = null;
    }

    this.renderer?.dispose();
  }
}
