import { describe, expect, it } from 'vitest';
import { createWtFemalePreset } from '../../src/core/preset';
import { findBone } from '../../src/core/skeleton';
import { computeBudgetStatus, generateBodyMesh } from '../../src/generate/body';
import type { DistilledWeightProfile } from '../../src/generate/weights';
import { validateForGlbExport } from '../../src/io/glbValidate';

describe('Procedural body generator, weights & budget (F2/F3/F4)', () => {
  it('generates expected tris for 5x8 arm and reduces when sides=6', () => {
    const doc = createWtFemalePreset();
    const mesh8 = generateBodyMesh(doc);
    // 5 rings x 8 sides => 2 * 8 * (5 - 1) = 64 tris
    expect(mesh8.trisByBone['mixamorig:LeftArm']).toBe(64);

    findBone(doc, 'mixamorig:LeftArm')!.segment!.sides = 6;
    const mesh6 = generateBodyMesh(doc);
    // 5 rings x 6 sides => 2 * 6 * (5 - 1) = 48 tris
    expect(mesh6.trisByBone['mixamorig:LeftArm']).toBe(48);
  });

  it('keeps default WT female 1.60 preset well under 5k tris with valid Vita skinning weights', () => {
    const doc = createWtFemalePreset();
    const mesh = generateBodyMesh(doc);
    const budget = computeBudgetStatus(doc, mesh);

    expect(budget.totalTris).toBeGreaterThan(800);
    expect(budget.totalTris).toBeLessThan(3500);
    expect(budget.unweightedCount).toBe(0);
    expect(budget.maxInfluencesUsed).toBeLessThanOrEqual(4);
    expect(budget.boneCount).toBe(26);

    // Every vertex weights sum to 1.0
    for (let v = 0; v < mesh.totalVerts; v++) {
      const sum =
        mesh.skinWeights[v * 4] +
        mesh.skinWeights[v * 4 + 1] +
        mesh.skinWeights[v * 4 + 2] +
        mesh.skinWeights[v * 4 + 3];
      expect(sum).toBeCloseTo(1.0, 4);
    }

    const val = validateForGlbExport(doc, mesh);
    expect(val.valid).toBe(true);
    expect(val.errors).toHaveLength(0);
  });

  it('switches cleanly between 26 and 22 bones when jiggleBones is toggled', () => {
    const doc = createWtFemalePreset();
    doc.skeleton.jiggleBones = false;
    const mesh = generateBodyMesh(doc);
    const budget = computeBudgetStatus(doc, mesh);
    expect(budget.boneCount).toBe(22);
    expect(validateForGlbExport(doc, mesh).valid).toBe(true);
  });

  it('rejects GLB export when tris exceed Vita budget', () => {
    const doc = createWtFemalePreset();
    doc.budget.trisMax = 500; // artificially tiny budget
    const mesh = generateBodyMesh(doc);
    const val = validateForGlbExport(doc, mesh);
    expect(val.valid).toBe(false);
    expect(val.errors[0]).toContain('Presupuesto de tris excedido');
  });

  it('applies distilled VRoid weight profile cleanly with <= 4 influences and 0 unweighted', () => {
    const profile: DistilledWeightProfile = {
      format: 'sbe-weight-profile',
      version: 1,
      source: 'sample_character.vrm',
      meshName: 'Body (merged)',
      vertexCount: 50568,
      bins: 3,
      segments: {
        'mixamorig:LeftArm': {
          stations: [
            { t: 0.0, count: 100, weights: { 'mixamorig:LeftArm': 0.56, 'mixamorig:LeftShoulder': 0.28, 'mixamorig:Spine2': 0.16 } },
            { t: 0.5, count: 150, weights: { 'mixamorig:LeftArm': 0.97, 'mixamorig:LeftForeArm': 0.03 } },
            { t: 1.0, count: 60, weights: { 'mixamorig:LeftArm': 0.86, 'mixamorig:LeftForeArm': 0.14 } },
          ],
        },
        'mixamorig:Spine2': {
          stations: [
            { t: 0.0, count: 200, weights: { 'mixamorig:Spine2': 0.74, 'mixamorig:Spine1': 0.10, B_BREAST_L: 0.08, B_BREAST_R: 0.08 } },
            { t: 1.0, count: 66, weights: { 'mixamorig:Spine2': 0.51, 'mixamorig:Neck': 0.38, 'mixamorig:Head': 0.11 } },
          ],
        },
      },
    };
    const doc = createWtFemalePreset();
    const mesh = generateBodyMesh(doc, { weightProfile: profile });
    const budget = computeBudgetStatus(doc, mesh);

    expect(budget.unweightedCount).toBe(0);
    expect(budget.maxInfluencesUsed).toBeLessThanOrEqual(4);
    expect(validateForGlbExport(doc, mesh).valid).toBe(true);
  });
});
