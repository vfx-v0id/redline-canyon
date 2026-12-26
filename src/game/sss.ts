import * as THREE from 'three';
import type { CSM } from 'three/addons/csm/CSM.js';

/**
 * Single source of truth for the elevated wasteland sun positioned behind the far
 * canyon ridges (-Z horizon). Higher Y increases direct sun contrast on the canyon
 * floor and casts bold, unmistakable dark shadows diagonally across the highway.
 */
export const CANYON_SUN_OFFSET = new THREE.Vector3(14, 58, -84);
export const CANYON_SUN_DIR = CANYON_SUN_OFFSET.clone().normalize();

/**
 * Shared live uniforms read by all volumetric dust fog & Fresnel rim shaders (O(1) per frame).
 */
export const atmosphereUniforms = {
  time: { value: 0 },
  groundY: { value: 0 },
  fogColor: { value: new THREE.Color('#c7753e') },
  sunFogColor: { value: new THREE.Color('#ffc16e').multiplyScalar(1.38) },
  storm: { value: 0 },
  playerPos: { value: new THREE.Vector3() },
};

export const MAX_WATER_WAKES = 4;

export const waterUniforms = {
  tReflection: { value: null as THREE.Texture | null },
  tSky: { value: null as THREE.Texture | null },
  reflectionMatrix: { value: new THREE.Matrix4() },
  hasReflection: { value: 0 },
  causticsEnabled: { value: 1 },
  planeY: { value: 0 },
  // vec4(worldX, worldZ, speedFactor, activeStrength)
  wakes: {
    value: [
      new THREE.Vector4(0, 0, 0, 0),
      new THREE.Vector4(0, 0, 0, 0),
      new THREE.Vector4(0, 0, 0, 0),
      new THREE.Vector4(0, 0, 0, 0),
    ],
  },
};

export interface SubsurfaceScatteringOptions {
  /** Tint of light transmitted or scattered inside the material */
  color: THREE.ColorRepresentation;
  /** Overall additive scatter strength */
  intensity?: number;
  /** Distortion of the backlit vector along the surface normal (0..1) */
  distortion?: number;
  /** Tightness exponent of the backlit transmission lobe */
  power?: number;
  /** Multiplier for the backlit transmission lobe */
  scale?: number;
  /** Grazing-edge warm wrap rim glow strength */
  rim?: number;
  /** Extra double-sided cloth thinness factor (makes backlit flags glow richly) */
  thin?: boolean;
  /** How strongly real-time shadows suppress SSS (1 = completely hidden in shadow, 0 = always active) */
  shadowMask?: number;
}

export interface FresnelRimOptions {
  /** Rim light tint (defaults to warm sunlit canyon amber-gold) */
  color?: THREE.ColorRepresentation;
  /** Rim highlight intensity */
  intensity?: number;
  /** Fresnel falloff exponent (higher = tighter edge highlight) */
  power?: number;
  /** When true, only steep cliff walls (not flat ground shadow surfaces) receive rim light */
  cliffOnly?: boolean;
}

export interface SssUniformHandle {
  color: { value: THREE.Color };
  intensity: { value: number };
}

interface StoredSssConfig {
  colorUniform: { value: THREE.Color };
  intensityUniform: { value: number };
  distortion: number;
  power: number;
  scale: number;
  rim: number;
  thinFlag: number;
  shadowMask: number;
}

interface StoredRimConfig {
  color: THREE.Color;
  intensity: number;
  power: number;
  cliffOnly: number;
}

const sssConfigs = new WeakMap<THREE.Material, StoredSssConfig>();
const rimConfigs = new WeakMap<THREE.Material, StoredRimConfig>();
const waterSurfaceMats = new WeakSet<THREE.Material>();
const bedCausticsMats = new WeakSet<THREE.Material>();

/**
 * Registers animated planar reflection, breeze/wake ripples, and surface caustic shimmer on water materials.
 */
export function applyWaterSurface<T extends THREE.MeshStandardMaterial>(material: T): T {
  waterSurfaceMats.add(material);
  return material;
}

/**
 * Registers projected Voronoi water caustics + wet sand darkening on submerged terrain materials (requires `aWaterMask` vertex attribute).
 */
export function applyBedCaustics<T extends THREE.MeshStandardMaterial>(material: T): T {
  bedCausticsMats.add(material);
  return material;
}

/**
 * Registers shadow-aware Subsurface Scattering configuration on a material.
 * Activated cleanly alongside Fresnel Rim + Volumetric Dust Fog + CSM in registerAtmosphereAndShadows().
 */
export function applySubsurfaceScattering<T extends THREE.MeshStandardMaterial>(
  material: T,
  options: SubsurfaceScatteringOptions
): SssUniformHandle {
  const colorUniform = { value: new THREE.Color(options.color) };
  const intensityUniform = { value: options.intensity ?? 0.45 };

  sssConfigs.set(material, {
    colorUniform,
    intensityUniform,
    distortion: options.distortion ?? 0.35,
    power: options.power ?? 3.8,
    scale: options.scale ?? 1.25,
    rim: options.rim ?? 0.4,
    thinFlag: options.thin ? 1.0 : 0.0,
    shadowMask: options.shadowMask ?? (options.thin ? 0.28 : 0.9),
  });

  return { color: colorUniform, intensity: intensityUniform };
}

/**
 * Registers grazing-angle Fresnel rim lighting configuration on a material.
 */
export function applyFresnelRim<T extends THREE.MeshStandardMaterial>(
  material: T,
  options: FresnelRimOptions = {}
): T {
  rimConfigs.set(material, {
    color: new THREE.Color(options.color ?? '#ffd28a'),
    intensity: options.intensity ?? 0.68,
    power: options.power ?? 3.1,
    cliffOnly: options.cliffOnly ? 1.0 : 0.0,
  });
  return material;
}

export const STORM_SKY_GLSL = `
vec3 evalStormSky(
  vec3 rawDir,
  float t,
  vec3 sunDir,
  vec3 fogColor,
  vec3 sunFogColor
) {
  vec3 dir = normalize( rawDir );

  // Rich Mexico-style amber-ochre sky backdrop with warm depth gradient
  float elev = clamp( dir.y, 0.0, 1.0 );
  vec3 skyZenith = vec3( 0.145, 0.028, 0.006 );
  vec3 skyMid    = vec3( 0.56,  0.165, 0.036 );
  vec3 skyBase   = mix( skyMid, skyZenith, pow( smoothstep( 0.02, 0.72, elev ), 0.78 ) );

  // Wind-sheared multi-octave procedural desert storm clouds (seamless in 3D dir)
  float invElev = 1.0 / max( 0.13, abs( dir.y ) + 0.13 );
  vec2 p = dir.xz * invElev * 2.1 + vec2( t * 0.055, t * 0.016 );

  vec2 warp = vec2(
    sin( p.x * 0.85 + p.y * 0.55 + t * 0.08 ),
    cos( p.y * 0.9 - p.x * 0.65 - t * 0.06 )
  ) * 0.65;
  p += warp;

  float cVal = 0.0;
  float cAmp = 0.52;
  vec2 q = p;
  for ( int i = 0; i < 5; i++ ) {
    float n = sin( q.x + sin( q.y * 1.15 ) ) * cos( q.y - cos( q.x * 0.92 ) );
    cVal += ( n * 0.5 + 0.5 ) * cAmp;
    q = mat2( 1.62, 1.18, -1.18, 1.62 ) * q + vec2( 2.37, -1.81 );
    cAmp *= 0.5;
  }

  float cloudBank = smoothstep( 0.24, 0.82, cVal );
  float cloudRidge = smoothstep( 0.52, 0.88, cVal );

  vec3 cloudDark  = vec3( 0.095, 0.020, 0.005 );
  vec3 cloudBody  = vec3( 0.48,  0.145, 0.032 );
  vec3 cloudLight = vec3( 0.96,  0.46,  0.13 );

  vec3 cloudCol = mix( cloudDark, cloudBody, cloudBank );
  cloudCol = mix( cloudCol, cloudLight, cloudRidge * 0.78 );

  float sunDot = clamp( dot( dir, normalize( sunDir ) ), 0.0, 1.0 );
  float mie = pow( sunDot, 4.5 ) * 0.58 + pow( sunDot, 14.0 ) * 0.36;
  vec3 horizonDust = mix( fogColor, sunFogColor, clamp( mie, 0.0, 1.0 ) );

  vec3 skyWithClouds = mix( skyBase, cloudCol, 0.88 );
  skyWithClouds += sunFogColor * ( pow( sunDot, 5.0 ) * 0.18 );

  // Swirling wind-whipped sand-haze veil rising from horizon smoothly into storm clouds
  float az = atan( dir.z, dir.x );
  float sandWisp = 0.5 + 0.5 * sin( az * 6.0 + t * 1.45 + dir.y * 16.0 );
  float dustVeil = smoothstep( 0.24, -0.02, dir.y + ( sandWisp - 0.5 ) * 0.035 );
  return mix( skyWithClouds, horizonDust, clamp( dustVeil, 0.0, 1.0 ) );
}
`;

const VOLUMETRIC_FOG_GLSL = `
  // Volumetric height-stratified & Mie sun-inscattered canyon dust fog
  vec3 volRay = vAtmosWorldPos - cameraPosition;
  float volDist = length( volRay );
  vec3 volDir = volRay / max( volDist, 0.0001 );
  float relY = vAtmosWorldPos.y - uVolGroundY;
  float camRelY = max( 0.0, cameraPosition.y - uVolGroundY );

  // Flowing dust bank turbulence wrapping canyon cliff skirts (intensifies & whips fast during Sandstorm)
  float stormWind = mix( 1.0, 5.2, uVolStorm );
  float swirlA = sin( vAtmosWorldPos.x * 0.045 + uVolTime * 0.38 * stormWind + vAtmosWorldPos.z * 0.024 );
  float swirlB = cos( vAtmosWorldPos.z * 0.031 - uVolTime * 0.26 * stormWind + vAtmosWorldPos.y * 0.14 );
  float swirlStorm = sin( ( vAtmosWorldPos.x - uVolTime * 18.0 ) * 0.14 + vAtmosWorldPos.z * 0.09 );
  float dustBillow = 0.84 + 0.28 * ( swirlA * 0.6 + swirlB * 0.4 ) + uVolStorm * 0.24 * swirlStorm;

  // Dense low-altitude dust stratum buries lower cliff walls while peaks emerge above
  float avgH = max( 0.0, 0.5 * ( max( 0.0, relY ) + camRelY ) );
  float heightScale = mix( 0.092, 0.042, uVolStorm );
  float heightDensity = exp( -avgH * heightScale ) * dustBillow;
  float cliffBaseWrap = exp( -max( 0.0, relY ) * mix( 0.135, 0.062, uVolStorm ) ) * smoothstep( mix( 20.0, 4.5, uVolStorm ), mix( 96.0, 24.0, uVolStorm ), volDist );

  // Normal mode stays exact (16m clear); Sandstorm ramps 5.5x dense sandy fog right from ~6m ahead of car nose
  float playerDist = length( vAtmosWorldPos - uVolPlayerPos );
  float nearClearNormal = max( 0.0, volDist - 16.0 );
  float nearClearStorm = max( 0.0, min( volDist, playerDist ) - 3.6 );
  float distFactor = mix( nearClearNormal, nearClearStorm, uVolStorm );

  float densityBoost = mix( 1.0, 5.5, uVolStorm );
  float stormDistanceFill = distFactor * 0.044 * uVolStorm;
  float opticalDepth = distFactor * ( 0.0036 + 0.0128 * heightDensity ) * densityBoost + stormDistanceFill + cliffBaseWrap * mix( 0.72, 1.38, uVolStorm );
  float volFog = clamp( 1.0 - exp( -opticalDepth ), 0.0, mix( 0.95, 1.0, uVolStorm ) );

  float sunDot = clamp( dot( volDir, normalize( uSssSunDir ) ), 0.0, 1.0 );
  float miePhase = pow( sunDot, 4.5 ) * 0.75 + pow( sunDot, 14.0 ) * 0.55;
  vec3 volDustCol = mix( uVolFogColor, uVolSunFogColor, clamp( miePhase, 0.0, 1.0 ) );
  if ( uVolStorm > 0.001 ) {
    vec3 stormSkyMatch = evalStormSky( volDir, uVolTime, uSssSunDir, uVolFogColor, uVolSunFogColor );
    float skyMatchT = uVolStorm * smoothstep( 16.0, 44.0, distFactor );
    volDustCol = mix( volDustCol, stormSkyMatch, skyMatchT );
  }
`;

const WATER_CAUSTICS_GLSL = `
float causticVoronoiCell( vec2 p, float t ) {
  vec2 n = floor( p );
  vec2 f = fract( p );
  float md1 = 8.0;
  float md2 = 8.0;
  for ( int j = -1; j <= 1; j++ ) {
    for ( int i = -1; i <= 1; i++ ) {
      vec2 g = vec2( float( i ), float( j ) );
      vec2 h = fract( sin( vec2(
        dot( n + g, vec2( 127.1, 311.7 ) ),
        dot( n + g, vec2( 269.5, 183.3 ) )
      ) ) * 43758.5453 );
      vec2 o = 0.5 + 0.42 * sin( t * 1.65 + 6.2831 * h );
      vec2 r = g + o - f;
      float d = dot( r, r );
      if ( d < md1 ) {
        md2 = md1;
        md1 = d;
      } else if ( d < md2 ) {
        md2 = d;
      }
    }
  }
  float edge = sqrt( max( 0.0, md2 ) ) - sqrt( max( 0.0, md1 ) );
  return pow( clamp( 1.0 - edge * 2.15, 0.0, 1.0 ), 3.2 );
}

float evalWaterCaustics( vec2 wp, float t ) {
  float warp = sin( wp.x * 0.55 + t * 0.9 ) * 0.16 + cos( wp.y * 0.48 - t * 0.8 ) * 0.16;
  vec2 p1 = wp * 0.46 + vec2( t * 0.14 + warp, -t * 0.10 );
  vec2 p2 = wp * 1.45 - vec2( t * 0.24, t * 0.29 - warp );
  float c1 = causticVoronoiCell( p1, t );
  float wave = pow( clamp( 0.5 + 0.5 * sin( p2.x + sin( p2.y + t * 1.35 ) ) * cos( p2.y - cos( p2.x - t * 1.15 ) ), 0.0, 1.0 ), 2.2 );
  return clamp( c1 * 0.82 + wave * 0.34, 0.0, 1.3 );
}
`;

const WATER_RIPPLES_GLSL = `
vec3 evalWaterRipples( vec2 wp, float t, vec4 wakes[4] ) {
  float w = sin( wp.x * 0.35 + wp.y * 0.28 + t * 0.7 ) * 0.45;
  vec2 grad = vec2( 0.0 );
  float foam = 0.0;

  // 4 overlapping breeze & capillary wave trains with analytical derivatives
  float p1 = dot( wp, vec2( 0.82, 0.57 ) ) * 2.1 + t * 2.4 + w;
  float c1 = cos( p1 );
  grad += vec2( 0.82, 0.57 ) * ( c1 * 0.16 );

  float p2 = dot( wp, vec2( -0.64, 0.77 ) ) * 3.1 - t * 2.9 - w * 0.8;
  float c2 = cos( p2 );
  grad += vec2( -0.64, 0.77 ) * ( c2 * 0.14 );

  float p3 = dot( wp, vec2( 0.31, -0.95 ) ) * 5.4 + t * 3.7;
  float c3 = cos( p3 );
  grad += vec2( 0.31, -0.95 ) * ( c3 * 0.11 );

  float p4 = dot( wp, vec2( -0.91, -0.41 ) ) * 8.2 - t * 4.6;
  float c4 = cos( p4 );
  grad += vec2( -0.91, -0.41 ) * ( c4 * 0.08 );

  // Dynamic concentric tire rings & Kelvin V-wakes trailing vehicles in water
  for ( int i = 0; i < 4; i++ ) {
    float strength = wakes[i].w;
    if ( strength < 0.01 ) continue;
    vec2 d = wp - wakes[i].xy;
    float back = max( 0.0, d.y + 1.2 );
    float forwardFade = smoothstep( -3.6, -0.6, d.y ) * exp( -back * 0.075 );

    // Left & right wheel-track concentric ring ripples
    vec2 dL = d - vec2( -1.18, 0.4 );
    vec2 dR = d - vec2( 1.18, 0.4 );
    float rL = length( dL ) + 0.001;
    float rR = length( dR ) + 0.001;
    float envL = exp( -rL * 0.24 ) * strength;
    float envR = exp( -rR * 0.24 ) * strength;
    float phL = rL * 4.6 - t * 13.5;
    float phR = rR * 4.6 - t * 13.5;
    grad += ( dL / rL ) * ( cos( phL ) * envL * 0.48 );
    grad += ( dR / rR ) * ( cos( phR ) * envR * 0.48 );
    foam += ( smoothstep( 0.45, 0.98, sin( phL ) ) * envL + smoothstep( 0.45, 0.98, sin( phR ) ) * envR ) * 0.35;

    // Spreading V-wake crests behind moving chassis
    float wakeLine = abs( abs( d.x ) - ( 1.05 + back * 0.36 ) );
    float vCrest = exp( -( wakeLine * wakeLine ) * 1.45 ) * forwardFade * strength;
    float sgnX = d.x >= 0.0 ? 1.0 : -1.0;
    grad.x += sgnX * vCrest * sin( back * 2.2 - t * 10.0 ) * 0.52;
    grad.y += vCrest * cos( back * 2.2 - t * 10.0 ) * 0.36;
    foam += vCrest * 0.65;
  }

  return vec3( grad, clamp( foam, 0.0, 1.0 ) );
}
`;

/**
 * Attaches CSM shadows (when enabled), Subsurface Scattering, Fresnel Rim Light,
 * and height-stratified Volumetric Canyon Dust Fog uniformly across every material in `root`.
 */
export function registerAtmosphereAndShadows(
  root: THREE.Object3D,
  csm: CSM | null,
  extraMaterials: THREE.Material[] = []
): void {
  const seen = new Set<THREE.Material>();

  const attachMaterial = (mat: THREE.Material) => {
    if (seen.has(mat)) return;
    seen.add(mat);
    if (mat.userData?.skipVolumetricFog) return;

    if (mat instanceof THREE.MeshBasicMaterial) {
      mat.fog = false;
      const isAdditive = mat.blending === THREE.AdditiveBlending;
      const isTransparent = mat.transparent;
      const basicTag = `basic_${isAdditive ? 'add' : isTransparent ? 'alpha' : 'solid'}_volfog2`;

      mat.customProgramCacheKey = () => basicTag;
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uSssSunDir = { value: CANYON_SUN_DIR };
        shader.uniforms.uVolTime = atmosphereUniforms.time;
        shader.uniforms.uVolGroundY = atmosphereUniforms.groundY;
        shader.uniforms.uVolFogColor = atmosphereUniforms.fogColor;
        shader.uniforms.uVolSunFogColor = atmosphereUniforms.sunFogColor;
        shader.uniforms.uVolStorm = atmosphereUniforms.storm;
        shader.uniforms.uVolPlayerPos = atmosphereUniforms.playerPos;

        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
varying vec3 vAtmosWorldPos;`
          )
          .replace(
            '#include <worldpos_vertex>',
            `#include <worldpos_vertex>
vec4 atmosWp = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  atmosWp = instanceMatrix * atmosWp;
#endif
atmosWp = modelMatrix * atmosWp;
vAtmosWorldPos = atmosWp.xyz;`
          );

        const basicFogAction = isAdditive
          ? `outgoingLight *= ( 1.0 - volFog );`
          : isTransparent
            ? `outgoingLight = mix( outgoingLight, volDustCol, volFog );
  diffuseColor.a *= ( 1.0 - smoothstep( 0.12, 0.88, volFog ) );`
            : `outgoingLight = mix( outgoingLight, volDustCol, volFog );`;

        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
uniform vec3 uSssSunDir;
uniform float uVolTime;
uniform float uVolGroundY;
uniform vec3 uVolFogColor;
uniform vec3 uVolSunFogColor;
uniform float uVolStorm;
uniform vec3 uVolPlayerPos;
varying vec3 vAtmosWorldPos;
${STORM_SKY_GLSL}`
          )
          .replace(
            '#include <opaque_fragment>',
            `{
${VOLUMETRIC_FOG_GLSL}
  ${basicFogAction}
}
#include <opaque_fragment>`
          );
      };
      mat.needsUpdate = true;
      return;
    }

    if (!(mat instanceof THREE.MeshStandardMaterial)) return;

    // Volumetric height-stratified fog is handled in linear HDR inside our shader hook
    mat.fog = false;

    let csmCompile: ((shader: THREE.WebGLProgramParametersWithUniforms, renderer: THREE.WebGLRenderer) => void) | null = null;
    if (csm) {
      csm.setupMaterial(mat);
      csmCompile = mat.onBeforeCompile;
    }

    const sss = sssConfigs.get(mat);
    const rim = rimConfigs.get(mat);
    const isWater = waterSurfaceMats.has(mat);
    const hasBedCaustics = bedCausticsMats.has(mat);
    const tag = `${csm ? 'csm' : 'std'}_${sss ? (sss.thinFlag > 0.5 ? 'ssst' : 'sss') : 'nosss'}_${rim ? 'rim' : 'norim'}_${isWater ? 'water' : hasBedCaustics ? 'caustics' : 'stdsurf'}_volfog2`;

    mat.customProgramCacheKey = () => tag;
    mat.onBeforeCompile = (shader, renderer) => {
      if (csmCompile) {
        csmCompile.call(mat, shader, renderer);
      }

      shader.uniforms.uSssSunDir = { value: CANYON_SUN_DIR };
      shader.uniforms.uVolTime = atmosphereUniforms.time;
      shader.uniforms.uVolGroundY = atmosphereUniforms.groundY;
      shader.uniforms.uVolFogColor = atmosphereUniforms.fogColor;
      shader.uniforms.uVolSunFogColor = atmosphereUniforms.sunFogColor;
      shader.uniforms.uVolStorm = atmosphereUniforms.storm;
      shader.uniforms.uVolPlayerPos = atmosphereUniforms.playerPos;

      if (isWater) {
        shader.uniforms.uWaterReflTex = waterUniforms.tReflection;
        shader.uniforms.uWaterSkyTex = waterUniforms.tSky;
        shader.uniforms.uWaterReflMatrix = waterUniforms.reflectionMatrix;
        shader.uniforms.uHasWaterRefl = waterUniforms.hasReflection;
        shader.uniforms.uWaterWakes = waterUniforms.wakes;
      }

      if (hasBedCaustics) {
        shader.uniforms.uBedCausticsEnabled = waterUniforms.causticsEnabled;
      }

      if (sss) {
        shader.uniforms.uSssColor = sss.colorUniform;
        shader.uniforms.uSssIntensity = sss.intensityUniform;
        shader.uniforms.uSssDistortion = { value: sss.distortion };
        shader.uniforms.uSssPower = { value: sss.power };
        shader.uniforms.uSssScale = { value: sss.scale };
        shader.uniforms.uSssRim = { value: sss.rim };
        shader.uniforms.uSssThin = { value: sss.thinFlag };
        shader.uniforms.uSssShadowMask = { value: sss.shadowMask };
      }

      if (rim) {
        shader.uniforms.uRimColor = { value: rim.color };
        shader.uniforms.uRimIntensity = { value: rim.intensity };
        shader.uniforms.uRimPower = { value: rim.power };
        shader.uniforms.uRimCliffOnly = { value: rim.cliffOnly };
      }

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vAtmosWorldPos;
varying vec3 vAtmosWorldNormal;
${isWater ? 'uniform mat4 uWaterReflMatrix;\nvarying vec4 vWaterReflCoord;' : ''}
${hasBedCaustics ? 'attribute float aWaterMask;\nvarying float vWaterMask;' : ''}`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
vec4 atmosWp = vec4( transformed, 1.0 );
vec3 atmosLocalN = objectNormal;
#ifdef USE_INSTANCING
  atmosWp = instanceMatrix * atmosWp;
  atmosLocalN = mat3( instanceMatrix ) * atmosLocalN;
#endif
atmosWp = modelMatrix * atmosWp;
vAtmosWorldPos = atmosWp.xyz;
vAtmosWorldNormal = normalize( mat3( modelMatrix ) * atmosLocalN );
${isWater ? 'vWaterReflCoord = uWaterReflMatrix * atmosWp;' : ''}
${hasBedCaustics ? 'vWaterMask = aWaterMask;' : ''}`
        );

      const sssBlock = sss
        ? `
  // Shadow-masked subsurface scattering
  vec3 sssH = normalize( atmosL + atmosN * uSssDistortion );
  float sssVdotH = clamp( dot( atmosV, -sssH ), 0.0, 1.0 );
  float sssBack = pow( sssVdotH, uSssPower ) * uSssScale;
  float sssSunAlign = clamp( dot( atmosV, -atmosL ), 0.0, 1.0 );
  float sssThrough = mix( 0.0, pow( sssSunAlign, 2.2 ) * ( 0.45 + 0.55 * abs( dot( atmosN, atmosL ) ) ), uSssThin );
  float sssWrap = clamp( ( dot( atmosN, atmosL ) + 0.5 ) / 1.5, 0.0, 1.0 );
  float sssSssFresnel = pow( 1.0 - clamp( abs( dot( atmosN, atmosV ) ), 0.0, 1.0 ), 2.6 );
  float sssRimGlow = sssSssFresnel * ( 0.35 + 0.65 * sssWrap ) * uSssRim;
  float sssLightVis = mix( 1.0, atmosDirectLit, uSssShadowMask );
  vec3 sssTint = mix( uSssColor, uSssColor * ( diffuseColor.rgb * 1.35 + vec3( 0.22 ) ), 0.5 );
  outgoingLight += sssTint * ( sssBack + sssThrough + sssRimGlow ) * uSssIntensity * sssLightVis;`
        : '';

      const rimBlock = rim
        ? `
  // Crisp HDR Fresnel rim light carving bold golden-hour silhouette edges
  float rimNdotV = clamp( abs( dot( atmosN, atmosV ) ), 0.0, 1.0 );
  float rimBase = pow( 1.0 - rimNdotV, uRimPower );
  float rimSharp = mix( rimBase, smoothstep( 0.08, 0.88, rimBase ), 0.45 );
  float rimSunMask = 0.34 + 0.66 * pow( clamp( dot( atmosN, atmosL ) * 0.5 + 0.5, 0.0, 1.0 ), 1.15 );
  float rimTopBoost = 0.72 + 0.28 * clamp( atmosN.y, 0.0, 1.0 );
  float rimCliffFactor = mix( 1.0, ( 1.0 - smoothstep( 0.68, 0.92, abs( atmosN.y ) ) ) * mix( 0.28, 1.0, atmosDirectLit ), uRimCliffOnly );
  outgoingLight += uRimColor * ( rimSharp * rimSunMask * rimTopBoost * rimCliffFactor * uRimIntensity * 2.15 );`
        : '';

      const causticsBedBlock = hasBedCaustics
        ? `
  if ( uBedCausticsEnabled > 0.5 && vWaterMask > 0.005 ) {
    float cMain = evalWaterCaustics( vAtmosWorldPos.xz, uVolTime );
    float cShift = evalWaterCaustics( vAtmosWorldPos.xz + vec2( 0.08, -0.05 ), uVolTime );
    float cCool = evalWaterCaustics( vAtmosWorldPos.xz - vec2( 0.06, 0.07 ), uVolTime );
    vec3 causticRgb = vec3( cShift * 1.18, cMain * 1.04, cCool * 0.84 );
    float sunMask = 0.22 + 0.78 * atmosDirectLit;
    outgoingLight *= mix( 1.0, 0.58, vWaterMask * 0.85 );
    outgoingLight += causticRgb * ( vWaterMask * sunMask * 0.82 );
  }`
        : '';

      const waterComposeBlock = isWater
        ? `
  vec3 waterSurfN = normalize( vec3( -waterRipData.x * 0.58, 1.0, -waterRipData.y * 0.58 ) );
  vec3 reflSample;
  if ( uHasWaterRefl > 0.5 ) {
    vec2 reflUv = vWaterReflCoord.xy / max( vWaterReflCoord.w, 0.0001 );
    vec2 sampleUv = clamp( reflUv + waterRipData.xy * 0.045, vec2( 0.002 ), vec2( 0.998 ) );
    reflSample = texture2D( uWaterReflTex, sampleUv ).rgb;
  } else {
    // Fast parallax inverted skybox reflection (zero extra scene render pass)
    vec3 reflRay = reflect( -atmosV, waterSurfN );
    vec3 parallaxRay = normalize( vec3(
      reflRay.x + ( vAtmosWorldPos.x - cameraPosition.x ) * 0.0026 + waterRipData.x * 0.065,
      max( 0.025, abs( reflRay.y ) ),
      reflRay.z + ( vAtmosWorldPos.z - cameraPosition.z ) * 0.0026 + waterRipData.y * 0.065
    ) );
    float skyU = fract( atan( parallaxRay.z, -parallaxRay.x ) / 6.2831853 );
    float skyV = clamp( 1.0 - acos( clamp( parallaxRay.y, -1.0, 1.0 ) ) / 3.14159265, 0.02, 0.98 );
    vec3 skyNormRefl = texture2D( uWaterSkyTex, vec2( skyU, skyV ) ).rgb;
    float reflSunDot = clamp( dot( parallaxRay, atmosL ), 0.0, 1.0 );
    skyNormRefl += vec3( 1.0, 0.84, 0.52 ) * ( pow( reflSunDot, 36.0 ) * 0.95 + pow( reflSunDot, 6.0 ) * 0.24 );
    float horizonRim = smoothstep( 0.16, 0.01, parallaxRay.y );
    skyNormRefl = mix( skyNormRefl, volDustCol * 0.88, horizonRim * 0.62 );
    reflSample = skyNormRefl;
    if ( uVolStorm > 0.001 ) {
      vec3 stormRefl = evalStormSky( parallaxRay, uVolTime, uSssSunDir, uVolFogColor, uVolSunFogColor );
      reflSample = mix( skyNormRefl, stormRefl, uVolStorm );
    }
  }
  float waterNdotV = clamp( dot( waterSurfN, atmosV ), 0.0, 1.0 );
  float waterFresnel = 0.16 + 0.84 * pow( 1.0 - waterNdotV, 3.2 );
  float waterSunSpec = pow( clamp( dot( reflect( -atmosV, waterSurfN ), atmosL ), 0.0, 1.0 ), 84.0 ) * atmosDirectLit * 1.4;
  float waterCaustic = evalWaterCaustics( vAtmosWorldPos.xz + waterRipData.xy * 0.16, uVolTime );
  vec3 waterCol = mix( outgoingLight * 0.65 + vec3( 0.08, 0.16, 0.17 ), reflSample, waterFresnel );
  waterCol += vec3( 1.0, 0.90, 0.68 ) * ( waterCaustic * 0.16 * ( 0.32 + 0.68 * atmosDirectLit ) * ( 1.0 - waterFresnel * 0.45 ) + waterSunSpec );
  waterCol = mix( waterCol, vec3( 0.92, 0.95, 0.96 ), clamp( waterRipData.z * 0.68, 0.0, 0.68 ) );
  outgoingLight = waterCol;
  diffuseColor.a = clamp( 0.42 + waterFresnel * 0.50 + waterRipData.z * 0.34, 0.42, 0.95 );`
        : '';

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform vec3 uSssSunDir;
uniform float uVolTime;
uniform float uVolGroundY;
uniform vec3 uVolFogColor;
uniform vec3 uVolSunFogColor;
uniform float uVolStorm;
uniform vec3 uVolPlayerPos;
varying vec3 vAtmosWorldPos;
varying vec3 vAtmosWorldNormal;
${STORM_SKY_GLSL}
${isWater || hasBedCaustics ? WATER_CAUSTICS_GLSL : ''}
${isWater ? `uniform sampler2D uWaterReflTex;
uniform sampler2D uWaterSkyTex;
uniform float uHasWaterRefl;
uniform vec4 uWaterWakes[4];
varying vec4 vWaterReflCoord;
${WATER_RIPPLES_GLSL}` : ''}
${hasBedCaustics ? 'uniform float uBedCausticsEnabled;\nvarying float vWaterMask;' : ''}
${sss ? `uniform vec3 uSssColor;
uniform float uSssIntensity;
uniform float uSssDistortion;
uniform float uSssPower;
uniform float uSssScale;
uniform float uSssRim;
uniform float uSssThin;
uniform float uSssShadowMask;` : ''}
${rim ? `uniform vec3 uRimColor;
uniform float uRimIntensity;
uniform float uRimPower;
uniform float uRimCliffOnly;` : ''}`
        );

      if (isWater) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
vec3 waterRipData = evalWaterRipples( vAtmosWorldPos.xz, uVolTime, uWaterWakes );
vec3 waterRippleViewDelta = ( viewMatrix * vec4( waterRipData.x, 0.0, waterRipData.y, 0.0 ) ).xyz;
normal = normalize( normal + waterRippleViewDelta * 0.62 );`
        );
      }

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `{
  vec3 atmosL = normalize( uSssSunDir );
  vec3 atmosV = normalize( cameraPosition - vAtmosWorldPos );
  vec3 atmosN = normalize( vAtmosWorldNormal );
  if ( !gl_FrontFacing ) atmosN = -atmosN;

  // Deepen shadow contrast 4x: cast shadows on sun-facing sand/rock drop sharply into ink-dark shadow
  float atmosDirectLit = clamp( length( reflectedLight.directDiffuse ) * 2.8, 0.0, 1.0 );
  ${isWater ? '' : `float atmosSunFacing = smoothstep( -0.1, 0.2, dot( atmosN, atmosL ) );
  float atmosShadowFloor = mix( 0.44, 0.16, atmosSunFacing );
  outgoingLight *= mix( atmosShadowFloor, 1.0, atmosDirectLit );`}

  ${sssBlock}
  ${rimBlock}
  ${causticsBedBlock}

${VOLUMETRIC_FOG_GLSL}
  ${waterComposeBlock}
  outgoingLight = mix( outgoingLight, volDustCol, volFog );
}
#include <opaque_fragment>`
      );
    };

    mat.needsUpdate = true;
  };

  for (const m of extraMaterials) {
    if (m) attachMaterial(m);
  }

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mat = obj.material;
    if (Array.isArray(mat)) {
      for (const m of mat) attachMaterial(m);
    } else if (mat) {
      attachMaterial(mat);
    }
  });
}

/**
 * Custom procedural FBM volumetric tire/dust smoke ShaderMaterial.
 * Replaces small circular puff sprites with wide billowing, directional sun-lit volumetric plumes
 * that merge seamlessly into one cohesive wake and melt into canyon fog / sandstorm.
 */
export function createVolumetricSmokeMaterial(): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uAge: { value: 0 },
      uOpacity: { value: 0 },
      uSeed: { value: 0 },
      uIsSplash: { value: 0 },
      uSssSunDir: { value: CANYON_SUN_DIR },
      uVolTime: atmosphereUniforms.time,
      uVolGroundY: atmosphereUniforms.groundY,
      uVolFogColor: atmosphereUniforms.fogColor,
      uVolSunFogColor: atmosphereUniforms.sunFogColor,
      uVolStorm: atmosphereUniforms.storm,
      uVolPlayerPos: atmosphereUniforms.playerPos,
    },
    vertexShader: `
      varying vec2 vSmokeUv;
      varying vec3 vAtmosWorldPos;
      varying vec3 vSmokeCenter;
      void main() {
        vSmokeUv = uv;
        vSmokeCenter = ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
        vec4 wp = modelMatrix * vec4( position, 1.0 );
        vAtmosWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uAge;
      uniform float uOpacity;
      uniform float uSeed;
      uniform float uIsSplash;
      uniform vec3 uSssSunDir;
      uniform float uVolTime;
      uniform float uVolGroundY;
      uniform vec3 uVolFogColor;
      uniform vec3 uVolSunFogColor;
      uniform float uVolStorm;
      uniform vec3 uVolPlayerPos;
      varying vec2 vSmokeUv;
      varying vec3 vAtmosWorldPos;
      varying vec3 vSmokeCenter;

      ${STORM_SKY_GLSL}

      float smokeHash( vec2 p ) {
        return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
      }

      float smokeNoise( vec2 p ) {
        vec2 i = floor( p );
        vec2 f = fract( p );
        vec2 u = f * f * ( 3.0 - 2.0 * f );
        return mix(
          mix( smokeHash( i ), smokeHash( i + vec2( 1.0, 0.0 ) ), u.x ),
          mix( smokeHash( i + vec2( 0.0, 1.0 ) ), smokeHash( i + vec2( 1.0, 1.0 ) ), u.x ),
          u.y
        );
      }

      float smokeFbm( vec2 p ) {
        float val = 0.0;
        float amp = 0.54;
        for ( int i = 0; i < 4; i++ ) {
          val += amp * smokeNoise( p );
          p = mat2( 1.6, 1.2, -1.2, 1.6 ) * p + vec2( 1.7, 9.2 );
          amp *= 0.5;
        }
        return val;
      }

      void main() {
        vec2 centered = vSmokeUv - 0.5;
        // Slightly wider ground-hugging plume footprint instead of a uniform circle
        vec2 shapeCoord = centered * vec2( 1.9, 2.25 );
        float baseDist = length( shapeCoord );
        if ( baseDist > 1.15 ) discard;

        // Billowing outward turbulent curl animated over puff lifetime
        vec2 fbmUv = centered * 3.4 + vec2( uSeed * 7.3, uSeed * 3.9 - uAge * 1.15 );
        float n1 = smokeFbm( fbmUv );
        float n2 = smokeFbm( fbmUv * 1.85 + vec2( n1 * 1.35, uAge * 0.7 ) );
        float cloudDetail = n1 * 0.62 + n2 * 0.38;

        // Erode edge organically so smoke has wispy billowing tufts, zero circle outline
        float radialFalloff = 1.0 - smoothstep( 0.14, 0.98, baseDist + ( cloudDetail - 0.5 ) * 0.52 );
        float softDensity = smoothstep( 0.04, 0.78, radialFalloff * ( 0.58 + cloudDetail * 0.85 ) );
        float alpha = softDensity * uOpacity;
        if ( alpha < 0.008 ) discard;

        // Volumetric 3D shading: Beer-Lambert top-sun highlight + warm subsurface scatter + shadowed belly
        vec3 sunDir = normalize( uSssSunDir );
        vec3 viewToCam = normalize( cameraPosition - vSmokeCenter );
        vec3 localRadial = vAtmosWorldPos - vSmokeCenter;
        vec3 volN = normalize( localRadial + viewToCam * 0.45 + vec3( 0.0, 0.38, 0.0 ) );

        float sunLit = clamp( dot( volN, sunDir ) * 0.5 + 0.5, 0.0, 1.0 );
        float topCrest = smoothstep( -0.35, 0.55, centered.y + ( n2 - 0.5 ) * 0.32 );
        float lightMix = clamp( sunLit * 0.55 + topCrest * 0.45, 0.0, 1.0 );

        float forwardScatter = pow( clamp( dot( normalize( vAtmosWorldPos - cameraPosition ), sunDir ), 0.0, 1.0 ), 3.0 );
        float rimScatter = ( 1.0 - softDensity ) * ( 0.35 + 0.65 * forwardScatter );

        vec3 dustShadow = vec3( 0.34, 0.17, 0.09 );
        vec3 dustLit = vec3( 0.96, 0.68, 0.40 );
        vec3 splashShadow = vec3( 0.45, 0.58, 0.64 );
        vec3 splashLit = vec3( 0.94, 0.98, 1.0 );

        vec3 baseShadow = mix( dustShadow, splashShadow, uIsSplash );
        vec3 baseLit = mix( dustLit, splashLit, uIsSplash );
        vec3 smokeCol = mix( baseShadow, baseLit, lightMix );
        smokeCol += mix( vec3( 1.0, 0.72, 0.38 ), vec3( 0.92, 0.97, 1.0 ), uIsSplash ) * ( rimScatter * 0.42 );

        ${VOLUMETRIC_FOG_GLSL}
        smokeCol = mix( smokeCol, volDustCol, volFog );
        float finalAlpha = alpha * ( 1.0 - smoothstep( 0.15, 0.92, volFog ) );
        if ( finalAlpha < 0.008 ) discard;

        gl_FragColor = vec4( smokeCol, finalAlpha );
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  mat.userData = { skipVolumetricFog: true };
  return mat;
}

/**
 * Animated, slightly shaking volumetric HDR fire shader used identically for
 * oil-drum braziers (mode='oil') and vehicle nitrous exhaust jets (mode='nitro').
 */
export function createAnimatedFireMaterial(mode: 'oil' | 'nitro'): THREE.ShaderMaterial {
  const isNitro = mode === 'nitro';
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uSssSunDir: { value: CANYON_SUN_DIR },
      uVolTime: atmosphereUniforms.time,
      uVolGroundY: atmosphereUniforms.groundY,
      uVolFogColor: atmosphereUniforms.fogColor,
      uVolSunFogColor: atmosphereUniforms.sunFogColor,
      uVolStorm: atmosphereUniforms.storm,
      uVolPlayerPos: atmosphereUniforms.playerPos,
      uIsNitro: { value: isNitro ? 1.0 : 0.0 },
      uHeatShift: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uVolTime;
      uniform float uIsNitro;
      varying vec2 vFireUv;
      varying vec3 vAtmosWorldPos;
      void main() {
        vFireUv = uv;
        vec3 origin = ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
        float phase = fract( sin( dot( origin.xz, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) * 6.2831;
        float freq = mix( 9.5, 22.0, uIsNitro );
        float swayAmp = mix( 0.16, 0.085, uIsNitro ) * ( uv.y * uv.y );
        vec3 pos = position;
        // Organic tip shake while base stays pinned solidly to drum / exhaust tip
        pos.x += ( sin( uVolTime * freq + uv.y * 5.0 + phase ) * 0.72 + sin( uVolTime * ( freq * 1.9 ) + phase * 1.7 ) * 0.28 ) * swayAmp;
        pos.z += cos( uVolTime * ( freq * 1.15 ) + uv.y * 4.2 + phase ) * swayAmp * 0.65;
        float stretch = 1.0 + sin( uVolTime * ( freq * 1.4 ) + phase * 2.1 ) * mix( 0.09, 0.16, uIsNitro ) * uv.y;
        pos.y *= mix( stretch, 1.0, uIsNitro );
        pos.z *= mix( 1.0, stretch, uIsNitro );

        vec4 wp = modelMatrix * vec4( pos, 1.0 );
        vAtmosWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSssSunDir;
      uniform float uVolTime;
      uniform float uVolGroundY;
      uniform vec3 uVolFogColor;
      uniform vec3 uVolSunFogColor;
      uniform float uVolStorm;
      uniform vec3 uVolPlayerPos;
      uniform float uIsNitro;
      uniform float uHeatShift;
      varying vec2 vFireUv;
      varying vec3 vAtmosWorldPos;

      ${STORM_SKY_GLSL}

      float fireHash( vec2 p ) {
        return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
      }

      float fireNoise( vec2 p ) {
        vec2 i = floor( p );
        vec2 f = fract( p );
        vec2 u = f * f * ( 3.0 - 2.0 * f );
        return mix(
          mix( fireHash( i ), fireHash( i + vec2( 1.0, 0.0 ) ), u.x ),
          mix( fireHash( i + vec2( 0.0, 1.0 ) ), fireHash( i + vec2( 1.0, 1.0 ) ), u.x ),
          u.y
        );
      }

      float fireFbm( vec2 p ) {
        float val = 0.0;
        float amp = 0.56;
        for ( int i = 0; i < 4; i++ ) {
          val += amp * fireNoise( p );
          p = mat2( 1.6, 1.2, -1.2, 1.6 ) * p + vec2( 2.1, 7.3 );
          amp *= 0.5;
        }
        return val;
      }

      void main() {
        float v = clamp( vFireUv.y, 0.0, 1.0 );
        float u = ( vFireUv.x - 0.5 ) * 2.0;

        float scrollSpeed = mix( 2.8, 7.6, uIsNitro );
        vec2 noiseUv = vec2( u * mix( 1.8, 1.5, uIsNitro ), v * mix( 2.6, 3.0, uIsNitro ) - uVolTime * scrollSpeed );
        float n1 = fireFbm( noiseUv );
        float n2 = fireFbm( noiseUv * 2.0 + vec2( n1 * 1.15, -uVolTime * scrollSpeed * 0.7 ) );
        float turb = n1 * 0.6 + n2 * 0.4;

        // Tapered flickering tongue silhouette (rounded hot base, licking torn tips)
        float halfWidth = mix( 0.88, 0.14, pow( v, 0.82 ) ) * ( 0.74 + turb * 0.58 );
        float dx = abs( u + ( turb - 0.5 ) * 0.36 * v );
        float widthMask = 1.0 - smoothstep( halfWidth * 0.25, halfWidth, dx );
        float baseSoft = smoothstep( 0.0, mix( 0.12, 0.06, uIsNitro ), v );
        float tipErode = 1.0 - smoothstep( 0.38, 1.0, v + ( 0.5 - turb ) * 0.42 );
        float flame = widthMask * baseSoft * tipErode;
        if ( flame < 0.01 ) discard;

        // HDR > 1.0 emission ramps for rich UnrealBloomPass glow
        float core = pow( clamp( flame * ( 1.0 - v * 0.55 ), 0.0, 1.0 ), 1.7 );

        // Oil drum palette: white-hot yellow core -> roaring orange-amber -> crimson tips
        vec3 oilTip = vec3( 1.15, 0.18, 0.02 );
        vec3 oilMid = vec3( 2.85, 0.92, 0.12 );
        vec3 oilCore = vec3( 4.1, 3.25, 1.35 );
        vec3 oilCol = mix( oilTip, oilMid, smoothstep( 0.05, 0.55, flame ) );
        oilCol = mix( oilCol, oilCore, smoothstep( 0.35, 0.92, core ) );

        // Nitro palette: electric sky-cyan / gold flare using the same shaking fire texture
        vec3 nitroEdge = mix( vec3( 0.22, 1.65, 3.55 ), vec3( 3.25, 1.35, 0.18 ), uHeatShift );
        vec3 nitroCore = mix( vec3( 2.4, 4.2, 4.8 ), vec3( 4.5, 3.8, 1.75 ), uHeatShift * 0.65 );
        vec3 nitroCol = mix( nitroEdge, nitroCore, smoothstep( 0.28, 0.9, core ) );

        vec3 fireCol = mix( oilCol, nitroCol, uIsNitro ) * ( 0.85 + turb * 0.35 );

        ${VOLUMETRIC_FOG_GLSL}
        float fogFade = 1.0 - smoothstep( 0.08, 0.92, volFog );
        float alpha = clamp( flame * 1.18, 0.0, 1.0 ) * fogFade;
        if ( alpha < 0.01 ) discard;

        gl_FragColor = vec4( fireCol * alpha, alpha );
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  mat.userData = { skipVolumetricFog: true };
  return mat;
}
