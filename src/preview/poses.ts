import type { BoneId, ClipName, Quat, SbeDocument, Vec3 } from '../core/types';
import { CLIP_NAMES } from '../core/types';
import { quatFromEulerXYZ, quatMultiply } from '../core/math';

export type TestPoseId = 'a-pose' | 'wave' | 'elbow-90' | 'arm-up' | 'split';

export interface PoseSample {
  rotations: Partial<Record<BoneId, Quat>>;
  rootOffset?: Vec3;
}

export function isSkeletonInTPose(doc: SbeDocument): boolean {
  const fore = doc.skeleton.bones.find((b) => b.id === 'mixamorig:LeftForeArm');
  if (!fore) return false;
  return Math.abs(fore.restOffset[0]) > Math.abs(fore.restOffset[1]) * 1.5;
}

export const TEST_POSES: Record<TestPoseId, { label: string; sample: PoseSample }> = {
  'a-pose': {
    label: 'Rest Pose',
    sample: { rotations: {} },
  },
  wave: {
    label: 'Saludo',
    sample: {
      rotations: {
        'mixamorig:Head': quatFromEulerXYZ(0.05, 0.28, 0),
        'mixamorig:RightShoulder': quatFromEulerXYZ(0, 0, -0.22),
        'mixamorig:RightArm': quatFromEulerXYZ(-0.1, 0, -1.65),
        'mixamorig:RightForeArm': quatFromEulerXYZ(-0.25, 0, 0),
        'mixamorig:LeftArm': quatFromEulerXYZ(0.1, 0, 0.08),
        'mixamorig:LeftForeArm': quatFromEulerXYZ(-0.85, 0, 0.35),
        'mixamorig:LeftUpLeg': quatFromEulerXYZ(-0.32, 0, 0.05),
        'mixamorig:LeftLeg': quatFromEulerXYZ(0.6, 0, 0),
        'mixamorig:RightUpLeg': quatFromEulerXYZ(0.12, 0, -0.04),
      },
    },
  },
  'elbow-90': {
    label: 'Codo 90°',
    sample: {
      rotations: {
        'mixamorig:LeftForeArm': quatFromEulerXYZ(-Math.PI * 0.5, 0, 0),
        'mixamorig:RightForeArm': quatFromEulerXYZ(-Math.PI * 0.5, 0, 0),
        'mixamorig:LeftLeg': quatFromEulerXYZ(0.22, 0, 0),
        'mixamorig:RightLeg': quatFromEulerXYZ(0.22, 0, 0),
      },
    },
  },
  'arm-up': {
    label: 'Brazo ↑',
    sample: {
      rotations: {
        'mixamorig:LeftShoulder': quatFromEulerXYZ(0, 0, 0.25),
        'mixamorig:LeftArm': quatFromEulerXYZ(-0.15, 0, 1.35),
        'mixamorig:RightShoulder': quatFromEulerXYZ(0, 0, -0.25),
        'mixamorig:RightArm': quatFromEulerXYZ(-0.15, 0, -1.35),
      },
    },
  },
  split: {
    label: 'Split',
    sample: {
      rotations: {
        'mixamorig:LeftUpLeg': quatFromEulerXYZ(-0.85, 0, 0.2),
        'mixamorig:LeftLeg': quatFromEulerXYZ(0.35, 0, 0),
        'mixamorig:RightUpLeg': quatFromEulerXYZ(0.75, 0, -0.2),
        'mixamorig:RightLeg': quatFromEulerXYZ(0.45, 0, 0),
      },
      rootOffset: [0, -0.14, 0],
    },
  },
};

const Q_TPOSE_TO_APOSE_L = quatFromEulerXYZ(0, 0, -1.08);
const Q_TPOSE_TO_APOSE_R = quatFromEulerXYZ(0, 0, 1.08);

function adaptSampleToTPose(sample: PoseSample): PoseSample {
  const rot: Partial<Record<BoneId, Quat>> = { ...sample.rotations };
  const lArm = rot['mixamorig:LeftArm'] ?? [0, 0, 0, 1];
  const rArm = rot['mixamorig:RightArm'] ?? [0, 0, 0, 1];
  rot['mixamorig:LeftArm'] = quatMultiply(lArm, Q_TPOSE_TO_APOSE_L);
  rot['mixamorig:RightArm'] = quatMultiply(rArm, Q_TPOSE_TO_APOSE_R);

  if (rot['mixamorig:LeftForeArm']) {
    const q = rot['mixamorig:LeftForeArm'];
    const flex = -2 * Math.atan2(q[0], q[3]);
    rot['mixamorig:LeftForeArm'] = quatFromEulerXYZ(0, -flex, 0);
  }
  if (rot['mixamorig:RightForeArm']) {
    const q = rot['mixamorig:RightForeArm'];
    const flex = -2 * Math.atan2(q[0], q[3]);
    rot['mixamorig:RightForeArm'] = quatFromEulerXYZ(0, flex, 0);
  }
  return { rotations: rot, rootOffset: sample.rootOffset };
}

export function getTestPoseSample(pose: TestPoseId, isTPose = false): PoseSample {
  if (!isTPose || pose === 'a-pose') {
    return TEST_POSES[pose].sample;
  }
  if (pose === 'wave') {
    return {
      rotations: {
        'mixamorig:Head': quatFromEulerXYZ(0.05, 0.32, 0),
        'mixamorig:RightShoulder': quatFromEulerXYZ(0, 0, -0.18),
        'mixamorig:RightArm': quatFromEulerXYZ(0, 0.15, -0.68),
        'mixamorig:RightForeArm': quatFromEulerXYZ(0, 0.22, 0),
        'mixamorig:LeftShoulder': quatFromEulerXYZ(0, 0, -0.1),
        'mixamorig:LeftArm': quatFromEulerXYZ(0.15, -0.22, -1.02),
        'mixamorig:LeftForeArm': quatFromEulerXYZ(0, -0.85, -0.35),
        'mixamorig:LeftUpLeg': quatFromEulerXYZ(-0.35, 0, 0.06),
        'mixamorig:LeftLeg': quatFromEulerXYZ(0.65, 0, 0),
        'mixamorig:RightUpLeg': quatFromEulerXYZ(0.12, 0, -0.04),
      },
    };
  }
  if (pose === 'arm-up') {
    return {
      rotations: {
        'mixamorig:LeftShoulder': quatFromEulerXYZ(0, 0, 0.22),
        'mixamorig:LeftArm': quatFromEulerXYZ(0, 0, 0.9),
        'mixamorig:RightShoulder': quatFromEulerXYZ(0, 0, -0.22),
        'mixamorig:RightArm': quatFromEulerXYZ(0, 0, -0.9),
      },
    };
  }
  return adaptSampleToTPose(TEST_POSES[pose].sample);
}

export const CLIP_DURATIONS: Record<ClipName, number> = {
  idle: 2.0,
  walk: 1.0,
  run: 0.7,
  attack: 0.9,
  attack_thrust: 0.85,
  hit: 0.65,
  dance: 2.0,
  dance_02: 2.0,
  victory: 1.6,
};

/**
 * Evaluate a procedural clip at time `t` (seconds), returning local bone rotations
 * keyed by mixamorig bone name so all 9 clips work across both A-pose and T-pose rigs.
 */
export function evaluateClipPose(clip: ClipName, timeSec: number, isTPose = false): PoseSample {
  const base = evaluateClipPoseAPose(clip, timeSec);
  return isTPose ? adaptSampleToTPose(base) : base;
}

function evaluateClipPoseAPose(clip: ClipName, timeSec: number): PoseSample {
  const dur = CLIP_DURATIONS[clip];
  const u = ((timeSec % dur) + dur) % dur;
  const p = (u / dur) * Math.PI * 2;
  const s = Math.sin(p);
  const c = Math.cos(p);
  const s2 = Math.sin(p * 2);

  switch (clip) {
    case 'idle':
      return {
        rotations: {
          'mixamorig:Spine': quatFromEulerXYZ(0.03 * s, 0.02 * c, 0),
          'mixamorig:Spine2': quatFromEulerXYZ(0.04 * s, 0, 0),
          'mixamorig:Head': quatFromEulerXYZ(-0.03 * s, 0.05 * c, 0),
          'mixamorig:LeftArm': quatFromEulerXYZ(0.04 * s, 0, -0.05 + 0.03 * c),
          'mixamorig:RightArm': quatFromEulerXYZ(0.04 * s, 0, 0.05 - 0.03 * c),
          'mixamorig:LeftForeArm': quatFromEulerXYZ(-0.18, 0, 0),
          'mixamorig:RightForeArm': quatFromEulerXYZ(-0.18, 0, 0),
        },
        rootOffset: [0, 0.008 * s, 0],
      };

    case 'walk':
      return {
        rotations: {
          'mixamorig:Hips': quatFromEulerXYZ(0.03, 0.1 * s, 0.04 * s),
          'mixamorig:Spine': quatFromEulerXYZ(0.04, -0.08 * s, 0),
          'mixamorig:LeftUpLeg': quatFromEulerXYZ(-0.45 * s, 0, 0),
          'mixamorig:LeftLeg': quatFromEulerXYZ(Math.max(0, 0.55 * c), 0, 0),
          'mixamorig:RightUpLeg': quatFromEulerXYZ(0.45 * s, 0, 0),
          'mixamorig:RightLeg': quatFromEulerXYZ(Math.max(0, -0.55 * c), 0, 0),
          'mixamorig:LeftArm': quatFromEulerXYZ(0.35 * s, 0, -0.08),
          'mixamorig:LeftForeArm': quatFromEulerXYZ(-0.25 - 0.15 * Math.max(0, -s), 0, 0),
          'mixamorig:RightArm': quatFromEulerXYZ(-0.35 * s, 0, 0.08),
          'mixamorig:RightForeArm': quatFromEulerXYZ(-0.25 - 0.15 * Math.max(0, s), 0, 0),
        },
        rootOffset: [0, 0.022 * Math.abs(c) - 0.01, 0],
      };

    case 'run':
      return {
        rotations: {
          'mixamorig:Hips': quatFromEulerXYZ(0.14, 0.16 * s, 0.06 * s),
          'mixamorig:Spine': quatFromEulerXYZ(0.12, -0.14 * s, 0),
          'mixamorig:LeftUpLeg': quatFromEulerXYZ(-0.85 * s - 0.1, 0, 0),
          'mixamorig:LeftLeg': quatFromEulerXYZ(0.25 + Math.max(0, 1.05 * c), 0, 0),
          'mixamorig:RightUpLeg': quatFromEulerXYZ(0.85 * s - 0.1, 0, 0),
          'mixamorig:RightLeg': quatFromEulerXYZ(0.25 + Math.max(0, -1.05 * c), 0, 0),
          'mixamorig:LeftArm': quatFromEulerXYZ(0.75 * s, 0, -0.12),
          'mixamorig:LeftForeArm': quatFromEulerXYZ(-0.95, 0, 0),
          'mixamorig:RightArm': quatFromEulerXYZ(-0.75 * s, 0, 0.12),
          'mixamorig:RightForeArm': quatFromEulerXYZ(-0.95, 0, 0),
        },
        rootOffset: [0, 0.045 * Math.abs(c) - 0.02, 0],
      };

    case 'attack': {
      const swing = Math.sin(p);
      return {
        rotations: {
          'mixamorig:Hips': quatFromEulerXYZ(0.06, -0.35 * swing, 0),
          'mixamorig:Spine2': quatFromEulerXYZ(0.1, -0.45 * swing, 0),
          'mixamorig:RightArm': quatFromEulerXYZ(-1.1 + 0.9 * swing, -0.4 * swing, -0.55),
          'mixamorig:RightForeArm': quatFromEulerXYZ(-0.65, 0, 0),
          'mixamorig:LeftArm': quatFromEulerXYZ(-0.3, 0.2, 0.3),
          'mixamorig:LeftForeArm': quatFromEulerXYZ(-0.8, 0, 0),
          'mixamorig:LeftUpLeg': quatFromEulerXYZ(-0.25, 0, 0.1),
          'mixamorig:RightUpLeg': quatFromEulerXYZ(0.22, 0, -0.1),
        },
        rootOffset: [0, -0.025, 0.04 * Math.max(0, swing)],
      };
    }

    case 'attack_thrust': {
      const thrust = Math.max(0, Math.sin(p));
      return {
        rotations: {
          'mixamorig:Spine': quatFromEulerXYZ(0.18 * thrust, -0.3 * thrust, 0),
          'mixamorig:RightArm': quatFromEulerXYZ(-1.35 * thrust - 0.2, 0, -0.15),
          'mixamorig:RightForeArm': quatFromEulerXYZ(-0.15 * (1 - thrust), 0, 0),
          'mixamorig:LeftArm': quatFromEulerXYZ(0.35 * thrust, 0, 0.25),
          'mixamorig:LeftUpLeg': quatFromEulerXYZ(-0.4 * thrust, 0, 0),
          'mixamorig:LeftLeg': quatFromEulerXYZ(0.45 * thrust, 0, 0),
          'mixamorig:RightUpLeg': quatFromEulerXYZ(0.35 * thrust, 0, 0),
        },
        rootOffset: [0, -0.03 * thrust, 0.09 * thrust],
      };
    }

    case 'hit': {
      const recoil = Math.max(0, Math.sin(p));
      return {
        rotations: {
          'mixamorig:Spine': quatFromEulerXYZ(-0.28 * recoil, 0.15 * recoil, 0),
          'mixamorig:Spine2': quatFromEulerXYZ(-0.22 * recoil, 0, 0),
          'mixamorig:Head': quatFromEulerXYZ(-0.3 * recoil, 0, 0.12 * recoil),
          'mixamorig:LeftArm': quatFromEulerXYZ(-0.4 * recoil, 0, 0.45 * recoil),
          'mixamorig:RightArm': quatFromEulerXYZ(-0.4 * recoil, 0, -0.45 * recoil),
        },
        rootOffset: [0, -0.02 * recoil, -0.06 * recoil],
      };
    }

    case 'dance':
      return {
        rotations: {
          'mixamorig:Hips': quatFromEulerXYZ(0, 0.18 * s, 0.14 * c),
          'mixamorig:Spine1': quatFromEulerXYZ(0.06 * s2, -0.12 * s, -0.1 * c),
          'mixamorig:Head': quatFromEulerXYZ(0.06 * s2, 0.14 * s, 0.08 * c),
          'mixamorig:LeftArm': quatFromEulerXYZ(-0.45 + 0.35 * s, 0, 0.85 + 0.35 * c),
          'mixamorig:LeftForeArm': quatFromEulerXYZ(-0.75 + 0.25 * c, 0, 0),
          'mixamorig:RightArm': quatFromEulerXYZ(-0.45 - 0.35 * s, 0, -0.85 + 0.35 * c),
          'mixamorig:RightForeArm': quatFromEulerXYZ(-0.75 - 0.25 * c, 0, 0),
          'mixamorig:LeftUpLeg': quatFromEulerXYZ(-0.25 * Math.max(0, s), 0, 0.08),
          'mixamorig:LeftLeg': quatFromEulerXYZ(0.45 * Math.max(0, s), 0, 0),
          'mixamorig:RightUpLeg': quatFromEulerXYZ(-0.25 * Math.max(0, -s), 0, -0.08),
          'mixamorig:RightLeg': quatFromEulerXYZ(0.45 * Math.max(0, -s), 0, 0),
        },
        rootOffset: [0.03 * c, 0.03 * Math.abs(s2), 0],
      };

    case 'dance_02':
      return {
        rotations: {
          'mixamorig:Hips': quatFromEulerXYZ(0.05 * s2, 0.22 * c, 0.12 * s),
          'mixamorig:Spine2': quatFromEulerXYZ(0.08 * c, -0.18 * c, -0.08 * s),
          'mixamorig:LeftArm': quatFromEulerXYZ(-0.9 + 0.4 * c, 0.2 * s, 1.05),
          'mixamorig:LeftForeArm': quatFromEulerXYZ(-0.6 - 0.3 * s, 0, 0),
          'mixamorig:RightArm': quatFromEulerXYZ(-0.9 - 0.4 * c, -0.2 * s, -1.05),
          'mixamorig:RightForeArm': quatFromEulerXYZ(-0.6 + 0.3 * s, 0, 0),
          'mixamorig:LeftUpLeg': quatFromEulerXYZ(-0.18 * s2, 0, 0.12 * c),
          'mixamorig:RightUpLeg': quatFromEulerXYZ(0.18 * s2, 0, -0.12 * c),
        },
        rootOffset: [0, 0.035 * Math.abs(s), 0],
      };

    case 'victory': {
      const cheer = 0.5 + 0.5 * Math.sin(p);
      return {
        rotations: {
          'mixamorig:Spine2': quatFromEulerXYZ(-0.08 * cheer, 0, 0),
          'mixamorig:Head': quatFromEulerXYZ(-0.1 * cheer, 0.08 * c, 0),
          'mixamorig:LeftShoulder': quatFromEulerXYZ(0, 0, 0.25 * cheer),
          'mixamorig:LeftArm': quatFromEulerXYZ(-0.2, 0, 1.15 + 0.3 * cheer),
          'mixamorig:LeftForeArm': quatFromEulerXYZ(-0.35, 0, 0),
          'mixamorig:RightShoulder': quatFromEulerXYZ(0, 0, -0.25 * cheer),
          'mixamorig:RightArm': quatFromEulerXYZ(-0.2, 0, -1.15 - 0.3 * cheer),
          'mixamorig:RightForeArm': quatFromEulerXYZ(-0.35, 0, 0),
        },
        rootOffset: [0, 0.04 * cheer, 0],
      };
    }
  }
}

export const JIGGLE_PRESET_AMPLITUDE: Record<'off' | 'soft' | 'medium' | 'strong', number> = {
  off: 0,
  soft: 0.55,
  medium: 1.0,
  strong: 1.45,
};

/**
 * Simple analytical damped-spring secondary jiggle offsets for preview & clip baking
 * on B_BREAST_L/R and B_GLUTE_L/R driven by root vertical acceleration.
 */
export function evaluateJiggleRotations(
  clip: ClipName,
  timeSec: number,
  preset: 'off' | 'soft' | 'medium' | 'strong',
  breastMaxMm: number,
  gluteMaxMm: number
): Partial<Record<BoneId, Quat>> {
  const amp = JIGGLE_PRESET_AMPLITUDE[preset];
  if (amp <= 0) return {};

  const dur = CLIP_DURATIONS[clip];
  const p = (((timeSec % dur) + dur) % dur) / dur * Math.PI * 2;
  // Phase-lagged vertical bounce
  const lag = Math.sin(p * 2 - 0.65);
  const sway = Math.cos(p - 0.45);
  const energy = clip === 'idle' ? 0.15 : clip === 'run' || clip === 'dance' || clip === 'dance_02' ? 1.0 : 0.6;

  // Convert mm displacement on a ~45mm lever arm into radians
  const breastRad = Math.min(0.45, ((breastMaxMm / 1000) / 0.045) * 0.45 * amp * energy);
  const gluteRad = Math.min(0.32, ((gluteMaxMm / 1000) / 0.045) * 0.45 * amp * energy);

  return {
    B_BREAST_L: quatFromEulerXYZ(breastRad * lag, breastRad * 0.35 * sway, 0),
    B_BREAST_R: quatFromEulerXYZ(breastRad * lag, -breastRad * 0.35 * sway, 0),
    B_GLUTE_L: quatFromEulerXYZ(-gluteRad * lag, 0, 0),
    B_GLUTE_R: quatFromEulerXYZ(-gluteRad * lag, 0, 0),
  };
}

export { CLIP_NAMES };
