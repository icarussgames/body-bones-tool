import type { Quat, Vec3 } from './types';

export function vec3Add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function vec3Sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function vec3Scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function vec3Dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function vec3Cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function vec3Len(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function vec3Dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function vec3Normalize(a: Vec3, fallback: Vec3 = [0, 1, 0]): Vec3 {
  const len = vec3Len(a);
  if (len < 1e-8) return [...fallback];
  return [a[0] / len, a[1] / len, a[2] / len];
}

export function vec3Lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

export function quatMultiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function quatRotateVec3(q: Quat, v: Vec3): Vec3 {
  const [qx, qy, qz, qw] = q;
  const [vx, vy, vz] = v;
  // t = 2 * cross(q.xyz, v)
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

export function quatFromAxisAngle(axis: Vec3, rad: number): Quat {
  const u = vec3Normalize(axis);
  const half = rad * 0.5;
  const s = Math.sin(half);
  return [u[0] * s, u[1] * s, u[2] * s, Math.cos(half)];
}

export function quatFromEulerXYZ(rx: number, ry: number, rz: number): Quat {
  const qx = quatFromAxisAngle([1, 0, 0], rx);
  const qy = quatFromAxisAngle([0, 1, 0], ry);
  const qz = quatFromAxisAngle([0, 0, 1], rz);
  return quatMultiply(quatMultiply(qz, qy), qx);
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/**
 * Construct a coherent right-handed orthonormal frame (right, axis, forward)
 * where `axis` is the bone direction (Y-local), `forward` aligns as closely
 * as possible to +Z (depth), and `right` aligns with anatomical width.
 */
export function buildBoneFrame(axis: Vec3, refForward: Vec3 = [0, 0, 1]): {
  right: Vec3;
  forward: Vec3;
} {
  const y = vec3Normalize(axis);
  let f = refForward;
  if (Math.abs(vec3Dot(y, f)) > 0.92) {
    // Bone points nearly along Z (e.g. ToeBase); use world +Y as reference
    f = [0, 1, 0];
  }
  const right = vec3Normalize(vec3Cross(y, f), [1, 0, 0]);
  const forward = vec3Normalize(vec3Cross(right, y), [0, 0, 1]);
  return { right, forward };
}
