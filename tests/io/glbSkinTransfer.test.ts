import { describe, expect, it } from 'vitest';
import { createWtFemalePreset } from '../../src/core/preset';
import { evaluateSkeleton } from '../../src/core/skeleton';
import type { DistilledWeightProfile } from '../../src/generate/weights';
import {
  applyTPoseSkeletonToDoc,
  detectPalmForward,
  skinExternalGlbMesh,
  type LoadedExternalGlb,
} from '../../src/io/glbSkinTransfer';

function makeSyntheticTPoseGlb(): LoadedExternalGlb {
  const pts: Array<[number, number, number]> = [
    // Torso / Hips / Head
    [0.0, 0.88, 0.08],
    [0.0, 1.2, 0.09],
    [0.0, 1.48, 0.06],
    // Left arm (+X)
    [0.24, 1.304, 0.02],
    [0.34, 1.304, 0.02],
    [0.52, 1.304, 0.02],
    // Right arm (-X)
    [-0.24, 1.304, 0.02],
    [-0.34, 1.304, 0.02],
    [-0.52, 1.304, 0.02],
    // Left & Right legs
    [0.09, 0.62, 0.05],
    [-0.09, 0.62, 0.05],
    [0.09, 0.0, 0.05],
    [0.0, 1.6, 0.0],
  ];

  // Add a vertical (palm-forward) left hand cluster at x in [0.64..0.74] to exercise detectPalmForward & pronateHands
  for (let i = 0; i < 16; i++) {
    const u = i / 15;
    pts.push([0.64 + u * 0.1, 1.24 + (i % 4) * 0.04, 0.005 + (i % 2) * 0.03]);
  }

  const rawPositions = new Float32Array(pts.length * 3);
  const rawNormals = new Float32Array(pts.length * 3);
  const rawUvs = new Float32Array(pts.length * 2);
  const rawColors = new Float32Array(pts.length * 3);
  pts.forEach((p, i) => {
    rawPositions[i * 3] = p[0];
    rawPositions[i * 3 + 1] = p[1];
    rawPositions[i * 3 + 2] = p[2];
    rawNormals[i * 3 + 2] = 1;
    rawColors[i * 3] = 0.8;
    rawColors[i * 3 + 1] = 0.75;
    rawColors[i * 3 + 2] = 0.7;
  });

  const indices = new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 0, 9, 11, 0, 10, 12]);

  return {
    name: 'synthetic_tpose.glb',
    rawPositions,
    rawNormals,
    rawUvs,
    rawColors,
    indices,
    verts: pts.length,
    tris: Math.floor(indices.length / 3),
    suggestedAlignment: {
      scale: 1,
      rotation: [0, 0, 0, 1],
      translation: [0, 0, 0],
    },
  };
}

function makeMockDistilledProfile(): DistilledWeightProfile {
  const station = (t: number, weights: Record<string, number>) => ({
    t,
    count: 10,
    weights,
    quadrants: [weights, weights, weights, weights],
  });

  return {
    format: 'sbe-weight-profile',
    version: 2,
    source: 'sample_tpose.vrm',
    meshName: 'Body',
    vertexCount: 500,
    bins: 2,
    quadrants: 4,
    segments: {
      'mixamorig:LeftArm': {
        stations: [
          station(0, { 'mixamorig:LeftArm': 0.75, 'mixamorig:LeftShoulder': 0.25 }),
          station(1, { 'mixamorig:LeftArm': 0.65, 'mixamorig:LeftForeArm': 0.35 }),
        ],
      },
      'mixamorig:RightArm': {
        stations: [
          station(0, { 'mixamorig:RightArm': 0.75, 'mixamorig:RightShoulder': 0.25 }),
          station(1, { 'mixamorig:RightArm': 0.65, 'mixamorig:RightForeArm': 0.35 }),
        ],
      },
      'mixamorig:Spine2': {
        stations: [
          station(0, { 'mixamorig:Spine2': 0.8, 'mixamorig:Spine1': 0.2 }),
          station(1, { 'mixamorig:Spine2': 0.9, 'mixamorig:Neck': 0.1 }),
        ],
      },
    },
    skeletonHint: {
      sourceHeight: 1.6,
      joints: {
        'mixamorig:Hips': [0, 0.55, 0],
        'mixamorig:LeftArm': [0.11, 0.815, 0],
        'mixamorig:LeftForeArm': [0.27, 0.815, 0],
        'mixamorig:RightArm': [-0.11, 0.815, 0],
        'mixamorig:RightForeArm': [-0.27, 0.815, 0],
      },
    },
  };
}

describe('glbSkinTransfer (T-pose external GLB weight transfer)', () => {
  it('builds a T-pose skeleton and respects distilled VRM skeletonHint', () => {
    const base = createWtFemalePreset();
    const profile = makeMockDistilledProfile();
    const tposeDoc = applyTPoseSkeletonToDoc(base, profile.skeletonHint);
    const evalMap = evaluateSkeleton(tposeDoc);

    const lArm = evalMap.get('mixamorig:LeftArm')!;
    const lFore = evalMap.get('mixamorig:LeftForeArm')!;
    const rArm = evalMap.get('mixamorig:RightArm')!;

    expect(Math.abs(lArm.headPos[1] - lFore.headPos[1])).toBeLessThan(1e-4);
    expect(lFore.headPos[0]).toBeGreaterThan(lArm.headPos[0]);
    expect(rArm.headPos[0]).toBeLessThan(0);
    expect(lArm.headPos[0]).toBeCloseTo(0.176, 3);
  });

  it('transfers distilled weights onto synthetic T-pose GLB with normalized 4-influence skinning', () => {
    const base = createWtFemalePreset();
    const profile = makeMockDistilledProfile();
    const tposeDoc = applyTPoseSkeletonToDoc(base, profile.skeletonHint);
    const glb = makeSyntheticTPoseGlb();

    const skinned = skinExternalGlbMesh(glb, tposeDoc, {
      weightProfile: profile,
      flip180Y: false,
      smoothPasses: 0,
    });

    expect(skinned.totalVerts).toBe(glb.verts);
    expect(skinned.totalTris).toBe(glb.tris);

    for (let v = 0; v < skinned.totalVerts; v++) {
      const sum =
        skinned.skinWeights[v * 4] +
        skinned.skinWeights[v * 4 + 1] +
        skinned.skinWeights[v * 4 + 2] +
        skinned.skinWeights[v * 4 + 3];
      expect(sum).toBeCloseTo(1.0, 4);
    }

    const lArmIdx = skinned.boneOrder.indexOf('mixamorig:LeftArm');
    const rArmIdx = skinned.boneOrder.indexOf('mixamorig:RightArm');
    const neckIdx = skinned.boneOrder.indexOf('mixamorig:Neck');
    expect(skinned.skinIndices[3 * 4]).toBe(lArmIdx);
    expect(skinned.skinIndices[6 * 4]).toBe(rArmIdx);

    // Vertex 2 (y=1.48) is on the Head and must have 0 Neck weight
    for (let k = 0; k < 4; k++) {
      if (skinned.skinIndices[2 * 4 + k] === neckIdx) {
        expect(skinned.skinWeights[2 * 4 + k]).toBe(0);
      }
    }
  });

  it('detects palm-forward hands and pronates forearms +90 deg to palms-down', () => {
    const base = createWtFemalePreset();
    const tposeDoc = applyTPoseSkeletonToDoc(base, null);
    const glb = makeSyntheticTPoseGlb();

    expect(detectPalmForward(glb, false, 1.6)).toBe(true);

    const skinned = skinExternalGlbMesh(glb, tposeDoc, {
      weightProfile: null,
      flip180Y: false,
      smoothPasses: 0,
      pronateHands: true,
    });

    let hy0 = Infinity,
      hy1 = -Infinity,
      hz0 = Infinity,
      hz1 = -Infinity;
    for (let v = 0; v < skinned.totalVerts; v++) {
      if (skinned.positions[v * 3] > 0.62) {
        const y = skinned.positions[v * 3 + 1];
        const z = skinned.positions[v * 3 + 2];
        if (y < hy0) hy0 = y;
        if (y > hy1) hy1 = y;
        if (z < hz0) hz0 = z;
        if (z > hz1) hz1 = z;
      }
    }
    expect(hz1 - hz0).toBeGreaterThan((hy1 - hy0) * 1.4);
  });
});
