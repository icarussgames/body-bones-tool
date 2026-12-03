import { describe, expect, it } from 'vitest';
import { createWtFemalePreset } from '../../src/core/preset';
import {
  evaluateSkeleton,
  findBone,
  measureSkeletonHeight,
  setBoneLengthInPlace,
} from '../../src/core/skeleton';
import { deserializeSbeDocument, serializeSbeDocument } from '../../src/core/document';
import { vec3Dist } from '../../src/core/math';

describe('FK skeleton & symmetry (F1)', () => {
  it('moves LeftLeg, LeftFoot, and LeftToeBase by exact delta when LeftUpLeg length changes', () => {
    const doc = createWtFemalePreset();
    const before = evaluateSkeleton(doc);
    const upLegBefore = before.get('mixamorig:LeftUpLeg')!;
    const legBefore = before.get('mixamorig:LeftLeg')!;
    const footBefore = before.get('mixamorig:LeftFoot')!;
    const toeBefore = before.get('mixamorig:LeftToeBase')!;

    const delta = 0.08;
    setBoneLengthInPlace(doc, 'mixamorig:LeftUpLeg', upLegBefore.length + delta);

    const after = evaluateSkeleton(doc);
    const legAfter = after.get('mixamorig:LeftLeg')!;
    const footAfter = after.get('mixamorig:LeftFoot')!;
    const toeAfter = after.get('mixamorig:LeftToeBase')!;

    expect(vec3Dist(legBefore.headPos, legAfter.headPos)).toBeCloseTo(delta, 5);
    expect(vec3Dist(footBefore.headPos, footAfter.headPos)).toBeCloseTo(delta, 5);
    expect(vec3Dist(toeBefore.headPos, toeAfter.headPos)).toBeCloseTo(delta, 5);
  });

  it('mirrors LeftArm length to RightArm when symmetry is ON, and respects per-bone unlock', () => {
    const doc = createWtFemalePreset();
    setBoneLengthInPlace(doc, 'mixamorig:LeftArm', 0.28);
    expect(findBone(doc, 'mixamorig:RightArm')!.length).toBeCloseTo(0.28, 5);

    findBone(doc, 'mixamorig:LeftArm')!.symmetryLocked = false;
    setBoneLengthInPlace(doc, 'mixamorig:LeftArm', 0.24);
    expect(findBone(doc, 'mixamorig:LeftArm')!.length).toBeCloseTo(0.24, 5);
    expect(findBone(doc, 'mixamorig:RightArm')!.length).toBeCloseTo(0.28, 5);
  });

  it('round-trips .sbe.json including target & fit metadata', () => {
    const doc = createWtFemalePreset('petal-test');
    doc.target.fit.locked.push('mixamorig:LeftArm.length');
    doc.target.fit.meanErrorM = 0.0082;
    const json = serializeSbeDocument(doc);
    const loaded = deserializeSbeDocument(json);

    expect(loaded.name).toBe('petal-test');
    expect(loaded.target.fit.locked).toContain('mixamorig:LeftArm.length');
    expect(loaded.target.fit.meanErrorM).toBeCloseTo(0.0082, 5);
    expect(measureSkeletonHeight(evaluateSkeleton(loaded))).toBeCloseTo(1.6, 2);
  });
});
