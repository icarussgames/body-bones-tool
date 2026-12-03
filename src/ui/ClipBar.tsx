import React from 'react';
import type { ClipName, SbeDocument } from '../core/types';
import { CLIP_NAMES } from '../core/types';
import { CLIP_DURATIONS, TEST_POSES, type TestPoseId } from '../preview/poses';

interface ClipBarProps {
  doc: SbeDocument;
  activePose: TestPoseId;
  activeClip: ClipName | null;
  isPlaying: boolean;
  clipTime: number;
  bakeJiggleOnExport: boolean;
  onSelectPose: (pose: TestPoseId) => void;
  onSelectClip: (clip: ClipName) => void;
  onTogglePlay: () => void;
  onScrub: (time: number) => void;
  onChangeJigglePreset: (preset: SbeDocument['animation']['jiggle']['preset']) => void;
  onToggleBakeJiggle: (bake: boolean) => void;
}

export const ClipBar: React.FC<ClipBarProps> = ({
  doc,
  activePose,
  activeClip,
  isPlaying,
  clipTime,
  bakeJiggleOnExport,
  onSelectPose,
  onSelectClip,
  onTogglePlay,
  onScrub,
  onChangeJigglePreset,
  onToggleBakeJiggle,
}) => {
  const duration = activeClip ? CLIP_DURATIONS[activeClip] : 1.0;

  return (
    <footer className="clip-bar">
      <div className="clip-row">
        <span className="clip-label">CLIPS</span>
        <button
          type="button"
          className={`btn-sm ${isPlaying ? 'btn-accent' : ''}`}
          onClick={onTogglePlay}
          title="Play / Pause (Espacio)"
        >
          {isPlaying ? '⏸' : '▶'}
        </button>

        <div className="clip-buttons">
          {CLIP_NAMES.map((c) => (
            <button
              key={c}
              type="button"
              className={`btn-clip ${activeClip === c ? 'active' : ''}`}
              onClick={() => onSelectClip(c)}
            >
              {c}
            </button>
          ))}
        </div>

        <div className="clip-scrub">
          <span className="mono">{clipTime.toFixed(2)}s</span>
          <input
            type="range"
            min={0}
            max={duration}
            step={1 / 30}
            value={Math.min(duration, clipTime)}
            disabled={!activeClip}
            onChange={(e) => onScrub(parseFloat(e.target.value))}
          />
          <span className="mono">{duration.toFixed(2)}s</span>
        </div>
      </div>

      <div className="clip-row clip-row-sub">
        <div className="pose-group">
          <span className="clip-label">POSE</span>
          {(Object.keys(TEST_POSES) as TestPoseId[]).map((pid) => (
            <button
              key={pid}
              type="button"
              className={`btn-xs ${!activeClip && activePose === pid ? 'active' : ''}`}
              onClick={() => onSelectPose(pid)}
            >
              {TEST_POSES[pid].label}
            </button>
          ))}
        </div>

        <div className="jiggle-group">
          <span className="clip-label">JIGGLE</span>
          <select
            className="select-xs"
            value={doc.animation.jiggle.preset}
            disabled={!doc.skeleton.jiggleBones}
            onChange={(e) =>
              onChangeJigglePreset(e.target.value as SbeDocument['animation']['jiggle']['preset'])
            }
          >
            <option value="off">off</option>
            <option value="soft">suave</option>
            <option value="medium">medio</option>
            <option value="strong">fuerte</option>
          </select>

          <label className="mini-toggle" title="Hornear movimiento de jiggle en los clips del GLB (requerido para Vita)">
            <input
              type="checkbox"
              checked={bakeJiggleOnExport}
              onChange={(e) => onToggleBakeJiggle(e.target.checked)}
            />
            <span>hornear GLB</span>
          </label>
        </div>
      </div>
    </footer>
  );
};
