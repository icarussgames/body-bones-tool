import { describe, expect, it } from 'vitest';
import { createWtFemalePreset } from '../../src/core/preset';
import { computeBudgetStatus, generateBodyMesh } from '../../src/generate/body';
import { DEFAULT_OUTFIT } from '../../src/generate/outfit';
import { DEFAULT_HAIR } from '../../src/generate/hair';
import { validateForGlbExport } from '../../src/io/glbValidate';

describe('Simple outfit, light armor & stylized low-poly hair (F5/F7)', () => {
  it('generates full bodysuit + armor + skirt + wavy hair well within 5k Vita tris and valid weights', () => {
    const doc = createWtFemalePreset();
    const baseTris = generateBodyMesh(doc).totalTris;

    doc.outfit = {
      ...DEFAULT_OUTFIT,
      baseStyle: 'bodysuit',
      pauldrons: true,
      breastplate: true,
      belt: true,
      skirt: true,
      skirtLength: 0.28,
    };
    doc.hair = {
      ...DEFAULT_HAIR,
      style: 'wavy_mid',
      length: 1.1,
      volume: 1.05,
      wave: 0.5,
    };

    const mesh = generateBodyMesh(doc);
    const budget = computeBudgetStatus(doc, mesh);

    expect(mesh.totalTris).toBeGreaterThan(baseTris + 250);
    expect(budget.totalTris).toBeLessThan(3500); // Plenty of headroom under 5,000 Vita tris
    expect(budget.unweightedCount).toBe(0);
    expect(budget.maxInfluencesUsed).toBeLessThanOrEqual(4);
    expect(validateForGlbExport(doc, mesh).valid).toBe(true);
  });

  it('supports all hair styles (pixie, bob, wavy_mid, ponytail) rigidly weighted to Head', () => {
    for (const style of ['pixie', 'bob', 'wavy_mid', 'ponytail'] as const) {
      const doc = createWtFemalePreset();
      doc.hair = { ...DEFAULT_HAIR, style };
      const mesh = generateBodyMesh(doc);
      expect(mesh.trisByBone[`hair:${style}`]).toBeGreaterThan(40);
      expect(mesh.trisByBone[`hair:${style}`]).toBeLessThan(360);
      expect(validateForGlbExport(doc, mesh).valid).toBe(true);
    }
  });
});
