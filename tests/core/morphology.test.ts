import { describe, expect, it } from 'vitest';
import { createWtFemalePreset } from '../../src/core/preset';
import { applyMorphology, DEFAULT_MORPHOLOGY } from '../../src/core/morphology';
import { evaluateSkeleton, findBone, measureSkeletonHeight } from '../../src/core/skeleton';
import { generateBodyMesh } from '../../src/generate/body';
import { validateForGlbExport } from '../../src/io/glbValidate';

describe('Macro body morphology (Height, Weight, Muscle, Softness)', () => {
  it('returns the exact base document when morphology is neutral', () => {
    const doc = createWtFemalePreset();
    doc.morphology = { ...DEFAULT_MORPHOLOGY };
    expect(applyMorphology(doc)).toBe(doc);
  });

  it('scales character height cleanly while keeping valid Vita mesh & weights', () => {
    const doc = createWtFemalePreset();
    const baseH = measureSkeletonHeight(evaluateSkeleton(doc));

    doc.morphology = {
      heightM: 1.8,
      weight: 0.4,
      muscle: 0.75,
      softness: 0.25,
    };
    const morphed = applyMorphology(doc);
    const morphedH = measureSkeletonHeight(evaluateSkeleton(morphed));

    expect(morphedH).toBeGreaterThan(baseH + 0.14);
    expect(findBone(morphed, 'mixamorig:LeftShoulder')!.restOffset[0]).toBeGreaterThan(
      findBone(doc, 'mixamorig:LeftShoulder')!.restOffset[0]
    );
    expect(findBone(morphed, 'mixamorig:Hips')!.segment!.profile[0].radiusX).toBeGreaterThan(
      findBone(doc, 'mixamorig:Hips')!.segment!.profile[0].radiusX
    );

    const mesh = generateBodyMesh(morphed);
    expect(validateForGlbExport(morphed, mesh).valid).toBe(true);
  });
});
