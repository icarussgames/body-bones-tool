import { z } from 'zod';
import type { SbeDocument } from './types';

const Vec3Schema = z.tuple([z.number(), z.number(), z.number()]);
const QuatSchema = z.tuple([z.number(), z.number(), z.number(), z.number()]);

const ProfileKeySchema = z.object({
  t: z.number().min(0).max(1),
  radiusX: z.number().positive(),
  radiusZ: z.number().positive(),
  offsetX: z.number(),
  offsetZ: z.number(),
});

const HingeCreaseSchema = z.object({
  kind: z.literal('hinge'),
  axis: z.enum(['localX', 'localZ']),
  innerTighten: z.number().min(0.1).max(1),
  hardEdge: z.boolean(),
});

const SegmentSchema = z.object({
  ringCount: z.number().int().min(2).max(24),
  sides: z
    .number()
    .int()
    .min(4)
    .max(32)
    .refine((n) => n % 2 === 0, 'sides must be even'),
  roundness: z.number().min(0).max(1),
  profile: z.array(ProfileKeySchema).min(2),
  crease: HingeCreaseSchema.nullable(),
  region: z.enum(['skin', 'hair', 'metal', 'cloth']).optional(),
});

const BoneSchema = z.object({
  id: z.string().min(1),
  parent: z.string().nullable(),
  length: z.number().positive(),
  restOffset: Vec3Schema,
  restRotation: QuatSchema,
  endDirection: Vec3Schema.optional(),
  symmetricTo: z.string().nullable(),
  symmetryLocked: z.boolean().optional(),
  isJiggle: z.boolean().optional(),
  segment: SegmentSchema.nullable(),
});

const TemplateRefSchema = z.object({
  id: z.string(),
  scale: Vec3Schema,
});

const AttachmentSchema = z.object({
  id: z.string(),
  library: z.string(),
  anchor: z.object({ bone: z.string(), t: z.number().min(0).max(1) }),
  offset: z.object({
    translation: Vec3Schema,
    rotation: QuatSchema,
    scale: Vec3Schema,
  }),
  weightMode: z.enum(['rigid', 'inherit', 'blend']),
  blendWeights: z
    .array(z.object({ bone: z.string(), weight: z.number().min(0).max(1) }))
    .optional(),
  mirror: z.string().nullable(),
  enabled: z.boolean(),
});

const RefImageSchema = z.object({
  path: z.string().nullable(),
  opacity: z.number().min(0).max(1),
  scale: z.number().positive(),
  offsetX: z.number(),
  offsetY: z.number(),
});

const TargetSegmentErrorSchema = z.object({
  meanErrorM: z.number(),
  maxErrorM: z.number(),
  vertexCount: z.number().int(),
});

const TargetSchema = z.object({
  id: z.string(),
  role: z.enum(['fitTarget', 'deformBase']),
  path: z.string(),
  height: z.number().positive(),
  up: z.literal('Y'),
  forward: z.literal('+Z'),
  pose: z.literal('A'),
  overlayOpacity: z.number().min(0).max(1),
  alignment: z.object({
    scale: z.number().positive(),
    rotation: QuatSchema,
    translation: Vec3Schema,
  }),
  fit: z.object({
    method: z.literal('section-ls'),
    stationsPerBone: z.number().int().min(3).max(32),
    appliedAt: z.string().nullable(),
    meanErrorM: z.number().nullable(),
    maxErrorM: z.number().nullable(),
    perSegment: z.record(z.string(), TargetSegmentErrorSchema),
    locked: z.array(z.string()),
  }),
});

const MorphologySchema = z.object({
  heightM: z.number().min(1.2).max(2.2),
  weight: z.number().min(-1).max(1),
  muscle: z.number().min(0).max(1),
  softness: z.number().min(0).max(1),
});

const OutfitSchema = z.object({
  baseStyle: z.enum(['none', 'bikini', 'bodysuit', 'tunic']),
  primaryColor: z.string(),
  accentColor: z.string(),
  metalColor: z.string(),
  pauldrons: z.boolean(),
  breastplate: z.boolean(),
  belt: z.boolean(),
  skirt: z.boolean(),
  skirtLength: z.number().min(0.1).max(0.55),
});

const HairSchema = z.object({
  style: z.enum(['none', 'pixie', 'bob', 'wavy_mid', 'ponytail']),
  color: z.string(),
  length: z.number().min(0.4).max(1.8),
  volume: z.number().min(0.6).max(1.6),
  wave: z.number().min(0).max(1),
});

export const SbeDocumentSchema = z.object({
  format: z.literal('sbe'),
  version: z.literal(1),
  name: z.string().min(1),
  units: z.literal('meters'),
  up: z.literal('Y'),
  forward: z.literal('+Z'),
  heightTarget: z.number().positive(),
  symmetry: z.boolean(),
  morphology: MorphologySchema.optional(),
  outfit: OutfitSchema.optional(),
  hair: HairSchema.optional(),
  skeleton: z.object({
    rig: z.literal('mixamorig-22'),
    bindPose: z.literal('A'),
    jiggleBones: z.boolean(),
    bones: z.array(BoneSchema).min(22),
  }),
  templates: z.object({
    head: TemplateRefSchema,
    hand: TemplateRefSchema,
    foot: TemplateRefSchema,
  }),
  attachments: z.array(AttachmentSchema),
  materials: z.object({
    atlasSize: z.number().int().positive(),
    style: z.literal('ps1'),
    vertexColorPreview: z.boolean(),
    regions: z.array(z.object({ id: z.string(), color: z.string() })),
  }),
  animation: z.object({
    clipPack: z.string(),
    bindPose: z.literal('A'),
    jiggle: z.object({
      enabled: z.boolean(),
      preset: z.enum(['off', 'soft', 'medium', 'strong']),
      breastMaxMm: z.number().min(0).max(60),
      gluteMaxMm: z.number().min(0).max(40),
    }),
  }),
  refs: z.object({
    front: RefImageSchema,
    side: RefImageSchema,
  }),
  target: TargetSchema,
  budget: z.object({
    trisMax: z.number().int().positive(),
    influencesMax: z.number().int().min(1).max(4),
    bonesMax: z.number().int().min(22),
    atlas: z.number().int().positive(),
  }),
});

export function parseSbeDocument(raw: unknown): SbeDocument {
  return SbeDocumentSchema.parse(raw) as SbeDocument;
}
