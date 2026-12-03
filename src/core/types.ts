export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number]; // [x, y, z, w]

export const MIXAMORIG_22_BONES = [
  'mixamorig:Hips',
  'mixamorig:Spine',
  'mixamorig:Spine1',
  'mixamorig:Spine2',
  'mixamorig:Neck',
  'mixamorig:Head',
  'mixamorig:LeftShoulder',
  'mixamorig:LeftArm',
  'mixamorig:LeftForeArm',
  'mixamorig:LeftHand',
  'mixamorig:RightShoulder',
  'mixamorig:RightArm',
  'mixamorig:RightForeArm',
  'mixamorig:RightHand',
  'mixamorig:LeftUpLeg',
  'mixamorig:LeftLeg',
  'mixamorig:LeftFoot',
  'mixamorig:LeftToeBase',
  'mixamorig:RightUpLeg',
  'mixamorig:RightLeg',
  'mixamorig:RightFoot',
  'mixamorig:RightToeBase',
] as const;

export const JIGGLE_4_BONES = [
  'B_BREAST_L',
  'B_BREAST_R',
  'B_GLUTE_L',
  'B_GLUTE_R',
] as const;

export const ALL_BONE_IDS = [...MIXAMORIG_22_BONES, ...JIGGLE_4_BONES] as const;
export type BoneId = (typeof ALL_BONE_IDS)[number] | string;

export const CLIP_NAMES = [
  'idle',
  'walk',
  'run',
  'attack',
  'attack_thrust',
  'hit',
  'dance',
  'dance_02',
  'victory',
] as const;
export type ClipName = (typeof CLIP_NAMES)[number];

export interface ProfileKey {
  t: number; // 0..1 along bone
  radiusX: number; // front-view width radius (meters)
  radiusZ: number; // side-view depth radius (meters)
  offsetX: number; // local X offset (meters)
  offsetZ: number; // local Z offset (meters)
}

export interface HingeCrease {
  kind: 'hinge';
  axis: 'localX' | 'localZ';
  innerTighten: number; // 0..1
  hardEdge: boolean;
}

export interface SegmentParams {
  ringCount: number; // >= 2
  sides: number; // even >= 4
  roundness: number; // 0..1 (0 = rounded box/stadium, 1 = ellipse)
  profile: ProfileKey[];
  crease: HingeCrease | null;
  region?: 'skin' | 'hair' | 'metal' | 'cloth';
}

export interface BoneDef {
  id: BoneId;
  parent: BoneId | null;
  length: number;
  restOffset: Vec3;
  restRotation: Quat;
  /** End direction in local space for terminal bones (Head, Hands, ToeBase, Jiggle) */
  endDirection?: Vec3;
  symmetricTo: BoneId | null;
  symmetryLocked?: boolean;
  isJiggle?: boolean;
  segment: SegmentParams | null;
}

export interface TemplateRef {
  id: string;
  scale: Vec3;
}

export interface AttachmentDef {
  id: string;
  library: string;
  anchor: { bone: BoneId; t: number };
  offset: { translation: Vec3; rotation: Quat; scale: Vec3 };
  weightMode: 'rigid' | 'inherit' | 'blend';
  blendWeights?: Array<{ bone: BoneId; weight: number }>;
  mirror: string | null;
  enabled: boolean;
}

export interface MaterialRegion {
  id: 'skin' | 'hair' | 'metal' | 'cloth' | string;
  color: string;
}

export interface TargetSegmentError {
  meanErrorM: number;
  maxErrorM: number;
  vertexCount: number;
}

export interface TargetConfig {
  id: string;
  role: 'fitTarget' | 'deformBase';
  path: string;
  height: number;
  up: 'Y';
  forward: '+Z';
  pose: 'A';
  overlayOpacity: number;
  alignment: {
    scale: number;
    rotation: Quat;
    translation: Vec3;
  };
  fit: {
    method: 'section-ls';
    stationsPerBone: number;
    appliedAt: string | null;
    meanErrorM: number | null;
    maxErrorM: number | null;
    perSegment: Record<string, TargetSegmentError>;
    locked: string[];
  };
}

export interface RefImageConfig {
  path: string | null;
  opacity: number;
  scale: number;
  offsetX: number;
  offsetY: number;
}

export interface BodyMorphology {
  /** Target total height in meters (default 1.60) */
  heightM: number;
  /** Body mass/girth delta in [-1, +1] (0 = neutral) */
  weight: number;
  /** Muscular definition & shoulder/limb bulk in [0, 1] (0.25 = neutral) */
  muscle: number;
  /** Silhouette softness/roundness in [0, 1] (0.5 = neutral) */
  softness: number;
}

export type OutfitBaseStyle = 'none' | 'bikini' | 'bodysuit' | 'tunic';

export interface OutfitConfig {
  baseStyle: OutfitBaseStyle;
  primaryColor: string;
  accentColor: string;
  metalColor: string;
  pauldrons: boolean;
  breastplate: boolean;
  belt: boolean;
  skirt: boolean;
  skirtLength: number; // 0.14 .. 0.42 m
}

export type HairStyle = 'none' | 'pixie' | 'bob' | 'wavy_mid' | 'ponytail';

export interface HairConfig {
  style: HairStyle;
  color: string;
  length: number; // 0.5 .. 1.5 multiplier
  volume: number; // 0.7 .. 1.4 multiplier
  wave: number; // 0 .. 1 subtle wave amplitude
}

export interface SbeDocument {
  format: 'sbe';
  version: 1;
  name: string;
  units: 'meters';
  up: 'Y';
  forward: '+Z';
  heightTarget: number;
  symmetry: boolean;
  morphology?: BodyMorphology;
  outfit?: OutfitConfig;
  hair?: HairConfig;
  skeleton: {
    rig: 'mixamorig-22';
    bindPose: 'A';
    jiggleBones: boolean;
    bones: BoneDef[];
  };
  templates: {
    head: TemplateRef;
    hand: TemplateRef;
    foot: TemplateRef;
  };
  attachments: AttachmentDef[];
  materials: {
    atlasSize: number;
    style: 'ps1';
    vertexColorPreview: boolean;
    regions: MaterialRegion[];
  };
  animation: {
    clipPack: string;
    bindPose: 'A';
    jiggle: {
      enabled: boolean;
      preset: 'off' | 'soft' | 'medium' | 'strong';
      breastMaxMm: number;
      gluteMaxMm: number;
    };
  };
  refs: {
    front: RefImageConfig;
    side: RefImageConfig;
  };
  target: TargetConfig;
  budget: {
    trisMax: number;
    influencesMax: number;
    bonesMax: number;
    atlas: number;
  };
}

export interface EvaluatedBone {
  id: BoneId;
  parent: BoneId | null;
  headPos: Vec3;
  tailPos: Vec3;
  worldRotation: Quat;
  axis: Vec3; // unit vector from head to tail
  length: number;
  /** Local orthonormal frame: right (X), up/axis (Y), forward (Z) */
  frameRight: Vec3;
  frameForward: Vec3;
}
