import type { SbeDocument } from '../core/types';
import { CLIP_NAMES, JIGGLE_4_BONES, MIXAMORIG_22_BONES } from '../core/types';
import type { GeneratedMeshData } from '../generate/types';
import { computeBudgetStatus } from '../generate/body';

export interface GlbValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Validate document & generated mesh against PS Vita export requirements (F4).
 */
export function validateForGlbExport(
  doc: SbeDocument,
  mesh: GeneratedMeshData,
  includedClips: readonly string[] = CLIP_NAMES,
  allowOverBudget = false
): GlbValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const budget = computeBudgetStatus(doc, mesh);

  if (budget.totalTris > budget.trisMax) {
    const msg = `Presupuesto de tris excedido: ${budget.totalTris} > ${budget.trisMax} (techo Vita).`;
    if (allowOverBudget) {
      warnings.push(msg);
    } else {
      errors.push(msg);
    }
  }
  if (budget.unweightedCount > 0) {
    errors.push(`Hay ${budget.unweightedCount} vértices sin peso (0 unweighted requerido).`);
  }
  if (budget.maxInfluencesUsed > budget.influencesMax) {
    errors.push(
      `Máximo de influencias excedido: ${budget.maxInfluencesUsed} > ${budget.influencesMax}.`
    );
  }
  if (budget.boneCount > budget.bonesMax) {
    errors.push(`Cantidad de huesos excedida: ${budget.boneCount} > ${budget.bonesMax}.`);
  }

  // Verify all 22 mixamorig bones exist with exact names
  const boneSet = new Set(mesh.boneOrder);
  for (const req of MIXAMORIG_22_BONES) {
    if (!boneSet.has(req)) {
      errors.push(`Falta el hueso obligatorio "${req}".`);
    }
  }
  if (doc.skeleton.jiggleBones) {
    for (const jb of JIGGLE_4_BONES) {
      if (!boneSet.has(jb)) {
        errors.push(`Jiggle activo pero falta el hueso "${jb}".`);
      }
    }
  }

  // Verify all 9 clip names are present
  const clipSet = new Set(includedClips);
  for (const c of CLIP_NAMES) {
    if (!clipSet.has(c)) {
      errors.push(`Falta el clip obligatorio "${c}".`);
    }
  }

  // Verify atlas size <= 1024
  if (doc.materials.atlasSize > 1024) {
    errors.push(`Atlas ${doc.materials.atlasSize}px excede el techo Vita de 1024px.`);
  }

  // Verify Y-up / +Z conventions
  if (doc.up !== 'Y' || doc.forward !== '+Z') {
    errors.push(`Convención de ejes inválida: se requiere Y-up, +Z.`);
  }

  if (budget.trisRatio >= 0.8 && budget.trisRatio <= 1.0) {
    warnings.push(
      `Uso de tris en zona amarilla (${budget.totalTris} / ${budget.trisMax}). Deja poco margen para armor/pelo.`
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
