import type { BoneDef, SbeDocument, SegmentParams, Vec3 } from './types';
import { vec3Len } from './math';

function makeSymPair(
  leftId: string,
  rightId: string,
  parentL: string,
  parentR: string,
  restOffsetL: Vec3,
  length: number,
  segment: SegmentParams | null,
  endDirectionL?: Vec3,
  isJiggle?: boolean
): [BoneDef, BoneDef] {
  const cloneSeg = (seg: SegmentParams | null, mirrorX: boolean): SegmentParams | null => {
    if (!seg) return null;
    return {
      ...seg,
      crease: seg.crease ? { ...seg.crease } : null,
      profile: seg.profile.map((k) => ({
        ...k,
        offsetX: mirrorX ? -k.offsetX : k.offsetX,
      })),
    };
  };

  const left: BoneDef = {
    id: leftId,
    parent: parentL,
    length,
    restOffset: [...restOffsetL],
    restRotation: [0, 0, 0, 1],
    ...(endDirectionL ? { endDirection: [...endDirectionL] } : {}),
    symmetricTo: rightId,
    symmetryLocked: true,
    ...(isJiggle ? { isJiggle: true } : {}),
    segment: cloneSeg(segment, false),
  };

  const right: BoneDef = {
    id: rightId,
    parent: parentR,
    length,
    restOffset: [-restOffsetL[0], restOffsetL[1], restOffsetL[2]],
    restRotation: [0, 0, 0, 1],
    ...(endDirectionL
      ? { endDirection: [-endDirectionL[0], endDirectionL[1], endDirectionL[2]] }
      : {}),
    symmetricTo: leftId,
    symmetryLocked: true,
    ...(isJiggle ? { isJiggle: true } : {}),
    segment: cloneSeg(segment, true),
  };

  return [left, right];
}

export function createWtFemalePreset(name = 'wt-femenino-160'): SbeDocument {
  // Standard A-pose restOffsets (1.60 m, Y-up, +Z)
  const spineOff: Vec3 = [0, 0.06, -0.005];
  const spine1Off: Vec3 = [0, 0.06, -0.005];
  const spine2Off: Vec3 = [0, 0.08, -0.005];
  const neckOff: Vec3 = [0, 0.20, 0];
  const headOff: Vec3 = [0, 0.07, 0.01];

  const lShoulderOff: Vec3 = [0.045, 0.155, -0.01];
  const lArmOff: Vec3 = [0.12, -0.035, -0.025];
  const lForeArmOff: Vec3 = [0.09, -0.185, 0.01];
  const lHandOff: Vec3 = [0.075, -0.14, 0.025];

  const lUpLegOff: Vec3 = [0.09, -0.06, 0];
  const lLegOff: Vec3 = [0.032, -0.36, 0.005];
  const lFootOff: Vec3 = [0.028, -0.385, -0.06];
  const lToeOff: Vec3 = [0.005, -0.095, 0.135];

  const [lShoulder, rShoulder] = makeSymPair(
    'mixamorig:LeftShoulder',
    'mixamorig:RightShoulder',
    'mixamorig:Spine2',
    'mixamorig:Spine2',
    lShoulderOff,
    vec3Len(lArmOff),
    {
      ringCount: 3,
      sides: 6,
      roundness: 0.85,
      region: 'skin',
      profile: [
        { t: 0.0, radiusX: 0.052, radiusZ: 0.048, offsetX: 0, offsetZ: 0 },
        { t: 1.0, radiusX: 0.044, radiusZ: 0.042, offsetX: 0, offsetZ: 0 },
      ],
      crease: null,
    }
  );

  const [lArm, rArm] = makeSymPair(
    'mixamorig:LeftArm',
    'mixamorig:RightArm',
    'mixamorig:LeftShoulder',
    'mixamorig:RightShoulder',
    lArmOff,
    vec3Len(lForeArmOff),
    {
      ringCount: 5,
      sides: 8,
      roundness: 0.85,
      region: 'skin',
      profile: [
        { t: 0.0, radiusX: 0.044, radiusZ: 0.042, offsetX: 0, offsetZ: 0 },
        { t: 0.4, radiusX: 0.043, radiusZ: 0.040, offsetX: 0, offsetZ: 0.004 },
        { t: 1.0, radiusX: 0.033, radiusZ: 0.032, offsetX: 0, offsetZ: 0 },
      ],
      crease: {
        kind: 'hinge',
        axis: 'localX',
        innerTighten: 0.65,
        hardEdge: true,
      },
    }
  );

  const [lForeArm, rForeArm] = makeSymPair(
    'mixamorig:LeftForeArm',
    'mixamorig:RightForeArm',
    'mixamorig:LeftArm',
    'mixamorig:RightArm',
    lForeArmOff,
    vec3Len(lHandOff),
    {
      ringCount: 5,
      sides: 8,
      roundness: 0.82,
      region: 'skin',
      profile: [
        { t: 0.0, radiusX: 0.033, radiusZ: 0.032, offsetX: 0, offsetZ: 0 },
        { t: 0.35, radiusX: 0.034, radiusZ: 0.031, offsetX: 0, offsetZ: 0.002 },
        { t: 1.0, radiusX: 0.023, radiusZ: 0.021, offsetX: 0, offsetZ: 0 },
      ],
      crease: null,
    }
  );

  const [lHand, rHand] = makeSymPair(
    'mixamorig:LeftHand',
    'mixamorig:RightHand',
    'mixamorig:LeftForeArm',
    'mixamorig:RightForeArm',
    lHandOff,
    0.115,
    null,
    [0.45, -0.87, 0.16]
  );

  const [lUpLeg, rUpLeg] = makeSymPair(
    'mixamorig:LeftUpLeg',
    'mixamorig:RightUpLeg',
    'mixamorig:Hips',
    'mixamorig:Hips',
    lUpLegOff,
    vec3Len(lLegOff),
    {
      ringCount: 6,
      sides: 8,
      roundness: 0.88,
      region: 'skin',
      profile: [
        { t: 0.0, radiusX: 0.088, radiusZ: 0.085, offsetX: 0.004, offsetZ: -0.004 },
        { t: 0.35, radiusX: 0.082, radiusZ: 0.080, offsetX: 0.0, offsetZ: 0.004 },
        { t: 0.75, radiusX: 0.064, radiusZ: 0.062, offsetX: 0.0, offsetZ: 0.002 },
        { t: 1.0, radiusX: 0.052, radiusZ: 0.052, offsetX: 0.0, offsetZ: 0.0 },
      ],
      crease: {
        kind: 'hinge',
        axis: 'localX',
        innerTighten: 0.62,
        hardEdge: true,
      },
    }
  );

  const [lLeg, rLeg] = makeSymPair(
    'mixamorig:LeftLeg',
    'mixamorig:RightLeg',
    'mixamorig:LeftUpLeg',
    'mixamorig:RightUpLeg',
    lLegOff,
    vec3Len(lFootOff),
    {
      ringCount: 6,
      sides: 8,
      roundness: 0.85,
      region: 'skin',
      profile: [
        { t: 0.0, radiusX: 0.052, radiusZ: 0.052, offsetX: 0, offsetZ: 0 },
        { t: 0.35, radiusX: 0.055, radiusZ: 0.057, offsetX: 0, offsetZ: -0.009 },
        { t: 0.75, radiusX: 0.039, radiusZ: 0.041, offsetX: 0, offsetZ: -0.004 },
        { t: 1.0, radiusX: 0.032, radiusZ: 0.034, offsetX: 0, offsetZ: 0 },
      ],
      crease: null,
    }
  );

  const [lFoot, rFoot] = makeSymPair(
    'mixamorig:LeftFoot',
    'mixamorig:RightFoot',
    'mixamorig:LeftLeg',
    'mixamorig:RightLeg',
    lFootOff,
    vec3Len(lToeOff),
    null
  );

  const [lToe, rToe] = makeSymPair(
    'mixamorig:LeftToeBase',
    'mixamorig:RightToeBase',
    'mixamorig:LeftFoot',
    'mixamorig:RightFoot',
    lToeOff,
    0.07,
    null,
    [0, -0.1, 0.995]
  );

  const [bBreastL, bBreastR] = makeSymPair(
    'B_BREAST_L',
    'B_BREAST_R',
    'mixamorig:Spine2',
    'mixamorig:Spine2',
    [0.062, 0.065, 0.087],
    0.045,
    null,
    [0.12, -0.15, 0.98],
    true
  );

  const [bGluteL, bGluteR] = makeSymPair(
    'B_GLUTE_L',
    'B_GLUTE_R',
    'mixamorig:Hips',
    'mixamorig:Hips',
    [0.072, -0.045, -0.095],
    0.045,
    null,
    [0.1, -0.2, -0.97],
    true
  );

  const bones: BoneDef[] = [
    {
      id: 'mixamorig:Hips',
      parent: null,
      length: vec3Len(spineOff),
      restOffset: [0, 0.93, -0.01],
      restRotation: [0, 0, 0, 1],
      symmetricTo: null,
      segment: {
        ringCount: 3,
        sides: 10,
        roundness: 0.85,
        region: 'skin',
        profile: [
          { t: 0.0, radiusX: 0.165, radiusZ: 0.118, offsetX: 0, offsetZ: -0.012 },
          { t: 0.5, radiusX: 0.160, radiusZ: 0.112, offsetX: 0, offsetZ: -0.008 },
          { t: 1.0, radiusX: 0.140, radiusZ: 0.100, offsetX: 0, offsetZ: -0.004 },
        ],
        crease: null,
      },
    },
    {
      id: 'mixamorig:Spine',
      parent: 'mixamorig:Hips',
      length: vec3Len(spine1Off),
      restOffset: spineOff,
      restRotation: [0, 0, 0, 1],
      symmetricTo: null,
      segment: {
        ringCount: 3,
        sides: 10,
        roundness: 0.85,
        region: 'skin',
        profile: [
          { t: 0.0, radiusX: 0.140, radiusZ: 0.100, offsetX: 0, offsetZ: -0.004 },
          { t: 1.0, radiusX: 0.112, radiusZ: 0.088, offsetX: 0, offsetZ: 0.002 },
        ],
        crease: null,
      },
    },
    {
      id: 'mixamorig:Spine1',
      parent: 'mixamorig:Spine',
      length: vec3Len(spine2Off),
      restOffset: spine1Off,
      restRotation: [0, 0, 0, 1],
      symmetricTo: null,
      segment: {
        ringCount: 3,
        sides: 10,
        roundness: 0.84,
        region: 'skin',
        profile: [
          { t: 0.0, radiusX: 0.112, radiusZ: 0.088, offsetX: 0, offsetZ: 0.002 },
          { t: 1.0, radiusX: 0.124, radiusZ: 0.098, offsetX: 0, offsetZ: 0.008 },
        ],
        crease: null,
      },
    },
    {
      id: 'mixamorig:Spine2',
      parent: 'mixamorig:Spine1',
      length: vec3Len(neckOff),
      restOffset: spine2Off,
      restRotation: [0, 0, 0, 1],
      symmetricTo: null,
      segment: {
        ringCount: 4,
        sides: 10,
        roundness: 0.82,
        region: 'skin',
        profile: [
          { t: 0.0, radiusX: 0.124, radiusZ: 0.098, offsetX: 0, offsetZ: 0.008 },
          { t: 0.38, radiusX: 0.136, radiusZ: 0.116, offsetX: 0, offsetZ: 0.022 },
          { t: 0.78, radiusX: 0.142, radiusZ: 0.092, offsetX: 0, offsetZ: 0.004 },
          { t: 1.0, radiusX: 0.072, radiusZ: 0.062, offsetX: 0, offsetZ: 0.0 },
        ],
        crease: null,
      },
    },
    {
      id: 'mixamorig:Neck',
      parent: 'mixamorig:Spine2',
      length: vec3Len(headOff),
      restOffset: neckOff,
      restRotation: [0, 0, 0, 1],
      symmetricTo: null,
      segment: {
        ringCount: 3,
        sides: 8,
        roundness: 0.9,
        region: 'skin',
        profile: [
          { t: 0.0, radiusX: 0.052, radiusZ: 0.050, offsetX: 0, offsetZ: 0 },
          { t: 0.5, radiusX: 0.044, radiusZ: 0.044, offsetX: 0, offsetZ: 0 },
          { t: 1.0, radiusX: 0.045, radiusZ: 0.046, offsetX: 0, offsetZ: 0.004 },
        ],
        crease: null,
      },
    },
    {
      id: 'mixamorig:Head',
      parent: 'mixamorig:Neck',
      length: 0.20,
      restOffset: headOff,
      restRotation: [0, 0, 0, 1],
      endDirection: [0, 1, 0],
      symmetricTo: null,
      segment: null,
    },
    lShoulder,
    lArm,
    lForeArm,
    lHand,
    rShoulder,
    rArm,
    rForeArm,
    rHand,
    lUpLeg,
    lLeg,
    lFoot,
    lToe,
    rUpLeg,
    rLeg,
    rFoot,
    rToe,
    bBreastL,
    bBreastR,
    bGluteL,
    bGluteR,
  ];

  return {
    format: 'sbe',
    version: 1,
    name,
    units: 'meters',
    up: 'Y',
    forward: '+Z',
    heightTarget: 1.6,
    symmetry: true,
    skeleton: {
      rig: 'mixamorig-22',
      bindPose: 'A',
      jiggleBones: true,
      bones,
    },
    templates: {
      head: { id: 'head_wt_f_01', scale: [1, 1, 1] },
      hand: { id: 'hand_mitten_01', scale: [1, 1, 1] },
      foot: { id: 'foot_boot_01', scale: [1, 1, 1] },
    },
    attachments: [],
    materials: {
      atlasSize: 1024,
      style: 'ps1',
      vertexColorPreview: true,
      regions: [
        { id: 'skin', color: '#e2b896' },
        { id: 'hair', color: '#2a1a12' },
        { id: 'metal', color: '#8a9098' },
        { id: 'cloth', color: '#3d4a6e' },
      ],
    },
    animation: {
      clipPack: 'builtin://mixamorig_9',
      bindPose: 'A',
      jiggle: {
        enabled: true,
        preset: 'medium',
        breastMaxMm: 24,
        gluteMaxMm: 12,
      },
    },
    refs: {
      front: { path: null, opacity: 0.45, scale: 1.0, offsetX: 0, offsetY: 0 },
      side: { path: null, opacity: 0.45, scale: 1.0, offsetX: 0, offsetY: 0 },
    },
    target: {
      id: 'none',
      role: 'fitTarget',
      path: '',
      height: 1.6,
      up: 'Y',
      forward: '+Z',
      pose: 'A',
      overlayOpacity: 0.35,
      alignment: {
        scale: 1,
        rotation: [0, 0, 0, 1],
        translation: [0, 0, 0],
      },
      fit: {
        method: 'section-ls',
        stationsPerBone: 8,
        appliedAt: null,
        meanErrorM: null,
        maxErrorM: null,
        perSegment: {},
        locked: [],
      },
    },
    budget: {
      trisMax: 5000,
      influencesMax: 4,
      bonesMax: 26,
      atlas: 1024,
    },
  };
}

export function createSlenderPreset(): SbeDocument {
  const doc = createWtFemalePreset('wt-delgada-160');
  for (const b of doc.skeleton.bones) {
    if (!b.segment) continue;
    for (const k of b.segment.profile) {
      k.radiusX *= 0.88;
      k.radiusZ *= 0.88;
    }
  }
  return doc;
}

export function createRobustPreset(): SbeDocument {
  const doc = createWtFemalePreset('wt-robusta-165');
  doc.heightTarget = 1.65;
  for (const b of doc.skeleton.bones) {
    if (!b.segment) continue;
    for (const k of b.segment.profile) {
      k.radiusX *= 1.14;
      k.radiusZ *= 1.12;
    }
  }
  return doc;
}

export const PRESETS: Record<string, { label: string; create: () => SbeDocument }> = {
  'wt-femenino-160': { label: 'WT femenino 1.60 m', create: () => createWtFemalePreset() },
  'wt-delgada-160': { label: 'WT delgada 1.60 m', create: () => createSlenderPreset() },
  'wt-robusta-165': { label: 'WT robusta 1.65 m', create: () => createRobustPreset() },
};
