import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BodyMorphology,
  BoneId,
  ClipName,
  HairConfig,
  OutfitConfig,
  SbeDocument,
  SegmentParams,
} from './core/types';
import { PRESETS } from './core/preset';
import { applyMorphology, DEFAULT_MORPHOLOGY, getMorphology } from './core/morphology';
import { DEFAULT_OUTFIT } from './generate/outfit';
import { DEFAULT_HAIR } from './generate/hair';
import {
  cloneDoc,
  commitDocument,
  createDocumentHistory,
  deserializeSbeDocument,
  redoDocument,
  replacePresentDocument,
  serializeSbeDocument,
  undoDocument,
} from './core/document';
import {
  findBone,
  mirrorBoneSegmentInPlace,
  setBoneLengthInPlace,
} from './core/skeleton';
import { computeBudgetStatus, generateBodyMesh } from './generate/body';
import type { DistilledWeightProfile } from './generate/weights';
import {
  autoFitDocumentToTarget,
  computeSurfaceError,
  type SurfaceErrorResult,
} from './generate/fit';
import {
  buildAlignedTargetData,
  loadTargetGlb,
  type LoadedTargetGlb,
} from './preview/targetLoader';
import { CLIP_DURATIONS, type TestPoseId } from './preview/poses';
import {
  Viewport3D,
  type CameraPreset,
  type ViewportOptions,
} from './preview/Viewport3D';
import { exportDocumentToGlb } from './io/glbExport';
import { distillWeightsFromGlbBuffer } from './io/weightDistill';
import {
  applyTPoseSkeletonToDoc,
  detectPalmForward,
  loadExternalGlbForSkinning,
  skinExternalGlbMesh,
  type LoadedExternalGlb,
} from './io/glbSkinTransfer';
import { BudgetBadge } from './ui/BudgetBadge';
import { Outliner, type SelectionTarget } from './ui/Outliner';
import { Inspector } from './ui/Inspector';
import { ClipBar } from './ui/ClipBar';

export const App: React.FC = () => {
  const [history, setHistory] = useState(() => createDocumentHistory());
  const doc = history.present;

  const [selection, setSelection] = useState<SelectionTarget>({
    kind: 'bone',
    id: 'mixamorig:LeftArm',
  });
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('persp');
  const [cameraTrigger, setCameraTrigger] = useState(0);
  const [frameTrigger, setFrameTrigger] = useState(0);

  const [viewOpts, setViewOpts] = useState<ViewportOptions>({
    showMesh: true,
    showBones: true,
    wireframe: false,
    flatShading: true,
    xray: false,
    showWeights: false,
    showTarget: true,
    showHeatmap: false,
    showRefs: true,
    ortho: false,
  });

  const [loadedTarget, setLoadedTarget] = useState<LoadedTargetGlb | null>(null);
  const [externalGlb, setExternalGlb] = useState<LoadedExternalGlb | null>(null);
  const [externalGlbFlip180, setExternalGlbFlip180] = useState(false);
  const [externalGlbPronateHands, setExternalGlbPronateHands] = useState(false);
  const [externalGlbSmoothPasses, setExternalGlbSmoothPasses] = useState(2);
  const [weightProfile, setWeightProfile] = useState<DistilledWeightProfile | null>(null);
  const [weightReportUrl, setWeightReportUrl] = useState<string | null>(null);
  const [useDistilledWeights, setUseDistilledWeights] = useState(true);
  const [frontRefUrl, setFrontRefUrl] = useState<string | null>(null);
  const [sideRefUrl, setSideRefUrl] = useState<string | null>(null);

  const [activePose, setActivePose] = useState<TestPoseId>('a-pose');
  const [activeClip, setActiveClip] = useState<ClipName | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [clipTime, setClipTime] = useState(0);
  const [bakeJiggleOnExport, setBakeJiggleOnExport] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  // Snapshot before interactive slider/gizmo drag so drag commits cleanly as one undo step
  const dragSnapshotRef = useRef<SbeDocument | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Apply non-destructive macro morphology (Height, Weight, Muscle, Softness) before mesh/viewport/export
  const effectiveDoc = useMemo(() => applyMorphology(doc), [doc]);

  // Generate procedural body mesh OR skin loaded external GLB with distilled/analytical weights live
  const meshData = useMemo(() => {
    if (externalGlb) {
      return skinExternalGlbMesh(externalGlb, effectiveDoc, {
        weightProfile: useDistilledWeights ? weightProfile : null,
        flip180Y: externalGlbFlip180,
        smoothPasses: externalGlbSmoothPasses,
        pronateHands: externalGlbPronateHands,
      });
    }
    return generateBodyMesh(effectiveDoc, {
      flatShading: viewOpts.flatShading,
      weightProfile: useDistilledWeights ? weightProfile : null,
    });
  }, [
    externalGlb,
    externalGlbFlip180,
    externalGlbPronateHands,
    externalGlbSmoothPasses,
    effectiveDoc,
    viewOpts.flatShading,
    useDistilledWeights,
    weightProfile,
  ]);

  const budget = useMemo(() => computeBudgetStatus(effectiveDoc, meshData), [effectiveDoc, meshData]);

  // Aligned target mesh data
  const alignedTargetData = useMemo(() => {
    if (!loadedTarget) return null;
    return buildAlignedTargetData(loadedTarget, doc.target.alignment);
  }, [loadedTarget, doc.target.alignment]);

  // Compute live surface error whenever target is loaded and heatmap or fit is active
  const surfaceError: SurfaceErrorResult | null = useMemo(() => {
    if (!alignedTargetData) return null;
    if (!viewOpts.showHeatmap && doc.target.fit.appliedAt === null) return null;
    return computeSurfaceError(meshData, alignedTargetData);
  }, [meshData, alignedTargetData, viewOpts.showHeatmap, doc.target.fit.appliedAt]);

  // Animation playback loop (30 fps Vita cadence to avoid unnecessary 60fps React re-renders)
  useEffect(() => {
    if (!isPlaying || !activeClip) return;
    let last = performance.now();
    let accum = 0;
    let raf = 0;
    const dur = CLIP_DURATIONS[activeClip];
    const stepMs = 1000 / 30;

    const tick = (now: number) => {
      const elapsed = now - last;
      last = now;
      accum += elapsed;
      if (accum >= stepMs) {
        const dt = accum / 1000;
        accum = 0;
        setClipTime((prev) => (prev + dt) % dur);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, activeClip]);

  // Document mutation helper
  const applyDocMutation = useCallback(
    (mutator: (draft: SbeDocument) => void, commit: boolean) => {
      setHistory((prev) => {
        if (!commit) {
          if (!dragSnapshotRef.current) {
            dragSnapshotRef.current = prev.present;
          }
          const draft = cloneDoc(prev.present);
          mutator(draft);
          return replacePresentDocument(prev, draft);
        }
        const base = dragSnapshotRef.current ?? prev.present;
        dragSnapshotRef.current = null;
        const draft = cloneDoc(prev.present);
        mutator(draft);
        return commitDocument({ ...prev, present: base }, draft);
      });
    },
    []
  );

  const handleUpdateBoneLength = useCallback(
    (boneId: BoneId, length: number, commit: boolean) => {
      applyDocMutation((draft) => {
        setBoneLengthInPlace(draft, boneId, length, true);
      }, commit);
    },
    [applyDocMutation]
  );

  const handleGizmoRadiusChange = useCallback(
    (boneId: BoneId, axis: 'x' | 'z', scaleFactor: number, commit: boolean) => {
      setHistory((prev) => {
        if (!dragSnapshotRef.current) {
          dragSnapshotRef.current = prev.present;
        }
        const base = dragSnapshotRef.current;
        const draft = cloneDoc(base);
        const b = findBone(draft, boneId);
        if (b?.segment) {
          for (const k of b.segment.profile) {
            if (axis === 'x') {
              k.radiusX = Number(Math.max(0.01, Math.min(0.28, k.radiusX * scaleFactor)).toFixed(4));
            } else {
              k.radiusZ = Number(Math.max(0.01, Math.min(0.28, k.radiusZ * scaleFactor)).toFixed(4));
            }
          }
          mirrorBoneSegmentInPlace(draft, boneId);
        }
        if (!commit) {
          return replacePresentDocument(prev, draft);
        }
        dragSnapshotRef.current = null;
        return commitDocument({ ...prev, present: base }, draft);
      });
    },
    []
  );

  const handleUpdateSegment = useCallback(
    (boneId: BoneId, updater: (seg: SegmentParams) => void, commit: boolean) => {
      applyDocMutation((draft) => {
        const b = findBone(draft, boneId);
        if (b?.segment) {
          updater(b.segment);
          mirrorBoneSegmentInPlace(draft, boneId);
        }
      }, commit);
    },
    [applyDocMutation]
  );

  const handleSaveSbe = useCallback(() => {
    const json = serializeSbeDocument(doc);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${doc.name || 'character'}.sbe.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Guardado ${a.download}`);
  }, [doc, showToast]);

  const handleLoadSbeFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const parsed = deserializeSbeDocument(text);
        setHistory((prev) => commitDocument(prev, parsed));
        showToast(`Cargado ${file.name}`);
      } catch (err) {
        showToast(`Error al leer .sbe.json: ${(err as Error).message}`);
      }
    },
    [showToast]
  );

  const handleExportGlb = useCallback(async () => {
    try {
      const res = await exportDocumentToGlb(
        effectiveDoc,
        meshData,
        bakeJiggleOnExport,
        !!externalGlb
      );
      const url = URL.createObjectURL(res.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = externalGlb
        ? `${externalGlb.name.replace(/\.(glb|gltf)$/i, '')}_rigged.glb`
        : res.filename;
      a.click();
      URL.revokeObjectURL(url);
      showToast(
        res.warnings.length > 0
          ? `Exportado ${a.download} (${res.warnings[0]})`
          : `Exportado ${a.download} (9 clips 30fps, validado Vita)`
      );
    } catch (err) {
      showToast((err as Error).message);
    }
  }, [effectiveDoc, meshData, bakeJiggleOnExport, externalGlb, showToast]);

  const handleLoadTargetFile = useCallback(
    async (file: File) => {
      try {
        const buf = await file.arrayBuffer();
        const loaded = await loadTargetGlb(buf, doc.heightTarget);
        setLoadedTarget(loaded);
        applyDocMutation((draft) => {
          draft.target.id = file.name.replace(/\.(glb|gltf)$/i, '');
          draft.target.path = file.name;
          draft.target.alignment = loaded.suggestedAlignment;
        }, true);
        setViewOpts((o) => ({ ...o, showTarget: true }));
        showToast(`Target cargado: ${file.name} (${loaded.tris} tris)`);
      } catch (err) {
        showToast(`Error cargando GLB: ${(err as Error).message}`);
      }
    },
    [doc.heightTarget, applyDocMutation, showToast]
  );

  const handleLoadExternalGlb = useCallback(
    async (file: File) => {
      try {
        const buf = await file.arrayBuffer();
        const loaded = await loadExternalGlbForSkinning(buf, file.name, doc.heightTarget);
        const palmForward = detectPalmForward(loaded, false, doc.heightTarget);
        setExternalGlb(loaded);
        setExternalGlbFlip180(false);
        setExternalGlbPronateHands(palmForward);
        setHistory((prev) =>
          commitDocument(
            prev,
            applyTPoseSkeletonToDoc(prev.present, weightProfile?.skeletonHint, loaded, false)
          )
        );
        setViewOpts((o) => ({ ...o, showTarget: false }));
        setIsPlaying(false);
        setActiveClip(null);
        setActivePose('a-pose');
        const palmNote = palmForward ? ' · manos pronadas a palma ↓' : '';
        showToast(
          weightProfile
            ? `GLB calzado y riggeado (${loaded.tris} tris) con pesos de ${weightProfile.source}${palmNote}`
            : `GLB calzado en T-Pose (${loaded.tris} tris)${palmNote}. Destila un VRM para transferir pesos.`
        );
      } catch (err) {
        showToast(`Error cargando GLB externo: ${(err as Error).message}`);
      }
    },
    [doc.heightTarget, weightProfile, showToast]
  );

  const handleApplyTPoseSkeleton = useCallback(() => {
    setHistory((prev) =>
      commitDocument(
        prev,
        applyTPoseSkeletonToDoc(
          prev.present,
          weightProfile?.skeletonHint,
          externalGlb,
          externalGlbFlip180
        )
      )
    );
    showToast(
      externalGlb
        ? `Esqueleto ajustado a la anatomía de ${externalGlb.name}`
        : weightProfile?.skeletonHint
          ? `Esqueleto ajustado al VRM destilado (${weightProfile.source})`
          : 'Esqueleto ajustado a T-Pose estándar'
    );
  }, [weightProfile, externalGlb, externalGlbFlip180, showToast]);

  const handleToggleExternalGlbFlip180 = useCallback(() => {
    setExternalGlbFlip180((prevFlip) => {
      const nextFlip = !prevFlip;
      if (externalGlb) {
        setHistory((h) =>
          commitDocument(
            h,
            applyTPoseSkeletonToDoc(h.present, weightProfile?.skeletonHint, externalGlb, nextFlip)
          )
        );
      }
      return nextFlip;
    });
  }, [externalGlb, weightProfile]);

  const handleClearExternalGlb = useCallback(() => {
    setExternalGlb(null);
    showToast('Vuelto a modo malla procedural');
  }, [showToast]);

  const handleDistillWeightsFile = useCallback(
    async (file: File) => {
      try {
        const buf = await file.arrayBuffer();
        const { profile, reportHtml } = distillWeightsFromGlbBuffer(buf, file.name);
        setWeightProfile(profile);
        setUseDistilledWeights(true);
        if (externalGlb) {
          setHistory((prev) =>
            commitDocument(
              prev,
              applyTPoseSkeletonToDoc(
                prev.present,
                profile.skeletonHint,
                externalGlb,
                externalGlbFlip180
              )
            )
          );
        }
        setWeightReportUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(new Blob([reportHtml], { type: 'text/html' }));
        });
        showToast(
          externalGlb
            ? `Pesos destilados de ${file.name} (${profile.vertexCount} verts) aplicados a ${externalGlb.name}`
            : `Pesos destilados de ${file.name} (${profile.vertexCount} verts de piel, 4 cuadrantes)`
        );
      } catch (err) {
        showToast(`Error destilando pesos: ${(err as Error).message}`);
      }
    },
    [externalGlb, externalGlbFlip180, showToast]
  );

  const handleLoadWeightProfileJson = useCallback(
    async (file: File) => {
      try {
        const parsed = JSON.parse(await file.text()) as DistilledWeightProfile;
        if (parsed?.format !== 'sbe-weight-profile' || !parsed.segments) {
          throw new Error('Formato de perfil de pesos inválido.');
        }
        setWeightProfile(parsed);
        setUseDistilledWeights(true);
        if (externalGlb) {
          setHistory((prev) =>
            commitDocument(
              prev,
              applyTPoseSkeletonToDoc(
                prev.present,
                parsed.skeletonHint,
                externalGlb,
                externalGlbFlip180
              )
            )
          );
        }
        setWeightReportUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return null;
        });
        showToast(`Perfil de pesos cargado: ${parsed.source}`);
      } catch (err) {
        showToast(`Error leyendo perfil de pesos: ${(err as Error).message}`);
      }
    },
    [externalGlb, externalGlbFlip180, showToast]
  );

  const handleSaveWeightProfileJson = useCallback(() => {
    if (!weightProfile) return;
    const blob = new Blob([JSON.stringify(weightProfile, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${weightProfile.source.replace(/\.(vrm|glb)$/i, '')}_weights.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Guardado ${a.download}`);
  }, [weightProfile, showToast]);

  const handleRunAutoFit = useCallback(() => {
    if (!alignedTargetData) {
      showToast('Carga un maniquí GLB objetivo primero.');
      return;
    }
    const { doc: fitted, error } = autoFitDocumentToTarget(doc, alignedTargetData);
    setHistory((prev) => commitDocument(prev, fitted));
    setViewOpts((o) => ({ ...o, showHeatmap: true }));
    showToast(
      `Auto-fit listo: error medio ${(error.meanErrorM * 1000).toFixed(1)} mm (máx ${(error.maxErrorM * 1000).toFixed(1)} mm)`
    );
  }, [alignedTargetData, doc, showToast]);

  // Global keyboard shortcuts (UI.md)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) setHistory((h) => redoDocument(h));
        else setHistory((h) => undoDocument(h));
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveSbe();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        void handleExportGlb();
        return;
      }

      switch (e.key.toLowerCase()) {
        case '1':
          setCameraPreset('persp');
          setCameraTrigger((n) => n + 1);
          break;
        case '2':
          setCameraPreset('front');
          setCameraTrigger((n) => n + 1);
          break;
        case '3':
          setCameraPreset('side');
          setCameraTrigger((n) => n + 1);
          break;
        case '4':
          setCameraPreset('back');
          setCameraTrigger((n) => n + 1);
          break;
        case 'f':
          setFrameTrigger((n) => n + 1);
          break;
        case 'a':
          setIsPlaying(false);
          setActiveClip(null);
          setActivePose('a-pose');
          break;
        case ' ':
          e.preventDefault();
          if (!activeClip) {
            setActiveClip('idle');
            setIsPlaying(true);
          } else {
            setIsPlaying((p) => !p);
          }
          break;
        case 'w':
          setViewOpts((o) => ({ ...o, wireframe: !o.wireframe }));
          break;
        case 's':
          applyDocMutation((d) => {
            d.symmetry = !d.symmetry;
          }, true);
          break;
        case 'h':
          setViewOpts((o) => ({ ...o, showRefs: !o.showRefs }));
          break;
        case 't':
          setViewOpts((o) => ({ ...o, showTarget: !o.showTarget }));
          break;
        case 'e':
          setViewOpts((o) => ({ ...o, showHeatmap: !o.showHeatmap }));
          break;
        case 'escape':
          setSelection(null);
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeClip, applyDocMutation, handleSaveSbe, handleExportGlb]);

  const selectedBoneId = selection?.kind === 'bone' ? selection.id : null;

  return (
    <div className="app-shell">
      {/* TOP BAR */}
      <header className="top-bar">
        <div className="top-left">
          <span className="brand">body-bones-tool</span>

          <select
            className="select-sm"
            value={doc.name in PRESETS ? doc.name : ''}
            onChange={(e) => {
              const p = PRESETS[e.target.value];
              if (!p) return;
              setHistory((prev) => commitDocument(prev, p.create()));
              showToast(`Preset cargado: ${p.label}`);
            }}
          >
            {!(doc.name in PRESETS) && <option value="">{doc.name}</option>}
            {Object.entries(PRESETS).map(([id, p]) => (
              <option key={id} value={id}>
                preset: {p.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            className={`btn-sm ${doc.symmetry ? 'btn-accent' : ''}`}
            onClick={() =>
              applyDocMutation((d) => {
                d.symmetry = !d.symmetry;
              }, true)
            }
            title="Simetría L/R (S)"
          >
            Simetría {doc.symmetry ? 'ON' : 'OFF'}
          </button>

          <div className="btn-group">
            <button
              type="button"
              className="btn-sm"
              disabled={history.past.length === 0}
              onClick={() => setHistory((h) => undoDocument(h))}
              title="Deshacer (Ctrl+Z)"
            >
              ↶
            </button>
            <button
              type="button"
              className="btn-sm"
              disabled={history.future.length === 0}
              onClick={() => setHistory((h) => redoDocument(h))}
              title="Rehacer (Ctrl+Shift+Z)"
            >
              ↷
            </button>
          </div>

          <label className="btn-sm file-btn" title="Abrir archivo .sbe.json">
            Abrir .sbe
            <input
              type="file"
              accept=".json,.sbe.json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleLoadSbeFile(f);
              }}
            />
          </label>
          <button type="button" className="btn-sm" onClick={handleSaveSbe} title="Guardar .sbe.json (Ctrl+S)">
            Guardar
          </button>
          <label
            className="btn-sm file-btn"
            title="Destilar pesos direccionales (t, θ) desde cualquier VRM o GLB riggeado propio"
          >
            Destilar VRM/GLB
            <input
              type="file"
              accept=".vrm,.glb"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleDistillWeightsFile(f);
                e.target.value = '';
              }}
            />
          </label>

          <label
            className={`btn-sm file-btn ${externalGlb ? 'btn-accent' : ''}`}
            title="Cargar un GLB externo (en T-pose) y aplicarle los pesos destilados para probar animaciones y Weight Paint"
          >
            {externalGlb ? `GLB: ${externalGlb.name}` : 'Cargar GLB (Rig)'}
            <input
              type="file"
              accept=".glb,.gltf"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleLoadExternalGlb(f);
                e.target.value = '';
              }}
            />
          </label>

          {externalGlb && (
            <button
              type="button"
              className="btn-sm"
              onClick={handleClearExternalGlb}
              title="Salir del modo GLB externo y volver al cuerpo procedural"
            >
              ✕ Procedural
            </button>
          )}

          {weightProfile && (
            <button
              type="button"
              className={`btn-sm ${useDistilledWeights ? 'btn-accent' : ''}`}
              onClick={() => setUseDistilledWeights((v) => !v)}
              title={`Alternar entre pesos destilados (${weightProfile.source}) y analíticos`}
            >
              Pesos: {useDistilledWeights ? 'Destilado' : 'Analítico'}
            </button>
          )}

          <button
            type="button"
            className="btn-sm btn-accent"
            onClick={() => void handleExportGlb()}
            title="Exportar GLB validado para Vita (Ctrl+E)"
          >
            Export GLB
          </button>
        </div>

        <BudgetBadge
          budget={budget}
          meanErrorM={surfaceError?.meanErrorM ?? doc.target.fit.meanErrorM}
        />
      </header>

      {/* MIDDLE WORKSPACE */}
      <div className="workspace">
        <Outliner
          doc={doc}
          selection={selection}
          trisByBone={budget.trisByBone}
          onSelect={setSelection}
          onToggleJiggleBones={(enabled) =>
            applyDocMutation((d) => {
              d.skeleton.jiggleBones = enabled;
            }, true)
          }
        />

        <main className="viewport-area">
          <div className="viewport-toolbar">
            <div className="btn-group">
              {(
                [
                  ['persp', 'Persp (1)'],
                  ['front', 'Frente (2)'],
                  ['side', 'Lado (3)'],
                  ['back', 'Atrás (4)'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`btn-xs ${cameraPreset === id ? 'active' : ''}`}
                  onClick={() => {
                    setCameraPreset(id);
                    setCameraTrigger((n) => n + 1);
                  }}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                className={`btn-xs ${viewOpts.ortho ? 'active' : ''}`}
                onClick={() => setViewOpts((o) => ({ ...o, ortho: !o.ortho }))}
              >
                Ortho
              </button>
              <button
                type="button"
                className="btn-xs"
                onClick={() => setFrameTrigger((n) => n + 1)}
              >
                Encuadrar (F)
              </button>
            </div>

            <div className="btn-group">
              <button
                type="button"
                className={`btn-xs ${viewOpts.showMesh ? 'active' : ''}`}
                onClick={() => setViewOpts((o) => ({ ...o, showMesh: !o.showMesh }))}
              >
                Malla
              </button>
              <button
                type="button"
                className={`btn-xs ${viewOpts.showBones ? 'active' : ''}`}
                onClick={() => setViewOpts((o) => ({ ...o, showBones: !o.showBones }))}
              >
                Palos
              </button>
              <button
                type="button"
                className={`btn-xs ${viewOpts.flatShading ? 'active' : ''}`}
                onClick={() => setViewOpts((o) => ({ ...o, flatShading: !o.flatShading }))}
              >
                {viewOpts.flatShading ? 'Flat PS1' : 'Smooth'}
              </button>
              <button
                type="button"
                className={`btn-xs ${viewOpts.wireframe ? 'active' : ''}`}
                onClick={() => setViewOpts((o) => ({ ...o, wireframe: !o.wireframe }))}
              >
                Wire (W)
              </button>
              <button
                type="button"
                className={`btn-xs ${viewOpts.xray ? 'active' : ''}`}
                onClick={() => setViewOpts((o) => ({ ...o, xray: !o.xray }))}
              >
                X-Ray
              </button>
              <button
                type="button"
                className={`btn-xs ${viewOpts.showWeights ? 'active' : ''}`}
                onClick={() =>
                  setViewOpts((o) => ({
                    ...o,
                    showWeights: !o.showWeights,
                    showHeatmap: false,
                  }))
                }
              >
                Pesos
              </button>
              <button
                type="button"
                className={`btn-xs ${viewOpts.showTarget ? 'active' : ''}`}
                onClick={() => setViewOpts((o) => ({ ...o, showTarget: !o.showTarget }))}
              >
                Target (T)
              </button>
              <button
                type="button"
                className={`btn-xs ${viewOpts.showHeatmap ? 'active' : ''}`}
                onClick={() =>
                  setViewOpts((o) => ({
                    ...o,
                    showHeatmap: !o.showHeatmap,
                    showWeights: false,
                  }))
                }
              >
                Heat (E)
              </button>
            </div>
          </div>

          <Viewport3D
            doc={effectiveDoc}
            meshData={meshData}
            selectedBoneId={selectedBoneId}
            options={viewOpts}
            cameraPreset={cameraPreset}
            cameraTrigger={cameraTrigger}
            frameTrigger={frameTrigger}
            loadedTarget={loadedTarget}
            surfaceError={surfaceError}
            frontRefUrl={frontRefUrl}
            sideRefUrl={sideRefUrl}
            activePose={activePose}
            activeClip={activeClip}
            isPlaying={isPlaying}
            clipTime={clipTime}
            onSelectBone={(id) => setSelection(id ? { kind: 'bone', id } : null)}
            onGizmoLengthChange={handleUpdateBoneLength}
            onGizmoRadiusChange={handleGizmoRadiusChange}
          />

          {toast && <div className="toast">{toast}</div>}
        </main>

        <Inspector
          doc={doc}
          selection={selection}
          budget={budget}
          loadedTarget={loadedTarget}
          surfaceError={surfaceError}
          showHeatmap={viewOpts.showHeatmap}
          onUpdateBoneLength={handleUpdateBoneLength}
          onUpdateSegment={handleUpdateSegment}
          onToggleBoneSymLock={(boneId) =>
            applyDocMutation((d) => {
              const b = findBone(d, boneId);
              if (b) b.symmetryLocked = b.symmetryLocked === false ? true : false;
            }, true)
          }
          onToggleFitLock={(lockKey) =>
            applyDocMutation((d) => {
              const idx = d.target.fit.locked.indexOf(lockKey);
              if (idx >= 0) d.target.fit.locked.splice(idx, 1);
              else d.target.fit.locked.push(lockKey);
            }, true)
          }
          onClearFitLocks={() =>
            applyDocMutation((d) => {
              d.target.fit.locked = [];
            }, true)
          }
          onUpdateTemplateScale={(tpl, scale) =>
            applyDocMutation((d) => {
              d.templates[tpl].scale = scale;
            }, true)
          }
          onLoadTargetFile={(f) => void handleLoadTargetFile(f)}
          onAutoAlignTarget={() => {
            if (!loadedTarget) return;
            applyDocMutation((d) => {
              d.target.alignment = loadedTarget.suggestedAlignment;
            }, true);
            showToast('Target alineado a 1.60 m, Y-up, +Z');
          }}
          onUpdateTargetOpacity={(opacity) =>
            applyDocMutation((d) => {
              d.target.overlayOpacity = opacity;
            }, false)
          }
          onRunAutoFit={handleRunAutoFit}
          onToggleHeatmap={() =>
            setViewOpts((o) => ({
              ...o,
              showHeatmap: !o.showHeatmap,
              showWeights: false,
            }))
          }
          onLoadRefImage={(side, file) => {
            const url = URL.createObjectURL(file);
            if (side === 'front') {
              setFrontRefUrl((prev) => {
                if (prev) URL.revokeObjectURL(prev);
                return url;
              });
            } else {
              setSideRefUrl((prev) => {
                if (prev) URL.revokeObjectURL(prev);
                return url;
              });
            }
            applyDocMutation((d) => {
              d.refs[side].path = file.name;
            }, true);
            setViewOpts((o) => ({ ...o, showRefs: true }));
          }}
          onUpdateRefConfig={(side, patch) =>
            applyDocMutation((d) => {
              Object.assign(d.refs[side], patch);
            }, false)
          }
          onUpdateMorphology={(patch: Partial<BodyMorphology>, commit: boolean) =>
            applyDocMutation((d) => {
              const cur = getMorphology(d);
              d.morphology = { ...cur, ...patch };
            }, commit)
          }
          onResetMorphology={() =>
            applyDocMutation((d) => {
              d.morphology = { ...DEFAULT_MORPHOLOGY, heightM: d.heightTarget };
            }, true)
          }
          weightProfile={weightProfile}
          useDistilledWeights={useDistilledWeights}
          weightReportUrl={weightReportUrl}
          onDistillWeightsFile={(f) => void handleDistillWeightsFile(f)}
          onLoadWeightProfileJson={(f) => void handleLoadWeightProfileJson(f)}
          onSaveWeightProfileJson={handleSaveWeightProfileJson}
          onToggleDistilledWeights={() => setUseDistilledWeights((v) => !v)}
          onClearWeightProfile={() => {
            setWeightProfile(null);
            setWeightReportUrl((prev) => {
              if (prev) URL.revokeObjectURL(prev);
              return null;
            });
          }}
          externalGlb={externalGlb}
          externalGlbFlip180={externalGlbFlip180}
          externalGlbPronateHands={externalGlbPronateHands}
          externalGlbSmoothPasses={externalGlbSmoothPasses}
          onLoadExternalGlb={(f) => void handleLoadExternalGlb(f)}
          onClearExternalGlb={handleClearExternalGlb}
          onToggleExternalGlbFlip180={handleToggleExternalGlbFlip180}
          onToggleExternalGlbPronateHands={() => setExternalGlbPronateHands((v) => !v)}
          onChangeExternalGlbSmoothPasses={setExternalGlbSmoothPasses}
          onApplyTPoseSkeleton={handleApplyTPoseSkeleton}
          onUpdateOutfit={(patch: Partial<OutfitConfig>, commit: boolean) =>
            applyDocMutation((d) => {
              d.outfit = { ...(d.outfit ?? DEFAULT_OUTFIT), ...patch };
            }, commit)
          }
          onUpdateHair={(patch: Partial<HairConfig>, commit: boolean) =>
            applyDocMutation((d) => {
              d.hair = { ...(d.hair ?? DEFAULT_HAIR), ...patch };
            }, commit)
          }
        />
      </div>

      {/* BOTTOM CLIP BAR */}
      <ClipBar
        doc={doc}
        activePose={activePose}
        activeClip={activeClip}
        isPlaying={isPlaying}
        clipTime={clipTime}
        bakeJiggleOnExport={bakeJiggleOnExport}
        onSelectPose={(pose) => {
          setIsPlaying(false);
          setActiveClip(null);
          setActivePose(pose);
        }}
        onSelectClip={(clip) => {
          setActiveClip(clip);
          setClipTime(0);
          setIsPlaying(true);
        }}
        onTogglePlay={() => {
          if (!activeClip) {
            setActiveClip('idle');
            setIsPlaying(true);
          } else {
            setIsPlaying((p) => !p);
          }
        }}
        onScrub={(t) => {
          setIsPlaying(false);
          setClipTime(t);
        }}
        onChangeJigglePreset={(preset) =>
          applyDocMutation((d) => {
            d.animation.jiggle.preset = preset;
            d.animation.jiggle.enabled = preset !== 'off';
          }, true)
        }
        onToggleBakeJiggle={setBakeJiggleOnExport}
      />
    </div>
  );
};
