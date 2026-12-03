import type { BoneId, SbeDocument, Vec3 } from '../core/types';
import { evaluateSkeleton, getActiveBones } from '../core/skeleton';
import {
  clamp,
  smoothstep,
  vec3Add,
  vec3Cross,
  vec3Dist,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
} from '../core/math';
import { generateRingPoints, sampleProfile } from './rings';
import {
  getBoneIndex,
  normalizeWeights4,
  sampleDistilledSegmentWeights,
  type DistilledWeightProfile,
  type NormalizedWeights4,
} from './weights';
import { buildFootTemplate, buildHandTemplate, buildHeadTemplate } from './templates';
import { generateOutfitParts, type ExtraGeometryPart } from './outfit';
import { generateHairPart } from './hair';
import type { BudgetStatus, GeneratedMeshData } from './types';

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [0.88, 0.72, 0.59];
  const n = parseInt(clean, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export interface GenerateOptions {
  flatShading?: boolean;
  weightProfile?: DistilledWeightProfile | null;
}

/**
 * Pure procedural body generator (no three.js or DOM).
 * Generates torso cage, limb segments with joint blends & hinge creases,
 * welded head/hand/foot templates, analytical skinning weights (<= 4 influences, 0 unweighted),
 * cylindrical UVs, vertex colors, and per-bone triangle budget stats.
 */
export function generateBodyMesh(
  doc: SbeDocument,
  options: GenerateOptions = {}
): GeneratedMeshData {
  const flatShading = options.flatShading ?? true;
  const activeBones = getActiveBones(doc);
  const boneOrder = activeBones.map((b) => b.id);
  const boneIndexMap = new Map<BoneId, number>();
  boneOrder.forEach((id, i) => boneIndexMap.set(id, i));

  const evalMap = evaluateSkeleton(doc);

  const regionColorMap = new Map<string, [number, number, number]>();
  for (const r of doc.materials.regions) {
    regionColorMap.set(r.id, hexToRgb01(r.color));
  }
  const defaultSkinColor = regionColorMap.get('skin') ?? [0.886, 0.722, 0.588];

  // Accumulators in indexed form before optional flat-shading expansion
  const positions: Vec3[] = [];
  const uvs: [number, number][] = [];
  const colors: [number, number, number][] = [];
  const skinList: NormalizedWeights4[] = [];
  const vertexBoneIds: BoneId[] = [];
  const indices: number[] = [];
  const trisByBone: Record<string, number> = {};

  const addTrisCount = (boneId: BoneId, count: number) => {
    trisByBone[boneId] = (trisByBone[boneId] ?? 0) + count;
  };

  const pushVertex = (
    pos: Vec3,
    uv: [number, number],
    color: [number, number, number],
    w: NormalizedWeights4,
    primaryBone: BoneId
  ): number => {
    const idx = positions.length;
    positions.push(pos);
    uvs.push(uv);
    colors.push(color);
    skinList.push(w);
    vertexBoneIds.push(primaryBone);
    return idx;
  };

  // Optional jiggle bone positions for breast / glute bulges
  const breastL = evalMap.get('B_BREAST_L');
  const breastR = evalMap.get('B_BREAST_R');
  const gluteL = evalMap.get('B_GLUTE_L');
  const gluteR = evalMap.get('B_GLUTE_R');
  const jiggleEnabled = doc.skeleton.jiggleBones;

  // --- 1. Generate all segmented bones (continuous torso cage + limbs + neck) ---
  const torsoOrder = [
    'mixamorig:Hips',
    'mixamorig:Spine',
    'mixamorig:Spine1',
    'mixamorig:Spine2',
  ] as const;
  const torsoIds = new Set<string>(torsoOrder);

  // Track last emitted ring vertex offset per bone so torso segments stitch seamlessly
  const lastRingOffsetByBone = new Map<string, { start: number; sides: number }>();

  for (const boneDef of activeBones) {
    if (!boneDef.segment) continue;
    const ev = evalMap.get(boneDef.id);
    if (!ev) continue;

    const seg = boneDef.segment;
    const isTorso = torsoIds.has(boneDef.id);
    // Keep torso cage uniform in sides (anchored to Hips) so rings stitch 1:1 with zero gaps
    const hipsSides = activeBones.find((b) => b.id === 'mixamorig:Hips')?.segment?.sides ?? 10;
    const rawSides = isTorso ? hipsSides : seg.sides;
    const sides = Math.max(4, rawSides - (rawSides % 2));
    const ringCount = Math.max(2, seg.ringCount);
    const col = regionColorMap.get(seg.region ?? 'skin') ?? defaultSkinColor;

    const boneIdx = getBoneIndex(boneIndexMap, boneDef.id);
    const parentIdx = boneDef.parent ? getBoneIndex(boneIndexMap, boneDef.parent, boneIdx) : boneIdx;

    // Determine primary child for distal blend
    const childDef = activeBones.find(
      (b) => b.parent === boneDef.id && !b.isJiggle && (b.segment !== null || b.id.includes('Hand') || b.id.includes('Foot') || b.id.includes('Head'))
    );
    const childIdx = childDef ? getBoneIndex(boneIndexMap, childDef.id, boneIdx) : boneIdx;

    const isShoulder =
      boneDef.id === 'mixamorig:LeftShoulder' || boneDef.id === 'mixamorig:RightShoulder';
    const isUpperArm =
      boneDef.id === 'mixamorig:LeftArm' || boneDef.id === 'mixamorig:RightArm';
    const isUpLeg =
      boneDef.id === 'mixamorig:LeftUpLeg' || boneDef.id === 'mixamorig:RightUpLeg';
    const isKnee = isUpLeg;
    const isElbow = isUpperArm;

    const prevTorsoRing =
      isTorso && boneDef.parent ? lastRingOffsetByBone.get(boneDef.parent) : undefined;
    const canStitchToParent = !!prevTorsoRing && prevTorsoRing.sides === sides;

    const ringVertexOffsets: number[] = [];
    if (canStitchToParent) {
      ringVertexOffsets.push(prevTorsoRing.start);
    }

    const startR = canStitchToParent ? 1 : 0;

    for (let r = startR; r < ringCount; r++) {
      const t = r / (ringCount - 1);
      const prof = sampleProfile(seg.profile, t);

      // For Hips ring 0, drop slightly below hip joint (-0.06m) so pelvis covers upper thigh transition
      const extraY = boneDef.id === 'mixamorig:Hips' && r === 0 ? -0.055 : 0;
      const axisPos = vec3Add(
        vec3Add(ev.headPos, [0, extraY, 0]),
        vec3Scale(ev.axis, t * ev.length)
      );
      const center = vec3Add(
        vec3Add(axisPos, vec3Scale(ev.frameRight, prof.offsetX)),
        vec3Scale(ev.frameForward, prof.offsetZ)
      );

      // Hinge crease near distal end (t >= 0.8) for elbows & knees
      let creaseOpt:
        | { config: NonNullable<typeof seg.crease>; strength: number; innerSign: number }
        | undefined;
      if (seg.crease && t > 0.72) {
        const strength = smoothstep((t - 0.72) / 0.28);
        // Elbow bends forward (+Z), knee bends backward (-Z)
        const innerSign = isKnee ? -1 : isElbow ? 1 : 1;
        creaseOpt = { config: seg.crease, strength, innerSign };
      }

      const ringPts = generateRingPoints(
        center,
        ev.frameRight,
        ev.frameForward,
        prof.radiusX,
        prof.radiusZ,
        seg.roundness,
        sides,
        creaseOpt
      );

      const thisRingStart = positions.length;
      ringVertexOffsets.push(thisRingStart);

      for (let s = 0; s < sides; s++) {
        let pt = ringPts[s];
        const theta = (s / sides) * Math.PI * 2;
        const entries: Array<{ boneIndex: number; weight: number }> = [];

        // Use directional (t, theta) distilled VRoid weight curves when available; fallback to analytical rules
        const distilled = options.weightProfile
          ? sampleDistilledSegmentWeights(
              options.weightProfile,
              boneDef.id,
              t,
              theta,
              boneIndexMap,
              jiggleEnabled
            )
          : null;

        if (distilled) {
          entries.push(...distilled);
        } else if (r === 0 && boneDef.parent && boneDef.id !== 'mixamorig:Hips') {
          if (isUpperArm) {
            // Shoulder-Arm multi-bone blend (max 3 influences)
            const spine2Idx = getBoneIndex(boneIndexMap, 'mixamorig:Spine2', parentIdx);
            entries.push(
              { boneIndex: boneIdx, weight: 0.55 },
              { boneIndex: parentIdx, weight: 0.30 },
              { boneIndex: spine2Idx, weight: 0.15 }
            );
          } else if (isUpLeg) {
            const spineIdx = getBoneIndex(boneIndexMap, 'mixamorig:Spine', parentIdx);
            entries.push(
              { boneIndex: boneIdx, weight: 0.58 },
              { boneIndex: parentIdx, weight: 0.35 },
              { boneIndex: spineIdx, weight: 0.07 }
            );
          } else if (isShoulder) {
            entries.push(
              { boneIndex: boneIdx, weight: 0.55 },
              { boneIndex: parentIdx, weight: 0.45 }
            );
          } else {
            entries.push(
              { boneIndex: boneIdx, weight: 0.55 },
              { boneIndex: parentIdx, weight: 0.45 }
            );
          }
        } else if (r === ringCount - 1 && childDef) {
          entries.push(
            { boneIndex: boneIdx, weight: 0.55 },
            { boneIndex: childIdx, weight: 0.45 }
          );
        } else if (r === 1 && ringCount >= 4 && boneDef.parent && boneDef.id !== 'mixamorig:Hips') {
          entries.push(
            { boneIndex: boneIdx, weight: 0.85 },
            { boneIndex: parentIdx, weight: 0.15 }
          );
        } else {
          entries.push({ boneIndex: boneIdx, weight: 1.0 });
        }

        // Breast & Glute sculpted bulges + optional jiggle weights on torso rings
        if (isTorso) {
          if (boneDef.id === 'mixamorig:Spine2' && breastL && breastR && pt[2] > 0.01) {
            for (const bEv of [breastL, breastR]) {
              const d = vec3Dist(pt, bEv.headPos);
              const radius = 0.088;
              if (d < radius) {
                const influence = smoothstep(1 - d / radius);
                pt = vec3Add(pt, [0, -0.008 * influence, 0.032 * influence]);
                if (jiggleEnabled) {
                  const jIdx = getBoneIndex(boneIndexMap, bEv.id, boneIdx);
                  entries.push({ boneIndex: jIdx, weight: influence * 0.75 });
                }
              }
            }
          }

          if (boneDef.id === 'mixamorig:Hips' && gluteL && gluteR && pt[2] < -0.01) {
            for (const gEv of [gluteL, gluteR]) {
              const d = vec3Dist(pt, gEv.headPos);
              const radius = 0.095;
              if (d < radius) {
                const influence = smoothstep(1 - d / radius);
                pt = vec3Add(pt, [0, -0.006 * influence, -0.022 * influence]);
                if (jiggleEnabled) {
                  const jIdx = getBoneIndex(boneIndexMap, gEv.id, boneIdx);
                  entries.push({ boneIndex: jIdx, weight: influence * 0.65 });
                }
              }
            }
          }
        }

        const w = normalizeWeights4(entries, boneIdx);
        pushVertex(pt, [s / sides, t], col, w, boneDef.id);
      }
    }

    if (ringVertexOffsets.length > 0) {
      lastRingOffsetByBone.set(boneDef.id, {
        start: ringVertexOffsets[ringVertexOffsets.length - 1],
        sides,
      });
    }

    // Loft consecutive rings into triangles (2 * sides * (ringCount - 1))
    for (let r = 0; r < ringVertexOffsets.length - 1; r++) {
      const a0 = ringVertexOffsets[r];
      const b0 = ringVertexOffsets[r + 1];
      for (let s = 0; s < sides; s++) {
        const sn = (s + 1) % sides;
        const i0 = a0 + s;
        const i1 = a0 + sn;
        const i2 = b0 + sn;
        const i3 = b0 + s;
        indices.push(i0, i1, i2, i0, i2, i3);
      }
    }
    addTrisCount(boneDef.id, 2 * sides * (ringVertexOffsets.length - 1));

    // Close bottom of Hips cleanly (pelvis floor cap)
    if (boneDef.id === 'mixamorig:Hips') {
      const firstRingStart = ringVertexOffsets[0];
      const capCenter = vec3Add(ev.headPos, [0, -0.085, -0.005]);
      const capIdx = pushVertex(
        capCenter,
        [0.5, 0],
        col,
        normalizeWeights4([{ boneIndex: boneIdx, weight: 1 }], boneIdx),
        boneDef.id
      );
      for (let s = 0; s < sides; s++) {
        const sn = (s + 1) % sides;
        indices.push(capIdx, firstRingStart + sn, firstRingStart + s);
      }
      addTrisCount(boneDef.id, sides);
    }

    // Close top collar of Spine2 cleanly around Neck base
    if (boneDef.id === 'mixamorig:Spine2') {
      const lastRingStart = ringVertexOffsets[ringVertexOffsets.length - 1];
      const collarCenter = ev.tailPos;
      const capIdx = pushVertex(
        collarCenter,
        [0.5, 1],
        col,
        normalizeWeights4(
          [
            { boneIndex: boneIdx, weight: 0.5 },
            { boneIndex: childIdx, weight: 0.5 },
          ],
          boneIdx
        ),
        boneDef.id
      );
      for (let s = 0; s < sides; s++) {
        const sn = (s + 1) % sides;
        indices.push(lastRingStart + s, lastRingStart + sn, capIdx);
      }
      addTrisCount(boneDef.id, sides);
    }
  }

  // --- 2. Append procedural templates (Head, Hands, Feet) ---
  const appendTemplate = (tpl: ReturnType<typeof buildHeadTemplate>, color: [number, number, number]) => {
    const base = positions.length;
    for (let i = 0; i < tpl.positions.length; i++) {
      pushVertex(tpl.positions[i], tpl.uvs[i], color, tpl.weights[i], tpl.primaryBone);
    }
    for (let i = 0; i < tpl.indices.length; i++) {
      indices.push(base + tpl.indices[i]);
    }
    addTrisCount(tpl.primaryBone, Math.floor(tpl.indices.length / 3));
  };

  const headEv = evalMap.get('mixamorig:Head');
  if (headEv) {
    const headTpl = buildHeadTemplate(
      headEv,
      doc.templates.head.scale,
      getBoneIndex(boneIndexMap, 'mixamorig:Head'),
      getBoneIndex(boneIndexMap, 'mixamorig:Neck')
    );
    appendTemplate(headTpl, defaultSkinColor);
  }

  for (const [handId, foreId] of [
    ['mixamorig:LeftHand', 'mixamorig:LeftForeArm'],
    ['mixamorig:RightHand', 'mixamorig:RightForeArm'],
  ] as const) {
    const handEv = evalMap.get(handId);
    if (handEv) {
      const handTpl = buildHandTemplate(
        handEv,
        doc.templates.hand.scale,
        getBoneIndex(boneIndexMap, handId),
        getBoneIndex(boneIndexMap, foreId)
      );
      appendTemplate(handTpl, defaultSkinColor);
    }
  }

  const bootColor = regionColorMap.get('cloth') ?? defaultSkinColor;
  for (const [footId, legId, toeId] of [
    ['mixamorig:LeftFoot', 'mixamorig:LeftLeg', 'mixamorig:LeftToeBase'],
    ['mixamorig:RightFoot', 'mixamorig:RightLeg', 'mixamorig:RightToeBase'],
  ] as const) {
    const footEv = evalMap.get(footId);
    if (footEv) {
      const footTpl = buildFootTemplate(
        footEv,
        evalMap.get(toeId),
        doc.templates.foot.scale,
        getBoneIndex(boneIndexMap, footId),
        getBoneIndex(boneIndexMap, legId),
        getBoneIndex(boneIndexMap, toeId)
      );
      appendTemplate(footTpl, bootColor);
    }
  }

  // --- 2b. Append simple clothing / light armor & stylized low-poly hair ---
  const appendExtraPart = (part: ExtraGeometryPart) => {
    const base = positions.length;
    for (let i = 0; i < part.positions.length; i++) {
      pushVertex(part.positions[i], part.uvs[i], part.colors[i], part.weights[i], part.primaryBone);
    }
    for (let i = 0; i < part.indices.length; i++) {
      indices.push(base + part.indices[i]);
    }
    addTrisCount(part.label, Math.floor(part.indices.length / 3));
  };

  for (const part of generateOutfitParts(
    doc,
    evalMap,
    boneIndexMap,
    options.weightProfile ?? null
  )) {
    appendExtraPart(part);
  }

  const hairPart = generateHairPart(doc, evalMap, boneIndexMap);
  if (hairPart) {
    appendExtraPart(hairPart);
  }

  // --- 3. Compute normals (flat PS1 or smooth) ---
  const totalTris = Math.floor(indices.length / 3);

  if (flatShading) {
    // Expand vertices per triangle so every face has crisp PS1 flat normals
    const vCount = totalTris * 3;
    const outPos = new Float32Array(vCount * 3);
    const outNorm = new Float32Array(vCount * 3);
    const outUv = new Float32Array(vCount * 2);
    const outCol = new Float32Array(vCount * 3);
    const outIdx = new Uint32Array(vCount);
    const outSkinIdx = new Uint16Array(vCount * 4);
    const outSkinW = new Float32Array(vCount * 4);
    const outBoneIds: BoneId[] = new Array(vCount);

    for (let t = 0; t < totalTris; t++) {
      const ia = indices[t * 3];
      const ib = indices[t * 3 + 1];
      const ic = indices[t * 3 + 2];
      const pa = positions[ia];
      const pb = positions[ib];
      const pc = positions[ic];
      const n = vec3Normalize(vec3Cross(vec3Sub(pb, pa), vec3Sub(pc, pa)), [0, 1, 0]);

      const src = [ia, ib, ic];
      for (let k = 0; k < 3; k++) {
        const vi = t * 3 + k;
        const si = src[k];
        const p = positions[si];
        const u = uvs[si];
        const c = colors[si];
        const sk = skinList[si];

        outPos[vi * 3] = p[0];
        outPos[vi * 3 + 1] = p[1];
        outPos[vi * 3 + 2] = p[2];

        outNorm[vi * 3] = n[0];
        outNorm[vi * 3 + 1] = n[1];
        outNorm[vi * 3 + 2] = n[2];

        outUv[vi * 2] = u[0];
        outUv[vi * 2 + 1] = u[1];

        outCol[vi * 3] = c[0];
        outCol[vi * 3 + 1] = c[1];
        outCol[vi * 3 + 2] = c[2];

        outSkinIdx[vi * 4] = sk.indices[0];
        outSkinIdx[vi * 4 + 1] = sk.indices[1];
        outSkinIdx[vi * 4 + 2] = sk.indices[2];
        outSkinIdx[vi * 4 + 3] = sk.indices[3];

        outSkinW[vi * 4] = sk.weights[0];
        outSkinW[vi * 4 + 1] = sk.weights[1];
        outSkinW[vi * 4 + 2] = sk.weights[2];
        outSkinW[vi * 4 + 3] = sk.weights[3];

        outBoneIds[vi] = vertexBoneIds[si];
        outIdx[vi] = vi;
      }
    }

    return {
      positions: outPos,
      normals: outNorm,
      uvs: outUv,
      colors: outCol,
      indices: outIdx,
      skinIndices: outSkinIdx,
      skinWeights: outSkinW,
      boneOrder,
      vertexBoneIds: outBoneIds,
      trisByBone,
      totalTris,
      totalVerts: vCount,
    };
  }

  // Smooth shading (shared indexed vertices with averaged face normals)
  const vCount = positions.length;
  const outPos = new Float32Array(vCount * 3);
  const outNorm = new Float32Array(vCount * 3);
  const outUv = new Float32Array(vCount * 2);
  const outCol = new Float32Array(vCount * 3);
  const outSkinIdx = new Uint16Array(vCount * 4);
  const outSkinW = new Float32Array(vCount * 4);

  for (let i = 0; i < vCount; i++) {
    outPos[i * 3] = positions[i][0];
    outPos[i * 3 + 1] = positions[i][1];
    outPos[i * 3 + 2] = positions[i][2];
    outUv[i * 2] = uvs[i][0];
    outUv[i * 2 + 1] = uvs[i][1];
    outCol[i * 3] = colors[i][0];
    outCol[i * 3 + 1] = colors[i][1];
    outCol[i * 3 + 2] = colors[i][2];
    for (let j = 0; j < 4; j++) {
      outSkinIdx[i * 4 + j] = skinList[i].indices[j];
      outSkinW[i * 4 + j] = skinList[i].weights[j];
    }
  }

  for (let t = 0; t < totalTris; t++) {
    const ia = indices[t * 3];
    const ib = indices[t * 3 + 1];
    const ic = indices[t * 3 + 2];
    const n = vec3Cross(
      vec3Sub(positions[ib], positions[ia]),
      vec3Sub(positions[ic], positions[ia])
    );
    for (const idx of [ia, ib, ic]) {
      outNorm[idx * 3] += n[0];
      outNorm[idx * 3 + 1] += n[1];
      outNorm[idx * 3 + 2] += n[2];
    }
  }

  for (let i = 0; i < vCount; i++) {
    const n = vec3Normalize([outNorm[i * 3], outNorm[i * 3 + 1], outNorm[i * 3 + 2]], [0, 1, 0]);
    outNorm[i * 3] = n[0];
    outNorm[i * 3 + 1] = n[1];
    outNorm[i * 3 + 2] = n[2];
  }

  return {
    positions: outPos,
    normals: outNorm,
    uvs: outUv,
    colors: outCol,
    indices: new Uint32Array(indices),
    skinIndices: outSkinIdx,
    skinWeights: outSkinW,
    boneOrder,
    vertexBoneIds,
    trisByBone,
    totalTris,
    totalVerts: vCount,
  };
}

/**
 * Inspect generated mesh + document against PS Vita budget limits.
 */
export function computeBudgetStatus(doc: SbeDocument, mesh: GeneratedMeshData): BudgetStatus {
  const trisMax = doc.budget.trisMax;
  const trisRatio = mesh.totalTris / Math.max(1, trisMax);
  const trisLevel: BudgetStatus['trisLevel'] =
    trisRatio > 1 ? 'over' : trisRatio >= 0.8 ? 'warn' : 'ok';

  let maxInfluencesUsed = 0;
  let unweightedCount = 0;

  for (let v = 0; v < mesh.totalVerts; v++) {
    let inf = 0;
    let sum = 0;
    for (let j = 0; j < 4; j++) {
      const w = mesh.skinWeights[v * 4 + j];
      if (w > 1e-5) {
        inf++;
        sum += w;
      }
    }
    if (sum < 0.01) unweightedCount++;
    if (inf > maxInfluencesUsed) maxInfluencesUsed = inf;
  }

  let attachmentTris = 0;
  for (const [k, count] of Object.entries(mesh.trisByBone)) {
    if (k.startsWith('outfit:') || k.startsWith('armor:') || k.startsWith('hair:')) {
      attachmentTris += count;
    }
  }

  return {
    totalTris: mesh.totalTris,
    bodyTris: mesh.totalTris - attachmentTris,
    attachmentTris,
    trisMax,
    trisRatio: clamp(trisRatio, 0, 2),
    trisLevel,
    boneCount: mesh.boneOrder.length,
    bonesMax: doc.budget.bonesMax,
    maxInfluencesUsed,
    influencesMax: doc.budget.influencesMax,
    unweightedCount,
    trisByBone: mesh.trisByBone,
  };
}
