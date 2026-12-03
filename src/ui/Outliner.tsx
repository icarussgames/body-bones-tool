import React, { useMemo, useState } from 'react';
import type { BoneDef, BoneId, SbeDocument } from '../core/types';

export type SelectionTarget =
  | { kind: 'bone'; id: BoneId }
  | { kind: 'template'; id: 'head' | 'hand' | 'foot' }
  | null;

interface OutlinerProps {
  doc: SbeDocument;
  selection: SelectionTarget;
  trisByBone: Record<string, number>;
  onSelect: (sel: SelectionTarget) => void;
  onToggleJiggleBones: (enabled: boolean) => void;
}

export const Outliner: React.FC<OutlinerProps> = ({
  doc,
  selection,
  trisByBone,
  onSelect,
  onToggleJiggleBones,
}) => {
  const [search, setSearch] = useState('');

  const { mainBones, jiggleBones, depthMap } = useMemo(() => {
    const main: BoneDef[] = [];
    const jiggle: BoneDef[] = [];
    const byId = new Map<string, BoneDef>();
    for (const b of doc.skeleton.bones) {
      byId.set(b.id, b);
      if (b.isJiggle) jiggle.push(b);
      else main.push(b);
    }

    const depths = new Map<string, number>();
    const getDepth = (id: string): number => {
      if (depths.has(id)) return depths.get(id)!;
      const b = byId.get(id);
      if (!b || !b.parent) {
        depths.set(id, 0);
        return 0;
      }
      const d = getDepth(b.parent) + 1;
      depths.set(id, d);
      return d;
    };
    for (const b of doc.skeleton.bones) getDepth(b.id);

    return { mainBones: main, jiggleBones: jiggle, depthMap: depths };
  }, [doc.skeleton.bones]);

  const query = search.trim().toLowerCase();
  const matches = (id: string) => !query || id.toLowerCase().includes(query);

  return (
    <aside className="panel panel-left">
      <div className="panel-title">OUTLINER</div>
      <div className="search-wrap">
        <input
          type="text"
          className="input-search"
          placeholder="Buscar hueso (ej. ForeArm)..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="outliner-scroll">
        <div className="outliner-section">
          <div className="outliner-section-head">
            <span>▸ Cuerpo (22 mixamorig)</span>
          </div>
          {mainBones.filter((b) => matches(b.id)).map((b) => {
            const selected = selection?.kind === 'bone' && selection.id === b.id;
            const depth = Math.min(5, depthMap.get(b.id) ?? 0);
            const tris = trisByBone[b.id];
            const symUnlocked = b.symmetricTo && b.symmetryLocked === false;
            const locked = doc.target.fit.locked.some((l) => l === b.id || l.startsWith(`${b.id}.`));
            return (
              <button
                key={b.id}
                type="button"
                className={`outliner-item ${selected ? 'selected' : ''}`}
                style={{ paddingLeft: `${8 + depth * 10}px` }}
                onClick={(e) => {
                  if (e.altKey && b.symmetricTo) {
                    onSelect({ kind: 'bone', id: b.symmetricTo });
                  } else {
                    onSelect({ kind: 'bone', id: b.id });
                  }
                }}
              >
                <span className="outliner-name">{b.id.replace('mixamorig:', '')}</span>
                <span className="outliner-badges">
                  {locked && <span title="Parámetros bloqueados contra auto-fit">🔒</span>}
                  {symUnlocked && <span title="Simetría desbloqueada">≠</span>}
                  {tris ? <span className="outliner-tris">{tris}</span> : null}
                </span>
              </button>
            );
          })}
        </div>

        <div className="outliner-section">
          <div className="outliner-section-head">
            <span>▸ Jiggle (+4)</span>
            <label className="mini-toggle">
              <input
                type="checkbox"
                checked={doc.skeleton.jiggleBones}
                onChange={(e) => onToggleJiggleBones(e.target.checked)}
              />
              <span>{doc.skeleton.jiggleBones ? 'ON' : 'OFF'}</span>
            </label>
          </div>
          {doc.skeleton.jiggleBones &&
            jiggleBones.filter((b) => matches(b.id)).map((b) => {
              const selected = selection?.kind === 'bone' && selection.id === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  className={`outliner-item ${selected ? 'selected' : ''}`}
                  style={{ paddingLeft: '16px' }}
                  onClick={() => onSelect({ kind: 'bone', id: b.id })}
                >
                  <span className="outliner-name">{b.id}</span>
                </button>
              );
            })}
        </div>

        <div className="outliner-section">
          <div className="outliner-section-head">
            <span>▸ Plantillas</span>
          </div>
          {(
            [
              ['head', 'Cabeza', doc.templates.head.id],
              ['hand', 'Manos (manopla)', doc.templates.hand.id],
              ['foot', 'Pies (bota)', doc.templates.foot.id],
            ] as const
          ).map(([id, label]) => {
            const selected = selection?.kind === 'template' && selection.id === id;
            return (
              <button
                key={id}
                type="button"
                className={`outliner-item ${selected ? 'selected' : ''}`}
                style={{ paddingLeft: '16px' }}
                onClick={() => onSelect({ kind: 'template', id })}
              >
                <span className="outliner-name">{label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </aside>
  );
};
