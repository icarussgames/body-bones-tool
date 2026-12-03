import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { BoneId, Quat, SbeDocument, Vec3 } from '../core/types';
import { cloneDoc } from '../core/document';
import { clamp, smoothstep, vec3Dist, vec3Dot, vec3Sub } from '../core/math';
import { evaluateSkeleton, getActiveBones, PRIMARY_CHILD } from '../core/skeleton';
import { computeAutoAlignment } from '../generate/fit';
import type { GeneratedMeshData } from '../generate/types';
import {
  getBoneIndex,
  normalizeWeights4,
  sampleDistilledSegmentWeights,
  type BoneWeightEntry,
  type DistilledSkeletonHint,
  type DistilledWeightProfile,
  type NormalizedWeights4,
} from '../generate/weights';

export interface LoadedExternalGlb {
  name: string;
  rawPositions: Float32Array;
  rawNormals: Float32Array;
  rawUvs: Float32Array;
  rawColors: Float32Array;
  indices: Uint32Array;
  verts: number;
  tris: number;
  suggestedAlignment: { scale: number; rotation: Quat; translation: Vec3 };
}

/**
 * Standard normalized T-pose joint positions (height = 1.0, feet at Y = 0, facing +Z, +X = Left).
 * Used as fallback when no external mesh or VRM skeletonHint is provided.
 */
const DEFAULT_TPOSE_JOINTS_NORM: Record<string, Vec3> = {
  'mixamorig:Hips': [0, 0.555, -0.015],
  'mixamorig:Spine': [0, 0.615, -0.012],
  'mixamorig:Spine1': [0, 0.685, -0.01],
  'mixamorig:Spine2': [0, 0.76, -0.012],
  'mixamorig:Neck': [0, 0.85, -0.015],
  'mixamorig:Head': [0, 0.90, -0.012],
  'mixamorig:LeftShoulder': [0.032, 0.822, -0.02],
  'mixamorig:LeftArm': [0.098, 0.812, -0.03],
  'mixamorig:LeftForeArm': [0.24, 0.81, -0.038],
  'mixamorig:LeftHand': [0.375, 0.81, -0.042],
  'mixamorig:RightShoulder': [-0.032, 0.822, -0.02],
  'mixamorig:RightArm': [-0.098, 0.812, -0.03],
  'mixamorig:RightForeArm': [-0.24, 0.81, -0.038],
  'mixamorig:RightHand': [-0.375, 0.81, -0.042],
  'mixamorig:LeftUpLeg': [0.058, 0.525, -0.015],
  'mixamorig:LeftLeg': [0.075, 0.288, -0.018],
  'mixamorig:LeftFoot': [0.095, 0.058, -0.022],
  'mixamorig:LeftToeBase': [0.10, 0.018, 0.035],
  'mixamorig:RightUpLeg': [-0.058, 0.525, -0.015],
  'mixamorig:RightLeg': [-0.075, 0.288, -0.018],
  'mixamorig:RightFoot': [-0.095, 0.058, -0.022],
  'mixamorig:RightToeBase': [-0.10, 0.018, 0.035],
};

function buildAlignmentMatrix(
  alignment: { scale: number; rotation: Quat; translation: Vec3 },
  flip180Y = false
): THREE.Matrix4 {
  const mat = new THREE.Matrix4().compose(
    new THREE.Vector3(...alignment.translation),
    new THREE.Quaternion(...alignment.rotation),
    new THREE.Vector3(alignment.scale, alignment.scale, alignment.scale)
  );
  if (flip180Y) {
    mat.premultiply(new THREE.Matrix4().makeRotationY(Math.PI));
  }
  return mat;
}

export function computeAlignedPositions(
  glb: LoadedExternalGlb,
  flip180Y = false
): Float32Array {
  const alignMat = buildAlignmentMatrix(glb.suggestedAlignment, flip180Y);
  const out = new Float32Array(glb.verts * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < glb.verts; i++) {
    v.set(
      glb.rawPositions[i * 3],
      glb.rawPositions[i * 3 + 1],
      glb.rawPositions[i * 3 + 2]
    ).applyMatrix4(alignMat);
    out[i * 3] = v.x;
    out[i * 3 + 1] = v.y;
    out[i * 3 + 2] = v.z;
  }
  return out;
}

/**
 * Load an external GLB file, merge all its mesh primitives into world-space buffers,
 * and compute auto-alignment to editor conventions (Y-up, feet at Y=0, height=targetHeight).
 */
export async function loadExternalGlbForSkinning(
  source: ArrayBuffer,
  filename: string,
  targetHeight = 1.6
): Promise<LoadedExternalGlb> {
  const loader = new GLTFLoader();
  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(source, '', resolve, reject);
  });

  const root = gltf.scene;
  root.updateMatrixWorld(true);

  const posChunks: number[] = [];
  const normChunks: number[] = [];
  const uvChunks: number[] = [];
  const colChunks: number[] = [];
  const idxChunks: number[] = [];
  let vertOffset = 0;

  const tmpPos = new THREE.Vector3();
  const tmpNorm = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const rawGeo = obj.geometry as THREE.BufferGeometry;
    const posAttr = rawGeo.getAttribute('position');
    if (!posAttr || posAttr.count === 0) return;

    const geo = rawGeo.getAttribute('normal') ? rawGeo : rawGeo.clone();
    if (!geo.getAttribute('normal')) {
      geo.computeVertexNormals();
    }
    const normAttr = geo.getAttribute('normal');
    const uvAttr = geo.getAttribute('uv');
    const colAttr = geo.getAttribute('color');

    let matR = 0.84;
    let matG = 0.78;
    let matB = 0.72;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (mat && 'color' in mat && mat.color instanceof THREE.Color) {
      matR = mat.color.r;
      matG = mat.color.g;
      matB = mat.color.b;
    }

    const matWorld = obj.matrixWorld;
    normalMat.getNormalMatrix(matWorld);

    for (let i = 0; i < posAttr.count; i++) {
      tmpPos.fromBufferAttribute(posAttr, i).applyMatrix4(matWorld);
      posChunks.push(tmpPos.x, tmpPos.y, tmpPos.z);

      if (normAttr) {
        tmpNorm.fromBufferAttribute(normAttr, i).applyMatrix3(normalMat).normalize();
        normChunks.push(tmpNorm.x, tmpNorm.y, tmpNorm.z);
      } else {
        normChunks.push(0, 1, 0);
      }

      if (uvAttr) {
        uvChunks.push(uvAttr.getX(i), uvAttr.getY(i));
      } else {
        uvChunks.push(0, 0);
      }

      if (colAttr) {
        colChunks.push(colAttr.getX(i), colAttr.getY(i), colAttr.getZ(i));
      } else {
        colChunks.push(matR, matG, matB);
      }
    }

    const idx = geo.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i++) {
        idxChunks.push(vertOffset + idx.getX(i));
      }
    } else {
      for (let i = 0; i < posAttr.count; i++) {
        idxChunks.push(vertOffset + i);
      }
    }

    if (geo !== rawGeo) {
      geo.dispose();
    }
    vertOffset += posAttr.count;
  });

  if (posChunks.length === 0) {
    throw new Error('El archivo GLB no contiene ninguna malla con vértices.');
  }

  const rawPositions = new Float32Array(posChunks);
  const rawNormals = new Float32Array(normChunks);
  const rawUvs = new Float32Array(uvChunks);
  const rawColors = new Float32Array(colChunks);
  const indices = new Uint32Array(idxChunks);

  const suggestedAlignment = computeAutoAlignment(rawPositions, targetHeight);

  return {
    name: filename,
    rawPositions,
    rawNormals,
    rawUvs,
    rawColors,
    indices,
    verts: Math.floor(rawPositions.length / 3),
    tris: Math.floor(indices.length / 3),
    suggestedAlignment,
  };
}

/**
 * Measure exact anatomical joint positions directly from an aligned T-pose GLB mesh
 * (shoulder/armpit transition, narrowest wrist cross-section, arm centerline, crotch height,
 * spread-leg thigh/knee/ankle centerline, minimum-width neck, and breast peaks), using
 * optional VRM `hint` ratios for internal subdivisions (elbow & spine ratios).
 */
export function fitTPoseJointsToAlignedMesh(
  alignedPos: Float32Array,
  heightTarget: number,
  hint?: DistilledSkeletonHint | null
): { worldPos: Record<string, Vec3>; handLen: number } {
  const H = heightTarget || 1.6;
  const vertCount = Math.floor(alignedPos.length / 3);

  // Extract relative subdivision ratios from VRM hint if available
  let upperArmRatio = 0.51;
  let lowerLegRatio = 0.51;
  let spineRatios: [number, number, number] = [0.18, 0.46, 0.74];

  if (hint?.joints) {
    const j = hint.joints;
    if (j['mixamorig:LeftArm'] && j['mixamorig:LeftForeArm'] && j['mixamorig:LeftHand']) {
      const span = Math.abs(j['mixamorig:LeftHand'][0] - j['mixamorig:LeftArm'][0]);
      if (span > 0.08) {
        upperArmRatio = clamp(
          Math.abs(j['mixamorig:LeftForeArm'][0] - j['mixamorig:LeftArm'][0]) / span,
          0.44,
          0.56
        );
      }
    }
    if (j['mixamorig:LeftUpLeg'] && j['mixamorig:LeftLeg'] && j['mixamorig:LeftFoot']) {
      const legSpan = j['mixamorig:LeftUpLeg'][1] - j['mixamorig:LeftFoot'][1];
      if (legSpan > 0.2) {
        lowerLegRatio = clamp(
          (j['mixamorig:LeftLeg'][1] - j['mixamorig:LeftFoot'][1]) / legSpan,
          0.45,
          0.56
        );
      }
    }
    if (
      j['mixamorig:Hips'] &&
      j['mixamorig:Spine'] &&
      j['mixamorig:Spine1'] &&
      j['mixamorig:Spine2'] &&
      j['mixamorig:Neck']
    ) {
      const tSpan = j['mixamorig:Neck'][1] - j['mixamorig:Hips'][1];
      if (tSpan > 0.12) {
        spineRatios = [
          clamp((j['mixamorig:Spine'][1] - j['mixamorig:Hips'][1]) / tSpan, 0.12, 0.30),
          clamp((j['mixamorig:Spine1'][1] - j['mixamorig:Hips'][1]) / tSpan, 0.34, 0.60),
          clamp((j['mixamorig:Spine2'][1] - j['mixamorig:Hips'][1]) / tSpan, 0.62, 0.85),
        ];
      }
    }
  }

  // 1. Detect crotch height (lowest Y in [0.45H..0.55H] where center seam |x| < 0.006H closes)
  const countCenterAtY = (y: number, halfBand: number): number => {
    let c = 0;
    const xLim = 0.006 * H;
    for (let i = 0; i < vertCount; i++) {
      if (Math.abs(alignedPos[i * 3]) < xLim && Math.abs(alignedPos[i * 3 + 1] - y) < halfBand) {
        c++;
      }
    }
    return c;
  };

  let yCrotch = 0.50 * H;
  for (let yn = 0.45; yn <= 0.55; yn += 0.008) {
    const y = yn * H;
    if (countCenterAtY(y, 0.012 * H) >= 2 && countCenterAtY(y + 0.015 * H, 0.012 * H) >= 2) {
      yCrotch = y;
      break;
    }
  }

  // 2. Helper to sample symmetric leg cross-section at height y
  const sampleLegAtY = (y: number, halfBand = 0.02 * H) => {
    let xMin = Infinity,
      xMax = -Infinity,
      zMin = Infinity,
      zMax = -Infinity,
      n = 0;
    for (let i = 0; i < vertCount; i++) {
      const ax = Math.abs(alignedPos[i * 3]);
      const py = alignedPos[i * 3 + 1];
      const pz = alignedPos[i * 3 + 2];
      if (ax > 0.005 * H && Math.abs(py - y) < halfBand) {
        if (ax < xMin) xMin = ax;
        if (ax > xMax) xMax = ax;
        if (pz < zMin) zMin = pz;
        if (pz > zMax) zMax = pz;
        n++;
      }
    }
    if (n === 0) {
      return { midX: 0.06 * H, midZ: -0.015 * H, zMax: 0.03 * H, n: 0 };
    }
    return { midX: 0.5 * (xMin + xMax), midZ: 0.5 * (zMin + zMax), zMax, n };
  };

  // Femoral head sits ~4.5% H above perineum/crotch; pelvis Hips root sits ~8.0% H above crotch
  const yHipJoint = yCrotch + 0.045 * H;
  const hipLeg = sampleLegAtY(yCrotch - 0.025 * H);
  const xHip = clamp(hipLeg.midX * 0.94, 0.045 * H, 0.105 * H);
  const zHip = hipLeg.midZ;

  const yAnkle = 0.058 * H;
  const ankLeg = sampleLegAtY(yAnkle);
  const xAnkle = ankLeg.n >= 4 ? ankLeg.midX : xHip;
  const zAnkle = ankLeg.n >= 4 ? ankLeg.midZ - 0.004 * H : -0.02 * H;

  const yKnee = yAnkle + lowerLegRatio * (yHipJoint - yAnkle);
  const kneeLeg = sampleLegAtY(yKnee);
  const xKnee = kneeLeg.n >= 4 ? kneeLeg.midX : 0.5 * (xHip + xAnkle);
  const zKnee = kneeLeg.n >= 4 ? kneeLeg.midZ + 0.004 * H : -0.015 * H;

  const yToe = 0.018 * H;
  const toeLeg = sampleLegAtY(yToe, 0.018 * H);
  const xToe = toeLeg.n >= 4 ? toeLeg.midX : xAnkle;
  const zToe = Math.max(zAnkle + 0.05 * H, toeLeg.zMax - 0.025 * H);

  // 3. Measure T-pose arm tube along |X| (y in [0.68H, 0.90H])
  let maxArmX = 0;
  for (let i = 0; i < vertCount; i++) {
    const py = alignedPos[i * 3 + 1];
    if (py > 0.68 * H && py < 0.91 * H) {
      const ax = Math.abs(alignedPos[i * 3]);
      if (ax > maxArmX) maxArmX = ax;
    }
  }

  const sampleArmAtX = (x: number, halfBand = 0.012 * H) => {
    let yMin = Infinity,
      yMax = -Infinity,
      zMin = Infinity,
      zMax = -Infinity,
      n = 0;
    for (let i = 0; i < vertCount; i++) {
      const ax = Math.abs(alignedPos[i * 3]);
      const py = alignedPos[i * 3 + 1];
      const pz = alignedPos[i * 3 + 2];
      if (py > 0.68 * H && py < 0.91 * H && Math.abs(ax - x) < halfBand) {
        if (py < yMin) yMin = py;
        if (py > yMax) yMax = py;
        if (pz < zMin) zMin = pz;
        if (pz > zMax) zMax = pz;
        n++;
      }
    }
    if (n === 0) {
      return { spanY: 0, spanZ: 0, midY: 0.812 * H, midZ: -0.03 * H, n: 0 };
    }
    return {
      spanY: yMax - yMin,
      spanZ: zMax - zMin,
      midY: 0.5 * (yMin + yMax),
      midZ: 0.5 * (zMin + zMax),
      n,
    };
  };

  let xShoulder = 0.098 * H;
  let yShoulder = 0.812 * H;
  let zShoulder = -0.03 * H;
  let xWrist = 0.375 * H;
  let yWrist = 0.81 * H;
  let zWrist = -0.042 * H;
  let xElbow = 0.24 * H;
  let yElbow = 0.81 * H;
  let zElbow = -0.038 * H;
  let handLen = 0.095 * H;

  if (maxArmX > 0.28 * H) {
    // Detect armpit exit: first X where vertical thickness drops out of torso into upper arm (< 0.072H)
    for (let xn = 0.075; xn <= 0.145; xn += 0.008) {
      const s0 = sampleArmAtX(xn * H, 0.009 * H);
      const s1 = sampleArmAtX((xn + 0.01) * H, 0.009 * H);
      if (s0.n >= 6 && s1.n >= 6 && s0.spanY < 0.072 * H && s1.spanY < 0.072 * H) {
        xShoulder = xn * H;
        yShoulder = s0.midY;
        zShoulder = s0.midZ;
        break;
      }
    }

    // Detect wrist: minimum circumference (spanY + 0.8*spanZ) before fingers flare out
    let bestWristMetric = Infinity;
    const wristStart = xShoulder + 0.15 * H;
    const wristEnd = Math.max(wristStart + 0.04 * H, maxArmX - 0.055 * H);
    for (let x = wristStart; x <= wristEnd; x += 0.01 * H) {
      const s = sampleArmAtX(x, 0.01 * H);
      if (s.n >= 6 && s.spanY > 0.018 * H) {
        const metric = s.spanY + 0.8 * s.spanZ;
        if (metric < bestWristMetric) {
          bestWristMetric = metric;
          xWrist = x;
          yWrist = s.midY;
          zWrist = s.midZ;
        }
      }
    }
    if (!Number.isFinite(bestWristMetric)) {
      xWrist = Math.max(xShoulder + 0.2 * H, maxArmX - 0.105 * H);
      const sw = sampleArmAtX(xWrist);
      yWrist = sw.midY;
      zWrist = sw.midZ;
    }

    xElbow = xShoulder + upperArmRatio * (xWrist - xShoulder);
    const se = sampleArmAtX(xElbow, 0.015 * H);
    yElbow = se.n >= 4 ? se.midY : 0.5 * (yShoulder + yWrist);
    zElbow = se.n >= 4 ? se.midZ : 0.5 * (zShoulder + zWrist);
    handLen = Math.max(0.06 * H, maxArmX - xWrist);
  }

  // 4. Neck & Head (find true narrowest neck cylinder using width + depth, then detect chin overhang)
  let bestNeckMetric = Infinity;
  let yNeckMid = 0.865 * H;
  let zNeckMid = -0.02 * H;
  let neckZMax = 0;
  let neckXMax = 0.05 * H;
  const neckSlices: Array<{ y: number; xMax: number; zMin: number; zMax: number }> = [];

  for (let y = yShoulder + 0.02 * H; y <= 0.92 * H; y += 0.006 * H) {
    let xMax = 0,
      zMin = Infinity,
      zMax = -Infinity,
      n = 0;
    for (let i = 0; i < vertCount; i++) {
      const ax = Math.abs(alignedPos[i * 3]);
      const py = alignedPos[i * 3 + 1];
      const pz = alignedPos[i * 3 + 2];
      if (ax < 0.095 * H && Math.abs(py - y) < 0.007 * H) {
        if (ax > xMax) xMax = ax;
        if (pz < zMin) zMin = pz;
        if (pz > zMax) zMax = pz;
        n++;
      }
    }
    if (n >= 6 && xMax > 0.015 * H) {
      neckSlices.push({ y, xMax, zMin, zMax });
      const metric = xMax + 0.7 * (zMax - zMin);
      if (metric < bestNeckMetric) {
        bestNeckMetric = metric;
        yNeckMid = y;
        zNeckMid = 0.5 * (zMin + zMax);
        neckZMax = zMax;
        neckXMax = xMax;
      }
    }
  }

  // Detect chin / skull-base height: first slice above yNeckMid where Z jumps forward into chin or X widens into jaw
  let yChin = Math.min(0.92 * H, yNeckMid + 0.018 * H);
  for (const sl of neckSlices) {
    if (sl.y > yNeckMid + 0.003 * H) {
      if (sl.zMax > neckZMax + 0.018 * H || sl.xMax > neckXMax + 0.01 * H) {
        yChin = sl.y;
        break;
      }
    }
  }

  const yNeck = Math.max(yShoulder + 0.025 * H, yNeckMid - 0.022 * H);
  const yHead = clamp(yChin, yNeck + 0.025 * H, 0.92 * H);

  // 5. Torso vertebral Z-line (cap depth at ribcage thickness 0.112*H so breasts don't pull Spine2 forward ahead of shoulders)
  const sampleSpineZAtY = (y: number): number => {
    let zMin = Infinity,
      zMax = -Infinity,
      n = 0;
    for (let i = 0; i < vertCount; i++) {
      const ax = Math.abs(alignedPos[i * 3]);
      const py = alignedPos[i * 3 + 1];
      const pz = alignedPos[i * 3 + 2];
      if (ax < 0.075 * H && Math.abs(py - y) < 0.02 * H) {
        if (pz < zMin) zMin = pz;
        if (pz > zMax) zMax = pz;
        n++;
      }
    }
    if (n < 4) return -0.02 * H;
    const ribDepth = Math.min(zMax - zMin, 0.112 * H);
    return zMin + 0.42 * ribDepth;
  };

  const yHips = yCrotch + 0.08 * H;
  const zHips = sampleSpineZAtY(yHips);
  const spineSpan = yNeck - yHips;
  const ySpine = yHips + spineRatios[0] * spineSpan;
  const ySpine1 = yHips + spineRatios[1] * spineSpan;
  const ySpine2 = yHips + spineRatios[2] * spineSpan;
  const zSpine = sampleSpineZAtY(ySpine);
  const zSpine1 = sampleSpineZAtY(ySpine1);
  const zSpine2 = sampleSpineZAtY(ySpine2);

  // Align humeral head slightly anterior of rear deltoid midpoint so shoulder rotations stay centered on the torso
  zShoulder = zShoulder + 0.008 * H;
  const xClav = 0.34 * xShoulder;
  const yClav = yShoulder + 0.006 * H;
  const zClav = 0.55 * zSpine2 + 0.45 * zShoulder;

  // 6. Breast & glute peaks for jiggle bones
  const chestCandidates: Array<[number, number, number]> = [];
  for (let i = 0; i < vertCount; i++) {
    const px = alignedPos[i * 3];
    const py = alignedPos[i * 3 + 1];
    const pz = alignedPos[i * 3 + 2];
    if (
      px > 0.015 * H &&
      px < xShoulder * 0.88 &&
      py > ySpine1 - 0.01 * H &&
      py < yShoulder - 0.01 * H &&
      pz > 0
    ) {
      chestCandidates.push([px, py, pz]);
    }
  }
  chestCandidates.sort((a, b) => b[2] - a[2]);
  let breastPosL: Vec3 = [0.044 * H, ySpine2, 0.04 * H];
  if (chestCandidates.length >= 5) {
    const topN = Math.min(20, Math.max(5, Math.floor(chestCandidates.length * 0.08)));
    let sx = 0,
      sy = 0,
      sz = 0;
    for (let k = 0; k < topN; k++) {
      sx += chestCandidates[k][0];
      sy += chestCandidates[k][1];
      sz += chestCandidates[k][2];
    }
    breastPosL = [
      (sx / topN) * 0.92,
      sy / topN,
      sz / topN - 0.048 * H,
    ];
  }

  const worldPos: Record<string, Vec3> = {
    'mixamorig:Hips': [0, yHips, zHips],
    'mixamorig:Spine': [0, ySpine, zSpine],
    'mixamorig:Spine1': [0, ySpine1, zSpine1],
    'mixamorig:Spine2': [0, ySpine2, zSpine2],
    'mixamorig:Neck': [0, yNeck, zNeckMid],
    'mixamorig:Head': [0, yHead, zNeckMid],
    'mixamorig:LeftShoulder': [xClav, yClav, zClav],
    'mixamorig:LeftArm': [xShoulder, yShoulder, zShoulder],
    'mixamorig:LeftForeArm': [xElbow, yElbow, zElbow],
    'mixamorig:LeftHand': [xWrist, yWrist, zWrist],
    'mixamorig:RightShoulder': [-xClav, yClav, zClav],
    'mixamorig:RightArm': [-xShoulder, yShoulder, zShoulder],
    'mixamorig:RightForeArm': [-xElbow, yElbow, zElbow],
    'mixamorig:RightHand': [-xWrist, yWrist, zWrist],
    'mixamorig:LeftUpLeg': [xHip, yHipJoint, zHip],
    'mixamorig:LeftLeg': [xKnee, yKnee, zKnee],
    'mixamorig:LeftFoot': [xAnkle, yAnkle, zAnkle],
    'mixamorig:LeftToeBase': [xToe, yToe, zToe],
    'mixamorig:RightUpLeg': [-xHip, yHipJoint, zHip],
    'mixamorig:RightLeg': [-xKnee, yKnee, zKnee],
    'mixamorig:RightFoot': [-xAnkle, yAnkle, zAnkle],
    'mixamorig:RightToeBase': [-xToe, yToe, zToe],
    B_BREAST_L: breastPosL,
    B_BREAST_R: [-breastPosL[0], breastPosL[1], breastPosL[2]],
    B_GLUTE_L: [xHip * 0.85, yCrotch + 0.03 * H, zHips - 0.04 * H],
    B_GLUTE_R: [-xHip * 0.85, yCrotch + 0.03 * H, zHips - 0.04 * H],
  };

  return { worldPos, handLen };
}

/**
 * Re-pose an SbeDocument's skeleton into T-pose.
 * When `externalGlb` is provided, fits joint world positions directly to the external GLB's
 * actual anatomy (spread legs, armpit, elbow, wrist, neck, breasts), using `hint` for internal ratios.
 * Otherwise uses `hint` normalized positions or standard T-pose fallback.
 */
export function applyTPoseSkeletonToDoc(
  doc: SbeDocument,
  hint?: DistilledSkeletonHint | null,
  externalGlb?: LoadedExternalGlb | null,
  flip180Y = false
): SbeDocument {
  const out = cloneDoc(doc);
  const H = out.heightTarget || 1.6;

  let worldPos: Record<string, Vec3> = {};
  let handLen = 0.095 * H;

  if (externalGlb) {
    const alignedPos = computeAlignedPositions(externalGlb, flip180Y);
    const fitted = fitTPoseJointsToAlignedMesh(alignedPos, H, hint);
    worldPos = fitted.worldPos;
    handLen = fitted.handLen;
  } else {
    for (const [bId, norm] of Object.entries(DEFAULT_TPOSE_JOINTS_NORM)) {
      worldPos[bId] = [norm[0] * H, norm[1] * H, norm[2] * H];
    }
    if (hint?.joints) {
      for (const [bId, norm] of Object.entries(hint.joints)) {
        worldPos[bId] = [norm[0] * H, norm[1] * H, norm[2] * H];
      }
    }
    const spine2 = worldPos['mixamorig:Spine2'];
    const hips = worldPos['mixamorig:Hips'];
    if (!worldPos['B_BREAST_L']) {
      worldPos['B_BREAST_L'] = [spine2[0] + 0.045 * H, spine2[1], spine2[2] + 0.055 * H];
    }
    if (!worldPos['B_BREAST_R']) {
      worldPos['B_BREAST_R'] = [spine2[0] - 0.045 * H, spine2[1], spine2[2] + 0.055 * H];
    }
    if (!worldPos['B_GLUTE_L']) {
      worldPos['B_GLUTE_L'] = [hips[0] + 0.05 * H, hips[1] - 0.015 * H, hips[2] - 0.055 * H];
    }
    if (!worldPos['B_GLUTE_R']) {
      worldPos['B_GLUTE_R'] = [hips[0] - 0.05 * H, hips[1] - 0.015 * H, hips[2] - 0.055 * H];
    }
  }

  for (const b of out.skeleton.bones) {
    const pos = worldPos[b.id];
    if (!pos) continue;

    b.restRotation = [0, 0, 0, 1];
    if (!b.parent || !worldPos[b.parent]) {
      b.restOffset = [pos[0], pos[1], pos[2]];
    } else {
      const pPos = worldPos[b.parent];
      b.restOffset = vec3Sub(pos, pPos);
    }

    const childId = PRIMARY_CHILD[b.id];
    if (childId && worldPos[childId]) {
      b.length = Math.max(0.02, vec3Dist(pos, worldPos[childId]));
    } else if (b.id === 'mixamorig:Head') {
      b.length = Math.max(0.06 * H, H - pos[1]);
      b.endDirection = [0, 1, 0];
    } else if (b.id === 'mixamorig:LeftHand') {
      b.length = handLen;
      b.endDirection = [1, 0, 0];
    } else if (b.id === 'mixamorig:RightHand') {
      b.length = handLen;
      b.endDirection = [-1, 0, 0];
    } else if (b.id === 'mixamorig:LeftToeBase' || b.id === 'mixamorig:RightToeBase') {
      b.length = 0.042 * H;
      b.endDirection = [0, 0, 1];
    } else if (b.id === 'B_BREAST_L' || b.id === 'B_BREAST_R') {
      b.length = 0.048 * H;
      b.endDirection = [0, 0, 1];
    } else if (b.id === 'B_GLUTE_L' || b.id === 'B_GLUTE_R') {
      b.length = 0.04 * H;
      b.endDirection = [0, 0, -1];
    }
  }

  return out;
}

export interface ExternalSkinOptions {
  weightProfile: DistilledWeightProfile | null;
  flip180Y?: boolean;
  smoothPasses?: number;
  /** Smoothly pronate supinated (palm-forward) forearms & hands +90° around X so palms face down (-Y) like VRM/Mixamo T-pose */
  pronateHands?: boolean;
}

/**
 * Detect whether a T-pose external GLB has palms facing forward (+Z, tall in Y & thin in Z)
 * instead of standard VRM/Mixamo palms-down (-Y, flat in Y & wide in Z).
 */
export function detectPalmForward(
  glb: LoadedExternalGlb,
  flip180Y = false,
  heightTarget = 1.6
): boolean {
  const H = heightTarget || 1.6;
  const pos = computeAlignedPositions(glb, flip180Y);
  const vertCount = glb.verts;

  let maxArmX = 0;
  for (let i = 0; i < vertCount; i++) {
    const py = pos[i * 3 + 1];
    if (py > 0.68 * H && py < 0.91 * H) {
      const ax = Math.abs(pos[i * 3]);
      if (ax > maxArmX) maxArmX = ax;
    }
  }
  if (maxArmX < 0.32 * H) return false;

  const handStartX = maxArmX - 0.11 * H;
  let yMin = Infinity,
    yMax = -Infinity,
    zMin = Infinity,
    zMax = -Infinity,
    n = 0;
  for (let i = 0; i < vertCount; i++) {
    const px = pos[i * 3];
    const py = pos[i * 3 + 1];
    const pz = pos[i * 3 + 2];
    if (px > handStartX && py > 0.68 * H && py < 0.91 * H) {
      if (py < yMin) yMin = py;
      if (py > yMax) yMax = py;
      if (pz < zMin) zMin = pz;
      if (pz > zMax) zMax = pz;
      n++;
    }
  }
  if (n < 12) return false;
  const spanY = yMax - yMin;
  const spanZ = zMax - zMin;
  return spanY > spanZ * 1.35;
}

function anatomicalRadiusScale(boneId: string): number {
  if (
    boneId === 'mixamorig:Hips' ||
    boneId === 'mixamorig:Spine' ||
    boneId === 'mixamorig:Spine1' ||
    boneId === 'mixamorig:Spine2'
  ) {
    return 1.35;
  }
  if (boneId === 'mixamorig:Head') {
    return 1.15;
  }
  if (boneId === 'mixamorig:LeftShoulder' || boneId === 'mixamorig:RightShoulder') {
    return 0.65;
  }
  if (
    boneId.includes('Hand') ||
    boneId.includes('Foot') ||
    boneId.includes('ToeBase')
  ) {
    return 0.85;
  }
  return 0.95;
}

/**
 * Skin an external GLB mesh onto `doc`'s skeleton using either a distilled VRM/GLB
 * `DistilledWeightProfile` (directional t, theta sampling) or an analytical distance fallback,
 * with strict anatomical zone gating, optional forearm/hand pronation, and seam-welded smoothing.
 */
export function skinExternalGlbMesh(
  glb: LoadedExternalGlb,
  doc: SbeDocument,
  options: ExternalSkinOptions
): GeneratedMeshData {
  const { weightProfile, flip180Y = false, smoothPasses = 2, pronateHands = false } = options;

  const activeBones = getActiveBones(doc);
  const boneOrder = activeBones.map((b) => b.id);
  const boneIndexMap = new Map<BoneId, number>();
  boneOrder.forEach((id, i) => boneIndexMap.set(id, i));

  const evalMap = evaluateSkeleton(doc);
  const structuralBones = activeBones.filter((b) => !b.isJiggle && evalMap.has(b.id));

  const alignMat = buildAlignmentMatrix(glb.suggestedAlignment, flip180Y);
  const normalMat = new THREE.Matrix3().getNormalMatrix(alignMat);

  const vertCount = glb.verts;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const tmpV = new THREE.Vector3();
  const tmpN = new THREE.Vector3();

  for (let i = 0; i < vertCount; i++) {
    tmpV
      .set(glb.rawPositions[i * 3], glb.rawPositions[i * 3 + 1], glb.rawPositions[i * 3 + 2])
      .applyMatrix4(alignMat);
    positions[i * 3] = tmpV.x;
    positions[i * 3 + 1] = tmpV.y;
    positions[i * 3 + 2] = tmpV.z;

    tmpN
      .set(glb.rawNormals[i * 3], glb.rawNormals[i * 3 + 1], glb.rawNormals[i * 3 + 2])
      .applyMatrix3(normalMat)
      .normalize();
    normals[i * 3] = tmpN.x;
    normals[i * 3 + 1] = tmpN.y;
    normals[i * 3 + 2] = tmpN.z;
  }

  const lArmEv = evalMap.get('mixamorig:LeftArm');
  const lForeEv = evalMap.get('mixamorig:LeftForeArm');
  const lHandEv = evalMap.get('mixamorig:LeftHand');
  const xShoulder = Math.abs(lArmEv?.headPos[0] ?? 0.16);
  const yShoulder = lArmEv?.headPos[1] ?? 1.30;
  const zShoulder = lArmEv?.headPos[2] ?? -0.05;
  const yNeck = evalMap.get('mixamorig:Neck')?.headPos[1] ?? 1.37;
  const yHead = evalMap.get('mixamorig:Head')?.headPos[1] ?? 1.44;
  const yHipJoint = evalMap.get('mixamorig:LeftUpLeg')?.headPos[1] ?? 0.84;
  const yHips = evalMap.get('mixamorig:Hips')?.headPos[1] ?? 0.89;
  const yCrotch = yHipJoint - 0.045 * (doc.heightTarget || 1.6);
  const armpitFloorY = yShoulder - 0.075;

  // Optional anatomical forearm pronation (+90° around +X from elbow to wrist, rigid +90° on hand)
  // Turns thumb (+Y -> +Z forward) and palm (+Z -> -Y down) to match VRM/Mixamo T-pose bind!
  if (pronateHands && lForeEv && lHandEv) {
    const xElbow = Math.abs(lForeEv.headPos[0]);
    const xWrist = Math.abs(lHandEv.headPos[0]);
    const foreSpan = Math.max(0.05, xWrist - xElbow);
    const yElbow = lForeEv.headPos[1];
    const zElbow = lForeEv.headPos[2];
    const yWrist = lHandEv.headPos[1];
    const zWrist = lHandEv.headPos[2];

    for (let i = 0; i < vertCount; i++) {
      const ax = Math.abs(positions[i * 3]);
      const py = positions[i * 3 + 1];
      if (ax <= xElbow || py < armpitFloorY || py > yShoulder + 0.14) continue;

      const u = clamp((ax - xElbow) / foreSpan, 0, 1);
      const angle = smoothstep(u) * (Math.PI * 0.5);
      const c = Math.cos(angle);
      const s = Math.sin(angle);

      const ay = yElbow + (yWrist - yElbow) * u;
      const az = zElbow + (zWrist - zElbow) * u;
      const dy = py - ay;
      const dz = positions[i * 3 + 2] - az;

      positions[i * 3 + 1] = ay + dy * c - dz * s;
      positions[i * 3 + 2] = az + dy * s + dz * c;

      const ny = normals[i * 3 + 1];
      const nz = normals[i * 3 + 2];
      normals[i * 3 + 1] = ny * c - nz * s;
      normals[i * 3 + 2] = ny * s + nz * c;
    }
  }

  const breastLEv = evalMap.get('B_BREAST_L');
  const breastREv = evalMap.get('B_BREAST_R');
  const jiggleEnabled = doc.skeleton.jiggleBones;

  const torsoSet = new Set([
    'mixamorig:Hips',
    'mixamorig:Spine',
    'mixamorig:Spine1',
    'mixamorig:Spine2',
  ]);
  const armChainSet = new Set([
    'mixamorig:LeftShoulder',
    'mixamorig:LeftArm',
    'mixamorig:LeftForeArm',
    'mixamorig:LeftHand',
    'mixamorig:RightShoulder',
    'mixamorig:RightArm',
    'mixamorig:RightForeArm',
    'mixamorig:RightHand',
  ]);
  const legChainSet = new Set([
    'mixamorig:LeftUpLeg',
    'mixamorig:LeftLeg',
    'mixamorig:LeftFoot',
    'mixamorig:LeftToeBase',
    'mixamorig:RightUpLeg',
    'mixamorig:RightLeg',
    'mixamorig:RightFoot',
    'mixamorig:RightToeBase',
  ]);

  const spine2Idx = getBoneIndex(boneIndexMap, 'mixamorig:Spine2', 0);
  const spine1Idx = getBoneIndex(boneIndexMap, 'mixamorig:Spine1', spine2Idx);
  const hipsIdx = getBoneIndex(boneIndexMap, 'mixamorig:Hips', 0);
  const headIdx = getBoneIndex(boneIndexMap, 'mixamorig:Head', spine2Idx);

  /**
   * Enforce anatomical region invariants on a vertex's weight map (keyed by boneIndex)
   * so arms/shoulders can never pull waist/hips/breasts, and L/R limbs never cross-contaminate.
   */
  const sanitizeVertexWeights = (
    px: number,
    py: number,
    pz: number,
    entries: BoneWeightEntry[],
    fallbackIdx: number
  ): NormalizedWeights4 => {
    const ax = Math.abs(px);
    const byBone = new Map<string, number>();
    for (const e of entries) {
      if (e.weight <= 1e-6) continue;
      const bId = boneOrder[e.boneIndex];
      if (!bId) continue;
      byBone.set(bId, (byBone.get(bId) ?? 0) + e.weight);
    }

    const reassign = (fromId: string, toId: string, keepFraction = 0) => {
      const val = byBone.get(fromId);
      if (!val || val <= 1e-6) return;
      const moved = val * (1 - keepFraction);
      if (keepFraction <= 1e-5) byBone.delete(fromId);
      else byBone.set(fromId, val * keepFraction);
      byBone.set(toId, (byBone.get(toId) ?? 0) + moved);
    };

    // 1. Strict L/R separation outside center seam
    if (px > 0.022) {
      for (const k of Array.from(byBone.keys())) {
        if (k.includes('Right') || k.endsWith('_R')) {
          reassign(k, legChainSet.has(k) || k.includes('GLUTE') ? 'mixamorig:Hips' : 'mixamorig:Spine2');
        }
      }
    } else if (px < -0.022) {
      for (const k of Array.from(byBone.keys())) {
        if (k.includes('Left') || k.endsWith('_L')) {
          reassign(k, legChainSet.has(k) || k.includes('GLUTE') ? 'mixamorig:Hips' : 'mixamorig:Spine2');
        }
      }
    }

    // 2. Below armpit floor: zero arm/shoulder/neck/head weights (prevents waist spikes & lower breast tears!)
    if (py < armpitFloorY) {
      const torsoTarget = py < yShoulder - 0.16 ? 'mixamorig:Spine1' : 'mixamorig:Spine2';
      for (const k of Array.from(byBone.keys())) {
        if (armChainSet.has(k) || k === 'mixamorig:Neck' || k === 'mixamorig:Head') {
          reassign(k, torsoTarget, 0);
        }
      }
    } else if (py < armpitFloorY + 0.04 && ax < xShoulder - 0.005) {
      // Smooth fade of arm/shoulder weights in upper armpit wall
      const keep = smoothstep((py - armpitFloorY) / 0.04);
      for (const k of Array.from(byBone.keys())) {
        if (armChainSet.has(k)) {
          reassign(k, 'mixamorig:Spine2', keep);
        }
      }
    }

    // 3. Anterior chest / pectoral protection: keep Shoulder/Arm off the front breast dome
    if (ax < xShoulder - 0.018 && pz > zShoulder + 0.085 && py < yNeck - 0.01) {
      for (const k of Array.from(byBone.keys())) {
        if (k.includes('Arm') || k.includes('Hand')) {
          reassign(k, 'mixamorig:Spine2', 0);
        } else if (k.includes('Shoulder')) {
          const clavicleFade = smoothstep((py - (yShoulder - 0.02)) / 0.05) * 0.25;
          reassign(k, 'mixamorig:Spine2', clavicleFade);
        }
      }
    }

    // 4. Outstretched arm isolation: strip torso/neck/head/breast once past deltoid
    if (ax > xShoulder + 0.045 && py > armpitFloorY) {
      const armFallback = px >= 0 ? 'mixamorig:LeftArm' : 'mixamorig:RightArm';
      for (const k of Array.from(byBone.keys())) {
        if (
          k === 'mixamorig:Hips' ||
          k === 'mixamorig:Spine' ||
          k === 'mixamorig:Spine1' ||
          k === 'mixamorig:Neck' ||
          k === 'mixamorig:Head' ||
          k.startsWith('B_') ||
          legChainSet.has(k)
        ) {
          reassign(k, armFallback, 0);
        }
        if (ax > xShoulder + 0.095 && (k === 'mixamorig:Spine2' || k.includes('Shoulder'))) {
          reassign(k, armFallback, 0);
        }
      }
    }

    // 5. Strict Head vs Neck isolation (matches VRM: Neck stays strictly on neck cylinder, 0% on chin/face/skull)
    if (ax < 0.12) {
      const zNeck = evalMap.get('mixamorig:Neck')?.headPos[2] ?? zShoulder;
      const onChinOrFace = py >= yHead - 0.01 && pz > zNeck + 0.048;
      if (py >= yHead + 0.006 || onChinOrFace) {
        for (const k of Array.from(byBone.keys())) {
          if (k !== 'mixamorig:Head') {
            reassign(k, 'mixamorig:Head', 0);
          }
        }
      } else if (py >= yHead - 0.018) {
        // Short collar blend right under skull base
        const keepNeck = 1 - smoothstep((py - (yHead - 0.018)) / 0.024);
        for (const k of Array.from(byBone.keys())) {
          if (k === 'mixamorig:Neck') {
            reassign(k, 'mixamorig:Head', keepNeck);
          } else if (k !== 'mixamorig:Head') {
            reassign(k, 'mixamorig:Head', 0);
          }
        }
      }
    }

    // 6. Smooth pelvis-to-thigh transition around yHipJoint
    if (py > yHips + 0.03) {
      for (const k of Array.from(byBone.keys())) {
        if (legChainSet.has(k)) {
          reassign(k, 'mixamorig:Hips', 0);
        }
      }
    } else if (py > yHipJoint && py <= yHips + 0.03) {
      // Fade leg influence smoothly across [yHipJoint .. yHips + 0.03]
      const keepLeg = 1 - smoothstep((py - yHipJoint) / Math.max(0.03, yHips + 0.03 - yHipJoint));
      for (const k of Array.from(byBone.keys())) {
        if (legChainSet.has(k)) {
          reassign(k, 'mixamorig:Hips', keepLeg);
        }
      }
    } else if (py < yCrotch - 0.02) {
      const legFallback = px >= 0 ? 'mixamorig:LeftUpLeg' : 'mixamorig:RightUpLeg';
      for (const k of Array.from(byBone.keys())) {
        if (k !== 'mixamorig:Hips' && !legChainSet.has(k)) {
          reassign(k, legFallback, 0);
        }
        if (py < yCrotch - 0.09 && k === 'mixamorig:Hips') {
          reassign(k, legFallback, 0);
        }
      }
    }

    // 7. Smooth analytical/distilled breast dome jiggle blend when jiggle bones are active
    if (jiggleEnabled && py > yShoulder - 0.22 && py < yShoulder - 0.01 && ax < xShoulder - 0.005) {
      const bEv = px >= 0 ? breastLEv : breastREv;
      const bId = px >= 0 ? 'B_BREAST_L' : 'B_BREAST_R';
      if (bEv && boneIndexMap.has(bId) && pz > bEv.headPos[2] - 0.01) {
        const cx = bEv.headPos[0];
        const cy = bEv.headPos[1];
        const cz = bEv.headPos[2] + bEv.length * 0.45;
        const dEllip = Math.hypot(
          (px - cx) / 0.082,
          (py - cy) / 0.078,
          (pz - cz) / 0.095
        );
        if (dEllip < 1.0 && !byBone.has(bId)) {
          const wB = 0.68 * (1 - smoothstep(dEllip));
          for (const [k, v] of Array.from(byBone.entries())) {
            byBone.set(k, v * (1 - wB));
          }
          byBone.set(bId, wB);
        }
      }
    }

    const outEntries: BoneWeightEntry[] = [];
    for (const [bId, w] of byBone.entries()) {
      const idx = boneIndexMap.get(bId);
      if (idx !== undefined && w > 1e-6) {
        outEntries.push({ boneIndex: idx, weight: w });
      }
    }
    return normalizeWeights4(outEntries, fallbackIdx);
  };

  const skinList: NormalizedWeights4[] = new Array(vertCount);
  const vertexBoneIds: BoneId[] = new Array(vertCount);

  for (let i = 0; i < vertCount; i++) {
    const px = positions[i * 3];
    const py = positions[i * 3 + 1];
    const pz = positions[i * 3 + 2];
    const ax = Math.abs(px);
    const p: Vec3 = [px, py, pz];

    const inArmTube = ax > xShoulder + 0.015 && py >= armpitFloorY && py <= yShoulder + 0.11;
    const belowArmpit = py < armpitFloorY;
    const inLegsOnly = py < yCrotch - 0.015;
    const abovePelvis = py > yHips + 0.03;
    const onHead = py > yHead + 0.01 && ax < 0.12;

    let bestBoneId: BoneId = 'mixamorig:Hips';
    let bestScore = Infinity;
    let bestT = 0;
    const candidates: Array<{ boneId: BoneId; score: number }> = [];

    for (const b of structuralBones) {
      const isLeft = b.id.includes('Left');
      const isRight = b.id.includes('Right');
      if (isLeft && px < -0.008) continue;
      if (isRight && px > 0.008) continue;

      const isArmChain = armChainSet.has(b.id);
      const isLegChain = legChainSet.has(b.id);
      const isTorso = torsoSet.has(b.id);
      const isShoulder = b.id === 'mixamorig:LeftShoulder' || b.id === 'mixamorig:RightShoulder';

      if (inArmTube && !isArmChain) continue;
      if (belowArmpit && (isArmChain || b.id === 'mixamorig:Neck' || b.id === 'mixamorig:Head')) {
        continue;
      }
      if (inLegsOnly && !isLegChain) continue;
      if (abovePelvis && isLegChain) continue;
      if (onHead && b.id !== 'mixamorig:Head' && b.id !== 'mixamorig:Neck') continue;

      // Restrict Shoulder (clavicle) bone strictly to upper acromion/collarbone cap, never front breasts or ribcage
      if (isShoulder) {
        if (
          ax < 0.045 ||
          ax > xShoulder + 0.015 ||
          py < yShoulder - 0.025 ||
          py > yNeck + 0.025 ||
          pz > zShoulder + 0.085
        ) {
          continue;
        }
      }

      // Prevent UpperArm from claiming torso/pectoral vertices medial to the armpit
      if ((b.id === 'mixamorig:LeftArm' || b.id === 'mixamorig:RightArm') && ax < xShoulder - 0.02) {
        continue;
      }

      const ev = evalMap.get(b.id)!;
      const rx = px - ev.headPos[0];
      const ry = py - ev.headPos[1];
      const rz = pz - ev.headPos[2];
      const len = Math.max(1e-4, ev.length);
      const tRaw = (rx * ev.axis[0] + ry * ev.axis[1] + rz * ev.axis[2]) / len;
      const tClamped = clamp(tRaw, 0, 1);

      const cx = ev.headPos[0] + ev.axis[0] * tClamped * len;
      const cy = ev.headPos[1] + ev.axis[1] * tClamped * len;
      const cz = ev.headPos[2] + ev.axis[2] * tClamped * len;
      const dist = Math.hypot(px - cx, py - cy, pz - cz);

      let penalty = 0;
      if (isTorso && ax > xShoulder + 0.005 && py > armpitFloorY) {
        penalty += 0.15;
      }

      const score = dist / anatomicalRadiusScale(b.id) + penalty;
      candidates.push({ boneId: b.id, score });

      if (score < bestScore) {
        bestScore = score;
        bestBoneId = b.id;
        bestT = tClamped;
      }
    }

    vertexBoneIds[i] = bestBoneId;
    const domEv = evalMap.get(bestBoneId)!;
    const fallbackIdx = getBoneIndex(
      boneIndexMap,
      bestBoneId,
      onHead ? headIdx : belowArmpit ? (py < yHips ? hipsIdx : spine1Idx) : spine2Idx
    );

    let entries: BoneWeightEntry[] | null = null;
    if (weightProfile) {
      const rel = vec3Sub(p, domEv.headPos);
      const lx = vec3Dot(rel, domEv.frameRight);
      const lz = vec3Dot(rel, domEv.frameForward);
      let theta = Math.atan2(lz, lx);
      if (theta < 0) theta += Math.PI * 2;
      entries = sampleDistilledSegmentWeights(
        weightProfile,
        bestBoneId,
        bestT,
        theta,
        boneIndexMap,
        jiggleEnabled
      );
    }

    if (!entries || entries.length === 0) {
      candidates.sort((a, b) => a.score - b.score);
      const top = candidates.slice(0, 3);
      entries = top.map((c) => ({
        boneIndex: getBoneIndex(boneIndexMap, c.boneId, fallbackIdx),
        weight: 1 / (c.score * c.score * c.score + 1e-5),
      }));
    }

    skinList[i] = sanitizeVertexWeights(px, py, pz, entries, fallbackIdx);
  }

  // Seam-welded Laplacian smoothing + post-sanitization so joint creases deform smoothly without leaking
  const passes = Math.max(0, Math.min(6, Math.round(smoothPasses)));
  if (passes > 0 && vertCount > 0) {
    const posGroups = new Map<string, number[]>();
    const vertToRep = new Int32Array(vertCount);
    const reps: number[] = [];

    for (let i = 0; i < vertCount; i++) {
      const key = `${Math.round(positions[i * 3] * 5000)},${Math.round(positions[i * 3 + 1] * 5000)},${Math.round(positions[i * 3 + 2] * 5000)}`;
      let g = posGroups.get(key);
      if (!g) {
        g = [];
        posGroups.set(key, g);
        reps.push(i);
      }
      g.push(i);
      vertToRep[i] = g[0];
    }

    const adj = new Map<number, Set<number>>();
    const addEdge = (a: number, b: number) => {
      const ra = vertToRep[a];
      const rb = vertToRep[b];
      if (ra === rb) return;
      let sa = adj.get(ra);
      if (!sa) {
        sa = new Set();
        adj.set(ra, sa);
      }
      sa.add(rb);
      let sb = adj.get(rb);
      if (!sb) {
        sb = new Set();
        adj.set(rb, sb);
      }
      sb.add(ra);
    };

    for (let t = 0; t + 2 < glb.indices.length; t += 3) {
      const a = glb.indices[t];
      const b = glb.indices[t + 1];
      const c = glb.indices[t + 2];
      addEdge(a, b);
      addEdge(b, c);
      addEdge(c, a);
    }

    const alpha = 0.38;
    for (let pass = 0; pass < passes; pass++) {
      const nextRepWeights = new Map<number, NormalizedWeights4>();
      for (const rep of reps) {
        const neighbors = adj.get(rep);
        if (!neighbors || neighbors.size === 0) {
          nextRepWeights.set(rep, skinList[rep]);
          continue;
        }
        const accum = new Map<number, number>();
        const cur = skinList[rep];
        for (let k = 0; k < 4; k++) {
          if (cur.weights[k] > 1e-6) {
            accum.set(cur.indices[k], (accum.get(cur.indices[k]) ?? 0) + cur.weights[k] * (1 - alpha));
          }
        }
        const nScale = alpha / neighbors.size;
        for (const nb of neighbors) {
          const nw = skinList[nb];
          for (let k = 0; k < 4; k++) {
            if (nw.weights[k] > 1e-6) {
              accum.set(nw.indices[k], (accum.get(nw.indices[k]) ?? 0) + nw.weights[k] * nScale);
            }
          }
        }
        const entries: BoneWeightEntry[] = [];
        for (const [bIdx, w] of accum.entries()) {
          entries.push({ boneIndex: bIdx, weight: w });
        }
        nextRepWeights.set(
          rep,
          sanitizeVertexWeights(
            positions[rep * 3],
            positions[rep * 3 + 1],
            positions[rep * 3 + 2],
            entries,
            cur.indices[0]
          )
        );
      }

      for (const group of posGroups.values()) {
        const w = nextRepWeights.get(group[0])!;
        for (const idx of group) {
          skinList[idx] = w;
        }
      }
    }
  }

  const skinIndices = new Uint16Array(vertCount * 4);
  const skinWeights = new Float32Array(vertCount * 4);
  for (let i = 0; i < vertCount; i++) {
    const s = skinList[i];
    skinIndices[i * 4] = s.indices[0];
    skinIndices[i * 4 + 1] = s.indices[1];
    skinIndices[i * 4 + 2] = s.indices[2];
    skinIndices[i * 4 + 3] = s.indices[3];
    skinWeights[i * 4] = s.weights[0];
    skinWeights[i * 4 + 1] = s.weights[1];
    skinWeights[i * 4 + 2] = s.weights[2];
    skinWeights[i * 4 + 3] = s.weights[3];
    vertexBoneIds[i] = boneOrder[s.indices[0]] ?? vertexBoneIds[i];
  }

  const trisByBone: Record<string, number> = {};
  for (let t = 0; t + 2 < glb.indices.length; t += 3) {
    const bId = vertexBoneIds[glb.indices[t]] ?? 'mixamorig:Hips';
    trisByBone[bId] = (trisByBone[bId] ?? 0) + 1;
  }

  return {
    positions,
    normals,
    uvs: new Float32Array(glb.rawUvs),
    colors: new Float32Array(glb.rawColors),
    indices: new Uint32Array(glb.indices),
    skinIndices,
    skinWeights,
    boneOrder,
    vertexBoneIds,
    trisByBone,
    totalTris: glb.tris,
    totalVerts: vertCount,
  };
}
