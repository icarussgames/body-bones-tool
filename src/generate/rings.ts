import type { HingeCrease, ProfileKey, Vec3 } from '../core/types';
import { clamp, vec3Add, vec3Scale } from '../core/math';

export interface SampledProfile {
  radiusX: number;
  radiusZ: number;
  offsetX: number;
  offsetZ: number;
}

/**
 * Evaluate a bone's profile at parameter t in [0, 1] using smooth Catmull-Rom / cubic Hermite interpolation.
 */
export function sampleProfile(profile: ProfileKey[], t: number): SampledProfile {
  if (profile.length === 0) {
    return { radiusX: 0.04, radiusZ: 0.04, offsetX: 0, offsetZ: 0 };
  }
  const sorted = [...profile].sort((a, b) => a.t - b.t);
  const tc = clamp(t, 0, 1);

  if (tc <= sorted[0].t) {
    const k = sorted[0];
    return { radiusX: k.radiusX, radiusZ: k.radiusZ, offsetX: k.offsetX, offsetZ: k.offsetZ };
  }
  const last = sorted[sorted.length - 1];
  if (tc >= last.t) {
    return { radiusX: last.radiusX, radiusZ: last.radiusZ, offsetX: last.offsetX, offsetZ: last.offsetZ };
  }

  let idx = 0;
  for (let i = 0; i < sorted.length - 1; i++) {
    if (tc >= sorted[i].t && tc <= sorted[i + 1].t) {
      idx = i;
      break;
    }
  }

  const k0 = sorted[Math.max(0, idx - 1)];
  const k1 = sorted[idx];
  const k2 = sorted[idx + 1];
  const k3 = sorted[Math.min(sorted.length - 1, idx + 2)];

  const span = Math.max(1e-6, k2.t - k1.t);
  const u = (tc - k1.t) / span;

  const cr = (p0: number, p1: number, p2: number, p3: number): number => {
    const u2 = u * u;
    const u3 = u2 * u;
    return (
      0.5 *
      (2 * p1 +
        (-p0 + p2) * u +
        (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 +
        (-p0 + 3 * p1 - 3 * p2 + p3) * u3)
    );
  };

  return {
    radiusX: Math.max(0.005, cr(k0.radiusX, k1.radiusX, k2.radiusX, k3.radiusX)),
    radiusZ: Math.max(0.005, cr(k0.radiusZ, k1.radiusZ, k2.radiusZ, k3.radiusZ)),
    offsetX: cr(k0.offsetX, k1.offsetX, k2.offsetX, k3.offsetX),
    offsetZ: cr(k0.offsetZ, k1.offsetZ, k2.offsetZ, k3.offsetZ),
  };
}

/**
 * Evaluate a single 2D point on a superellipse of semi-axes (rx, rz) and roundness in [0, 1].
 * roundness = 1 -> pure ellipse (exponent 2).
 * roundness = 0 -> rounded box/stadium (exponent 8).
 */
export function evalSuperellipse(
  theta: number,
  rx: number,
  rz: number,
  roundness: number
): [number, number] {
  const r = clamp(roundness, 0, 1);
  // Exponent n in [2, 8], power = 2/n in [0.25, 1.0]
  const n = 2 + (1 - r) * 6;
  const pow = 2 / n;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const x = Math.sign(c) * Math.pow(Math.abs(c), pow) * rx;
  const z = Math.sign(s) * Math.pow(Math.abs(s), pow) * rz;
  return [x, z];
}

/**
 * Generate a 3D ring of `sides` vertices around `center` in the plane spanned by (right, forward).
 * Vertex 0 starts at theta = 0 (internal UV seam direction).
 */
export function generateRingPoints(
  center: Vec3,
  right: Vec3,
  forward: Vec3,
  rx: number,
  rz: number,
  roundness: number,
  sides: number,
  crease?: { config: HingeCrease; strength: number; innerSign: number }
): Vec3[] {
  const pts: Vec3[] = [];
  for (let s = 0; s < sides; s++) {
    const theta = (s / sides) * Math.PI * 2;
    let [lx, lz] = evalSuperellipse(theta, rx, rz, roundness);

    if (crease && crease.strength > 0) {
      // Tighten the inner fold side of hinge joints (elbow / knee)
      const dirVal = crease.config.axis === 'localX' ? Math.sin(theta) : Math.cos(theta);
      const innerFactor = clamp(dirVal * crease.innerSign, 0, 1);
      const tighten = 1 - innerFactor * (1 - crease.config.innerTighten) * crease.strength;
      lx *= tighten;
      lz *= tighten;
    }

    const p = vec3Add(vec3Add(center, vec3Scale(right, lx)), vec3Scale(forward, lz));
    pts.push(p);
  }
  return pts;
}
