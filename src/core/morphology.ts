import type { BodyMorphology, SbeDocument } from './types';
import { clamp } from './math';
import { cloneDoc } from './document';

export const DEFAULT_MORPHOLOGY: BodyMorphology = {
  heightM: 1.6,
  weight: 0,
  muscle: 0.25,
  softness: 0.5,
};

export function getMorphology(doc: SbeDocument): BodyMorphology {
  return doc.morphology ?? { ...DEFAULT_MORPHOLOGY, heightM: doc.heightTarget };
}

export function isNeutralMorphology(doc: SbeDocument): boolean {
  const m = doc.morphology;
  if (!m) return true;
  return (
    Math.abs(m.heightM - doc.heightTarget) < 1e-4 &&
    Math.abs(m.weight) < 1e-4 &&
    Math.abs(m.muscle - DEFAULT_MORPHOLOGY.muscle) < 1e-4 &&
    Math.abs(m.softness - DEFAULT_MORPHOLOGY.softness) < 1e-4
  );
}

/**
 * Non-destructively apply high-level body traits (Height, Weight, Muscle, Softness)
 * onto a cloned SbeDocument so skeleton FK, mesh generation, and GLB export
 * all stay 100% consistent without drifting the underlying fitted base parameters.
 */
export function applyMorphology(doc: SbeDocument): SbeDocument {
  if (isNeutralMorphology(doc)) return doc;

  const m = getMorphology(doc);
  const out = cloneDoc(doc);

  const hScale = clamp(m.heightM / Math.max(0.5, doc.heightTarget), 0.75, 1.35);
  const wDelta = clamp(m.weight, -1, 1);
  const muscDelta = clamp(m.muscle - DEFAULT_MORPHOLOGY.muscle, -0.25, 0.75);
  const softDelta = clamp(m.softness - DEFAULT_MORPHOLOGY.softness, -0.5, 0.5);

  // Anatomical girth sensitivity per bone for Weight slider
  const weightSens: Record<string, number> = {
    'mixamorig:Hips': 0.34,
    'mixamorig:Spine': 0.36,
    'mixamorig:Spine1': 0.30,
    'mixamorig:Spine2': 0.26,
    'mixamorig:Neck': 0.14,
    'mixamorig:LeftShoulder': 0.22,
    'mixamorig:RightShoulder': 0.22,
    'mixamorig:LeftArm': 0.24,
    'mixamorig:RightArm': 0.24,
    'mixamorig:LeftForeArm': 0.16,
    'mixamorig:RightForeArm': 0.16,
    'mixamorig:LeftUpLeg': 0.30,
    'mixamorig:RightUpLeg': 0.30,
    'mixamorig:LeftLeg': 0.20,
    'mixamorig:RightLeg': 0.20,
  };

  for (const bone of out.skeleton.bones) {
    // 1. Height scaling on bone lengths & restOffsets (keep feet planted at Y=0)
    if (Math.abs(hScale - 1) > 1e-4) {
      if (bone.id === 'mixamorig:Hips') {
        bone.restOffset = [
          bone.restOffset[0],
          bone.restOffset[1] * hScale,
          bone.restOffset[2],
        ];
        bone.length *= hScale;
      } else if (bone.id === 'mixamorig:Head') {
        // Stylized anime head scales more gently with height
        const headScale = 1 + (hScale - 1) * 0.35;
        bone.restOffset = [
          bone.restOffset[0] * hScale,
          bone.restOffset[1] * hScale,
          bone.restOffset[2] * hScale,
        ];
        bone.length *= headScale;
      } else {
        bone.restOffset = [
          bone.restOffset[0] * (1 + (hScale - 1) * 0.65),
          bone.restOffset[1] * hScale,
          bone.restOffset[2] * hScale,
        ];
        bone.length *= hScale;
      }
    }

    // 2. Shoulder width & hip stance adjustments from Muscle / Weight
    if (bone.id === 'mixamorig:LeftShoulder' || bone.id === 'mixamorig:RightShoulder') {
      const sign = bone.id.includes('Left') ? 1 : -1;
      bone.restOffset[0] += sign * (muscDelta * 0.018 + wDelta * 0.008);
    }
    if (bone.id === 'mixamorig:LeftUpLeg' || bone.id === 'mixamorig:RightUpLeg') {
      const sign = bone.id.includes('Left') ? 1 : -1;
      bone.restOffset[0] += sign * Math.max(0, wDelta) * 0.014;
    }

    if (!bone.segment) continue;

    // 3. Roundness & crease softness
    const roundShift = softDelta * 0.22 - muscDelta * 0.18;
    bone.segment.roundness = clamp(bone.segment.roundness + roundShift, 0.25, 0.99);
    if (bone.segment.crease) {
      bone.segment.crease.innerTighten = clamp(
        bone.segment.crease.innerTighten + softDelta * 0.14 - muscDelta * 0.08,
        0.35,
        0.95
      );
    }

    // 4. Profile radii & mid-limb muscle bulges
    const sens = weightSens[bone.id] ?? 0.2;
    const isLimb =
      bone.id.includes('Arm') || bone.id.includes('Leg');
    const isChest = bone.id === 'mixamorig:Spine2';
    const isWaist = bone.id === 'mixamorig:Spine' || bone.id === 'mixamorig:Spine1';
    const isHips = bone.id === 'mixamorig:Hips';

    for (const k of bone.segment.profile) {
      // Mid-segment bell curve for natural limb taper (wrists/ankles stay crisp)
      const midBell = Math.sin(k.t * Math.PI);
      const limbFactor = isLimb ? 0.55 + 0.45 * midBell : 1.0;

      const weightMul = 1 + wDelta * sens * limbFactor;
      const muscleMulX =
        1 +
        muscDelta *
          (isChest
            ? 0.26 * (0.4 + 0.6 * k.t)
            : isLimb
              ? 0.28 * midBell
              : isWaist
                ? -0.06
                : 0.05);
      const muscleMulZ =
        1 +
        muscDelta *
          (isChest
            ? 0.20
            : isLimb
              ? 0.24 * midBell
              : isWaist
                ? -0.04
                : 0.04);

      const softMul = 1 + softDelta * (isHips ? 0.12 : isChest ? 0.08 : 0.02);

      k.radiusX = clamp(k.radiusX * weightMul * muscleMulX * softMul, 0.012, 0.34);
      k.radiusZ = clamp(k.radiusZ * weightMul * muscleMulZ * softMul, 0.012, 0.30);

      // Subtle anatomical offsets (belly forward / glute back when weight > 0)
      if (isWaist && wDelta > 0) {
        k.offsetZ += wDelta * 0.016;
      }
      if (isHips && (wDelta > 0 || softDelta > 0)) {
        k.offsetZ -= Math.max(0, wDelta) * 0.014 + Math.max(0, softDelta) * 0.01;
      }
    }
  }

  // Scale head template softly with height
  if (Math.abs(hScale - 1) > 1e-4) {
    const hs = 1 + (hScale - 1) * 0.35;
    out.templates.head.scale = [
      out.templates.head.scale[0] * hs,
      out.templates.head.scale[1] * hs,
      out.templates.head.scale[2] * hs,
    ];
  }

  // Modulate jiggle amplitude gently with softness
  out.animation.jiggle.breastMaxMm = clamp(
    Math.round(out.animation.jiggle.breastMaxMm * (1 + softDelta * 0.45)),
    4,
    45
  );
  out.animation.jiggle.gluteMaxMm = clamp(
    Math.round(out.animation.jiggle.gluteMaxMm * (1 + softDelta * 0.45)),
    2,
    30
  );

  return out;
}
