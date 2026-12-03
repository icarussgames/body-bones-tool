import type { BoneDef, BoneId, EvaluatedBone, Quat, SbeDocument, Vec3 } from './types';
import {
  buildBoneFrame,
  quatMultiply,
  quatRotateVec3,
  vec3Add,
  vec3Len,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
} from './math';

/**
 * Primary chain child for each bone: changing parent.length scales this child's restOffset
 * along its direction so the entire limb/spine chain translates cleanly.
 */
export const PRIMARY_CHILD: Partial<Record<string, string>> = {
  'mixamorig:Hips': 'mixamorig:Spine',
  'mixamorig:Spine': 'mixamorig:Spine1',
  'mixamorig:Spine1': 'mixamorig:Spine2',
  'mixamorig:Spine2': 'mixamorig:Neck',
  'mixamorig:Neck': 'mixamorig:Head',
  'mixamorig:LeftShoulder': 'mixamorig:LeftArm',
  'mixamorig:LeftArm': 'mixamorig:LeftForeArm',
  'mixamorig:LeftForeArm': 'mixamorig:LeftHand',
  'mixamorig:RightShoulder': 'mixamorig:RightArm',
  'mixamorig:RightArm': 'mixamorig:RightForeArm',
  'mixamorig:RightForeArm': 'mixamorig:RightHand',
  'mixamorig:LeftUpLeg': 'mixamorig:LeftLeg',
  'mixamorig:LeftLeg': 'mixamorig:LeftFoot',
  'mixamorig:LeftFoot': 'mixamorig:LeftToeBase',
  'mixamorig:RightUpLeg': 'mixamorig:RightLeg',
  'mixamorig:RightLeg': 'mixamorig:RightFoot',
  'mixamorig:RightFoot': 'mixamorig:RightToeBase',
};

export function getActiveBones(doc: SbeDocument): BoneDef[] {
  if (doc.skeleton.jiggleBones) {
    return doc.skeleton.bones;
  }
  return doc.skeleton.bones.filter((b) => !b.isJiggle);
}

export function findBone(doc: SbeDocument, id: BoneId): BoneDef | undefined {
  return doc.skeleton.bones.find((b) => b.id === id);
}

/**
 * Forward Kinematics evaluation of all active bones in bind pose (or with optional local pose rotations).
 */
export function evaluateSkeleton(
  doc: SbeDocument,
  poseRotations?: Partial<Record<BoneId, Quat>>,
  rootOffset?: Vec3
): Map<BoneId, EvaluatedBone> {
  const bones = getActiveBones(doc);
  const byId = new Map<BoneId, BoneDef>();
  for (const b of bones) byId.set(b.id, b);

  const worldPos = new Map<BoneId, Vec3>();
  const worldRot = new Map<BoneId, Quat>();

  // Evaluate in topological order (parents appear before children; fallback to recursive memoization)
  const evalNode = (id: BoneId): void => {
    if (worldPos.has(id)) return;
    const b = byId.get(id);
    if (!b) return;
    const localPose = poseRotations?.[id] ?? [0, 0, 0, 1];
    const localRot = quatMultiply(b.restRotation, localPose);
    if (!b.parent || !byId.has(b.parent)) {
      const basePos = rootOffset ? vec3Add(b.restOffset, rootOffset) : [...b.restOffset] as Vec3;
      worldPos.set(id, basePos);
      worldRot.set(id, localRot);
    } else {
      evalNode(b.parent);
      const pPos = worldPos.get(b.parent)!;
      const pRot = worldRot.get(b.parent)!;
      worldPos.set(id, vec3Add(pPos, quatRotateVec3(pRot, b.restOffset)));
      worldRot.set(id, quatMultiply(pRot, localRot));
    }
  };

  for (const b of bones) evalNode(b.id);

  const result = new Map<BoneId, EvaluatedBone>();
  for (const b of bones) {
    const headPos = worldPos.get(b.id)!;
    const wRot = worldRot.get(b.id)!;

    let tailPos: Vec3;
    const primaryChildId = PRIMARY_CHILD[b.id];
    if (primaryChildId && worldPos.has(primaryChildId)) {
      tailPos = worldPos.get(primaryChildId)!;
    } else {
      const dirLocal = b.endDirection ? vec3Normalize(b.endDirection) : ([0, 1, 0] as Vec3);
      const dirWorld = quatRotateVec3(wRot, dirLocal);
      tailPos = vec3Add(headPos, vec3Scale(dirWorld, b.length));
    }

    const delta = vec3Sub(tailPos, headPos);
    const actualLen = vec3Len(delta);
    const axis = actualLen > 1e-6 ? vec3Scale(delta, 1 / actualLen) : ([0, 1, 0] as Vec3);
    const { right, forward } = buildBoneFrame(axis);

    result.set(b.id, {
      id: b.id,
      parent: b.parent,
      headPos,
      tailPos,
      worldRotation: wRot,
      axis,
      length: actualLen > 1e-6 ? actualLen : b.length,
      frameRight: right,
      frameForward: forward,
    });
  }

  return result;
}

/**
 * Measure total character height (from lowest foot/toe to Head tail).
 */
export function measureSkeletonHeight(evaluated: Map<BoneId, EvaluatedBone>): number {
  const head = evaluated.get('mixamorig:Head');
  if (!head) return 0;
  let minY = Infinity;
  for (const b of evaluated.values()) {
    minY = Math.min(minY, b.headPos[1], b.tailPos[1]);
  }
  const footFloor = Math.min(0, minY);
  return Math.max(0, head.tailPos[1] - footFloor);
}

/**
 * Check if a bone + optional field is locked against auto-fit.
 */
export function isParamLocked(doc: SbeDocument, boneId: BoneId, field?: string): boolean {
  const locked = doc.target.fit.locked;
  if (locked.includes(boneId)) return true;
  if (field && locked.includes(`${boneId}.${field}`)) return true;
  return false;
}

/**
 * Set a bone's length, updating its primary child's restOffset along the bone axis
 * (and shifting shoulder children vertically when Spine2 length changes).
 * Respects symmetry when global symmetry is ON and bone.symmetryLocked !== false.
 */
export function setBoneLengthInPlace(
  doc: SbeDocument,
  boneId: BoneId,
  newLength: number,
  applySymmetry = true
): void {
  const clamped = Math.max(0.02, Math.min(1.2, newLength));
  const bone = findBone(doc, boneId);
  if (!bone) return;

  const delta = clamped - bone.length;
  bone.length = clamped;

  const primaryChildId = PRIMARY_CHILD[boneId];
  if (primaryChildId) {
    const child = findBone(doc, primaryChildId);
    if (child) {
      const dir = vec3Normalize(child.restOffset, [0, 1, 0]);
      child.restOffset = vec3Scale(dir, clamped);
    }
  }

  // Keep shoulders attached proportionally near top of Spine2
  if (boneId === 'mixamorig:Spine2' && Math.abs(delta) > 1e-7) {
    for (const sId of ['mixamorig:LeftShoulder', 'mixamorig:RightShoulder']) {
      const sBone = findBone(doc, sId);
      if (sBone) {
        sBone.restOffset = [sBone.restOffset[0], sBone.restOffset[1] + delta * 0.78, sBone.restOffset[2]];
      }
    }
  }

  if (
    applySymmetry &&
    doc.symmetry &&
    bone.symmetricTo &&
    bone.symmetryLocked !== false
  ) {
    setBoneLengthInPlace(doc, bone.symmetricTo, clamped, false);
  }
}

/**
 * Mirror a bone's segment parameters to its symmetric partner if symmetry is active.
 */
export function mirrorBoneSegmentInPlace(doc: SbeDocument, boneId: BoneId): void {
  if (!doc.symmetry) return;
  const bone = findBone(doc, boneId);
  if (!bone || !bone.symmetricTo || bone.symmetryLocked === false || !bone.segment) return;
  const partner = findBone(doc, bone.symmetricTo);
  if (!partner) return;

  partner.segment = {
    ringCount: bone.segment.ringCount,
    sides: bone.segment.sides,
    roundness: bone.segment.roundness,
    region: bone.segment.region,
    crease: bone.segment.crease ? { ...bone.segment.crease } : null,
    profile: bone.segment.profile.map((k) => ({
      ...k,
      offsetX: -k.offsetX,
    })),
  };
}
