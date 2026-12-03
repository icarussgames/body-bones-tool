import { describe, expect, it } from 'vitest';
import { createWtFemalePreset } from '../../src/core/preset';
import { findBone } from '../../src/core/skeleton';
import { generateBodyMesh } from '../../src/generate/body';
import { autoFitDocumentToTarget, type TargetMeshData } from '../../src/generate/fit';

describe('Target auto-fit & parameter locks (F2b)', () => {
  it('fits a scaled target mesh and preserves locked parameters on re-fit', () => {
    // Create a target mesh by scaling a slightly thicker preset
    const targetDoc = createWtFemalePreset();
    for (const b of targetDoc.skeleton.bones) {
      if (!b.segment) continue;
      for (const k of b.segment.profile) {
        k.radiusX *= 1.15;
        k.radiusZ *= 1.12;
      }
    }
    const targetGen = generateBodyMesh(targetDoc, { flatShading: false });
    const targetMesh: TargetMeshData = {
      positions: targetGen.positions,
      indices: targetGen.indices,
    };

    const workDoc = createWtFemalePreset();
    // Lock LeftArm profile and set a custom radius
    const customRx = 0.031;
    findBone(workDoc, 'mixamorig:LeftArm')!.segment!.profile[1].radiusX = customRx;
    workDoc.target.fit.locked.push('mixamorig:LeftArm.segment.profile');

    const { doc: fitted, error } = autoFitDocumentToTarget(workDoc, targetMesh);

    // Locked parameter must NOT be overwritten
    expect(findBone(fitted, 'mixamorig:LeftArm')!.segment!.profile[1].radiusX).toBeCloseTo(
      customRx,
      5
    );
    // Error metrics populated and reasonable
    expect(fitted.target.fit.appliedAt).not.toBeNull();
    expect(error.meanErrorM).toBeLessThan(0.025);
    expect(Object.keys(error.perSegment).length).toBeGreaterThan(10);
  });
});
