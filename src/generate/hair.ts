import type { BoneId, EvaluatedBone, HairConfig, SbeDocument, Vec3 } from '../core/types';
import { clamp, vec3Add, vec3Scale } from '../core/math';
import { evalSuperellipse } from './rings';
import { getBoneIndex, normalizeWeights4, type NormalizedWeights4 } from './weights';
import type { ExtraGeometryPart } from './outfit';

export const DEFAULT_HAIR: HairConfig = {
  style: 'none',
  color: '#2a1a12',
  length: 1.0,
  volume: 1.0,
  wave: 0.25,
};

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [0.16, 0.1, 0.07];
  const n = parseInt(clean, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/**
 * Append a closed lofted tube/chunk in Head-local space (right, axis, forward)
 * rigidly weighted 100% to mixamorig:Head.
 */
function appendHairChunk(
  part: ExtraGeometryPart,
  headEv: EvaluatedBone,
  headScale: Vec3,
  headW: NormalizedWeights4,
  color: [number, number, number],
  sides: number,
  ringsSpec: Array<{
    cx: number;
    cy: number;
    cz: number;
    rx: number;
    rz: number;
    roundness: number;
  }>,
  closeBottom = true,
  closeTop = true
): void {
  const [sx, sy, sz] = headScale;
  const baseVert = part.positions.length;

  for (let r = 0; r < ringsSpec.length; r++) {
    const sp = ringsSpec[r];
    const center = vec3Add(
      vec3Add(
        vec3Add(headEv.headPos, vec3Scale(headEv.frameRight, sp.cx * sx)),
        vec3Scale(headEv.axis, sp.cy * sy)
      ),
      vec3Scale(headEv.frameForward, sp.cz * sz)
    );
    for (let s = 0; s < sides; s++) {
      const theta = (s / sides) * Math.PI * 2;
      const [lx, lz] = evalSuperellipse(theta, sp.rx * sx, sp.rz * sz, sp.roundness);
      const p = vec3Add(
        vec3Add(center, vec3Scale(headEv.frameRight, lx)),
        vec3Scale(headEv.frameForward, lz)
      );
      part.positions.push(p);
      part.uvs.push([s / sides, r / Math.max(1, ringsSpec.length - 1)]);
      part.colors.push(color);
      part.weights.push(headW);
    }
  }

  for (let r = 0; r < ringsSpec.length - 1; r++) {
    const a0 = baseVert + r * sides;
    const b0 = baseVert + (r + 1) * sides;
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      part.indices.push(a0 + s, a0 + sn, b0 + sn, a0 + s, b0 + sn, b0 + s);
    }
  }

  if (closeBottom && ringsSpec.length > 0) {
    const sp = ringsSpec[0];
    const c = vec3Add(
      vec3Add(
        vec3Add(headEv.headPos, vec3Scale(headEv.frameRight, sp.cx * sx)),
        vec3Scale(headEv.axis, (sp.cy - 0.008) * sy)
      ),
      vec3Scale(headEv.frameForward, sp.cz * sz)
    );
    const ci = part.positions.length;
    part.positions.push(c);
    part.uvs.push([0.5, 0]);
    part.colors.push(color);
    part.weights.push(headW);
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      part.indices.push(ci, baseVert + sn, baseVert + s);
    }
  }

  if (closeTop && ringsSpec.length > 0) {
    const sp = ringsSpec[ringsSpec.length - 1];
    const lastStart = baseVert + (ringsSpec.length - 1) * sides;
    const c = vec3Add(
      vec3Add(
        vec3Add(headEv.headPos, vec3Scale(headEv.frameRight, sp.cx * sx)),
        vec3Scale(headEv.axis, (sp.cy + 0.012) * sy)
      ),
      vec3Scale(headEv.frameForward, sp.cz * sz)
    );
    const ci = part.positions.length;
    part.positions.push(c);
    part.uvs.push([0.5, 1]);
    part.colors.push(color);
    part.weights.push(headW);
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      part.indices.push(lastStart + s, lastStart + sn, ci);
    }
  }
}

/**
 * Generate stylized low-poly hair (rigid to Head, no extra physics/bones,
 * designed to stay clean and avoid clipping into shoulders/pauldrons).
 */
export function generateHairPart(
  doc: SbeDocument,
  evalMap: Map<BoneId, EvaluatedBone>,
  boneIndexMap: Map<BoneId, number>
): ExtraGeometryPart | null {
  const cfg = doc.hair;
  if (!cfg || cfg.style === 'none') return null;

  const headEv = evalMap.get('mixamorig:Head');
  if (!headEv) return null;

  const headIdx = getBoneIndex(boneIndexMap, 'mixamorig:Head');
  const headW = normalizeWeights4([{ boneIndex: headIdx, weight: 1 }], headIdx);
  const headScale = doc.templates.head.scale;
  const color = hexToRgb01(cfg.color);

  const vol = clamp(cfg.volume, 0.65, 1.5);
  const len = clamp(cfg.length, 0.5, 1.6);
  const wave = clamp(cfg.wave, 0, 1);

  const part: ExtraGeometryPart = {
    positions: [],
    uvs: [],
    colors: [],
    indices: [],
    weights: [],
    primaryBone: 'mixamorig:Head',
    label: `hair:${cfg.style}`,
  };

  // 1. Base hair cap (covers upper skull + back of head cleanly)
  const h = headEv.length; // ~0.20 m
  appendHairChunk(
    part,
    headEv,
    headScale,
    headW,
    color,
    10,
    [
      { cx: 0, cy: h * 0.42, cz: -0.016, rx: 0.084 * vol, rz: 0.088 * vol, roundness: 0.9 },
      { cx: 0, cy: h * 0.66, cz: -0.008, rx: 0.090 * vol, rz: 0.099 * vol, roundness: 0.92 },
      { cx: 0, cy: h * 0.88, cz: -0.004, rx: 0.076 * vol, rz: 0.088 * vol, roundness: 0.95 },
      { cx: 0, cy: h * 1.03, cz: -0.004, rx: 0.040 * vol, rz: 0.048 * vol, roundness: 0.95 },
    ],
    false,
    true
  );

  // 2. Stylized front fringe / bangs (chunky low-poly brow sweep)
  appendHairChunk(
    part,
    headEv,
    headScale,
    headW,
    color,
    6,
    [
      { cx: 0, cy: h * 0.56, cz: 0.084 * vol, rx: 0.068 * vol, rz: 0.018 * vol, roundness: 0.45 },
      { cx: 0, cy: h * 0.74, cz: 0.072 * vol, rx: 0.074 * vol, rz: 0.028 * vol, roundness: 0.6 },
      { cx: 0, cy: h * 0.88, cz: 0.045 * vol, rx: 0.058 * vol, rz: 0.025 * vol, roundness: 0.7 },
    ],
    true,
    true
  );

  // 3. Style-specific silhouette
  if (cfg.style === 'pixie') {
    // Tapered short nape
    appendHairChunk(
      part,
      headEv,
      headScale,
      headW,
      color,
      8,
      [
        { cx: 0, cy: h * 0.08, cz: -0.045, rx: 0.046 * vol, rz: 0.026 * vol, roundness: 0.65 },
        { cx: 0, cy: h * 0.30, cz: -0.056, rx: 0.068 * vol, rz: 0.042 * vol, roundness: 0.8 },
        { cx: 0, cy: h * 0.54, cz: -0.042, rx: 0.082 * vol, rz: 0.054 * vol, roundness: 0.85 },
      ],
      true,
      false
    );
  } else if (cfg.style === 'bob') {
    // Classic jaw-length bob framing face, stopping cleanly above shoulders
    const drop = 0.105 * len;
    const wShift = Math.sin(1.4) * wave * 0.012;
    appendHairChunk(
      part,
      headEv,
      headScale,
      headW,
      color,
      10,
      [
        { cx: 0, cy: h * 0.42 - drop, cz: -0.030 - wShift, rx: 0.072 * vol, rz: 0.058 * vol, roundness: 0.78 },
        { cx: 0, cy: h * 0.42 - drop * 0.45, cz: -0.036 + wShift, rx: 0.094 * vol, rz: 0.078 * vol, roundness: 0.85 },
        { cx: 0, cy: h * 0.52, cz: -0.024, rx: 0.088 * vol, rz: 0.082 * vol, roundness: 0.9 },
      ],
      true,
      false
    );
  } else if (cfg.style === 'wavy_mid') {
    // Medium back curtain + two side framing locks with subtle wave
    const drop = 0.21 * len;
    const rings = 5;
    const backSpecs = [];
    for (let i = 0; i < rings; i++) {
      const f = i / (rings - 1); // 0 = bottom tip, 1 = upper back
      const y = h * 0.52 - (1 - f) * drop;
      const wOff = Math.sin((1 - f) * Math.PI * 2.2) * wave * 0.016;
      const taper = 0.45 + 0.55 * Math.sin(f * Math.PI * 0.7 + 0.3);
      backSpecs.push({
        cx: 0,
        cy: y,
        cz: -0.068 * vol - (1 - f) * 0.022 + wOff,
        rx: 0.092 * vol * taper,
        rz: 0.034 * vol * (0.65 + 0.35 * f),
        roundness: 0.55,
      });
    }
    appendHairChunk(part, headEv, headScale, headW, color, 8, backSpecs, true, false);

    // Left & Right side locks framing the cheeks
    for (const sign of [1, -1]) {
      const sideSpecs = [];
      for (let i = 0; i < 4; i++) {
        const f = i / 3;
        const y = h * 0.55 - (1 - f) * (drop * 0.65);
        const wOff = Math.sin((1 - f) * Math.PI * 2.0) * wave * 0.010;
        sideSpecs.push({
          cx: sign * (0.078 * vol + wOff),
          cy: y,
          cz: 0.024 + f * 0.008,
          rx: 0.022 * vol * (0.45 + 0.55 * f),
          rz: 0.026 * vol * (0.45 + 0.55 * f),
          roundness: 0.65,
        });
      }
      appendHairChunk(part, headEv, headScale, headW, color, 6, sideSpecs, true, true);
    }
  } else if (cfg.style === 'ponytail') {
    // Sleek back + high stylized ponytail chunk
    const drop = 0.24 * len;
    const tailSpecs = [];
    for (let i = 0; i < 5; i++) {
      const f = i / 4; // 0 = tip, 1 = root tie
      const arcOut = Math.sin((1 - f) * Math.PI * 0.7) * 0.045;
      const wOff = Math.sin((1 - f) * Math.PI * 2.4) * wave * 0.016;
      const rad = (0.014 + 0.032 * Math.sin(f * Math.PI * 0.85 + 0.15)) * vol;
      tailSpecs.push({
        cx: wOff * 0.5,
        cy: h * 0.68 - (1 - f) * drop,
        cz: -0.095 * vol - arcOut + wOff,
        rx: rad,
        rz: rad * 0.9,
        roundness: 0.82,
      });
    }
    appendHairChunk(part, headEv, headScale, headW, color, 6, tailSpecs, true, true);
  }

  return part;
}
