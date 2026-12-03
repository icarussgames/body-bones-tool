import type { BoneId } from '../core/types';
import { clamp } from '../core/math';

export interface BoneWeightEntry {
  boneIndex: number;
  weight: number;
}

export interface NormalizedWeights4 {
  indices: [number, number, number, number];
  weights: [number, number, number, number];
}

export interface DistilledWeightStation {
  t: number;
  count: number;
  weights: Record<string, number>;
  /** Optional 4 directional quadrants: 0=+right, 1=+forward, 2=-right, 3=-forward */
  quadrants?: Record<string, number>[];
}

export interface DistilledSkeletonHint {
  /** Total height of the source VRM/GLB model in meters */
  sourceHeight: number;
  /** Canonical bone head positions normalized to feet Y=0, centered X/Z, facing +Z, divided by sourceHeight */
  joints: Record<string, [number, number, number]>;
}

export interface DistilledWeightProfile {
  format: 'sbe-weight-profile';
  version: 1 | 2;
  source: string;
  meshName: string;
  vertexCount: number;
  bins: number;
  quadrants?: number;
  segments: Record<string, { stations: DistilledWeightStation[] }>;
  skeletonHint?: DistilledSkeletonHint;
}

/**
 * Clamp to at most 4 influences, drop negligible weights, and normalize so sum === 1.0.
 * Guarantees 0 unweighted vertices (falls back to fallbackBoneIndex = 1.0).
 */
export function normalizeWeights4(
  entries: BoneWeightEntry[],
  fallbackBoneIndex = 0
): NormalizedWeights4 {
  const merged = new Map<number, number>();
  for (const e of entries) {
    if (e.weight <= 1e-6 || e.boneIndex < 0) continue;
    merged.set(e.boneIndex, (merged.get(e.boneIndex) ?? 0) + e.weight);
  }

  const sorted = Array.from(merged.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);

  if (sorted.length === 0) {
    return {
      indices: [fallbackBoneIndex, 0, 0, 0],
      weights: [1, 0, 0, 0],
    };
  }

  const sum = sorted.reduce((acc, [, w]) => acc + w, 0);
  const indices: [number, number, number, number] = [0, 0, 0, 0];
  const weights: [number, number, number, number] = [0, 0, 0, 0];

  for (let i = 0; i < sorted.length; i++) {
    indices[i] = sorted[i][0];
    weights[i] = sorted[i][1] / sum;
  }

  return { indices, weights };
}

/**
 * Helper to look up a bone index in boneOrder with safe fallback.
 */
export function getBoneIndex(boneIndexMap: Map<BoneId, number>, id: BoneId, fallback = 0): number {
  return boneIndexMap.get(id) ?? fallback;
}

function sampleStationAtTheta(
  station: DistilledWeightStation,
  theta: number
): Record<string, number> {
  if (!station.quadrants || station.quadrants.length < 4) {
    return station.weights;
  }
  const twoPi = Math.PI * 2;
  const norm = ((theta % twoPi) + twoPi) % twoPi;
  const pos = (norm / twoPi) * 4; // 0..4
  const q0 = Math.floor(pos) % 4;
  const q1 = (q0 + 1) % 4;
  const frac = pos - Math.floor(pos);

  const w0 = station.quadrants[q0];
  const w1 = station.quadrants[q1];
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(w0)) {
    out[k] = (out[k] ?? 0) + v * (1 - frac);
  }
  for (const [k, v] of Object.entries(w1)) {
    out[k] = (out[k] ?? 0) + v * frac;
  }
  return out;
}

/**
 * Sample a distilled VRoid/reference weight profile for a segment at (t in [0, 1], theta in [0, 2pi)).
 * Bilinearly interpolates across t stations and 4 angular quadrants, remaps disabled jiggle bones cleanly,
 * and returns a list of BoneWeightEntry ready for normalizeWeights4.
 */
export function sampleDistilledSegmentWeights(
  profile: DistilledWeightProfile,
  boneId: BoneId,
  t: number,
  theta: number,
  boneIndexMap: Map<BoneId, number>,
  jiggleEnabled: boolean
): BoneWeightEntry[] | null {
  const seg = profile.segments[boneId];
  if (!seg || seg.stations.length === 0) return null;

  const populated = seg.stations.filter((s) => s.count > 0);
  if (populated.length === 0) return null;

  const tc = clamp(t, 0, 1);
  let s0 = populated[0];
  let s1 = populated[populated.length - 1];

  if (tc <= s0.t) {
    s1 = s0;
  } else if (tc >= s1.t) {
    s0 = s1;
  } else {
    for (let i = 0; i < populated.length - 1; i++) {
      if (tc >= populated[i].t && tc <= populated[i + 1].t) {
        s0 = populated[i];
        s1 = populated[i + 1];
        break;
      }
    }
  }

  const span = s1.t - s0.t;
  const alpha = span > 1e-5 ? (tc - s0.t) / span : 0;

  const wMap0 = sampleStationAtTheta(s0, theta);
  const wMap1 = sampleStationAtTheta(s1, theta);

  const blended = new Map<string, number>();
  for (const [k, w] of Object.entries(wMap0)) {
    blended.set(k, (blended.get(k) ?? 0) + w * (1 - alpha));
  }
  for (const [k, w] of Object.entries(wMap1)) {
    blended.set(k, (blended.get(k) ?? 0) + w * alpha);
  }

  const fallbackIdx = getBoneIndex(boneIndexMap, boneId, 0);
  const entries: BoneWeightEntry[] = [];

  for (const [rawBone, w] of blended.entries()) {
    if (w <= 1e-5) continue;
    let targetBone = rawBone;
    if (!jiggleEnabled) {
      if (targetBone === 'B_BREAST_L' || targetBone === 'B_BREAST_R') {
        targetBone = 'mixamorig:Spine2';
      } else if (targetBone === 'B_GLUTE_L' || targetBone === 'B_GLUTE_R') {
        targetBone = 'mixamorig:Hips';
      }
    }
    const idx = boneIndexMap.get(targetBone);
    if (idx !== undefined) {
      entries.push({ boneIndex: idx, weight: w });
    } else {
      entries.push({ boneIndex: fallbackIdx, weight: w });
    }
  }

  return entries.length > 0 ? entries : null;
}
