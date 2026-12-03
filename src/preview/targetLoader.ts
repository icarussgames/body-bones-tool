import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Quat, Vec3 } from '../core/types';
import type { TargetMeshData } from '../generate/fit';
import { computeAutoAlignment } from '../generate/fit';

export interface LoadedTargetGlb {
  scene: THREE.Group;
  rawPositions: Float32Array;
  rawIndices: Uint32Array;
  rawJointPositions: Record<string, Vec3>;
  tris: number;
  verts: number;
  suggestedAlignment: { scale: number; rotation: Quat; translation: Vec3 };
}

/**
 * Load a target GLB from URL or ArrayBuffer, extract merged triangle mesh & any mixamorig joints,
 * and prepare a semi-transparent ghost Group for the viewport.
 */
export async function loadTargetGlb(
  source: string | ArrayBuffer,
  targetHeight = 1.6
): Promise<LoadedTargetGlb> {
  const loader = new GLTFLoader();
  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    if (typeof source === 'string') {
      loader.load(source, resolve, undefined, reject);
    } else {
      loader.parse(source, '', resolve, reject);
    }
  });

  const root = gltf.scene;
  root.updateMatrixWorld(true);

  const posChunks: number[] = [];
  const idxChunks: number[] = [];
  let vertOffset = 0;

  const rawJointPositions: Record<string, Vec3> = {};
  const tmpVec = new THREE.Vector3();

  root.traverse((obj) => {
    if (obj instanceof THREE.Bone || obj.name.startsWith('mixamorig:') || obj.name.startsWith('B_')) {
      obj.getWorldPosition(tmpVec);
      rawJointPositions[obj.name] = [tmpVec.x, tmpVec.y, tmpVec.z];
    }

    if (obj instanceof THREE.Mesh && obj.geometry) {
      const geo = obj.geometry as THREE.BufferGeometry;
      const posAttr = geo.getAttribute('position');
      if (!posAttr) return;

      const matWorld = obj.matrixWorld;
      for (let i = 0; i < posAttr.count; i++) {
        tmpVec.fromBufferAttribute(posAttr, i).applyMatrix4(matWorld);
        posChunks.push(tmpVec.x, tmpVec.y, tmpVec.z);
      }

      const idx = geo.getIndex();
      if (idx) {
        for (let i = 0; i < idx.count; i++) {
          idxChunks.push(vertOffset + idx.getX(i));
        }
      } else {
        for (let i = 0; i < posAttr.count; i++) {
          idxChunks.push(vertOffset + i);
        }
      }
      vertOffset += posAttr.count;
    }
  });

  const rawPositions = new Float32Array(posChunks);
  const rawIndices = new Uint32Array(idxChunks);
  const suggestedAlignment = computeAutoAlignment(rawPositions, targetHeight);

  // Check if the GLB is already aligned (height ~1.60m, feet near 0, X span > Z span)
  let minY = Infinity,
    maxY = -Infinity;
  for (let i = 1; i < rawPositions.length; i += 3) {
    if (rawPositions[i] < minY) minY = rawPositions[i];
    if (rawPositions[i] > maxY) maxY = rawPositions[i];
  }
  const alreadyAligned =
    Math.abs(maxY - minY - targetHeight) < 0.08 &&
    Math.abs(minY) < 0.05 &&
    suggestedAlignment.rotation[1] === 0;

  return {
    scene: root,
    rawPositions,
    rawIndices,
    rawJointPositions,
    tris: Math.floor(rawIndices.length / 3),
    verts: Math.floor(rawPositions.length / 3),
    suggestedAlignment: alreadyAligned
      ? { scale: 1, rotation: [0, 0, 0, 1], translation: [0, 0, 0] }
      : suggestedAlignment,
  };
}

/**
 * Apply target.alignment transform to rawPositions and rawJointPositions to produce world-space TargetMeshData.
 */
export function buildAlignedTargetData(
  loaded: LoadedTargetGlb,
  alignment: { scale: number; rotation: Quat; translation: Vec3 }
): TargetMeshData {
  const mat = new THREE.Matrix4().compose(
    new THREE.Vector3(...alignment.translation),
    new THREE.Quaternion(...alignment.rotation),
    new THREE.Vector3(alignment.scale, alignment.scale, alignment.scale)
  );

  const alignedPos = new Float32Array(loaded.rawPositions.length);
  const v = new THREE.Vector3();
  for (let i = 0; i < loaded.rawPositions.length; i += 3) {
    v.set(loaded.rawPositions[i], loaded.rawPositions[i + 1], loaded.rawPositions[i + 2]).applyMatrix4(
      mat
    );
    alignedPos[i] = v.x;
    alignedPos[i + 1] = v.y;
    alignedPos[i + 2] = v.z;
  }

  const jointWorldPositions: Record<string, Vec3> = {};
  for (const [name, p] of Object.entries(loaded.rawJointPositions)) {
    v.set(p[0], p[1], p[2]).applyMatrix4(mat);
    jointWorldPositions[name] = [v.x, v.y, v.z];
  }

  return {
    positions: alignedPos,
    indices: loaded.rawIndices,
    jointWorldPositions:
      Object.keys(jointWorldPositions).length >= 16 ? jointWorldPositions : undefined,
  };
}
