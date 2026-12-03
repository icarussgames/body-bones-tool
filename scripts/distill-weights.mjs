#!/usr/bin/env node
/**
 * Distills real skinning weights from a VRM (VRoid 0.x / 1.0) or rigged GLB
 * into a parametric weight profile JSON + visual per-bone contact sheet HTML.
 *
 * Usage:
 *   node scripts/distill-weights.mjs <input.vrm|.glb> <output-prefix>
 * Example:
 *   node scripts/distill-weights.mjs path/to/character.vrm out/character_weights
 */

import fs from 'node:fs';
import path from 'node:path';

const inputPath = process.argv[2];
const outPrefix = process.argv[3] || 'public/weights/distilled';

if (!inputPath) {
  console.error('Usage: node scripts/distill-weights.mjs <input.vrm|.glb> [output-prefix]');
  process.exit(1);
}

const VRM_TO_MIXAMORIG = {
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

const PRIMARY_CHILD = {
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

function parseGlb(filePath) {
  const buf = fs.readFileSync(filePath);
  const magic = buf.readUInt32LE(0);
  if (magic !== 0x46546c67) throw new Error('Not a valid GLB/VRM binary file');

  let offset = 12;
  let json = null;
  let bin = null;
  while (offset < buf.length) {
    const chunkLen = buf.readUInt32LE(offset);
    const chunkType = buf.readUInt32LE(offset + 4);
    const chunkData = buf.subarray(offset + 8, offset + 8 + chunkLen);
    if (chunkType === 0x4e4f534a) {
      json = JSON.parse(chunkData.toString('utf8'));
    } else if (chunkType === 0x004e4942) {
      bin = chunkData;
    }
    offset += 8 + chunkLen;
  }
  return { json, bin };
}

function readAccessor(json, bin, accessorIdx) {
  const acc = json.accessors[accessorIdx];
  const bv = json.bufferViews[acc.bufferView];
  const byteOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const compCounts = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const nComp = compCounts[acc.type];
  const byteStride = bv.byteStride || 0;

  const compBytes =
    acc.componentType === 5126 || acc.componentType === 5125
      ? 4
      : acc.componentType === 5123 || acc.componentType === 5122
        ? 2
        : 1;
  const stride = byteStride || nComp * compBytes;

  const out = new Float32Array(acc.count * nComp);
  for (let i = 0; i < acc.count; i++) {
    const base = byteOffset + i * stride;
    for (let c = 0; c < nComp; c++) {
      const p = base + c * compBytes;
      let val = 0;
      if (acc.componentType === 5126) val = bin.readFloatLE(p);
      else if (acc.componentType === 5125) val = bin.readUInt32LE(p);
      else if (acc.componentType === 5123) val = bin.readUInt16LE(p);
      else if (acc.componentType === 5121) val = bin.readUInt8(p);
      else if (acc.componentType === 5122) val = bin.readInt16LE(p);
      else if (acc.componentType === 5120) val = bin.readInt8(p);

      if (acc.normalized) {
        if (acc.componentType === 5121) val /= 255;
        else if (acc.componentType === 5123) val /= 65535;
      }
      out[i * nComp + c] = val;
    }
  }
  return { data: out, count: acc.count, nComp };
}

function computeWorldPositions(json) {
  const nodes = json.nodes || [];
  const parentOf = new Array(nodes.length).fill(-1);
  nodes.forEach((n, idx) => {
    for (const ch of n.children || []) parentOf[ch] = idx;
  });

  // Simple translation + rotation accumulation (VRM bind pose is usually identity rotations)
  const worldPos = new Array(nodes.length).fill(null);
  const worldRot = new Array(nodes.length).fill(null);

  const quatMul = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
  const quatRot = (q, v) => {
    const tx = 2 * (q[1] * v[2] - q[2] * v[1]);
    const ty = 2 * (q[2] * v[0] - q[0] * v[2]);
    const tz = 2 * (q[0] * v[1] - q[1] * v[0]);
    return [
      v[0] + q[3] * tx + (q[1] * tz - q[2] * ty),
      v[1] + q[3] * ty + (q[2] * tx - q[0] * tz),
      v[2] + q[3] * tz + (q[0] * ty - q[1] * tx),
    ];
  };

  const evalNode = (i) => {
    if (worldPos[i]) return;
    const n = nodes[i];
    const t = n.translation || [0, 0, 0];
    const r = n.rotation || [0, 0, 0, 1];
    const p = parentOf[i];
    if (p < 0) {
      worldPos[i] = [...t];
      worldRot[i] = [...r];
    } else {
      evalNode(p);
      const rt = quatRot(worldRot[p], t);
      worldPos[i] = [worldPos[p][0] + rt[0], worldPos[p][1] + rt[1], worldPos[p][2] + rt[2]];
      worldRot[i] = quatMul(worldRot[p], r);
    }
  };
  for (let i = 0; i < nodes.length; i++) evalNode(i);
  return { worldPos, parentOf };
}

function buildCanonicalMap(json, parentOf) {
  const nodeToCanonical = new Map();
  const canonicalToNode = new Map();

  const vrm1 = json.extensions?.VRMC_vrm?.humanoid?.humanBones;
  const vrm0 = json.extensions?.VRM?.humanoid?.humanBones;

  if (vrm1) {
    for (const [hName, info] of Object.entries(vrm1)) {
      const target = VRM_TO_MIXAMORIG[hName];
      if (target) {
        nodeToCanonical.set(info.node, target);
        canonicalToNode.set(target, info.node);
      } else if (hName.startsWith('left') && (hName.includes('Thumb') || hName.includes('Index') || hName.includes('Middle') || hName.includes('Ring') || hName.includes('Little'))) {
        nodeToCanonical.set(info.node, 'mixamorig:LeftHand');
      } else if (hName.startsWith('right') && (hName.includes('Thumb') || hName.includes('Index') || hName.includes('Middle') || hName.includes('Ring') || hName.includes('Little'))) {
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

  // Also check node names for mixamorig:* or VRoid bust bones (J_Sec_L_Bust* / Breast_L)
  (json.nodes || []).forEach((n, idx) => {
    const name = n.name || '';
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
      }
    }
  });

  // For any unmapped secondary/helper bone, walk up parent chain to nearest canonical ancestor
  const resolveCanonical = (nodeIdx) => {
    let cur = nodeIdx;
    while (cur >= 0) {
      if (nodeToCanonical.has(cur)) return nodeToCanonical.get(cur);
      cur = parentOf[cur];
    }
    return 'mixamorig:Hips';
  };

  return { resolveCanonical, canonicalToNode };
}

function main() {
  const { json, bin } = parseGlb(inputPath);
  const { worldPos, parentOf } = computeWorldPositions(json);
  const { resolveCanonical, canonicalToNode } = buildCanonicalMap(json, parentOf);

  // Pick Body mesh (prefer name containing 'Body', else first skinned mesh)
  let meshNode = (json.nodes || []).find(
    (n) => n.mesh !== undefined && n.skin !== undefined && /body/i.test(json.meshes[n.mesh]?.name || '')
  );
  if (!meshNode) {
    meshNode = (json.nodes || []).find((n) => n.mesh !== undefined && n.skin !== undefined);
  }
  if (!meshNode) throw new Error('No skinned body mesh found in file');

  const mesh = json.meshes[meshNode.mesh];
  const skin = json.skins[meshNode.skin];
  const jointCanonical = skin.joints.map((nodeIdx) => resolveCanonical(nodeIdx));

  console.log(`Source: ${path.basename(inputPath)} | Mesh: "${mesh.name}" | Joints: ${skin.joints.length}`);

  // Collect all vertices & collapsed canonical weights across all primitives of the body mesh
  const vertices = []; // { pos: [x,y,z], weights: Record<canonicalBone, number> }
  for (const prim of mesh.primitives) {
    if (!prim.attributes.POSITION || !prim.attributes.JOINTS_0 || !prim.attributes.WEIGHTS_0) continue;
    const pos = readAccessor(json, bin, prim.attributes.POSITION);
    const jnt = readAccessor(json, bin, prim.attributes.JOINTS_0);
    const wgt = readAccessor(json, bin, prim.attributes.WEIGHTS_0);

    for (let i = 0; i < pos.count; i++) {
      const p = [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]];
      const wMap = {};
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const w = wgt.data[i * 4 + k];
        if (w <= 1e-5) continue;
        const jIdx = Math.round(jnt.data[i * 4 + k]);
        const cBone = jointCanonical[jIdx] || 'mixamorig:Hips';
        wMap[cBone] = (wMap[cBone] || 0) + w;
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

  console.log(`Extracted ${vertices.length} body vertices.`);

  // Build canonical segment axes + orthonormal local frame (right, dir, forward)
  const buildFrame = (dir) => {
    let refF = [0, 0, 1];
    if (Math.abs(dir[0] * refF[0] + dir[1] * refF[1] + dir[2] * refF[2]) > 0.92) {
      refF = [0, 1, 0];
    }
    const rx = dir[1] * refF[2] - dir[2] * refF[1];
    const ry = dir[2] * refF[0] - dir[0] * refF[2];
    const rz = dir[0] * refF[1] - dir[1] * refF[0];
    const rl = Math.hypot(rx, ry, rz) || 1;
    const right = [rx / rl, ry / rl, rz / rl];
    const fx = right[1] * dir[2] - right[2] * dir[1];
    const fy = right[2] * dir[0] - right[0] * dir[2];
    const fz = right[0] * dir[1] - right[1] * dir[0];
    const fl = Math.hypot(fx, fy, fz) || 1;
    const forward = [fx / fl, fy / fl, fz / fl];
    return { right, forward };
  };

  const boneAxes = {};
  for (const [bId, nodeIdx] of canonicalToNode.entries()) {
    const head = worldPos[nodeIdx];
    const childId = PRIMARY_CHILD[bId];
    let tail = null;
    if (childId && canonicalToNode.has(childId)) {
      tail = worldPos[canonicalToNode.get(childId)];
    } else if (bId === 'mixamorig:Head') {
      tail = [head[0], head[1] + 0.18, head[2]];
    } else if (bId.includes('Hand')) {
      const sign = bId.includes('Left') ? 1 : -1;
      tail = [head[0] + sign * 0.12, head[1] - 0.04, head[2]];
    } else if (bId.includes('ToeBase')) {
      tail = [head[0], head[1], head[2] + 0.06];
    } else {
      tail = [head[0], head[1] + 0.05, head[2]];
    }
    const dx = tail[0] - head[0];
    const dy = tail[1] - head[1];
    const dz = tail[2] - head[2];
    const len = Math.hypot(dx, dy, dz) || 0.05;
    const dir = [dx / len, dy / len, dz / len];
    const { right, forward } = buildFrame(dir);
    boneAxes[bId] = { head, tail, dir, right, forward, len };
  }

  // Distill per-segment weight curves along t in [0, 1] (11 stations) AND 4 angular quadrants:
  // q0: +right (theta ~ 0), q1: +forward (theta ~ pi/2), q2: -right (theta ~ pi), q3: -forward (theta ~ 3pi/2)
  const BINS = 11;
  const QUADS = 4;
  const makeBucket = () => ({ count: 0, sums: {} });
  const segmentBins = {};
  for (const bId of Object.keys(boneAxes)) {
    segmentBins[bId] = Array.from({ length: BINS }, () => ({
      all: makeBucket(),
      quads: Array.from({ length: QUADS }, makeBucket),
    }));
  }

  for (const v of vertices) {
    let domBone = null;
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

    // Compute local angle theta around the bone axis in (right, forward) plane
    const lx = rx * ax.right[0] + ry * ax.right[1] + rz * ax.right[2];
    const lz = rx * ax.forward[0] + ry * ax.forward[1] + rz * ax.forward[2];
    let theta = Math.atan2(lz, lx); // [-pi, pi]
    if (theta < 0) theta += Math.PI * 2;
    const quadIdx = Math.floor(((theta + Math.PI / 4) % (Math.PI * 2)) / (Math.PI / 2)) % QUADS;

    const slot = segmentBins[domBone][binIdx];
    slot.all.count += 1;
    slot.quads[quadIdx].count += 1;
    for (const [wBone, wVal] of Object.entries(v.weights)) {
      slot.all.sums[wBone] = (slot.all.sums[wBone] || 0) + wVal;
      slot.quads[quadIdx].sums[wBone] = (slot.quads[quadIdx].sums[wBone] || 0) + wVal;
    }
  }

  const normalizeBucket = (bucket, fallbackBone) => {
    if (bucket.count === 0) return null;
    const entries = Object.entries(bucket.sums)
      .map(([k, s]) => [k, s / bucket.count])
      .filter(([, w]) => w >= 0.015)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);
    const total = entries.reduce((acc, [, w]) => acc + w, 0) || 1;
    const weights = {};
    for (const [k, w] of entries) {
      weights[k] = Number((w / total).toFixed(4));
    }
    return Object.keys(weights).length > 0 ? weights : { [fallbackBone]: 1 };
  };

  // Normalize each bin & its 4 angular quadrants into clean averaged weights (top 4, sum = 1.0)
  const segments = {};
  for (const [bId, bins] of Object.entries(segmentBins)) {
    const stations = bins.map((slot, idx) => {
      const t = Number((idx / (BINS - 1)).toFixed(2));
      const allW = normalizeBucket(slot.all, bId) || { [bId]: 1 };
      const quadrants = slot.quads.map((q) => normalizeBucket(q, bId) || allW);
      return {
        t,
        count: slot.all.count,
        weights: allW,
        quadrants,
      };
    });
    segments[bId] = { stations };
  }

  const profile = {
    format: 'sbe-weight-profile',
    version: 2,
    source: path.basename(inputPath),
    meshName: mesh.name,
    vertexCount: vertices.length,
    bins: BINS,
    quadrants: QUADS,
    segments,
  };

  const outDir = path.dirname(outPrefix);
  fs.mkdirSync(outDir, { recursive: true });
  const jsonOutPath = `${outPrefix}_weights.json`;
  fs.writeFileSync(jsonOutPath, JSON.stringify(profile, null, 2));
  console.log(`Wrote distilled profile -> ${jsonOutPath}`);

  // Generate visual per-bone contact sheet HTML ("fotos de cada hueso")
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
  ].filter((b) => boneAxes[b]);

  // Compute bounding box for orthographic SVG projection
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const v of vertices) {
    if (v.pos[0] < minX) minX = v.pos[0];
    if (v.pos[0] > maxX) maxX = v.pos[0];
    if (v.pos[1] < minY) minY = v.pos[1];
    if (v.pos[1] > maxY) maxY = v.pos[1];
  }
  const spanY = Math.max(0.1, maxY - minY);
  const cx = (minX + maxX) * 0.5;

  const weightColor = (w) => {
    // Blender weight paint ramp: 0=dark blue, 0.25=cyan, 0.5=green, 0.75=yellow, 1=red
    if (w < 0.02) return '#1e293b';
    if (w < 0.25) return '#0284c7';
    if (w < 0.5) return '#10b981';
    if (w < 0.75) return '#eab308';
    return '#ef4444';
  };

  // Subsample vertices slightly if > 6000 for snappy HTML rendering
  const step = Math.max(1, Math.floor(vertices.length / 4500));

  const cardsHtml = inspectBones
    .map((bId) => {
      const dots = [];
      let litCount = 0;
      for (let i = 0; i < vertices.length; i += step) {
        const v = vertices[i];
        const w = v.weights[bId] || 0;
        if (w >= 0.02) litCount++;
        const sx = (110 + ((v.pos[0] - cx) / spanY) * 200).toFixed(1);
        const sy = (210 - ((v.pos[1] - minY) / spanY) * 195).toFixed(1);
        const r = w >= 0.02 ? 1.8 : 0.9;
        dots.push(`<circle cx="${sx}" cy="${sy}" r="${r}" fill="${weightColor(w)}" />`);
      }

      const stRows = segments[bId].stations
        .filter((s) => s.count > 0)
        .map((s) => {
          const summary = Object.entries(s.weights)
            .map(([k, val]) => `${k.replace('mixamorig:', '')}:${Math.round(val * 100)}%`)
            .join(', ');
          return `<div><code>t=${s.t.toFixed(1)}</code> ${summary}</div>`;
        })
        .join('');

      return `
        <div class="card">
          <div class="card-title">${bId.replace('mixamorig:', '')} <span>(${litCount} verts)</span></div>
          <svg viewBox="0 0 220 220" width="220" height="220">${dots.join('')}</svg>
          <div class="stations">${stRows}</div>
        </div>
      `;
    })
    .join('\n');

  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>Weight Distillation Report — ${path.basename(inputPath)}</title>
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
  <h1>Destilación de pesos: ${path.basename(inputPath)}</h1>
  <div class="sub">Mesh: ${mesh.name} (${vertices.length} verts) · Escala Weight Paint: gris 0% → azul 25% → verde 50% → amarillo 75% → rojo 100%</div>
  <div class="grid">${cardsHtml}</div>
</body>
</html>`;

  const htmlOutPath = `${outPrefix}_report.html`;
  fs.writeFileSync(htmlOutPath, html);
  console.log(`Wrote per-bone contact sheet -> ${htmlOutPath}`);
}

main();
