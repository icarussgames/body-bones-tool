import React, { useState } from 'react';
import type { BudgetStatus } from '../generate/types';

interface BudgetBadgeProps {
  budget: BudgetStatus;
  meanErrorM: number | null;
}

export const BudgetBadge: React.FC<BudgetBadgeProps> = ({ budget, meanErrorM }) => {
  const [open, setOpen] = useState(false);

  const trisK = (budget.totalTris / 1000).toFixed(2);
  const maxK = (budget.trisMax / 1000).toFixed(0);
  const dotClass =
    budget.trisLevel === 'over'
      ? 'dot-red'
      : budget.trisLevel === 'warn'
        ? 'dot-yellow'
        : 'dot-green';

  const inflBad = budget.maxInfluencesUsed > budget.influencesMax || budget.unweightedCount > 0;

  const sortedRegions = Object.entries(budget.trisByBone).sort((a, b) => b[1] - a[1]);

  return (
    <div className="budget-wrapper">
      <button
        type="button"
        className="budget-badge"
        onClick={() => setOpen((o) => !o)}
        title="Click para ver desglose de presupuesto PS Vita"
      >
        <span className="budget-item">
          tris <strong>{trisK}k</strong> / {maxK}k
          <span className={`status-dot ${dotClass}`} />
        </span>
        <span className="budget-sep">|</span>
        <span className="budget-item">
          huesos <strong>{budget.boneCount}</strong> / {budget.bonesMax}
        </span>
        <span className="budget-sep">|</span>
        <span className={`budget-item ${inflBad ? 'text-danger' : ''}`}>
          infl <strong>{budget.maxInfluencesUsed}</strong>/{budget.influencesMax}
        </span>
        {meanErrorM !== null && (
          <>
            <span className="budget-sep">|</span>
            <span className="budget-item">
              fit err <strong>{(meanErrorM * 1000).toFixed(1)} mm</strong>
            </span>
          </>
        )}
      </button>

      {open && (
        <div className="budget-popover">
          <div className="popover-header">
            <span>Desglose de tris (techo Vita: {budget.trisMax})</span>
            <button type="button" className="btn-xs" onClick={() => setOpen(false)}>
              ✕
            </button>
          </div>
          <div className="popover-list">
            {sortedRegions.map(([boneId, tris]) => (
              <div key={boneId} className="popover-row">
                <span className="mono">{boneId.replace('mixamorig:', '')}</span>
                <span>{tris} tris</span>
              </div>
            ))}
          </div>
          {budget.unweightedCount > 0 && (
            <div className="popover-warn">
              ⚠ {budget.unweightedCount} vértices sin peso
            </div>
          )}
        </div>
      )}
    </div>
  );
};
