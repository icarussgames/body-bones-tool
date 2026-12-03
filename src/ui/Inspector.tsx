import React, { useState } from 'react';
import type {
  BodyMorphology,
  BoneId,
  HairConfig,
  HairStyle,
  OutfitBaseStyle,
  OutfitConfig,
  ProfileKey,
  SbeDocument,
  SegmentParams,
} from '../core/types';
import { getMorphology, isNeutralMorphology } from '../core/morphology';
import { DEFAULT_OUTFIT } from '../generate/outfit';
import { DEFAULT_HAIR } from '../generate/hair';
import { evaluateSkeleton, findBone, isParamLocked, measureSkeletonHeight } from '../core/skeleton';
import type { BudgetStatus } from '../generate/types';
import type { DistilledWeightProfile } from '../generate/weights';
import type { SurfaceErrorResult } from '../generate/fit';
import type { LoadedTargetGlb } from '../preview/targetLoader';
import type { LoadedExternalGlb } from '../io/glbSkinTransfer';
import type { SelectionTarget } from './Outliner';

interface InspectorProps {
  doc: SbeDocument;
  selection: SelectionTarget;
  budget: BudgetStatus;
  loadedTarget: LoadedTargetGlb | null;
  surfaceError: SurfaceErrorResult | null;
  showHeatmap: boolean;
  onUpdateBoneLength: (boneId: BoneId, length: number, commit: boolean) => void;
  onUpdateSegment: (boneId: BoneId, updater: (seg: SegmentParams) => void, commit: boolean) => void;
  onToggleBoneSymLock: (boneId: BoneId) => void;
  onToggleFitLock: (lockKey: string) => void;
  onClearFitLocks: () => void;
  onUpdateTemplateScale: (tpl: 'head' | 'hand' | 'foot', scale: [number, number, number]) => void;
  onLoadTargetFile: (file: File) => void;
  onAutoAlignTarget: () => void;
  onUpdateTargetOpacity: (opacity: number) => void;
  onRunAutoFit: () => void;
  onToggleHeatmap: () => void;
  onLoadRefImage: (side: 'front' | 'side', file: File) => void;
  onUpdateRefConfig: (
    side: 'front' | 'side',
    patch: Partial<SbeDocument['refs']['front']>
  ) => void;
  onUpdateMorphology: (patch: Partial<BodyMorphology>, commit: boolean) => void;
  onResetMorphology: () => void;
  weightProfile: DistilledWeightProfile | null;
  useDistilledWeights: boolean;
  weightReportUrl: string | null;
  onDistillWeightsFile: (file: File) => void;
  onLoadWeightProfileJson: (file: File) => void;
  onSaveWeightProfileJson: () => void;
  onToggleDistilledWeights: () => void;
  onClearWeightProfile: () => void;
  externalGlb: LoadedExternalGlb | null;
  externalGlbFlip180: boolean;
  externalGlbPronateHands: boolean;
  externalGlbSmoothPasses: number;
  onLoadExternalGlb: (file: File) => void;
  onClearExternalGlb: () => void;
  onToggleExternalGlbFlip180: () => void;
  onToggleExternalGlbPronateHands: () => void;
  onChangeExternalGlbSmoothPasses: (passes: number) => void;
  onApplyTPoseSkeleton: () => void;
  onUpdateOutfit: (patch: Partial<OutfitConfig>, commit: boolean) => void;
  onUpdateHair: (patch: Partial<HairConfig>, commit: boolean) => void;
}

export const Inspector: React.FC<InspectorProps> = ({
  doc,
  selection,
  budget,
  loadedTarget,
  surfaceError,
  showHeatmap,
  onUpdateBoneLength,
  onUpdateSegment,
  onToggleBoneSymLock,
  onToggleFitLock,
  onClearFitLocks,
  onUpdateTemplateScale,
  onLoadTargetFile,
  onAutoAlignTarget,
  onUpdateTargetOpacity,
  onRunAutoFit,
  onToggleHeatmap,
  onLoadRefImage,
  onUpdateRefConfig,
  onUpdateMorphology,
  onResetMorphology,
  weightProfile,
  useDistilledWeights,
  weightReportUrl,
  onDistillWeightsFile,
  onLoadWeightProfileJson,
  onSaveWeightProfileJson,
  onToggleDistilledWeights,
  onClearWeightProfile,
  externalGlb,
  externalGlbFlip180,
  externalGlbPronateHands,
  externalGlbSmoothPasses,
  onLoadExternalGlb,
  onClearExternalGlb,
  onToggleExternalGlbFlip180,
  onToggleExternalGlbPronateHands,
  onChangeExternalGlbSmoothPasses,
  onApplyTPoseSkeleton,
  onUpdateOutfit,
  onUpdateHair,
}) => {
  const [circleLock, setCircleLock] = useState(false);

  const selectedBone =
    selection?.kind === 'bone' ? findBone(doc, selection.id) : undefined;

  const renderMorphologyPanel = () => {
    const morph = getMorphology(doc);
    const neutral = isNeutralMorphology(doc);
    return (
      <div className="insp-section">
        <div className="insp-row-between">
          <span className="insp-section-title" style={{ marginBottom: 0 }}>
            Forma Macro
          </span>
          {!neutral && (
            <button type="button" className="btn-xs" onClick={onResetMorphology}>
              Reset
            </button>
          )}
        </div>

        <label className="field-slider">
          <div className="field-label">
            <span>Altura</span>
            <span className="mono">{morph.heightM.toFixed(2)} m</span>
          </div>
          <input
            type="range"
            min={1.4}
            max={1.9}
            step={0.01}
            value={morph.heightM}
            onChange={(e) => onUpdateMorphology({ heightM: parseFloat(e.target.value) }, false)}
            onPointerUp={(e) =>
              onUpdateMorphology({ heightM: parseFloat((e.target as HTMLInputElement).value) }, true)
            }
          />
        </label>

        <label className="field-slider">
          <div className="field-label">
            <span>Peso</span>
            <span className="mono">{morph.weight >= 0 ? '+' : ''}{Math.round(morph.weight * 100)}%</span>
          </div>
          <input
            type="range"
            min={-1}
            max={1}
            step={0.02}
            value={morph.weight}
            onChange={(e) => onUpdateMorphology({ weight: parseFloat(e.target.value) }, false)}
            onPointerUp={(e) =>
              onUpdateMorphology({ weight: parseFloat((e.target as HTMLInputElement).value) }, true)
            }
          />
        </label>

        <label className="field-slider">
          <div className="field-label">
            <span>Músculo</span>
            <span className="mono">{Math.round(morph.muscle * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={morph.muscle}
            onChange={(e) => onUpdateMorphology({ muscle: parseFloat(e.target.value) }, false)}
            onPointerUp={(e) =>
              onUpdateMorphology({ muscle: parseFloat((e.target as HTMLInputElement).value) }, true)
            }
          />
        </label>

        <label className="field-slider">
          <div className="field-label">
            <span>Suavidad</span>
            <span className="mono">{Math.round(morph.softness * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={morph.softness}
            onChange={(e) => onUpdateMorphology({ softness: parseFloat(e.target.value) }, false)}
            onPointerUp={(e) =>
              onUpdateMorphology({ softness: parseFloat((e.target as HTMLInputElement).value) }, true)
            }
          />
        </label>
      </div>
    );
  };

  const renderOutfitAndHairPanels = () => {
    const outfit = doc.outfit ?? DEFAULT_OUTFIT;
    const hair = doc.hair ?? DEFAULT_HAIR;

    return (
      <>
        <div className="insp-section">
          <div className="insp-section-title">Ropa y Armadura Simple</div>
          <div className="insp-row-between">
            <span>Base</span>
            <select
              className="select-xs"
              value={outfit.baseStyle}
              onChange={(e) =>
                onUpdateOutfit({ baseStyle: e.target.value as OutfitBaseStyle }, true)
              }
            >
              <option value="none">Ninguna (desnudo)</option>
              <option value="bikini">Bikini</option>
              <option value="bodysuit">Bodysuit</option>
              <option value="tunic">Túnica</option>
            </select>
          </div>

          <div className="insp-grid-2" style={{ marginTop: 6, marginBottom: 6 }}>
            <label className="mini-toggle">
              <input
                type="checkbox"
                checked={outfit.pauldrons}
                onChange={(e) => onUpdateOutfit({ pauldrons: e.target.checked }, true)}
              />
              <span>Hombreras</span>
            </label>
            <label className="mini-toggle">
              <input
                type="checkbox"
                checked={outfit.breastplate}
                onChange={(e) => onUpdateOutfit({ breastplate: e.target.checked }, true)}
              />
              <span>Peto</span>
            </label>
            <label className="mini-toggle">
              <input
                type="checkbox"
                checked={outfit.belt}
                onChange={(e) => onUpdateOutfit({ belt: e.target.checked }, true)}
              />
              <span>Cinturón</span>
            </label>
            <label className="mini-toggle">
              <input
                type="checkbox"
                checked={outfit.skirt}
                onChange={(e) => onUpdateOutfit({ skirt: e.target.checked }, true)}
              />
              <span>Falda</span>
            </label>
          </div>

          {outfit.skirt && (
            <label className="field-slider">
              <div className="field-label">
                <span>Largo falda</span>
                <span className="mono">{outfit.skirtLength.toFixed(2)} m</span>
              </div>
              <input
                type="range"
                min={0.14}
                max={0.44}
                step={0.01}
                value={outfit.skirtLength}
                onChange={(e) =>
                  onUpdateOutfit({ skirtLength: parseFloat(e.target.value) }, false)
                }
                onPointerUp={(e) =>
                  onUpdateOutfit(
                    { skirtLength: parseFloat((e.target as HTMLInputElement).value) },
                    true
                  )
                }
              />
            </label>
          )}

          <div className="insp-row-between" style={{ marginTop: 4 }}>
            <label className="mini-toggle">
              <input
                type="color"
                value={outfit.primaryColor}
                onChange={(e) => onUpdateOutfit({ primaryColor: e.target.value }, true)}
              />
              <span>Tela</span>
            </label>
            <label className="mini-toggle">
              <input
                type="color"
                value={outfit.accentColor}
                onChange={(e) => onUpdateOutfit({ accentColor: e.target.value }, true)}
              />
              <span>Acento</span>
            </label>
            <label className="mini-toggle">
              <input
                type="color"
                value={outfit.metalColor}
                onChange={(e) => onUpdateOutfit({ metalColor: e.target.value }, true)}
              />
              <span>Metal</span>
            </label>
          </div>
        </div>

        <div className="insp-section">
          <div className="insp-section-title">Pelo (Low-Poly Estilizado)</div>
          <div className="insp-row-between">
            <span>Estilo</span>
            <select
              className="select-xs"
              value={hair.style}
              onChange={(e) => onUpdateHair({ style: e.target.value as HairStyle }, true)}
            >
              <option value="none">Ninguno</option>
              <option value="pixie">Pixie (corto)</option>
              <option value="bob">Bob (melena corta)</option>
              <option value="wavy_mid">Media melena ondulada</option>
              <option value="ponytail">Coleta</option>
            </select>
          </div>

          {hair.style !== 'none' && (
            <>
              <div className="insp-row-between" style={{ marginTop: 4 }}>
                <span>Color pelo</span>
                <input
                  type="color"
                  value={hair.color}
                  onChange={(e) => onUpdateHair({ color: e.target.value }, true)}
                />
              </div>
              <label className="field-slider">
                <div className="field-label">
                  <span>Largo</span>
                  <span className="mono">{Math.round(hair.length * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={1.5}
                  step={0.05}
                  value={hair.length}
                  onChange={(e) => onUpdateHair({ length: parseFloat(e.target.value) }, false)}
                  onPointerUp={(e) =>
                    onUpdateHair(
                      { length: parseFloat((e.target as HTMLInputElement).value) },
                      true
                    )
                  }
                />
              </label>
              <label className="field-slider">
                <div className="field-label">
                  <span>Volumen</span>
                  <span className="mono">{Math.round(hair.volume * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.7}
                  max={1.4}
                  step={0.05}
                  value={hair.volume}
                  onChange={(e) => onUpdateHair({ volume: parseFloat(e.target.value) }, false)}
                  onPointerUp={(e) =>
                    onUpdateHair(
                      { volume: parseFloat((e.target as HTMLInputElement).value) },
                      true
                    )
                  }
                />
              </label>
              <label className="field-slider">
                <div className="field-label">
                  <span>Onda</span>
                  <span className="mono">{Math.round(hair.wave * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={hair.wave}
                  onChange={(e) => onUpdateHair({ wave: parseFloat(e.target.value) }, false)}
                  onPointerUp={(e) =>
                    onUpdateHair({ wave: parseFloat((e.target as HTMLInputElement).value) }, true)
                  }
                />
              </label>
            </>
          )}
        </div>
      </>
    );
  };

  const renderWeightDistillerPanel = () => (
    <>
      <div className="insp-section">
        <div className="insp-row-between">
          <span className="insp-section-title" style={{ marginBottom: 0 }}>
            Destilador de Pesos
          </span>
          {weightProfile && (
            <button type="button" className="btn-xs" onClick={onClearWeightProfile}>
              Limpiar
            </button>
          )}
        </div>

        <div className="insp-row-between">
          <span className="muted">Origen:</span>
          <span className="mono">
            {weightProfile ? weightProfile.source : 'Analítico (default)'}
          </span>
        </div>
        {weightProfile && (
          <div className="insp-row-between">
            <span className="muted">Muestra:</span>
            <span className="mono">
              {weightProfile.vertexCount} verts (4 cuad.
              {weightProfile.skeletonHint ? ' + rig' : ''})
            </span>
          </div>
        )}

        <div className="insp-actions-row">
          <label className="btn-sm btn-accent file-btn" title="Extraer pesos de un modelo VRM o GLB riggeado propio">
            Destilar VRM/GLB
            <input
              type="file"
              accept=".vrm,.glb"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onDistillWeightsFile(f);
                e.target.value = '';
              }}
            />
          </label>
          <label className="btn-sm file-btn" title="Cargar un perfil _weights.json guardado">
            Cargar JSON
            <input
              type="file"
              accept=".json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onLoadWeightProfileJson(f);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        {weightProfile && (
          <div className="insp-actions-row">
            <button
              type="button"
              className={`btn-xs ${useDistilledWeights ? 'active' : ''}`}
              onClick={onToggleDistilledWeights}
            >
              {useDistilledWeights ? 'Aplicado ✓' : 'Usar destilado'}
            </button>
            <button type="button" className="btn-xs" onClick={onSaveWeightProfileJson}>
              Guardar JSON
            </button>
            {weightReportUrl && (
              <a
                href={weightReportUrl}
                target="_blank"
                rel="noreferrer"
                className="btn-xs"
                style={{ textDecoration: 'none' }}
              >
                Mapa ↗
              </a>
            )}
          </div>
        )}
      </div>

      <div className="insp-section">
        <div className="insp-row-between">
          <span className="insp-section-title" style={{ marginBottom: 0 }}>
            GLB Externo (Rig T-Pose)
          </span>
          {externalGlb && (
            <button type="button" className="btn-xs" onClick={onClearExternalGlb}>
              Procedural
            </button>
          )}
        </div>

        <div className="insp-row-between">
          <span className="muted">Malla activa:</span>
          <span className="mono">{externalGlb ? externalGlb.name : 'Procedural'}</span>
        </div>
        {externalGlb && (
          <div className="insp-row-between">
            <span className="muted">Geometría:</span>
            <span className="mono">
              {externalGlb.tris} tris · {externalGlb.verts} verts
            </span>
          </div>
        )}

        <div className="insp-actions-row">
          <label
            className="btn-sm btn-accent file-btn"
            title="Cargar un GLB en T-pose para aplicarle los pesos destilados y probar poses/clips"
          >
            Cargar GLB (T-Pose)
            <input
              type="file"
              accept=".glb,.gltf"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onLoadExternalGlb(f);
                e.target.value = '';
              }}
            />
          </label>
          {externalGlb && (
            <button
              type="button"
              className={`btn-sm ${externalGlbFlip180 ? 'btn-accent' : ''}`}
              onClick={onToggleExternalGlbFlip180}
              title="Rotar el GLB 180° en Y si mira hacia -Z"
            >
              Voltear 180°
            </button>
          )}
        </div>

        {externalGlb && (
          <>
            <label className="field-slider">
              <div className="field-label">
                <span>Suavizado de pesos</span>
                <span className="mono">{externalGlbSmoothPasses} pasadas</span>
              </div>
              <input
                type="range"
                min={0}
                max={4}
                step={1}
                value={externalGlbSmoothPasses}
                onChange={(e) => onChangeExternalGlbSmoothPasses(parseInt(e.target.value, 10))}
              />
            </label>

            <div className="insp-actions-row">
              <button
                type="button"
                className="btn-xs"
                onClick={onApplyTPoseSkeleton}
                title="Recalzar automáticamente articulaciones (hombro, codo, muñeca, cadera, rodilla, tobillo) a la anatomía del GLB"
              >
                Recalzar rig a malla
              </button>
              <button
                type="button"
                className={`btn-xs ${externalGlbPronateHands ? 'active' : ''}`}
                onClick={onToggleExternalGlbPronateHands}
                title="Rotar suavemente antebrazo y mano +90° para pasar de palma al frente a palma abajo (estándar VRM/Mixamo)"
              >
                Palma ↓ {externalGlbPronateHands ? 'ON' : 'OFF'}
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );

  const renderTargetPanel = () => {
    const meanMm =
      surfaceError !== null
        ? (surfaceError.meanErrorM * 1000).toFixed(1)
        : doc.target.fit.meanErrorM !== null
          ? (doc.target.fit.meanErrorM * 1000).toFixed(1)
          : null;
    const maxMm =
      surfaceError !== null
        ? (surfaceError.maxErrorM * 1000).toFixed(1)
        : doc.target.fit.maxErrorM !== null
          ? (doc.target.fit.maxErrorM * 1000).toFixed(1)
          : null;

    return (
      <div className="insp-section">
        <div className="insp-section-title">Maniquí objetivo (Target)</div>
        <div className="insp-row-between">
          <span className="muted">Target:</span>
          <span className="mono">{doc.target.id}</span>
        </div>
        {loadedTarget && (
          <div className="insp-row-between">
            <span className="muted">Malla target:</span>
            <span className="mono">{loadedTarget.tris} tris</span>
          </div>
        )}

        <div className="insp-actions-row">
          <label className="btn-sm file-btn">
            Cargar GLB
            <input
              type="file"
              accept=".glb,.gltf"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onLoadTargetFile(f);
              }}
            />
          </label>
          <button
            type="button"
            className="btn-sm"
            disabled={!loadedTarget}
            onClick={onAutoAlignTarget}
            title="Alinear target a 1.60 m, Y-up, +Z, pies en origen"
          >
            Auto-alinear
          </button>
        </div>

        <label className="field-slider">
          <div className="field-label">
            <span>Opacidad ghost</span>
            <span className="mono">{Math.round(doc.target.overlayOpacity * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={doc.target.overlayOpacity}
            onChange={(e) => onUpdateTargetOpacity(parseFloat(e.target.value))}
          />
        </label>

        <div className="insp-actions-row">
          <button
            type="button"
            className="btn-sm btn-accent"
            disabled={!loadedTarget}
            onClick={onRunAutoFit}
          >
            Calzar (Auto-Fit)
          </button>
          <button
            type="button"
            className={`btn-sm ${showHeatmap ? 'btn-accent' : ''}`}
            disabled={!loadedTarget}
            onClick={onToggleHeatmap}
          >
            Heatmap (E)
          </button>
        </div>

        {meanMm !== null && (
          <div className="fit-metrics">
            <div>
              Error medio: <strong>{meanMm} mm</strong>
            </div>
            <div>
              Error máx: <strong>{maxMm} mm</strong>
            </div>
          </div>
        )}

        {doc.target.fit.locked.length > 0 && (
          <div className="insp-row-between" style={{ marginTop: 6 }}>
            <span className="muted">Bloqueados: {doc.target.fit.locked.length}</span>
            <button type="button" className="btn-xs" onClick={onClearFitLocks}>
              Desbloquear todo
            </button>
          </div>
        )}
      </div>
    );
  };

  if (selection?.kind === 'template') {
    const tpl = doc.templates[selection.id];
    const labels = { head: 'Cabeza', hand: 'Manos', foot: 'Pies' };
    return (
      <aside className="panel panel-right">
        <div className="panel-title">INSPECTOR — Plantilla</div>
        <div className="insp-scroll">
          <div className="insp-section">
            <div className="insp-heading">{labels[selection.id]}</div>
            <div className="muted mono">{tpl.id}</div>

            {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
              <label key={axis} className="field-slider">
                <div className="field-label">
                  <span>Escala {axis}</span>
                  <span className="mono">{tpl.scale[idx].toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={1.8}
                  step={0.02}
                  value={tpl.scale[idx]}
                  onChange={(e) => {
                    const next: [number, number, number] = [...tpl.scale];
                    next[idx] = parseFloat(e.target.value);
                    onUpdateTemplateScale(selection.id, next);
                  }}
                />
              </label>
            ))}

            <button
              type="button"
              className="btn-sm"
              onClick={() => onUpdateTemplateScale(selection.id, [1, 1, 1])}
            >
              Reset escala
            </button>
          </div>
          {renderMorphologyPanel()}
          {renderOutfitAndHairPanels()}
          {renderWeightDistillerPanel()}
          {renderTargetPanel()}
        </div>
      </aside>
    );
  }

  if (!selectedBone) {
    const measuredH = measureSkeletonHeight(evaluateSkeleton(doc));
    return (
      <aside className="panel panel-right">
        <div className="panel-title">INSPECTOR — Personaje</div>
        <div className="insp-scroll">
          <div className="insp-section">
            <div className="insp-heading">{doc.name}</div>
            <div className="insp-row-between">
              <span className="muted">Altura medida:</span>
              <span className="mono">{measuredH.toFixed(3)} m</span>
            </div>
            <div className="insp-row-between">
              <span className="muted">Tris totales:</span>
              <span className="mono">
                {budget.totalTris} / {budget.trisMax}
              </span>
            </div>
            <div className="insp-row-between">
              <span className="muted">Huesos activos:</span>
              <span className="mono">{budget.boneCount}</span>
            </div>
          </div>

          {renderMorphologyPanel()}
          {renderOutfitAndHairPanels()}
          {renderWeightDistillerPanel()}
          {renderTargetPanel()}

          <div className="insp-section">
            <div className="insp-section-title">Refs 2D (Frente / Lado)</div>
            {(['front', 'side'] as const).map((side) => {
              const cfg = doc.refs[side];
              return (
                <div key={side} className="ref-block">
                  <div className="insp-row-between">
                    <span>{side === 'front' ? 'Ref Frente' : 'Ref Lado'}</span>
                    <label className="btn-xs file-btn">
                      Cargar img
                      <input
                        type="file"
                        accept="image/*"
                        hidden
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) onLoadRefImage(side, f);
                        }}
                      />
                    </label>
                  </div>
                  <label className="field-slider">
                    <div className="field-label">
                      <span>Opacidad</span>
                      <span className="mono">{Math.round(cfg.opacity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={cfg.opacity}
                      onChange={(e) =>
                        onUpdateRefConfig(side, { opacity: parseFloat(e.target.value) })
                      }
                    />
                  </label>
                  <label className="field-slider">
                    <div className="field-label">
                      <span>Escala</span>
                      <span className="mono">{cfg.scale.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.4}
                      max={2.0}
                      step={0.02}
                      value={cfg.scale}
                      onChange={(e) =>
                        onUpdateRefConfig(side, { scale: parseFloat(e.target.value) })
                      }
                    />
                  </label>
                </div>
              );
            })}
          </div>
        </div>
      </aside>
    );
  }

  const seg = selectedBone.segment;
  const segErr =
    surfaceError?.perSegment[selectedBone.id] ??
    doc.target.fit.perSegment[selectedBone.id];
  const lenLocked = isParamLocked(doc, selectedBone.id, 'length');
  const segLocked = isParamLocked(doc, selectedBone.id, 'segment.profile');

  // Representative mid-profile key for quick sliders
  const midIdx = seg ? Math.floor(seg.profile.length / 2) : 0;
  const midKey = seg?.profile[midIdx];

  return (
    <aside className="panel panel-right">
      <div className="panel-title">INSPECTOR</div>
      <div className="insp-scroll">
        <div className="insp-section">
          <div className="insp-row-between">
            <div className="insp-heading">{selectedBone.id.replace('mixamorig:', '')}</div>
            <span className="mono muted">
              {budget.trisByBone[selectedBone.id] ?? 0} tris
            </span>
          </div>

          {selectedBone.symmetricTo && (
            <div className="insp-row-between">
              <span className="muted">
                Simétrico a {selectedBone.symmetricTo.replace('mixamorig:', '')}
              </span>
              <button
                type="button"
                className={`btn-xs ${selectedBone.symmetryLocked !== false ? 'active' : ''}`}
                onClick={() => onToggleBoneSymLock(selectedBone.id)}
              >
                {selectedBone.symmetryLocked !== false ? 'Simetría ON' : 'Desbloqueado'}
              </button>
            </div>
          )}

          {segErr && (
            <div className="fit-metrics" style={{ marginTop: 6 }}>
              <span>
                Err medio: <strong>{(segErr.meanErrorM * 1000).toFixed(1)} mm</strong>
              </span>
              <span>
                Máx: <strong>{(segErr.maxErrorM * 1000).toFixed(1)} mm</strong>
              </span>
            </div>
          )}

          {/* Bone Length */}
          <div className="field-slider" style={{ marginTop: 8 }}>
            <div className="field-label">
              <span>Largo (m)</span>
              <div className="field-right">
                <input
                  type="number"
                  className="input-num"
                  step={0.005}
                  min={0.02}
                  max={0.9}
                  value={Number(selectedBone.length.toFixed(3))}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) onUpdateBoneLength(selectedBone.id, v, true);
                  }}
                />
                <button
                  type="button"
                  className={`btn-lock ${lenLocked ? 'locked' : ''}`}
                  title="Bloquear largo contra auto-fit"
                  onClick={() => onToggleFitLock(`${selectedBone.id}.length`)}
                >
                  {lenLocked ? '🔒' : '🔓'}
                </button>
              </div>
            </div>
            <input
              type="range"
              min={0.03}
              max={0.65}
              step={0.002}
              value={selectedBone.length}
              onChange={(e) => onUpdateBoneLength(selectedBone.id, parseFloat(e.target.value), false)}
              onPointerUp={(e) =>
                onUpdateBoneLength(
                  selectedBone.id,
                  parseFloat((e.target as HTMLInputElement).value),
                  true
                )
              }
            />
          </div>
        </div>

        {seg && midKey && (
          <div className="insp-section">
            <div className="insp-row-between">
              <span className="insp-section-title" style={{ marginBottom: 0 }}>
                Segmento
              </span>
              <div className="field-right">
                <button
                  type="button"
                  className={`btn-xs ${circleLock ? 'active' : ''}`}
                  onClick={() => setCircleLock((c) => !c)}
                  title="Vincular Radio F y Radio L"
                >
                  {circleLock ? '🔗 Círculo' : 'F/L libre'}
                </button>
                <button
                  type="button"
                  className={`btn-lock ${segLocked ? 'locked' : ''}`}
                  title="Bloquear perfil contra auto-fit"
                  onClick={() => onToggleFitLock(`${selectedBone.id}.segment.profile`)}
                >
                  {segLocked ? '🔒' : '🔓'}
                </button>
              </div>
            </div>

            <label className="field-slider">
              <div className="field-label">
                <span>Radio F (X)</span>
                <span className="mono">{midKey.radiusX.toFixed(3)} m</span>
              </div>
              <input
                type="range"
                min={0.01}
                max={0.25}
                step={0.002}
                value={midKey.radiusX}
                onChange={(e) => {
                  const nextVal = parseFloat(e.target.value);
                  const ratio = nextVal / Math.max(0.005, midKey.radiusX);
                  onUpdateSegment(
                    selectedBone.id,
                    (s) => {
                      s.profile.forEach((k) => {
                        k.radiusX = Number(Math.max(0.008, k.radiusX * ratio).toFixed(4));
                        if (circleLock) {
                          k.radiusZ = Number(Math.max(0.008, k.radiusZ * ratio).toFixed(4));
                        }
                      });
                    },
                    false
                  );
                }}
                onPointerUp={() =>
                  onUpdateSegment(selectedBone.id, () => {}, true)
                }
              />
            </label>

            <label className="field-slider">
              <div className="field-label">
                <span>Radio L (Z)</span>
                <span className="mono">{midKey.radiusZ.toFixed(3)} m</span>
              </div>
              <input
                type="range"
                min={0.01}
                max={0.25}
                step={0.002}
                value={midKey.radiusZ}
                onChange={(e) => {
                  const nextVal = parseFloat(e.target.value);
                  const ratio = nextVal / Math.max(0.005, midKey.radiusZ);
                  onUpdateSegment(
                    selectedBone.id,
                    (s) => {
                      s.profile.forEach((k) => {
                        k.radiusZ = Number(Math.max(0.008, k.radiusZ * ratio).toFixed(4));
                        if (circleLock) {
                          k.radiusX = Number(Math.max(0.008, k.radiusX * ratio).toFixed(4));
                        }
                      });
                    },
                    false
                  );
                }}
                onPointerUp={() =>
                  onUpdateSegment(selectedBone.id, () => {}, true)
                }
              />
            </label>

            <label className="field-slider">
              <div className="field-label">
                <span>Redondez</span>
                <span className="mono">{seg.roundness.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={seg.roundness}
                onChange={(e) =>
                  onUpdateSegment(
                    selectedBone.id,
                    (s) => {
                      s.roundness = parseFloat(e.target.value);
                    },
                    false
                  )
                }
                onPointerUp={() => onUpdateSegment(selectedBone.id, () => {}, true)}
              />
            </label>

            <div className="insp-grid-2">
              <label className="field-compact">
                <span>Anillos</span>
                <input
                  type="number"
                  className="input-num"
                  min={2}
                  max={16}
                  step={1}
                  value={seg.ringCount}
                  onChange={(e) => {
                    const v = Math.max(2, Math.min(16, parseInt(e.target.value, 10) || 2));
                    onUpdateSegment(selectedBone.id, (s) => {
                      s.ringCount = v;
                    }, true);
                  }}
                />
              </label>

              <label className="field-compact">
                <span>Lados (par)</span>
                <input
                  type="number"
                  className="input-num"
                  min={4}
                  max={24}
                  step={2}
                  value={seg.sides}
                  onChange={(e) => {
                    let v = Math.max(4, Math.min(24, parseInt(e.target.value, 10) || 6));
                    if (v % 2 !== 0) v += 1;
                    onUpdateSegment(selectedBone.id, (s) => {
                      s.sides = v;
                    }, true);
                  }}
                />
              </label>
            </div>

            {/* Profile keyframes */}
            <div className="profile-table">
              <div className="insp-row-between">
                <span className="muted">Perfil (t / rX / rZ / oZ)</span>
                <button
                  type="button"
                  className="btn-xs"
                  onClick={() =>
                    onUpdateSegment(
                      selectedBone.id,
                      (s) => {
                        const newKey: ProfileKey = {
                          t: 0.5,
                          radiusX: midKey.radiusX,
                          radiusZ: midKey.radiusZ,
                          offsetX: 0,
                          offsetZ: 0,
                        };
                        s.profile.push(newKey);
                        s.profile.sort((a, b) => a.t - b.t);
                      },
                      true
                    )
                  }
                >
                  + clave
                </button>
              </div>
              {seg.profile.map((k, idx) => (
                <div key={idx} className="profile-row">
                  <input
                    type="number"
                    className="input-mini"
                    step={0.05}
                    min={0}
                    max={1}
                    value={k.t}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      if (Number.isNaN(val)) return;
                      onUpdateSegment(selectedBone.id, (s) => {
                        s.profile[idx].t = Math.max(0, Math.min(1, val));
                      }, true);
                    }}
                  />
                  <input
                    type="number"
                    className="input-mini"
                    step={0.003}
                    min={0.008}
                    max={0.3}
                    value={Number(k.radiusX.toFixed(3))}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      if (Number.isNaN(val)) return;
                      onUpdateSegment(selectedBone.id, (s) => {
                        s.profile[idx].radiusX = Math.max(0.008, val);
                      }, true);
                    }}
                  />
                  <input
                    type="number"
                    className="input-mini"
                    step={0.003}
                    min={0.008}
                    max={0.3}
                    value={Number(k.radiusZ.toFixed(3))}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      if (Number.isNaN(val)) return;
                      onUpdateSegment(selectedBone.id, (s) => {
                        s.profile[idx].radiusZ = Math.max(0.008, val);
                      }, true);
                    }}
                  />
                  <input
                    type="number"
                    className="input-mini"
                    step={0.003}
                    min={-0.1}
                    max={0.1}
                    value={Number(k.offsetZ.toFixed(3))}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      if (Number.isNaN(val)) return;
                      onUpdateSegment(selectedBone.id, (s) => {
                        s.profile[idx].offsetZ = val;
                      }, true);
                    }}
                  />
                  {seg.profile.length > 2 && (
                    <button
                      type="button"
                      className="btn-xs"
                      onClick={() =>
                        onUpdateSegment(
                          selectedBone.id,
                          (s) => {
                            s.profile.splice(idx, 1);
                          },
                          true
                        )
                      }
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}
            </div>

            {/* Hinge crease */}
            <div className="insp-row-between" style={{ marginTop: 8 }}>
              <label className="mini-toggle">
                <input
                  type="checkbox"
                  checked={!!seg.crease}
                  onChange={(e) =>
                    onUpdateSegment(
                      selectedBone.id,
                      (s) => {
                        s.crease = e.target.checked
                          ? { kind: 'hinge', axis: 'localX', innerTighten: 0.6, hardEdge: true }
                          : null;
                      },
                      true
                    )
                  }
                />
                <span>Crease bisagra (codo/rodilla)</span>
              </label>
            </div>
          </div>
        )}

        {renderMorphologyPanel()}
        {renderOutfitAndHairPanels()}
        {renderWeightDistillerPanel()}
        {renderTargetPanel()}
      </div>
    </aside>
  );
};
