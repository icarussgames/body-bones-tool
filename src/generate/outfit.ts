import type { BoneId, EvaluatedBone, OutfitConfig, SbeDocument, Vec3 } from '../core/types';
import { clamp, smoothstep, vec3Add, vec3Dist, vec3Scale } from '../core/math';
import { generateRingPoints, sampleProfile } from './rings';
import {
  getBoneIndex,
  normalizeWeights4,
  sampleDistilledSegmentWeights,
  type DistilledWeightProfile,
  type NormalizedWeights4,
} from './weights';

export const DEFAULT_OUTFIT: OutfitConfig = {
  baseStyle: 'none',
  primaryColor: '#3d4a6e',
  accentColor: '#c4a265',
  metalColor: '#8a9098',
  pauldrons: false,
  breastplate: false,
  belt: false,
  skirt: false,
  skirtLength: 0.24,
};

export interface ExtraGeometryPart {
  positions: Vec3[];
  uvs: [number, number][];
  colors: [number, number, number][];
  indices: number[];
  weights: NormalizedWeights4[];
  primaryBone: BoneId;
  label: string;
}

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [0.24, 0.29, 0.43];
  const n = parseInt(clean, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function createEmptyPart(primaryBone: BoneId, label: string): ExtraGeometryPart {
  return {
    positions: [],
    uvs: [],
    colors: [],
    indices: [],
    weights: [],
    primaryBone,
    label,
  };
}

/**
 * Generate a fitted clothing shell around a bone segment over [tMin, tMax]
 * with radial thickness offset and exact inherited weights.
 */
function buildFittedSegmentShell(
  doc: SbeDocument,
  evalMap: Map<BoneId, EvaluatedBone>,
  boneIndexMap: Map<BoneId, number>,
  boneId: BoneId,
  tMin: number,
  tMax: number,
  rings: number,
  thickness: number,
  color: [number, number, number],
  weightProfile: DistilledWeightProfile | null,
  jiggleEnabled: boolean
): ExtraGeometryPart | null {
  const boneDef = doc.skeleton.bones.find((b) => b.id === boneId);
  const ev = evalMap.get(boneId);
  if (!boneDef?.segment || !ev) return null;

  const seg = boneDef.segment;
  const sides = Math.max(6, seg.sides - (seg.sides % 2));
  const part = createEmptyPart(boneId, `outfit:${boneId}`);

  const boneIdx = getBoneIndex(boneIndexMap, boneId);
  const parentIdx = boneDef.parent ? getBoneIndex(boneIndexMap, boneDef.parent, boneIdx) : boneIdx;
  const breastL = evalMap.get('B_BREAST_L');
  const breastR = evalMap.get('B_BREAST_R');
  const gluteL = evalMap.get('B_GLUTE_L');
  const gluteR = evalMap.get('B_GLUTE_R');

  for (let r = 0; r < rings; r++) {
    const frac = r / Math.max(1, rings - 1);
    const t = tMin + (tMax - tMin) * frac;
    const prof = sampleProfile(seg.profile, t);
    const extraY = boneId === 'mixamorig:Hips' && t < 0.05 ? -0.055 : 0;
    const axisPos = vec3Add(vec3Add(ev.headPos, [0, extraY, 0]), vec3Scale(ev.axis, t * ev.length));
    const center = vec3Add(
      vec3Add(axisPos, vec3Scale(ev.frameRight, prof.offsetX)),
      vec3Scale(ev.frameForward, prof.offsetZ)
    );

    const pts = generateRingPoints(
      center,
      ev.frameRight,
      ev.frameForward,
      prof.radiusX + thickness,
      prof.radiusZ + thickness,
      seg.roundness,
      sides
    );

    for (let s = 0; s < sides; s++) {
      let pt = pts[s];
      const theta = (s / sides) * Math.PI * 2;
      const entries: Array<{ boneIndex: number; weight: number }> = [];

      const distilled = weightProfile
        ? sampleDistilledSegmentWeights(weightProfile, boneId, t, theta, boneIndexMap, jiggleEnabled)
        : null;

      if (distilled) {
        entries.push(...distilled);
      } else if (t < 0.15 && boneDef.parent && boneId !== 'mixamorig:Hips') {
        entries.push(
          { boneIndex: boneIdx, weight: 0.6 },
          { boneIndex: parentIdx, weight: 0.4 }
        );
      } else {
        entries.push({ boneIndex: boneIdx, weight: 1.0 });
      }

      if (boneId === 'mixamorig:Spine2' && breastL && breastR && pt[2] > 0.01) {
        for (const bEv of [breastL, breastR]) {
          const d = vec3Dist(pt, bEv.headPos);
          if (d < 0.095) {
            const inf = smoothstep(1 - d / 0.095);
            pt = vec3Add(pt, [0, -0.008 * inf, 0.032 * inf]);
            if (jiggleEnabled) {
              entries.push({ boneIndex: getBoneIndex(boneIndexMap, bEv.id, boneIdx), weight: inf * 0.75 });
            }
          }
        }
      }
      if (boneId === 'mixamorig:Hips' && gluteL && gluteR && pt[2] < -0.01) {
        for (const gEv of [gluteL, gluteR]) {
          const d = vec3Dist(pt, gEv.headPos);
          if (d < 0.10) {
            const inf = smoothstep(1 - d / 0.10);
            pt = vec3Add(pt, [0, -0.006 * inf, -0.022 * inf]);
            if (jiggleEnabled) {
              entries.push({ boneIndex: getBoneIndex(boneIndexMap, gEv.id, boneIdx), weight: inf * 0.65 });
            }
          }
        }
      }

      part.positions.push(pt);
      part.uvs.push([s / sides, frac]);
      part.colors.push(color);
      part.weights.push(normalizeWeights4(entries, boneIdx));
    }
  }

  for (let r = 0; r < rings - 1; r++) {
    const a0 = r * sides;
    const b0 = (r + 1) * sides;
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      part.indices.push(a0 + s, a0 + sn, b0 + sn, a0 + s, b0 + sn, b0 + s);
    }
  }

  return part;
}

/**
 * Generate simple low-poly pauldrons (rigid to LeftShoulder / RightShoulder).
 */
function buildPauldron(
  shoulderEv: EvaluatedBone,
  boneIdx: number,
  isLeft: boolean,
  color: [number, number, number]
): ExtraGeometryPart {
  const part = createEmptyPart(shoulderEv.id, `armor:pauldron_${isLeft ? 'L' : 'R'}`);
  const sign = isLeft ? 1 : -1;
  const center = vec3Add(shoulderEv.tailPos, [sign * 0.025, 0.028, 0]);
  const w = normalizeWeights4([{ boneIndex: boneIdx, weight: 1 }], boneIdx);

  // 3 arched rings forming a faceted dome/plate over the deltoid
  const rings = 3;
  const segs = 6;
  for (let r = 0; r < rings; r++) {
    const rf = r / (rings - 1); // 0 = inner shoulder, 1 = outer cap
    const rad = 0.068 * (0.75 + 0.3 * Math.sin(rf * Math.PI));
    const yDrop = -0.055 * rf * rf;
    const xOut = sign * (0.048 * rf - 0.015);
    for (let s = 0; s <= segs; s++) {
      const ang = -Math.PI * 0.55 + (s / segs) * Math.PI * 1.1;
      const lz = Math.sin(ang) * rad;
      const ly = Math.cos(ang) * 0.042 + yDrop;
      const lx = xOut + sign * (1 - Math.cos(ang)) * 0.012;
      part.positions.push(vec3Add(center, [lx, ly, lz]));
      part.uvs.push([s / segs, rf]);
      part.colors.push(color);
      part.weights.push(w);
    }
  }

  const rowLen = segs + 1;
  for (let r = 0; r < rings - 1; r++) {
    for (let s = 0; s < segs; s++) {
      const i0 = r * rowLen + s;
      const i1 = i0 + 1;
      const i2 = i0 + rowLen + 1;
      const i3 = i0 + rowLen;
      if (isLeft) {
        part.indices.push(i0, i1, i2, i0, i2, i3);
      } else {
        part.indices.push(i0, i2, i1, i0, i3, i2);
      }
    }
  }
  return part;
}

/**
 * Generate a low-poly flared skirt anchored to Hips with smooth Hips + UpLeg blend ramp.
 */
function buildSkirt(
  doc: SbeDocument,
  evalMap: Map<BoneId, EvaluatedBone>,
  boneIndexMap: Map<BoneId, number>,
  skirtLength: number,
  color: [number, number, number]
): ExtraGeometryPart | null {
  const hipsDef = doc.skeleton.bones.find((b) => b.id === 'mixamorig:Hips');
  const hipsEv = evalMap.get('mixamorig:Hips');
  if (!hipsDef?.segment || !hipsEv) return null;

  const hipsIdx = getBoneIndex(boneIndexMap, 'mixamorig:Hips');
  const lLegIdx = getBoneIndex(boneIndexMap, 'mixamorig:LeftUpLeg', hipsIdx);
  const rLegIdx = getBoneIndex(boneIndexMap, 'mixamorig:RightUpLeg', hipsIdx);

  const part = createEmptyPart('mixamorig:Hips', 'outfit:skirt');
  const sides = 12;
  const rings = 4;
  const waistProf = sampleProfile(hipsDef.segment.profile, 0.9);
  const hipProf = sampleProfile(hipsDef.segment.profile, 0.0);

  const topY = hipsEv.tailPos[1] - 0.01;
  const len = clamp(skirtLength, 0.14, 0.48);

  for (let r = 0; r < rings; r++) {
    const frac = r / (rings - 1); // 0 = waist, 1 = hem
    const y = topY - frac * len;
    const rx = waistProf.radiusX + 0.012 + frac * (hipProf.radiusX - waistProf.radiusX + 0.065);
    const rz = waistProf.radiusZ + 0.012 + frac * (hipProf.radiusZ - waistProf.radiusZ + 0.055);
    const center: Vec3 = [hipsEv.headPos[0], y, hipsEv.headPos[2] - 0.008 * frac];

    const pts = generateRingPoints(center, [1, 0, 0], [0, 0, 1], rx, rz, 0.88, sides);

    for (let s = 0; s < sides; s++) {
      const pt = pts[s];
      // Ramp blend: 100% Hips at waist -> up to 38% Left/RightUpLeg at hem
      const legWeight = 0.38 * smoothstep(frac);
      const sideFactor = clamp(pt[0] / Math.max(0.05, rx), -1, 1);
      const entries: Array<{ boneIndex: number; weight: number }> = [
        { boneIndex: hipsIdx, weight: 1 - legWeight },
      ];
      if (sideFactor > 0.05) {
        entries.push({ boneIndex: lLegIdx, weight: legWeight * sideFactor });
        entries.push({ boneIndex: hipsIdx, weight: legWeight * (1 - sideFactor) });
      } else if (sideFactor < -0.05) {
        entries.push({ boneIndex: rLegIdx, weight: legWeight * -sideFactor });
        entries.push({ boneIndex: hipsIdx, weight: legWeight * (1 + sideFactor) });
      } else {
        entries.push({ boneIndex: lLegIdx, weight: legWeight * 0.5 });
        entries.push({ boneIndex: rLegIdx, weight: legWeight * 0.5 });
      }

      part.positions.push(pt);
      part.uvs.push([s / sides, frac]);
      part.colors.push(color);
      part.weights.push(normalizeWeights4(entries, hipsIdx));
    }
  }

  for (let r = 0; r < rings - 1; r++) {
    const a0 = r * sides;
    const b0 = (r + 1) * sides;
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      part.indices.push(a0 + s, b0 + sn, a0 + sn, a0 + s, b0 + s, b0 + sn);
    }
  }

  return part;
}

/**
 * Generate all enabled simple clothing & light armor pieces for the character.
 */
export function generateOutfitParts(
  doc: SbeDocument,
  evalMap: Map<BoneId, EvaluatedBone>,
  boneIndexMap: Map<BoneId, number>,
  weightProfile: DistilledWeightProfile | null
): ExtraGeometryPart[] {
  const cfg = doc.outfit;
  if (!cfg) return [];

  const parts: ExtraGeometryPart[] = [];
  const primary = hexToRgb01(cfg.primaryColor);
  const accent = hexToRgb01(cfg.accentColor);
  const metal = hexToRgb01(cfg.metalColor);
  const jiggle = doc.skeleton.jiggleBones;

  const pushFitted = (
    boneId: BoneId,
    t0: number,
    t1: number,
    rings: number,
    thick: number,
    col: [number, number, number]
  ) => {
    const p = buildFittedSegmentShell(
      doc,
      evalMap,
      boneIndexMap,
      boneId,
      t0,
      t1,
      rings,
      thick,
      col,
      weightProfile,
      jiggle
    );
    if (p) parts.push(p);
  };

  // Base fitted clothing styles
  if (cfg.baseStyle === 'bikini') {
    pushFitted('mixamorig:Spine2', 0.2, 0.56, 3, 0.005, primary);
    pushFitted('mixamorig:Hips', 0.0, 0.62, 3, 0.005, primary);
  } else if (cfg.baseStyle === 'bodysuit') {
    pushFitted('mixamorig:Hips', 0.0, 1.0, 3, 0.0045, primary);
    pushFitted('mixamorig:Spine', 0.0, 1.0, 3, 0.0045, primary);
    pushFitted('mixamorig:Spine1', 0.0, 1.0, 3, 0.0045, primary);
    pushFitted('mixamorig:Spine2', 0.0, 0.92, 4, 0.0045, primary);
    pushFitted('mixamorig:LeftArm', 0.0, 1.0, 4, 0.004, primary);
    pushFitted('mixamorig:RightArm', 0.0, 1.0, 4, 0.004, primary);
    pushFitted('mixamorig:LeftUpLeg', 0.0, 1.0, 5, 0.004, primary);
    pushFitted('mixamorig:RightUpLeg', 0.0, 1.0, 5, 0.004, primary);
    pushFitted('mixamorig:LeftLeg', 0.0, 0.9, 4, 0.004, accent);
    pushFitted('mixamorig:RightLeg', 0.0, 0.9, 4, 0.004, accent);
  } else if (cfg.baseStyle === 'tunic') {
    pushFitted('mixamorig:Hips', 0.1, 1.0, 3, 0.007, primary);
    pushFitted('mixamorig:Spine', 0.0, 1.0, 3, 0.007, primary);
    pushFitted('mixamorig:Spine1', 0.0, 1.0, 3, 0.007, primary);
    pushFitted('mixamorig:Spine2', 0.0, 0.88, 4, 0.007, primary);
    pushFitted('mixamorig:LeftArm', 0.0, 0.45, 3, 0.006, primary);
    pushFitted('mixamorig:RightArm', 0.0, 0.45, 3, 0.006, primary);
  }

  // Optional armor & accessory pieces
  if (cfg.breastplate) {
    // Rigid armored cuirass over Spine2 + Spine1
    pushFitted('mixamorig:Spine2', 0.05, 0.85, 4, 0.012, metal);
    pushFitted('mixamorig:Spine1', 0.25, 1.0, 2, 0.011, metal);
  }

  if (cfg.belt) {
    pushFitted('mixamorig:Hips', 0.72, 1.0, 2, 0.012, accent);
  }

  if (cfg.pauldrons) {
    const lSh = evalMap.get('mixamorig:LeftShoulder');
    const rSh = evalMap.get('mixamorig:RightShoulder');
    if (lSh) {
      parts.push(
        buildPauldron(lSh, getBoneIndex(boneIndexMap, 'mixamorig:LeftShoulder'), true, metal)
      );
    }
    if (rSh) {
      parts.push(
        buildPauldron(rSh, getBoneIndex(boneIndexMap, 'mixamorig:RightShoulder'), false, metal)
      );
    }
  }

  if (cfg.skirt) {
    const sk = buildSkirt(doc, evalMap, boneIndexMap, cfg.skirtLength, accent);
    if (sk) parts.push(sk);
  }

  return parts;
}
