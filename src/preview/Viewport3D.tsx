import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { BoneId, ClipName, SbeDocument } from '../core/types';
import { evaluateSkeleton, findBone, getActiveBones } from '../core/skeleton';
import type { GeneratedMeshData } from '../generate/types';
import type { SurfaceErrorResult } from '../generate/fit';
import type { LoadedTargetGlb } from './targetLoader';
import {
  evaluateClipPose,
  evaluateJiggleRotations,
  getTestPoseSample,
  isSkeletonInTPose,
  type TestPoseId,
} from './poses';

export type CameraPreset = 'persp' | 'front' | 'side' | 'back';

export interface ViewportOptions {
  showMesh: boolean;
  showBones: boolean;
  wireframe: boolean;
  flatShading: boolean;
  xray: boolean;
  showWeights: boolean;
  showTarget: boolean;
  showHeatmap: boolean;
  showRefs: boolean;
  ortho: boolean;
}

interface Viewport3DProps {
  doc: SbeDocument;
  meshData: GeneratedMeshData;
  selectedBoneId: BoneId | null;
  options: ViewportOptions;
  cameraPreset: CameraPreset;
  cameraTrigger: number;
  frameTrigger: number;
  loadedTarget: LoadedTargetGlb | null;
  surfaceError: SurfaceErrorResult | null;
  frontRefUrl: string | null;
  sideRefUrl: string | null;
  activePose: TestPoseId;
  activeClip: ClipName | null;
  isPlaying: boolean;
  clipTime: number;
  onSelectBone: (id: BoneId | null) => void;
  onGizmoLengthChange: (boneId: BoneId, newLength: number, commit: boolean) => void;
  onGizmoRadiusChange: (boneId: BoneId, axis: 'x' | 'z', scaleFactor: number, commit: boolean) => void;
}

function boneColorHash(boneId: string): [number, number, number] {
  let h = 2166136261;
  for (let i = 0; i < boneId.length; i++) {
    h ^= boneId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const hue = ((h >>> 0) % 360) / 360;
  const c = new THREE.Color().setHSL(hue, 0.72, 0.56);
  return [c.r, c.g, c.b];
}

function errorToHeatmapRgb(errM: number): [number, number, number] {
  // 0 mm -> green, 10 mm -> yellow, >= 25 mm -> red
  const t = Math.min(1, Math.max(0, errM / 0.025));
  if (t < 0.4) {
    const u = t / 0.4;
    return [0.15 + 0.85 * u, 0.85, 0.25 * (1 - u)];
  }
  const u = (t - 0.4) / 0.6;
  return [1.0, 0.85 * (1 - u), 0.1 * (1 - u)];
}

/**
 * Blender-style Weight Paint color ramp for a single selected bone:
 * 0 = dark navy, 0.25 = cyan, 0.5 = green, 0.75 = yellow, 1.0 = red.
 */
function weightToPaintRgb(w: number): [number, number, number] {
  const t = Math.min(1, Math.max(0, w));
  if (t < 0.01) return [0.09, 0.13, 0.24];
  if (t < 0.25) {
    const u = t / 0.25;
    return [0.05, 0.2 + 0.65 * u, 0.55 + 0.45 * u];
  }
  if (t < 0.5) {
    const u = (t - 0.25) / 0.25;
    return [0.05, 0.85, 1.0 - 0.85 * u];
  }
  if (t < 0.75) {
    const u = (t - 0.5) / 0.25;
    return [0.05 + 0.95 * u, 0.85 + 0.05 * u, 0.1];
  }
  const u = (t - 0.75) / 0.25;
  return [1.0, 0.9 * (1 - u), 0.1];
}

export const Viewport3D: React.FC<Viewport3DProps> = ({
  doc,
  meshData,
  selectedBoneId,
  options,
  cameraPreset,
  cameraTrigger,
  frameTrigger,
  loadedTarget,
  surfaceError,
  frontRefUrl,
  sideRefUrl,
  activePose,
  activeClip,
  isPlaying,
  clipTime,
  onSelectBone,
  onGizmoLengthChange,
  onGizmoRadiusChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);

  // Refs to three.js scene objects
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const perspCamRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orthoCamRef = useRef<THREE.OrthographicCamera | null>(null);
  const activeCamRef = useRef<THREE.Camera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);

  const bodyGroupRef = useRef<THREE.Group | null>(null);
  const skinnedMeshRef = useRef<THREE.SkinnedMesh | null>(null);
  const threeBonesRef = useRef<Map<string, THREE.Bone>>(new Map());
  const stickGroupRef = useRef<THREE.Group | null>(null);
  const gizmoGroupRef = useRef<THREE.Group | null>(null);
  const targetGroupRef = useRef<THREE.Group | null>(null);
  const targetCloneRef = useRef<THREE.Object3D | null>(null);
  const ghostMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const refsGroupRef = useRef<THREE.Group | null>(null);

  // Shared GPU geometries & materials for stick figure & gizmos (avoids per-frame allocations)
  const sharedAssetsRef = useRef<{
    sphereGeo: THREE.SphereGeometry;
    stickGeo: THREE.CylinderGeometry;
    lenGeo: THREE.OctahedronGeometry;
    radGeo: THREE.BoxGeometry;
    matSel: THREE.MeshBasicMaterial;
    matMir: THREE.MeshBasicMaterial;
    matJig: THREE.MeshBasicMaterial;
    matDef: THREE.MeshBasicMaterial;
    matLen: THREE.MeshBasicMaterial;
    matRx: THREE.MeshBasicMaterial;
    matRz: THREE.MeshBasicMaterial;
  } | null>(null);

  // Latest callbacks & state refs for pointer handlers
  const latestRef = useRef({
    doc,
    selectedBoneId,
    activeClip,
    activePose,
    isPlaying,
    onSelectBone,
    onGizmoLengthChange,
    onGizmoRadiusChange,
  });
  latestRef.current = {
    doc,
    selectedBoneId,
    activeClip,
    activePose,
    isPlaying,
    onSelectBone,
    onGizmoLengthChange,
    onGizmoRadiusChange,
  };

  // Drag state for gizmos
  const dragStateRef = useRef<{
    kind: 'length' | 'radiusX' | 'radiusZ';
    boneId: BoneId;
    origin: THREE.Vector3;
    axis: THREE.Vector3;
    plane: THREE.Plane;
    startDist: number;
    initialValue: number;
  } | null>(null);

  // --- 1. Initialize Three.js Scene once ---
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#14171d');
    sceneRef.current = scene;

    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;

    const perspCam = new THREE.PerspectiveCamera(42, w / h, 0.02, 50);
    perspCam.position.set(0.9, 1.15, 2.35);
    perspCamRef.current = perspCam;

    const aspect = w / h;
    const frustum = 2.1;
    const orthoCam = new THREE.OrthographicCamera(
      (-frustum * aspect) / 2,
      (frustum * aspect) / 2,
      frustum / 2,
      -frustum / 2,
      0.02,
      50
    );
    orthoCam.position.set(0, 0.9, 3.0);
    orthoCamRef.current = orthoCam;
    activeCamRef.current = perspCam;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new OrbitControls(perspCam, renderer.domElement);
    controls.target.set(0, 0.85, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.update();
    controlsRef.current = controls;

    // Neutral 3-point studio lighting
    const hemi = new THREE.HemisphereLight('#dce6f5', '#2a303c', 1.15);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight('#ffffff', 1.35);
    keyLight.position.set(2.5, 4.0, 3.0);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight('#93c5fd', 0.6);
    rimLight.position.set(-2.5, 2.0, -3.0);
    scene.add(rimLight);

    // Floor grid (Y = 0) + 1.60 m height reference bar
    const grid = new THREE.GridHelper(4, 20, '#334155', '#1f2633');
    scene.add(grid);

    const rulerGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.72, 0, 0),
      new THREE.Vector3(-0.72, 1.6, 0),
      new THREE.Vector3(-0.76, 1.6, 0),
      new THREE.Vector3(-0.68, 1.6, 0),
      new THREE.Vector3(-0.76, 0.8, 0),
      new THREE.Vector3(-0.68, 0.8, 0),
      new THREE.Vector3(-0.76, 0, 0),
      new THREE.Vector3(-0.68, 0, 0),
    ]);
    const rulerMat = new THREE.LineBasicMaterial({ color: '#475569' });
    scene.add(new THREE.LineSegments(rulerGeo, rulerMat));

    const bodyGroup = new THREE.Group();
    const stickGroup = new THREE.Group();
    const gizmoGroup = new THREE.Group();
    const targetGroup = new THREE.Group();
    const refsGroup = new THREE.Group();

    scene.add(refsGroup, targetGroup, bodyGroup, stickGroup, gizmoGroup);
    bodyGroupRef.current = bodyGroup;
    stickGroupRef.current = stickGroup;
    gizmoGroupRef.current = gizmoGroup;
    targetGroupRef.current = targetGroup;
    refsGroupRef.current = refsGroup;

    const shared = {
      sphereGeo: new THREE.SphereGeometry(1, 10, 8),
      stickGeo: new THREE.CylinderGeometry(0.004, 0.008, 1, 6),
      lenGeo: new THREE.OctahedronGeometry(0.022),
      radGeo: new THREE.BoxGeometry(0.018, 0.018, 0.018),
      matSel: new THREE.MeshBasicMaterial({ color: '#38bdf8', depthTest: false }),
      matMir: new THREE.MeshBasicMaterial({ color: '#818cf8', depthTest: false }),
      matJig: new THREE.MeshBasicMaterial({ color: '#f472b6', depthTest: false }),
      matDef: new THREE.MeshBasicMaterial({ color: '#e2e8f0', depthTest: false }),
      matLen: new THREE.MeshBasicMaterial({ color: '#facc15', depthTest: false }),
      matRx: new THREE.MeshBasicMaterial({ color: '#fb7185', depthTest: false }),
      matRz: new THREE.MeshBasicMaterial({ color: '#4ade80', depthTest: false }),
    };
    sharedAssetsRef.current = shared;

    // Pointer interaction (select bones + drag gizmos)
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    const getPointerNDC = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || e.altKey) return;
      const cam = activeCamRef.current;
      if (!cam) return;
      getPointerNDC(e);
      raycaster.setFromCamera(pointer, cam);

      // Check gizmo handles first
      if (gizmoGroupRef.current && gizmoGroupRef.current.visible) {
        const hits = raycaster.intersectObjects(gizmoGroupRef.current.children, true);
        if (hits.length > 0) {
          const hitObj = hits[0].object;
          const meta = hitObj.userData as {
            gizmoKind?: 'length' | 'radiusX' | 'radiusZ';
            boneId?: BoneId;
            origin?: THREE.Vector3;
            axis?: THREE.Vector3;
            initialValue?: number;
          };
          if (meta.gizmoKind && meta.boneId && meta.origin && meta.axis) {
            controls.enabled = false;
            const camDir = new THREE.Vector3();
            cam.getWorldDirection(camDir);
            const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(
              camDir.negate(),
              hits[0].point
            );
            const startDist = hits[0].point.clone().sub(meta.origin).dot(meta.axis);
            dragStateRef.current = {
              kind: meta.gizmoKind,
              boneId: meta.boneId,
              origin: meta.origin.clone(),
              axis: meta.axis.clone(),
              plane,
              startDist: Math.max(0.01, startDist),
              initialValue: meta.initialValue ?? 0.2,
            };
            renderer.domElement.setPointerCapture(e.pointerId);
            return;
          }
        }
      }

      // Otherwise pick bones in stick figure
      if (stickGroupRef.current && stickGroupRef.current.visible) {
        const hits = raycaster.intersectObjects(stickGroupRef.current.children, true);
        if (hits.length > 0) {
          const boneId = hits[0].object.userData?.boneId as BoneId | undefined;
          if (boneId) {
            latestRef.current.onSelectBone(boneId);
            return;
          }
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const drag = dragStateRef.current;
      const cam = activeCamRef.current;
      if (!drag || !cam) return;
      getPointerNDC(e);
      raycaster.setFromCamera(pointer, cam);
      const hitPt = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(drag.plane, hitPt)) return;

      const curDist = hitPt.sub(drag.origin).dot(drag.axis);
      if (drag.kind === 'length') {
        const newLen = Math.max(0.03, Math.min(0.85, drag.initialValue + (curDist - drag.startDist)));
        latestRef.current.onGizmoLengthChange(drag.boneId, Number(newLen.toFixed(4)), false);
      } else {
        const ratio = Math.max(0.35, Math.min(2.5, Math.abs(curDist) / drag.startDist));
        latestRef.current.onGizmoRadiusChange(
          drag.boneId,
          drag.kind === 'radiusX' ? 'x' : 'z',
          ratio,
          false
        );
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const cam = activeCamRef.current;
      if (cam) {
        getPointerNDC(e);
        raycaster.setFromCamera(pointer, cam);
        const hitPt = new THREE.Vector3();
        if (raycaster.ray.intersectPlane(drag.plane, hitPt)) {
          const curDist = hitPt.sub(drag.origin).dot(drag.axis);
          if (drag.kind === 'length') {
            const newLen = Math.max(0.03, Math.min(0.85, drag.initialValue + (curDist - drag.startDist)));
            latestRef.current.onGizmoLengthChange(drag.boneId, Number(newLen.toFixed(4)), true);
          } else {
            const ratio = Math.max(0.35, Math.min(2.5, Math.abs(curDist) / drag.startDist));
            latestRef.current.onGizmoRadiusChange(
              drag.boneId,
              drag.kind === 'radiusX' ? 'x' : 'z',
              ratio,
              true
            );
          }
        }
      }
      dragStateRef.current = null;
      controls.enabled = true;
      try {
        renderer.domElement.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const resizeObs = new ResizeObserver(() => {
      if (!container) return;
      const nw = container.clientWidth || 1;
      const nh = container.clientHeight || 1;
      perspCam.aspect = nw / nh;
      perspCam.updateProjectionMatrix();
      const asp = nw / nh;
      orthoCam.left = (-frustum * asp) / 2;
      orthoCam.right = (frustum * asp) / 2;
      orthoCam.top = frustum / 2;
      orthoCam.bottom = -frustum / 2;
      orthoCam.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    });
    resizeObs.observe(container);

    let raf = 0;
    const animate = () => {
      raf = requestAnimationFrame(animate);
      controls.update();
      if (activeCamRef.current) {
        renderer.render(scene, activeCamRef.current);
      }
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      resizeObs.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      Object.values(shared).forEach((asset) => asset.dispose());
      sharedAssetsRef.current = null;
      rulerGeo.dispose();
      rulerMat.dispose();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // --- 2. Camera preset & Ortho switch ---
  useEffect(() => {
    const persp = perspCamRef.current;
    const ortho = orthoCamRef.current;
    const controls = controlsRef.current;
    if (!persp || !ortho || !controls) return;

    const cam = options.ortho ? ortho : persp;
    activeCamRef.current = cam;
    controls.object = cam;

    const target = new THREE.Vector3(0, 0.85, 0);
    if (cameraPreset === 'front') {
      cam.position.set(0, 0.85, 2.6);
    } else if (cameraPreset === 'side') {
      cam.position.set(2.6, 0.85, 0);
    } else if (cameraPreset === 'back') {
      cam.position.set(0, 0.85, -2.6);
    } else {
      cam.position.set(0.9, 1.15, 2.35);
    }
    controls.target.copy(target);
    controls.update();
  }, [cameraPreset, cameraTrigger, options.ortho]);

  // Frame selection ('F')
  useEffect(() => {
    if (frameTrigger === 0) return;
    const controls = controlsRef.current;
    if (!controls) return;
    const evalMap = evaluateSkeleton(doc);
    if (selectedBoneId && evalMap.has(selectedBoneId)) {
      const ev = evalMap.get(selectedBoneId)!;
      const mid = new THREE.Vector3(
        (ev.headPos[0] + ev.tailPos[0]) * 0.5,
        (ev.headPos[1] + ev.tailPos[1]) * 0.5,
        (ev.headPos[2] + ev.tailPos[2]) * 0.5
      );
      controls.target.copy(mid);
    } else {
      controls.target.set(0, 0.85, 0);
    }
    controls.update();
  }, [frameTrigger, doc, selectedBoneId]);

  // --- 3a. Rebuild SkinnedMesh & Skeleton ONLY when doc or meshData changes ---
  useEffect(() => {
    const bodyGroup = bodyGroupRef.current;
    if (!bodyGroup) return;

    while (bodyGroup.children.length > 0) {
      const child = bodyGroup.children.pop()!;
      if (child instanceof THREE.SkinnedMesh) {
        child.skeleton.dispose();
      }
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
    }

    const activeBones = getActiveBones(doc);
    const threeBones = new Map<string, THREE.Bone>();
    for (const b of activeBones) {
      const tb = new THREE.Bone();
      tb.name = b.id;
      tb.position.set(b.restOffset[0], b.restOffset[1], b.restOffset[2]);
      tb.quaternion.set(
        b.restRotation[0],
        b.restRotation[1],
        b.restRotation[2],
        b.restRotation[3]
      );
      threeBones.set(b.id, tb);
    }
    for (const b of activeBones) {
      const tb = threeBones.get(b.id)!;
      if (b.parent && threeBones.has(b.parent)) {
        threeBones.get(b.parent)!.add(tb);
      } else {
        bodyGroup.add(tb);
      }
    }
    threeBonesRef.current = threeBones;

    const orderedBones = meshData.boneOrder.map((id) => threeBones.get(id)!);
    const skeleton = new THREE.Skeleton(orderedBones);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(meshData.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(meshData.normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(meshData.uvs, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(meshData.colors), 3));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(meshData.skinIndices, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(meshData.skinWeights, 4));
    geo.setIndex(new THREE.BufferAttribute(meshData.indices, 1));

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });

    const skinned = new THREE.SkinnedMesh(geo, mat);
    bodyGroup.add(skinned);
    bodyGroup.updateMatrixWorld(true);
    skinned.bind(skeleton);
    skinnedMeshRef.current = skinned;
  }, [doc, meshData]);

  // --- 3b. Lightweight in-place vertex color & material flag updates (no skeleton rebuild) ---
  const weightBoneForColor = options.showWeights ? selectedBoneId : null;
  useEffect(() => {
    const skinned = skinnedMeshRef.current;
    if (!skinned) return;

    skinned.visible = options.showMesh;
    const mat = skinned.material as THREE.MeshStandardMaterial;
    mat.wireframe = options.wireframe;
    if (mat.transparent !== options.xray) {
      mat.transparent = options.xray;
      mat.needsUpdate = true;
    }
    mat.opacity = options.xray ? 0.45 : 1.0;

    const colorAttr = skinned.geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (!colorAttr || colorAttr.count !== meshData.totalVerts) return;
    const displayColors = colorAttr.array as Float32Array;

    if (options.showHeatmap && surfaceError && surfaceError.vertexErrors.length === meshData.totalVerts) {
      for (let v = 0; v < meshData.totalVerts; v++) {
        const [r, g, b] = errorToHeatmapRgb(surfaceError.vertexErrors[v]);
        displayColors[v * 3] = r;
        displayColors[v * 3 + 1] = g;
        displayColors[v * 3 + 2] = b;
      }
    } else if (options.showWeights) {
      const selIdx = weightBoneForColor ? meshData.boneOrder.indexOf(weightBoneForColor) : -1;
      if (selIdx >= 0) {
        for (let v = 0; v < meshData.totalVerts; v++) {
          let wForBone = 0;
          for (let j = 0; j < 4; j++) {
            if (meshData.skinIndices[v * 4 + j] === selIdx) {
              wForBone += meshData.skinWeights[v * 4 + j];
            }
          }
          const [r, g, b] = weightToPaintRgb(wForBone);
          displayColors[v * 3] = r;
          displayColors[v * 3 + 1] = g;
          displayColors[v * 3 + 2] = b;
        }
      } else {
        for (let v = 0; v < meshData.totalVerts; v++) {
          const domIdx = meshData.skinIndices[v * 4];
          const bId = meshData.boneOrder[domIdx] ?? 'mixamorig:Hips';
          const [r, g, b] = boneColorHash(bId);
          displayColors[v * 3] = r;
          displayColors[v * 3 + 1] = g;
          displayColors[v * 3 + 2] = b;
        }
      }
    } else {
      displayColors.set(meshData.colors);
    }
    colorAttr.needsUpdate = true;
  }, [
    meshData,
    weightBoneForColor,
    options.showMesh,
    options.wireframe,
    options.xray,
    options.showWeights,
    options.showHeatmap,
    surfaceError,
  ]);

  // --- 4. Apply active pose / clip + jiggle to Three.js skeleton & rebuild stick/gizmos ---
  useEffect(() => {
    const threeBones = threeBonesRef.current;
    const stickGroup = stickGroupRef.current;
    const gizmoGroup = gizmoGroupRef.current;
    if (!stickGroup || !gizmoGroup) return;

    // Determine pose sample
    let poseRotations: Partial<Record<BoneId, [number, number, number, number]>> = {};
    let rootOffset: [number, number, number] | undefined;

    const isTPose = isSkeletonInTPose(doc);
    if (activeClip) {
      const sample = evaluateClipPose(activeClip, clipTime, isTPose);
      poseRotations = { ...sample.rotations };
      rootOffset = sample.rootOffset;

      if (doc.skeleton.jiggleBones && doc.animation.jiggle.enabled) {
        const jiggle = evaluateJiggleRotations(
          activeClip,
          clipTime,
          doc.animation.jiggle.preset,
          doc.animation.jiggle.breastMaxMm,
          doc.animation.jiggle.gluteMaxMm
        );
        Object.assign(poseRotations, jiggle);
      }
    } else {
      const poseSample = getTestPoseSample(activePose, isTPose);
      poseRotations = poseSample.rotations;
      rootOffset = poseSample.rootOffset;
    }

    // Apply rotations to Three.js SkinnedMesh bones
    const activeBones = getActiveBones(doc);
    for (const b of activeBones) {
      const tb = threeBones.get(b.id);
      if (!tb) continue;
      if (!b.parent && rootOffset) {
        tb.position.set(
          b.restOffset[0] + rootOffset[0],
          b.restOffset[1] + rootOffset[1],
          b.restOffset[2] + rootOffset[2]
        );
      } else {
        tb.position.set(b.restOffset[0], b.restOffset[1], b.restOffset[2]);
      }
      const q = poseRotations[b.id] ?? [0, 0, 0, 1];
      const baseQ = new THREE.Quaternion(...b.restRotation);
      const poseQ = new THREE.Quaternion(...q);
      tb.quaternion.copy(baseQ).multiply(poseQ);
    }

    // Update stick figure overlay using shared GPU geometries & materials (zero per-frame allocations)
    stickGroup.clear();
    stickGroup.visible = options.showBones;

    const shared = sharedAssetsRef.current;
    const evalMap = evaluateSkeleton(doc, poseRotations, rootOffset);
    const selectedBoneDef = selectedBoneId ? findBone(doc, selectedBoneId) : undefined;
    const mirrorId =
      doc.symmetry && selectedBoneDef?.symmetryLocked !== false
        ? selectedBoneDef?.symmetricTo
        : null;

    if (options.showBones && shared) {
      const upY = new THREE.Vector3(0, 1, 0);
      const headV = new THREE.Vector3();
      const tailV = new THREE.Vector3();
      const dir = new THREE.Vector3();

      for (const ev of evalMap.values()) {
        const isSel = ev.id === selectedBoneId;
        const isMir = ev.id === mirrorId;
        const isJig = ev.id.startsWith('B_');

        const mat = isSel
          ? shared.matSel
          : isMir
            ? shared.matMir
            : isJig
              ? shared.matJig
              : shared.matDef;

        const sphere = new THREE.Mesh(shared.sphereGeo, mat);
        const rad = isSel ? 0.017 : isJig ? 0.011 : 0.012;
        sphere.scale.setScalar(rad);
        sphere.position.set(ev.headPos[0], ev.headPos[1], ev.headPos[2]);
        sphere.renderOrder = 10;
        sphere.userData = { boneId: ev.id };
        stickGroup.add(sphere);

        headV.set(ev.headPos[0], ev.headPos[1], ev.headPos[2]);
        tailV.set(ev.tailPos[0], ev.tailPos[1], ev.tailPos[2]);
        dir.copy(tailV).sub(headV);
        const len = dir.length();
        if (len > 0.005) {
          const stick = new THREE.Mesh(shared.stickGeo, mat);
          stick.scale.set(1, len, 1);
          stick.position.copy(headV).add(tailV).multiplyScalar(0.5);
          stick.quaternion.setFromUnitVectors(upY, dir.divideScalar(len));
          stick.renderOrder = 9;
          stick.userData = { boneId: ev.id };
          stickGroup.add(stick);
        }
      }
    }

    // Update interactive gizmo handles using shared geometries/materials
    gizmoGroup.clear();
    const canEditGizmo = !isPlaying && !activeClip && activePose === 'a-pose' && !!selectedBoneId;
    gizmoGroup.visible = canEditGizmo;

    if (canEditGizmo && selectedBoneId && shared) {
      const ev = evalMap.get(selectedBoneId);
      const bDef = findBone(doc, selectedBoneId);
      if (ev && bDef) {
        const lenHandle = new THREE.Mesh(shared.lenGeo, shared.matLen);
        lenHandle.position.set(ev.tailPos[0], ev.tailPos[1], ev.tailPos[2]);
        lenHandle.renderOrder = 20;
        lenHandle.userData = {
          gizmoKind: 'length',
          boneId: selectedBoneId,
          origin: new THREE.Vector3(...ev.headPos),
          axis: new THREE.Vector3(...ev.axis),
          initialValue: bDef.length,
        };
        gizmoGroup.add(lenHandle);

        if (bDef.segment) {
          const mid = new THREE.Vector3(...ev.headPos).addScaledVector(
            new THREE.Vector3(...ev.axis),
            ev.length * 0.5
          );
          const midKey = bDef.segment.profile[Math.floor(bDef.segment.profile.length / 2)];
          const rx = midKey?.radiusX ?? 0.05;
          const rz = midKey?.radiusZ ?? 0.05;

          const rightV = new THREE.Vector3(...ev.frameRight);
          const fwdV = new THREE.Vector3(...ev.frameForward);

          const rxHandle = new THREE.Mesh(shared.radGeo, shared.matRx);
          rxHandle.position.copy(mid).addScaledVector(rightV, rx + 0.018);
          rxHandle.renderOrder = 20;
          rxHandle.userData = {
            gizmoKind: 'radiusX',
            boneId: selectedBoneId,
            origin: mid.clone(),
            axis: rightV.clone(),
            initialValue: rx,
          };
          gizmoGroup.add(rxHandle);

          const rzHandle = new THREE.Mesh(shared.radGeo, shared.matRz);
          rzHandle.position.copy(mid).addScaledVector(fwdV, rz + 0.018);
          rzHandle.renderOrder = 20;
          rzHandle.userData = {
            gizmoKind: 'radiusZ',
            boneId: selectedBoneId,
            origin: mid.clone(),
            axis: fwdV.clone(),
            initialValue: rz,
          };
          gizmoGroup.add(rzHandle);
        }
      }
    }
  }, [doc, selectedBoneId, options.showBones, activePose, activeClip, isPlaying, clipTime]);

  // --- 5a. Clone Target GLB Ghost only when loadedTarget changes ---
  useEffect(() => {
    const targetGroup = targetGroupRef.current;
    if (!targetGroup) return;

    targetGroup.clear();
    targetCloneRef.current = null;
    if (ghostMatRef.current) {
      ghostMatRef.current.dispose();
      ghostMatRef.current = null;
    }

    if (!loadedTarget) return;

    const clone = loadedTarget.scene.clone(true);
    const ghostMat = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: doc.target.overlayOpacity,
      roughness: 0.6,
      metalness: 0.05,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    clone.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.material = ghostMat;
        obj.renderOrder = 5;
      }
    });
    targetGroup.add(clone);
    targetCloneRef.current = clone;
    ghostMatRef.current = ghostMat;

    return () => {
      targetGroup.clear();
      targetCloneRef.current = null;
      ghostMat.dispose();
      ghostMatRef.current = null;
    };
  }, [loadedTarget]);

  // --- 5b. Lightweight in-place Target Ghost visibility, opacity & alignment updates ---
  useEffect(() => {
    const targetGroup = targetGroupRef.current;
    const clone = targetCloneRef.current;
    const ghostMat = ghostMatRef.current;
    if (!targetGroup) return;
    targetGroup.visible = options.showTarget && !!loadedTarget;
    if (ghostMat) {
      ghostMat.opacity = doc.target.overlayOpacity;
    }
    if (clone) {
      const { scale, rotation, translation } = doc.target.alignment;
      clone.position.set(translation[0], translation[1], translation[2]);
      clone.quaternion.set(rotation[0], rotation[1], rotation[2], rotation[3]);
      clone.scale.set(scale, scale, scale);
    }
  }, [loadedTarget, options.showTarget, doc.target.overlayOpacity, doc.target.alignment]);

  // --- 6. 2D Reference Image Overlay (front / side reference art) ---
  useEffect(() => {
    const refsGroup = refsGroupRef.current;
    if (!refsGroup) return;

    let cancelled = false;
    const loadedTextures: THREE.Texture[] = [];

    const disposeGroup = () => {
      while (refsGroup.children.length > 0) {
        const c = refsGroup.children.pop()!;
        if (c instanceof THREE.Mesh) {
          c.geometry.dispose();
          if (c.material instanceof THREE.MeshBasicMaterial) {
            c.material.map?.dispose();
            c.material.dispose();
          }
        }
      }
      loadedTextures.forEach((t) => t.dispose());
      loadedTextures.length = 0;
    };

    disposeGroup();
    refsGroup.visible = options.showRefs;
    if (!options.showRefs) return;

    const loader = new THREE.TextureLoader();

    const addRefPlane = (
      url: string | null,
      cfg: SbeDocument['refs']['front'],
      isSide: boolean
    ) => {
      if (!url) return;
      loader.load(url, (tex) => {
        if (cancelled) {
          tex.dispose();
          return;
        }
        loadedTextures.push(tex);
        const img = tex.image as HTMLImageElement | undefined;
        const aspect = img && img.height > 0 ? img.width / img.height : 0.6;
        const h = doc.heightTarget * cfg.scale;
        const w = h * aspect;
        const geo = new THREE.PlaneGeometry(w, h);
        const mat = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          opacity: cfg.opacity,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(geo, mat);
        if (isSide) {
          mesh.rotation.y = Math.PI / 2;
          mesh.position.set(-0.55, h * 0.5 + cfg.offsetY, cfg.offsetX);
        } else {
          mesh.position.set(cfg.offsetX, h * 0.5 + cfg.offsetY, -0.45);
        }
        refsGroup.add(mesh);
      });
    };

    addRefPlane(frontRefUrl, doc.refs.front, false);
    addRefPlane(sideRefUrl, doc.refs.side, true);

    return () => {
      cancelled = true;
      disposeGroup();
    };
  }, [options.showRefs, frontRefUrl, sideRefUrl, doc.refs, doc.heightTarget]);

  return <div ref={containerRef} className="viewport-canvas" />;
};
