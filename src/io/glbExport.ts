import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { SbeDocument } from '../core/types';
import { CLIP_NAMES } from '../core/types';
import { getActiveBones } from '../core/skeleton';
import type { GeneratedMeshData } from '../generate/types';
import {
  CLIP_DURATIONS,
  evaluateClipPose,
  evaluateJiggleRotations,
  isSkeletonInTPose,
} from '../preview/poses';
import { validateForGlbExport } from './glbValidate';

export interface ExportGlbResult {
  blob: Blob;
  filename: string;
  warnings: string[];
}

/**
 * Build a Three.js SkinnedMesh + Skeleton + 9 AnimationClips (30 fps, with baked jiggle if enabled)
 * and export to binary .glb. Rejects if Vita budget/rig validation fails.
 */
export async function exportDocumentToGlb(
  doc: SbeDocument,
  meshData: GeneratedMeshData,
  bakeJiggle = true,
  allowOverBudget = false
): Promise<ExportGlbResult> {
  const validation = validateForGlbExport(doc, meshData, CLIP_NAMES, allowOverBudget);
  if (!validation.valid) {
    throw new Error(`Export rechazado por validación Vita:\n• ${validation.errors.join('\n• ')}`);
  }

  const root = new THREE.Group();
  root.name = doc.name || 'sbe_character';

  const activeBones = getActiveBones(doc);
  const threeBones = new Map<string, THREE.Bone>();

  for (const b of activeBones) {
    const tb = new THREE.Bone();
    tb.name = b.id;
    tb.position.set(b.restOffset[0], b.restOffset[1], b.restOffset[2]);
    tb.quaternion.set(
      b.restRotation[0],
      b.restRotation[1],
      b.restRotation[2],
      b.restRotation[3]
    );
    threeBones.set(b.id, tb);
  }

  let rootBone: THREE.Bone | null = null;
  for (const b of activeBones) {
    const tb = threeBones.get(b.id)!;
    if (b.parent && threeBones.has(b.parent)) {
      threeBones.get(b.parent)!.add(tb);
    } else {
      root.add(tb);
      if (!rootBone) rootBone = tb;
    }
  }

  const orderedBones = meshData.boneOrder.map((id) => threeBones.get(id)!);
  const skeleton = new THREE.Skeleton(orderedBones);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(meshData.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(meshData.normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(meshData.uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(meshData.colors, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(meshData.skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(meshData.skinWeights, 4));
  geo.setIndex(new THREE.BufferAttribute(meshData.indices, 1));

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.05,
  });

  const skinnedMesh = new THREE.SkinnedMesh(geo, mat);
  skinnedMesh.name = `${doc.name}_body`;
  root.add(skinnedMesh);

  root.updateMatrixWorld(true);
  skinnedMesh.bind(skeleton);

  // Build the 9 named animation clips at 30 fps
  const fps = 30;
  const isTPose = isSkeletonInTPose(doc);
  const animations: THREE.AnimationClip[] = [];

  for (const clipName of CLIP_NAMES) {
    const duration = CLIP_DURATIONS[clipName];
    const frameCount = Math.max(2, Math.round(duration * fps));
    const times: number[] = [];
    for (let f = 0; f <= frameCount; f++) {
      times.push((f / frameCount) * duration);
    }

    const boneRotTracks = new Map<string, number[]>();
    const hipsPosTrack: number[] = [];
    const hipsBase = activeBones.find((b) => b.id === 'mixamorig:Hips')?.restOffset ?? [0, 0.93, -0.01];

    for (const t of times) {
      const sample = evaluateClipPose(clipName, t, isTPose);
      const jiggleRots =
        bakeJiggle && doc.skeleton.jiggleBones && doc.animation.jiggle.enabled
          ? evaluateJiggleRotations(
              clipName,
              t,
              doc.animation.jiggle.preset,
              doc.animation.jiggle.breastMaxMm,
              doc.animation.jiggle.gluteMaxMm
            )
          : {};

      const mergedRots = { ...sample.rotations, ...jiggleRots };

      const ro = sample.rootOffset ?? [0, 0, 0];
      hipsPosTrack.push(hipsBase[0] + ro[0], hipsBase[1] + ro[1], hipsBase[2] + ro[2]);

      for (const b of activeBones) {
        const q = mergedRots[b.id];
        if (!q && !boneRotTracks.has(b.id)) continue;
        if (!boneRotTracks.has(b.id)) {
          // Backfill identity for prior frames
          const prevFrames = times.indexOf(t);
          const arr: number[] = [];
          for (let k = 0; k < prevFrames; k++) arr.push(0, 0, 0, 1);
          boneRotTracks.set(b.id, arr);
        }
      }
      for (const [bId, arr] of boneRotTracks.entries()) {
        const q = mergedRots[bId] ?? [0, 0, 0, 1];
        arr.push(q[0], q[1], q[2], q[3]);
      }
    }

    const hipsBone = threeBones.get('mixamorig:Hips');
    const tracks: THREE.KeyframeTrack[] = hipsBone
      ? [new THREE.VectorKeyframeTrack(`${hipsBone.uuid}.position`, times, hipsPosTrack)]
      : [];
    for (const [bId, values] of boneRotTracks.entries()) {
      const tb = threeBones.get(bId);
      if (tb) {
        tracks.push(new THREE.QuaternionKeyframeTrack(`${tb.uuid}.quaternion`, times, values));
      }
    }

    animations.push(new THREE.AnimationClip(clipName, duration, tracks));
  }

  const exporter = new GLTFExporter();
  const arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      root,
      (res) => {
        if (res instanceof ArrayBuffer) {
          resolve(res);
        } else {
          reject(new Error('GLTFExporter did not return binary ArrayBuffer.'));
        }
      },
      (err) => reject(err),
      { binary: true, animations }
    );
  });

  geo.dispose();
  mat.dispose();

  return {
    blob: new Blob([arrayBuffer], { type: 'model/gltf-binary' }),
    filename: `${doc.name || 'character'}.glb`,
    warnings: validation.warnings,
  };
}
