import { PRIMARY_CHILD } from '../core/skeleton';
import type { DistilledWeightProfile, DistilledWeightStation } from '../generate/weights';

const VRM_TO_MIXAMORIG: Record<string, string> = {
  hips: 'mixamorig:Hips',
  spine: 'mixamorig:Spine',
  chest: 'mixamorig:Spine1',
  upperChest: 'mixamorig:Spine2',
  neck: 'mixamorig:Neck',
  head: 'mixamorig:Head',
  leftShoulder: 'mixamorig:LeftShoulder',
  leftUpperArm: 'mixamorig:LeftArm',
  leftLowerArm: 'mixamorig:LeftForeArm',
  leftHand: 'mixamorig:LeftHand',
  rightShoulder: 'mixamorig:RightShoulder',
  rightUpperArm: 'mixamorig:RightArm',
  rightLowerArm: 'mixamorig:RightForeArm',
  rightHand: 'mixamorig:RightHand',
  leftUpperLeg: 'mixamorig:LeftUpLeg',
  leftLowerLeg: 'mixamorig:LeftLeg',
  leftFoot: 'mixamorig:LeftFoot',
  leftToes: 'mixamorig:LeftToeBase',
  rightUpperLeg: 'mixamorig:RightUpLeg',
  rightLowerLeg: 'mixamorig:RightLeg',
  rightFoot: 'mixamorig:RightFoot',
  rightToes: 'mixamorig:RightToeBase',
};

interface GltfAccessor {
  bufferView: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4' | 'MAT4';
  normalized?: boolean;
}

interface GltfJson {
  nodes?: Array<{
    name?: string;
    children?: number[];
    translation?: [number, number, number];
    rotation?: [number, number, number, number];
    mesh?: number;
    skin?: number;
  }>;
  materials?: Array<{
    name?: string;
  }>;
  meshes?: Array<{
    name?: string;
    primitives: Array<{
      attributes: Record<string, number>;
      indices?: number;
      material?: number;
    }>;
  }>;
  skins?: Array<{
    name?: string;
    joints: number[];
  }>;
  accessors?: GltfAccessor[];
  bufferViews?: Array<{ byteOffset?: number; byteStride?: number }>;
  extensions?: {
    VRMC_vrm?: { humanoid?: { humanBones?: Record<string, { node: number }> } };
    VRM?: { humanoid?: { humanBones?: Array<{ bone: string; node: number }> } };
  };
}

export interface DistillResult {
  profile: DistilledWeightProfile;
  reportHtml: string;
}

function parseGlbBinary(buffer: ArrayBuffer): { json: GltfJson; bin: DataView } {
  const view = new DataView(buffer);
  if (buffer.byteLength < 12 || view.getUint32(0, true) !== 0x46546c67) {
    throw new Error('El archivo no es un GLB/VRM binario válido.');
  }
  let offset = 12;
  let json: GltfJson | null = null;
  let bin: DataView | null = null;

  const decoder = new TextDecoder('utf-8');
  while (offset + 8 <= buffer.byteLength) {
    const chunkLen = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    if (chunkType === 0x4e4f534a) {
      json = JSON.parse(decoder.decode(new Uint8Array(buffer, dataStart, chunkLen))) as GltfJson;
    } else if (chunkType === 0x004e4942) {
      bin = new DataView(buffer, dataStart, chunkLen);
    }
    offset += 8 + chunkLen;
  }

  if (!json || !bin) {
    throw new Error('GLB/VRM incompleto (falta bloque JSON o BIN).');
  }
  return { json, bin };
}

function readAccessor(
  json: GltfJson,
  bin: DataView,
  accessorIdx: number
): { data: Float32Array; count: number; nComp: number } {
  const acc = json.accessors![accessorIdx];
  const bv = json.bufferViews![acc.bufferView];
  const byteOffset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const compCounts: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const nComp = compCounts[acc.type];
  const compBytes =
    acc.componentType === 5126 || acc.componentType === 5125
      ? 4
      : acc.componentType === 5123 || acc.componentType === 5122
        ? 2
        : 1;
  const stride = bv.byteStride || nComp * compBytes;
  const out = new Float32Array(acc.count * nComp);

  for (let i = 0; i < acc.count; i++) {
    const base = byteOffset + i * stride;
    for (let c = 0; c < nComp; c++) {
      const p = base + c * compBytes;
      let val = 0;
      if (acc.componentType === 5126) val = bin.getFloat32(p, true);
      else if (acc.componentType === 5125) val = bin.getUint32(p, true);
      else if (acc.componentType === 5123) val = bin.getUint16(p, true);
      else if (acc.componentType === 5121) val = bin.getUint8(p);
      else if (acc.componentType === 5122) val = bin.getInt16(p, true);
      else if (acc.componentType === 5120) val = bin.getInt8(p);

      if (acc.normalized) {
        if (acc.componentType === 5121) val /= 255;
        else if (acc.componentType === 5123) val /= 65535;
      }
      out[i * nComp + c] = val;
    }
  }
  return { data: out, count: acc.count, nComp };
}

function computeWorldPositions(json: GltfJson) {
  const nodes = json.nodes ?? [];
  const parentOf = new Array<number>(nodes.length).fill(-1);
  nodes.forEach((n, idx) => {
    for (const ch of n.children ?? []) parentOf[ch] = idx;
  });

  const worldPos: Array<[number, number, number] | null> = new Array(nodes.length).fill(null);
  const worldRot: Array<[number, number, number, number] | null> = new Array(nodes.length).fill(null);

  const quatMul = (
    a: [number, number, number, number],
    b: [number, number, number, number]
  ): [number, number, number, number] => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];

  const quatRot = (
    q: [number, number, number, number],
    v: [number, number, number]
  ): [number, number, number] => {
    const tx = 2 * (q[1] * v[2] - q[2] * v[1]);
    const ty = 2 * (q[2] * v[0] - q[0] * v[2]);
    const tz = 2 * (q[0] * v[1] - q[1] * v[0]);
    return [
      v[0] + q[3] * tx + (q[1] * tz - q[2] * ty),
      v[1] + q[3] * ty + (q[2] * tx - q[0] * tz),
      v[2] + q[3] * tz + (q[0] * ty - q[1] * tx),
    ];
  };

  const evalNode = (i: number): void => {
    if (worldPos[i]) return;
    const n = nodes[i];
    const t: [number, number, number] = n.translation ?? [0, 0, 0];
    const r: [number, number, number, number] = n.rotation ?? [0, 0, 0, 1];
    const p = parentOf[i];
    if (p < 0) {
      worldPos[i] = [...t];
      worldRot[i] = [...r];
    } else {
      evalNode(p);
      const rt = quatRot(worldRot[p]!, t);
      const pp = worldPos[p]!;
      worldPos[i] = [pp[0] + rt[0], pp[1] + rt[1], pp[2] + rt[2]];
      worldRot[i] = quatMul(worldRot[p]!, r);
    }
  };
  for (let i = 0; i < nodes.length; i++) evalNode(i);
  return { worldPos: worldPos as Array<[number, number, number]>, parentOf };
}

function buildCanonicalMap(json: GltfJson, parentOf: number[]) {
  const nodeToCanonical = new Map<number, string>();
  const canonicalToNode = new Map<string, number>();

  const vrm1 = json.extensions?.VRMC_vrm?.humanoid?.humanBones;
  const vrm0 = json.extensions?.VRM?.humanoid?.humanBones;

  if (vrm1) {
    for (const [hName, info] of Object.entries(vrm1)) {
      const target = VRM_TO_MIXAMORIG[hName];
      if (target) {
        nodeToCanonical.set(info.node, target);
        canonicalToNode.set(target, info.node);
      } else if (
        hName.startsWith('left') &&
        /(Thumb|Index|Middle|Ring|Little)/.test(hName)
      ) {
        nodeToCanonical.set(info.node, 'mixamorig:LeftHand');
      } else if (
        hName.startsWith('right') &&
        /(Thumb|Index|Middle|Ring|Little)/.test(hName)
      ) {
        nodeToCanonical.set(info.node, 'mixamorig:RightHand');
      } else if (hName.includes('Eye') || hName === 'jaw') {
        nodeToCanonical.set(info.node, 'mixamorig:Head');
      }
    }
  } else if (Array.isArray(vrm0)) {
    for (const entry of vrm0) {
      const target = VRM_TO_MIXAMORIG[entry.bone];
      if (target) {
        nodeToCanonical.set(entry.node, target);
        canonicalToNode.set(target, entry.node);
      }
    }
  }

  (json.nodes ?? []).forEach((n, idx) => {
    const name = n.name ?? '';
    if (!nodeToCanonical.has(idx)) {
      if (name.startsWith('mixamorig:')) {
        nodeToCanonical.set(idx, name);
        canonicalToNode.set(name, idx);
      } else if (/bust.*_l|_l_bust|breast_l/i.test(name)) {
        nodeToCanonical.set(idx, 'B_BREAST_L');
        if (!canonicalToNode.has('B_BREAST_L')) canonicalToNode.set('B_BREAST_L', idx);
      } else if (/bust.*_r|_r_bust|breast_r/i.test(name)) {
        nodeToCanonical.set(idx, 'B_BREAST_R');
        if (!canonicalToNode.has('B_BREAST_R')) canonicalToNode.set('B_BREAST_R', idx);
      } else if (/glute.*_l|_l_glute/i.test(name)) {
        nodeToCanonical.set(idx, 'B_GLUTE_L');
        if (!canonicalToNode.has('B_GLUTE_L')) canonicalToNode.set('B_GLUTE_L', idx);
      } else if (/glute.*_r|_r_glute/i.test(name)) {
        nodeToCanonical.set(idx, 'B_GLUTE_R');
        if (!canonicalToNode.has('B_GLUTE_R')) canonicalToNode.set('B_GLUTE_R', idx);
      }
    }
  });

  const resolveCanonical = (nodeIdx: number): string => {
    let cur = nodeIdx;
    while (cur >= 0) {
      const mapped = nodeToCanonical.get(cur);
      if (mapped) return mapped;
      cur = parentOf[cur];
    }
    return 'mixamorig:Hips';
  };

  return { resolveCanonical, canonicalToNode };
}

function buildFrame(dir: [number, number, number]) {
  let refF: [number, number, number] = [0, 0, 1];
  if (Math.abs(dir[0] * refF[0] + dir[1] * refF[1] + dir[2] * refF[2]) > 0.92) {
    refF = [0, 1, 0];
  }
  const rx = dir[1] * refF[2] - dir[2] * refF[1];
  const ry = dir[2] * refF[0] - dir[0] * refF[2];
  const rz = dir[0] * refF[1] - dir[1] * refF[0];
  const rl = Math.hypot(rx, ry, rz) || 1;
  const right: [number, number, number] = [rx / rl, ry / rl, rz / rl];
  const fx = right[1] * dir[2] - right[2] * dir[1];
  const fy = right[2] * dir[0] - right[0] * dir[2];
  const fz = right[0] * dir[1] - right[1] * dir[0];
  const fl = Math.hypot(fx, fy, fz) || 1;
  const forward: [number, number, number] = [fx / fl, fy / fl, fz / fl];
  return { right, forward };
}

/**
 * Distill directional (t, theta) skinning weights directly in the browser from any
 * user-supplied rigged .vrm or .glb file, and produce a visual per-bone contact sheet HTML.
 */
export function distillWeightsFromGlbBuffer(
  buffer: ArrayBuffer,
  sourceName: string
): DistillResult {
  const { json, bin } = parseGlbBinary(buffer);
  const { worldPos, parentOf } = computeWorldPositions(json);
  const { resolveCanonical, canonicalToNode } = buildCanonicalMap(json, parentOf);

  const nodes = json.nodes ?? [];
  const meshes = json.meshes ?? [];
  const skins = json.skins ?? [];
  const materials = json.materials ?? [];

  const skinnedNodes = nodes.filter(
    (n) =>
      n.mesh !== undefined &&
      n.skin !== undefined &&
      !/hair/i.test(meshes[n.mesh]?.name ?? '')
  );
  if (skinnedNodes.length === 0) {
    throw new Error('No se encontró una malla skineada (skin + JOINTS_0/WEIGHTS_0) en el archivo.');
  }

  const isPureSkinMat = (matIdx?: number): boolean => {
    if (matIdx === undefined) return false;
    const name = materials[matIdx]?.name ?? '';
    return (
      /skin|body/i.test(name) &&
      !/hair|cloth|shoe|boot|top|bottom|onepiece|skirt|armor|eye|brow|lash|mouth/i.test(name)
    );
  };

  const hasAnyPureSkinPrim = skinnedNodes.some((n) =>
    meshes[n.mesh!].primitives.some((pr) => isPureSkinPrimCandidate(pr, isPureSkinMat))
  );

  function isPureSkinPrimCandidate(
    pr: { attributes: Record<string, number>; material?: number },
    skinCheck: (m?: number) => boolean
  ): boolean {
    return (
      pr.attributes.POSITION !== undefined &&
      pr.attributes.JOINTS_0 !== undefined &&
      pr.attributes.WEIGHTS_0 !== undefined &&
      skinCheck(pr.material)
    );
  }

  const vertices: Array<{ pos: [number, number, number]; weights: Record<string, number> }> = [];
  const primaryMeshName =
    skinnedNodes.map((n) => meshes[n.mesh!]?.name).find((nm) => nm && /body/i.test(nm)) ??
    meshes[skinnedNodes[0].mesh!]?.name ??
    'body';

  for (const sNode of skinnedNodes) {
    const m = meshes[sNode.mesh!];
    const skin = skins[sNode.skin!];
    const jointCanonical = skin.joints.map((nodeIdx) => resolveCanonical(nodeIdx));
    const seenVertsByPosAcc = new Map<number, Set<number>>();

    for (const prim of m.primitives) {
      if (
        prim.attributes.POSITION === undefined ||
        prim.attributes.JOINTS_0 === undefined ||
        prim.attributes.WEIGHTS_0 === undefined
      ) {
        continue;
      }
      const matName = prim.material !== undefined ? (materials[prim.material]?.name ?? '') : '';
      if (/hair/i.test(matName)) continue;
      if (hasAnyPureSkinPrim && !isPureSkinMat(prim.material)) continue;

      const posAccIdx = prim.attributes.POSITION;
      let seen = seenVertsByPosAcc.get(posAccIdx);
      if (!seen) {
        seen = new Set<number>();
        seenVertsByPosAcc.set(posAccIdx, seen);
      }

      const pos = readAccessor(json, bin, posAccIdx);
      const jnt = readAccessor(json, bin, prim.attributes.JOINTS_0);
      const wgt = readAccessor(json, bin, prim.attributes.WEIGHTS_0);

      let vertIndices: Iterable<number>;
      if (prim.indices !== undefined) {
        const idxData = readAccessor(json, bin, prim.indices).data;
        const primSet = new Set<number>();
        for (let k = 0; k < idxData.length; k++) {
          primSet.add(Math.round(idxData[k]));
        }
        vertIndices = primSet;
      } else {
        const all = new Array<number>(pos.count);
        for (let i = 0; i < pos.count; i++) all[i] = i;
        vertIndices = all;
      }

      for (const i of vertIndices) {
        if (i < 0 || i >= pos.count || seen.has(i)) continue;
        seen.add(i);

        const p: [number, number, number] = [
          pos.data[i * 3],
          pos.data[i * 3 + 1],
          pos.data[i * 3 + 2],
        ];
        const wMap: Record<string, number> = {};
        let sum = 0;
        for (let k = 0; k < 4; k++) {
          const w = wgt.data[i * 4 + k];
          if (w <= 1e-5) continue;
          const jIdx = Math.round(jnt.data[i * 4 + k]);
          const cBone = jointCanonical[jIdx] ?? 'mixamorig:Hips';
          wMap[cBone] = (wMap[cBone] ?? 0) + w;
          sum += w;
        }
        if (sum > 1e-5) {
          for (const k of Object.keys(wMap)) wMap[k] /= sum;
        } else {
          wMap['mixamorig:Hips'] = 1;
        }
        vertices.push({ pos: p, weights: wMap });
      }
    }
  }

  if (vertices.length === 0) {
    throw new Error('La malla skineada no contiene vértices con pesos válidos.');
  }

  // Detect if source VRM/GLB faces -Z (e.g. VRM 0.x where Left is -X) and rotate 180° around Y to match editor (+Z front, +X left)
  const lArmNode = canonicalToNode.get('mixamorig:LeftArm');
  const rArmNode = canonicalToNode.get('mixamorig:RightArm');
  const lLegNode = canonicalToNode.get('mixamorig:LeftUpLeg');
  const rLegNode = canonicalToNode.get('mixamorig:RightUpLeg');
  const flip180Y =
    (lArmNode !== undefined && rArmNode !== undefined && worldPos[lArmNode][0] < worldPos[rArmNode][0]) ||
    (lLegNode !== undefined && rLegNode !== undefined && worldPos[lLegNode][0] < worldPos[rLegNode][0]);

  const orientedWorldPos: Array<[number, number, number]> = flip180Y
    ? worldPos.map((p) => [-p[0], p[1], -p[2]])
    : worldPos;

  if (flip180Y) {
    for (const v of vertices) {
      v.pos = [-v.pos[0], v.pos[1], -v.pos[2]];
    }
  }

  // Compute naked body+face bounding box strictly from extracted skin vertices (never Hair/Hats!)
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const v of vertices) {
    const [px, py] = v.pos;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  // Center Z on core torso/pelvis (|x| < 0.12) rather than outstretched hands or hair
  let torsoMinZ = Infinity,
    torsoMaxZ = -Infinity;
  for (const v of vertices) {
    if (Math.abs(v.pos[0]) < 0.12) {
      if (v.pos[2] < torsoMinZ) torsoMinZ = v.pos[2];
      if (v.pos[2] > torsoMaxZ) torsoMaxZ = v.pos[2];
    }
  }
  const sourceHeight = Math.max(0.1, maxY - minY);
  const cx = (minX + maxX) * 0.5;
  const cz = Number.isFinite(torsoMinZ) ? (torsoMinZ + torsoMaxZ) * 0.5 : 0;

  const skeletonJoints: Record<string, [number, number, number]> = {};
  for (const [bId, nodeIdx] of canonicalToNode.entries()) {
    const p = orientedWorldPos[nodeIdx];
    skeletonJoints[bId] = [
      Number(((p[0] - cx) / sourceHeight).toFixed(5)),
      Number(((p[1] - minY) / sourceHeight).toFixed(5)),
      Number(((p[2] - cz) / sourceHeight).toFixed(5)),
    ];
  }

  const boneAxes: Record<
    string,
    {
      head: [number, number, number];
      dir: [number, number, number];
      right: [number, number, number];
      forward: [number, number, number];
      len: number;
    }
  > = {};

  for (const [bId, nodeIdx] of canonicalToNode.entries()) {
    const head = orientedWorldPos[nodeIdx];
    const childId = PRIMARY_CHILD[bId];
    let tail: [number, number, number];
    if (childId && canonicalToNode.has(childId)) {
      tail = orientedWorldPos[canonicalToNode.get(childId)!];
    } else if (bId === 'mixamorig:Head') {
      tail = [head[0], Math.max(head[1] + 0.16, maxY), head[2]];
    } else if (bId.includes('Hand')) {
      const foreId = bId.includes('Left') ? 'mixamorig:LeftForeArm' : 'mixamorig:RightForeArm';
      const foreNode = canonicalToNode.get(foreId);
      if (foreNode !== undefined) {
        const fp = orientedWorldPos[foreNode];
        const fx = head[0] - fp[0];
        const fy = head[1] - fp[1];
        const fz = head[2] - fp[2];
        const fl = Math.hypot(fx, fy, fz) || 1;
        tail = [head[0] + (fx / fl) * 0.13, head[1] + (fy / fl) * 0.13, head[2] + (fz / fl) * 0.13];
      } else {
        const sign = bId.includes('Left') ? 1 : -1;
        tail = [head[0] + sign * 0.13, head[1], head[2]];
      }
    } else if (bId.includes('ToeBase')) {
      tail = [head[0], head[1], head[2] + 0.06];
    } else if (bId.startsWith('B_BREAST_')) {
      tail = [head[0], head[1], head[2] + 0.09];
    } else if (bId.startsWith('B_GLUTE_')) {
      tail = [head[0], head[1], head[2] - 0.09];
    } else {
      tail = [head[0], head[1] + 0.05, head[2]];
    }
    const dx = tail[0] - head[0];
    const dy = tail[1] - head[1];
    const dz = tail[2] - head[2];
    const len = Math.hypot(dx, dy, dz) || 0.05;
    const dir: [number, number, number] = [dx / len, dy / len, dz / len];
    const { right, forward } = buildFrame(dir);
    boneAxes[bId] = { head, dir, right, forward, len };
  }

  const BINS = 11;
  const QUADS = 4;
  interface Bucket {
    count: number;
    sums: Record<string, number>;
  }
  const makeBucket = (): Bucket => ({ count: 0, sums: {} });
  const segmentBins: Record<string, Array<{ all: Bucket; quads: Bucket[] }>> = {};

  for (const bId of Object.keys(boneAxes)) {
    segmentBins[bId] = Array.from({ length: BINS }, () => ({
      all: makeBucket(),
      quads: Array.from({ length: QUADS }, makeBucket),
    }));
  }

  for (const v of vertices) {
    let domBone: string | null = null;
    let domW = -1;
    for (const [bId, w] of Object.entries(v.weights)) {
      if (boneAxes[bId] && w > domW) {
        domW = w;
        domBone = bId;
      }
    }
    if (!domBone) continue;

    const ax = boneAxes[domBone];
    const rx = v.pos[0] - ax.head[0];
    const ry = v.pos[1] - ax.head[1];
    const rz = v.pos[2] - ax.head[2];
    const tRaw = (rx * ax.dir[0] + ry * ax.dir[1] + rz * ax.dir[2]) / ax.len;
    const tClamped = Math.max(0, Math.min(1, tRaw));
    const binIdx = Math.min(BINS - 1, Math.round(tClamped * (BINS - 1)));

    const lx = rx * ax.right[0] + ry * ax.right[1] + rz * ax.right[2];
    const lz = rx * ax.forward[0] + ry * ax.forward[1] + rz * ax.forward[2];
    let theta = Math.atan2(lz, lx);
    if (theta < 0) theta += Math.PI * 2;
    const quadIdx = Math.floor(((theta + Math.PI / 4) % (Math.PI * 2)) / (Math.PI / 2)) % QUADS;

    const slot = segmentBins[domBone][binIdx];
    slot.all.count += 1;
    slot.quads[quadIdx].count += 1;
    for (const [wBone, wVal] of Object.entries(v.weights)) {
      slot.all.sums[wBone] = (slot.all.sums[wBone] ?? 0) + wVal;
      slot.quads[quadIdx].sums[wBone] = (slot.quads[quadIdx].sums[wBone] ?? 0) + wVal;
    }
  }

  const normalizeBucket = (bucket: Bucket, fallbackBone: string): Record<string, number> | null => {
    if (bucket.count === 0) return null;
    const entries = Object.entries(bucket.sums)
      .map(([k, s]) => [k, s / bucket.count] as [string, number])
      .filter(([, w]) => w >= 0.015)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);
    const total = entries.reduce((acc, [, w]) => acc + w, 0) || 1;
    const weights: Record<string, number> = {};
    for (const [k, w] of entries) {
      weights[k] = Number((w / total).toFixed(4));
    }
    return Object.keys(weights).length > 0 ? weights : { [fallbackBone]: 1 };
  };

  const segments: Record<string, { stations: DistilledWeightStation[] }> = {};
  for (const [bId, bins] of Object.entries(segmentBins)) {
    const stations: DistilledWeightStation[] = bins.map((slot, idx) => {
      const t = Number((idx / (BINS - 1)).toFixed(2));
      const allW = normalizeBucket(slot.all, bId) ?? { [bId]: 1 };
      const quadrants = slot.quads.map((q) => normalizeBucket(q, bId) ?? allW);
      return { t, count: slot.all.count, weights: allW, quadrants };
    });
    segments[bId] = { stations };
  }

  const profile: DistilledWeightProfile = {
    format: 'sbe-weight-profile',
    version: 2,
    source: sourceName,
    meshName: primaryMeshName,
    vertexCount: vertices.length,
    bins: BINS,
    quadrants: QUADS,
    segments,
    skeletonHint:
      Object.keys(skeletonJoints).length >= 12
        ? {
            sourceHeight: Number(sourceHeight.toFixed(4)),
            joints: skeletonJoints,
          }
        : undefined,
  };

  const reportHtml = buildContactSheetHtml(profile, vertices, Object.keys(boneAxes));
  return { profile, reportHtml };
}

function buildContactSheetHtml(
  profile: DistilledWeightProfile,
  vertices: Array<{ pos: [number, number, number]; weights: Record<string, number> }>,
  availableBones: string[]
): string {
  const inspectBones = [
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
    'mixamorig:LeftUpLeg',
    'mixamorig:LeftLeg',
    'mixamorig:LeftFoot',
    'mixamorig:LeftToeBase',
    'B_BREAST_L',
  ].filter((b) => availableBones.includes(b));

  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const v of vertices) {
    if (v.pos[0] < minX) minX = v.pos[0];
    if (v.pos[0] > maxX) maxX = v.pos[0];
    if (v.pos[1] < minY) minY = v.pos[1];
    if (v.pos[1] > maxY) maxY = v.pos[1];
  }
  const spanY = Math.max(0.1, maxY - minY);
  const cx = (minX + maxX) * 0.5;
  const step = Math.max(1, Math.floor(vertices.length / 4500));

  const weightColor = (w: number) => {
    if (w < 0.02) return '#1e293b';
    if (w < 0.25) return '#0284c7';
    if (w < 0.5) return '#10b981';
    if (w < 0.75) return '#eab308';
    return '#ef4444';
  };

  const cards = inspectBones
    .map((bId) => {
      const dots: string[] = [];
      let lit = 0;
      for (let i = 0; i < vertices.length; i += step) {
        const v = vertices[i];
        const w = v.weights[bId] ?? 0;
        if (w >= 0.02) lit++;
        const sx = (110 + ((v.pos[0] - cx) / spanY) * 200).toFixed(1);
        const sy = (210 - ((v.pos[1] - minY) / spanY) * 195).toFixed(1);
        dots.push(`<circle cx="${sx}" cy="${sy}" r="${w >= 0.02 ? 1.8 : 0.9}" fill="${weightColor(w)}" />`);
      }

      const stRows = (profile.segments[bId]?.stations ?? [])
        .filter((s) => s.count > 0)
        .map((s) => {
          const summary = Object.entries(s.weights)
            .map(([k, val]) => `${k.replace('mixamorig:', '')}:${Math.round(val * 100)}%`)
            .join(', ');
          return `<div><code>t=${s.t.toFixed(1)}</code> ${summary}</div>`;
        })
        .join('');

      return `<div class="card">
        <div class="card-title">${bId.replace('mixamorig:', '')} <span>(${lit} verts)</span></div>
        <svg viewBox="0 0 220 220" width="220" height="220">${dots.join('')}</svg>
        <div class="stations">${stRows}</div>
      </div>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>Destilación de pesos — ${profile.source}</title>
<style>
  body { background:#0f1217; color:#e2e8f0; font-family:system-ui,sans-serif; margin:16px; }
  h1 { font-size:18px; color:#38bdf8; margin-bottom:4px; }
  .sub { color:#94a3b8; font-size:12px; margin-bottom:16px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(250px, 1fr)); gap:12px; }
  .card { background:#161a22; border:1px solid #2b3344; border-radius:6px; padding:10px; }
  .card-title { font-weight:700; font-size:13px; margin-bottom:6px; display:flex; justify-content:space-between; }
  .card-title span { color:#94a3b8; font-weight:400; font-size:11px; }
  svg { background:#0b0e13; border-radius:4px; display:block; margin:0 auto 8px; }
  .stations { font-size:10px; color:#cbd5e1; line-height:1.45; max-height:140px; overflow:auto; }
  code { color:#38bdf8; }
</style>
</head>
<body>
  <h1>Destilación de pesos: ${profile.source}</h1>
  <div class="sub">Mesh: ${profile.meshName} (${profile.vertexCount} verts) · 4 cuadrantes (t, θ) · Escala: gris 0% → azul 25% → verde 50% → amarillo 75% → rojo 100%</div>
  <div class="grid">${cards}</div>
</body>
</html>`;
}
