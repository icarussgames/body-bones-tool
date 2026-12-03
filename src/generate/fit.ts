import type {
  BoneId,
  ProfileKey,
  Quat,
  SbeDocument,
  TargetSegmentError,
  Vec3,
} from '../core/types';
import {
  clamp,
  quatFromAxisAngle,
  vec3Add,
  vec3Dist,
  vec3Dot,
  vec3Len,
  vec3Scale,
  vec3Sub,
} from '../core/math';
import {
  evaluateSkeleton,
  findBone,
  isParamLocked,
  mirrorBoneSegmentInPlace,
  PRIMARY_CHILD,
  setBoneLengthInPlace,
} from '../core/skeleton';
import { cloneDoc } from '../core/document';
import type { GeneratedMeshData } from './types';
import { generateBodyMesh } from './body';

export interface TargetMeshData {
  /** World-space (already aligned) vertex positions [x, y, z, ...] */
  positions: Float32Array;
  /** Triangle indices */
  indices: Uint32Array;
  /** Optional mixamorig joint world positions if the target GLB carries a skin */
  jointWorldPositions?: Record<string, Vec3>;
}

export interface SurfaceErrorResult {
  vertexErrors: Float32Array;
  meanErrorM: number;
  maxErrorM: number;
  perSegment: Record<string, TargetSegmentError>;
}

/**
 * Auto-align raw target GLB bounds to editor convention:
 * Y-up, facing +Z (arm span along X > depth along Z), feet on Y = 0, height = targetHeight.
 */
export function computeAutoAlignment(
  rawPositions: Float32Array,
  targetHeight = 1.6
): { scale: number; rotation: Quat; translation: Vec3 } {
  let minX = Infinity,
    maxX = -Infinity;
  let minY = Infinity,
    maxY = -Infinity;
  let minZ = Infinity,
    maxZ = -Infinity;

  for (let i = 0; i < rawPositions.length; i += 3) {
    const x = rawPositions[i];
    const y = rawPositions[i + 1];
    const z = rawPositions[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const spanX = maxX - minX;
  const spanY = Math.max(1e-4, maxY - minY);
  const spanZ = maxZ - minZ;

  // If Z span is much wider than X span (e.g. raw Tripo facing +X), rotate -90 deg around Y
  const needsRotateY = spanZ > spanX * 1.25;
  const rotation: Quat = needsRotateY ? quatFromAxisAngle([0, 1, 0], -Math.PI / 2) : [0, 0, 0, 1];
  const scale = targetHeight / spanY;

  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;

  // After rotation & scaling, place feet at Y = 0 and center X/Z at 0
  const rotCx = needsRotateY ? -cz : cx;
  const rotCz = needsRotateY ? cx : cz;

  const translation: Vec3 = [-rotCx * scale, -minY * scale, -rotCz * scale];
  return { scale, rotation, translation };
}

/**
 * Closest distance from point P to triangle (A, B, C) (Ericson, Real-Time Collision Detection).
 */
function pointTriangleDistSq(p: Vec3, a: Vec3, b: Vec3, c: Vec3): number {
  const ab = vec3Sub(b, a);
  const ac = vec3Sub(c, a);
  const ap = vec3Sub(p, a);
  const d1 = vec3Dot(ab, ap);
  const d2 = vec3Dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return vec3Dot(ap, ap);

  const bp = vec3Sub(p, b);
  const d3 = vec3Dot(ab, bp);
  const d4 = vec3Dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return vec3Dot(bp, bp);

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const proj = vec3Add(a, vec3Scale(ab, v));
    const diff = vec3Sub(p, proj);
    return vec3Dot(diff, diff);
  }

  const cp = vec3Sub(p, c);
  const d5 = vec3Dot(ab, cp);
  const d6 = vec3Dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return vec3Dot(cp, cp);

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const proj = vec3Add(a, vec3Scale(ac, w));
    const diff = vec3Sub(p, proj);
    return vec3Dot(diff, diff);
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    const proj = vec3Add(b, vec3Scale(vec3Sub(c, b), w));
    const diff = vec3Sub(p, proj);
    return vec3Dot(diff, diff);
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  const proj = vec3Add(a, vec3Add(vec3Scale(ab, v), vec3Scale(ac, w)));
  const diff = vec3Sub(p, proj);
  return vec3Dot(diff, diff);
}

const TARGET_GRID_CELL_SIZE = 0.06;
const targetGridCache = new WeakMap<Float32Array, Map<string, number[]>>();

function getOrBuildTargetGrid(target: TargetMeshData): Map<string, number[]> {
  const cached = targetGridCache.get(target.positions);
  if (cached) return cached;

  const cellSize = TARGET_GRID_CELL_SIZE;
  const grid = new Map<string, number[]>();
  const key = (ix: number, iy: number, iz: number) => `${ix},${iy},${iz}`;

  const triCount = Math.floor(target.indices.length / 3);
  const tPos = target.positions;
  const tIdx = target.indices;

  for (let t = 0; t < triCount; t++) {
    const i0 = tIdx[t * 3] * 3;
    const i1 = tIdx[t * 3 + 1] * 3;
    const i2 = tIdx[t * 3 + 2] * 3;

    const minX = Math.floor(Math.min(tPos[i0], tPos[i1], tPos[i2]) / cellSize);
    const maxX = Math.floor(Math.max(tPos[i0], tPos[i1], tPos[i2]) / cellSize);
    const minY = Math.floor(Math.min(tPos[i0 + 1], tPos[i1 + 1], tPos[i2 + 1]) / cellSize);
    const maxY = Math.floor(Math.max(tPos[i0 + 1], tPos[i1 + 1], tPos[i2 + 1]) / cellSize);
    const minZ = Math.floor(Math.min(tPos[i0 + 2], tPos[i1 + 2], tPos[i2 + 2]) / cellSize);
    const maxZ = Math.floor(Math.max(tPos[i0 + 2], tPos[i1 + 2], tPos[i2 + 2]) / cellSize);

    for (let ix = minX; ix <= maxX; ix++) {
      for (let iy = minY; iy <= maxY; iy++) {
        for (let iz = minZ; iz <= maxZ; iz++) {
          const k = key(ix, iy, iz);
          let arr = grid.get(k);
          if (!arr) {
            arr = [];
            grid.set(k, arr);
          }
          arr.push(t);
        }
      }
    }
  }

  targetGridCache.set(target.positions, grid);
  return grid;
}

/**
 * Compute surface distance from each vertex of the generated mesh to the target mesh
 * using a cached spatial hash grid over target triangles.
 */
export function computeSurfaceError(
  generated: GeneratedMeshData,
  target: TargetMeshData
): SurfaceErrorResult {
  const cellSize = TARGET_GRID_CELL_SIZE;
  const grid = getOrBuildTargetGrid(target);
  const key = (ix: number, iy: number, iz: number) => `${ix},${iy},${iz}`;
  const tPos = target.positions;
  const tIdx = target.indices;

  const vCount = generated.totalVerts;
  const vertexErrors = new Float32Array(vCount);
  const segAccum = new Map<string, { sum: number; max: number; count: number }>();

  let totalSum = 0;
  let globalMax = 0;

  for (let v = 0; v < vCount; v++) {
    const p: Vec3 = [
      generated.positions[v * 3],
      generated.positions[v * 3 + 1],
      generated.positions[v * 3 + 2],
    ];
    const cx = Math.floor(p[0] / cellSize);
    const cy = Math.floor(p[1] / cellSize);
    const cz = Math.floor(p[2] / cellSize);

    let bestSq = Infinity;
    for (let radius = 0; radius <= 2; radius++) {
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dy = -radius; dy <= radius; dy++) {
          for (let dz = -radius; dz <= radius; dz++) {
            if (
              radius > 0 &&
              Math.abs(dx) < radius &&
              Math.abs(dy) < radius &&
              Math.abs(dz) < radius
            ) {
              continue;
            }
            const bucket = grid.get(key(cx + dx, cy + dy, cz + dz));
            if (!bucket) continue;
            for (let bi = 0; bi < bucket.length; bi++) {
              const t = bucket[bi];
              const i0 = tIdx[t * 3] * 3;
              const i1 = tIdx[t * 3 + 1] * 3;
              const i2 = tIdx[t * 3 + 2] * 3;
              const dSq = pointTriangleDistSq(
                p,
                [tPos[i0], tPos[i0 + 1], tPos[i0 + 2]],
                [tPos[i1], tPos[i1 + 1], tPos[i1 + 2]],
                [tPos[i2], tPos[i2 + 1], tPos[i2 + 2]]
              );
              if (dSq < bestSq) bestSq = dSq;
            }
          }
        }
      }
      if (bestSq < (radius * cellSize) ** 2 && bestSq < Infinity) break;
    }

    const err = bestSq < Infinity ? Math.sqrt(bestSq) : 0.05;
    vertexErrors[v] = err;
    totalSum += err;
    if (err > globalMax) globalMax = err;

    const bId = generated.vertexBoneIds[v];
    let acc = segAccum.get(bId);
    if (!acc) {
      acc = { sum: 0, max: 0, count: 0 };
      segAccum.set(bId, acc);
    }
    acc.sum += err;
    if (err > acc.max) acc.max = err;
    acc.count += 1;
  }

  const perSegment: Record<string, TargetSegmentError> = {};
  for (const [bId, acc] of segAccum.entries()) {
    perSegment[bId] = {
      meanErrorM: acc.count > 0 ? acc.sum / acc.count : 0,
      maxErrorM: acc.max,
      vertexCount: acc.count,
    };
  }

  return {
    vertexErrors,
    meanErrorM: vCount > 0 ? totalSum / vCount : 0,
    maxErrorM: globalMax,
    perSegment,
  };
}

/**
 * Distance from point P to line segment AB.
 */
function pointSegmentDistSq(p: Vec3, a: Vec3, b: Vec3): number {
  const ab = vec3Sub(b, a);
  const lenSq = vec3Dot(ab, ab);
  if (lenSq < 1e-10) return vec3Dot(vec3Sub(p, a), vec3Sub(p, a));
  const t = clamp(vec3Dot(vec3Sub(p, a), ab) / lenSq, 0, 1);
  const proj = vec3Add(a, vec3Scale(ab, t));
  const d = vec3Sub(p, proj);
  return vec3Dot(d, d);
}

/**
 * Intersect target mesh triangles with a plane (planeOrigin, planeNormal),
 * returning 2D coordinates (localX along frameRight, localZ along frameForward)
 * within maxRadius of planeOrigin, excluding points closer to competing bones (e.g. arms when slicing Spine2).
 */
function sliceTargetWithPlane(
  target: TargetMeshData,
  planeOrigin: Vec3,
  planeNormal: Vec3,
  frameRight: Vec3,
  frameForward: Vec3,
  maxRadius: number,
  excludeSegments?: Array<[Vec3, Vec3]>
): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  const tPos = target.positions;
  const tIdx = target.indices;
  const triCount = Math.floor(tIdx.length / 3);
  const maxR2 = maxRadius * maxRadius;

  for (let t = 0; t < triCount; t++) {
    const i0 = tIdx[t * 3] * 3;
    const i1 = tIdx[t * 3 + 1] * 3;
    const i2 = tIdx[t * 3 + 2] * 3;

    const v0: Vec3 = [tPos[i0], tPos[i0 + 1], tPos[i0 + 2]];
    const v1: Vec3 = [tPos[i1], tPos[i1 + 1], tPos[i1 + 2]];
    const v2: Vec3 = [tPos[i2], tPos[i2 + 1], tPos[i2 + 2]];

    const d0 = vec3Dot(vec3Sub(v0, planeOrigin), planeNormal);
    const d1 = vec3Dot(vec3Sub(v1, planeOrigin), planeNormal);
    const d2 = vec3Dot(vec3Sub(v2, planeOrigin), planeNormal);

    if ((d0 > 0 && d1 > 0 && d2 > 0) || (d0 < 0 && d1 < 0 && d2 < 0)) continue;

    const edges: Array<[Vec3, number, Vec3, number]> = [
      [v0, d0, v1, d1],
      [v1, d1, v2, d2],
      [v2, d2, v0, d0],
    ];

    for (const [a, da, b, db] of edges) {
      if ((da <= 0 && db > 0) || (da >= 0 && db < 0)) {
        const denom = da - db;
        if (Math.abs(denom) < 1e-8) continue;
        const frac = da / denom;
        const hit: Vec3 = [
          a[0] + (b[0] - a[0]) * frac,
          a[1] + (b[1] - a[1]) * frac,
          a[2] + (b[2] - a[2]) * frac,
        ];
        const rel = vec3Sub(hit, planeOrigin);
        const lx = vec3Dot(rel, frameRight);
        const lz = vec3Dot(rel, frameForward);
        const r2 = lx * lx + lz * lz;
        if (r2 > maxR2) continue;

        if (excludeSegments && excludeSegments.length > 0) {
          let closerToOther = false;
          for (let ei = 0; ei < excludeSegments.length; ei++) {
            const [ea, eb] = excludeSegments[ei];
            if (pointSegmentDistSq(hit, ea, eb) < r2 * 0.72) {
              closerToOther = true;
              break;
            }
          }
          if (closerToOther) continue;
        }

        pts.push([lx, lz]);
      }
    }
  }

  return pts;
}

/**
 * Fit an ellipse + roundness to a 2D point cloud (slice points).
 */
function fitSliceEllipse(pts: Array<[number, number]>): {
  offsetX: number;
  offsetZ: number;
  radiusX: number;
  radiusZ: number;
  roundness: number;
} | null {
  if (pts.length < 6) return null;

  let minX = Infinity,
    maxX = -Infinity;
  let minZ = Infinity,
    maxZ = -Infinity;
  for (const [x, z] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;

  // Use 92nd percentile / RMS-calibrated semi-axes to avoid single-vertex outliers
  const absXs = pts.map(([x]) => Math.abs(x - cx)).sort((a, b) => a - b);
  const absZs = pts.map(([, z]) => Math.abs(z - cz)).sort((a, b) => a - b);
  const p92Idx = Math.min(pts.length - 1, Math.floor(pts.length * 0.92));

  const rx = clamp(absXs[p92Idx], 0.015, 0.25);
  const rz = clamp(absZs[p92Idx], 0.015, 0.22);

  // Estimate roundness from diagonal extent vs ellipse diagonal (sqrt(0.5) = 0.707)
  let diagSum = 0;
  let diagCount = 0;
  for (const [x, z] of pts) {
    const nx = Math.abs(x - cx) / rx;
    const nz = Math.abs(z - cz) / rz;
    if (nx > 0.45 && nz > 0.45) {
      diagSum += Math.hypot(nx, nz);
      diagCount++;
    }
  }
  let roundness = 0.85;
  if (diagCount >= 2) {
    const meanDiag = diagSum / diagCount;
    // Ellipse has meanDiag ~ 1.0; box has meanDiag ~ 1.25..1.41
    roundness = clamp(1 - (meanDiag - 1.0) / 0.35, 0.35, 0.98);
  }

  return { offsetX: cx, offsetZ: cz, radiusX: rx, radiusZ: rz, roundness };
}

/**
 * Run the 2-stage auto-fit (1: joints/lengths from landmarks/rig, 2: section least-squares)
 * writing parameters into a cloned SbeDocument while respecting `target.fit.locked`.
 */
export function autoFitDocumentToTarget(
  doc: SbeDocument,
  target: TargetMeshData
): { doc: SbeDocument; error: SurfaceErrorResult } {
  const next = cloneDoc(doc);
  const stationsPerBone = Math.max(4, next.target.fit.stationsPerBone);

  // --- Stage 1: Fit bone lengths from target joint landmarks (if available) ---
  if (target.jointWorldPositions) {
    const jpos = target.jointWorldPositions;
    for (const bone of next.skeleton.bones) {
      if (bone.isJiggle) continue;
      if (isParamLocked(next, bone.id, 'length')) continue;
      const head = jpos[bone.id];
      const childId = PRIMARY_CHILD[bone.id];
      const tail = childId ? jpos[childId] : undefined;
      if (head && tail) {
        const len = vec3Dist(head, tail);
        if (len > 0.025 && len < 0.8) {
          setBoneLengthInPlace(next, bone.id, len, false);
        }
      }
    }
  }

  // --- Stage 2: Cross-section slicing along each segmented bone ---
  const evalMap = evaluateSkeleton(next);
  const visitedRight = new Set<BoneId>();

  for (const bone of next.skeleton.bones) {
    if (!bone.segment || bone.isJiggle) continue;
    if (visitedRight.has(bone.id)) continue;
    if (isParamLocked(next, bone.id, 'segment') || isParamLocked(next, bone.id, 'segment.profile')) {
      continue;
    }

    const ev = evalMap.get(bone.id);
    if (!ev) continue;

    // Choose a sensible radial capture window per region so limbs don't capture torso
    const isTorso =
      bone.id === 'mixamorig:Hips' ||
      bone.id === 'mixamorig:Spine' ||
      bone.id === 'mixamorig:Spine1' ||
      bone.id === 'mixamorig:Spine2';
    const isLeg = bone.id.includes('Leg');
    const isNeck = bone.id === 'mixamorig:Neck';
    const captureRadius =
      bone.id === 'mixamorig:Spine2'
        ? 0.165
        : isTorso
          ? 0.20
          : isLeg
            ? 0.115
            : isNeck
              ? 0.072
              : 0.072;

    // Exclude competing neighboring bones (e.g. arms when slicing Spine2/Spine1, opposite leg when slicing legs)
    const excludeSegments: Array<[Vec3, Vec3]> = [];
    if (bone.id === 'mixamorig:Spine2' || bone.id === 'mixamorig:Spine1') {
      for (const armId of [
        'mixamorig:LeftArm',
        'mixamorig:RightArm',
        'mixamorig:LeftForeArm',
        'mixamorig:RightForeArm',
      ]) {
        const aEv = evalMap.get(armId);
        if (aEv) excludeSegments.push([aEv.headPos, aEv.tailPos]);
      }
    } else if (bone.id === 'mixamorig:LeftUpLeg' || bone.id === 'mixamorig:RightUpLeg') {
      const otherId =
        bone.id === 'mixamorig:LeftUpLeg' ? 'mixamorig:RightUpLeg' : 'mixamorig:LeftUpLeg';
      const oEv = evalMap.get(otherId);
      if (oEv) excludeSegments.push([oEv.headPos, oEv.tailPos]);
    }

    const samples: Array<{
      t: number;
      offsetX: number;
      offsetZ: number;
      radiusX: number;
      radiusZ: number;
      roundness: number;
    }> = [];

    for (let i = 0; i < stationsPerBone; i++) {
      const t = 0.08 + (i / (stationsPerBone - 1)) * 0.84;
      const origin = vec3Add(ev.headPos, vec3Scale(ev.axis, t * ev.length));
      const slicePts = sliceTargetWithPlane(
        target,
        origin,
        ev.axis,
        ev.frameRight,
        ev.frameForward,
        captureRadius,
        excludeSegments
      );
      const fit = fitSliceEllipse(slicePts);
      if (fit) {
        samples.push({ t, ...fit });
      }
    }

    if (samples.length >= 2) {
      // Reduce samples to 3 clean profile keys (t=0, t=0.45, t=1.0) or keep existing key t values
      const targetTs = bone.segment.profile.map((k) => k.t);
      const newProfile: ProfileKey[] = targetTs.map((kt) => {
        // Weighted average of nearest samples to kt
        let wSum = 0;
        let rx = 0,
          rz = 0,
          ox = 0,
          oz = 0;
        for (const s of samples) {
          const dist = Math.abs(s.t - kt);
          const w = Math.exp(-(dist * dist) / (2 * 0.18 * 0.18));
          rx += s.radiusX * w;
          rz += s.radiusZ * w;
          ox += s.offsetX * w;
          oz += s.offsetZ * w;
          wSum += w;
        }
        return {
          t: kt,
          radiusX: Number((rx / wSum).toFixed(4)),
          radiusZ: Number((rz / wSum).toFixed(4)),
          offsetX: Number(clamp(ox / wSum, -0.04, 0.04).toFixed(4)),
          offsetZ: Number(clamp(oz / wSum, -0.04, 0.04).toFixed(4)),
        };
      });

      bone.segment.profile = newProfile;

      if (!isParamLocked(next, bone.id, 'roundness')) {
        const meanRound =
          samples.reduce((acc, s) => acc + s.roundness, 0) / samples.length;
        bone.segment.roundness = Number(clamp(meanRound, 0.35, 0.98).toFixed(2));
      }

      if (
        next.symmetry &&
        bone.symmetricTo &&
        bone.symmetryLocked !== false &&
        !isParamLocked(next, bone.symmetricTo, 'segment') &&
        !isParamLocked(next, bone.symmetricTo, 'segment.profile')
      ) {
        mirrorBoneSegmentInPlace(next, bone.id);
        visitedRight.add(bone.symmetricTo);
      }
    }
  }

  // Re-generate body and measure surface error
  const generated = generateBodyMesh(next, { flatShading: true });
  const error = computeSurfaceError(generated, target);

  next.target.fit.appliedAt = new Date().toISOString();
  next.target.fit.meanErrorM = Number(error.meanErrorM.toFixed(5));
  next.target.fit.maxErrorM = Number(error.maxErrorM.toFixed(5));
  next.target.fit.perSegment = error.perSegment;

  // Ensure symmetric partners are never stale
  const hips = findBone(next, 'mixamorig:Hips');
  if (hips && vec3Len(hips.restOffset) === 0) {
    hips.restOffset = [0, 0.93, -0.01];
  }

  return { doc: next, error };
}
