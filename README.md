# body-bones-tool

Open-source parametric low-poly humanoid body editor and **VRM/GLB T-pose skinning weight transfer tool** built with Three.js, React, and TypeScript.

Everything runs **100% locally in your browser** — no backend, no cloud upload, and no bundled third-party models or proprietary weight tables.

## Features

- **VRM / GLB Weight Distillation**
  - Distills directional `(t, θ)` 4-quadrant skinning profiles directly from any user-supplied rigged `.vrm` (VRM 0.x / 1.0) or `.glb` file.
  - Filters pure skin sub-meshes (excluding hair/clothing sub-meshes) and normalizes character orientation (`Y-up`, `+Z` forward).
  - Exports reusable `*_weights.json` profiles and an interactive per-bone HTML Weight Paint contact sheet.
- **External T-Pose GLB Auto-Rig & Weight Transfer**
  - Load any unrigged T-pose `.glb`/`.gltf` mesh and transfer distilled (or analytical) weights onto a standard 22-bone `mixamorig:*` skeleton (+ 4 optional secondary jiggle bones).
  - Automatic anatomical landmark fitting directly onto the loaded mesh (armpit, elbow, wrist, crotch, knee, ankle, neck cylinder, and chin overhang so `Neck` never bleeds into `Head`).
  - Automatic **palm-forward detection & smooth forearm pronation** (`+90°` from elbow to wrist) to align supinated meshes with standard VRM/Mixamo palms-down T-pose.
  - Seam-welded Laplacian weight smoothing (`0–4` passes) and live Weight Paint inspector per bone.
- **Parametric Low-Poly Body Builder**
  - Live procedural humanoid body generation from bone segments, macro morphology sliders (height, weight, muscle, softness), simple outfit/hair generators, and target mesh auto-fit with surface-error heatmap.
- **Live Pose & Animation Preview + GLB Export**
  - Built-in test poses (`Rest Pose`, `Saludo`, `Codo 90°`, `Brazo ↑`, `Split`) and 9 procedural Mixamo-compatible clips (`idle`, `walk`, `run`, `attack`, `attack_thrust`, `hit`, `dance`, `dance_02`, `victory`) adapted for both A-pose and T-pose rigs.
  - Binary `.glb` export with validated `<= 4` bone influences, `0` unweighted vertices, `mixamorig:*` bone names, and baked 30 fps animation clips.

## Quick Start

Requires **Node.js 18+**.

```bash
npm install
npm run dev
```

On Windows, you can also double-click `LAUNCH_BODY_EDITOR.bat` (installs dependencies on first run and opens `http://localhost:5173`).

### Testing a T-Pose GLB with Distilled VRM Weights

1. Click **Destilar VRM/GLB** and select your rigged base `.vrm` or `.glb` (in T-pose).
2. Click **Cargar GLB (Rig)** and select your unrigged T-pose `.glb`.
   - If the mesh faces backwards, toggle **Voltear 180°** in the Inspector.
   - If the mesh had palms facing forward, **Palma ↓ ON** is enabled automatically to pronate the forearms/hands to palms-down.
3. Click **Pesos** in the viewport toolbar and select bones in the Outliner to inspect Weight Paint, or test poses and clips in the bottom bar.
4. Click **Export GLB** to download `<name>_rigged.glb` ready for Blender, Godot, Unity, or WebGL viewers.

## Scripts

```bash
npm run dev       # Start Vite dev server
npm run build     # Type-check and build production bundle
npm test          # Run Vitest unit tests
```

CLI weight distiller (optional):

```bash
node scripts/distill-weights.mjs path/to/character.vrm out/profile
```

## License

[MIT](./LICENSE) — Copyright (c) 2026 IcarussGames.
Models exported with this tool remain 100% owned by their creators.
