import type { BoneId, EvaluatedBone, Vec3 } from '../core/types';
import { vec3Add, vec3Scale } from '../core/math';
import { evalSuperellipse } from './rings';
import type { NormalizedWeights4 } from './weights';
import { normalizeWeights4 } from './weights';

export interface TemplateGeometry {
  positions: Vec3[];
  uvs: [number, number][];
  indices: number[];
  weights: NormalizedWeights4[];
  primaryBone: BoneId;
}

/**
 * Build a clean low-poly lofted template along a bone's local frame (right, axis, forward)
 * from a list of rings [t, rx, rz, offsetX, offsetZ, roundness], capped at the tip.
 */
function buildLoftedTemplate(
  bone: EvaluatedBone,
  scale: Vec3,
  sides: number,
  ringsSpec: Array<{
    t: number;
    rx: number;
    rz: number;
    ox: number;
    oz: number;
    roundness: number;
    parentBlend: number; // 0 = 100% bone, 0.5 = 50/50 with parent
  }>,
  boneIdx: number,
  parentIdx: number,
  closeStartCap = false,
  closeEndCap = true
): TemplateGeometry {
  const positions: Vec3[] = [];
  const uvs: [number, number][] = [];
  const indices: number[] = [];
  const weights: NormalizedWeights4[] = [];

  const [sx, sy, sz] = scale;

  for (let r = 0; r < ringsSpec.length; r++) {
    const spec = ringsSpec[r];
    const centerBase = vec3Add(bone.headPos, vec3Scale(bone.axis, spec.t * bone.length * sy));
    const center = vec3Add(
      vec3Add(centerBase, vec3Scale(bone.frameRight, spec.ox * sx)),
      vec3Scale(bone.frameForward, spec.oz * sz)
    );

    const w = normalizeWeights4(
      spec.parentBlend > 0
        ? [
            { boneIndex: boneIdx, weight: 1 - spec.parentBlend },
            { boneIndex: parentIdx, weight: spec.parentBlend },
          ]
        : [{ boneIndex: boneIdx, weight: 1 }],
      boneIdx
    );

    for (let s = 0; s < sides; s++) {
      const theta = (s / sides) * Math.PI * 2;
      const [lx, lz] = evalSuperellipse(theta, spec.rx * sx, spec.rz * sz, spec.roundness);
      const p = vec3Add(
        vec3Add(center, vec3Scale(bone.frameRight, lx)),
        vec3Scale(bone.frameForward, lz)
      );
      positions.push(p);
      uvs.push([s / sides, spec.t]);
      weights.push(w);
    }
  }

  for (let r = 0; r < ringsSpec.length - 1; r++) {
    const a0 = r * sides;
    const b0 = (r + 1) * sides;
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      const i0 = a0 + s;
      const i1 = a0 + sn;
      const i2 = b0 + sn;
      const i3 = b0 + s;
      indices.push(i0, i1, i2, i0, i2, i3);
    }
  }

  if (closeStartCap) {
    const first = ringsSpec[0];
    const capCenter = vec3Add(
      vec3Add(
        vec3Add(bone.headPos, vec3Scale(bone.axis, first.t * bone.length * sy)),
        vec3Scale(bone.frameRight, first.ox * sx)
      ),
      vec3Scale(bone.frameForward, first.oz * sz)
    );
    const capIdx = positions.length;
    positions.push(capCenter);
    uvs.push([0.5, 0]);
    weights.push(weights[0]);
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      indices.push(capIdx, sn, s);
    }
  }

  if (closeEndCap) {
    const last = ringsSpec[ringsSpec.length - 1];
    const lastRingStart = (ringsSpec.length - 1) * sides;
    const capCenter = vec3Add(
      vec3Add(
        vec3Add(bone.headPos, vec3Scale(bone.axis, (last.t + 0.06) * bone.length * sy)),
        vec3Scale(bone.frameRight, last.ox * sx)
      ),
      vec3Scale(bone.frameForward, last.oz * sz)
    );
    const capIdx = positions.length;
    positions.push(capCenter);
    uvs.push([0.5, 1]);
    weights.push(weights[lastRingStart]);
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      indices.push(lastRingStart + s, lastRingStart + sn, capIdx);
    }
  }

  return { positions, uvs, indices, weights, primaryBone: bone.id };
}

export function buildHeadTemplate(
  headBone: EvaluatedBone,
  scale: Vec3,
  headIdx: number,
  neckIdx: number,
  sides = 10
): TemplateGeometry {
  // Stylized anime-ish low-poly head (chin -> jaw -> cheeks -> brow -> crown)
  return buildLoftedTemplate(
    headBone,
    scale,
    sides,
    [
      { t: -0.02, rx: 0.044, rz: 0.046, ox: 0, oz: 0.002, roundness: 0.9, parentBlend: 0.4 },
      { t: 0.14, rx: 0.056, rz: 0.068, ox: 0, oz: 0.018, roundness: 0.85, parentBlend: 0.1 },
      { t: 0.34, rx: 0.072, rz: 0.084, ox: 0, oz: 0.012, roundness: 0.9, parentBlend: 0 },
      { t: 0.56, rx: 0.078, rz: 0.092, ox: 0, oz: 0.004, roundness: 0.95, parentBlend: 0 },
      { t: 0.78, rx: 0.072, rz: 0.086, ox: 0, oz: -0.002, roundness: 0.95, parentBlend: 0 },
      { t: 0.94, rx: 0.044, rz: 0.052, ox: 0, oz: -0.004, roundness: 0.95, parentBlend: 0 },
    ],
    headIdx,
    neckIdx,
    false,
    true
  );
}

export function buildHandTemplate(
  handBone: EvaluatedBone,
  scale: Vec3,
  handIdx: number,
  foreArmIdx: number,
  sides = 8
): TemplateGeometry {
  // Mitten-style low-poly hand (wrist -> palm -> knuckles -> fingertips)
  return buildLoftedTemplate(
    handBone,
    scale,
    sides,
    [
      { t: 0.0, rx: 0.023, rz: 0.018, ox: 0, oz: 0, roundness: 0.8, parentBlend: 0.45 },
      { t: 0.32, rx: 0.032, rz: 0.016, ox: 0, oz: 0.004, roundness: 0.5, parentBlend: 0 },
      { t: 0.68, rx: 0.030, rz: 0.013, ox: 0, oz: 0.003, roundness: 0.45, parentBlend: 0 },
      { t: 0.96, rx: 0.018, rz: 0.009, ox: 0, oz: 0.0, roundness: 0.6, parentBlend: 0 },
    ],
    handIdx,
    foreArmIdx,
    false,
    true
  );
}

export function buildFootTemplate(
  footBone: EvaluatedBone,
  toeBone: EvaluatedBone | undefined,
  scale: Vec3,
  footIdx: number,
  legIdx: number,
  toeIdx: number,
  sides = 8
): TemplateGeometry {
  const [sx, sy, sz] = scale;
  // Build boot/foot aligned horizontally from ankle/heel toward toe tip
  const heelY = Math.max(0.0, footBone.headPos[1] - 0.125 * sy);
  const anklePos = footBone.headPos;
  const toePos = toeBone ? toeBone.headPos : vec3Add(anklePos, [0, -0.095, 0.135]);
  const tipPos = toeBone ? toeBone.tailPos : vec3Add(toePos, [0, 0, 0.07]);

  const positions: Vec3[] = [];
  const uvs: [number, number][] = [];
  const indices: number[] = [];
  const weights: NormalizedWeights4[] = [];

  // 5 rings from ankle -> heel -> midfoot -> ball -> toe tip
  const ringCenters: Array<{
    pos: Vec3;
    rx: number;
    ry: number;
    roundness: number;
    w: NormalizedWeights4;
  }> = [
    {
      pos: [anklePos[0], anklePos[1], anklePos[2]],
      rx: 0.032 * sx,
      ry: 0.034 * sz,
      roundness: 0.85,
      w: normalizeWeights4(
        [
          { boneIndex: legIdx, weight: 0.5 },
          { boneIndex: footIdx, weight: 0.5 },
        ],
        footIdx
      ),
    },
    {
      pos: [anklePos[0], heelY + 0.032 * sy, anklePos[2] - 0.015 * sz],
      rx: 0.036 * sx,
      ry: 0.032 * sy,
      roundness: 0.65,
      w: normalizeWeights4([{ boneIndex: footIdx, weight: 1 }], footIdx),
    },
    {
      pos: [
        (anklePos[0] + toePos[0]) * 0.5,
        heelY + 0.030 * sy,
        (anklePos[2] + toePos[2]) * 0.5,
      ],
      rx: 0.039 * sx,
      ry: 0.028 * sy,
      roundness: 0.5,
      w: normalizeWeights4([{ boneIndex: footIdx, weight: 1 }], footIdx),
    },
    {
      pos: [toePos[0], heelY + 0.024 * sy, toePos[2]],
      rx: 0.040 * sx,
      ry: 0.022 * sy,
      roundness: 0.45,
      w: normalizeWeights4(
        [
          { boneIndex: footIdx, weight: 0.45 },
          { boneIndex: toeIdx, weight: 0.55 },
        ],
        footIdx
      ),
    },
    {
      pos: [tipPos[0], heelY + 0.018 * sy, tipPos[2]],
      rx: 0.028 * sx,
      ry: 0.014 * sy,
      roundness: 0.6,
      w: normalizeWeights4([{ boneIndex: toeIdx, weight: 1 }], toeIdx),
    },
  ];

  // Ring 0 is horizontal (ankle), rings 1..4 are vertical cross-sections along +Z
  for (let r = 0; r < ringCenters.length; r++) {
    const rc = ringCenters[r];
    for (let s = 0; s < sides; s++) {
      const theta = (s / sides) * Math.PI * 2;
      const [lx, ly] = evalSuperellipse(theta, rc.rx, rc.ry, rc.roundness);
      let p: Vec3;
      if (r === 0) {
        p = [rc.pos[0] + lx, rc.pos[1], rc.pos[2] + ly];
      } else {
        // Clamp bottom of foot to floor (heelY)
        const py = Math.max(heelY, rc.pos[1] + ly);
        p = [rc.pos[0] + lx, py, rc.pos[2]];
      }
      positions.push(p);
      uvs.push([s / sides, r / (ringCenters.length - 1)]);
      weights.push(rc.w);
    }
  }

  for (let r = 0; r < ringCenters.length - 1; r++) {
    const a0 = r * sides;
    const b0 = (r + 1) * sides;
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      indices.push(a0 + s, a0 + sn, b0 + sn, a0 + s, b0 + sn, b0 + s);
    }
  }

  // Cap toe tip
  const last = ringCenters[ringCenters.length - 1];
  const lastStart = (ringCenters.length - 1) * sides;
  const tipCenterIdx = positions.length;
  positions.push([last.pos[0], Math.max(heelY + 0.008, last.pos[1]), last.pos[2] + 0.018 * sz]);
  uvs.push([0.5, 1]);
  weights.push(last.w);
  for (let s = 0; s < sides; s++) {
    const sn = (s + 1) % sides;
    indices.push(lastStart + s, lastStart + sn, tipCenterIdx);
  }

  return { positions, uvs, indices, weights, primaryBone: footBone.id };
}
