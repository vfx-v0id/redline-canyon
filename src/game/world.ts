import * as THREE from 'three';
import { fbm2D, ridgedFbm2D } from './noise';
import type { ProceduralTextureSet } from './textures';
import {
  applyBedCaustics,
  applyFresnelRim,
  applySubsurfaceScattering,
  applyWaterSurface,
  createAnimatedFireMaterial,
} from './sss';

export const ROAD_HALF_WIDTH = 22.0; // Wide Fury Road corridor = 44 units
export const CHUNK_LENGTH = 64;
export const CHUNK_COUNT = 10;

// Repeating 560m highway scenic cycle (Gas Station clearing -> Turn + Bottomless Cliff -> Water Wash -> Canyons)
const CYCLE_LEN = 560;
const CYCLE_PHASE_FREQ = (Math.PI * 2) / CYCLE_LEN;

export interface WaterBasinInfo {
  active: boolean;
  centerZ: number;
  surfaceY: number;
  depthAtRoad: number;
  dipWeight: number;
}

export interface RoadsideZoneInfo {
  flatWeight: number;
  flatSide: number;
  flatCenterZ: number;
  cliffWeight: number;
  cliffSide: number;
  cliffCenterZ: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function hashCell(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

// Smooth sweeping desert canyon turns (noticeable bends aligned with cliff overlooks)
export function trackCenterX(z: number): number {
  return (
    Math.sin(-z * CYCLE_PHASE_FREQ) * 32.0 +
    Math.sin(-z * (CYCLE_PHASE_FREQ * 0.5) + 0.85) * 24.0 +
    Math.cos(z * 0.017 - 0.5) * 7.0
  );
}

export function trackSlopeX(z: number): number {
  return (
    -Math.cos(-z * CYCLE_PHASE_FREQ) * 32.0 * CYCLE_PHASE_FREQ -
    Math.cos(-z * (CYCLE_PHASE_FREQ * 0.5) + 0.85) * 24.0 * (CYCLE_PHASE_FREQ * 0.5) -
    Math.sin(z * 0.017 - 0.5) * 7.0 * 0.017
  );
}

function baseHillsAt(z: number): number {
  // Rolling desert elevation swells up and down across the canyon
  return (
    Math.sin(z * 0.0085) * 3.8 +
    Math.cos(z * 0.019) * 1.45 +
    Math.sin(z * 0.048) * 0.14
  );
}

/**
 * Shallow flooded desert arroyo/wash where the road dips down and wheel-deep water (~0.27m) pools.
 * Water reaches only the lower ~half of the bottom half of the car wheels without submerging vehicles.
 */
export function waterBasinAt(z: number): WaterBasinInfo {
  const offset = 415;
  const halfLen = 50;
  if (z > -(offset - halfLen)) {
    return { active: false, centerZ: -offset, surfaceY: 0, depthAtRoad: 0, dipWeight: 0 };
  }
  const u = -z - offset;
  const cycleIdx = Math.max(0, Math.round(u / CYCLE_LEN));
  const centerZ = -(offset + cycleIdx * CYCLE_LEN);
  const dist = Math.abs(z - centerZ);
  if (dist >= halfLen) {
    return { active: false, centerZ, surfaceY: 0, depthAtRoad: 0, dipWeight: 0 };
  }

  const t = 1 - dist / halfLen;
  const dipWeight = 0.5 - 0.5 * Math.cos(t * Math.PI);
  const basinFloorY = baseHillsAt(centerZ) - 3.6;
  const surfaceY = basinFloorY + 0.27;
  const roadY = roadHeightAt(z);
  const depthAtRoad = Math.max(0, surfaceY - roadY);

  return {
    active: dist < halfLen * 0.72,
    centerZ,
    surfaceY,
    depthAtRoad,
    dipWeight,
  };
}

// Highway vertical profile: rolling hills + smooth dip basins for shallow desert water washes
export function roadHeightAt(z: number): number {
  const hills = baseHillsAt(z);
  const offset = 415;
  const halfLen = 50;
  if (z > -(offset - halfLen)) return hills;

  const u = -z - offset;
  const cycleIdx = Math.max(0, Math.round(u / CYCLE_LEN));
  const centerZ = -(offset + cycleIdx * CYCLE_LEN);
  const dist = Math.abs(z - centerZ);
  if (dist >= halfLen) return hills;

  const t = 1 - dist / halfLen;
  const dipWeight = 0.5 - 0.5 * Math.cos(t * Math.PI);
  const basinFloorY = baseHillsAt(centerZ) - 3.6;
  const dipped = hills - 3.6 * dipWeight;
  return THREE.MathUtils.lerp(dipped, basinFloorY, Math.pow(dipWeight, 0.72));
}

/**
 * Deterministic roadside zone profile along Z:
 * - Gas station clearing: open flat sandy desert apron on one side beyond barrier
 * - Cliff overlook: after a sweeping turn, outside bank drops sharply into a misty bottomless pit
 */
export function getRoadsideZones(z: number): RoadsideZoneInfo {
  let flatWeight = 0;
  let flatSide = 1;
  let flatCenterZ = -165;

  const gasOffset = 165;
  const gasHalf = 58;
  if (z < -(gasOffset - gasHalf)) {
    const u = -z - gasOffset;
    const cycleIdx = Math.max(0, Math.round(u / CYCLE_LEN));
    flatCenterZ = -(gasOffset + cycleIdx * CYCLE_LEN);
    flatSide = cycleIdx % 2 === 0 ? 1 : -1;
    const d = Math.abs(z - flatCenterZ);
    if (d < gasHalf) {
      flatWeight = smoothstep(gasHalf, gasHalf - 20, d);
    }
  }

  let cliffWeight = 0;
  let cliffSide = -1;
  let cliffCenterZ = -290;

  const cliffOffset = 290;
  const cliffHalf = 62;
  if (z < -(cliffOffset - cliffHalf)) {
    const u = -z - cliffOffset;
    const cycleIdx = Math.max(0, Math.round(u / CYCLE_LEN));
    cliffCenterZ = -(cliffOffset + cycleIdx * CYCLE_LEN);
    // Place cliff on the outside of the turn right ahead of the driver's line of sight
    cliffSide = trackSlopeX(cliffCenterZ) < 0 ? -1 : 1;
    const d = Math.abs(z - cliffCenterZ);
    if (d < cliffHalf) {
      cliffWeight = smoothstep(cliffHalf, cliffHalf - 20, d);
    }
  }

  return {
    flatWeight,
    flatSide,
    flatCenterZ,
    cliffWeight,
    cliffSide,
    cliffCenterZ,
  };
}

/**
 * Deterministic potholes and eroded crevices across the sandy road surface (outside water pools).
 */
export function roadDetailAt(
  lateral: number,
  worldZ: number
): { depth: number; potholeMask: number; creviceMask: number } {
  if (worldZ > -45 || Math.abs(lateral) > ROAD_HALF_WIDTH - 1.8) {
    return { depth: 0, potholeMask: 0, creviceMask: 0 };
  }
  const water = waterBasinAt(worldZ);
  if (water.dipWeight > 0.25) {
    return { depth: 0, potholeMask: 0, creviceMask: 0 };
  }

  let depth = 0;
  let potholeMask = 0;
  let creviceMask = 0;

  // Potholes every ~20m (primary + secondary smaller crater for rich rally road texture)
  const pCell = Math.floor(worldZ / 20);
  if (hashCell(pCell * 3.17) > 0.18) {
    const pz = pCell * 20 + 4 + hashCell(pCell * 7.31) * 12;
    const pLat = (hashCell(pCell * 11.9) - 0.5) * (ROAD_HALF_WIDTH * 1.52);
    const pr = 1.9 + hashCell(pCell * 19.3) * 1.35;
    const pd = Math.hypot(lateral - pLat, worldZ - pz);
    if (pd < pr) {
      const m = Math.pow(1 - (pd / pr) * (pd / pr), 2);
      depth += 0.34 * m;
      potholeMask = Math.max(potholeMask, m);
    }
  }
  if (hashCell(pCell * 5.83 + 27.1) > 0.42) {
    const pz2 = pCell * 20 + 10 + hashCell(pCell * 9.71) * 8;
    const pLat2 = (hashCell(pCell * 15.1 + 4.2) - 0.5) * (ROAD_HALF_WIDTH * 1.48);
    const pr2 = 1.25 + hashCell(pCell * 23.7) * 0.85;
    const pd2 = Math.hypot(lateral - pLat2, worldZ - pz2);
    if (pd2 < pr2) {
      const m2 = Math.pow(1 - (pd2 / pr2) * (pd2 / pr2), 2);
      depth += 0.25 * m2;
      potholeMask = Math.max(potholeMask, m2 * 0.92);
    }
  }

  // Transverse desert crevices every ~54m
  const cCell = Math.floor(worldZ / 54);
  if (hashCell(cCell * 5.41 + 91) > 0.42) {
    const cz = cCell * 54 + 14 + hashCell(cCell * 13.7) * 26;
    const cSide = hashCell(cCell * 17.1) > 0.5 ? 1 : -1;
    const cStart = cSide > 0 ? 1.5 : -ROAD_HALF_WIDTH + 2.2;
    const cEnd = cSide > 0 ? ROAD_HALF_WIDTH - 2.2 : -1.5;
    if (lateral >= cStart && lateral <= cEnd) {
      const skew = (hashCell(cCell * 23.3) - 0.5) * 0.34;
      const jag = Math.sin(lateral * 0.85 + cCell) * 0.45;
      const distLine = Math.abs(worldZ - (cz + lateral * skew + jag));
      const halfW = 1.05;
      if (distLine < halfW) {
        const cm = Math.pow(1 - distLine / halfW, 1.5);
        depth += 0.31 * cm;
        creviceMask = cm;
      }
    }
  }

  return { depth, potholeMask, creviceMask };
}

export function groundHeightAt(worldX: number, worldZ: number): number {
  const cx = trackCenterX(worldZ);
  const lateral = worldX - cx;
  const dx = Math.abs(lateral);
  const side = lateral >= 0 ? 1 : -1;
  const baseH = roadHeightAt(worldZ);

  if (dx <= ROAD_HALF_WIDTH) {
    const rutInner = Math.exp(-Math.pow((dx - 6.2) / 2.2, 2)) * -0.09;
    const rutOuter = Math.exp(-Math.pow((dx - 13.8) / 2.4, 2)) * -0.08;
    const centerCrown = Math.exp(-Math.pow(dx / 4.2, 2)) * 0.08;
    const detail = roadDetailAt(lateral, worldZ);
    return baseH + rutInner + rutOuter + centerCrown - detail.depth;
  }

  const edge = dx - ROAD_HALF_WIDTH;
  const zones = getRoadsideZones(worldZ);
  const sideFlat = side === zones.flatSide ? zones.flatWeight : 0;
  const sideCliff = side === zones.cliffSide ? zones.cliffWeight : 0;

  let canyonY: number;
  if (edge < 5.0) {
    const t = edge / 5.0;
    canyonY = baseH + t * t * 2.6;
  } else {
    const wallT = edge - 5.0;
    const rise = Math.tanh(wallT / 13.0) * 16.5;
    const terrace = Math.sin(Math.min(wallT, 20) * 0.35) * 0.9;
    canyonY = baseH + 2.6 + rise + terrace;
  }

  if (sideFlat > 0.001) {
    const flatY = baseH + 0.35;
    canyonY = THREE.MathUtils.lerp(canyonY, flatY, sideFlat);
  }
  if (sideCliff > 0.001) {
    const cliffDrop = edge < 2.2 ? (edge / 2.2) * 0.35 : 0.35 - 58.0 * (1 - Math.exp(-(edge - 2.2) / 9.0));
    const cliffY = baseH + cliffDrop;
    canyonY = THREE.MathUtils.lerp(canyonY, cliffY, sideCliff);
  }
  return canyonY;
}

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function createGasSignTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#3c1e10';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#d97706';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 496, 112);

  ctx.fillStyle = '#fef3c7';
  ctx.font = 'bold 54px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('CANYON GAS & STORE', 256, 66);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Sculpted terraced sedimentary canyon mesa with vertical basalt flutes & strata vertex colors
function buildMesaGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(11, 20, 44, 28, 14);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const cols = new Float32Array(pos.count * 3);
  const cBase = new THREE.Color('#8f4024');
  const cBand = new THREE.Color('#c9703c');
  const cDark = new THREE.Color('#662917');
  const cTop = new THREE.Color('#d98d56');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const ny = (y + 22) / 44;

    if (r > 0.2) {
      const ang = Math.atan2(z, x);
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const warp = fbm2D(ca * 2.2 + 5, sa * 2.2 + ny * 2.6, 3, 41);
      const ridge = ridgedFbm2D(ca * 2.8 - ny * 0.9, sa * 2.8 + ny * 2.1, 3, 89);
      const strataStep = Math.sin((ny + warp * 0.08) * Math.PI * 7.5) * 0.048;
      const talus = ny < 0.26 ? Math.pow(1 - ny / 0.26, 1.8) * 0.24 : 0;
      const scale = 1 + warp * 0.14 + (ridge - 0.5) * 0.16 + strataStep + talus;
      x *= scale;
      z *= scale;
      pos.setXYZ(i, x, y, z);
    }

    const colorWarp = fbm2D(x * 0.09, z * 0.09 + ny * 3.5, 2, 131);
    const strata = Math.sin((ny + colorWarp * 0.07) * 19.0) * 0.5 + 0.5;
    if (ny > 0.92) {
      tmp.copy(cTop);
    } else if (strata < 0.35) {
      tmp.copy(cDark).lerp(cBase, strata / 0.35);
    } else {
      tmp.copy(cBase).lerp(cBand, (strata - 0.35) / 0.65);
    }
    cols[i * 3] = tmp.r;
    cols[i * 3 + 1] = tmp.g;
    cols[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  return geo;
}

// Sculpted eroded sandstone hoodoo spire with fluted ribs & pinched neck caprock
function buildSpireGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(2.6, 9.5, 36, 22, 14);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const cols = new Float32Array(pos.count * 3);
  const cBase = new THREE.Color('#8c3c21');
  const cBand = new THREE.Color('#cc723e');
  const cDark = new THREE.Color('#5d2515');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const ny = (y + 18) / 36;

    if (r > 0.15) {
      const ang = Math.atan2(z, x);
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const pinch = 1 - Math.exp(-Math.pow((ny - 0.72) / 0.13, 2)) * 0.28;
      const capFlare = ny > 0.78 && ny < 0.94 ? 1.24 : 1.0;
      const noise = fbm2D(ca * 2.4 + 3.1, sa * 2.4 + ny * 3.4, 3, 59);
      const ridge = ridgedFbm2D(ca * 3.0, sa * 3.0 + ny * 2.5, 3, 97);
      const ledges = Math.sin((ny + noise * 0.06) * Math.PI * 8.0) * 0.06;
      const scale = pinch * capFlare * (1 + noise * 0.15 + (ridge - 0.5) * 0.14 + ledges);
      x *= scale;
      z *= scale;
      pos.setXYZ(i, x, y, z);
    }

    const strata = Math.sin(ny * 22.0 + fbm2D(x * 0.12, z * 0.12, 2, 163) * 1.4) * 0.5 + 0.5;
    tmp.copy(strata < 0.4 ? cDark : cBase).lerp(cBand, strata);
    cols[i * 3] = tmp.r;
    cols[i * 3 + 1] = tmp.g;
    cols[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  return geo;
}

// Wind-carved sandstone arch with multi-octave procedural erosion displacement
function buildArchGeometry(): THREE.BufferGeometry {
  const geo = new THREE.TorusGeometry(34, 4.8, 14, 36, Math.PI);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n1 = fbm2D(x * 0.08 + y * 0.05, z * 0.09 + y * 0.04, 3, 193);
    const n2 = ridgedFbm2D(x * 0.14 - z * 0.06, y * 0.12 + z * 0.09, 3, 227) - 0.5;
    pos.setXYZ(
      i,
      x + (n1 * 1.1 + n2 * 0.85),
      y + (n1 * 1.25 + n2 * 0.7),
      z + (n1 * 0.95 + n2 * 0.8)
    );
  }
  geo.computeVertexNormals();
  return geo;
}

// Vertically ribbed saguaro cactus trunk/arm geometry
function buildRibbedCactusGeo(rTop: number, rBot: number, height: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(rTop, rBot, height, 18, 6);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r > 0.05) {
      const ang = Math.atan2(z, x);
      const rib = 1 + Math.cos(ang * 9) * 0.14;
      const ny = (y + height * 0.5) / height;
      const cap = ny > 0.92 ? 1 - (ny - 0.92) * 3.5 : 1;
      pos.setXYZ(i, x * rib * cap, y, z * rib * cap);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

// Corrugated 55-gallon wasteland oil barrel with rolled rims & twin reinforcement ribs
function buildOilBarrelGeo(): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.7, 0.0),
    new THREE.Vector2(0.74, 0.06),
    new THREE.Vector2(0.68, 0.12),
    new THREE.Vector2(0.68, 0.56),
    new THREE.Vector2(0.75, 0.61),
    new THREE.Vector2(0.68, 0.66),
    new THREE.Vector2(0.68, 1.2),
    new THREE.Vector2(0.75, 1.25),
    new THREE.Vector2(0.68, 1.3),
    new THREE.Vector2(0.68, 1.74),
    new THREE.Vector2(0.74, 1.8),
    new THREE.Vector2(0.69, 1.85),
    new THREE.Vector2(0.58, 1.85),
    new THREE.Vector2(0.56, 1.75),
    new THREE.Vector2(0.0, 1.75),
  ];
  const geo = new THREE.LatheGeometry(pts, 16);
  geo.translate(0, -0.92, 0);
  geo.computeVertexNormals();
  return geo;
}

export interface CanyonChunk {
  group: THREE.Group;
  startZ: number;
  waterMesh: THREE.Mesh | null;
  waterSurfaceY: number | null;
}

export class CanyonWorld {
  public readonly group = new THREE.Group();
  public readonly chunks: CanyonChunk[] = [];
  private waterPuddlesEnabled = true;
  private readonly textures: ProceduralTextureSet;
  private readonly sandMat: THREE.MeshStandardMaterial;
  private readonly mesaMat: THREE.MeshStandardMaterial;
  private readonly rockMat: THREE.MeshStandardMaterial;
  private readonly woodMat: THREE.MeshStandardMaterial;
  private readonly cactusMat: THREE.MeshStandardMaterial;
  private readonly scrubMat: THREE.MeshStandardMaterial;
  private readonly signYellowMat: THREE.MeshStandardMaterial;
  private readonly bannerMat: THREE.MeshStandardMaterial;
  private readonly bannerAltMat: THREE.MeshStandardMaterial;
  private readonly rustMetalMat: THREE.MeshStandardMaterial;
  private readonly barrelMat: THREE.MeshStandardMaterial;
  private readonly fireMat: THREE.ShaderMaterial;

  // Map variation materials (water washes, gas station & store, roadside guardrails, cliff mist)
  private readonly waterNormalTex: THREE.CanvasTexture;
  private readonly waterMat: THREE.MeshStandardMaterial;
  private readonly gasSignTex: THREE.CanvasTexture;
  private readonly gasStuccoMat: THREE.MeshStandardMaterial;
  private readonly gasRoofMat: THREE.MeshStandardMaterial;
  private readonly gasPadMat: THREE.MeshStandardMaterial;
  private readonly gasWindowMat: THREE.MeshStandardMaterial;
  private readonly gasPumpMat: THREE.MeshStandardMaterial;
  private readonly gasSignMat: THREE.MeshStandardMaterial;
  private readonly guardrailMat: THREE.MeshStandardMaterial;
  private readonly cliffMistMat: THREE.MeshBasicMaterial;

  // Shared procedural geometries for canyon dressing
  private readonly mesaGeo: THREE.BufferGeometry;
  private readonly spireGeo: THREE.BufferGeometry;
  private readonly archGeo: THREE.BufferGeometry;
  private readonly bushGeo: THREE.DodecahedronGeometry;
  private readonly pebbleGeo: THREE.DodecahedronGeometry;
  private readonly cactusTrunkGeo: THREE.BufferGeometry;
  private readonly cactusArmGeo: THREE.BufferGeometry;
  private readonly barrelGeo: THREE.LatheGeometry;
  private readonly fireCardGeo: THREE.PlaneGeometry;
  private readonly gatePostGeo: THREE.CylinderGeometry;
  private readonly gateStrutGeo: THREE.CylinderGeometry;
  private readonly gateFootingGeo: THREE.BoxGeometry;
  private readonly gateBeamGeo: THREE.BoxGeometry;
  private readonly gateStripeGeo: THREE.BoxGeometry;
  private readonly stakeGeo: THREE.BoxGeometry;
  private readonly signBoardGeo: THREE.BoxGeometry;

  // Shared geometries for gas station, barrier & cliff mist
  private readonly guardPostGeo: THREE.BoxGeometry;
  private readonly guardRailGeo: THREE.BoxGeometry;
  private readonly gasPadGeo: THREE.BoxGeometry;
  private readonly gasPillarGeo: THREE.CylinderGeometry;
  private readonly gasCanopyGeo: THREE.BoxGeometry;
  private readonly gasSignGeo: THREE.BoxGeometry;
  private readonly gasPumpGeo: THREE.BoxGeometry;
  private readonly gasStoreGeo: THREE.BoxGeometry;
  private readonly gasStoreRoofGeo: THREE.BoxGeometry;
  private readonly gasAwningGeo: THREE.BoxGeometry;
  private readonly gasWindowGeo: THREE.BoxGeometry;
  private readonly cliffMistGeo: THREE.PlaneGeometry;

  private readonly WIDTH_SEGS = 68;
  private readonly LENGTH_SEGS = 32;
  private readonly HALF_SPAN = 96;

  constructor(textures: ProceduralTextureSet) {
    this.textures = textures;

    this.textures.sandMap.repeat.set(1, 1);
    this.textures.sandNormal.repeat.set(1, 1);
    this.textures.sandRoughness.repeat.set(1, 1);

    this.sandMat = applyBedCaustics(
      applyFresnelRim(
        new THREE.MeshStandardMaterial({
          map: this.textures.sandMap,
          normalMap: this.textures.sandNormal,
          normalScale: new THREE.Vector2(1.85, 1.85),
          roughnessMap: this.textures.sandRoughness,
          roughness: 1.0,
          metalness: 0.02,
          envMapIntensity: 0.01,
          vertexColors: true,
          side: THREE.DoubleSide,
        }),
        { color: '#ffc97d', intensity: 0.52, power: 3.4, cliffOnly: true }
      )
    );
    applySubsurfaceScattering(this.sandMat, {
      color: '#ffb26b',
      intensity: 0.15,
      distortion: 0.35,
      power: 4.8,
      scale: 0.7,
      rim: 0.2,
      shadowMask: 0.96,
    });

    this.mesaMat = applyFresnelRim(
      new THREE.MeshStandardMaterial({
        map: this.textures.sandstoneMap,
        normalMap: this.textures.sandstoneNormal,
        normalScale: new THREE.Vector2(2.35, 2.35),
        roughnessMap: this.textures.sandstoneRoughness,
        roughness: 1.0,
        metalness: 0.04,
        envMapIntensity: 0.01,
        vertexColors: true,
      }),
      { color: '#ffc87a', intensity: 0.68, power: 3.3 }
    );
    applySubsurfaceScattering(this.mesaMat, {
      color: '#ff8a48',
      intensity: 0.26,
      distortion: 0.38,
      power: 5.0,
      scale: 0.85,
      rim: 0.34,
      shadowMask: 0.9,
    });

    this.rockMat = applyFresnelRim(
      new THREE.MeshStandardMaterial({
        map: this.textures.sandstoneMap,
        normalMap: this.textures.sandstoneNormal,
        normalScale: new THREE.Vector2(2.45, 2.45),
        roughnessMap: this.textures.sandstoneRoughness,
        color: '#c46a3c',
        roughness: 1.0,
        metalness: 0.04,
        envMapIntensity: 0.01,
        flatShading: true,
      }),
      { color: '#ffca80', intensity: 0.65, power: 3.2 }
    );
    applySubsurfaceScattering(this.rockMat, {
      color: '#ff8c4c',
      intensity: 0.28,
      distortion: 0.36,
      power: 4.8,
      scale: 0.9,
      rim: 0.34,
      shadowMask: 0.9,
    });

    this.woodMat = new THREE.MeshStandardMaterial({
      color: '#523220',
      envMapIntensity: 0.08,
      roughness: 0.92,
      metalness: 0.12,
    });

    this.rustMetalMat = applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: '#b8967c',
        map: this.textures.rustedSteelMap,
        normalMap: this.textures.rustedSteelNormal,
        normalScale: new THREE.Vector2(1.5, 1.5),
        roughnessMap: this.textures.rustedSteelRoughness,
        metalnessMap: this.textures.rustedSteelMetalness,
        envMapIntensity: 0.22,
        roughness: 1.0,
        metalness: 1.0,
      }),
      { color: '#ffd596', intensity: 0.64, power: 3.0 }
    );

    this.barrelMat = applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: '#a38068',
        map: this.textures.rustedSteelMap,
        normalMap: this.textures.rustedSteelNormal,
        normalScale: new THREE.Vector2(1.75, 1.75),
        roughnessMap: this.textures.rustedSteelRoughness,
        metalnessMap: this.textures.rustedSteelMetalness,
        envMapIntensity: 0.2,
        roughness: 1.0,
        metalness: 1.0,
      }),
      { color: '#ffd596', intensity: 0.62, power: 3.0 }
    );

    this.fireMat = createAnimatedFireMaterial('oil');

    this.cactusMat = applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: '#4b5a34',
        roughness: 0.86,
        metalness: 0.02,
        envMapIntensity: 0.02,
      }),
      { color: '#d8f080', intensity: 0.62, power: 2.9 }
    );
    applySubsurfaceScattering(this.cactusMat, {
      color: '#9ec44a',
      intensity: 0.52,
      distortion: 0.42,
      power: 3.4,
      scale: 1.25,
      rim: 0.45,
      shadowMask: 0.78,
    });

    this.scrubMat = applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: '#6e5e32',
        roughness: 0.94,
        metalness: 0.0,
        envMapIntensity: 0.02,
        flatShading: true,
      }),
      { color: '#ffcf80', intensity: 0.52, power: 2.8 }
    );
    applySubsurfaceScattering(this.scrubMat, {
      color: '#e6b868',
      intensity: 0.44,
      distortion: 0.4,
      power: 3.2,
      scale: 1.15,
      rim: 0.42,
      thin: true,
      shadowMask: 0.65,
    });

    this.signYellowMat = new THREE.MeshStandardMaterial({
      color: '#d97706',
      envMapIntensity: 0.14,
      roughness: 0.5,
      metalness: 0.25,
    });

    this.bannerMat = applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: '#7f1d1d',
        envMapIntensity: 0.12,
        roughness: 0.78,
        metalness: 0.15,
        side: THREE.DoubleSide,
      }),
      { color: '#ffac6b', intensity: 0.6, power: 2.8 }
    );
    applySubsurfaceScattering(this.bannerMat, {
      color: '#ff5b3b',
      intensity: 0.75,
      distortion: 0.46,
      power: 2.8,
      scale: 1.45,
      rim: 0.5,
      thin: true,
      shadowMask: 0.35,
    });

    this.bannerAltMat = new THREE.MeshStandardMaterial({
      color: '#1c1917',
      envMapIntensity: 0.12,
      roughness: 0.82,
      metalness: 0.22,
      side: THREE.DoubleSide,
    });
    applySubsurfaceScattering(this.bannerAltMat, {
      color: '#d98e54',
      intensity: 0.4,
      distortion: 0.4,
      power: 3.2,
      scale: 1.1,
      rim: 0.38,
      thin: true,
      shadowMask: 0.4,
    });

    // Shallow canyon wash water surface
    this.waterNormalTex = this.textures.sandNormal.clone();
    this.waterNormalTex.wrapS = THREE.RepeatWrapping;
    this.waterNormalTex.wrapT = THREE.RepeatWrapping;
    this.waterNormalTex.repeat.set(6, 6);
    this.waterNormalTex.needsUpdate = true;

    this.waterMat = applyWaterSurface(
      new THREE.MeshStandardMaterial({
        color: '#255c63',
        normalMap: this.waterNormalTex,
        normalScale: new THREE.Vector2(0.26, 0.26),
        roughness: 0.06,
        metalness: 0.12,
        envMapIntensity: 0.25,
        transparent: true,
        opacity: 0.76,
        depthWrite: false,
      })
    );

    // Dusty roadside gas station & convenience store materials
    this.gasSignTex = createGasSignTexture();
    this.gasStuccoMat = new THREE.MeshStandardMaterial({
      color: '#d2aa7d',
      roughness: 0.92,
      metalness: 0.04,
      envMapIntensity: 0.05,
    });
    this.gasRoofMat = new THREE.MeshStandardMaterial({
      color: '#8f3f20',
      map: this.textures.rustedSteelMap,
      roughnessMap: this.textures.rustedSteelRoughness,
      roughness: 0.85,
      metalness: 0.35,
      envMapIntensity: 0.12,
    });
    this.gasPadMat = new THREE.MeshStandardMaterial({
      color: '#8a6c50',
      roughness: 0.95,
      metalness: 0.02,
      envMapIntensity: 0.02,
    });
    this.gasWindowMat = new THREE.MeshStandardMaterial({
      color: '#2c3d46',
      emissive: '#ffffff',
      emissiveMap: this.textures.gasWindowEmissiveMap,
      emissiveIntensity: 2.2,
      roughness: 0.15,
      metalness: 0.4,
      envMapIntensity: 0.5,
      toneMapped: false,
    });
    this.gasPumpMat = new THREE.MeshStandardMaterial({
      color: '#b91c1c',
      roughness: 0.48,
      metalness: 0.35,
      envMapIntensity: 0.2,
    });
    this.gasSignMat = new THREE.MeshStandardMaterial({
      map: this.gasSignTex,
      roughness: 0.55,
      metalness: 0.2,
      envMapIntensity: 0.1,
    });
    this.guardrailMat = new THREE.MeshStandardMaterial({
      color: '#7a5a42',
      map: this.textures.rustedSteelMap,
      roughnessMap: this.textures.rustedSteelRoughness,
      metalnessMap: this.textures.rustedSteelMetalness,
      roughness: 0.9,
      metalness: 0.65,
      envMapIntensity: 0.14,
    });
    this.cliffMistMat = new THREE.MeshBasicMaterial({
      map: this.textures.dustPuffMap,
      color: '#c7753e',
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });

    this.mesaGeo = buildMesaGeometry();
    this.spireGeo = buildSpireGeometry();
    this.archGeo = buildArchGeometry();
    this.bushGeo = new THREE.DodecahedronGeometry(0.95, 1);
    this.pebbleGeo = new THREE.DodecahedronGeometry(0.45, 1);
    this.cactusTrunkGeo = buildRibbedCactusGeo(0.32, 0.4, 4.4);
    this.cactusArmGeo = buildRibbedCactusGeo(0.21, 0.26, 1.85);
    this.barrelGeo = buildOilBarrelGeo();
    this.fireCardGeo = new THREE.PlaneGeometry(1.75, 2.75, 1, 6);
    this.fireCardGeo.translate(0, 1.375, 0);
    this.gatePostGeo = new THREE.CylinderGeometry(0.22, 0.28, 12.2, 8);
    this.gateStrutGeo = new THREE.CylinderGeometry(0.08, 0.08, 3.0, 6);
    this.gateFootingGeo = new THREE.BoxGeometry(2.6, 1.1, 2.6);
    this.gateBeamGeo = new THREE.BoxGeometry((ROAD_HALF_WIDTH + 1.8) * 2, 1.7, 0.42);
    this.gateStripeGeo = new THREE.BoxGeometry(2.6, 1.74, 0.46);
    this.stakeGeo = new THREE.BoxGeometry(0.22, 2.3, 0.22);
    this.signBoardGeo = new THREE.BoxGeometry(1.15, 0.72, 0.12);

    this.guardPostGeo = new THREE.BoxGeometry(0.28, 1.35, 0.28);
    this.guardRailGeo = new THREE.BoxGeometry(0.14, 0.26, 8.2);
    this.gasPadGeo = new THREE.BoxGeometry(28, 0.32, 34);
    this.gasPillarGeo = new THREE.CylinderGeometry(0.16, 0.18, 4.6, 8);
    this.gasCanopyGeo = new THREE.BoxGeometry(10.5, 0.65, 13.0);
    this.gasSignGeo = new THREE.BoxGeometry(0.3, 1.35, 11.4);
    this.gasPumpGeo = new THREE.BoxGeometry(0.85, 1.85, 0.72);
    this.gasStoreGeo = new THREE.BoxGeometry(9.6, 4.4, 14.5);
    this.gasStoreRoofGeo = new THREE.BoxGeometry(11.4, 0.5, 16.0);
    this.gasAwningGeo = new THREE.BoxGeometry(3.2, 0.25, 14.0);
    this.gasWindowGeo = new THREE.BoxGeometry(0.2, 1.8, 3.4);
    this.cliffMistGeo = new THREE.PlaneGeometry(76, 76);
    this.cliffMistGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < CHUNK_COUNT; i++) {
      const startZ = 64 - i * CHUNK_LENGTH;
      const chunk = this.createChunk(i, startZ);
      this.chunks.push(chunk);
      this.group.add(chunk.group);
    }
  }

  public getAllMaterials(): THREE.Material[] {
    return [
      this.sandMat,
      this.mesaMat,
      this.rockMat,
      this.woodMat,
      this.rustMetalMat,
      this.barrelMat,
      this.fireMat,
      this.cactusMat,
      this.scrubMat,
      this.signYellowMat,
      this.bannerMat,
      this.bannerAltMat,
      this.waterMat,
      this.gasStuccoMat,
      this.gasRoofMat,
      this.gasPadMat,
      this.gasWindowMat,
      this.gasPumpMat,
      this.gasSignMat,
      this.guardrailMat,
      this.cliffMistMat,
    ];
  }

  private createChunk(index: number, startZ: number): CanyonChunk {
    const group = new THREE.Group();
    const terrainGeo = new THREE.BufferGeometry();
    const cols = this.WIDTH_SEGS + 1;
    const rows = this.LENGTH_SEGS + 1;
    const vertCount = cols * rows;
    const positions = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const waterMasks = new Float32Array(vertCount);
    const indices: number[] = [];

    for (let r = 0; r < this.LENGTH_SEGS; r++) {
      for (let c = 0; c < this.WIDTH_SEGS; c++) {
        const a = r * cols + c;
        const b = a + 1;
        const d = (r + 1) * cols + c;
        const e = d + 1;
        indices.push(a, b, d, b, e, d);
      }
    }

    terrainGeo.setIndex(indices);
    terrainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    terrainGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    terrainGeo.setAttribute('aWaterMask', new THREE.BufferAttribute(waterMasks, 1));

    const terrainMesh = new THREE.Mesh(terrainGeo, this.sandMat);
    terrainMesh.receiveShadow = true;
    terrainMesh.name = 'terrain';
    group.add(terrainMesh);

    const props = new THREE.Group();
    props.name = 'props';
    group.add(props);

    const chunk: CanyonChunk = { group, startZ, waterMesh: null, waterSurfaceY: null };
    this.populateChunk(chunk, index);
    return chunk;
  }

  private populateChunk(chunk: CanyonChunk, seedIndex: number): void {
    const terrainMesh = chunk.group.getObjectByName('terrain') as THREE.Mesh;
    const geo = terrainMesh.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const col = geo.attributes.color as THREE.BufferAttribute;
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    const waterMaskAttr = geo.attributes.aWaterMask as THREE.BufferAttribute;

    const cols = this.WIDTH_SEGS + 1;
    const rows = this.LENGTH_SEGS + 1;
    const rand = seededRandom(1013 + seedIndex * 317);

    const cRoad = new THREE.Color('#e4b47a');
    const cRoadLight = new THREE.Color('#edd0a0');
    const cTrack = new THREE.Color('#804723');
    const cTrackDark = new THREE.Color('#613218');
    const cCreviceDark = new THREE.Color('#441e0d');
    const cShoulder = new THREE.Color('#be6732');
    const cCliffCrevice = new THREE.Color('#531e10');
    const cCliffLow = new THREE.Color('#9c3f21');
    const cCliffMid = new THREE.Color('#752915');
    const cCliffHigh = new THREE.Color('#cf7942');
    const cCaprock = new THREE.Color('#dfa066');
    const cAbyssDark = new THREE.Color('#2d1108');
    const tmpCol = new THREE.Color();

    let chunkWaterInfo: WaterBasinInfo | null = null;

    for (let r = 0; r < rows; r++) {
      const v = r / this.LENGTH_SEGS;
      const worldZ = chunk.startZ - v * CHUNK_LENGTH;
      const cx = trackCenterX(worldZ);
      const baseH = roadHeightAt(worldZ);
      const water = waterBasinAt(worldZ);
      if (water.active && !chunkWaterInfo) {
        chunkWaterInfo = water;
      }
      const zones = getRoadsideZones(worldZ);

      for (let c = 0; c < cols; c++) {
        const u = c / this.WIDTH_SEGS;
        const s = (u - 0.5) * 2;
        const lateral = Math.sign(s) * Math.pow(Math.abs(s), 1.32) * this.HALF_SPAN;
        const worldX = cx + lateral;
        const adx = Math.abs(lateral);
        const side = lateral >= 0 ? 1 : -1;

        let y = baseH;
        if (adx <= ROAD_HALF_WIDTH) {
          const rutInner = Math.exp(-Math.pow((adx - 6.2) / 2.2, 2)) * -0.09;
          const rutOuter = Math.exp(-Math.pow((adx - 13.8) / 2.4, 2)) * -0.08;
          const bermMid = Math.exp(-Math.pow((adx - 10.0) / 1.5, 2)) * 0.045;
          const centerCrown = Math.exp(-Math.pow(adx / 4.2, 2)) * 0.08;
          const roadNoise = fbm2D(worldX * 0.06, worldZ * 0.05, 3, 19) * 0.055;
          const sandRipple = Math.sin(worldZ * 0.46 + roadNoise * 12) * 0.022;
          const detail = roadDetailAt(lateral, worldZ);
          y = baseH + rutInner + rutOuter + bermMid + centerCrown + roadNoise + sandRipple - detail.depth;

          const rutBlend = Math.min(
            1,
            Math.exp(-Math.pow((adx - 6.2) / 2.0, 2)) + Math.exp(-Math.pow((adx - 13.8) / 2.2, 2))
          );
          const windPatch = fbm2D(worldX * 0.045, worldZ * 0.032, 3, 37) * 0.5 + 0.5;
          const gritNoise = fbm2D(worldX * 0.16, worldZ * 0.14, 2, 71) * 0.5 + 0.5;
          tmpCol.copy(cRoad).lerp(cRoadLight, windPatch * 0.42);
          tmpCol.lerp(cShoulder, gritNoise * 0.14);
          tmpCol.lerp(cTrack, rutBlend * 0.72);
          if (rutBlend > 0.65) {
            tmpCol.lerp(cTrackDark, (rutBlend - 0.65) * 0.65);
          }
          if (detail.potholeMask > 0.01) {
            tmpCol.lerp(cCreviceDark, detail.potholeMask * 0.88);
          }
          if (detail.creviceMask > 0.01) {
            tmpCol.lerp(cCreviceDark, detail.creviceMask * 0.92);
          }
          if (adx > ROAD_HALF_WIDTH - 3.6) {
            const edgeT = (adx - (ROAD_HALF_WIDTH - 3.6)) / 3.6;
            tmpCol.lerp(cShoulder, edgeT * edgeT * 0.92);
          }
        } else {
          const edge = adx - ROAD_HALF_WIDTH;
          const sideFlat = side === zones.flatSide ? zones.flatWeight : 0;
          const sideCliff = side === zones.cliffSide ? zones.cliffWeight : 0;

          let canyonY: number;
          const canyonCol = new THREE.Color();

          if (edge < 5.0) {
            const t = edge / 5.0;
            const drift = fbm2D(worldX * 0.08, worldZ * 0.07, 3, 107) * 0.85 * t;
            canyonY = baseH + t * t * 2.6 + drift;
            const ao = Math.sin(t * Math.PI) * 0.14;
            canyonCol.copy(cShoulder).lerp(cCliffLow, t * 0.76).lerp(cCliffCrevice, ao);
          } else {
            const wallT = edge - 5.0;
            const warpX = worldX * 0.038 + fbm2D(worldX * 0.02, worldZ * 0.02, 2, 149) * 0.9;
            const warpZ = worldZ * 0.034;
            const ridge = ridgedFbm2D(warpX, warpZ, 4, 173);
            const fbmWall = fbm2D(worldX * 0.065, worldZ * 0.055, 3, 211);
            const rise = Math.tanh(wallT / 13.0) * 16.5;
            const ledge =
              Math.sin((Math.min(wallT, 28) + fbmWall * 3.5) * 0.42) * 0.95 +
              Math.sin(Math.min(wallT, 28) * 0.95) * 0.34;
            const erosion = ((ridge - 0.35) * 5.2 + fbmWall * 2.1) * Math.min(1, wallT / 6.0);
            canyonY = baseH + 2.6 + rise + ledge + erosion;

            const strataWarp = fbm2D(worldX * 0.04, worldZ * 0.03, 2, 241) * 1.4;
            const strata = Math.sin((canyonY + strataWarp) * 0.68) * 0.5 + 0.5;
            const gullyAO = Math.max(0, 0.58 - ridge) * 0.75;
            if (canyonY > baseH + 17.6) {
              canyonCol.copy(cCliffHigh).lerp(cCaprock, Math.min(1, (canyonY - (baseH + 17.6)) / 3.0));
            } else if (strata < 0.36) {
              canyonCol.copy(cCliffMid).lerp(cCliffLow, strata / 0.36);
            } else {
              canyonCol.copy(cCliffLow).lerp(cCliffHigh, (strata - 0.36) / 0.64);
            }
            canyonCol.lerp(cCliffCrevice, gullyAO);
          }

          y = canyonY;
          tmpCol.copy(canyonCol);

          if (sideFlat > 0.001) {
            const flatRipple = fbm2D(worldX * 0.05, worldZ * 0.05, 2, 83) * 0.25;
            const flatY = baseH + 0.35 + flatRipple;
            y = THREE.MathUtils.lerp(y, flatY, sideFlat);
            tmpCol.lerp(cRoad, sideFlat * 0.78);
          }

          if (sideCliff > 0.001) {
            const cragNoise = fbm2D(worldX * 0.09, worldZ * 0.09, 3, 277) * 1.8;
            const drop =
              edge < 2.2
                ? (edge / 2.2) * 0.35
                : 0.35 - 58.0 * (1 - Math.exp(-(edge - 2.2) / 9.0)) + cragNoise * Math.min(1, edge / 6);
            const cliffY = baseH + drop;
            y = THREE.MathUtils.lerp(y, cliffY, sideCliff);
            const abyssT = clamp01(-drop / 24.0);
            tmpCol.lerp(cCliffCrevice, sideCliff * 0.65).lerp(cAbyssDark, sideCliff * abyssT);
          }
        }

        const idx = r * cols + c;
        pos.setXYZ(idx, worldX, y, worldZ);
        col.setXYZ(idx, tmpCol.r, tmpCol.g, tmpCol.b);
        uv.setXY(idx, (lateral + this.HALF_SPAN) / 14, -worldZ / 14);
        const submerge = water.active ? clamp01((water.surfaceY - y + 0.035) / 0.24) : 0;
        waterMaskAttr.setX(idx, submerge);
      }
    }

    pos.needsUpdate = true;
    col.needsUpdate = true;
    uv.needsUpdate = true;
    waterMaskAttr.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    // Clear and dispose previous dynamic props group
    const props = chunk.group.getObjectByName('props') as THREE.Group;
    chunk.waterMesh = null;
    chunk.waterSurfaceY = null;
    while (props.children.length > 0) {
      const child = props.children.pop()!;
      if (child instanceof THREE.InstancedMesh) {
        child.dispose();
      } else if (child.userData?.disposeGeo && child instanceof THREE.Mesh) {
        child.geometry.dispose();
      }
    }

    const chunkMidZ = chunk.startZ - CHUNK_LENGTH * 0.5;
    const chunkEndZ = chunk.startZ - CHUNK_LENGTH;
    const midZones = getRoadsideZones(chunkMidZ);

    // 0A. Shallow flooded canyon water plane whenever chunk enters a water wash basin
    if (chunkWaterInfo) {
      const wGeo = new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2 + 12, CHUNK_LENGTH + 2, 16, 12);
      wGeo.rotateX(-Math.PI / 2);
      const wPos = wGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < wPos.count; i++) {
        const lx = wPos.getX(i);
        const lz = wPos.getZ(i);
        const wz = chunkMidZ + lz;
        wPos.setX(i, trackCenterX(wz) + lx);
      }
      wPos.needsUpdate = true;
      wGeo.computeVertexNormals();
      const waterMesh = new THREE.Mesh(wGeo, this.waterMat);
      waterMesh.position.set(0, chunkWaterInfo.surfaceY, chunkMidZ);
      waterMesh.receiveShadow = true;
      waterMesh.renderOrder = -1;
      waterMesh.visible = this.waterPuddlesEnabled;
      waterMesh.userData = { disposeGeo: true };
      props.add(waterMesh);
      chunk.waterMesh = waterMesh;
      chunk.waterSurfaceY = chunkWaterInfo.surfaceY;
    }

    // 0B. Protective rusted roadside guardrails along open Gas Station clearings & Cliff edges
    for (let gz = chunk.startZ - 4; gz > chunkEndZ; gz -= 8) {
      const zZones = getRoadsideZones(gz);
      const cx = trackCenterX(gz);
      const slope = trackSlopeX(gz);
      const yaw = Math.atan(slope);

      for (const side of [-1, 1]) {
        const isGasEdge = side === zZones.flatSide && zZones.flatWeight > 0.25;
        const isCliffEdge = side === zZones.cliffSide && zZones.cliffWeight > 0.22;
        if (!isGasEdge && !isCliffEdge) continue;

        const bx = cx + side * (ROAD_HALF_WIDTH + 0.95);
        const by = roadHeightAt(gz);
        const railGroup = new THREE.Group();
        railGroup.position.set(bx, by, gz);
        railGroup.rotation.y = yaw;

        const post = new THREE.Mesh(this.guardPostGeo, this.guardrailMat);
        post.position.y = 0.62;
        post.castShadow = true;
        const railTop = new THREE.Mesh(this.guardRailGeo, this.guardrailMat);
        railTop.position.y = 0.98;
        railTop.castShadow = true;
        const railMid = new THREE.Mesh(this.guardRailGeo, this.guardrailMat);
        railMid.position.y = 0.56;
        railGroup.add(post, railTop, railMid);
        props.add(railGroup);
      }
    }

    // 0C. Dusty sandy Gas Station + Store beyond the barrier on open flat clearings
    if (midZones.flatCenterZ <= chunk.startZ && midZones.flatCenterZ > chunkEndZ) {
      const gz = midZones.flatCenterZ;
      const side = midZones.flatSide;
      const gx = trackCenterX(gz) + side * (ROAD_HALF_WIDTH + 18.5);
      const gy = roadHeightAt(gz) + 0.35;
      const station = this.buildGasStation(side);
      station.position.set(gx, gy, gz);
      station.rotation.y = Math.atan(trackSlopeX(gz));
      props.add(station);
    }

    // 0D. Smoky abyss mist layers floating down inside the bottomless cliff pit
    if (midZones.cliffWeight > 0.35) {
      const side = midZones.cliffSide;
      const mx = trackCenterX(chunkMidZ) + side * (ROAD_HALF_WIDTH + 34);
      const my = roadHeightAt(chunkMidZ);
      const mistA = new THREE.Mesh(this.cliffMistGeo, this.cliffMistMat);
      mistA.position.set(mx, my - 11.5, chunkMidZ);
      const mistB = new THREE.Mesh(this.cliffMistGeo, this.cliffMistMat);
      mistB.position.set(mx + side * 8, my - 23.0, chunkMidZ - 6);
      mistB.scale.setScalar(1.3);
      props.add(mistA, mistB);
    }

    // 1. Sandstone mesas & spires pushed clear of the road AND omitted on flat gas / cliff drop sides
    for (const side of [-1, 1]) {
      const numFormations = 2 + Math.floor(rand() * 2);
      for (let i = 0; i < numFormations; i++) {
        const z = chunk.startZ - rand() * CHUNK_LENGTH;
        const zZones = getRoadsideZones(z);
        if (
          (side === zZones.flatSide && zZones.flatWeight > 0.12) ||
          (side === zZones.cliffSide && zZones.cliffWeight > 0.12)
        ) {
          continue;
        }
        const groundY = roadHeightAt(z);

        const isMesa = rand() > 0.38;
        const rock = new THREE.Mesh(isMesa ? this.mesaGeo : this.spireGeo, this.mesaMat);
        const sx = 0.85 + rand() * 1.1;
        const sy = 0.7 + rand() * 0.85;
        const sz = 0.85 + rand() * 1.1;
        const halfH = isMesa ? 22 * sy : 18 * sy;
        const maxRadius = (isMesa ? 20 : 9.5) * Math.max(sx, sz);

        const dist = ROAD_HALF_WIDTH + maxRadius + 14 + rand() * 24;
        const x = trackCenterX(z) + side * dist;

        rock.scale.set(sx, sy, sz);
        rock.position.set(x, groundY + halfH - 8, z);
        rock.rotation.y = rand() * Math.PI * 2;
        rock.castShadow = true;
        rock.receiveShadow = true;
        props.add(rock);
      }
    }

    // 2. Natural sandstone arch across standard canyon sections (skip over gas stations or cliffs)
    if (seedIndex > 0 && seedIndex % 3 === 1 && midZones.flatWeight < 0.1 && midZones.cliffWeight < 0.1) {
      const archZ = chunkMidZ;
      const archX = trackCenterX(archZ);
      const arch = new THREE.Mesh(this.archGeo, this.rockMat);
      arch.position.set(archX, roadHeightAt(archZ) - 4.5, archZ);
      arch.scale.set(1.0 + rand() * 0.16, 0.86 + rand() * 0.14, 1.45);
      arch.rotation.y = (rand() - 0.5) * 0.3;
      arch.castShadow = true;
      arch.receiveShadow = true;
      props.add(arch);
    }

    // 3. Rusted wasteland steel war-gate with flaming oil-barrel braziers
    if (seedIndex % 4 === 2 && midZones.flatWeight < 0.15 && midZones.cliffWeight < 0.15) {
      const gateZ = chunk.startZ - CHUNK_LENGTH * 0.35;
      const gx = trackCenterX(gateZ);
      const gy = roadHeightAt(gateZ);
      const gateGroup = new THREE.Group();
      gateGroup.position.set(gx, gy, gateZ);

      for (const side of [-1, 1]) {
        const tx = side * (ROAD_HALF_WIDTH + 1.0);
        const footing = new THREE.Mesh(this.gateFootingGeo, this.rockMat);
        footing.position.set(tx, 0.45, 0);
        gateGroup.add(footing);

        for (const cxOff of [-0.72, 0.72]) {
          for (const czOff of [-0.72, 0.72]) {
            const leg = new THREE.Mesh(this.gatePostGeo, this.rustMetalMat);
            leg.position.set(tx + cxOff, 6.0, czOff);
            leg.castShadow = true;
            gateGroup.add(leg);
          }
        }
        for (let level = 0; level < 4; level++) {
          const ly = 2.0 + level * 2.6;
          const diag = new THREE.Mesh(this.gateStrutGeo, this.rustMetalMat);
          diag.position.set(tx, ly, 0.72);
          diag.rotation.z = level % 2 === 0 ? 0.72 : -0.72;
          const diagBack = diag.clone();
          diagBack.position.z = -0.72;
          const rung = new THREE.Mesh(this.gateStrutGeo, this.rustMetalMat);
          rung.position.set(tx, ly + 1.1, 0.72);
          rung.rotation.z = Math.PI / 2;
          rung.scale.set(1, 0.52, 1);
          gateGroup.add(diag, diagBack, rung);
        }
      }

      const beam = new THREE.Mesh(this.gateBeamGeo, this.bannerMat);
      beam.position.set(0, 10.9, 0);
      beam.castShadow = true;
      gateGroup.add(beam);
      const flangeTop = new THREE.Mesh(this.gateBeamGeo, this.rustMetalMat);
      flangeTop.position.set(0, 11.88, 0);
      flangeTop.scale.set(1.01, 0.16, 1.8);
      flangeTop.castShadow = true;
      const flangeBot = flangeTop.clone();
      flangeBot.position.y = 9.92;
      gateGroup.add(flangeTop, flangeBot);

      for (let k = -7; k <= 7; k++) {
        if (Math.abs(k) % 2 === 1) {
          const stripe = new THREE.Mesh(this.gateStripeGeo, this.bannerAltMat);
          stripe.position.set(k * 2.9, 10.9, 0);
          gateGroup.add(stripe);
        }
      }

      for (const side of [-1, 1]) {
        const bx = side * (ROAD_HALF_WIDTH + 1.0);
        const drum = new THREE.Mesh(this.barrelGeo, this.barrelMat);
        drum.scale.set(1.2, 0.72, 1.2);
        drum.position.set(bx, 12.6, 0);
        gateGroup.add(drum);
        for (let f = 0; f < 3; f++) {
          const card = new THREE.Mesh(this.fireCardGeo, this.fireMat);
          card.position.set(bx, 13.05, 0);
          card.rotation.y = (f * Math.PI) / 3;
          card.scale.set(1.18, 1.25, 1.18);
          card.renderOrder = 3;
          gateGroup.add(card);
        }
      }

      props.add(gateGroup);
    }

    // 4. Roadside warning stakes & flaming oil-barrel beacons (shifted cleanly inside shoulders away from cliffs)
    for (let k = 0; k < 4; k++) {
      const z = chunk.startZ - k * (CHUNK_LENGTH / 4) - 8;
      const slope = trackSlopeX(z);
      const cx = trackCenterX(z);
      const zZones = getRoadsideZones(z);
      let side = slope > 0.08 ? -1 : slope < -0.08 ? 1 : k % 2 === 0 ? -1 : 1;
      if (side === zZones.cliffSide && zZones.cliffWeight > 0.25) {
        side = -side;
      }
      const sx = cx + side * (ROAD_HALF_WIDTH + 1.1);
      const sy = groundHeightAt(sx, z);

      if (k % 2 === 0) {
        const barrel = new THREE.Mesh(this.barrelGeo, this.barrelMat);
        barrel.position.set(sx, sy + 0.86, z);
        barrel.castShadow = true;
        props.add(barrel);

        for (let f = 0; f < 3; f++) {
          const card = new THREE.Mesh(this.fireCardGeo, this.fireMat);
          card.position.set(sx, sy + 1.56, z);
          card.rotation.y = (f * Math.PI) / 3 + 0.35;
          card.scale.set(0.95 + rand() * 0.18, 0.92 + rand() * 0.28, 1.0);
          card.renderOrder = 3;
          props.add(card);
        }
      } else {
        const stake = new THREE.Mesh(this.stakeGeo, this.rustMetalMat);
        stake.position.set(sx, sy + 1.05, z);
        stake.rotation.z = side * -0.14;
        stake.castShadow = true;
        props.add(stake);

        const board = new THREE.Mesh(this.signBoardGeo, this.signYellowMat);
        board.position.set(sx, sy + 1.95, z);
        board.rotation.y = side > 0 ? -0.32 : 0.32;
        board.castShadow = true;
        const border = new THREE.Mesh(this.signBoardGeo, this.rustMetalMat);
        border.position.set(sx, sy + 1.95, z);
        border.rotation.y = board.rotation.y;
        border.scale.set(1.12, 1.16, 0.55);
        props.add(border, board);
      }
    }

    // 5. Instanced desert scrub bushes & pebbles (keep off cliff abysses & gas station pads)
    const bushCount = 18;
    const bushInst = new THREE.InstancedMesh(this.bushGeo, this.scrubMat, bushCount);
    bushInst.castShadow = true;
    bushInst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();
    for (let i = 0; i < bushCount; i++) {
      let side = i % 2 === 0 ? -1 : 1;
      const z = chunk.startZ - rand() * CHUNK_LENGTH;
      const zZones = getRoadsideZones(z);
      if (side === zZones.cliffSide && zZones.cliffWeight > 0.2) side = -side;
      const offsetOut =
        side === zZones.flatSide && zZones.flatWeight > 0.2 ? 32 + rand() * 14 : 2.2 + rand() * 14;
      const x = trackCenterX(z) + side * (ROAD_HALF_WIDTH + offsetOut);
      const y = groundHeightAt(x, z);
      const sc = 0.65 + rand() * 0.95;
      dummy.position.set(x, y + 0.32 * sc, z);
      dummy.rotation.set(rand() * 0.4, rand() * Math.PI * 2, rand() * 0.4);
      dummy.scale.set(sc * 1.25, sc * 0.65, sc * 1.15);
      dummy.updateMatrix();
      bushInst.setMatrixAt(i, dummy.matrix);
      tint.setHSL(0.11 + rand() * 0.08, 0.3 + rand() * 0.15, 0.34 + rand() * 0.14);
      bushInst.setColorAt(i, tint);
    }
    bushInst.instanceMatrix.needsUpdate = true;
    if (bushInst.instanceColor) bushInst.instanceColor.needsUpdate = true;
    bushInst.computeBoundingSphere();
    props.add(bushInst);

    const pebbleCount = 28;
    const pebbleInst = new THREE.InstancedMesh(this.pebbleGeo, this.rockMat, pebbleCount);
    for (let i = 0; i < pebbleCount; i++) {
      let side = i % 2 === 0 ? -1 : 1;
      const z = chunk.startZ - rand() * CHUNK_LENGTH;
      const zZones = getRoadsideZones(z);
      if (side === zZones.cliffSide && zZones.cliffWeight > 0.2) side = -side;
      const x = trackCenterX(z) + side * (ROAD_HALF_WIDTH + 2.4 + rand() * 10);
      const y = groundHeightAt(x, z);
      const sc = 0.5 + rand() * 1.3;
      dummy.position.set(x, y + 0.14 * sc, z);
      dummy.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
      dummy.scale.set(sc * 1.2, sc * 0.55, sc);
      dummy.updateMatrix();
      pebbleInst.setMatrixAt(i, dummy.matrix);
    }
    pebbleInst.instanceMatrix.needsUpdate = true;
    pebbleInst.computeBoundingSphere();
    props.add(pebbleInst);

    // 6. Iconic desert saguaro cacti on outer sandy banks
    const cactusCount = 3;
    for (let i = 0; i < cactusCount; i++) {
      let side = rand() > 0.5 ? 1 : -1;
      const z = chunk.startZ - rand() * CHUNK_LENGTH;
      const zZones = getRoadsideZones(z);
      if (side === zZones.cliffSide && zZones.cliffWeight > 0.15) side = -side;
      if (side === zZones.flatSide && zZones.flatWeight > 0.2) continue;

      const x = trackCenterX(z) + side * (ROAD_HALF_WIDTH + 3.4 + rand() * 6.5);
      const y = groundHeightAt(x, z);
      const cGroup = new THREE.Group();
      const s = 0.72 + rand() * 0.55;
      cGroup.position.set(x, y, z);
      cGroup.rotation.y = rand() * Math.PI * 2;
      cGroup.scale.setScalar(s);

      const trunk = new THREE.Mesh(this.cactusTrunkGeo, this.cactusMat);
      trunk.position.y = 2.1;
      trunk.castShadow = true;
      cGroup.add(trunk);

      const armL = new THREE.Mesh(this.cactusArmGeo, this.cactusMat);
      armL.position.set(-0.78, 2.4, 0);
      armL.rotation.z = 0.55;
      cGroup.add(armL);

      const armLUp = new THREE.Mesh(this.cactusArmGeo, this.cactusMat);
      armLUp.position.set(-1.12, 3.25, 0);
      armLUp.scale.set(0.9, 0.75, 0.9);
      cGroup.add(armLUp);

      if (rand() > 0.35) {
        const armR = new THREE.Mesh(this.cactusArmGeo, this.cactusMat);
        armR.position.set(0.76, 1.9, 0);
        armR.rotation.z = -0.55;
        cGroup.add(armR);
        const armRUp = new THREE.Mesh(this.cactusArmGeo, this.cactusMat);
        armRUp.position.set(1.08, 2.65, 0);
        armRUp.scale.set(0.85, 0.65, 0.85);
        cGroup.add(armRUp);
      }

      props.add(cGroup);
    }
  }

  private buildGasStation(side: number): THREE.Group {
    const g = new THREE.Group();
    const inward = -side; // points back toward the highway

    // Sun-bleached sand/concrete apron pad
    const pad = new THREE.Mesh(this.gasPadGeo, this.gasPadMat);
    pad.position.set(0, -0.02, 0);
    pad.receiveShadow = true;
    g.add(pad);

    // Fuel canopy (closer to highway barrier) + 4 rusted steel pillars + vintage signage
    const canopyX = inward * 4.5;
    const canopy = new THREE.Mesh(this.gasCanopyGeo, this.gasRoofMat);
    canopy.position.set(canopyX, 4.75, 2.0);
    canopy.castShadow = true;
    canopy.receiveShadow = true;
    g.add(canopy);

    const signBoard = new THREE.Mesh(this.gasSignGeo, this.gasSignMat);
    signBoard.position.set(canopyX + inward * 5.25, 4.8, 2.0);
    g.add(signBoard);

    for (const pxOff of [-4.2, 4.2]) {
      for (const pzOff of [-5.2, 5.2]) {
        const pillar = new THREE.Mesh(this.gasPillarGeo, this.rustMetalMat);
        pillar.position.set(canopyX + pxOff, 2.3, 2.0 + pzOff);
        pillar.castShadow = true;
        g.add(pillar);
      }
    }

    // Raised concrete pump island + 2 vintage crimson desert gas pumps
    const island = new THREE.Mesh(this.gasAwningGeo, this.gasPadMat);
    island.scale.set(0.75, 1.0, 0.58);
    island.position.set(canopyX, 0.22, 2.0);
    g.add(island);

    for (const pumpZ of [-1.4, 5.4]) {
      const pump = new THREE.Mesh(this.gasPumpGeo, this.gasPumpMat);
      pump.position.set(canopyX, 1.15, pumpZ);
      pump.castShadow = true;
      const topDial = new THREE.Mesh(this.gasWindowGeo, this.gasWindowMat);
      topDial.scale.set(3.2, 0.34, 0.22);
      topDial.position.set(canopyX, 1.55, pumpZ);
      g.add(pump, topDial);
    }

    // Small sandy adobe gas station convenience store set behind the pumps
    const storeX = -inward * 6.8;
    const storeZ = -2.2;
    const storeBody = new THREE.Mesh(this.gasStoreGeo, this.gasStuccoMat);
    storeBody.position.set(storeX, 2.25, storeZ);
    storeBody.castShadow = true;
    storeBody.receiveShadow = true;
    const storeRoof = new THREE.Mesh(this.gasStoreRoofGeo, this.gasRoofMat);
    storeRoof.position.set(storeX, 4.65, storeZ);
    storeRoof.castShadow = true;
    const porchAwning = new THREE.Mesh(this.gasAwningGeo, this.gasRoofMat);
    porchAwning.position.set(storeX + inward * 5.8, 3.2, storeZ);
    porchAwning.rotation.z = -inward * 0.14;
    porchAwning.castShadow = true;
    g.add(storeBody, storeRoof, porchAwning);

    for (const pzOff of [-5.8, 0, 5.8]) {
      const post = new THREE.Mesh(this.gasPillarGeo, this.woodMat);
      post.scale.set(0.75, 0.68, 0.75);
      post.position.set(storeX + inward * 7.1, 1.55, storeZ + pzOff);
      post.castShadow = true;
      g.add(post);
    }

    // Storefront glowing amber windows & entrance door facing the road
    for (const wzOff of [-3.6, 3.6]) {
      const win = new THREE.Mesh(this.gasWindowGeo, this.gasWindowMat);
      win.position.set(storeX + inward * 4.82, 2.05, storeZ + wzOff);
      g.add(win);
    }
    const door = new THREE.Mesh(this.gasWindowGeo, this.woodMat);
    door.scale.set(1.1, 1.35, 0.56);
    door.position.set(storeX + inward * 4.82, 1.25, storeZ);
    g.add(door);

    // Stacked rusty drums beside the store
    for (let b = 0; b < 3; b++) {
      const drum = new THREE.Mesh(this.barrelGeo, this.barrelMat);
      drum.position.set(storeX + inward * 3.8, 0.92, storeZ + 8.8 + b * 1.65);
      drum.castShadow = true;
      g.add(drum);
    }

    return g;
  }

  public getNearestWaterSurfaceY(camZ: number): number | null {
    if (!this.waterPuddlesEnabled) return null;
    let bestY: number | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i];
      if (!c.waterMesh || c.waterSurfaceY === null) continue;
      const midZ = c.startZ - CHUNK_LENGTH * 0.5;
      if (midZ > camZ + 55 || midZ < camZ - 260) continue;
      const dist = Math.abs(midZ - (camZ - 35));
      if (dist < bestDist) {
        bestDist = dist;
        bestY = c.waterSurfaceY;
      }
    }
    return bestY;
  }

  public setWaterPuddlesEnabled(enabled: boolean): void {
    this.waterPuddlesEnabled = enabled;
    for (let i = 0; i < this.chunks.length; i++) {
      const wm = this.chunks[i].waterMesh;
      if (wm) wm.visible = enabled;
    }
  }

  public setWaterVisible(visible: boolean): void {
    for (let i = 0; i < this.chunks.length; i++) {
      const wm = this.chunks[i].waterMesh;
      if (wm) wm.visible = visible && this.waterPuddlesEnabled;
    }
  }

  public update(playerZ: number, nextChunkSeed: () => number, dt = 0.016): void {
    this.waterNormalTex.offset.y -= dt * 0.08;
    this.waterNormalTex.offset.x += dt * 0.025;

    let minStartZ = Infinity;
    for (let i = 0; i < this.chunks.length; i++) {
      if (this.chunks[i].startZ < minStartZ) {
        minStartZ = this.chunks[i].startZ;
      }
    }

    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i];
      if (chunk.startZ - CHUNK_LENGTH > playerZ + 52) {
        minStartZ -= CHUNK_LENGTH;
        chunk.startZ = minStartZ;
        this.populateChunk(chunk, nextChunkSeed());
      }
    }
  }

  public reset(): void {
    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i];
      chunk.startZ = 64 - i * CHUNK_LENGTH;
      this.populateChunk(chunk, i);
    }
  }

  public dispose(): void {
    this.sandMat.dispose();
    this.mesaMat.dispose();
    this.rockMat.dispose();
    this.woodMat.dispose();
    this.rustMetalMat.dispose();
    this.barrelMat.dispose();
    this.fireMat.dispose();
    this.cactusMat.dispose();
    this.scrubMat.dispose();
    this.signYellowMat.dispose();
    this.bannerMat.dispose();
    this.bannerAltMat.dispose();
    this.waterNormalTex.dispose();
    this.waterMat.dispose();
    this.gasSignTex.dispose();
    this.gasStuccoMat.dispose();
    this.gasRoofMat.dispose();
    this.gasPadMat.dispose();
    this.gasWindowMat.dispose();
    this.gasPumpMat.dispose();
    this.gasSignMat.dispose();
    this.guardrailMat.dispose();
    this.cliffMistMat.dispose();

    this.mesaGeo.dispose();
    this.spireGeo.dispose();
    this.archGeo.dispose();
    this.bushGeo.dispose();
    this.pebbleGeo.dispose();
    this.cactusTrunkGeo.dispose();
    this.cactusArmGeo.dispose();
    this.barrelGeo.dispose();
    this.fireCardGeo.dispose();
    this.gatePostGeo.dispose();
    this.gateStrutGeo.dispose();
    this.gateFootingGeo.dispose();
    this.gateBeamGeo.dispose();
    this.gateStripeGeo.dispose();
    this.stakeGeo.dispose();
    this.signBoardGeo.dispose();
    this.guardPostGeo.dispose();
    this.guardRailGeo.dispose();
    this.gasPadGeo.dispose();
    this.gasPillarGeo.dispose();
    this.gasCanopyGeo.dispose();
    this.gasSignGeo.dispose();
    this.gasPumpGeo.dispose();
    this.gasStoreGeo.dispose();
    this.gasStoreRoofGeo.dispose();
    this.gasAwningGeo.dispose();
    this.gasWindowGeo.dispose();
    this.cliffMistGeo.dispose();

    for (const chunk of this.chunks) {
      chunk.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.userData?.disposeGeo) {
          obj.geometry.dispose();
        }
      });
    }
  }
}
