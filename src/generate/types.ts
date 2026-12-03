import type { BoneId } from '../core/types';

export interface GeneratedMeshData {
  /** Flat array [x, y, z, ...] */
  positions: Float32Array;
  /** Flat array [nx, ny, nz, ...] */
  normals: Float32Array;
  /** Flat array [u, v, ...] */
  uvs: Float32Array;
  /** Flat array [r, g, b, ...] in 0..1 */
  colors: Float32Array;
  /** Triangle indices */
  indices: Uint32Array;
  /** 4 bone indices per vertex (indexing into boneOrder) */
  skinIndices: Uint16Array;
  /** 4 weights per vertex, normalized to 1.0 */
  skinWeights: Float32Array;
  /** Ordered list of active bone IDs matching skinIndices */
  boneOrder: BoneId[];
  /** Primary bone ID per vertex (for heatmap/inspector per-segment error & selection) */
  vertexBoneIds: BoneId[];
  /** Triangle count per region/bone */
  trisByBone: Record<string, number>;
  /** Total triangle count */
  totalTris: number;
  /** Total vertex count */
  totalVerts: number;
}

export interface BudgetStatus {
  totalTris: number;
  bodyTris: number;
  attachmentTris: number;
  trisMax: number;
  trisRatio: number;
  trisLevel: 'ok' | 'warn' | 'over';
  boneCount: number;
  bonesMax: number;
  maxInfluencesUsed: number;
  influencesMax: number;
  unweightedCount: number;
  trisByBone: Record<string, number>;
}
